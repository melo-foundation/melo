import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { setEnv } from "./env";
import * as lib from "./library";
import { DatabaseSync } from "node:sqlite";
import { LibraryDb, schemaOf, type SortKey } from "./library-db";
import { createHash } from "crypto";
import type { LibraryData, LibraryTrack } from "./library";

let dir = "";
const json = () => join(dir, "library.v2.json");
const dbFile = () => join(dir, "library.db");
const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const sent = (id: string) => ({ id, title: "T " + id, channel: "C", duration: 60, thumbnail: "" });
const writeJson = (d: LibraryData) => writeFileSync(json(), JSON.stringify(d, null, 2));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "melo-libdb-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
});
afterEach(() => { lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("migration on the first start", () => {
  it("a new install starts in library.db", () => {
    open();
    expect(lib.libraryStatus()).toMatchObject({ store: "db", migrateError: "" });
    lib.addTrack(sent("aaaaaaaaaaa"));
    expect(existsSync(json())).toBe(false);
    open();
    expect(lib.getLibrary().tracks.map((x) => x.id)).toEqual(["aaaaaaaaaaa"]);
  });

  it("library.v2.json moves into library.db by itself and is left byte for byte", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa"), t("bbbbbbbbbbb")], playlists: [{ playlistId: "local-1", title: "P", thumbnail: "", trackIds: ["bbbbbbbbbbb"], addedAt: 1 }] });
    const before = readFileSync(json());
    const mtime = statSync(json()).mtimeMs;
    open();
    expect(lib.libraryStatus()).toMatchObject({ store: "db", migrateError: "", tracks: 2 });
    lib.addTrack(sent("ccccccccccc"));
    lib.removeTrack("aaaaaaaaaaa", false);
    expect(readFileSync(json()).equals(before)).toBe(true);
    expect(statSync(json()).mtimeMs).toBe(mtime);
    open();
    expect(lib.libraryStatus().store).toBe("db");
    expect(lib.getLibrary().tracks.map((x) => x.id)).toEqual(["bbbbbbbbbbb", "ccccccccccc"]);
    expect(lib.getLibrary().playlists[0].trackIds).toEqual(["bbbbbbbbbbb"]);
  });

  it("a repeated id keeps its first entry", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa", { title: "first" }), t("aaaaaaaaaaa", { title: "second" })], playlists: [] });
    open();
    open();
    expect(lib.getLibrary().tracks).toEqual([expect.objectContaining({ title: "first" })]);
  });

  it("a failed migration runs from library.v2.json, says why, and a retry moves it all, nothing lost", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa")], playlists: [{ playlistId: "local-1", title: "P", thumbnail: "", trackIds: ["aaaaaaaaaaa"], addedAt: 1 }] });
    // the working file cannot be made
    const blocker = `${dbFile()}.migrating-${process.pid}`;
    mkdirSync(blocker);
    open();
    const st = lib.libraryStatus();
    expect(st.store).toBe("json");
    expect(st.migrateError).not.toBe("");
    expect(existsSync(dbFile())).toBe(false);
    // the session keeps working on the JSON
    lib.addTrack(sent("bbbbbbbbbbb"));
    expect(JSON.parse(readFileSync(json(), "utf-8")).tracks).toHaveLength(2);
    expect(lib.queryLibrary("addedAt", true, "")).toBe("aaaaaaaaaaa\nbbbbbbbbbbb");
    rmSync(blocker, { recursive: true });
    expect(lib.migrateLibrary()).toMatchObject({ ok: true, tracks: 2, playlists: 1 });
    expect(lib.libraryStatus()).toMatchObject({ store: "db", migrateError: "" });
    open();
    expect(lib.getLibrary().tracks.map((x) => x.id)).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]);
    expect(lib.getLibrary().playlists[0].trackIds).toEqual(["aaaaaaaaaaa"]);
  });

  it("a library.v2.json that will not read is never migrated over", () => {
    writeFileSync(json(), "{ torn");
    open();
    expect(lib.libraryStatus().store).toBe("json");
    expect(existsSync(dbFile())).toBe(false);
    expect(readFileSync(json(), "utf-8")).toBe("{ torn");
  });

  it("a library.db that will not open is never written over", () => {
    writeFileSync(dbFile(), "not a database");
    open();
    expect(lib.getLibrary().tracks).toEqual([]);
    lib.addTrack(sent("aaaaaaaaaaa"));
    expect(readFileSync(dbFile(), "utf-8")).toBe("not a database");
  });
});

