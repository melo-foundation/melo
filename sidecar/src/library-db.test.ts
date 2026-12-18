import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
import { setEnv } from "./env";
import * as lib from "./library";
import { DatabaseSync } from "node:sqlite";
import { LibraryDb, type PlayRow, type SortKey, type StoredCopy } from "./library-db";
import type { StoredKey, StoredLink } from "./songs/model";
import { fold, type StoredName } from "./names/model";
import { artistLookupNames, refiledMbTitles } from "./names/sources";
import { Identity } from "./songs/identity";
import type { LibraryData, LibraryPlaylist, LibraryTrack } from "./library";
import { tempDir } from "./test-temp";

let dir = "";
const json = () => join(dir, "library.v2.json");
const dbFile = () => join(dir, "library.db");
const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const sent = (id: string) => ({ id, title: "T " + id, channel: "C", duration: 60, thumbnail: "" });
const writeJson = (d: LibraryData) => writeFileSync(json(), JSON.stringify(d, null, 2));
const tick = () => new Promise((ok) => setImmediate(ok));

beforeEach(() => {
  dir = tempDir("melo-libdb-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
});
afterEach(async () => { await lib.videoProbesSettled(); lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("migration on the first start", () => {
  it("a new install starts in library.db", () => {
    open();
    expect(lib.libraryStatus()).toMatchObject({ store: "db", migrateError: "" });
    lib.addTrack(sent("aaaaaaaaaaa"));
    expect(existsSync(json())).toBe(false);
    open();
    expect(lib.getLibrary().tracks.map((x) => x.id)).toEqual(["aaaaaaaaaaa"]);
  });

  it("library.v2.json moves into library.db by itself and is left byte for byte", async () => {
    writeJson({ tracks: [t("aaaaaaaaaaa"), t("bbbbbbbbbbb")], playlists: [{ playlistId: "local-1", title: "P", thumbnail: "", trackIds: ["bbbbbbbbbbb"], addedAt: 1 }] });
    const before = readFileSync(json());
    const mtime = statSync(json()).mtimeMs;
    open();
    expect(lib.libraryStatus()).toMatchObject({ store: "db", migrateError: "", tracks: 2 });
    lib.addTrack(sent("ccccccccccc"));
    await lib.removeTrack("aaaaaaaaaaa", false);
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
    const blocker = `${dbFile()}.migrating-${process.pid}`;
    mkdirSync(blocker);
    open();
    const st = lib.libraryStatus();
    expect(st.store).toBe("json");
    expect(st.migrateError).not.toBe("");
    expect(existsSync(dbFile())).toBe(false);
    lib.addTrack(sent("bbbbbbbbbbb"));
    expect(JSON.parse(readFileSync(json(), "utf-8")).tracks).toHaveLength(2);
    expect(lib.queryLibrary("addedAt", true, "")).toBe("aaaaaaaaaaa\nbbbbbbbbbbb");
    expect(lib.songStoreOpen()).toBe(false);
    expect(lib.identitySettings().merge).toBe("off");
    const id = new Identity({ store: lib.songStore(), settings: lib.identitySettings, now: () => 1, log: () => {} });
    expect(id.consider("song:aaaaaaaaaaa", { source: "youtube", copy: { source: "youtube", id: "bbbbbbbbbbb", media: "both" },
      side: { title: "T bbbbbbbbbbb", artists: ["C"], duration: 60, keys: [] }, linkKey: true }).result).toBe("none");
    const saved = JSON.parse(readFileSync(json(), "utf-8")).tracks as LibraryTrack[];
    expect(saved.find((x) => x.id === "bbbbbbbbbbb")?.songId ?? "song:bbbbbbbbbbb").toBe("song:bbbbbbbbbbb");
    rmSync(blocker, { recursive: true });
    expect(lib.migrateLibrary()).toMatchObject({ ok: true, tracks: 2, playlists: 1 });
    expect(lib.libraryStatus()).toMatchObject({ store: "db", migrateError: "" });
    expect(lib.songStoreOpen()).toBe(true);
    expect(lib.identitySettings().merge).not.toBe("off");
    open();
    expect(lib.getLibrary().tracks.map((x) => x.id)).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]);
    expect(lib.getLibrary().playlists[0].trackIds).toEqual(["aaaaaaaaaaa"]);
  });

  it("a session running from library.v2.json says its links and leads last the session only", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa")], playlists: [] });
    mkdirSync(`${dbFile()}.migrating-${process.pid}`);
    const logged = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      open();
      const lines = logged.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[video]"));
      expect(lines).toEqual([expect.stringContaining("library.v2.json")]);
    } finally { logged.mockRestore(); }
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
  it("tracks, playlists, links and tags", async () => {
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
    await lib.removeTrack("aaaaaaaaaaa", false);
    const before = JSON.parse(JSON.stringify(lib.getLibrary()));
    open();
    expect(lib.getLibrary()).toEqual(before);
    expect(lib.getLibrary().playlists.find((p) => p.playlistId === re)?.trackIds).toEqual(["ccccccccccc"]);
    lib.removePlaylist(re);
    open();
    expect(lib.getLibrary().playlists.map((p) => p.title)).toEqual(["Mine 2"]);
  });
});

describe("a plugin track's credits", () => {
  it("keep their owners beside their names, and a channel id list stays as it was", () => {
    writeJson({ tracks: [], playlists: [] });
    open();
    lib.migrateLibrary();
    lib.addTrack({ ...sent("jf:1"), source: "jellyfin", artists: ["A", "B"], artistIds: ["artist:jellyfin:a1", ""] } as any);
    lib.addTrack({ ...sent("jf:2"), source: "jellyfin", artists: ["A"], artistIds: ["artist:jellyfin:a1", "x"] } as any);
    lib.addTrack({ ...sent("jf:3"), source: "jellyfin", artists: ["A"], artistIds: ["bogus"] } as any);
    open();
    expect(lib.trackById("jf:1")).toMatchObject({ artists: ["A", "B"], artistIds: ["artist:jellyfin:a1", ""] });
    for (const id of ["jf:2", "jf:3"]) {
      expect(lib.trackById(id)?.artistIds).toBeUndefined();
      expect(lib.trackById(id)?.artists).toBeUndefined();
    }
  });
});

describe("a track's picture", () => {
  it("is the Library's: its album art, else its kept thumbnail, else its own URL", () => {
    writeJson({ tracks: [], playlists: [] });
    open();
    mkdirSync(join(dir, "dl", "thumbs"), { recursive: true });
    writeFileSync(join(dir, "dl", "thumbs", "a.png"), "x");
    expect(lib.trackArt(t("a", { thumbnailFile: "a.png", thumbnail: "https://i.example.com/a.jpg" })))
      .toBe(pathToFileURL(join(dir, "dl", "thumbs", "a.png")).href);
    expect(lib.trackArt(t("b", { thumbnailFile: "gone.png", thumbnail: "https://i.example.com/b.jpg" }))).toBe("https://i.example.com/b.jpg");
    expect(lib.trackArt(t("c", { metadata: { albumArt: "https://i.example.com/c.jpg" }, thumbnail: "https://i.example.com/x.jpg" })))
      .toBe("https://i.example.com/c.jpg");
    expect(lib.trackArt(t("d"))).toBe("");
  });
});

describe("a library.db that will not open is let go", () => {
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
    rmSync(dbFile());
    expect(existsSync(dbFile())).toBe(false);
  });
});

