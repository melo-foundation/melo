import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import type { LibraryPlaylist, LibraryTrack } from "./library";
import { slotWith } from "./plugins/accounts";
import { tempDir } from "./test-temp";

let lib: typeof import("./library");
let LibraryDb: typeof import("./library-db").LibraryDb;
let importFromMelo: typeof import("./preview-import").importFromMelo;
let isSharedDownload: typeof import("./shared-downloads").isSharedDownload;
let loadSettings: typeof import("./settings").loadSettings;

let base = "", melo = "", preview = "", dl = "";
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: `T ${id}`, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const pl = (playlistId: string, title: string, trackIds: string[]): LibraryPlaylist =>
  ({ playlistId, title, thumbnail: "", trackIds, addedAt: 1 });
const claim = (subject: string, value: string) =>
  ({ subject, field: "title" as const, value, origin: "user", copy: "", via: "user" as const, score: 1, rules: 1, at: 5 });
const play = (key: string, at: number, songId: string) =>
  ({ key, at, songId, copy: `youtube:${songId.slice(5)}`, profile: "guest:Default", seconds: 30, duration: 60, track: {} });

function build(dir: string, f: (d: InstanceType<typeof LibraryDb>) => void): void {
  mkdirSync(dir, { recursive: true });
  const d = new LibraryDb(join(dir, "library.db"));
  try { f(d); } finally { d.close(); }
}

function files(dir: string, out: Record<string, string> = {}, root = dir): Record<string, string> {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out, root);
    else out[p.slice(root.length)] = createHash("sha256").update(readFileSync(p)).digest("hex");
  }
  return out;
}

const SALT_MELO = "a".repeat(64), SALT_PREVIEW = "b".repeat(64);

function meloFolder(): void {
  build(melo, (d) => {
    d.write({ tracks: [t("aaaaaaaaaaa", { songId: "song:aaaaaaaaaaa" }), t("bbbbbbbbbbb", { songId: "song:aaaaaaaaaaa" }),
                       t("ddddddddddd", { songId: "song:ddddddddddd" }),
                       t("eeeeeeeeeee", { songId: "song:eeeeeeeeeee", downloaded: true, fileName: "eeeeeeeeeee.opus" })],
              dropTracks: [], dropPlaylists: [],
              playlists: [pl("PL1", "Road", ["aaaaaaaaaaa", "ddddddddddd"]), pl("local-2", "Mix", ["bbbbbbbbbbb"])] });
    d.choose("song:aaaaaaaaaaa", "title", d.putClaim(claim("song:aaaaaaaaaaa", "Melo title")), 5);
    d.choose("song:ddddddddddd", "title", d.putClaim(claim("song:ddddddddddd", "D title")), 5);
    d.addPlay(play("k1", 1000, "song:aaaaaaaaaaa"));
    d.addPlay(play("k2", 2000, "song:ddddddddddd"));
    d.addPlay(play("k3", 3000, "song:aaaaaaaaaaa"));
    d.setLike("youtube:ddddddddddd", "guest:Default", "song:ddddddddddd", "like", 7);
  });
  mkdirSync(join(melo, "guest-cookies"), { recursive: true });
  for (const [n, v] of [["Default", "melo-default"], ["Home", "melo-home"], ["Work", "melo-work"]])
    writeFileSync(join(melo, "guest-cookies", `${n}.json`), JSON.stringify([{ name: "x", value: v }]));
  writeFileSync(join(melo, "guest-cookies", "Work.txt"), "# work");
  mkdirSync(join(melo, "plugins", "foo"), { recursive: true });
  writeFileSync(join(melo, "plugins", "foo", "manifest.json"), JSON.stringify({ id: "foo", name: "Foo", version: "1" }));
  mkdirSync(join(melo, "plugin-data", "foo"), { recursive: true });
  writeFileSync(join(melo, "plugin-data", "foo", "storage.json"), "{}");
  const slot = slotWith(SALT_MELO, 0, "foo", "guest:Work");
  writeFileSync(join(melo, "settings.v2.json"), JSON.stringify({
    version: 2, downloadPath: dl, accountSalt: SALT_MELO, cookieProfile: "Work",
    plugins: { enabled: { foo: true }, settings: { foo: { url: "https://x", [`user@${slot}`]: "w" } } } }));
}