describe("every change survives a restart", () => {
  it("tracks, playlists, links and tags", () => {
    writeJson({ tracks: [], playlists: [] });
    open();
    lib.migrateLibrary();
    lib.addTrack(sent("aaaaaaaaaaa"));
    lib.addTrack(sent("bbbbbbbbbbb"));
    lib.addTrack({ ...sent("aaaaaaaaaaa"), title: "renamed" });
    lib.updateTrackMetadata("bbbbbbbbbbb", { artist: "A", cleanTitle: "B", source: "manual" });
    lib.addPlaylist("PLx", "Saved", "x.jpg", [sent("ccccccccccc"), sent("aaaaaaaaaaa")]);
    const made = lib.createPlaylist("Mine", "bbbbbbbbbbb");
    lib.addTrackToPlaylist(made.playlistId, sent("ddddddddddd"));
    lib.removeTrackFromPlaylist(made.playlistId, "bbbbbbbbbbb");
    lib.renamePlaylist(made.playlistId, "Mine 2");
    const re = lib.rehomePlaylist("PLx");
    expect(re).toMatch(/^local-/);
    lib.noteChannelId("ccccccccccc", "UCaaaaaaaaaaaaaaaaaaaaaa");
    lib.markChannelChecked("ddddddddddd", null, 5);
    lib.saveLibraryNow();
    const imported = lib.importLocalFiles([]);
    expect(imported).toEqual([]);
    lib.removeTrack("aaaaaaaaaaa", false);
    const before = JSON.parse(JSON.stringify(lib.getLibrary()));
    open();
    expect(lib.getLibrary()).toEqual(before);
    expect(lib.getLibrary().playlists.find((p) => p.playlistId === re)?.trackIds).toEqual(["ccccccccccc"]);
    lib.removePlaylist(re);
    open();
    expect(lib.getLibrary().playlists.map((p) => p.title)).toEqual(["Mine 2"]);
  });
});

describe("a library.db that will not open is let go", () => {
  // an open handle locks the file on Windows: it could not be moved aside or replaced while melo runs
  it("not a database, or a newer schema: the handle is closed before the error", () => {
    const closed = vi.spyOn(DatabaseSync.prototype, "close");
    writeFileSync(dbFile(), "not a database");
    expect(() => new LibraryDb(dbFile())).toThrow();
    expect(closed).toHaveBeenCalledTimes(1);
    rmSync(dbFile());
    const newer = new DatabaseSync(dbFile());
    newer.exec("PRAGMA user_version = 99");
    newer.close();
    closed.mockClear();
    expect(() => new LibraryDb(dbFile())).toThrow(/schema 99/);
    expect(closed).toHaveBeenCalledTimes(1);
    closed.mockRestore();
  });

  it("a session over a broken library.db holds no handle to it", () => {
    writeFileSync(dbFile(), "not a database");
    const closed = vi.spyOn(DatabaseSync.prototype, "close");
    open();
    expect(closed).toHaveBeenCalledTimes(1);
    closed.mockRestore();
    // the file can go while the session runs, as on Windows
    rmSync(dbFile());
    expect(existsSync(dbFile())).toBe(false);
  });
});