describe("removals survive a restart", () => {
  it("a deleted download, a deleted video, a removed track and a removed playlist, each written as it happens", async () => {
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
    expect(await lib.removeAudioDownload("aaaaaaaaaaa")).toBe(true);
    expect(lib.removeVideoDownload("bbbbbbbbbbb")).toBe(true);
    expect(await lib.removeTrack("ccccccccccc", false)).toBe(true);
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
  it("added, retagged, removed, and after a restart", async () => {
    writeJson({ tracks: [t("aaaaaaaaaaa", { title: "Zebra Crossing" })], playlists: [] });
    open();
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa");
    lib.migrateLibrary();
    lib.libraryAnswered();
    await lib.searchSettled();
    lib.addTrack({ ...sent("bbbbbbbbbbb"), title: "Zebra Song" });
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa\nbbbbbbbbbbb");
    lib.updateTrackMetadata("bbbbbbbbbbb", { cleanTitle: "Quokka", artist: "Q", source: "manual" });
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa\nbbbbbbbbbbb");
    expect(lib.queryLibrary("addedAt", true, "quokka")).toBe("bbbbbbbbbbb");
    expect(lib.queryLibrary("addedAt", true, "qu")).toBe("bbbbbbbbbbb");
    await lib.removeTrack("aaaaaaaaaaa", false);
    expect(lib.queryLibrary("addedAt", true, "crossing")).toBe("");
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("bbbbbbbbbbb");
    open();
    lib.libraryAnswered();
    await lib.searchSettled();
    expect(lib.queryLibrary("addedAt", true, "quokka")).toBe("bbbbbbbbbbb");
    expect(lib.queryLibrary("title", false, "")).toBe("bbbbbbbbbbb");
  });
});

describe("the older builds' search index", () => {
  const trigger = (d: DatabaseSync) => (d.prepare("SELECT sql FROM sqlite_master WHERE name = 'tracks_au'").get() as { sql: string }).sql;
  const found = (d: DatabaseSync, q: string) =>
    (d.prepare("SELECT t.id FROM tracks_fts f JOIN tracks t ON t.rowid = f.rowid WHERE tracks_fts MATCH ?").all(q) as Array<{ id: string }>).map((r) => r.id);

  it("follows the hay alone, and an older build's broad trigger is narrowed again at the next open", () => {
    schema1([t("aaaaaaaaaaa", { title: "Zebra Crossing" })]);
    new LibraryDb(dbFile()).close();
    expect(raw(dbFile(), trigger)).toMatch(/AFTER UPDATE OF hay ON tracks/);
    raw(dbFile(), (d) => {
      d.exec("UPDATE tracks SET title_key = 'x', song_id = 'song:z'");
      expect(found(d, "zebra")).toEqual(["aaaaaaaaaaa"]);
      d.exec("UPDATE tracks SET hay = 'quokka crossing'");
      expect(found(d, "zebra")).toEqual([]);
      expect(found(d, "quokka")).toEqual(["aaaaaaaaaaa"]);
      d.exec(`DROP TRIGGER tracks_au; CREATE TRIGGER tracks_au AFTER UPDATE ON tracks BEGIN
        INSERT INTO tracks_fts (tracks_fts, rowid, hay) VALUES ('delete', old.rowid, old.hay);
        INSERT INTO tracks_fts (rowid, hay) VALUES (new.rowid, new.hay); END;`);
    });
    new LibraryDb(dbFile()).close();
    expect(raw(dbFile(), trigger)).toMatch(/AFTER UPDATE OF hay ON tracks/);
  });
});

function schema1(tracks: LibraryTrack[], playlists: LibraryPlaylist[] = [], rawData?: (t: LibraryTrack) => string): void {
  const old = new DatabaseSync(dbFile());
  old.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
    CREATE TABLE tracks (
      id TEXT PRIMARY KEY, seq INTEGER NOT NULL, added_at REAL NOT NULL, duration REAL NOT NULL,
      title_key TEXT NOT NULL, artist_key TEXT NOT NULL, hay TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE playlists (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    PRAGMA user_version = 1;
    CREATE INDEX tracks_added ON tracks (added_at, seq);
    CREATE INDEX tracks_title ON tracks (title_key, seq);
    CREATE INDEX tracks_artist ON tracks (artist_key, seq);
    CREATE INDEX tracks_duration ON tracks (duration, seq);
    CREATE VIRTUAL TABLE tracks_fts USING fts5 (hay, content = 'tracks', tokenize = 'trigram');
    CREATE TRIGGER tracks_ai AFTER INSERT ON tracks BEGIN
      INSERT INTO tracks_fts (rowid, hay) VALUES (new.rowid, new.hay); END;
    CREATE TRIGGER tracks_ad AFTER DELETE ON tracks BEGIN
      INSERT INTO tracks_fts (tracks_fts, rowid, hay) VALUES ('delete', old.rowid, old.hay); END;
    CREATE TRIGGER tracks_au AFTER UPDATE ON tracks BEGIN
      INSERT INTO tracks_fts (tracks_fts, rowid, hay) VALUES ('delete', old.rowid, old.hay);
      INSERT INTO tracks_fts (rowid, hay) VALUES (new.rowid, new.hay); END;`);
  const put = old.prepare("INSERT INTO tracks (id, seq, added_at, duration, title_key, artist_key, hay, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  tracks.forEach((x, i) => put.run(x.id, i, x.addedAt, x.duration, x.title.toLowerCase(), x.channel.toLowerCase(),
    `${x.title} ${x.channel} `.toLowerCase(), rawData ? rawData(x) : JSON.stringify(x)));
  const putP = old.prepare("INSERT INTO playlists (id, seq, data) VALUES (?, ?, ?)");
  playlists.forEach((p, i) => putP.run(p.playlistId, i, JSON.stringify(p)));
  old.close();
}

const raw = <T>(file: string, f: (d: DatabaseSync) => T): T => {
  const d = new DatabaseSync(file);
  try { return f(d); } finally { d.close(); }
};
const reread = <T>(f: (d: LibraryDb) => T): T => {
  const d = new LibraryDb(dbFile());
  try { return f(d); } finally { d.close(); }
};
const version = (d: DatabaseSync) => Number((d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
const links = (d: DatabaseSync) => d.prepare("SELECT song_id, source, copy_id, map FROM video_links ORDER BY song_id").all() as
  Array<{ song_id: string; source: string; copy_id: string; map: string }>;

describe("songs", () => {
  const ids = ["dQw4w9WgXcQ", "local:9f2c", "local-1700000000000-0", "sc:1234"];
  const mine: LibraryPlaylist = { playlistId: "local-pl-1", title: "Mine", thumbnail: "", trackIds: ids, addedAt: 5 };

  it("a linked video becomes a one-segment video link", () => {
    schema1([t("a", { duration: 200, localVideo: "/videos/a.mkv", videoOffsetMs: 1250 }),
             t("b", { duration: 90, localVideo: "/videos/b.mp4" }), t("c")]);
    new LibraryDb(dbFile()).close();
    const rows = raw(dbFile(), links);
    expect(rows.map((r) => [r.song_id, r.source, r.copy_id])).toEqual([
      ["song:a", "file", "/videos/a.mkv"], ["song:b", "file", "/videos/b.mp4"]]);
    expect(JSON.parse(rows[0].map)).toEqual([{ from: 0, to: 0, videoAt: 1.25 }]);
    expect(JSON.parse(rows[1].map)).toEqual([{ from: 0, to: 0, videoAt: 0 }]);
  });

  it("a recording a fingerprint took is kept by its MBID across a replaced library and a restart", () => {
    const id = "2361c7b8-0a69-44f5-9ae4-2539d11108d3";
    const names = { title: "超深淵帯", artists: ["稲葉曇", "歌愛ユキ"], duration: 161.067, artistAliases: [["inabakumori"], ["Kaai Yuki"]] };
    const db = new LibraryDb(dbFile());
    db.putRecording(id, names, 5);
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.close();
    expect(reread((d) => d.recordingsOf([id, "none"]))).toEqual([{ mbid: id, names }]);
  });

  it("a copy's measured levels are kept by its key across a replaced library and a restart", () => {
    const db = new LibraryDb(dbFile());
    db.putCopyLevels("nullbeat:nb:464639109", { loudness: -7.77, peak: 0.9648, seconds: 41, estimate: true }, 5);
    db.putCopyLevels("youtube:7Ucwpeg9iXM", { loudness: -7.9, peak: 0.98 }, 6);
    db.putCopyLevels("nullbeat:nb:464639109", { loudness: -7.8, peak: 0.97 }, 7);
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.copyLevels("nullbeat:nb:464639109")).toEqual({ loudness: -7.8, peak: 0.97 });
    expect(again.copyLevels("youtube:7Ucwpeg9iXM")).toEqual({ loudness: -7.9, peak: 0.98 });
    again.putCopyLevels("soundcloud:sc:1", { loudness: -9, peak: 0.5, seconds: 30, estimate: true }, 8);
    expect(again.copyLevels("soundcloud:sc:1")).toEqual({ loudness: -9, peak: 0.5, seconds: 30, estimate: true });
    expect(again.copyLevels("soundcloud:sc:2")).toBeUndefined();
    again.close();
  });

  it("a video's YouTube Music pairing is kept by its key across a replaced library and a restart", () => {
    const db = new LibraryDb(dbFile());
    db.putMusicPair("youtube:CVe_AuaoQJk", { type: "ATV", pair: { videoId: "Uh6dkL1M9DM", type: "OMV", title: "Flamingo" }, at: 5 });
    db.putMusicPair("youtube:none", { type: "", at: 6 });
    db.putMusicPair("youtube:none", { type: "ATV", at: 7 });
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.musicPair("youtube:CVe_AuaoQJk")).toEqual({ type: "ATV", pair: { videoId: "Uh6dkL1M9DM", type: "OMV", title: "Flamingo" }, at: 5 });
    expect(again.musicPair("youtube:none")).toEqual({ type: "ATV", at: 7 });
    expect(again.musicPair("youtube:other")).toBeUndefined();
    again.close();
  });

  it("a guest's videos search for a copy is kept by its key across a replaced library and a restart", () => {
    const db = new LibraryDb(dbFile());
    db.markPairSearched("youtube:CVe_AuaoQJk", 5);
    db.markPairSearched("youtube:CVe_AuaoQJk", 9);
    db.putMusicPair("youtube:CVe_AuaoQJk", { type: "ATV", at: 10 });
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.pairSearched("youtube:CVe_AuaoQJk")).toBe(9);
    expect(again.pairSearched("youtube:other")).toBeUndefined();
    again.close();
  });

  it("migrates schema 1 in place and keeps a backup", () => {
    const tracks = ids.map((id, i) => t(id, { title: "Song " + i, source: id.startsWith("sc:") ? "soundcloud" : undefined,
      downloaded: i === 0, fileName: i === 0 ? "a.opus" : undefined }));
    schema1(tracks, [mine]);
    const db = new LibraryDb(dbFile());
    const got = db.loadAll();
    expect(got.tracks.map((x) => x.id)).toEqual(ids);
    for (const x of got.tracks) {
      expect(x.songId).toBe("song:" + x.id);
      expect(db.songOf(x.id)).toBe("song:" + x.id);
      expect(db.tracksOfSong("song:" + x.id)).toEqual([x.id]);
    }
    expect(got.tracks.map(({ songId: _s, ...rest }) => rest)).toEqual(JSON.parse(JSON.stringify(tracks)));
    expect(got.playlists).toEqual([mine]);
    expect(db.query("addedAt", true, "song 2")).toBe(ids[2]);
    db.close();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(3);
      expect((d.prepare("SELECT id FROM songs ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id))
        .toEqual(ids.map((id) => "song:" + id).sort());
    });
    raw(dbFile() + ".schema1.bak", (d) => {
      expect(version(d)).toBe(1);
      expect((d.prepare("SELECT id FROM tracks ORDER BY seq").all() as Array<{ id: string }>).map((r) => r.id)).toEqual(ids);
      expect((d.prepare("PRAGMA table_info(tracks)").all() as Array<{ name: string }>).map((c) => c.name)).not.toContain("song_id");
    });
    rmSync(dbFile() + ".schema1.bak");
    const again = new LibraryDb(dbFile());
    expect(again.loadAll().tracks.map((x) => x.songId)).toEqual(ids.map((id) => "song:" + id));
    again.close();
    expect(existsSync(dbFile() + ".schema1.bak")).toBe(false);
  });

  it("a migration that fails leaves the schema 1 file as it was", () => {
    schema1([t("a"), t("b"), t("c")], [mine], (x) => x.id === "b" ? '{"localVideo": ' : JSON.stringify(x));
    const before = raw(dbFile(), (d) => d.prepare("SELECT id, seq, data FROM tracks ORDER BY seq").all());
    expect(() => new LibraryDb(dbFile())).toThrow();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(1);
      expect(d.prepare("SELECT id, seq, data FROM tracks ORDER BY seq").all()).toEqual(before);
      expect((d.prepare("PRAGMA table_info(tracks)").all() as Array<{ name: string }>).map((c) => c.name)).not.toContain("song_id");
      expect((d.prepare("SELECT name FROM sqlite_master WHERE name IN ('songs', 'song_keys', 'video_links')").all())).toEqual([]);
      expect((d.prepare("SELECT data FROM playlists").all() as Array<{ data: string }>).map((r) => JSON.parse(r.data))).toEqual([mine]);
    });
    raw(dbFile() + ".schema1.bak", (d) => {
      expect(version(d)).toBe(1);
      expect(d.prepare("SELECT id, seq, data FROM tracks ORDER BY seq").all()).toEqual(before);
    });
    open();
    expect(lib.getLibrary().tracks).toEqual([]);
    lib.closeLibrary();
    expect(raw(dbFile(), version)).toBe(1);
  });

  it("a migrated library opens through the library with every id in place", () => {
    schema1(ids.map((id) => t(id)), [mine]);
    open();
    expect(lib.getLibrary().tracks.map((x) => [x.id, x.songId])).toEqual(ids.map((id) => [id, "song:" + id]));
    expect(lib.getLibrary().playlists).toEqual([mine]);
    expect(lib.trackById("sc:1234")?.songId).toBe("song:sc:1234");
  });

  it("a new track gets its own song", () => {
    open();
    expect(lib.addTrack(sent("n1")).songId).toBe("song:n1");
    expect(lib.addTrack(sent("n2")).songId).toBe("song:n2");
    lib.addPlaylist("PL1", "List", "", [sent("n3")]);
    expect(lib.trackById("n3")?.songId).toBe("song:n3");
    open();
    expect(lib.getLibrary().tracks.map((x) => x.songId)).toEqual(["song:n1", "song:n2", "song:n3"]);
    lib.closeLibrary();
    const db = new LibraryDb(dbFile());
    expect(db.songOf("n1")).toBe("song:n1");
    expect(db.songOf("nope")).toBeUndefined();
    expect(db.tracksOfSong("song:n2")).toEqual(["n2"]);
    expect(db.tracksOfSong("song:nope")).toEqual([]);
    db.close();
    expect(raw(dbFile(), (d) => d.prepare("SELECT id FROM songs ORDER BY id").all())).toEqual(
      [{ id: "song:n1" }, { id: "song:n2" }, { id: "song:n3" }]);
  });

  it("a library moved from library.v2.json has its songs", () => {
    writeJson({ tracks: [t("j1", { localVideo: "/videos/j1.mkv", videoOffsetMs: -500, duration: 30 }), t("j2")], playlists: [] });
    open();
    expect(lib.getLibrary().tracks.map((x) => x.songId)).toEqual(["song:j1", "song:j2"]);
    lib.closeLibrary();
    const db = new LibraryDb(dbFile());
    expect(db.tracksOfSong("song:j1")).toEqual(["j1"]);
    db.close();
    expect(existsSync(dbFile() + ".schema1.bak")).toBe(false);
    const rows = raw(dbFile(), links);
    expect(rows.map((r) => [r.song_id, r.source, r.copy_id])).toEqual([["song:j1", "file", "/videos/j1.mkv"]]);
    expect(JSON.parse(rows[0].map)).toEqual([{ from: 0, to: 0, videoAt: -0.5 }]);
  });

  it("a track's linked video is its song's video file: two stay side by side, and removing the track leaves the song's", async () => {
    const one = join(dir, "one.mkv"), two = join(dir, "two.mp4");
    writeFileSync(one, "v"); writeFileSync(two, "v");
    open();
    lib.addTrack(sent("v1"));
    lib.addTrack(sent("v2"));
    const now = () => { lib.closeLibrary(); const r = raw(dbFile(), links); open(); return r.map((x) => [x.song_id, x.copy_id]); };
    lib.songStore().putVideoLink({ songId: "song:v1", source: "file", id: one, map: [], data: { how: "file", state: "linked", at: 1 } });
    lib.songStore().putVideoLink({ songId: "song:v1", source: "file", id: two, map: [], data: { how: "file", state: "linked", at: 2 } });
    lib.addTrack({ ...sent("v1"), title: "again" });
    expect(now()).toEqual([["song:v1", one], ["song:v1", two]]);
    expect(lib.trackById("v1")?.localVideo).toBeUndefined();
  });

  it("a newer schema is still refused", () => {
    raw(dbFile(), (d) => d.exec("PRAGMA user_version = 4"));
    expect(() => new LibraryDb(dbFile())).toThrow("library.db is schema 4; this build reads 3");
  });

  it("a key is a claim per copy: two songs may hold one ISRC", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a"), t("b")], playlists: [] });
    const isrc = { kind: "isrc" as const, value: "USRC17607839", how: "declared" as const, copy: "youtube:a" };
    db.addKey("song:a", isrc);
    db.addKey("song:a", isrc);
    db.addKey("song:a", { ...isrc, kind: "mbid" });
    expect(db.keyClaimsOfSong("song:a")).toHaveLength(2);
    db.addKey("song:b", { ...isrc, copy: "youtube:b" });
    expect(db.songsOfKey(isrc)).toEqual(["song:a", "song:b"]);
    expect(db.songOfKey(isrc)).toBe("song:a");
    expect(db.keysOfSong("song:b")).toEqual([{ ...isrc, copy: "youtube:b" }]);
    expect(db.songOfKey({ kind: "acoustid", value: "x" })).toBeUndefined();
    db.close();
  });

  it("separate takes a copy's keys with it", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a"), t("b", { songId: "song:a" })], playlists: [] });
    db.addKey("song:a", { kind: "isrc", value: "I1", how: "declared", copy: "youtube:a" });
    db.addKey("song:a", { kind: "isrc", value: "I2", how: "declared", copy: "youtube:b" });
    expect(db.keysOfSong("song:a").map((k) => k.value)).toEqual(["I1", "I2"]);
    db.setTrackSong("b", "song:b");
    expect(db.keysOfSong("song:a").map((k) => k.value)).toEqual(["I1"]);
    expect(db.keysOfSong("song:b").map((k) => k.value)).toEqual(["I2"]);
    db.close();
  });

  it("a song keeps its data across a restart", () => {
    const db = new LibraryDb(dbFile());
    db.write({ tracks: [t("a")], dropTracks: [], playlists: [], dropPlaylists: [] });
    expect(db.songData("song:a")).toEqual({});
    expect(db.songData("song:nope")).toEqual({});
    db.setSongData("song:a", { playFrom: "youtube:a" });
    db.write({ tracks: [t("a", { title: "again" })], dropTracks: [], playlists: [], dropPlaylists: [] });
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.songData("song:a").playFrom).toBe("youtube:a");
    again.setSongData("song:new", { playFrom: "downloaded:x" });
    expect(again.songData("song:new")).toEqual({ playFrom: "downloaded:x" });
    again.close();
  });

  it("tracks an older build gave linked videos: each is the song's video file, and the tracks keep none", () => {
    const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a", { localVideo: "/videos/a.mkv", localVideoQuality: { estimated: false, height: 1080 } }),
                                 t("b", { songId: "song:a", localVideo: "/videos/b.mkv" })] });
    db.write({ ...none, tracks: [t("a", { localVideo: "/videos/a.mkv", title: "again" })] });
    db.close();
    const paths = () => raw(dbFile(), (d) => links(d).map((l) => `${l.song_id} ${l.copy_id}`).sort());
    expect(paths()).toEqual(["song:a /videos/a.mkv", "song:a /videos/b.mkv"]);
    expect(raw(dbFile(), (d) => d.prepare("SELECT count(*) AS n FROM tracks WHERE instr(data, 'localVideo') > 0").get())).toEqual({ n: 0 });
    const again = new LibraryDb(dbFile());
    again.write({ ...none, tracks: [t("b", { songId: "song:a" })] });
    expect(again.videoLinks("song:a").find((l) => l.id === "/videos/a.mkv")?.data).toMatchObject({ how: "file", state: "linked", height: 1080 });
    again.close();
    expect(paths()).toEqual(["song:a /videos/a.mkv", "song:a /videos/b.mkv"]);
  });

  it("a video file's map survives the saves of a track that still names it", () => {
    const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
    const db = new LibraryDb(dbFile());
    const mapOf = () => db.videoLinks("song:a").find((l) => l.source === "file")?.map;
    db.write({ ...none, tracks: [t("a", { duration: 200, localVideo: "/videos/a.mkv", videoOffsetMs: 250 })] });
    expect(mapOf()).toEqual([{ from: 0, to: 0, videoAt: 0.25 }]);
    const two = [{ from: 0, to: 60, videoAt: 0.25, user: true as const }, { from: 70, to: 200, videoAt: 90, user: true as const }];
    db.setVideoMap("song:a", "file", "/videos/a.mkv", two);
    db.write({ ...none, tracks: [t("a", { duration: 200, localVideo: "/videos/a.mkv", videoOffsetMs: 750, title: "again" })] });
    expect(mapOf()).toEqual(two);
    db.close();
  });

  it("renaming a track keeps the user's map of its linked file while its lead is not known", () => {
    const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a", { duration: 200, localVideo: "/v/a.mkv", videoOffsetMs: 250 })] });
    db.putLead("song:a", "soundcloud:1", 0, "window");
    db.setVideoMap("song:a", "file", "/v/a.mkv", [{ from: 0, to: 200, videoAt: 0.5, user: true }]);
    db.write({ ...none, tracks: [t("a", { duration: 200, localVideo: "/v/a.mkv", videoOffsetMs: 250, title: "renamed" })] });
    expect(db.videoLinks("song:a").find((l) => l.source === "file")?.map).toEqual([{ from: 0, to: 200, videoAt: 0.5, user: true }]);
    db.close();
  });

  it("a copy's lead dropped as its file changes: the reference moves to the next measured copy, or goes with the last", () => {
    const db = new LibraryDb(dbFile());
    db.putLead("song:a", "downloaded:a", 0, "window");
    db.putLead("song:a", "youtube:a", 0.5, "switch");
    db.dropCopyLead("song:a", "downloaded:a");
    expect([...db.leads("song:a").keys()]).toEqual(["youtube:a"]);
    expect(db.songData("song:a").leadRef).toBe("youtube:a");
    db.dropCopyLead("song:a", "nothing:1");
    expect(db.songData("song:a").leadRef).toBe("youtube:a");
    db.dropCopyLead("song:a", "youtube:a");
    expect(db.leads("song:a").size).toBe(0);
    expect(db.songData("song:a")).not.toHaveProperty("leadRef");
    db.close();
  });

  it("a plain map of a linked file waits in its track's time until a lead places it", () => {
    const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
    const db = new LibraryDb(dbFile());
    const file = () => db.videoLinks("song:a").find((l) => l.source === "file");
    db.putLead("song:a", "soundcloud:1", 0, "window");
    db.write({ ...none, tracks: [t("a", { duration: 200, localVideo: "/v/a.mkv", videoOffsetMs: 250 })] });
    expect(file()).toMatchObject({ map: [{ from: 0, to: 0, videoAt: 0.25 }], data: { reanchor: "youtube:a" } });
    db.write({ ...none, tracks: [t("b", { duration: 200, localVideo: "/v/b.mkv" })] });
    expect(db.videoLinks("song:b")[0].data.reanchor).toBe("youtube:b");
    db.putLead("song:c", "soundcloud:2", 0, "window");
    db.putLead("song:c", "youtube:c", 1.5, "window");
    db.write({ ...none, tracks: [t("c", { duration: 200, localVideo: "/v/c.mkv", videoOffsetMs: 250 })] });
    expect(db.videoLinks("song:c")[0].map).toEqual([{ from: -1.5, to: -1.5, videoAt: 0.25 }]);
    expect(db.videoLinks("song:c")[0].data).not.toHaveProperty("reanchor");
    db.close();
  });

  it("a made map an older build wrote over with its plain one comes back when the track's video moves to its song", () => {
    const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a", { duration: 200 })] });
    db.close();
    const two = [{ from: 0, to: 60, videoAt: 0.25 }, { from: 70, to: 200, videoAt: 90 }];
    raw(dbFile(), (d) => {
      d.exec(`UPDATE tracks SET data = json_set(data, '$.localVideo', '/v/a.mkv', '$.videoOffsetMs', 250) WHERE id = 'a'`);
      d.prepare("INSERT INTO video_links (song_id, source, copy_id, map, data) VALUES ('song:a', 'file', '/v/a.mkv', ?, ?)")
        .run('[{"from":0,"to":200,"videoAt":0.25}]', JSON.stringify({ made: two, offsetMs: 250 }));
    });
    const again = new LibraryDb(dbFile());
    const l = again.videoLinks("song:a").find((x) => x.source === "file");
    expect(l?.map).toEqual(two);
    expect(l?.data).toMatchObject({ how: "file", state: "linked" });
    expect(again.loadAll().tracks[0]).not.toHaveProperty("localVideo");
    expect(again.loadAll().tracks[0]).not.toHaveProperty("videoOffsetMs");
    again.close();
  });

  it("a track that changes song leaves the song's video files with it", () => {
    const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a", { localVideo: "/videos/a.mkv" }), t("b", { songId: "song:a", localVideo: "/videos/a.mkv" }),
                                 t("c", { songId: "song:a", localVideo: "/videos/c.mkv" })] });
    db.setTrackSong("c", "song:x");
    db.setTrackSong("b", "song:y");
    db.close();
    expect(raw(dbFile(), (d) => links(d).map((l) => `${l.song_id} ${l.copy_id}`)))
      .toEqual(["song:a /videos/a.mkv", "song:a /videos/c.mkv"]);
  });

  it("the last track of a song going takes the song with it", () => {
    const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a", { localVideo: "/videos/a.mkv" }), t("b", { songId: "song:a" }), t("c")] });
    db.setSongData("song:a", { playFrom: "youtube:a" });
    db.addKey("song:a", { kind: "isrc", value: "USRC17607839", how: "declared", copy: "" });
    db.close();
    raw(dbFile(), (d) => d.exec("INSERT INTO video_links (song_id, source, copy_id, map) VALUES ('song:a', 'youtube', 'a', '[]')"));
    const again = new LibraryDb(dbFile());
    again.write({ ...none, dropTracks: ["b"] });
    again.write({ ...none, dropTracks: ["a"], tracks: [t("d", { songId: "song:a" })] });
    expect(again.songData("song:a")).toEqual({ playFrom: "youtube:a" });
    expect(again.songOfKey({ kind: "isrc", value: "USRC17607839" })).toBe("song:a");
    again.write({ ...none, dropTracks: ["d"] });
    expect(again.songData("song:a")).toEqual({});
    expect(again.songOfKey({ kind: "isrc", value: "USRC17607839" })).toBe("song:a");
    again.close();
    raw(dbFile(), (d) => {
      expect(d.prepare("SELECT COUNT(*) AS n FROM songs WHERE id = 'song:a'").get()).toEqual({ n: 0 });
      expect(d.prepare("SELECT COUNT(*) AS n FROM key_claims WHERE copy = 'song:a'").get()).toEqual({ n: 1 });
      expect(links(d)).toEqual([]);
      expect(d.prepare("SELECT id FROM songs").all()).toEqual([{ id: "song:c" }]);
    });
  });

  it("keptCopy follows the track's song; outside the library it refuses", async () => {
    open();
    lib.addTrack(sent("k1"));
    expect(lib.keptCopy("k1")).toBeUndefined();
    expect(lib.setKeptCopy("k1", "youtube:k1")).toBe(true);
    expect(lib.keptCopy("k1")).toBe("youtube:k1");
    open();
    expect(lib.keptCopy("k1")).toBe("youtube:k1");
    expect(lib.setKeptCopy("k1", null)).toBe(true);
    expect(lib.keptCopy("k1")).toBeUndefined();
    open();
    expect(lib.keptCopy("k1")).toBeUndefined();
    expect(lib.setKeptCopy("nope", "youtube:nope")).toBe(false);
    expect(lib.keptCopy("nope")).toBeUndefined();
    lib.setKeptCopy("k1", "downloaded:k1");
    await lib.removeTrack("k1", false);
    expect(lib.keptCopy("k1")).toBeUndefined();
    expect(lib.setKeptCopy("k1", "youtube:k1")).toBe(false);
    lib.addTrack(sent("k1"));
    lib.saveLibraryNow();
    expect(lib.keptCopy("k1")).toBeUndefined();
  });
});

function reference(d: LibraryData, key: SortKey, asc: boolean, filter: string): string[] {
  const title = (x: LibraryTrack) => x.metadata?.cleanTitle || x.title;
  const artist = (x: LibraryTrack) => x.metadata?.artist || x.channel;
  const needle = fold(filter);
  const names = (x: LibraryTrack) => [x.title, x.metadata?.cleanTitle, x.metadata?.artist, x.channel, x.metadata?.album];
  const rows = d.tracks.filter((x) => !needle || names(x).some((n) => fold(n ?? "").includes(needle)));
  const cmpOf = (a: LibraryTrack, b: LibraryTrack) => {
    if (key === "title") return fold(title(a)) < fold(title(b)) ? -1 : fold(title(a)) > fold(title(b)) ? 1 : 0;
    if (key === "channel") return fold(artist(a)) < fold(artist(b)) ? -1 : fold(artist(a)) > fold(artist(b)) ? 1 : 0;
    const va = key === "duration" ? a.duration : a.addedAt, vb = key === "duration" ? b.duration : b.addedAt;
    return va < vb ? -1 : va > vb ? 1 : 0;
  };
  return rows.map((x, i) => [x, i] as const)
    .sort(([a, i], [b, j]) => (asc ? cmpOf(a, b) : cmpOf(b, a)) || i - j).map(([x]) => x.id);
}

describe("identity", () => {
  const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
  const IDENTITY = ["copies", "merges", "apart", "prints", "checks"];
  const link = { kind: "likely" as const, why: "same title", at: 5 };
  const copy = (songId: string, source: string, id: string, used = 10): StoredCopy =>
    ({ songId, source, id, state: "merged", link, data: { title: id, artists: ["A"], duration: 200 }, used });
  const isrc = (how: StoredKey["how"], copy = ""): StoredKey => ({ kind: "isrc", value: "USRC17607839", how, copy });

  it("the reads asked per row of an answer prepare their statement once", () => {
    const d = new LibraryDb(":memory:");
    const read = () => {
      d.copiesOfSong("song:a"); d.keysOfSong("song:a"); d.checkOf("youtube:a", "soundcloud");
      d.storedPrint("youtube:a"); d.songOfKey({ kind: "isrc", value: "USRC17607839" });
    };
    read();
    const prepare = vi.spyOn((d as unknown as { db: DatabaseSync }).db, "prepare");
    read();
    expect(prepare).not.toHaveBeenCalled();
    d.close();
  });

  function schema2(tracks: LibraryTrack[]): void {
    const old = new DatabaseSync(dbFile());
    old.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE tracks (
        id TEXT PRIMARY KEY, seq INTEGER NOT NULL, added_at REAL NOT NULL, duration REAL NOT NULL,
        title_key TEXT NOT NULL, artist_key TEXT NOT NULL, hay TEXT NOT NULL, data TEXT NOT NULL,
        song_id TEXT NOT NULL);
      CREATE TABLE playlists (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE songs (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE song_keys (kind TEXT NOT NULL, value TEXT NOT NULL, song_id TEXT NOT NULL,
        PRIMARY KEY (kind, value));
      CREATE TABLE video_links (song_id TEXT NOT NULL, source TEXT NOT NULL, copy_id TEXT NOT NULL,
        map TEXT NOT NULL, PRIMARY KEY (song_id, source, copy_id));
      PRAGMA user_version = 2;`);
    const put = old.prepare(
      "INSERT INTO tracks (id, seq, added_at, duration, title_key, artist_key, hay, data, song_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    tracks.forEach((x, i) => put.run(x.id, i, x.addedAt, x.duration, x.title.toLowerCase(), x.channel.toLowerCase(),
      `${x.title} ${x.channel} `.toLowerCase(), JSON.stringify(x), "song:" + x.id));
    old.exec("INSERT INTO songs (id, data) SELECT song_id, '{}' FROM tracks");
    old.exec("INSERT INTO song_keys (kind, value, song_id) VALUES ('isrc', 'GBAYE0601498', 'song:a')");
    old.close();
  }
  const columns = (d: DatabaseSync, table: string) =>
    (d.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
  const tables = (d: DatabaseSync) =>
    (d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name);

  it("a schema-2 file gains the identity tables and becomes schema 3", () => {
    schema2([t("a"), t("b", { source: "soundcloud" })]);
    const db = new LibraryDb(dbFile());
    expect(db.loadAll().tracks.map((x) => [x.id, x.songId])).toEqual([["a", "song:a"], ["b", "song:b"]]);
    expect(db.keysOfSong("song:a")).toEqual([{ kind: "isrc", value: "GBAYE0601498", how: "inferred", copy: "youtube:a" }]);
    db.close();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(3);
      expect(tables(d)).not.toContain("song_keys");
      expect(columns(d, "key_claims")).toEqual(["kind", "value", "copy", "how", "source", "at"]);
      expect(tables(d)).toEqual(expect.arrayContaining(IDENTITY));
    });
    raw(dbFile() + ".schema2.bak", (d) => expect(version(d)).toBe(2));
    const again = new LibraryDb(dbFile());
    expect(again.loadAll().tracks).toHaveLength(2);
    expect(again.keyClaimsOfSong("song:a")).toHaveLength(1);
    again.close();
  });

  it("schema 2 becomes 3: each key its copy's claim; a key whose copy left is the song's first copy's, inferred", () => {
    schema2([t("a", { addedAt: 5 }), t("b", { source: "soundcloud", addedAt: 3 }), t("c")]);
    raw(dbFile(), (d) => {
      d.exec("ALTER TABLE song_keys ADD COLUMN how TEXT NOT NULL DEFAULT 'inferred'");
      d.exec("ALTER TABLE song_keys ADD COLUMN copy TEXT NOT NULL DEFAULT ''");
      d.exec("UPDATE tracks SET song_id = 'song:a' WHERE id = 'b'");
      d.exec(`INSERT INTO song_keys (kind, value, song_id, how, copy) VALUES
        ('isrc', 'I-KEPT', 'song:a', 'declared', 'soundcloud:b'),
        ('mbid', 'M-GONE', 'song:a', 'sound', 'tidal:gone'),
        ('acoustid', 'A-C', 'song:c', 'sound', 'youtube:c'),
        ('isrc', 'I-BARE', 'song:z', 'deezer', '')`);
    });
    const db = new LibraryDb(dbFile());
    expect(db.keyClaimsOfSong("song:a")).toEqual([
      { kind: "isrc", value: "GBAYE0601498", how: "inferred", copy: "soundcloud:b" },
      { kind: "isrc", value: "I-KEPT", how: "declared", copy: "soundcloud:b" },
      { kind: "mbid", value: "M-GONE", how: "inferred", copy: "soundcloud:b" }]);
    expect(db.keysOfSong("song:c")).toEqual([{ kind: "acoustid", value: "A-C", how: "sound", copy: "youtube:c" }]);
    expect(db.keysOfSong("song:z")).toEqual([{ kind: "isrc", value: "I-BARE", how: "deezer", copy: "" }]);
    db.close();
  });

  it("a schema 2 to 3 migration that fails leaves schema 2, and the next open makes the same claims", () => {
    schema2([t("a")]);
    raw(dbFile(), (d) => d.exec("CREATE TABLE key_claims (kind TEXT NOT NULL)"));
    expect(() => new LibraryDb(dbFile())).toThrow();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(2);
      expect(d.prepare("SELECT COUNT(*) AS n FROM song_keys").get()).toEqual({ n: 1 });
      d.exec("DROP TABLE key_claims");
    });
    const db = new LibraryDb(dbFile());
    expect(db.keysOfSong("song:a")).toEqual([{ kind: "isrc", value: "GBAYE0601498", how: "inferred", copy: "youtube:a" }]);
    db.close();
  });

  it("a new file has the identity tables at schema 3", () => {
    new LibraryDb(dbFile()).close();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(3);
      expect(columns(d, "key_claims")).toEqual(["kind", "value", "copy", "how", "source", "at"]);
      expect(tables(d)).toEqual(expect.arrayContaining(IDENTITY));
    });
  });

  it("a heard head is stored as a head, and a file from before heads reads its prints as whole", () => {
    const db = new LibraryDb(dbFile());
    db.putPrint("youtube:h", { duration: 216, raw: [1, 2], compressed: "AQ", head: true }, 1);
    db.putPrint("youtube:i", { duration: 216, raw: [1, 2], compressed: "AQ", head: true, from: 6.5 }, 1);
    db.putPrint("downloaded:f", { duration: 216, raw: [1, 2], compressed: "AQ" }, 1);
    expect(db.storedPrint("youtube:h")).toEqual({ duration: 216, raw: [1, 2], compressed: "AQ", head: true });
    expect(db.storedPrint("youtube:i")).toEqual({ duration: 216, raw: [1, 2], compressed: "AQ", head: true, from: 6.5 });
    expect(db.storedPrint("downloaded:f")).toEqual({ duration: 216, raw: [1, 2], compressed: "AQ" });
    db.putPrint("youtube:h", { duration: 216, raw: [1, 2], compressed: "AQ" }, 2);
    expect(db.storedPrint("youtube:h")?.head).toBeUndefined();
    db.close();
    raw(dbFile(), (d) => {
      d.exec("DROP TABLE prints");
      d.exec("CREATE TABLE prints (copy TEXT PRIMARY KEY, duration REAL NOT NULL, raw BLOB, compressed TEXT NOT NULL, at REAL NOT NULL)");
      d.prepare("INSERT INTO prints (copy, duration, raw, compressed, at) VALUES ('soundcloud:old', 200, NULL, 'AQ', 1)").run();
    });
    const again = new LibraryDb(dbFile());
    expect(again.storedPrint("soundcloud:old")).toEqual({ duration: 200, raw: [], compressed: "AQ" });
    again.putPrint("soundcloud:new", { duration: 9, raw: [3], compressed: "x", head: true, from: 4 }, 1);
    expect(again.storedPrint("soundcloud:new")).toMatchObject({ head: true, from: 4 });
    again.close();
  });

  it("a check keeps its rules version, and a file from before it reads its checks as version 0", () => {
    const db = new LibraryDb(dbFile());
    db.noteCheck("youtube:a", "soundcloud", false, 5, 3);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 5, found: false, rules: 3 });
    db.close();
    raw(dbFile(), (d) => {
      d.exec("DROP TABLE checks");
      d.exec(`CREATE TABLE checks (copy TEXT NOT NULL, source TEXT NOT NULL, at REAL NOT NULL, found INTEGER NOT NULL,
        PRIMARY KEY (copy, source))`);
      d.prepare("INSERT INTO checks (copy, source, at, found) VALUES ('youtube:b', 'soundcloud', 1, 0)").run();
    });
    const again = new LibraryDb(dbFile());
    expect(again.checkOf("youtube:b", "soundcloud")).toEqual({ at: 1, found: false });
    again.noteCheck("youtube:b", "soundcloud", true, 2, 4);
    expect(again.checkOf("youtube:b", "soundcloud")).toEqual({ at: 2, found: true, rules: 4 });
    again.close();
    raw(dbFile(), (d) => expect(version(d)).toBe(3));
  });

  it("the copies a source answered about under older rules, oldest answer first; a failed ask is no answer", () => {
    const db = new LibraryDb(dbFile());
    db.noteCheck("youtube:a", "acoustid", true, 3);
    db.noteCheck("youtube:b", "acoustid", true, 1, 8);
    db.noteCheck("youtube:c", "acoustid", true, 2, 9);
    db.noteFailed("youtube:d", "acoustid", 0);
    expect(db.checksUnder("acoustid", 9)).toEqual(["youtube:b", "youtube:a"]);
    expect(db.checksUnder("acoustid", 1)).toEqual(["youtube:a"]);
    expect(db.checksUnder("soundcloud", 9)).toEqual([]);
    db.close();
  });

  it("a failed ask is counted apart from a miss, an answer resets the count, and a file from before the column reads none", () => {
    const db = new LibraryDb(dbFile());
    db.noteFailed("youtube:a", "soundcloud", 1);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 1, found: false, fails: 1 });
    db.noteFailed("youtube:a", "soundcloud", 2);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 2, found: false, fails: 2 });
    db.noteCheck("youtube:a", "bandcamp", true, 1);
    db.noteFailed("youtube:a", "bandcamp", 3);
    expect(db.checkOf("youtube:a", "bandcamp")).toEqual({ at: 3, found: false, fails: 1 });
    db.noteCheck("youtube:a", "soundcloud", false, 4, 5);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 4, found: false, rules: 5 });
    db.noteFailed("youtube:a", "soundcloud", 5);
    db.noteCheck("youtube:a", "soundcloud", true, 6);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 6, found: true });
    db.noteFailed("youtube:b", "soundcloud", 7);
    expect(db.checksSince(0).map((c) => c.at)).not.toContain(7);
    expect([...db.checkedCopies("soundcloud")]).toEqual(["youtube:a"]);
    db.close();
    raw(dbFile(), (d) => {
      d.exec("DROP TABLE checks");
      d.exec(`CREATE TABLE checks (copy TEXT NOT NULL, source TEXT NOT NULL, at REAL NOT NULL, found INTEGER NOT NULL,
        rules INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (copy, source))`);
      d.prepare("INSERT INTO checks (copy, source, at, found, rules) VALUES ('youtube:c', 'soundcloud', 8, 0, 5)").run();
    });
    const again = new LibraryDb(dbFile());
    expect(again.checkOf("youtube:c", "soundcloud")).toEqual({ at: 8, found: false, rules: 5 });
    again.noteFailed("youtube:c", "soundcloud", 9);
    expect(again.checkOf("youtube:c", "soundcloud")).toEqual({ at: 9, found: false, fails: 1 });
    again.close();
    raw(dbFile(), (d) => expect(version(d)).toBe(3));
  });

  it("keys are found by their claimant through an index", () => {
    new LibraryDb(dbFile()).close();
    raw(dbFile(), (d) => {
      const plan = d.prepare("EXPLAIN QUERY PLAN SELECT kind FROM key_claims WHERE copy = ?").all("x") as Array<{ detail: string }>;
      expect(plan.map((r) => r.detail).join(" ")).toContain("key_claims_copy");
    });
  });

  it("a stronger claim by the same copy replaces a weaker one; a song's key is its strongest claim", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a"), t("b")], playlists: [] });
    db.putCopy(copy("song:a", "soundcloud", "sc:1"));
    db.addKey("song:a", isrc("inferred", "youtube:a"));
    db.addKey("song:a", isrc("declared", "soundcloud:sc:1"));
    expect(db.keysOfSong("song:a")).toEqual([isrc("declared", "soundcloud:sc:1")]);
    db.addKey("song:a", isrc("sound", "youtube:a"));
    db.addKey("song:a", isrc("inferred", "youtube:a"));
    expect(db.keyClaimsOfSong("song:a")).toEqual([isrc("sound", "youtube:a"), isrc("declared", "soundcloud:sc:1")]);
    expect(db.keysOfSong("song:a")).toEqual([isrc("declared", "soundcloud:sc:1")]);
    db.addKey("song:b", isrc("declared", "youtube:b"));
    expect(db.keysOfSong("song:b")).toEqual([isrc("declared", "youtube:b")]);
    expect(db.songsOfKey(isrc("inferred"))).toEqual(["song:a", "song:b"]);
    db.dropKey(isrc("inferred"), "song:b");
    expect(db.songsOfKey(isrc("inferred"))).toEqual(["song:a"]);
    db.close();
  });

  it("a song's own keys move to another song; a copy's follow the copy, a dropped row's go to the song it left for", () => {
    const db = new LibraryDb(":memory:");
    db.putCopy(copy("song:a", "soundcloud", "sc:1"));
    db.addKey("song:a", { kind: "isrc", value: "I1", how: "declared", copy: "" });
    db.addKey("song:a", { kind: "mbid", value: "M1", how: "inferred", copy: "soundcloud:sc:1" });
    db.addKey("song:a", { kind: "acoustid", value: "A1", how: "sound", copy: "soundcloud:sc:1" });
    db.moveKeys("song:a", "song:b", "soundcloud:sc:1");
    expect(db.keysOfSong("song:a").map((k) => k.value).sort()).toEqual(["A1", "I1", "M1"]);
    db.dropCopy("soundcloud", "sc:1");
    db.moveKeys("song:a", "song:b", "soundcloud:sc:1");
    expect(db.keysOfSong("song:a").map((k) => k.value)).toEqual(["I1"]);
    expect(db.keysOfSong("song:b").map((k) => k.value).sort()).toEqual(["A1", "M1"]);
    db.moveKeys("song:b", "song:c");
    expect(db.keysOfSong("song:b")).toEqual([]);
    expect(db.keysOfSong("song:c").map((k) => k.value).sort()).toEqual(["A1", "M1"]);
    db.close();
  });

  it("a copy stored as founding its song by a key link reads as its own link", () => {
    const db = new LibraryDb(dbFile());
    db.putCopy({ ...copy("song:v", "youtube", "v"), link: { kind: "key", why: "played", at: 1 } });
    db.putCopy({ ...copy("song:v", "soundcloud", "sc:1"), link: { kind: "key", why: "isrc", at: 1 } });
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.storedCopy("youtube", "v")?.link).toEqual({ kind: "own", why: "played", at: 1 });
    expect(again.storedCopy("soundcloud", "sc:1")?.link).toEqual({ kind: "key", why: "isrc", at: 1 });
    again.close();
  });

  it("an older file's sound comparisons become sound facts of their pairs' evidence", () => {
    new LibraryDb(dbFile()).close();
    raw(dbFile(), (d) => d.exec(`CREATE TABLE sound_checked (a TEXT NOT NULL, b TEXT NOT NULL, at REAL NOT NULL, PRIMARY KEY (a, b));
      INSERT INTO sound_checked (a, b, at) VALUES ('youtube:a', 'youtube:b', 7)`));
    const db = new LibraryDb(dbFile());
    expect(db.wasSoundChecked("youtube:b", "youtube:a")).toBe(7);
    db.close();
    raw(dbFile(), (d) => expect(tables(d)).not.toContain("sound_checked"));
    new LibraryDb(dbFile()).close();
  });

  it("songOfCopy finds library tracks first, then copies", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a"), t("sc:1", { source: "soundcloud" }), t("b", { songId: "song:a" })], playlists: [] });
    expect(db.songOfCopy("youtube", "a")).toBe("song:a");
    expect(db.songOfCopy("youtube", "b")).toBe("song:a");
    expect(db.songOfCopy("soundcloud", "sc:1")).toBe("song:sc:1");
    expect(db.songOfCopy("downloaded", "sc:1")).toBe("song:sc:1");
    expect(db.songOfCopy("youtube", "sc:1")).toBeUndefined();
    expect(db.songOfCopy("soundcloud", "a")).toBeUndefined();
    db.putCopy(copy("song:a", "soundcloud", "a"));
    expect(db.songOfCopy("soundcloud", "a")).toBe("song:a");
    db.putCopy(copy("song:zzz", "youtube", "b"));
    expect(db.songOfCopy("youtube", "b")).toBe("song:a");
    expect(db.songOfCopy("youtube", "nope")).toBeUndefined();
    db.close();
  });

  it("copies are stored, touched, listed and dropped", () => {
    const db = new LibraryDb(dbFile());
    const c = { ...copy("song:a", "soundcloud", "sc:1"), state: "offered" as const,
      data: { title: "T", artists: ["A", "B"], duration: 201.5, pageUrl: "https://example.com/t", videoType: "omv" as const } };
    db.putCopy(c);
    db.putCopy(copy("song:a", "youtube", "v"));
    db.putCopy(copy("song:b", "youtube", "w"));
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.copiesOfSong("song:a")).toEqual([c, copy("song:a", "youtube", "v")]);
    again.touchCopy("soundcloud", "sc:1", 99);
    expect(again.copiesOfSong("song:a")[0].used).toBe(99);
    again.putCopy({ ...c, songId: "song:b", state: "merged" });
    expect(again.copiesOfSong("song:a").map((x) => x.id)).toEqual(["v"]);
    expect(again.songOfCopy("soundcloud", "sc:1")).toBe("song:b");
    again.dropCopy("youtube", "v");
    expect(again.copiesOfSong("song:a")).toEqual([]);
    expect(again.songOfCopy("youtube", "v")).toBeUndefined();
    again.close();
  });

  it("apart pairs are stored once in order", () => {
    const db = new LibraryDb(":memory:");
    db.setApart("b", "a", 1);
    db.setApart("a", "b", 2);
    db.setApart("c", "b", 3);
    expect(db.isApart("a", "b")).toBe(true);
    expect(db.isApart("b", "a")).toBe(true);
    expect(db.isApart("a", "c")).toBe(false);
    expect(db.apartOf("a")).toEqual(["b"]);
    expect(db.apartOf("b").sort()).toEqual(["a", "c"]);
    db.clearApart("b", "a");
    expect(db.isApart("a", "b")).toBe(false);
    expect(db.apartOf("a")).toEqual([]);
    db.close();
    const d = new LibraryDb(dbFile());
    d.setApart("youtube:z", "soundcloud:a", 1);
    d.setApart("soundcloud:a", "youtube:z", 2);
    d.close();
    expect(raw(dbFile(), (r) => r.prepare("SELECT a, b, at FROM apart").all()))
      .toEqual([{ a: "soundcloud:a", b: "youtube:z", at: 2 }]);
  });

  it("merges are logged and the last one moving a copy is found", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("sc:1", { source: "soundcloud", songId: "song:a" }), t("c", { songId: "song:a" })] });
    const keys = [isrc("declared", "soundcloud:sc:1")];
    const first = db.logMerge({ at: 1, into: "song:a", from: "song:sc:1", tracks: [{ id: "sc:1", link }],
      copies: ["youtube:v"], keys, fromData: { playFrom: "soundcloud:sc:1" } });
    const second = db.logMerge({ at: 2, into: "song:a", from: "song:c", tracks: [{ id: "c", link: null }],
      copies: [], keys: [], fromData: {} });
    expect(second).toBeGreaterThan(first);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.lastMergeOf("song:a", "soundcloud:sc:1")).toEqual({ id: first, at: 1, into: "song:a", from: "song:sc:1",
      tracks: [{ id: "sc:1", link }], copies: ["youtube:v"], keys, fromData: { playFrom: "soundcloud:sc:1" } });
    expect(again.lastMergeOf("song:a", "youtube:v")?.id).toBe(first);
    expect(again.lastMergeOf("song:a", "youtube:c")?.id).toBe(second);
    expect(again.lastMergeOf("song:a", "downloaded:c")?.id).toBe(second);
    expect(again.lastMergeOf("song:b", "soundcloud:sc:1")).toBeUndefined();
    expect(again.lastMergeOf("song:a", "youtube:nope")).toBeUndefined();
    expect(again.lastMergeOf("song:a", "downloaded:sc:1")?.id).toBe(first);
    expect(again.lastMergeOf("song:a", "youtube:sc:1")).toBeUndefined();
    expect(again.lastMergeOf("song:a", "soundcloud:c")).toBeUndefined();
    const third = again.logMerge({ at: 3, into: "song:a", from: "song:d", tracks: [], copies: ["youtube:v"], keys: [], fromData: {} });
    expect(again.lastMergeOf("song:a", "youtube:v")?.id).toBe(third);
    expect(again.lastMergeOf("song:a", "youtube:v", third)?.id).toBe(first);
    again.close();
  });

  it("the last track going keeps what melo learned", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a", { localVideo: "/videos/a.mkv" })] });
    db.setSongData("song:a", { playFrom: "youtube:a" });
    db.addKey("song:a", isrc("declared", "youtube:a"));
    db.putCopy(copy("song:a", "soundcloud", "sc:1"));
    db.putPrint("youtube:a", { duration: 200, raw: [1, 2, 3], compressed: "AQAA" }, 7);
    db.setApart("youtube:a", "soundcloud:sc:9", 7);
    db.noteCheck("youtube:a", "soundcloud", true, 7);
    db.write({ ...none, dropTracks: ["a"] });
    expect(db.songData("song:a")).toEqual({});
    expect(db.keysOfSong("song:a")).toEqual([isrc("declared", "")]);
    expect(db.copiesOfSong("song:a").map((c) => c.id)).toEqual(["sc:1"]);
    expect(db.storedPrint("youtube:a")?.raw).toEqual([1, 2, 3]);
    expect(db.isApart("youtube:a", "soundcloud:sc:9")).toBe(true);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 7, found: true });
    db.close();
    raw(dbFile(), (d) => {
      expect(d.prepare("SELECT COUNT(*) AS n FROM songs WHERE id = 'song:a'").get()).toEqual({ n: 0 });
      expect(links(d)).toEqual([]);
    });
  });

  it("setTrackSong moves a track to another song", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a"), t("b")] });
    db.setTrackSong("b", "song:a");
    expect(db.songOf("b")).toBe("song:a");
    expect(db.tracksOfSong("song:a")).toEqual(["a", "b"]);
    db.setTrackSong("a", "song:new");
    expect(db.tracksOfSong("song:new")).toEqual(["a"]);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.loadAll().tracks.map((x) => [x.id, x.songId])).toEqual([["a", "song:new"], ["b", "song:a"]]);
    again.close();
    expect(raw(dbFile(), (d) => d.prepare("SELECT COUNT(*) AS n FROM songs WHERE id = 'song:new'").get())).toEqual({ n: 1 });
  });

  it("prune drops old copies of songs without library tracks only", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.putCopy(copy("song:a", "soundcloud", "old-kept", 1));
    db.putCopy(copy("song:gone", "soundcloud", "old", 1));
    db.putCopy(copy("song:gone", "soundcloud", "new", 100));
    db.putPrint("soundcloud:old", { duration: 1, raw: [1], compressed: "x" }, 1);
    db.noteCheck("soundcloud:old", "youtube", false, 1);
    db.putPrint("soundcloud:new", { duration: 1, raw: [1], compressed: "x" }, 1);
    expect(db.pruneCopies(50)).toBe(1);
    expect(db.copiesOfSong("song:a").map((c) => c.id)).toEqual(["old-kept"]);
    expect(db.copiesOfSong("song:gone").map((c) => c.id)).toEqual(["new"]);
    expect(db.storedPrint("soundcloud:old")).toBeUndefined();
    expect(db.checkOf("soundcloud:old", "youtube")).toBeUndefined();
    expect(db.storedPrint("soundcloud:new")).toBeDefined();
    expect(db.pruneCopies(50)).toBe(0);
    db.close();
  });

  it("prune drops the keys of songs it left with no tracks and no copies, and no others", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    const key = (value: string): StoredKey => ({ kind: "isrc", value, how: "declared", copy: "" });
    db.addKey("song:a", key("A"));
    db.putCopy(copy("song:kept", "soundcloud", "new", 100));
    db.addKey("song:kept", key("K"));
    db.putCopy(copy("song:dead", "soundcloud", "old", 1));
    db.addKey("song:dead", key("D"));
    db.addKey("song:none", key("N"));
    db.putCopy(copy("song:half", "soundcloud", "old2", 1));
    db.putCopy(copy("song:half", "soundcloud", "new2", 100));
    db.addKey("song:half", key("H"));
    expect(db.pruneCopies(50)).toBe(2);
    expect(db.keysOfSong("song:a").map((k) => k.value)).toEqual(["A"]);
    expect(db.keysOfSong("song:kept").map((k) => k.value)).toEqual(["K"]);
    expect(db.keysOfSong("song:dead")).toEqual([]);
    expect(db.keysOfSong("song:none").map((k) => k.value)).toEqual(["N"]);
    expect(db.keysOfSong("song:half").map((k) => k.value)).toEqual(["H"]);
    db.close();
  });

  it("prune keeps a library track's print and drops a removed track's", () => {
    const db = new LibraryDb(":memory:");
    db.write({ ...none, tracks: [t("b"), t("c"), t("sc:1", { source: "soundcloud", downloaded: true })] });
    const p = { duration: 1, raw: [5], compressed: "x" };
    db.putPrint("youtube:b", p, 1);
    db.noteCheck("youtube:b", "soundcloud", false, 1);
    db.putPrint("youtube:c", p, 1);
    db.noteCheck("youtube:c", "soundcloud", true, 1);
    db.putPrint("downloaded:sc:1", p, 1);
    db.putPrint("soundcloud:sc:1", p, 1);
    db.putPrint("soundcloud:recent", p, 100);
    db.write({ ...none, dropTracks: ["b"] });
    db.putCopy(copy("song:gone", "youtube", "c", 1));
    expect(db.pruneCopies(50)).toBe(1);
    expect(db.songOfCopy("youtube", "c")).toBe("song:c");
    expect(db.storedPrint("youtube:c")).toEqual(p);
    expect(db.checkOf("youtube:c", "soundcloud")).toEqual({ at: 1, found: true });
    expect(db.storedPrint("downloaded:sc:1")).toEqual(p);
    expect(db.storedPrint("soundcloud:sc:1")).toEqual(p);
    expect(db.storedPrint("youtube:b")).toBeUndefined();
    expect(db.checkOf("youtube:b", "soundcloud")).toBeUndefined();
    expect(db.storedPrint("soundcloud:recent")).toEqual(p);
    db.close();
  });

  it("prints round-trip", () => {
    const db = new LibraryDb(dbFile());
    const p = { duration: 213.37, raw: [0, 1, 2147483647, 2147483648, 3735928559, 4294967295], compressed: "AQADtEmUaEkS" };
    db.putPrint("youtube:a", p, 5);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.storedPrint("youtube:a")).toEqual(p);
    expect(again.storedPrint("youtube:nope")).toBeUndefined();
    const q = { duration: 1, raw: [], compressed: "" };
    again.putPrint("youtube:a", q, 6);
    expect(again.storedPrint("youtube:a")).toEqual(q);
    again.close();
  });

  it("prints stored before the pieces table are indexed in the background after launch", async () => {
    const db = new LibraryDb(dbFile());
    db.write({ tracks: [t("a")], dropTracks: [], playlists: [], dropPlaylists: [] });
    const raw40 = (seed: number) => Array.from({ length: 400 }, (_, i) => (Math.imul(i + seed * 1000, 0x9e3779b1) ^ seed) >>> 0);
    for (let i = 0; i < 60; i++) db.putPrint(`youtube:${i}`, { duration: 200, raw: raw40(i), compressed: "" }, 1);
    db.close();
    raw(dbFile(), (d) => d.exec("DROP TABLE pieces; DROP TABLE print_ids;"));
    const count = () => raw(dbFile(), (d) => (d.prepare("SELECT COUNT(DISTINCT print) AS n FROM pieces").get() as { n: number }).n);
    open();
    expect(count()).toBe(0);
    await vi.waitFor(() => expect(count()).toBe(60), { timeout: 5000, interval: 20 });
  });

  it("suggestions keep their own table: a scan's offer an earlier build stored as a copy goes, schema 3 stays", () => {
    const db = new LibraryDb(dbFile());
    db.write({ tracks: [t("a"), t("b"), t("c")], dropTracks: [], playlists: [], dropPlaylists: [] });
    const scanLink = { kind: "sound" as const, why: "scan", at: 4 };
    db.putCopy({ songId: "song:a", source: "youtube", id: "b", state: "offered", link: scanLink, data: { title: "b", artists: [] }, used: 4 });
    db.putCopy({ songId: "song:a", source: "soundcloud", id: "s1", state: "offered", link: { kind: "likely", why: "metadata", at: 4 },
                 data: { title: "s1", artists: [] }, used: 4 });
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.copiesOfSong("song:a").map((c) => c.id)).toEqual(["s1"]);
    again.putSuggestion({ song: "song:a", track: "b", source: "youtube", id: "b", fine: "different", at: 5 });
    again.putSuggestion({ song: "song:c", track: "b", source: "youtube", id: "b", fine: "", at: 6 });
    expect(again.suggestionsOf("song:a")).toEqual([{ song: "song:a", track: "b", source: "youtube", id: "b", fine: "different", at: 5 }]);
    expect(again.suggestionsOf("song:c")).toHaveLength(1);
    again.putSuggestion({ song: "song:c", track: "a", source: "youtube", id: "a", fine: "", at: 7 });
    again.moveSuggestions("song:c", "song:a");
    expect(again.suggestionsOf("song:a").map((x) => x.id)).toEqual(["b", "a"]);
    expect(again.suggestionsOf("song:c")).toEqual([]);
    again.close();
    raw(dbFile(), (d) => expect(version(d)).toBe(3));
  });

  it("recordings MusicBrainz owes are rows of their own table, kept across a restart", () => {
    const db = new LibraryDb(dbFile());
    db.oweRecording("youtube:a", "m1", 5);
    db.oweRecording("youtube:b", "m2", 6);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.owedRecordings(10)).toEqual([{ copy: "youtube:a", mbid: "m1" }, { copy: "youtube:b", mbid: "m2" }]);
    again.paidRecording("youtube:a");
    expect(again.owedRecordings(1)).toEqual([{ copy: "youtube:b", mbid: "m2" }]);
    again.close();
    raw(dbFile(), (d) => expect(version(d)).toBe(3));
  });

  it("checks remember when a source was asked and whether it found the copy", () => {
    const db = new LibraryDb(":memory:");
    expect(db.checkOf("youtube:a", "soundcloud")).toBeUndefined();
    db.noteCheck("youtube:a", "soundcloud", false, 3);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 3, found: false });
    db.noteCheck("youtube:a", "soundcloud", true, 4);
    expect(db.checkOf("youtube:a", "soundcloud")).toEqual({ at: 4, found: true });
    expect(db.checkOf("youtube:a", "bandcamp")).toBeUndefined();
    db.close();
  });

  it("replaceAll empties the identity tables", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.addKey("song:a", isrc("declared"));
    db.putCopy(copy("song:a", "soundcloud", "sc:1"));
    db.logMerge({ at: 1, into: "song:a", from: "song:b", tracks: [], copies: ["soundcloud:sc:1"], keys: [], fromData: {} });
    db.setApart("x", "y", 1);
    db.putPrint("youtube:a", { duration: 1, raw: [1], compressed: "x" }, 1);
    db.noteCheck("youtube:a", "soundcloud", true, 1);
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    expect(db.keysOfSong("song:a")).toEqual([]);
    expect(db.copiesOfSong("song:a")).toEqual([]);
    expect(db.lastMergeOf("song:a", "soundcloud:sc:1")).toBeUndefined();
    expect(db.isApart("x", "y")).toBe(false);
    expect(db.storedPrint("youtube:a")).toBeUndefined();
    expect(db.checkOf("youtube:a", "soundcloud")).toBeUndefined();
    db.close();
  });
});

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
  db.settleSearch();

  for (const key of ["addedAt", "title", "channel", "duration"] as SortKey[])
    for (const asc of [true, false])
      for (const filter of ["", "n", "ni", "nig", "night", "NIGHT CITY", "夜", "夜光", "é", "été", "'", "\"hi\"", "zzzz", " "])
        it(`${key} ${asc ? "up" : "down"} ${JSON.stringify(filter)}`, () => {
          expect(db.query(key, asc, filter)).toBe(reference(lib200, key, asc, filter).join("\n"));
        });
});

