// The library in SQLite: one row per track and per playlist, and the order, filter and search the Library
// page shows. A save writes the rows that changed in one transaction (the whole JSON took 147 ms at 20,000).
// Node 22 marks node:sqlite experimental; all SQL stays in this file.
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import type { LibraryData, LibraryPlaylist, LibraryTrack } from "./library";

export interface LibraryChanges {
  tracks: LibraryTrack[];
  dropTracks: string[];
  playlists: LibraryPlaylist[];
  dropPlaylists: string[];
}

export type SortKey = "addedAt" | "title" | "channel" | "duration";

export const SCHEMA = 1;

/** The schema a library file was saved at, read without writing to it: its header, or through a
 *  read-only connection when a WAL is beside it (the header can lag the WAL). 0 for none. */
export function schemaOf(path: string): number {
  let head: Buffer;
  try {
    head = Buffer.alloc(100);
    const fd = openSync(path, "r");
    try { readSync(fd, head, 0, 100, 0); } finally { closeSync(fd); }
  } catch { return 0; }
  if (head.toString("latin1", 0, 15) !== "SQLite format 3") return 0;
  const fromHeader = head.readUInt32BE(60);
  if (fromHeader > SCHEMA || !existsSync(`${path}-wal`)) return fromHeader;
  let ro: DatabaseSync | null = null;
  try {
    ro = new DatabaseSync(path, { readOnly: true });
    return Number((ro.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  } catch { return fromHeader; } finally { ro?.close(); }
}

// what the page shows and sorts by: tags first, then YouTube's
const displayTitle = (t: LibraryTrack) => t.metadata?.cleanTitle || t.title || "";
const displayArtist = (t: LibraryTrack) => t.metadata?.artist || t.channel || "";
const fold = (s: string) => s.toLowerCase();

const SORT_SQL: Record<SortKey, string> = {
  addedAt: "added_at", title: "title_key", channel: "artist_key", duration: "duration",
};

export class LibraryDb {
  private db: DatabaseSync;
  private putTrack: StatementSync;
  private delTrack: StatementSync;
  private putPlaylist: StatementSync;
  private delPlaylist: StatementSync;
  private nextSeq = { tracks: 0, playlists: 0 };

  /** path ":memory:" holds a library that lives in library.v2.json until it is migrated. */
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    // a file that opens and then fails (not a database, a newer schema) is closed again: on Windows an
    // open handle keeps the file locked, so it could not be moved aside or replaced
    try {
      if (path !== ":memory:")
        this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 2000;");
      const version = Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
      if (version > SCHEMA) throw new Error(`library.db is schema ${version}; this build reads ${SCHEMA}`);
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS tracks (
          id TEXT PRIMARY KEY, seq INTEGER NOT NULL, added_at REAL NOT NULL, duration REAL NOT NULL,
          title_key TEXT NOT NULL, artist_key TEXT NOT NULL, hay TEXT NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS playlists (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        PRAGMA user_version = ${SCHEMA};`);
      this.derived(true);
      // a row keeps its place in the list when it is rewritten
      this.putTrack = this.db.prepare(`
        INSERT INTO tracks (id, seq, added_at, duration, title_key, artist_key, hay, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET added_at = excluded.added_at, duration = excluded.duration,
          title_key = excluded.title_key, artist_key = excluded.artist_key, hay = excluded.hay, data = excluded.data`);
      this.delTrack = this.db.prepare("DELETE FROM tracks WHERE id = ?");
      this.putPlaylist = this.db.prepare(
        "INSERT INTO playlists (id, seq, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data");
      this.delPlaylist = this.db.prepare("DELETE FROM playlists WHERE id = ?");
      for (const t of ["tracks", "playlists"] as const) {
        const r = this.db.prepare(`SELECT COALESCE(MAX(seq), -1) AS m FROM ${t}`).get() as { m: number };
        this.nextSeq[t] = Number(r.m) + 1;
      }
    } catch (e) {
      this.db.close();
      throw e;
    }
  }

  loadAll(): LibraryData {
    const rows = (t: string) => (this.db.prepare(`SELECT data FROM ${t} ORDER BY seq`).all() as Array<{ data: string }>)
      .map((r) => JSON.parse(r.data));
    return { tracks: rows("tracks"), playlists: rows("playlists") };
  }

  write(c: LibraryChanges): void {
    if (!c.tracks.length && !c.dropTracks.length && !c.playlists.length && !c.dropPlaylists.length) return;
    this.tx(() => {
      for (const id of c.dropTracks) this.delTrack.run(id);
      for (const t of c.tracks) this.track(t);
      for (const id of c.dropPlaylists) this.delPlaylist.run(id);
      for (const p of c.playlists) this.putPlaylist.run(p.playlistId, this.nextSeq.playlists++, JSON.stringify(p));
    });
  }

  /** Everything replaced by data, in its order. The indexes and the search table are built once after
   *  the rows: 5x faster at 20,000 tracks than keeping them up row by row. */
  replaceAll(data: LibraryData): void {
    this.tx(() => {
      this.derived(false);
      this.db.exec("DELETE FROM tracks; DELETE FROM playlists;");
      this.nextSeq = { tracks: 0, playlists: 0 };
      for (const t of data.tracks) this.track(t);
      for (const p of data.playlists) this.putPlaylist.run(p.playlistId, this.nextSeq.playlists++, JSON.stringify(p));
      this.derived(true);
      this.db.exec("INSERT INTO tracks_fts (tracks_fts) VALUES ('rebuild')");
    });
  }

  /** The ids in the page's order, one a line: filtered by a substring of title, artist or album, then
   *  sorted; equal keys keep the library's order. One string, not a row object per id: 23 ms at 20,000, not 51. */
  query(sort: SortKey, asc: boolean, filter: string): string {
    const col = SORT_SQL[sort] ?? "added_at";
    const order = `ORDER BY t.${col} ${asc ? "ASC" : "DESC"}, t.seq ASC`;
    const needle = fold(String(filter ?? ""));
    const joined = (sql: string, ...args: string[]) =>
      ((this.db.prepare(`SELECT group_concat(id, char(10)) AS ids FROM (${sql})`).get(...args) as { ids: string | null }).ids ?? "");
    if (!needle) return joined(`SELECT t.id FROM tracks t ${order}`);
    // a phrase of trigrams: the needle anywhere in the haystack; trigrams need three characters
    if ([...needle].length >= 3)
      return joined(`SELECT t.id FROM tracks_fts f JOIN tracks t ON t.rowid = f.rowid WHERE tracks_fts MATCH ? ${order}`,
                    `"${needle.replace(/"/g, '""')}"`);
    return joined(`SELECT t.id FROM tracks t WHERE instr(t.hay, ?) > 0 ${order}`, needle);
  }

  /** A playlist under a new id, in its place. */
  renamePlaylist(oldId: string, p: LibraryPlaylist): void {
    this.db.prepare("UPDATE playlists SET id = ?, data = ? WHERE id = ?").run(p.playlistId, JSON.stringify(p), oldId);
  }

  /** Where the track stands in query(sort, asc, filter)'s answer as it is now, or -1 when the
   *  filter leaves it out: the rows ahead of it counted on the sort's index. */
  position(id: string, sort: SortKey, asc: boolean, filter: string): number {
    const col = SORT_SQL[sort] ?? "added_at";
    const me = this.db.prepare(`SELECT ${col} AS k, seq, hay FROM tracks WHERE id = ?`).get(id) as
      { k: number | string; seq: number; hay: string } | undefined;
    if (!me) return -1;
    const needle = fold(String(filter ?? ""));
    if (needle && !me.hay.includes(needle)) return -1;
    const ahead = `(t.${col} ${asc ? "<" : ">"} ? OR (t.${col} = ? AND t.seq < ?))`;
    let sql: string, args: Array<string | number>;
    if (!needle) { sql = `SELECT COUNT(*) AS n FROM tracks t WHERE ${ahead}`; args = [me.k, me.k, me.seq]; }
    else if ([...needle].length >= 3) {
      sql = `SELECT COUNT(*) AS n FROM tracks_fts f JOIN tracks t ON t.rowid = f.rowid WHERE tracks_fts MATCH ? AND ${ahead}`;
      args = [`"${needle.replace(/"/g, '""')}"`, me.k, me.k, me.seq];
    } else { sql = `SELECT COUNT(*) AS n FROM tracks t WHERE instr(t.hay, ?) > 0 AND ${ahead}`; args = [needle, me.k, me.k, me.seq]; }
    return Number((this.db.prepare(sql).get(...args) as { n: number }).n);
  }

  getMeta(key: string): string | undefined {
    const r = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return r?.value;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  close(): void {
    try { this.db.close(); } catch { /* already closed */ }
  }

  private track(t: LibraryTrack): void {
    const title = displayTitle(t), artist = displayArtist(t);
    this.putTrack.run(t.id, this.nextSeq.tracks++, Number(t.addedAt) || 0, Number(t.duration) || 0,
      fold(title), fold(artist), fold(`${title} ${artist} ${t.metadata?.album ?? ""}`), JSON.stringify(t));
  }

  // the parts kept from the rows: built at open, dropped for a bulk load and built again after it
  private derived(on: boolean): void {
    if (!on) {
      this.db.exec(`DROP TRIGGER IF EXISTS tracks_ai; DROP TRIGGER IF EXISTS tracks_ad; DROP TRIGGER IF EXISTS tracks_au;
        DROP INDEX IF EXISTS tracks_added; DROP INDEX IF EXISTS tracks_title; DROP INDEX IF EXISTS tracks_artist;
        DROP INDEX IF EXISTS tracks_duration;`);
      return;
    }
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS tracks_added ON tracks (added_at, seq);
      CREATE INDEX IF NOT EXISTS tracks_title ON tracks (title_key, seq);
      CREATE INDEX IF NOT EXISTS tracks_artist ON tracks (artist_key, seq);
      CREATE INDEX IF NOT EXISTS tracks_duration ON tracks (duration, seq);
      -- substring search, as the page always matched: trigrams over title, artist and album
      CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5 (hay, content = 'tracks', tokenize = 'trigram');
      CREATE TRIGGER IF NOT EXISTS tracks_ai AFTER INSERT ON tracks BEGIN
        INSERT INTO tracks_fts (rowid, hay) VALUES (new.rowid, new.hay); END;
      CREATE TRIGGER IF NOT EXISTS tracks_ad AFTER DELETE ON tracks BEGIN
        INSERT INTO tracks_fts (tracks_fts, rowid, hay) VALUES ('delete', old.rowid, old.hay); END;
      CREATE TRIGGER IF NOT EXISTS tracks_au AFTER UPDATE ON tracks BEGIN
        INSERT INTO tracks_fts (tracks_fts, rowid, hay) VALUES ('delete', old.rowid, old.hay);
        INSERT INTO tracks_fts (rowid, hay) VALUES (new.rowid, new.hay); END;`);
  }

  private tx(f: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try { f(); this.db.exec("COMMIT"); }
    catch (e) { try { this.db.exec("ROLLBACK"); } catch { /* none open */ } throw e; }
  }
}