describe("a library a newer melo saved", () => {
  const hash = (f: string) => existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex") : "-";
  // a newer melo's library.db: its schema in the header, or only in its WAL until a checkpoint
  const newerDb = (checkpoint: boolean) => {
    const d = new DatabaseSync(dbFile());
    d.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE songs (id TEXT); INSERT INTO songs VALUES ('x');");
    if (checkpoint) { d.exec("PRAGMA user_version = 3"); d.close(); return null; }
    d.exec("PRAGMA user_version = 3");
    return d;   // held open: the WAL stays, as after a crash
  };

  it("its schema is read without writing to it, from the header or the WAL", () => {
    newerDb(true);
    const before = hash(dbFile());
    expect(schemaOf(dbFile())).toBe(3);
    expect(hash(dbFile())).toBe(before);
    rmSync(dbFile());
    const held = newerDb(false)!;
    const db = hash(dbFile()), wal = hash(dbFile() + "-wal");
    expect(readFileSync(dbFile()).readUInt32BE(60)).toBe(0);   // the header lags
    expect(schemaOf(dbFile())).toBe(3);
    expect([hash(dbFile()), hash(dbFile() + "-wal")]).toEqual([db, wal]);
    held.close();
    expect(schemaOf(join(dir, "none.db"))).toBe(0);
    writeFileSync(join(dir, "junk.db"), "not a database");
    expect(schemaOf(join(dir, "junk.db"))).toBe(0);
  });

  it("is never opened or written; Start new library keeps this melo's own beside it", () => {
    newerDb(true);
    writeJson({ tracks: [t("old")], playlists: [] });
    const before = [hash(dbFile()), hash(json())];
    open();
    expect(lib.libraryStatus()).toMatchObject({ store: "db", tracks: 0, newer: true });
    lib.addTrack(sent("aaaaaaaaaaa"));
    lib.saveLibraryNow();
    lib.closeLibrary();
    expect([hash(dbFile()), hash(json())]).toEqual(before);
    expect(existsSync(dbFile() + "-wal")).toBe(false);

    open();
    expect(lib.libraryStatus().newer).toBe(true);
    expect(lib.startOlderLibrary()).toEqual({ ok: true });
    expect(lib.libraryStatus()).toMatchObject({ newer: false, tracks: 0 });
    lib.addTrack(sent("bbbbbbbbbbb"));
    lib.saveLibraryNow();
    // the next start opens this melo's own, without asking
    open();
    expect(lib.libraryStatus()).toMatchObject({ newer: false, tracks: 1 });
    expect(lib.getLibrary().tracks.map((x) => x.id)).toEqual(["bbbbbbbbbbb"]);
    expect(lib.startOlderLibrary().ok).toBe(false);
    lib.closeLibrary();
    expect([hash(dbFile()), hash(json())]).toEqual(before);
    expect(existsSync(join(dir, "library-0.5.db"))).toBe(true);
  });
});

describe("removals survive a restart", () => {
  it("a deleted download, a deleted video, a removed track and a removed playlist, each written as it happens", () => {
    const dl = join(dir, "dl");
    mkdirSync(join(dl, "video"), { recursive: true });
    writeFileSync(join(dl, "aaaaaaaaaaa.webm"), "");
    writeFileSync(join(dl, "video", "bbbbbbbbbbb.mp4"), "");
    writeJson({ tracks: [t("aaaaaaaaaaa", { downloaded: true, fileName: "aaaaaaaaaaa.webm" }),
                         t("bbbbbbbbbbb", { videoFile: "bbbbbbbbbbb.mp4" }), t("ccccccccccc")],
                playlists: [{ playlistId: "local-1", title: "P", thumbnail: "", trackIds: ["ccccccccccc"], addedAt: 1 }] });
    open();
    lib.migrateLibrary();
    const said: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((m: any) => { said.push(String(m)); return true; });
    expect(lib.removeAudioDownload("aaaaaaaaaaa")).toBe(true);
    expect(lib.removeVideoDownload("bbbbbbbbbbb")).toBe(true);
    expect(lib.removeTrack("ccccccccccc", false)).toBe(true);
    expect(lib.removePlaylist("local-1")).toBe(true);
    spy.mockRestore();
    expect(said.filter((m) => m.includes("named no rows"))).toEqual([]);
    lib.closeLibrary();
    lib.initLibrary(dl);
    const byId = Object.fromEntries(lib.getLibrary().tracks.map((x) => [x.id, x]));
    expect(byId.aaaaaaaaaaa).toMatchObject({ downloaded: false });
    expect(byId.aaaaaaaaaaa.fileName).toBeUndefined();
    expect(byId.bbbbbbbbbbb.videoFile).toBeUndefined();
    expect(byId.ccccccccccc).toBeUndefined();
    expect(lib.getLibrary().playlists).toEqual([]);
  });
});