describe("one row per song", () => {
  const lib3: LibraryData = { playlists: [], tracks: [
    t("a", { title: "Mid", channel: "Ann", addedAt: 1 }),
    t("b", { title: "Zed", channel: "Bob", addedAt: 2 }),
    t("sc:1", { title: "Aaa Cloud", channel: "Ann", addedAt: 3, source: "soundcloud", songId: "song:a" }),
  ] };

  it("one row per song keeps the earliest track", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll(lib3);
    expect(db.query("addedAt", false, "", true)).toBe("b\na");
    expect(db.query("title", true, "", true)).toBe("a\nb");
    expect(db.position("a", "title", true, "", true)).toBe(0);
    expect(db.position("b", "title", true, "", true)).toBe(1);
    expect(db.position("sc:1", "title", true, "", true)).toBe(-1);
    db.close();
  });

  it("a filter matching any copy shows the song", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll(lib3);
    for (const f of ["cloud", "cl", "c"]) {
      expect(db.query("title", true, f, true)).toBe("a");
      expect(db.position("a", "title", true, f, true)).toBe(0);
      expect(db.position("sc:1", "title", true, f, true)).toBe(-1);
    }
    expect(db.query("title", true, "zed", true)).toBe("b");
    expect(db.position("a", "title", true, "zed", true)).toBe(-1);
    db.close();
  });

  it("Off shows every track", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll(lib3);
    expect(db.query("title", true, "", false)).toBe("sc:1\na\nb");
    expect(db.query("title", true, "cloud", false)).toBe("sc:1");
    expect(db.position("sc:1", "title", true, "", false)).toBe(0);
    db.close();
  });

  const words = ["Night", "City", "night", "Blue", "夜光", "Été", "rain", "O'Brien"];
  const lib200: LibraryData = { playlists: [], tracks: Array.from({ length: 200 }, (_, i) => t(`t${String(i).padStart(4, "0")}`, {
    title: `${words[(i * 7) % 8]} ${words[(i * 3) % 8]} ${i}`, channel: words[(i * 5) % 8], duration: (i * 37) % 11,
    addedAt: (i * 13) % 17, songId: `song:s${(i * 61) % 97}`,
  })) };
  const reps = (filter: string, key: SortKey, asc: boolean): string[] => {
    const all = reference(lib200, key, asc, "");
    const hit = new Set(reference(lib200, key, asc, filter).map((id) => lib200.tracks.find((x) => x.id === id)!.songId));
    const first = new Map<string, string>();
    for (const x of lib200.tracks) if (!first.has(x.songId!)) first.set(x.songId!, x.id);
    const isRep = new Set(first.values());
    return all.filter((id) => isRep.has(id) && hit.has(lib200.tracks.find((x) => x.id === id)!.songId));
  };
  const db = new LibraryDb(":memory:");
  db.replaceAll(lib200);
  db.settleSearch();
  for (const key of ["addedAt", "title", "channel", "duration"] as SortKey[])
    for (const asc of [true, false])
      for (const filter of ["", "n", "ni", "night", "夜光", "zzzz"])
        it(`per song ${key} ${asc ? "up" : "down"} ${JSON.stringify(filter)}`, () => {
          const want = reps(filter, key, asc);
          expect(db.query(key, asc, filter, true)).toBe(want.join("\n"));
          for (const x of lib200.tracks) expect([x.id, db.position(x.id, key, asc, filter, true)]).toEqual([x.id, want.indexOf(x.id)]);
        });
});

