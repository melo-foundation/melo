import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { setEnv } from "./env";
import * as lib from "./library";
import { LibraryDb, type SortKey } from "./library-db";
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

describe("before migration", () => {
  it("a new install saves library.v2.json and asks nothing", () => {
    open();
    expect(lib.libraryStatus()).toMatchObject({ store: "json", migrate: false });
    lib.addTrack(sent("aaaaaaaaaaa"));
    expect(JSON.parse(readFileSync(json(), "utf-8")).tracks.map((x: LibraryTrack) => x.id)).toEqual(["aaaaaaaaaaa"]);
    expect(existsSync(dbFile())).toBe(false);
  });

  it("an existing library.v2.json asks to migrate, loads, and saves to the JSON as before", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa")], playlists: [] });
    open();
    expect(lib.libraryStatus()).toMatchObject({ store: "json", migrate: true, tracks: 1 });
    lib.addTrack(sent("bbbbbbbbbbb"));
    expect(JSON.parse(readFileSync(json(), "utf-8")).tracks).toHaveLength(2);
    expect(lib.queryLibrary("addedAt", true, "")).toBe("aaaaaaaaaaa\nbbbbbbbbbbb");
  });
});

describe("migration", () => {
  it("writes library.db and leaves library.v2.json byte for byte", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa"), t("bbbbbbbbbbb")], playlists: [{ playlistId: "local-1", title: "P", thumbnail: "", trackIds: ["bbbbbbbbbbb"], addedAt: 1 }] });
    open();
    const before = readFileSync(json());
    const mtime = statSync(json()).mtimeMs;
    expect(lib.migrateLibrary()).toMatchObject({ ok: true, tracks: 2, playlists: 1 });
    expect(lib.libraryStatus()).toMatchObject({ store: "db", migrate: false });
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
    lib.migrateLibrary();
    open();
    expect(lib.getLibrary().tracks).toEqual([expect.objectContaining({ title: "first" })]);
  });

  it("a migration that fails leaves no library.db and the JSON as it was", () => {
    writeJson({ tracks: [t("aaaaaaaaaaa")], playlists: [] });
    open();
    // the working file cannot be made
    mkdirSync(`${dbFile()}.migrating-${process.pid}`);
    const r = lib.migrateLibrary();
    expect(r.ok).toBe(false);
    expect(existsSync(dbFile())).toBe(false);
    expect(lib.libraryStatus()).toMatchObject({ store: "json", migrate: true });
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

// the Library page's order and filter before they moved into the database (LibraryStore::rebuild)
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