function previewFolder(): void {
  mkdirSync(preview, { recursive: true });
  writeFileSync(join(preview, "settings.v2.json"), JSON.stringify({
    version: 2, downloadPath: dl, accountSalt: SALT_PREVIEW, cookieProfile: "Default", streamCookieSource: "none",
    plugins: { enabled: {} } }));
  build(preview, (d) => {
    d.write({ tracks: [t("aaaaaaaaaaa", { songId: "song:aaaaaaaaaaa" }), t("ccccccccccc", { songId: "song:ccccccccccc" })],
              dropTracks: [], dropPlaylists: [],
              playlists: [pl("PL1", "Road", ["aaaaaaaaaaa", "ccccccccccc"]), pl("local-3", "Mix", ["ccccccccccc"])] });
    d.choose("song:aaaaaaaaaaa", "title", d.putClaim(claim("song:aaaaaaaaaaa", "Preview title")), 9);
    d.addPlay(play("k9", 3000, "song:aaaaaaaaaaa"));
  });
  mkdirSync(join(preview, "guest-cookies"), { recursive: true });
  for (const [n, v] of [["Default", "preview-default"], ["home", "preview-home"]])
    writeFileSync(join(preview, "guest-cookies", `${n}.json`), JSON.stringify([{ name: "x", value: v }]));
}

const open = () => { lib.closeLibrary(); lib.initLibrary(dl); };
const chosenTitle = (song: string) => lib.libraryDbForTest().chosen(song, "title")?.value;