describe("plays", () => {
  const PLAYS = ["plays", "likes", "scrobble_queue", "scrobble_sent"];
  const tables = (d: DatabaseSync) =>
    (d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name);
  const play = (key: string, at: number, extra: Partial<Omit<PlayRow, "id" | "ended">> = {}) =>
    ({ key, at, songId: "song:a", copy: "youtube:a", profile: "guest:Default", seconds: 100, duration: 200,
       track: { id: "a", title: "A" }, ...extra });

  it("a schema-2 file gains the play tables and becomes schema 3", () => {
    const first = new LibraryDb(dbFile());
    first.write({ tracks: [t("a"), t("b")], dropTracks: [], playlists: [], dropPlaylists: [] });
    first.close();
    raw(dbFile(), (d) => d.exec("DROP TABLE plays; DROP TABLE likes; DROP TABLE scrobble_queue; DROP TABLE scrobble_sent;"));
    raw(dbFile(), (d) => expect(tables(d)).not.toEqual(expect.arrayContaining(["plays"])));
    const db = new LibraryDb(dbFile());
    expect(db.loadAll().tracks.map((x) => x.id)).toEqual(["a", "b"]);
    db.addPlay(play("k1", 10));
    db.close();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(3);
      expect(tables(d)).toEqual(expect.arrayContaining(PLAYS));
      d.prepare("INSERT INTO tracks (id, seq, added_at, duration, title_key, artist_key, hay, data, song_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run("c", 2, 1, 60, "c", "c", "c c ", JSON.stringify(t("c")), "song:c");
    });
    const again = new LibraryDb(dbFile());
    expect(again.loadAll().tracks.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(again.playCount()).toBe(1);
    again.close();
  });

  it("a play is added once per key and ended with its seconds", () => {
    const db = new LibraryDb(":memory:");
    const { id, added } = db.addPlay(play("k1", 10, { seconds: 100 }));
    expect(added).toBe(true);
    expect(db.addPlay(play("k1", 10, { seconds: 130, copy: "soundcloud:s1" }))).toEqual({ id, added: false });
    expect(db.addPlay(play("k1", 10, { seconds: 90 }))).toEqual({ id, added: false });
    expect(db.playCount()).toBe(1);
    expect(db.openPlays()).toEqual([{ id, ...play("k1", 10, { seconds: 130, copy: "soundcloud:s1" }), ended: false }]);
    db.playSeconds("k1", 150, "soundcloud:s1");
    expect(db.openPlays()[0]).toMatchObject({ seconds: 150, copy: "soundcloud:s1" });
    expect(db.endPlay("k1", 180, "youtube:a")).toEqual({ id, ...play("k1", 10, { seconds: 180 }), ended: true });
    expect(db.openPlays()).toEqual([]);
    expect(db.endPlay("k1", 190, "youtube:a")).toBeUndefined();
    db.playSeconds("k1", 200, "youtube:a");
    expect(db.endPlay("nope", 1, "youtube:a")).toBeUndefined();
    expect(db.playsPage({ limit: 10 })).toEqual([{ id, ...play("k1", 10, { seconds: 180 }), ended: true }]);
    db.close();
  });

  it("a play sent again after a restart closed it opens again", () => {
    const db = new LibraryDb(":memory:");
    const { id } = db.addPlay(play("k1", 10, { seconds: 100 }));
    db.endPlay("k1", 110, "youtube:a");
    expect(db.addPlay(play("k1", 10, { seconds: 140 }))).toEqual({ id, added: false });
    expect(db.openPlays()).toEqual([{ id, ...play("k1", 10, { seconds: 140 }), ended: false }]);
    expect(db.endPlay("k1", 200, "youtube:a")).toMatchObject({ id, seconds: 200, ended: true });
    db.close();
  });

  it("pages run newest first without gaps or repeats", () => {
    const db = new LibraryDb(":memory:");
    db.tx(() => { for (let i = 0; i < 250; i++) db.addPlay(play(`k${i}`, 1000 + Math.floor(i / 2))); });
    const first = db.playsPage({ limit: 200 });
    const last = first[first.length - 1];
    const second = db.playsPage({ before: { at: last.at, id: last.id }, limit: 200 });
    expect([first.length, second.length]).toEqual([200, 50]);
    const ids = [...first, ...second].map((r) => r.id);
    expect(new Set(ids).size).toBe(250);
    ids.slice(1).forEach((x, i) => expect(x).toBeLessThan(ids[i]));
    expect(db.playsPage({ before: { at: second[49].at, id: second[49].id }, limit: 200 })).toEqual([]);
    db.close();
  });

  it("pages follow when a play began, not when it was written", () => {
    const db = new LibraryDb(":memory:");
    const later = db.addPlay(play("later", 50)).id;
    const earlier = db.addPlay(play("earlier", 40)).id;
    const latest = db.addPlay(play("latest", 60)).id;
    expect(db.playsPage({ limit: 10 }).map((r) => r.id)).toEqual([latest, later, earlier]);
    expect(db.playsPage({ before: { at: 50, id: later }, limit: 10 }).map((r) => r.id)).toEqual([earlier]);
    expect(db.playsPage({ before: { at: 60, id: latest }, limit: 1 }).map((r) => r.id)).toEqual([later]);
    for (const key of ["later", "earlier", "latest"]) db.endPlay(key, 120, "youtube:a");
    expect(db.missedPlays("lb", 0, 10).map((r) => r.id)).toEqual([earlier, later, latest]);
    expect(db.missedPlays("lb", 0, 10, earlier).map((r) => r.id)).toEqual([later, latest]);
    expect(db.missedPlays("lb", 0, 10, later).map((r) => r.id)).toEqual([latest]);
    db.close();
  });

  it("a profile page holds only that profile's plays", () => {
    const db = new LibraryDb(":memory:");
    db.addPlay(play("k1", 1, { profile: "guest:Default" }));
    db.addPlay(play("k2", 2, { profile: "browser:firefox" }));
    db.addPlay(play("k3", 3, { profile: "guest:Default" }));
    db.addPlay(play("k4", 4, { profile: "none" }));
    expect(db.playsPage({ profile: "guest:Default", limit: 10 }).map((r) => r.key)).toEqual(["k3", "k1"]);
    expect(db.playsPage({ profile: "guest:Default", before: { at: 3, id: 3 }, limit: 10 }).map((r) => r.key)).toEqual(["k1"]);
    expect(db.playsPage({ limit: 10 }).map((r) => r.key)).toEqual(["k4", "k3", "k2", "k1"]);
    expect(db.playProfiles()).toEqual(["browser:firefox", "guest:Default", "none"]);
    db.close();
  });

  it("clearing never lets a new play inherit a sent mark", () => {
    const db = new LibraryDb(dbFile());
    const old = db.addPlay(play("k1", 10)).id;
    db.endPlay("k1", 120, "youtube:a");
    const q = db.enqueueScrobble("lb", "played", "{}", 20, old);
    db.settleScrobble(q, "lb", old, 30);
    const live = db.addPlay(play("k3", 20)).id;
    db.endPlay("k3", 120, "youtube:a");
    const waiting = db.enqueueScrobble("lb", "played", "{\"x\":1}", 40, live);
    expect(db.enqueueScrobble("lb", "played", "{}", 41, old)).toBe(0);
    expect(db.enqueueScrobble("lb", "played", "{}", 41, live)).toBe(0);
    expect(db.clearPlays()).toBe(2);
    expect(db.playCount()).toBe(0);
    expect(db.dueScrobbles("lb", 100, 10).map((r) => r.id)).toEqual([waiting]);
    db.close();
    const again = new LibraryDb(dbFile());
    const fresh = again.addPlay(play("k2", 50)).id;
    expect(fresh).toBeGreaterThan(old);
    again.endPlay("k2", 120, "youtube:a");
    expect(again.missedPlays("lb", 0, 10).map((r) => r.id)).toEqual([fresh]);
    again.close();
  });

  it("missed plays skip sent, queued, open and old plays", () => {
    const db = new LibraryDb(":memory:");
    const ended = (key: string, at: number, profile = "guest:Default") => {
      const { id } = db.addPlay(play(key, at, { profile }));
      db.endPlay(key, 120, "youtube:a");
      return id;
    };
    ended("old", 5);
    const sent = ended("sent", 20);
    const queued = ended("queued", 21);
    const otherTarget = ended("other", 22);
    const late = ended("late", 40);
    const early = ended("early", 30);
    const work = ended("work", 35, "guest:Work");
    db.addPlay(play("open", 25));
    db.settleScrobble(db.enqueueScrobble("lb", "played", "{}", 50, sent), "lb", sent, 50);
    db.enqueueScrobble("lb", "played", "{}", 50, queued);
    db.settleScrobble(db.enqueueScrobble("lastfm", "played", "{}", 50, otherTarget), "lastfm", otherTarget, 50);
    db.settleScrobble(db.enqueueScrobble("lb", "liked", "{}", 50), "lb", 0, 50);
    expect(db.missedPlays("lb", 10, 100).map((r) => r.id)).toEqual([otherTarget, early, work, late]);
    expect(db.missedPlays("lb", 22, 100).map((r) => r.id)).toEqual([otherTarget, early, work, late]);
    expect(db.missedPlays("lb", 22.5, 100).map((r) => r.id)).toEqual([early, work, late]);
    expect(db.missedPlays("lb", 10, 2).map((r) => r.id)).toEqual([otherTarget, early]);
    expect(db.missedPlays("lb", 10, 100, early).map((r) => r.id)).toEqual([work, late]);
    expect(db.missedPlays("lb", 10, 100, undefined, ["guest:Default"]).map((r) => r.id)).toEqual([otherTarget, early, late]);
    expect(db.missedPlays("lb", 10, 100, undefined, []).map((r) => r.id)).toEqual([]);
    expect(db.missedPlays("lastfm", 10, 100).map((r) => r.id)).toEqual([sent, queued, early, work, late]);
    db.close();
  });

  it("the queue is due oldest first, retried, settled, trimmed and dropped per target", () => {
    const db = new LibraryDb(dbFile());
    const a = db.enqueueScrobble("lb", "played", "{\"n\":1}", 10, 7);
    const b = db.enqueueScrobble("lb", "liked", "{\"n\":2}", 11);
    const c = db.enqueueScrobble("lb", "played", "{\"n\":3}", 12, 8, true);
    db.enqueueScrobble("lastfm", "played", "{}", 13, 7);
    expect(db.scrobbleTargets()).toEqual(["lastfm", "lb"]);
    expect(db.dueScrobbles("lb", 11, 10).map((r) => r.id)).toEqual([a, b]);
    expect(db.dueScrobbles("lb", 100, 10)[2]).toEqual(
      { id: c, target: "lb", kind: "played", play: 8, payload: "{\"n\":3}", made: 12, tries: 0, nextAt: 12, past: true });
    db.retryScrobble(a, 1, 50);
    expect(db.dueScrobbles("lb", 40, 10).map((r) => r.id)).toEqual([b, c]);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.dueScrobbles("lb", 100, 10).map((r) => [r.id, r.tries])).toEqual([[b, 0], [c, 0], [a, 1]]);
    expect(again.trimScrobbles("lb", 1)).toBe(2);
    expect(again.dueScrobbles("lb", 100, 10).map((r) => r.id)).toEqual([c]);
    expect(again.dropScrobbles("lb")).toBe(1);
    expect(again.scrobbleTargets()).toEqual(["lastfm"]);
    again.close();
  });

  it("a like is one row per copy and profile", () => {
    const db = new LibraryDb(dbFile());
    expect(db.likeOf("youtube:a", "guest:Default")).toBeUndefined();
    db.setLike("youtube:a", "guest:Default", "song:a", "like", 5);
    db.setLike("youtube:a", "guest:Work", "song:a", "dislike", 6);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.likeOf("youtube:a", "guest:Default")).toEqual({ songId: "song:a", rating: "like", at: 5 });
    expect(again.likeOf("youtube:a", "guest:Work")).toEqual({ songId: "song:a", rating: "dislike", at: 6 });
    expect(again.likesOf("guest:Work")).toEqual([{ copy: "youtube:a", songId: "song:a", rating: "dislike", at: 6 }]);
    again.setLike("youtube:a", "guest:Default", "song:a", "none", 7);
    expect(again.likeOf("youtube:a", "guest:Default")).toBeUndefined();
    again.close();
  });

  it("one entry is removed from the history, with its sent marks", () => {
    const db = new LibraryDb(dbFile());
    const one = db.addPlay(play("k1", 1)).id;
    const two = db.addPlay(play("k2", 2)).id;
    db.settleScrobble(db.enqueueScrobble("lb", "played", "{}", 3, one), "lb", one, 3);
    db.settleScrobble(db.enqueueScrobble("lb", "played", "{}", 3, two), "lb", two, 3);
    expect(db.removePlay(one)).toBe(true);
    expect(db.removePlay(one)).toBe(false);
    expect(db.playsPage({ limit: 10 }).map((r) => r.id)).toEqual([two]);
    db.close();
    raw(dbFile(), (d) => expect(d.prepare("SELECT play FROM scrobble_sent").all().map((r) => Number(r.play))).toEqual([two]));
  });

  it("a settled delivery keeps no day count; the old table stays", () => {
    const db = new LibraryDb(dbFile());
    const { id } = db.addPlay(play("k1", 1));
    db.settleScrobble(db.enqueueScrobble("lb", "played", "{}", 1000, id), "lb", id, 1000);
    db.settleScrobble(db.enqueueScrobble("lb", "liked", "{}", 2000), "lb", 0, 2000);
    db.close();
    raw(dbFile(), (d) => {
      expect(Number((d.prepare("SELECT COUNT(*) AS n FROM scrobble_log").get() as { n: number }).n)).toBe(0);
      expect(d.prepare("SELECT target, play FROM scrobble_sent").all().map((r) => [r.target, Number(r.play)])).toEqual([["lb", id]]);
      expect(Number((d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version)).toBe(3);
    });
  });

  it("Clear history and Remove from history leave nothing of a play in the file", () => {
    const marker = (n: number) => `Zzqx${n}Marker`;
    const db = new LibraryDb(dbFile());
    for (let n = 0; n < 3; n++) db.addPlay(play(`k${n}`, n, { track: { id: "a", title: marker(n).repeat(40) } }));
    db.close();
    const holds = (n: number) => [dbFile(), `${dbFile()}-wal`].some((f) => existsSync(f) && readFileSync(f).includes(marker(n)));
    expect([0, 1, 2].map(holds)).toEqual([true, true, true]);
    const insecure = (x: LibraryDb) => (x as unknown as { db: DatabaseSync }).db.exec("PRAGMA secure_delete = OFF");
    const again = new LibraryDb(dbFile());
    insecure(again);
    again.removePlay(again.playsPage({ limit: 10 }).find((r) => r.key === "k0")!.id);
    expect([0, 1, 2].map(holds)).toEqual([false, true, true]);
    again.close();
    const third = new LibraryDb(dbFile());
    insecure(third);
    third.clearPlays();
    expect([0, 1, 2].map(holds)).toEqual([false, false, false]);
    third.close();
  });

  it("a renamed profile takes its plays, likes, deliveries, sent marks, day's count and past jobs along", () => {
    const db = new LibraryDb(":memory:");
    const old = db.addPlay(play("k1", 1, { profile: "guest:Old" })).id;
    db.addPlay(play("k2", 2, { profile: "guest:Other" }));
    db.setLike("youtube:a", "guest:Old", "song:a", "like", 3);
    db.setLike("youtube:b", "guest:Old", "song:b", "like", 4);
    db.setLike("youtube:b", "guest:New", "song:b", "dislike", 2);
    db.settleScrobble(db.enqueueScrobble("lb@guest:Old", "played", "{}", 5, old), "lb@guest:Old", old, 5);
    const q = db.enqueueScrobble("lb@guest:Old", "liked", "{}", 6);
    db.enqueueScrobble("lb@guest:Other", "liked", "{}", 6);
    db.setMeta("scrobblePast:lb@guest:Old", "{\"total\":3}");
    db.renameProfile("guest:Old", "guest:New");
    expect(db.playsPage({ limit: 10 }).map((r) => [r.key, r.profile])).toEqual([["k2", "guest:Other"], ["k1", "guest:New"]]);
    expect(db.likesOf("guest:New").map((l) => [l.copy, l.rating]).sort()).toEqual([["youtube:a", "like"], ["youtube:b", "like"]]);
    expect(db.likesOf("guest:Old")).toEqual([]);
    expect(db.scrobbleTargets()).toEqual(["lb@guest:New", "lb@guest:Other"]);
    expect(db.dueScrobbles("lb@guest:New", 100, 10).map((r) => r.id)).toEqual([q]);
    expect(db.enqueueScrobble("lb@guest:New", "played", "{}", 7, old)).toBe(0);
    db.endPlay("k1", 120, "youtube:a");
    expect(db.missedPlays("lb@guest:New", 0, 10, undefined, ["guest:New"])).toEqual([]);
    expect(db.metaKeys("scrobblePast:")).toEqual(["scrobblePast:lb@guest:New"]);
    expect(db.getMeta("scrobblePast:lb@guest:New")).toBe("{\"total\":3}");
    db.close();
  });

  it("open plays are read through their own index", () => {
    const db = new LibraryDb(":memory:");
    const plan = (db as unknown as { db: DatabaseSync }).db
      .prepare("EXPLAIN QUERY PLAN SELECT id FROM plays WHERE ended = 0 ORDER BY at, id").all() as Array<{ detail: string }>;
    expect(plan.map((r) => r.detail).join(" ")).toContain("plays_open");
    db.close();
  });

  it("a play after Clear history and a migration still takes a new id", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa")], playlists: [] });
    const blocker = `${dbFile()}.migrating-${process.pid}`;
    mkdirSync(blocker);
    open();
    const plays = lib.playStore();
    for (let n = 1; n <= 5; n++) plays.addPlay(play(`k${n}`, n));
    plays.clearPlays();
    rmSync(blocker, { recursive: true });
    expect(lib.migrateLibrary()).toMatchObject({ ok: true });
    expect(plays.addPlay(play("k6", 6)).id).toBe(6);
  });

  it("the History follows the library into library.db, and plays stay where the session writes them", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa")], playlists: [] });
    const blocker = `${dbFile()}.migrating-${process.pid}`;
    mkdirSync(blocker);
    open();
    expect(lib.libraryStatus().store).toBe("json");
    const plays = lib.playStore();
    const first = plays.addPlay(play("k1", 10)).id;
    plays.endPlay("k1", 120, "youtube:a");
    const q = plays.enqueueScrobble("lb", "played", "{}", 20, first);
    plays.setLike("youtube:a", "guest:Default", "song:a", "like", 21);
    plays.settleScrobble(plays.enqueueScrobble("lastfm", "played", "{}", 22, first), "lastfm", first, 22);
    rmSync(blocker, { recursive: true });
    expect(lib.migrateLibrary()).toMatchObject({ ok: true });
    expect(readdirSync(dir).filter((f) => f.includes(".migrating-"))).toEqual([]);
    const second = plays.addPlay(play("k2", 30)).id;
    expect(second).toBeGreaterThan(first);
    open();
    const after = lib.playStore();
    expect(after.playsPage({ limit: 10 }).map((r) => r.key)).toEqual(["k2", "k1"]);
    expect(after.dueScrobbles("lb", 100, 10).map((r) => r.id)).toEqual([q]);
    expect(after.likeOf("youtube:a", "guest:Default")).toMatchObject({ rating: "like" });
    expect(after.missedPlays("lastfm", 0, 10)).toEqual([]);
    expect(after.enqueueScrobble("lastfm", "played", "{}", 40, first)).toBe(0);
  });

  it("replaceAll leaves the History alone", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    const { id } = db.addPlay(play("k1", 1));
    db.endPlay("k1", 120, "youtube:a");
    db.setLike("youtube:a", "guest:Default", "song:a", "like", 2);
    const q = db.enqueueScrobble("lb", "played", "{}", 3, id);
    db.settleScrobble(db.enqueueScrobble("lastfm", "played", "{}", 3, id), "lastfm", id, 4);
    db.replaceAll({ tracks: [t("b")], playlists: [] });
    expect(db.playsPage({ limit: 10 }).map((r) => r.id)).toEqual([id]);
    expect(db.likeOf("youtube:a", "guest:Default")).toMatchObject({ rating: "like" });
    expect(db.dueScrobbles("lb", 10, 10).map((r) => r.id)).toEqual([q]);
    expect(db.enqueueScrobble("lastfm", "played", "{}", 5, id)).toBe(0);
    db.close();
  });
});