describe("search follows every change", () => {
  it("added, retagged, removed, and after a restart", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa", { title: "Zebra Crossing" })], playlists: [] });
    open();
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa");
    lib.migrateLibrary();
    lib.addTrack({ ...sent("bbbbbbbbbbb"), title: "Zebra Song" });
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa\nbbbbbbbbbbb");
    lib.updateTrackMetadata("bbbbbbbbbbb", { cleanTitle: "Quokka", artist: "Q", source: "manual" });
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa");
    expect(lib.queryLibrary("addedAt", true, "quokka")).toBe("bbbbbbbbbbb");
    expect(lib.queryLibrary("addedAt", true, "qu")).toBe("bbbbbbbbbbb");
    lib.removeTrack("aaaaaaaaaaa", false);
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("");
    open();
    expect(lib.queryLibrary("addedAt", true, "quokka")).toBe("bbbbbbbbbbb");
    expect(lib.queryLibrary("title", false, "")).toBe("bbbbbbbbbbb");
  });
});

// the Library page's order and filter, worked out here for the database's answers to match
function reference(d: LibraryData, key: SortKey, asc: boolean, filter: string): string[] {
  const title = (x: LibraryTrack) => x.metadata?.cleanTitle || x.title;
  const artist = (x: LibraryTrack) => x.metadata?.artist || x.channel;
  const needle = filter.toLowerCase();
  const rows = d.tracks.filter((x) => !needle || `${title(x)} ${artist(x)} ${x.metadata?.album ?? ""}`.toLowerCase().includes(needle));
  const cmpOf = (a: LibraryTrack, b: LibraryTrack) => {
    if (key === "title") return title(a).toLowerCase() < title(b).toLowerCase() ? -1 : title(a).toLowerCase() > title(b).toLowerCase() ? 1 : 0;
    if (key === "channel") return artist(a).toLowerCase() < artist(b).toLowerCase() ? -1 : artist(a).toLowerCase() > artist(b).toLowerCase() ? 1 : 0;
    const va = key === "duration" ? a.duration : a.addedAt, vb = key === "duration" ? b.duration : b.addedAt;
    return va < vb ? -1 : va > vb ? 1 : 0;
  };
  // stable: equal keys keep the library's order
  return rows.map((x, i) => [x, i] as const)
    .sort(([a, i], [b, j]) => (asc ? cmpOf(a, b) : cmpOf(b, a)) || i - j).map(([x]) => x.id);
}

describe("the page's order and search", () => {
  const words = ["Night", "City", "night", "Blue", "夜光", "Été", "rain", "O'Brien", "say \"hi\""];
  let n = 0;
  const pick = (k: number) => words[(n * 7 + k * 3) % words.length];
  const lib200: LibraryData = { playlists: [], tracks: Array.from({ length: 200 }, (_, i) => {
    n = i;
    return t(`t${String(i).padStart(10, "0")}`, {
      title: `${pick(1)} ${pick(2)}`, channel: pick(3), duration: (i * 37) % 11, addedAt: (i * 13) % 17,
      metadata: i % 3 ? { artist: pick(4), cleanTitle: i % 2 ? `${pick(5)} ${i}` : "", album: i % 5 ? pick(6) : undefined } : undefined,
    });
  }) };
  const db = new LibraryDb(":memory:");
  db.replaceAll(lib200);

  for (const key of ["addedAt", "title", "channel", "duration"] as SortKey[])
    for (const asc of [true, false])
      for (const filter of ["", "n", "ni", "nig", "night", "NIGHT CITY", "夜", "夜光", "é", "été", "'", "\"hi\"", "zzzz", " "])
        it(`${key} ${asc ? "up" : "down"} ${JSON.stringify(filter)}`, () => {
          expect(db.query(key, asc, filter)).toBe(reference(lib200, key, asc, filter).join("\n"));
        });
});