beforeEach(async () => {
  vi.resetModules();
  lib = await import("./library");
  ({ LibraryDb } = await import("./library-db"));
  ({ importFromMelo } = await import("./preview-import"));
  ({ isSharedDownload } = await import("./shared-downloads"));
  ({ loadSettings } = await import("./settings"));
  const { setEnv } = await import("./env");
  base = tempDir("melo-preview-import-");
  melo = join(base, "melo"); preview = join(base, "melo-preview"); dl = join(base, "Music", "melo");
  mkdirSync(dl, { recursive: true });
  writeFileSync(join(dl, "eeeeeeeeeee.opus"), "e");
  setEnv({ dataDir: preview, musicDir: join(base, "Music"), ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
});
afterEach(() => { lib.closeLibrary(); rmSync(base, { recursive: true, force: true }); });

describe("Import from melo", () => {
  it("adds what the preview lacks and keeps its own edits, choices and settings", async () => {
    previewFolder(); meloFolder();
    open();
    const r = await importFromMelo(melo);
    expect(r).toMatchObject({ tracks: 3, songs: 2, playlists: 1, playlistTracks: 1, plays: 2, likes: 1, profiles: 1, plugins: 1 });

    const tracks = lib.getLibrary().tracks;
    expect(tracks.map((x) => x.id)).toEqual(["aaaaaaaaaaa", "ccccccccccc", "bbbbbbbbbbb", "ddddddddddd", "eeeeeeeeeee"]);
    expect(tracks.find((x) => x.id === "bbbbbbbbbbb")?.songId).toBe("song:aaaaaaaaaaa");
    expect(chosenTitle("song:aaaaaaaaaaa")).toBe("Preview title");
    expect(chosenTitle("song:ddddddddddd")).toBe("D title");
    const lists = lib.getLibrary().playlists;
    expect(lists.find((p) => p.playlistId === "PL1")?.trackIds).toEqual(["aaaaaaaaaaa", "ccccccccccc", "ddddddddddd"]);
    expect(lists.filter((p) => p.title === "Mix").map((p) => p.playlistId)).toEqual(["local-3", "local-2"]);
    const plays = lib.libraryDbForTest().playsPage({ limit: 10 }).map((p) => p.key);
    expect(plays.sort()).toEqual(["k1", "k2", "k9"]);
    expect(lib.libraryDbForTest().likeOf("youtube:ddddddddddd", "guest:Default")?.rating).toBe("like");
    expect(tracks.find((x) => x.id === "eeeeeeeeeee")).toMatchObject({ downloaded: true, fileName: "eeeeeeeeeee.opus" });
    expect(isSharedDownload(join(dl, "eeeeeeeeeee.opus"))).toBe(true);

    expect(readFileSync(join(preview, "guest-cookies", "home.json"), "utf-8")).toContain("preview-home");
    expect(readdirSync(join(preview, "guest-cookies"))).not.toContain("Home.json");
    expect(readFileSync(join(preview, "guest-cookies", "Default.json"), "utf-8")).toContain("preview-default");
    expect(readFileSync(join(preview, "guest-cookies", "Work.json"), "utf-8")).toContain("melo-work");
    expect(readFileSync(join(preview, "guest-cookies", "Work.txt"), "utf-8")).toBe("# work");

    expect(existsSync(join(preview, "plugins", "foo", "manifest.json"))).toBe(true);
    expect(existsSync(join(preview, "plugin-data", "foo", "storage.json"))).toBe(true);
    const s = loadSettings();
    expect(s.cookieProfile).toBe("Default");
    expect(s.accountSalt).toBe(SALT_PREVIEW);
    expect(s.plugins.enabled.foo).toBe(true);
    const ours = slotWith(SALT_PREVIEW, 0, "foo", "guest:Work"), theirs = slotWith(SALT_MELO, 0, "foo", "guest:Work");
    expect(s.plugins.settings?.foo).toEqual({ url: "https://x", [`user@${ours}`]: "w" });
    expect(r.slots[`foo@${theirs}`]).toBe(ours);
  });

  it("run twice, the second adds nothing", async () => {
    previewFolder(); meloFolder();
    open();
    await importFromMelo(melo);
    const lib1 = JSON.stringify(lib.getLibrary());
    const plays1 = lib.libraryDbForTest().playsPage({ limit: 10 }).length;
    const r = await importFromMelo(melo);
    expect(r).toMatchObject({ tracks: 0, songs: 0, playlists: 0, playlistTracks: 0, plays: 0, likes: 0, profiles: 0, plugins: 0 });
    expect(JSON.stringify(lib.getLibrary())).toBe(lib1);
    expect(lib.libraryDbForTest().playsPage({ limit: 10 }).length).toBe(plays1);
  });

  it("leaves melo's folder byte for byte as it was", async () => {
    previewFolder(); meloFolder();
    const w = new DatabaseSync(join(melo, "library.db"));
    w.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
    w.prepare("INSERT INTO playlists (id, seq, data) VALUES ('PLwal', 9, ?)").run(JSON.stringify(pl("PLwal", "Late", [])));
    const before = files(melo);
    open();
    await importFromMelo(melo);
    await importFromMelo(melo);
    expect(files(melo)).toEqual(before);
    expect(lib.getLibrary().playlists.map((p) => p.playlistId)).toContain("PLwal");
    w.close();
  });

  it("takes an older melo's library: schema 1, and library.v2.json before library.db", async () => {
    previewFolder();
    mkdirSync(melo, { recursive: true });
    const old = new DatabaseSync(join(melo, "library.db"));
    old.exec(`CREATE TABLE tracks (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, added_at REAL NOT NULL, duration REAL NOT NULL,
        title_key TEXT NOT NULL, artist_key TEXT NOT NULL, hay TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE playlists (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      PRAGMA user_version = 1;`);
    old.prepare("INSERT INTO tracks VALUES ('fffffffffff', 0, 1, 60, 'f', 'c', 'f c', ?)").run(JSON.stringify(t("fffffffffff")));
    old.close();
    const before = files(melo);
    open();
    expect(await importFromMelo(melo)).toMatchObject({ tracks: 1, songs: 1 });
    expect(files(melo)).toEqual(before);

    rmSync(join(melo, "library.db"));
    writeFileSync(join(melo, "library.v2.json"), JSON.stringify({ tracks: [t("ggggggggggg")], playlists: [pl("PL9", "Old", ["ggggggggggg"])] }));
    expect(await importFromMelo(melo)).toMatchObject({ tracks: 1, playlists: 1 });
    expect(lib.getLibrary().tracks.map((x) => x.id)).toContain("ggggggggggg");
  });

  it("a track from another download folder comes without its file", async () => {
    previewFolder(); meloFolder();
    const other = join(base, "elsewhere");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "eeeeeeeeeee.opus"), "e");
    const s = JSON.parse(readFileSync(join(melo, "settings.v2.json"), "utf-8"));
    writeFileSync(join(melo, "settings.v2.json"), JSON.stringify({ ...s, downloadPath: other }));
    rmSync(join(dl, "eeeeeeeeeee.opus"));
    open();
    await importFromMelo(melo);
    const e = lib.getLibrary().tracks.find((x) => x.id === "eeeeeeeeeee");
    expect(e?.downloaded).toBe(false);
    expect(e?.fileName).toBeUndefined();
    expect(existsSync(join(other, "eeeeeeeeeee.opus"))).toBe(true);
  });
});