describe("private links survive a restart", () => {
  it("a track's and a copy's privateLink are kept and listed", () => {
    writeJson({ tracks: [], playlists: [] });
    open();
    lib.migrateLibrary();
    const sc = { id: "sc:1", title: "S", channel: "C", duration: 60, thumbnail: "", source: "soundcloud",
                 pageUrl: "https://soundcloud.com/a/one" };
    lib.addTrack({ ...sc, privateLink: true });
    lib.addTrack({ ...sc, id: "sc:2", pageUrl: "https://soundcloud.com/a/two" });
    lib.addTrack({ ...sc, id: "sc:2", pageUrl: "https://soundcloud.com/a/two", privateLink: true });
    lib.addTrack({ ...sc, id: "sc:3", pageUrl: "https://soundcloud.com/a/three" });
    lib.songStore().putCopy({ songId: "song:x", source: "soundcloud", id: "sc:9", state: "merged",
      link: { kind: "likely", why: "metadata", at: 1 },
      data: { title: "X", artists: ["A"], pageUrl: "https://soundcloud.com/a/nine", privateLink: true }, used: 1 });
    lib.saveLibraryNow();
    open();
    expect(lib.getLibrary().tracks.find((x) => x.id === "sc:1")?.privateLink).toBe(true);
    expect(lib.privatePages().sort()).toEqual(["https://soundcloud.com/a/nine", "https://soundcloud.com/a/one",
                                               "https://soundcloud.com/a/two"]);
  });
});

describe("video links and leads", () => {
  const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
  const columns = (d: DatabaseSync, table: string) =>
    (d.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
  const link = (map: StoredLink["map"]): StoredLink => ({ songId: "song:a", source: "youtube", id: "omv1", map,
    data: { how: "likely", state: "linked", title: "A (Official Video)", duration: 230, at: 7, unmatchedFrom: 180.3 } });

  it("a link keeps its map and data across a restart", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a")] });
    db.putVideoLink(link([{ from: 0, to: 60, videoAt: 12 }, { from: 75, to: 200, videoAt: 90, user: true, score: 0.8 }]));
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.videoLinks("song:a")).toEqual(
      [link([{ from: 0, to: 60, videoAt: 12 }, { from: 75, to: 200, videoAt: 90, user: true, score: 0.8 }])]);
    raw(dbFile(), (d) => d.exec(`UPDATE video_links SET data = '{"how":"likely","state":"linked","at":7,"unmatchedFrom":"soon"}'`));
    expect(again.videoLinks("song:a")[0].data).toEqual({ how: "likely", state: "linked", at: 7 });
    again.setVideoMap("song:a", "youtube", "omv1", [{ from: 2, to: 50, videoAt: 14 }]);
    expect(again.videoLinks("song:a")[0]).toMatchObject({ map: [{ from: 2, to: 50, videoAt: 14 }], data: { how: "likely" } });
    again.dropVideoLink("song:a", "youtube", "omv1");
    expect(again.videoLinks("song:a")).toEqual([]);
    again.close();
  });

  it("a link's verdict, mapper and delay survive a restart", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a")] });
    for (const state of ["tooLong", "unmatched"] as const) {
      const l: StoredLink = { songId: "song:a", source: "youtube", id: "omv1", map: [],
        data: { how: "likely", state, at: 7, mapper: 3, delay: -40, triedOver: ["youtube:a", "soundcloud:1"] } };
      db.putVideoLink(l);
      expect(reread((d) => d.videoLinks("song:a"))).toEqual([l]);
    }
    raw(dbFile(), (d) => d.exec(`UPDATE video_links SET data = '{"how":"likely","state":"x","at":7,"mapper":"3","delay":null,"triedOver":[1]}'`));
    expect(reread((d) => d.videoLinks("song:a")[0].data)).toEqual({ how: "likely", state: "linked", at: 7 });
    db.close();
  });

  it("a file from before step 4 gains the data column and keeps its rows", () => {
    raw(dbFile(), (d) => d.exec(`
      CREATE TABLE video_links (song_id TEXT NOT NULL, source TEXT NOT NULL, copy_id TEXT NOT NULL,
        map TEXT NOT NULL, PRIMARY KEY (song_id, source, copy_id));
      INSERT INTO video_links VALUES ('song:a', 'file', '/videos/a.mkv', '[{"from":0,"to":200,"videoAt":1.25}]');
      PRAGMA user_version = 2;`));
    const db = new LibraryDb(dbFile());
    expect(db.videoLinks("song:a")).toEqual([{ songId: "song:a", source: "file", id: "/videos/a.mkv",
      map: [{ from: 0, to: 200, videoAt: 1.25 }], data: { how: "file", state: "linked", at: 0 } }]);
    db.close();
    raw(dbFile(), (d) => expect(columns(d, "video_links")).toEqual(["song_id", "source", "copy_id", "map", "data"]));
  });

  it("an older build's insert still works", () => {
    new LibraryDb(dbFile()).close();
    raw(dbFile(), (d) => d.exec(
      "INSERT INTO video_links (song_id, source, copy_id, map) VALUES ('song:a', 'file', '/videos/a.mkv', '[]')"));
    const db = new LibraryDb(dbFile());
    expect(db.videoLinks("song:a")).toEqual([{ songId: "song:a", source: "file", id: "/videos/a.mkv", map: [],
      data: { how: "file", state: "linked", at: 0 } }]);
    db.close();
  });

  it("user_version stays 2", () => {
    const db = new LibraryDb(dbFile());
    db.putLead("song:a", "youtube:a", 0, "print");
    db.close();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(3);
      expect(columns(d, "copy_leads")).toEqual(["song_id", "copy", "lead", "how", "at"]);
    });
  });

  it("leads survive a restart and drop with their song", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a"), t("b")] });
    db.putLead("song:a", "youtube:a", 0, "print");
    db.putLead("song:a", "soundcloud:sc:1", -1.25, "window");
    db.putLead("song:b", "youtube:b", 0.5, "user");
    db.close();
    const again = new LibraryDb(dbFile());
    expect([...again.leads("song:a")]).toEqual([
      ["youtube:a", { lead: 0, how: "print" }], ["soundcloud:sc:1", { lead: -1.25, how: "window" }]]);
    again.dropLeads("song:a", ["soundcloud:sc:1"]);
    expect([...again.leads("song:a").keys()]).toEqual(["youtube:a"]);
    again.write({ ...none, dropTracks: ["a"] });
    expect(again.leads("song:a").size).toBe(0);
    expect(again.leads("song:b").get("youtube:b")).toEqual({ lead: 0.5, how: "user" });
    again.dropLeads("song:b");
    expect(again.leads("song:b").size).toBe(0);
    again.close();
  });

  it("a lead names its song's recording time: the first copy measured becomes it", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.putLead("song:a", "soundcloud:sc:1", 0, "print");
    db.putLead("song:a", "youtube:a", 0.5, "print");
    expect(db.songData("song:a").leadRef).toBe("soundcloud:sc:1");
    db.close();
  });

  it("an older build's dropSong leaves leads a reopen drops: a re-added track gets none of them", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a"), t("b")] });
    db.putLead("song:b", "youtube:b", 0.75, "print");
    db.putLead("song:a", "youtube:a", 0, "print");
    db.close();
    raw(dbFile(), (d) => {
      d.exec("DELETE FROM tracks WHERE id = 'b'");
      for (const sql of ["DELETE FROM songs WHERE id = ?", "DELETE FROM video_links WHERE song_id = ?"])
        d.prepare(sql).run("song:b");
      d.exec(`INSERT INTO video_links (song_id, source, copy_id, map) VALUES ('song:gone', 'youtube', 'v', '[]');
        INSERT INTO video_links (song_id, source, copy_id, map) VALUES ('song:gone', 'file', '/v/x.mkv', '[]');`);
    });
    const again = new LibraryDb(dbFile());
    expect(again.leads("song:b").size).toBe(0);
    again.write({ ...none, tracks: [t("b")] });
    expect(again.leads("song:b").size).toBe(0);
    expect(again.leads("song:a").get("youtube:a")).toEqual({ lead: 0, how: "print" });
    expect(again.videoLinks("song:gone").map((l) => l.source)).toEqual(["file"]);
    again.close();
  });

  it("a song held only by a scan's offer an earlier build stored loses its links and leads at the reopen", () => {
    const db = new LibraryDb(dbFile());
    db.putCopy({ songId: "song:z", source: "youtube", id: "z", state: "offered", link: { kind: "sound", why: "scan", at: 4 },
                 data: { title: "z", artists: [] }, used: 4 });
    db.putLead("song:z", "youtube:z", 0, "print");
    db.putVideoLink({ ...link([]), songId: "song:z" });
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.videoLinks("song:z")).toEqual([]);
    expect(again.leads("song:z").size).toBe(0);
    again.close();
  });

  it("a song whose data does not parse does not stop the library opening, and its leads go", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("a")] });
    db.putLead("song:a", "youtube:a", 0, "print");
    db.close();
    raw(dbFile(), (d) => d.exec("UPDATE songs SET data = 'nope' WHERE id = 'song:a'"));
    const again = new LibraryDb(dbFile());
    expect(again.leads("song:a").size).toBe(0);
    again.close();
  });

  it("prune drops the links and leads of a song it leaves with no tracks and no copies", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.putCopy({ songId: "song:z", source: "soundcloud", id: "sc:9", state: "merged",
      link: { kind: "likely", why: "same title", at: 5 }, data: { title: "z", artists: ["A"] }, used: 1 });
    db.putLead("song:z", "soundcloud:sc:9", 0, "print");
    db.putVideoLink({ ...link([]), songId: "song:z" });
    db.putLead("song:a", "youtube:a", 0, "print");
    db.putVideoLink(link([]));
    db.pruneCopies(100);
    expect(db.videoLinks("song:z")).toEqual([]);
    expect(db.leads("song:z").size).toBe(0);
    expect(db.videoLinks("song:a")).toHaveLength(1);
    expect(db.leads("song:a").size).toBe(1);
    db.close();
  });

  it("moving a song's video data takes its video files too", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a"), t("b", { localVideo: "/v/b.mkv" })], playlists: [] });
    db.putVideoLink({ ...link([{ from: 0, to: 10, videoAt: 1 }]), songId: "song:b" });
    db.moveVideoData("song:b", "song:a", 0);
    expect(db.videoLinks("song:b")).toEqual([]);
    expect(db.videoLinks("song:a").map((l) => [l.source, l.id]).sort()).toEqual([["file", "/v/b.mkv"], ["youtube", "omv1"]]);
    db.close();
  });

  it("replaceAll empties links and leads", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    db.putVideoLink(link([]));
    db.putLead("song:a", "youtube:a", 0, "print");
    db.replaceAll({ tracks: [t("a")], playlists: [] });
    expect(db.videoLinks("song:a")).toEqual([]);
    expect(db.leads("song:a").size).toBe(0);
    db.close();
  });
});

describe("names", () => {
  const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
  const name = (field: StoredName["field"], value: string, extra: Partial<StoredName> = {}): StoredName =>
    ({ field, value, lang: "", origin: "ytm", role: "", copy: "", at: 1, ...extra });
  const YONEZU = "米津玄師";
  const lemon = (db: LibraryDb) => {
    db.write({ ...none, tracks: [t("x", { title: "Lemon", channel: "Ch" }), t("y", { title: "Other", channel: "Ch" })] });
    db.putNames("song:x", [
      name("artist", YONEZU, { lang: "ja" }),
      name("artist", "よねづけんし", { lang: "ja-Hira", role: "reading", origin: "generated" }),
      name("artist", "Yonezu Kenshi", { lang: "ja-Latn", origin: "mb" }),
    ]);
  };
  const NEEDLES = ["よねづ", "ヨネヅ", "yonezu", "米津", "ＬＥＭ"];
  const NAME_TABLES = ["names", "name_search", "name_grams", "rejected_recordings"];
  const tables = (d: DatabaseSync) =>
    (d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name);

  it("a schema-2 file gains the names tables and becomes schema 3", () => {
    const made = new LibraryDb(dbFile());
    made.write({ ...none, tracks: [t("a", { title: "Zebra Crossing" }), t("b")] });
    made.close();
    raw(dbFile(), (d) => {
      for (const x of ["names_fts", "name_search", "names", "name_grams", "rejected_recordings", "track_search"]) d.exec(`DROP TABLE IF EXISTS ${x}`);
      d.exec("DELETE FROM meta");
      expect(tables(d)).not.toContain("names");
    });
    const db = new LibraryDb(dbFile());
    expect(db.loadAll().tracks.map((x) => x.id)).toEqual(["a", "b"]);
    expect(db.query("addedAt", true, "zebra")).toBe("a");
    db.close();
    raw(dbFile(), (d) => {
      expect(version(d)).toBe(3);
      expect(tables(d)).toEqual(expect.arrayContaining([...NAME_TABLES, "names_fts"]));
      expect(d.prepare("SELECT t.id FROM tracks_fts f JOIN tracks t ON t.rowid = f.rowid WHERE tracks_fts MATCH ?").all('"zebra"'))
        .toEqual([{ id: "a" }]);
    });
  });

  it("a song is found by any of its names", () => {
    const db = new LibraryDb(":memory:");
    lemon(db);
    for (const n of NEEDLES) {
      expect([n, db.query("addedAt", true, n)]).toEqual([n, "x"]);
      expect([n, db.query("addedAt", true, n, true)]).toEqual([n, "x"]);
      expect([n, db.position("x", "addedAt", true, n)]).toEqual([n, 0]);
      expect([n, db.position("y", "addedAt", true, n, true)]).toEqual([n, -1]);
    }
    expect(db.query("addedAt", true, "lemonade")).toBe("");
    expect(db.query("addedAt", true, "lemons")).toBe("x");
    expect(db.position("x", "addedAt", true, "lemons")).toBe(0);
    db.close();
  });

  it("an older build's rewrite loses no name", () => {
    const db = new LibraryDb(dbFile());
    lemon(db);
    raw(dbFile(), (d) => {
      const x = { ...t("x", { title: "Remon Rewrite", channel: "Ch" }) };
      d.prepare(`INSERT INTO tracks (id, seq, added_at, duration, title_key, artist_key, hay, data, song_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title_key = excluded.title_key, hay = excluded.hay, data = excluded.data`)
        .run("x", 9, 1, 60, "remon rewrite", "ch", "remon rewrite ch ", JSON.stringify(x), "song:x");
    });
    expect(db.reconcileSearch()).toBe(1);
    expect(db.reconcileSearch()).toBe(0);
    for (const n of [...NEEDLES.slice(0, 4), "rewrite"]) expect([n, db.query("addedAt", true, n)]).toEqual([n, "x"]);
    expect(db.query("addedAt", true, "lemo")).toBe("");
    db.close();
  });

  it("names move with a merge and back with a separate", () => {
    const db = new LibraryDb(":memory:");
    db.write({ ...none, tracks: [t("a"), t("b")] });
    expect(db.putNames("song:a", [name("title", "Apple", { copy: "youtube:a" })])).toBe(1);
    expect(db.putNames("song:b", [name("title", "Banana", { copy: "youtube:b" }), name("title", "Berry")])).toBe(2);
    expect(db.putNames("song:b", [name("title", "Berry")])).toBe(0);
    db.moveNames("song:b", "song:a");
    expect(db.namesOf("song:a").map((n) => n.value).sort()).toEqual(["Apple", "Banana", "Berry"]);
    expect(db.namesOf("song:b")).toEqual([]);
    expect(db.query("addedAt", true, "banana")).toBe("a");
    db.moveNames("song:a", "song:b", "youtube:b");
    expect(db.namesOf("song:a").map((n) => n.value).sort()).toEqual(["Apple", "Berry"]);
    expect(db.namesOf("song:b")).toEqual([name("title", "Banana", { copy: "youtube:b" })]);
    expect(db.query("addedAt", true, "banana")).toBe("b");
    db.dropNames("song:b", "ytm");
    expect(db.namesOf("song:b")).toEqual([]);
    expect(db.query("addedAt", true, "banana")).toBe("");
    db.close();
  });

  it("an artist lookup, or its refusal, is kept across opens", () => {
    const file = join(tempDir("melo-mbartist-"), "library.db");
    let db = new LibraryDb(file);
    const a = { mbid: "m1", name: "N", sortName: "S", type: "Person", country: "JP", aliases: [], urls: [{ type: "youtube", url: "u" }] };
    expect(db.mbArtistOf("m1")).toBeUndefined();
    db.putMbArtist("m1", a, 1);
    db.putMbArtist("m2", null, 1);
    db.close();
    db = new LibraryDb(file);
    expect(db.mbArtistOf("m1")).toEqual(a);
    expect(db.mbArtistOf("m2")).toBeNull();
    db.close();
  });

  it("a copy's heard language moves and drops with its names", () => {
    const db = new LibraryDb(":memory:");
    db.write({ ...none, tracks: [t("a"), t("b")] });
    db.putSpeechLang("song:a", "youtube:a", "ja", 1);
    db.putSpeechLang("song:a", "youtube:b", "en", 1);
    db.putSpeechLang("song:a", "youtube:b", "zh", 2);
    expect(db.speechLangsOf("song:a")).toEqual(["ja", "zh"]);
    db.moveNames("song:a", "song:b", "youtube:b");
    expect(db.speechLangsOf("song:a")).toEqual(["ja"]);
    expect(db.speechLangsOf("song:b")).toEqual(["zh"]);
    db.moveNames("song:b", "song:a");
    expect(db.speechLangsOf("song:a")).toEqual(["ja", "zh"]);
    db.dropNames("song:a");
    expect(db.speechLangsOf("song:a")).toEqual([]);
    db.close();
  });

  it("owners by folded name", () => {
    const db = new LibraryDb(":memory:");
    db.putNames("artist:n:a", [name("artist", "ユキ")]);
    db.putNames("artist:n:b", [name("artist", "Yuki")]);
    db.putNames("song:c", [name("artist", "ユキ")]);
    expect(db.ownersNamed("artist", "ゆき", "artist:")).toEqual(["artist:n:a"]);
    expect(db.ownersNamed("artist", "yuki", "artist:")).toEqual(["artist:n:b"]);
    expect(db.ownersNamed("title", "ゆき", "artist:")).toEqual([]);
    db.close();
  });

  it("a source's page is kept by copy and origin, the latest one each", () => {
    const db = new LibraryDb(dbFile());
    db.putSourcePage("youtube:a", "vocadb", "https://vocadb.net/S/1", 5);
    db.putSourcePage("youtube:b", "vocadb", "https://vocadb.net/S/1", 6);
    db.putSourcePage("youtube:a", "lastfm", "https://last.fm/x", 7);
    db.putSourcePage("youtube:c", "vocadb", "https://vocadb.net/S/9", 8);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.sourcePagesOf(["youtube:a", "youtube:b"])).toEqual([{ origin: "vocadb", url: "https://vocadb.net/S/1" },
                                                                    { origin: "lastfm", url: "https://last.fm/x" }]);
    again.putSourcePage("youtube:a", "vocadb", "https://vocadb.net/S/2", 9);
    expect(again.sourcePagesOf(["youtube:a"]).map((p) => p.url)).toEqual(["https://last.fm/x", "https://vocadb.net/S/2"]);
    expect(again.sourcePagesOf([])).toEqual([]);
    again.close();
  });

  it("rejected recordings are kept until cleared", () => {
    const db = new LibraryDb(dbFile());
    db.rejectRecording("youtube:a", "m-1", "title differs", 5);
    db.rejectRecording("youtube:b", "m-2", "length differs", 6);
    db.rejectRecording("youtube:a", "m-3", "artist differs", 7);
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.rejectedRecordings()).toEqual([{ copy: "youtube:b", mbid: "m-2", why: "length differs" },
                                                 { copy: "youtube:a", mbid: "m-3", why: "artist differs" }]);
    again.clearRejected("youtube:b");
    expect(again.rejectedRecordings().map((r) => r.copy)).toEqual(["youtube:a"]);
    again.close();
  });

  it("a song's rejected recordings are read by its copies", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("a"), t("b", { songId: "song:a" }), t("c", { source: "soundcloud" })], playlists: [] });
    db.putCopy({ songId: "song:a", source: "deezer", id: "9", state: "merged", link: { kind: "likely", why: "t", at: 1 },
                 data: { title: "x", artists: [] }, used: 1 });
    for (const copy of ["youtube:a", "downloaded:b", "deezer:9", "youtube:c", "soundcloud:c", "youtube:gone"])
      db.rejectRecording(copy, "m", "title differs", 1);
    expect(db.rejectedRecordings("song:a").map((r) => r.copy)).toEqual(["deezer:9", "downloaded:b", "youtube:a"]);
    expect(db.rejectedRecordings("song:c").map((r) => r.copy)).toEqual(["soundcloud:c"]);
    expect(db.rejectedRecordings()).toHaveLength(6);
    db.close();
  });

  it("spacing, kana, long vowels and typos find a song; exact ones come alone", () => {
    const db = new LibraryDb(":memory:");
    db.write({ ...none, tracks: [
      t("m", { title: "memeしい", channel: "Aoris" }), t("c", { title: "クローンクローン", channel: "Atena" }),
      t("n", { title: "Song", channel: "sato noco" }), t("o", { title: "Meme Song", channel: "Other" }),
      t("r", { title: "Night", channel: "r-906" }), t("z", { title: "Unrelated", channel: "Nobody" }) ] });
    db.putNames("song:m", [name("title", "Meme Shii", { lang: "ja-Latn", origin: "generated" })]);
    const q = (f: string, perSong = false) => db.query("addedAt", true, f, perSong);
    for (const perSong of [false, true]) {
      for (const f of ["memeshii", "meme shii", "meme-shii", "ＭＥＭＥ　ＳＨＩＩ", "meme shī", "meme shi", "meme shiii", "memeshiii"])
        expect([f, q(f, perSong)]).toEqual([f, "m"]);
      for (const f of ["kuroon kuroon", "kuron", "kuroonkuroon", "clone"]) expect([f, q(f, perSong)]).toEqual([f, f === "clone" ? "" : "c"]);
      expect(q("satonoco", perSong)).toBe("n");
      expect(q("sato noko", perSong)).toBe("n");
      expect(q("r906", perSong)).toBe("r");
    }
    expect(q("meme")).toBe("m\no");
    expect(q("song")).toBe("n\no");
    expect(q("meme shoe")).toBe("");
    expect(q("nite")).toBe("");
    expect(q("zzzzzz")).toBe("");
    db.close();
  });

  it("near songs come nearest first, then in the page's order", () => {
    const db = new LibraryDb(":memory:");
    db.write({ ...none, tracks: [t("b", { title: "Kagamune", channel: "X" }), t("a", { title: "Kagamine", channel: "X" }),
                                  t("c", { title: "Rin", channel: "X" })] });
    expect(db.query("addedAt", true, "kagamine")).toBe("a");
    expect(db.query("addedAt", true, "kagaminex")).toBe("a\nb");
    expect(db.query("addedAt", false, "kagaminex")).toBe("a\nb");
    expect(db.position("b", "addedAt", true, "kagaminex")).toBe(1);
    db.close();
  });

  it("a name of any kind or origin is searched, typos too", () => {
    const db = new LibraryDb(":memory:");
    db.write({ ...none, tracks: [t("x", { title: "Song", channel: "Ch", metadata: { cleanTitle: "Song", artist: "Ch", album: "LP" } })] });
    db.settleSearch();
    db.putNames("song:x", [name("title", "Memeism", { origin: "musicbrainz-alias" as StoredName["origin"], role: "alias" as StoredName["role"] })]);
    db.putNames("song:x", [name("artist", "Ch")]);
    db.putNames("artist:vocadb:1", [name("artist", "Ch", { origin: "vocadb" as StoredName["origin"] }),
                                    name("artist", "かさねテト", { lang: "ja", origin: "vocadb" as StoredName["origin"] })]);
    for (const f of ["memeism", "memeizm", "kasane teto", "kasaneteto", "kasane tetto"]) expect([f, db.query("addedAt", true, f)]).toEqual([f, "x"]);
    db.close();
  });

  it("a song is found by its artist's other names, and its album's", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ tracks: [t("x", { title: "Song", channel: "\u83ca\u592b", metadata: { cleanTitle: "Song", artist: "\u83ca\u592b", album: "LP" } })],
                    playlists: [] });
    db.settleSearch();
    db.putNames("song:x", [{ field: "artist", value: "\u83ca\u592b", lang: "ja", origin: "ytm", role: "original", copy: "", at: 1 }]);
    expect(db.query("addedAt", true, "kikuo")).toBe("");
    db.putNames("artist:mb:1", [{ field: "artist", value: "\u83ca\u592b", lang: "ja", origin: "mb", role: "original", copy: "", at: 1 },
                                { field: "artist", value: "Kikuo", lang: "en", origin: "mb", role: "", copy: "", at: 1 }]);
    expect(db.query("addedAt", true, "kikuo")).toBe("x");
    db.putNames("album:n:lp|\u83ca\u592b", [{ field: "album", value: "Long Play", lang: "en", origin: "mb", role: "", copy: "", at: 1 }]);
    expect(db.query("addedAt", true, "long play")).toBe("x");
    db.close();
  });

  it("a name two copies gave stays with the song when one of them leaves, and goes along with it too", () => {
    const db = new LibraryDb(":memory:");
    const n = (copy: string) => ({ field: "title" as const, value: "Lemon", lang: "en", origin: "mb" as const, role: "" as const, copy, at: 1 });
    db.putNames("song:a", [n("youtube:a")]);
    db.putNames("song:a", [n("soundcloud:b")]);
    db.moveNames("song:a", "song:b", "soundcloud:b");
    expect(db.namesOf("song:a").map((x) => [x.value, x.copy])).toEqual([["Lemon", "youtube:a"]]);
    expect(db.namesOf("song:b").map((x) => [x.value, x.copy])).toEqual([["Lemon", "soundcloud:b"]]);
    db.moveNames("song:a", "song:c", "youtube:a");
    expect(db.namesOf("song:a")).toEqual([]);
    expect(db.namesOf("song:c").map((x) => x.value)).toEqual(["Lemon"]);
    db.putNames("song:d", [n("youtube:d"), n("soundcloud:e")].slice(0, 1));
    db.putNames("song:d", [n("soundcloud:e")]);
    db.dropNames("song:d", "mb", "youtube:d");
    expect(db.namesOf("song:d").map((x) => [x.value, x.copy])).toEqual([["Lemon", "soundcloud:e"]]);
    db.close();
  });

  it("a name two copies gave in one store, or met on a song merge, stays when one of them leaves", () => {
    const db = new LibraryDb(":memory:");
    const n = (copy: string) => ({ field: "title" as const, value: "Lemon", lang: "en", origin: "mb" as const, role: "" as const, copy, at: 1 });
    db.putNamesMany([["song:a", [n("youtube:a"), n("soundcloud:b")]]]);
    db.dropNames("song:a", "mb", "soundcloud:b");
    expect(db.namesOf("song:a").map((x) => [x.value, x.copy])).toEqual([["Lemon", "youtube:a"]]);
    db.putNames("song:c", [n("youtube:c")]);
    db.putNames("song:e", [n("youtube:e")]);
    db.moveNames("song:e", "song:c");
    db.dropNames("song:c", "mb", "youtube:c");
    expect(db.namesOf("song:c").map((x) => [x.value, x.copy])).toEqual([["Lemon", "youtube:e"]]);
    db.close();
  });

  it("an artist's names reach the search rows of its 100 songs, a turn later or at once for a search", async () => {
    const db = new LibraryDb(":memory:");
    const ids = Array.from({ length: 100 }, (_, i) => `x${String(i).padStart(3, "0")}`);
    db.replaceAll({ tracks: ids.map((id) => t(id, { title: `Song ${id}`, channel: "C", metadata: { cleanTitle: `Song ${id}`, artist: "Hachi" } })),
                    playlists: [] });
    db.settleSearch();
    for (const id of ids) db.putNames(`song:${id}`, [{ field: "artist", value: "Hachi", lang: "en", origin: "ytm", role: "original", copy: "", at: 1 }]);
    const names = (...en: string[]): StoredName[] => [{ field: "artist", value: "Hachi", lang: "en", origin: "mb", role: "original", copy: "", at: 1 },
      ...en.map((value) => ({ field: "artist" as const, value, lang: "en", origin: "mb" as const, role: "" as const, copy: "", at: 1 }))];
    db.putNames("artist:mb:1", names("Kenshi"));
    expect(db.buildDue(0)).toBe(true);
    await new Promise((ok) => setTimeout(ok, 50));
    expect(db.buildDue(0)).toBe(false);
    expect(db.query("addedAt", true, "kenshi")).toBe(ids.join("\n"));
    db.putNames("artist:mb:1", names("Kenshi", "Yonezu"));
    expect(db.query("addedAt", true, "yonezu")).toBe(ids.join("\n"));
    db.close();
  });

  it("search rows queued when the library closed are built when it settles next", () => {
    const dir = tempDir("melo-due-");
    try {
      const path = join(dir, "library.db"), ids = Array.from({ length: 100 }, (_, i) => `x${String(i).padStart(3, "0")}`);
      let db = new LibraryDb(path);
      db.replaceAll({ tracks: ids.map((id) => t(id, { title: `Song ${id}`, channel: "C", metadata: { cleanTitle: `Song ${id}`, artist: "Hachi" } })),
                      playlists: [] });
      db.settleSearch();
      for (const id of ids) db.putNames(`song:${id}`, [{ field: "artist", value: "Hachi", lang: "en", origin: "ytm", role: "original", copy: "", at: 1 }]);
      db.putNames("artist:mb:1", [{ field: "artist", value: "Hachi", lang: "en", origin: "mb", role: "original", copy: "", at: 1 },
                                  { field: "artist", value: "Kenshi", lang: "en", origin: "mb", role: "", copy: "", at: 1 }]);
      expect(db.buildDue(0)).toBe(true);
      db.close();
      db = new LibraryDb(path);
      db.settleSearch();
      expect(db.query("addedAt", true, "kenshi")).toBe(ids.join("\n"));
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("replaceAll empties the names tables", () => {
    const db = new LibraryDb(":memory:");
    lemon(db);
    db.rejectRecording("youtube:x", "m", "w", 1);
    db.replaceAll({ tracks: [t("x", { title: "Lemon" })], playlists: [] });
    db.settleSearch();
    expect(db.namesOf("song:x")).toEqual([]);
    expect(db.rejectedRecordings()).toEqual([]);
    expect(db.query("addedAt", true, "yonezu")).toBe("");
    expect(db.query("addedAt", true, "lem")).toBe("x");
    db.close();
  });

  it("search follows a track moving to another song", () => {
    const db = new LibraryDb(":memory:");
    lemon(db);
    db.setTrackSong("y", "song:x");
    expect(db.query("addedAt", true, "other", true)).toBe("x");
    db.setTrackSong("y", "song:y");
    expect(db.query("addedAt", true, "other", true)).toBe("y");
    db.write({ ...none, dropTracks: ["x"] });
    expect(db.query("addedAt", true, "yonezu")).toBe("");
    db.close();
  });

  const inner = (db: LibraryDb) => (db as unknown as { db: DatabaseSync }).db;

  it("words match in any order, each inside one name", () => {
    const db = new LibraryDb(":memory:");
    lemon(db);
    for (const n of ["lemon kenshi", "kenshi lemon", "lem", "KENSHI  lem", "\u7c73\u6d25 lemon", "ch yonezu"]) {
      expect([n, db.query("addedAt", true, n)]).toEqual([n, "x"]);
      expect([n, db.query("addedAt", true, n, true)]).toEqual([n, "x"]);
      expect([n, db.position("x", "addedAt", true, n)]).toEqual([n, 0]);
    }
    for (const n of ["lemon zzz", "kenshi other", "nk"]) expect([n, db.query("addedAt", true, n)]).toEqual([n, ""]);
    db.close();
  });

  it("tracks.hay keeps the old lowercase fold", () => {
    const db = new LibraryDb(":memory:");
    db.write({ ...none, tracks: [t("e", { title: "\u00c9t\u00e9 \uff2c" })] });
    expect((inner(db).prepare("SELECT hay FROM tracks").get() as { hay: string }).hay).toBe("\u00e9t\u00e9 \uff4c c ");
    expect(db.query("addedAt", true, "ete l")).toBe("e");
    db.close();
  });

  it("a 2-code-point needle with a non-ASCII character is answered by name_grams", () => {
    const db = new LibraryDb(":memory:");
    lemon(db);
    expect(db.query("addedAt", true, "\u7c73\u6d25")).toBe("x");
    inner(db).exec("DELETE FROM name_grams");
    expect(db.query("addedAt", true, "\u7c73\u6d25")).toBe("");
    expect(db.query("addedAt", true, "\u3088\u306d\u3065")).toBe("x");
    db.close();
  });

  it("an older build's edit outside the old hay is picked up", () => {
    const db = new LibraryDb(dbFile());
    db.write({ ...none, tracks: [t("x", { title: "Raw", channel: "Old Channel", metadata: { cleanTitle: "Clean", artist: "Art" } })] });
    raw(dbFile(), (d) => {
      const x = t("x", { title: "Fresh Raw", channel: "New Channel", metadata: { cleanTitle: "Clean", artist: "Art" } });
      d.prepare("UPDATE tracks SET data = ? WHERE id = 'x'").run(JSON.stringify(x));
    });
    expect(db.reconcileSearch()).toBe(1);
    expect(db.query("addedAt", true, "new channel")).toBe("x");
    expect(db.query("addedAt", true, "fresh")).toBe("x");
    expect(db.query("addedAt", true, "old channel")).toBe("");
    db.close();
  });

  it("a file opened before its search rows exist searches its tracks until they are built", () => {
    const made = new LibraryDb(dbFile());
    made.write({ ...none, tracks: [t("a", { title: "Zebra Crossing" }), t("b", { title: "Other" })] });
    made.putNames("song:b", [name("title", "Hidden Name")]);
    made.close();
    raw(dbFile(), (d) => d.exec("DROP TABLE name_search; DROP TABLE names_fts; DROP TABLE name_grams; DROP TABLE track_search; DELETE FROM meta"));
    const db = new LibraryDb(dbFile());
    expect(db.query("addedAt", true, "zebra")).toBe("a");
    expect(db.query("addedAt", true, "hidden")).toBe("");
    expect(db.settleSearch()).toBe(true);
    expect(db.query("addedAt", true, "hidden")).toBe("b");
    db.close();
    const again = new LibraryDb(dbFile());
    expect(again.query("addedAt", true, "hidden")).toBe("b");
    again.close();
  });

  it("a failed reconcile is logged and the search tables are built again", () => {
    const db = new LibraryDb(":memory:");
    lemon(db);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "reconcileSearch").mockImplementationOnce(() => { throw new Error("broken"); });
    expect(db.settleSearch()).toBe(true);
    expect(err).toHaveBeenCalled();
    expect(db.query("addedAt", true, "yonezu")).toBe("x");
    vi.restoreAllMocks();
    db.close();
  });

  it("the library answers its first start before the search rows are built", async () => {
    const made = new LibraryDb(dbFile());
    made.write({ ...none, tracks: [t("aaaaaaaaaaa", { title: "Zebra" })] });
    made.close();
    raw(dbFile(), (d) => d.exec("DELETE FROM name_search; DELETE FROM meta"));
    open();
    const rows = () => raw(dbFile(), (d) => Number((d.prepare("SELECT COUNT(*) AS n FROM name_search").get() as { n: number }).n));
    await tick();
    expect(rows()).toBe(0);
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa");
    lib.libraryAnswered();
    expect(rows()).toBe(0);
    await tick();
    expect(rows()).toBe(1);
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa");
  });

  it("a filtered page is told when the built rows change its answer", async () => {
    const made = new LibraryDb(dbFile());
    made.write({ ...none, tracks: [t("aaaaaaaaaaa", { title: "Zebra" }), t("bbbbbbbbbbb", { title: "Other" })] });
    made.putNames("song:bbbbbbbbbbb", [name("title", "Zebrafish Name")]);
    made.close();
    raw(dbFile(), (d) => d.exec("DELETE FROM name_search; DELETE FROM meta"));
    open();
    const got: Array<{ tracks: { upsert: Array<{ id: string }> }; order?: { view: string; at: Array<[string, number]> } }> = [];
    lib.onLibraryDelta((d) => got.push(JSON.parse(JSON.stringify(d))));
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa");
    lib.libraryAnswered();
    await tick();
    lib.flushDelta();
    expect(lib.queryLibrary("addedAt", true, "zebra")).toBe("aaaaaaaaaaa\nbbbbbbbbbbb");
    expect(got.map((d) => d.order)).toEqual([{ view: "addedAt|1|zebra", at: [["bbbbbbbbbbb", 1]] }]);
    lib.onLibraryDelta(() => {});
  });

  it("a page with no filter is not told", async () => {
    const made = new LibraryDb(dbFile());
    made.write({ ...none, tracks: [t("aaaaaaaaaaa", { title: "Zebra" })] });
    made.close();
    raw(dbFile(), (d) => d.exec("DELETE FROM name_search; DELETE FROM meta"));
    open();
    const got: unknown[] = [];
    lib.onLibraryDelta((d) => got.push(d));
    lib.queryLibrary("addedAt", true, "");
    lib.libraryAnswered();
    await tick();
    lib.flushDelta();
    expect(got).toEqual([]);
    lib.onLibraryDelta(() => {});
  });

  it("saves never throw once the search tables will not build", () => {
    const db = new LibraryDb(":memory:");
    lemon(db);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "reconcileSearch").mockImplementation(() => { throw new Error("broken"); });
    expect(db.settleSearch()).toBe(false);
    inner(db).exec("DROP TABLE names_fts; DROP TABLE name_search; DROP TABLE name_grams; DROP TABLE track_search");
    expect(() => db.write({ ...none, tracks: [t("z", { title: "Zed" })], dropTracks: ["y"] })).not.toThrow();
    expect(() => db.putNames("song:z", [name("title", "Zulu")])).not.toThrow();
    expect(() => db.setTrackSong("z", "song:x")).not.toThrow();
    expect(db.query("addedAt", true, "zed")).toBe("z");
    vi.restoreAllMocks();
    db.close();
  });

  it("a MusicBrainz artist whose links name a YouTube channel is linked to that channel's owner, both ways, for good", () => {
    const db = new LibraryDb(":memory:");
    db.putMbArtist("00000000-0000-4000-8000-000000000001", { mbid: "00000000-0000-4000-8000-000000000001", name: "Kikuo", aliases: [], urls: [{ type: "youtube", url: "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv" },
                                                                          { type: "youtube", url: "https://www.youtube.com/@kikuo" }] }, 1);
    expect(db.linkedOwners("artist:mb:00000000-0000-4000-8000-000000000001")).toEqual(["artist:mb:00000000-0000-4000-8000-000000000001", "artist:yt:UCabcdefghijklmnopqrstuv"]);
    expect(db.linkedOwners("artist:yt:UCabcdefghijklmnopqrstuv")).toEqual(["artist:mb:00000000-0000-4000-8000-000000000001", "artist:yt:UCabcdefghijklmnopqrstuv"]);
    expect(db.linkedOwners("artist:n:x")).toEqual(["artist:n:x"]);
    db.close();
  });

  it("artist links an earlier build kept as (a, b, why) open as links: url is mb-url", () => {
    const path = join(tempDir("melo-links-"), "library.db");
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE artist_links (a TEXT NOT NULL, b TEXT NOT NULL, why TEXT NOT NULL, at REAL NOT NULL,
      PRIMARY KEY (a, b)) WITHOUT ROWID; CREATE INDEX artist_links_b ON artist_links (b);
      INSERT INTO artist_links VALUES ('artist:mb:x', 'artist:yt:UCabcdefghijklmnopqrstuv', 'url', 1), ('artist:mb:y', 'artist:yt:UCzzzzzzzzzzzzzzzzzzzzzz', 'sound', 2);
      PRAGMA user_version = 3;`);
    old.close();
    const db = new LibraryDb(path);
    expect(db.artistLinksOf(["artist:mb:x", "artist:mb:y"]).map((l) => [l.a, l.how]).sort())
      .toEqual([["artist:mb:x", "mb-url"], ["artist:mb:y", "sound"]]);
    expect(db.linkedOwners("artist:yt:UCabcdefghijklmnopqrstuv")).toEqual(["artist:mb:x", "artist:yt:UCabcdefghijklmnopqrstuv"]);
    db.close();
    rmSync(join(path, ".."), { recursive: true, force: true });
  });

  it("generated names of one language go, to be read again; others stay", () => {
    const db = new LibraryDb(":memory:");
    db.putNames("song:a", [{ field: "title", value: "Baegma", lang: "ko-Latn", origin: "generated", role: "", copy: "youtube:a", at: 1 },
                           { field: "title", value: "Baengma", lang: "ko-Latn", origin: "mb", role: "", copy: "", at: 1 },
                           { field: "title", value: "Yoru", lang: "ja-Latn", origin: "generated", role: "", copy: "", at: 1 }]);
    expect(db.dropGenerated("ko-Latn")).toEqual(["song:a"]);
    expect(db.namesOf("song:a").map((n) => n.value).sort()).toEqual(["Baengma", "Yoru"]);
    db.close();
  });

  it("generated Latin names stored with spaces inside brackets are joined again, once", () => {
    const db = new LibraryDb(":memory:");
    db.putNames("song:a", [{ field: "title", value: "Nyanya ( Feat . Kotoha )", lang: "ja-Latn", origin: "generated", role: "", copy: "youtube:a", at: 1 },
                           { field: "title", value: "Kept ( As Is )", lang: "en", origin: "mb", role: "", copy: "", at: 1 }]);
    expect(db.retidyGenerated((s) => s.replace("( Feat . Kotoha )", "(feat. Kotoha)"))).toBe(1);
    expect(db.namesOf("song:a").map((n) => n.value).sort()).toEqual(["Kept ( As Is )", "Nyanya (feat. Kotoha)"]);
    expect(db.retidyGenerated((s) => s)).toBe(0);
    db.close();
  });

  it("names of songs an older build's replaceAll removed go", () => {
    const db = new LibraryDb(dbFile());
    lemon(db);
    db.putCopy({ songId: "song:kept", source: "soundcloud", id: "sc:1", state: "merged", link: { kind: "likely", why: "w", at: 1 },
                 data: { title: "K", artists: [] }, used: 1 });
    db.putNames("song:kept", [name("title", "Kept")]);
    db.putNames("artist:n:a", [name("artist", "A")]);
    raw(dbFile(), (d) => d.exec("DELETE FROM tracks; DELETE FROM songs; DELETE FROM key_claims"));
    db.reconcileSearch();
    expect(db.namesOf("song:x")).toEqual([]);
    expect(db.namesOf("song:kept").map((n) => n.value)).toEqual(["Kept"]);
    expect(db.namesOf("artist:n:a").map((n) => n.value)).toEqual(["A"]);
    db.close();
  });

  it("one row per track at 10,000 tracks, two a song", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ playlists: [], tracks: Array.from({ length: 10_000 }, (_, i) =>
      t(`t${i}`, { title: `Song ${i}`, channel: `Artist ${i % 500}`, addedAt: i, songId: `song:s${i >> 1}` })) });
    db.settleSearch();
    db.tx(() => { for (let i = 0; i < 5_000; i++) db.putNames(`song:s${i}`, [name("title", `Name ${i}`)]); });
    expect(db.query("addedAt", true, "song").split("\n")).toHaveLength(10_000);
    expect(db.query("addedAt", true, "song 7 ").split("\n")).toEqual(expect.arrayContaining(["t7", "t70", "t7000"]));
    expect(db.query("addedAt", true, "name 3")).toContain("t6\nt7");
    db.close();
  }, 60_000);

  it("search at 10,000 songs", () => {
    const KANJI = [..."春夏秋冬雨雪風花月星空海山川森火水光影夜"];
    const SYL = ["sa", "ku", "ra", "yo", "ru", "ka", "ze", "mi", "na", "to", "hi", "so", "ni", "ta", "ma", "ko", "no", "he", "ri", "su"];
    const pick = <T>(xs: T[], i: number, k: number) => xs[(i * k + (i >> 3)) % xs.length];
    const db = new LibraryDb(":memory:");
    db.replaceAll({ playlists: [], tracks: Array.from({ length: 10_000 }, (_, i) =>
      t(`t${i}`, { title: `Song ${i}`, channel: `Artist ${i % 500}`, addedAt: i })) });
    db.settleSearch();
    db.tx(() => {
      for (let i = 0; i < 10_000; i++) db.putNames(`song:t${i}`, [
        name("title", pick(KANJI, i, 7) + pick(KANJI, i, 11) + pick(KANJI, i, 13), { lang: "ja" }),
        name("title", pick(SYL, i, 3) + pick(SYL, i, 7) + pick(SYL, i, 17), { lang: "ja-Latn" }),
        name("title", `English ${i}`, { lang: "en" }),
      ]);
    });
    const romaji = pick(SYL, 123, 3) + pick(SYL, 123, 7), kanji = pick(KANJI, 123, 7) + pick(KANJI, 123, 11);
    expect(db.query("addedAt", true, romaji.slice(0, 3)).split("\n")).toContain("t123");
    expect(db.query("addedAt", true, kanji).split("\n")).toContain("t123");
    expect(db.reconcileSearch()).toBe(0);
    db.close();
  }, 60_000);
});

describe("names re-filed", () => {
  it("VocaDB's Unspecified titles become search names; its album and other sources' names stay", () => {
    const d = new LibraryDb(dbFile());
    try {
      const n = (field: StoredName["field"], value: string, origin: string, lang: string, role: StoredName["role"] = ""): StoredName =>
        ({ field, value, lang, origin, role, copy: "", at: 1 });
      d.putNames("song:a", [n("title", "cowardly", "vocadb", "und-Latn"), n("title", "memeshii", "vocadb", "ja-Latn", "romanised"),
                            n("album", "memeshii", "vocadb", "und-Latn"), n("title", "Other", "mb", "und-Latn")]);
      expect(d.refileVocadbAliases()).toEqual(["song:a"]);
      const role = (value: string, field = "title") => d.namesOf("song:a").find((x) => x.value === value && x.field === field)?.role;
      expect([role("cowardly"), role("memeshii"), role("memeshii", "album"), role("Other")]).toEqual(["hint", "romanised", "", ""]);
      expect(d.refileVocadbAliases()).toEqual([]);
    } finally { d.close(); }
  });

  it("MusicBrainz titles an older build kept with no role: the work's title is the original, its romaji a romanisation", () => {
    const d = new LibraryDb(dbFile());
    try {
      const TENGOKU = "\u5929\u5929\u5929\u56fd\u5730\u7344\u56fd";
      const SHOUJO = "\u5c11\u5973A", LOOPING = "\u30eb\u30fc\u30d7\u30b6\u30eb\u30fc\u30e0";
      const old = (value: string, lang: string, copy = "downloaded:a"): StoredName =>
        ({ field: "title", value, lang, origin: "mb", role: "", copy, at: 1 });
      const mbid = "cdc10cd4-3f4f-45fa-abc1-b4fbe4b004ea";
      d.putNames("song:a", [old("ten ten tengoku jigokukoku", "en"), old(TENGOKU, "ja")]);
      d.addKey("song:a", { kind: "mbid", value: mbid, how: "sound", copy: "" });
      d.putRecording(mbid, { title: TENGOKU, aliases: ["ten ten tengoku jigokukoku"] }, 1);
      d.putWorkLang("song:a", "downloaded:a", "jpn", 1);
      d.putNames("song:b", [old("Looping the Rooms", "en", "youtube:b"), old(LOOPING, "ja", "youtube:b")]);
      d.putWorkLang("song:b", "youtube:b", "jpn", 1);
      d.putNames("song:c", [old("Monster", "en", "youtube:c"), old("\u30e2\u30f3\u30b9\u30bf\u30fc", "ja", "youtube:c")]);
      d.putWorkLang("song:c", "youtube:c", "eng", 1);
      d.putNames("song:d", [old("Enma the Second", "en", "youtube:d")]);
      d.putWorkLang("song:d", "youtube:d", "jpn", 1);
      const again = (stale: StoredName[], recs: Array<{ copy: string; names: { title: string } }>, langs: string[]) =>
        refiledMbTitles(stale, recs, langs, 2);
      expect(d.refileMbTitles(again).sort()).toEqual(["song:a", "song:b", "song:c"]);
      const of = (song: string, value: string) => d.namesOf(song).find((n) => n.value === value);
      expect(of("song:a", TENGOKU)).toMatchObject({ role: "original", lang: "ja", copy: "downloaded:a" });
      expect(of("song:a", "ten ten tengoku jigokukoku")).toMatchObject({ role: "romanised", lang: "ja-Latn", copy: "downloaded:a" });
      expect(of("song:b", LOOPING)).toMatchObject({ role: "original" });
      expect(of("song:b", "Looping the Rooms")).toMatchObject({ role: "translation", lang: "en" });
      expect(of("song:c", "Monster")).toMatchObject({ role: "original" });
      expect(of("song:c", "\u30e2\u30f3\u30b9\u30bf\u30fc")).toMatchObject({ role: "translation" });
      expect(of("song:d", "Enma the Second")).toMatchObject({ role: "" });
      expect(d.refileMbTitles(again)).toEqual([]);
    } finally { d.close(); }
  });

  it("a kept MusicBrainz artist's sort name is written again in the order its name reads", () => {
    const d = new LibraryDb(dbFile());
    try {
      const YONEZU = "\u7c73\u6d25\u7384\u5e2b";
      const mbid = "09d4a85c-4916-4b4e-bc96-c4cfcf371046", owner = `artist:mb:${mbid}`;
      d.putMbArtist(mbid, { mbid, name: YONEZU, sortName: "Yonezu, Kenshi", type: "Person", country: "JP", aliases: [], urls: [] }, 1);
      d.putNames(owner, [{ field: "artist", value: YONEZU, lang: "ja", origin: "mb", role: "original", copy: "", at: 1 },
                         { field: "artist", value: "Kenshi Yonezu", lang: "ja-Latn", origin: "mb", role: "romanised", copy: "", at: 1 }]);
      const again = (a: any) => artistLookupNames(a, 2).names.filter((n) => n.role === "romanised");
      expect(d.refileMbSortNames(again)).toEqual([owner]);
      expect(d.namesOf(owner).map((n) => n.value).sort()).toEqual(["Yonezu Kenshi", YONEZU].sort());
      expect(d.refileMbSortNames(again)).toEqual([]);
    } finally { d.close(); }
  });
});
