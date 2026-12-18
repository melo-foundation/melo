import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync } from "fs";
import { join } from "path";
import { setEnv } from "../env";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import type { StoredCopy } from "../library-db";
import { alikeVerdict, type Print } from "./fingerprint";
import type { StoredKey } from "./model";
import { compareSongs, normalizeSide } from "./match";
import { MATCH_RULES } from "./match";
import { Identity, type Found, type IdentitySettings } from "./identity";
import { tempDir } from "../test-temp";

const X = "USRC17607839";
const M1 = "11111111-1111-4111-8111-111111111111", M2 = "22222222-2222-4222-8222-222222222222";
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Song", channel: "A", artists: ["A"], duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const isrc = (value: string, copy: string): StoredKey => ({ kind: "isrc", value, how: "declared", copy });
const mbid = (value: string, copy: string): StoredKey => ({ kind: "mbid", value, how: "declared", copy });
const found = (source: string, id: string, extra: Partial<Found["side"]> = {}, linkKey = false): Found => ({
  source, copy: { source, id, media: "sound" },
  side: { title: "Song", artists: ["A"], duration: 201, keys: [], ...extra }, ...(linkKey ? { linkKey: true as const } : {}),
});

function print(seed: number, frames = 400): Print {
  let x = seed >>> 0 || 1;
  const raw = Array.from({ length: frames }, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; });
  return { duration: 200, raw, compressed: `p${seed}` };
}

function coverOf(raw: number[], seed = 7): number[] {
  let x = seed;
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
  return raw.map((v) => { let mask = 0; for (let i = 0; i < 4; i++) mask |= 1 << (next() % 32); return (v ^ mask) >>> 0; });
}

let clock = 1000;
let settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
const logs: string[] = [];
const asked: string[] = [];
const store = () => ({ ...lib.songStore(), now: () => clock });
const identity = () => new Identity({ store: store(), settings: () => settings, now: () => clock, log: (m) => logs.push(m),
                                       hear: (songId) => { asked.push(songId); } });
const songOf = (id: string) => lib.trackById(id)?.songId;
const rows = (songId: string) => store().copiesOfSong(songId).map((c) => [`${c.source}:${c.id}`, c.state, c.link.kind]);

describe("identity", () => {
  let dir = "";
  beforeEach(() => {
    clock = 1000;
    logs.length = 0;
    asked.length = 0;
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
  });
  afterEach(() => {
    lib.closeLibrary();
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = ""; }
  });

  const onDisk = () => {
    dir = tempDir("melo-identity-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    lib.closeLibrary(); lib.initLibrary(join(dir, "dl"));
  };
  const add = (id: string, extra: Partial<LibraryTrack> = {}) =>
    lib.addTrack({ id, title: "Song", channel: "A - Topic", duration: 200, thumbnail: "", ...extra });

  it("exact merges at either level", () => {
    for (const merge of ["exact", "likely"] as const) {
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      settings = { ...settings, merge };
      store().addKey("song:a", isrc(X, "youtube:a"));
      const f = found("soundcloud", "sc:1", { title: "Song (Remastered 2011)", artists: ["B"], duration: 204,
                                             keys: [isrc(X, "soundcloud:sc:1")] });
      expect(identity().consider("song:a", f).result).toBe("merged");
      expect(store().copiesOfSong("song:a")[0]).toMatchObject({ source: "soundcloud", id: "sc:1", state: "merged",
                                                               link: { kind: "key", why: "isrc", at: 1000 } });
      expect(identity().consider("song:a", found("youtube", "v", { title: "Song", artists: ["B"] }, true)).result).toBe("merged");
      expect(identity().consider("song:a", found("youtube", "w", { title: "Other", artists: ["B"] }, true)).result).toBe("offered");
      expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "key"], ["youtube:v", "merged", "key"], ["youtube:w", "offered", "likely"]]);
    }
  });

  it("a shared ISRC with agreeing titles is exact 90 s apart; alone it waits for the sound", () => {
    for (const merge of ["exact", "likely"] as const) {
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      settings = { ...settings, merge };
      asked.length = 0;
      store().addKey("song:a", isrc(X, "youtube:a"));
      const id = identity();
      expect(id.consider("song:a", found("soundcloud", "sc:1", { duration: 290, keys: [isrc(X, "soundcloud:sc:1")] })).result).toBe("merged");
      expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "key"]]);
      expect(id.consider("song:a", found("soundcloud", "sc:2", { title: "Other", artists: ["B"], keys: [isrc(X, "soundcloud:sc:2")] })))
        .toEqual({ result: "offered", songId: "song:a" });
      expect(asked).toEqual(["song:a"]);
      expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "key"], ["soundcloud:sc:2", "offered", "likely"]]);
      id.heard("youtube:a", print(1));
      expect(id.heard("soundcloud:sc:2", print(1))).toBe("merged");
      expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "key"], ["soundcloud:sc:2", "merged", "sound"]]);
    }
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", title: "Other", artists: ["B"], addedAt: 2 })], playlists: [] });
    store().addKey("song:a", isrc(X, "youtube:a"));
    expect(identity().consider("song:a", found("soundcloud", "b", { title: "Other", artists: ["B"], keys: [isrc(X, "soundcloud:b")] })).result).toBe("none");
    expect(songOf("b")).toBe("song:b");
  });

  it("likely is offered under Exact only and merged under Likely", () => {
    settings = { ...settings, merge: "exact" };
    expect(identity().consider("song:a", found("soundcloud", "sc:1")).result).toBe("offered");
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "offered", "likely"]]);

    expect(asked).toEqual(["song:a"]);
    settings = { ...settings, merge: "likely" };
    expect(identity().consider("song:a", found("soundcloud", "sc:1")).result).toBe("merged");
    expect(identity().consider("song:a", found("soundcloud", "sc:2")).result).toBe("merged");
    expect(asked).toEqual(["song:a", "song:a", "song:a"]);
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "likely"], ["soundcloud:sc:2", "merged", "likely"]]);
    expect(store().copiesOfSong("song:a")[1]).toMatchObject({ link: { why: "metadata" }, data: { title: "Song", artists: ["A"], duration: 201 } });

    expect(identity().consider("song:a", found("soundcloud", "sc:3", { title: "Song (Live)" })).result).toBe("none");
    expect(rows("song:a")).toHaveLength(2);
  });

  it("a copy whose artist field may be its uploader keeps that through the store", () => {
    lib.setLibraryForTest({ tracks: [t("v", { title: "Vacancy / koshumu ft. Miku", channel: "koshumu", artists: [], duration: 161 })],
                           playlists: [] });
    const side = { title: "Vacancy - koshumu feat. Hatsune Miku", artists: ["Kira Soruto"], duration: 160, keys: [] };
    expect(identity().consider("song:v", found("nullbeat", "nb:1", side)).result).toBe("none");
    expect(identity().consider("song:v", found("nullbeat", "nb:2", { ...side, artistsMayBeUploaders: true })).result).toBe("merged");
    expect(store().copiesOfSong("song:v")[0].data).toMatchObject({ artists: ["Kira Soruto"], artistsMayBeUploaders: true });
    expect(identity().sideOfCopy("nullbeat:nb:2")).toMatchObject({ artistsMayBeUploaders: true });
  });

  it("a track tagged from its audio track is matched by the audio track's length", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("v", { title: "Daft Punk - Harder, Better, Faster, Stronger (Official Music Video)", channel: "Daft Punk",
                                         artists: [], duration: 207,
                                         metadata: { source: "ytmusic", cleanTitle: "Harder, Better, Faster, Stronger", artist: "Daft Punk",
                                                     album: "Discovery", duration: 227 } })], playlists: [] });
    const id = identity(), me = normalizeSide(id.sideOf("song:v"));
    expect(me).toMatchObject({ title: "harder better faster stronger", artists: ["daft punk"], duration: 227 });
    const copy = found("nullbeat", "nb:1", { title: "Harder, Better, Faster, Stronger", artists: ["Daft Punk"], duration: 226 });
    expect(compareSongs(me, normalizeSide(copy.side))).toEqual({ level: "likely", why: "metadata" });
    expect(id.consider("song:v", copy).result).toBe("merged");
    expect(normalizeSide(id.sideOf("song:a")).duration).toBe(200);
  });

  it("a lookup's title is one more reading of a track, never the words it is matched and searched by", () => {
    lib.setLibraryForTest({ tracks: [t("v", { title: "Kikuo - Kimi wa Dekinai Ko", channel: "Kikuo", artists: [],
                                              metadata: { source: "deezer", cleanTitle: "Wrong Song", artist: "Someone Else", confidence: 0.8 } })],
                           playlists: [] });
    const id = identity(), target = id.matchTarget("song:v");
    expect(target.side.title).toBe("Kikuo - Kimi wa Dekinai Ko");
    expect(target.side.aka?.map((a) => a.title)).toContain("Wrong Song");
    expect(id.consider("song:v", found("soundcloud", "sc:1", { title: "Wrong Song", artists: ["Someone Else"], duration: 200 })).result)
      .not.toBe("merged");
  });

  it("Off stores nothing", () => {
    settings = { ...settings, merge: "off" };
    const f = found("soundcloud", "sc:1", { keys: [isrc(X, "soundcloud:sc:1")] });
    expect(identity().consider("song:a", f).result).toBe("none");
    expect(store().copiesOfSong("song:a")).toEqual([]);
    expect(store().keysOfSong("song:a")).toEqual([]);
    expect(identity().heard("youtube:a", print(1))).toBe("none");
    expect(store().storedPrint("youtube:a")).toBeUndefined();
  });

  it("Off adopts nothing and stores no keys", () => {
    onDisk();
    add("a");
    const s = store();
    s.addKey("song:a", isrc(X, "youtube:a"));
    lib.removeTrack("a", false);
    settings = { ...settings, merge: "off" };
    const id = identity();
    expect(id.songOf("soundcloud", "sc:2")).toBe("song:sc:2");
    add("sc:2", { source: "soundcloud" });
    expect(id.added("sc:2", [isrc("GBAYE0601498", "soundcloud:sc:2")])).toBe("song:sc:2");
    expect(s.keysOfSong("song:sc:2")).toEqual([]);
  });

  it("a separated pair is never merged again", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud" })], playlists: [] });
    const id = identity();
    const f = found("soundcloud", "sc:1", { keys: [isrc(X, "soundcloud:sc:1")] });
    expect(id.consider("song:a", f).result).toBe("merged");
    expect(songOf("sc:1")).toBe("song:a");

    clock = 2000;
    expect(id.separate("song:a", "soundcloud:sc:1")).toEqual({ songId: "song:sc:1" });
    expect(songOf("sc:1")).toBe("song:sc:1");
    expect(id.consider("song:a", f).result).toBe("apart");
    expect(songOf("sc:1")).toBe("song:sc:1");

    clock = 3000;
    id.link("song:a", f);
    expect(store().isApart("soundcloud:sc:1", "youtube:a")).toBe(false);
    expect(lib.trackById("sc:1")).toMatchObject({ songId: "song:a", songLink: { kind: "user", at: 3000 } });

    id.consider("song:a", found("soundcloud", "sc:2"));
    id.separate("song:a", "soundcloud:sc:2");
    expect(id.consider("song:a", found("soundcloud", "sc:2")).result).toBe("apart");
    expect(rows("song:a")).toEqual([]);
    id.link("song:a", found("soundcloud", "sc:2"));
    expect(rows("song:a")).toEqual([["soundcloud:sc:2", "merged", "user"]]);
  });

  describe("a copy the user linked", () => {
    const linkOf = (key: string) => store().copiesOfSong("song:a").find((c) => `${c.source}:${c.id}` === key)?.link;
    const judged: string[] = [];
    const heardBy = () => new Identity({ store: store(), settings: () => settings, now: () => clock, log: (m) => logs.push(m),
                                         hear: (songId) => { asked.push(songId); }, judged: (songId) => { judged.push(songId); } });
    beforeEach(() => { judged.length = 0; });

    it("is heard against the song: the same recording is Exact, an edit of it Likely, another sound Different, and each stays", () => {
      const id = heardBy();
      id.link("song:a", found("soundcloud", "same"));
      id.link("song:a", found("soundcloud", "edit"));
      id.link("song:a", found("soundcloud", "other", { title: "Another Song" }));
      expect(asked).toEqual(["song:a", "song:a", "song:a"]);
      expect(id.unheard("song:a").map((c) => c.key).sort()).toEqual(["soundcloud:edit", "soundcloud:other", "soundcloud:same", "youtube:a"]);
      expect(store().unheardLinkSongs()).toEqual(["song:a"]);
      expect(id.heard("soundcloud:same", print(1))).toBe("none");
      expect(linkOf("soundcloud:same")).not.toHaveProperty("sound");
      id.heard("soundcloud:edit", { ...print(1), duration: 260 });
      id.heard("soundcloud:other", print(2));
      expect(id.heard("youtube:a", print(1))).toBe("none");
      expect(linkOf("soundcloud:same")).toMatchObject({ kind: "user", sound: "exact" });
      expect(linkOf("soundcloud:edit")).toMatchObject({ kind: "user", sound: "likely" });
      expect(linkOf("soundcloud:other")).toMatchObject({ kind: "user", sound: "different" });
      expect(rows("song:a")).toEqual([["soundcloud:same", "merged", "user"], ["soundcloud:edit", "merged", "user"], ["soundcloud:other", "merged", "user"]]);
      expect(judged).toContain("song:a");
      expect(store().unheardLinkSongs()).toEqual([]);
      expect(id.unheard("song:a")).toEqual([]);
    });

    it("is judged when it is linked once both prints are there, and a wrong one splits no other copy", () => {
      const id = heardBy();
      id.consider("song:a", found("soundcloud", "guess"));
      expect(rows("song:a")).toEqual([["soundcloud:guess", "merged", "likely"]]);
      id.heard("youtube:a", print(1));
      store().putPrint("soundcloud:wrong", print(3), clock);
      id.link("song:a", found("soundcloud", "wrong"));
      expect(linkOf("soundcloud:wrong")).toMatchObject({ kind: "user", sound: "different" });
      expect(judged).toEqual(["song:a"]);
      id.heard("soundcloud:guess", print(3));
      expect(rows("song:a")).toEqual([["soundcloud:wrong", "merged", "user"]]);
      id.consider("song:a", found("soundcloud", "good"));
      id.heard("soundcloud:good", print(1));
      expect(rows("song:a")).toEqual([["soundcloud:wrong", "merged", "user"], ["soundcloud:good", "merged", "sound"]]);
    });

    it("a library track linked is heard by its file's print", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("local-1", { title: "Other", downloaded: true, fileName: "x.flac" })], playlists: [] });
      const id = heardBy();
      id.heard("youtube:a", print(1));
      id.link("song:a", found("downloaded", "local-1"));
      expect(songOf("local-1")).toBe("song:a");
      id.heard("downloaded:local-1", print(1));
      expect(lib.trackById("local-1")?.songLink).toMatchObject({ kind: "user", sound: "exact" });
    });

    it("its own title, artists and album are the song's search names, and leave with it", () => {
      const id = heardBy();
      id.link("song:a", found("soundcloud", "sc:9", { title: "Canción", artists: ["Cantante", "Otro"], album: "Disco" }));
      const hints = () => store().namesOf("song:a").filter((n) => n.copy === "soundcloud:sc:9").map((n) => [n.field, n.value, n.role]);
      expect(hints().sort()).toEqual([["album", "Disco", "hint"], ["artist", "Cantante", "hint"], ["artist", "Otro", "hint"], ["title", "Canción", "hint"]]);
      expect(store().copiesOfSong("song:a")[0].data.album).toBe("Disco");
      expect(lib.lookupNamesOf(lib.trackById("a")!).flatMap((n) => [...(n.titles ?? []), ...(n.artists ?? [])]))
        .toEqual(expect.arrayContaining(["Canción", "Cantante", "Otro"]));
      expect(id.matchNamesOf(lib.trackById("a")!).aka).toContainEqual({ title: "Canción", artists: ["Cantante", "Otro"] });
      id.separate("song:a", "soundcloud:sc:9");
      expect(hints()).toEqual([]);
      expect(lib.lookupNamesOf(lib.trackById("a")!).flatMap((n) => n.titles ?? [])).not.toContain("Canción");
    });
  });

  it("a found copy in another song merges the two songs", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud" }), t("b"), t("c")], playlists: [] });
    const s = store();
    const v: StoredCopy = { songId: "song:sc:1", source: "youtube", id: "v", state: "merged",
                            link: { kind: "likely", why: "metadata", at: 1 }, data: { title: "Song", artists: ["A"] }, used: 1 };
    s.putCopy(v);
    const id = identity();
    expect(id.consider("song:a", found("soundcloud", "sc:1")).result).toBe("merged");
    expect(songOf("sc:1")).toBe("song:a");
    expect(lib.trackById("sc:1")?.songLink).toMatchObject({ kind: "likely" });
    expect(s.songOfCopy("youtube", "v")).toBe("song:a");

    id.link("song:b", found("youtube", "c"));
    expect(songOf("c")).toBe("song:b");
    expect(id.consider("song:a", found("youtube", "b")).result).toBe("merged");
    expect(songOf("a")).toBe("song:b");
    expect(songOf("sc:1")).toBe("song:b");
    expect(lib.trackById("c")?.songLink).toMatchObject({ kind: "user" });

    settings = { ...settings, merge: "exact" };
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud" })], playlists: [] });
    expect(identity().consider("song:a", found("soundcloud", "sc:1")).result).toBe("none");
    expect(songOf("sc:1")).toBe("song:sc:1");
  });

  it("a found copy one of the song's own copies vouches for joins the song", () => {
    const video = { title: "DREAMMODE / Otomachi Una, Kaai Yuki", artists: [], channel: "Atena", duration: 144, keys: [] };
    lib.setLibraryForTest({ tracks: [t("7Ucwpeg9iXM", video)], playlists: [] });
    const s = store(), id = identity();
    s.putCopy({ songId: "song:7Ucwpeg9iXM", source: "soundcloud", id: "sc:2196744787", state: "merged", used: 1,
                link: { kind: "sound", why: "fingerprint", at: 1 },
                data: { title: "Atena - どりーむもーど (DREAMMODE) feat. Otomachi Una & Kaai Yuki", artists: ["Atena feat. 音街ウナ・歌愛ユキ"], duration: 142 } });
    const tidal: Found = { source: "nullbeat", copy: { source: "nullbeat", id: "nb:464639109", media: "sound" },
                           side: { title: "どりーむもーど [Hi-Res]", artists: [], channel: "Atena", duration: 142, keys: [] } };
    expect(compareSongs(normalizeSide(video), normalizeSide(tidal.side)).why).toBe("title differs");
    expect(id.consider("song:7Ucwpeg9iXM", tidal)).toEqual({ result: "merged", songId: "song:7Ucwpeg9iXM" });
    expect(rows("song:7Ucwpeg9iXM")).toEqual([["soundcloud:sc:2196744787", "merged", "sound"], ["nullbeat:nb:464639109", "merged", "likely"]]);
    lib.setLibraryForTest({ tracks: [t("7Ucwpeg9iXM", video), t("XjVDmU0gGSY", { title: "どりーむもーど", artists: ["Atena"], duration: 141, songId: "song:7Ucwpeg9iXM", addedAt: 2 })], playlists: [] });
    expect(id.consider("song:7Ucwpeg9iXM", { ...tidal, copy: { source: "nullbeat", id: "nb:2", media: "sound" } }).result).toBe("merged");
    lib.setLibraryForTest({ tracks: [t("7Ucwpeg9iXM", video)], playlists: [] });
    s.putCopy({ songId: "song:7Ucwpeg9iXM", source: "soundcloud", id: "sc:1", state: "offered", used: 1, link: { kind: "likely", why: "metadata", at: 1 },
                data: { title: "どりーむもーど", artists: ["Atena"], duration: 142 } });
    expect(id.consider("song:7Ucwpeg9iXM", { ...tidal, copy: { source: "nullbeat", id: "nb:3", media: "sound" } }).result).toBe("none");
    s.dropCopy("soundcloud", "sc:1");
    s.putCopy({ songId: "song:7Ucwpeg9iXM", source: "soundcloud", id: "sc:1", state: "merged", used: 1, link: { kind: "likely", why: "metadata", at: 1 },
                data: { title: "どりーむもーど", artists: ["Atena"], duration: 142 } });
    expect(id.consider("song:7Ucwpeg9iXM", { ...tidal, copy: { source: "nullbeat", id: "nb:4", media: "sound" } }).result).toBe("none");
  });

  it("a song merged away stands for the song it went into", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b"), t("c")], playlists: [] });
    const id = identity();
    id.link("song:b", found("youtube", "c"));
    expect(id.consider("song:a", found("youtube", "b"))).toEqual({ result: "merged", songId: "song:b" });
    expect(songOf("a")).toBe("song:b");
    expect(id.consider("song:a", found("soundcloud", "v", {}, true))).toEqual({ result: "merged", songId: "song:b" });
    expect(id.consider("song:a", found("soundcloud", "w"))).toEqual({ result: "merged", songId: "song:b" });
    expect(rows("song:a")).toEqual([]);
    expect(rows("song:b")).toEqual([["soundcloud:v", "merged", "key"], ["soundcloud:w", "merged", "likely"]]);
    expect(id.link("song:a", found("soundcloud", "x"))).toBe("song:b");
    expect(rows("song:b").map((r) => r[0])).toContain("soundcloud:x");

    expect(id.consider("song:b", found("soundcloud", "w"))).toEqual({ result: "merged", songId: "song:b" });
    expect(id.consider("song:q", found("soundcloud", "y"))).toEqual({ result: "none", songId: "song:q" });
  });

  it("a merge undone by Separate no longer stands for its song", () => {
    onDisk();
    add("a"); add("b");
    const id = identity();
    expect(id.consider("song:b", found("youtube", "a")).songId).toBe("song:b");
    id.separate("song:b", "youtube:a");
    expect(songOf("a")).toBe("song:a");
    lib.removeTrack("a", false);
    expect(id.consider("song:a", found("soundcloud", "sc:1", {}, true)).songId).toBe("song:a");
    expect(rows("song:b")).toEqual([]);
    expect(id.songOf("youtube", "a")).toBe("song:a");

    add("c"); add("d"); add("e");
    const s = store();
    clock = 2000;
    s.setSongOf(["d"], "song:c", null);
    expect(id.consider("song:e", found("youtube", "c")).songId).toBe("song:e");
    clock = 3000;
    id.separate("song:e", "youtube:c");
    id.separate("song:e", "youtube:d");
    expect([songOf("c"), songOf("d")].every((x) => x !== "song:e" && x !== "song:c")).toBe(true);
    expect(id.consider("song:c", found("soundcloud", "sc:2", {}, true))).toEqual({ result: "offered", songId: "song:c" });
    expect(rows("song:e")).toEqual([]);
  });

  it("a removed track's song merged away answers as the song it joined", () => {
    onDisk();
    add("a"); add("b");
    const id = identity(), s = store();
    s.putCopy({ songId: "song:b", source: "soundcloud", id: "v", state: "merged",
                link: { kind: "likely", why: "metadata", at: 1 }, data: { title: "Song", artists: ["A"] }, used: 1 });
    expect(id.consider("song:a", found("youtube", "b")).songId).toBe("song:a");
    lib.removeTrack("b", false);
    expect(id.songOf("youtube", "b")).toBe("song:a");
    expect(id.songsOf([{ source: "youtube", id: "b" }, { source: "youtube", id: "a" }, { source: "soundcloud", id: "v" },
                       { source: "soundcloud", id: "new" }])).toEqual(["song:a", "song:a", "song:a", "song:new"]);
    expect(id.consider("song:b", found("soundcloud", "w")).songId).toBe("song:a");
    expect(id.link("song:b", found("soundcloud", "x"))).toBe("song:a");
    expect(rows("song:a").map((r) => r[0])).toEqual(["soundcloud:v", "soundcloud:w", "soundcloud:x"]);
  });

  it("two songs the user arranged are never merged by a match", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b"), t("c"), t("d")], playlists: [] });
    const id = identity();
    id.link("song:a", found("youtube", "c"));
    id.link("song:b", found("youtube", "d"));
    expect(id.consider("song:a", found("youtube", "b", {}, true)).result).toBe("none");
    expect(id.consider("song:b", found("youtube", "a", {}, true)).result).toBe("none");
    expect([songOf("a"), songOf("b"), songOf("c"), songOf("d")]).toEqual(["song:a", "song:b", "song:a", "song:b"]);
  });

  it("a user link does not keep an exact copy out", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("c"), t("b")], playlists: [] });
    const id = identity();
    id.link("song:a", found("youtube", "c"));
    expect(id.consider("song:a", found("youtube", "b", {}, true)).result).toBe("merged");
    expect(songOf("b")).toBe("song:a");
    expect(lib.trackById("c")?.songLink).toMatchObject({ kind: "user" });
  });

  it("a merge never weakens a track's link", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b"), t("c")], playlists: [] });
    const id = identity();
    id.consider("song:b", found("youtube", "c", {}, true));
    expect(lib.trackById("c")?.songLink).toMatchObject({ kind: "key" });
    expect(id.consider("song:a", found("youtube", "b")).result).toBe("merged");
    expect(songOf("c")).toBe("song:a");
    expect(lib.trackById("c")?.songLink).toMatchObject({ kind: "key" });
    expect(lib.trackById("b")?.songLink).toMatchObject({ kind: "likely" });
  });

  it("different recording ids never merge on their own", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b")], playlists: [] });
    const id = identity(), s = store();
    s.addKey("song:a", mbid(M1, "youtube:a"));
    s.addKey("song:b", mbid(M2, "youtube:b"));
    expect(id.consider("song:a", found("youtube", "b")).result).toBe("none");
    expect(id.consider("song:a", found("youtube", "b", {}, true)).result).toBe("none");
    expect(songOf("b")).toBe("song:b");

    expect(id.consider("song:a", found("youtube", "v", { keys: [mbid(M2, "youtube:v")] }, true)).result).toBe("none");
    expect(id.consider("song:a", found("youtube", "w", { keys: [mbid(M2, "youtube:w")] })).result).toBe("none");
    expect(rows("song:a")).toEqual([]);
    expect(s.keysOfSong("song:a").map((k) => k.value)).toEqual([M1]);

    id.link("song:a", found("youtube", "b"));
    expect(songOf("b")).toBe("song:a");
  });

  it("two guesses never confirm each other", () => {
    const id = identity(), s = store();
    id.consider("song:a", found("soundcloud", "sc:1"));
    id.consider("song:a", found("soundcloud", "sc:2"));
    expect(id.heard("soundcloud:sc:1", print(1))).toBe("none");
    expect(id.heard("soundcloud:sc:2", print(1))).toBe("none");
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "likely"], ["soundcloud:sc:2", "merged", "likely"]]);
    expect(id.heard("youtube:a", print(9))).toBe("split");
    expect(rows("song:a")).toEqual([]);
    expect(s.isApart("soundcloud:sc:1", "youtube:a") && s.isApart("soundcloud:sc:2", "youtube:a")).toBe(true);
  });

  it("a Likely copy whose keys a later exact copy shares becomes exact with agreeing titles", () => {
    const id = identity();
    const keys = (copy: string) => [isrc(X, copy), mbid(M1, copy)];
    id.consider("song:a", found("share", "s1", { keys: keys("share:s1") }));
    id.consider("song:a", found("folder", "f1", { title: "Other", keys: [isrc(X, "folder:f1")] }));
    expect(rows("song:a")).toEqual([["share:s1", "merged", "likely"], ["folder:f1", "offered", "likely"]]);
    id.consider("song:a", found("jellyfin", "j1", { keys: keys("jellyfin:j1") }));
    expect(rows("song:a")).toEqual([["share:s1", "merged", "key"], ["folder:f1", "offered", "likely"], ["jellyfin:j1", "merged", "key"]]);
    expect(store().copiesOfSong("song:a")[0].link).toMatchObject({ kind: "key", why: "mbid" });
  });

  it("a Deezer ISRC never joins two songs by itself", () => {
    onDisk();
    settings = { ...settings, merge: "exact" };
    const deezer = (copy: string): StoredKey => ({ kind: "isrc", value: X, how: "deezer", copy });
    add("a", { artists: ["A"] });
    add("b", { title: "Other", channel: "B", artists: ["B"] });
    const id = identity(), s = store();
    expect(id.added("a")).toBe("song:a");
    expect(id.learned("youtube:a", [deezer("youtube:a")])).toBe("song:a");
    expect(s.keysOfSong("song:a")).toEqual([deezer("youtube:a")]);
    expect(id.consider("song:a", found("youtube", "b", { title: "Other", artists: ["B"], duration: 200,
                                                         keys: [isrc(X, "youtube:b")] })).result).toBe("none");
    expect(songOf("b")).toBe("song:b");
    expect(id.learned("youtube:b", [deezer("youtube:b")])).toBe("song:b");
    expect(s.songOfKey({ kind: "isrc", value: X })).toBe("song:a");
    expect(id.copyOfKeys([{ kind: "isrc", value: X }])).toBeUndefined();
    const Y = "GBAYE0601498";
    const v = id.played(found("youtube", "v", { title: "Third", artists: ["C"], duration: 150 }));
    s.addKey(v, { ...deezer("youtube:v"), value: Y });
    add("sc:1", { source: "soundcloud", title: "Third", channel: "C", artists: ["C"], duration: 150 });
    expect(id.added("sc:1", [isrc(Y, "soundcloud:sc:1")])).toBe("song:sc:1");
    expect(id.consider("song:a", found("soundcloud", "sc:9", { keys: [isrc(X, "soundcloud:sc:9")] })).result).toBe("offered");
    expect(rows("song:a")).toEqual([["soundcloud:sc:9", "offered", "likely"]]);
  });

  describe("an artist heard", () => {
    const rec = (credits: Array<{ mbid: string; name: string }>) =>
      ({ title: "Song", artists: credits.map((c) => c.name), duration: 200, aliases: [], keys: [], credits: credits.map((c) => ({ ...c, aliases: [] })) });
    it("a sound-matched recording with one credit links its MusicBrainz artist to the channel of the copy heard", () => {
      lib.setLibraryForTest({ tracks: [t("a", { channelId: "UCkikuo0000000000000000", artists: [] })], playlists: [] });
      const id = identity(), s = store();
      s.addKey("song:a", { kind: "mbid", value: M1, how: "sound", copy: "youtube:a" });
      id.learnedRecording(M1, rec([{ mbid: "artist-1", name: "Kikuo" }]));
      expect(lib.libraryDbForTest().linkedOwners("artist:mb:artist-1")).toEqual(["artist:mb:artist-1", "artist:yt:UCkikuo0000000000000000"]);
    });

    it("never through a recording with two credits, a key not heard, or a copy credited to several artists", () => {
      lib.setLibraryForTest({ tracks: [t("a", { channelId: "UCa000000000000000000000", artists: [] }),
                                       t("b", { channelId: "UCb000000000000000000000", artists: ["A", "B"] })], playlists: [] });
      const id = identity(), s = store();
      s.addKey("song:a", { kind: "mbid", value: M1, how: "sound", copy: "youtube:a" });
      id.learnedRecording(M1, rec([{ mbid: "artist-1", name: "A" }, { mbid: "artist-2", name: "B" }]));
      s.addKey("song:b", { kind: "mbid", value: M2, how: "sound", copy: "youtube:b" });
      id.learnedRecording(M2, rec([{ mbid: "artist-3", name: "A" }]));
      s.addKey("song:a", { kind: "mbid", value: "m-guess", how: "inferred", copy: "youtube:a" });
      id.learnedRecording("m-guess", rec([{ mbid: "artist-4", name: "A" }]));
      for (const a of ["artist-1", "artist-2", "artist-3", "artist-4"]) expect(lib.libraryDbForTest().linkedOwners(`artist:mb:${a}`)).toHaveLength(1);
    });
  });

  describe("evidence", () => {
    it("a join stores the facts it was judged on", () => {
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      store().addKey("song:a", isrc(X, "youtube:a"));
      const id = identity();
      expect(id.consider("song:a", found("soundcloud", "sc:1", { keys: [isrc(X, "soundcloud:sc:1")] })).result).toBe("merged");
      const e = store().evidenceOf("song:a", "soundcloud:sc:1")!;
      expect(e).toMatchObject({ level: "exact", rules: MATCH_RULES });
      expect(e.facts).toEqual(expect.arrayContaining([{ field: "isrc", level: "shared", weight: 50 }, { field: "title", level: "equal", weight: 40 }]));
    });

    it("a rule bump judges stored facts again, asking nothing", () => {
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      const s = store();
      s.putEvidence({ a: "song:a", b: "soundcloud:sc:1", rules: MATCH_RULES - 1, level: "none", score: 0, at: 1,
                      facts: [{ field: "title", level: "equal", weight: 0 }, { field: "artist", level: "meet", weight: 0 },
                              { field: "length", level: "3s", weight: 0 }] });
      expect(identity().rejudgeEvidence()).toBe(1);
      expect(s.evidenceOf("song:a", "soundcloud:sc:1")).toMatchObject({ rules: MATCH_RULES, level: "likely", score: 75 });
      expect(identity().rejudgeEvidence()).toBe(0);
    });

    it("a sound comparison is a sound fact of its pair", () => {
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      const s = store();
      s.soundChecked("youtube:b", "youtube:a", 5);
      expect(s.wasSoundChecked("youtube:a", "youtube:b")).toBe(5);
      expect(s.evidenceOf("youtube:a", "youtube:b")?.facts).toEqual([{ field: "sound", level: "checked", weight: 0 }]);
    });
  });

  describe("a key learned late", () => {
    it("re-opens the question: two library songs sharing a declared ISRC merge when their titles agree, at any length", () => {
      for (const merge of ["exact", "likely"] as const) {
        settings = { ...settings, merge };
        lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", duration: 205, addedAt: 2 }),
                                         t("c", { source: "soundcloud", duration: 240, addedAt: 3 })], playlists: [] });
        const id = identity();
        expect(id.learned("youtube:a", [isrc(X, "youtube:a")])).toBe("song:a");
        expect(id.learned("soundcloud:b", [isrc(X, "soundcloud:b")])).toBe("song:a");
        expect(songOf("b")).toBe("song:a");
        expect(lib.trackById("b")?.songLink).toMatchObject({ kind: "key", why: "isrc" });
        expect(id.learned("soundcloud:c", [isrc(X, "soundcloud:c")])).toBe("song:a");
        expect(songOf("c")).toBe("song:a");
      }
    });

    it("naming another version is ignored: a live take sharing the studio song's ISRC is not suggested", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", title: "Song (Live)", addedAt: 2 })], playlists: [] });
      const id = identity(), s = store();
      id.learned("youtube:a", [isrc(X, "youtube:a")]);
      expect(id.learned("soundcloud:b", [isrc(X, "soundcloud:b")])).toBe("song:b");
      expect(s.suggestionsOf("song:a")).toEqual([]);
    });

    it("whose titles differ, the later song is suggested to the earlier and both keep the key", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", title: "Other Words", addedAt: 2 })], playlists: [] });
      const id = identity(), s = store();
      id.learned("youtube:a", [isrc(X, "youtube:a")]);
      expect(id.learned("soundcloud:b", [isrc(X, "soundcloud:b")])).toBe("song:b");
      expect(songOf("b")).toBe("song:b");
      expect(s.songsOfKey({ kind: "isrc", value: X })).toEqual(["song:a", "song:b"]);
      expect(s.suggestionsOf("song:a").map((x) => x.track)).toEqual(["b"]);
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", addedAt: 2 })], playlists: [] });
      s.setApart("youtube:a", "soundcloud:b", 1);
      const again = identity();
      again.learned("youtube:a", [isrc(X, "youtube:a")]);
      expect(again.learned("soundcloud:b", [isrc(X, "soundcloud:b")])).toBe("song:b");
      expect(s.suggestionsOf("song:a")).toEqual([]);
    });
  });

  describe("a Deezer ISRC", () => {
    const guess = (value: string, copy: string): StoredKey => ({ kind: "isrc", value, how: "deezer", copy });
    beforeEach(() => { settings = { ...settings, merge: "exact" }; });

    it("never merges two library songs under Exact", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", duration: 201, addedAt: 2 })], playlists: [] });
      const id = identity();
      id.learned("youtube:a", [guess(X, "youtube:a")]);
      expect(id.consider("song:a", found("soundcloud", "b", { keys: [isrc(X, "soundcloud:b")] })).result).toBe("none");
      expect(songOf("b")).toBe("song:b");
    });

    it("never draws in a track added with that ISRC declared; the declaration takes the key", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", duration: 201, addedAt: 2, songId: "song:b" })], playlists: [] });
      const id = identity();
      id.learned("youtube:a", [guess(X, "youtube:a")]);
      expect(id.added("b", [isrc(X, "soundcloud:b")])).toBe("song:b");
      expect(songOf("a")).toBe("song:a");
      expect(store().keysOfSong("song:b")).toEqual([isrc(X, "soundcloud:b")]);
    });

    it("gives way to a song that declares it, and its Deezer answer is noted", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { source: "soundcloud", duration: 205, addedAt: 2, songId: "song:b" })], playlists: [] });
      const id = identity();
      id.learned("youtube:a", [guess(X, "youtube:a")]);
      expect(id.added("b", [isrc(X, "soundcloud:b")])).toBe("song:b");
      expect(store().songOfKey({ kind: "isrc", value: X })).toBe("song:b");
      expect(store().keysOfSong("song:a")).toEqual([]);
      expect(store().checkOf("youtube:a", "deezer")).toMatchObject({ found: true });
      expect(id.learned("youtube:a", [isrc(X, "youtube:a")])).toBe("song:a");
      expect(songOf("b")).toBe("song:a");
      expect(store().songsOfKey({ kind: "isrc", value: X })).toEqual(["song:a"]);
    });

    it("never anchors a sound match: a different founder still splits what it brought", () => {
      settings = { ...settings, merge: "likely" };
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      const id = identity();
      id.learned("youtube:a", [guess(X, "youtube:a")]);
      id.consider("song:a", found("soundcloud", "w", { keys: [isrc(X, "soundcloud:w")] }));
      id.consider("song:a", found("bandcamp", "w2"));
      const both = [["soundcloud:w", "merged", "likely"], ["bandcamp:w2", "merged", "likely"]];
      expect(rows("song:a")).toEqual(both);
      id.heard("soundcloud:w", print(7));
      id.heard("bandcamp:w2", print(7));
      expect(rows("song:a")).toEqual(both);
      id.heard("youtube:a", print(1));
      expect(rows("song:a")).toEqual([]);
    });
  });

  it("an offered copy merged by sound brings its keys", () => {
    settings = { ...settings, merge: "exact" };
    const id = identity(), s = store();
    expect(id.consider("song:a", found("soundcloud", "sc:1", { keys: [isrc(X, "soundcloud:sc:1")] })).result).toBe("offered");
    expect(s.keysOfSong("song:a")).toEqual([]);
    id.heard("youtube:a", print(1));
    expect(id.heard("soundcloud:sc:1", print(1))).toBe("merged");
    expect(s.keysOfSong("song:a")).toEqual([isrc(X, "soundcloud:sc:1")]);
  });

  it("a user link of an offered copy keeps what its source said", () => {
    settings = { ...settings, merge: "exact" };
    const id = identity(), s = store();
    const f = found("soundcloud", "sc:1", { channel: "NullBeat", keys: [isrc(X, "soundcloud:sc:1")] });
    f.copy.pageUrl = "https://soundcloud.com/nullbeat/song";
    expect(id.consider("song:a", f).result).toBe("offered");
    id.link("song:a", { source: "soundcloud", copy: { source: "soundcloud", id: "sc:1", media: "sound" },
                        side: { title: "Song", artists: [], duration: 201, keys: [] } });
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "user"]]);
    expect(s.copiesOfSong("song:a")[0].data).toMatchObject({ artists: ["A"], channel: "NullBeat",
                                                             pageUrl: "https://soundcloud.com/nullbeat/song" });
    expect(s.keysOfSong("song:a")).toEqual([isrc(X, "soundcloud:sc:1")]);
  });

  it("a copy is in one song only", () => {
    onDisk();
    add("a");
    settings = { ...settings, merge: "exact" };
    const id = identity();
    expect(id.consider("song:a", found("soundcloud", "sc:1")).result).toBe("offered");
    add("sc:1", { source: "soundcloud", channel: "A" });
    expect(id.added("sc:1")).toBe("song:sc:1");
    expect(rows("song:a")).toEqual([]);
    settings = { ...settings, merge: "likely" };
    expect(id.consider("song:a", found("soundcloud", "sc:1")).result).toBe("merged");
    expect(songOf("sc:1")).toBe("song:a");
    expect(rows("song:a")).toEqual([]);

    lib.setLibraryForTest({ tracks: [t("a"), t("sc:2", { source: "soundcloud" })], playlists: [] });
    const s = store();
    s.putCopy({ songId: "song:a", source: "soundcloud", id: "sc:2", state: "offered",
                link: { kind: "likely", why: "metadata", at: 1 }, data: { title: "Song", artists: ["A"] }, used: 1 });
    settings = { ...settings, merge: "exact" };
    expect(identity().consider("song:a", found("soundcloud", "sc:2")).result).toBe("none");
    expect(rows("song:a")).toEqual([["soundcloud:sc:2", "offered", "likely"]]);
    settings = { ...settings, merge: "likely" };
    expect(identity().consider("song:a", found("soundcloud", "sc:2")).result).toBe("merged");
    expect(songOf("sc:2")).toBe("song:a");
    expect(rows("song:a")).toEqual([]);
  });

  it("a background consider merge with no changed call moves the songs", () => {
    let moved = 0;
    const off = lib.onSongsMoved(() => moved++);
    try {
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { keys: [isrc(X, "soundcloud:sc:1")] })).result).toBe("merged");
      expect(moved).toBeGreaterThan(0);
    } finally { off(); }
  });

  it("a heard split moves the songs", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:4", { source: "soundcloud" })], playlists: [] });
    const id = identity();
    expect(id.heard("youtube:a", print(1))).toBe("none");
    expect(id.consider("song:a", found("soundcloud", "sc:4")).result).toBe("merged");
    let moved = 0;
    const off = lib.onSongsMoved(() => moved++);
    try {
      expect(id.heard("soundcloud:sc:4", print(4))).toBe("split");
      expect(moved).toBeGreaterThan(0);
    } finally { off(); }
  });

  it("sound upgrades a likely link and splits a wrong one", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:4", { source: "soundcloud" })], playlists: [] });
    const id = identity(), s = store();
    id.consider("song:a", found("soundcloud", "sc:1"));
    expect(id.heard("youtube:a", print(1))).toBe("none");
    expect(id.heard("soundcloud:sc:1", print(1))).toBe("merged");
    expect(s.copiesOfSong("song:a")[0].link).toMatchObject({ kind: "sound", at: 1000 });
    expect(s.storedPrint("soundcloud:sc:1")).toEqual(print(1));

    id.consider("song:a", found("soundcloud", "sc:2"));
    expect(id.heard("soundcloud:sc:2", print(2))).toBe("split");
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "sound"]]);
    expect(s.isApart("soundcloud:sc:2", "youtube:a")).toBe(true);
    expect(id.consider("song:a", found("soundcloud", "sc:2")).result).toBe("apart");

    expect(id.consider("song:a", found("soundcloud", "sc:4")).result).toBe("merged");
    expect(songOf("sc:4")).toBe("song:a");
    expect(id.heard("soundcloud:sc:4", print(4))).toBe("split");
    expect(songOf("sc:4")).toBe("song:sc:4");
    expect(s.isApart("soundcloud:sc:4", "youtube:a")).toBe(true);

    id.link("song:a", found("soundcloud", "sc:3"));
    expect(id.heard("soundcloud:sc:3", print(3))).toBe("none");
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "sound"], ["soundcloud:sc:3", "merged", "user"]]);
  });

  it("a sound match merges an offered copy, never across a version", () => {
    settings = { ...settings, merge: "exact" };
    lib.setLibraryForTest({ tracks: [t("a", { title: "曲名", artists: ["歌手"] })], playlists: [] });
    const id = identity(), s = store();
    const offered = (copyId: string, title: string): StoredCopy => ({ songId: "song:a", source: "soundcloud", id: copyId,
      state: "offered", link: { kind: "likely", why: "metadata", at: 1 }, data: { title, artists: ["歌手"], duration: 200 }, used: 1 });
    const instrumental: Print = { ...print(1), raw: coverOf(print(1).raw) };
    s.putCopy(offered("sc:1", "曲名 (Instrumental)"));
    s.putCopy(offered("sc:2", "曲名"));
    id.heard("youtube:a", print(1));
    expect(id.heard("soundcloud:sc:1", instrumental)).toBe("none");
    expect(id.heard("soundcloud:sc:2", print(1))).toBe("merged");
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "offered", "likely"], ["soundcloud:sc:2", "merged", "sound"]]);

    s.putCopy({ ...offered("sc:3", "曲名"), songId: "song:z" });
    s.putCopy({ ...offered("sc:4", "曲名"), songId: "song:z" });
    id.heard("soundcloud:sc:3", print(5));
    expect(id.heard("soundcloud:sc:4", print(5))).toBe("none");
    expect(rows("song:z")).toEqual([["soundcloud:sc:3", "offered", "likely"], ["soundcloud:sc:4", "offered", "likely"]]);
  });

  describe("a match only through another name", () => {
    const BUTAI = "\u821e\u53f0\u6027\u30ca\u30cb\u30ab";
    const named = () => {
      lib.setLibraryForTest({ tracks: [t("a", { title: "Histrionic", artists: ["Kikuo"], channel: "Kikuo" })], playlists: [] });
      store().putNames("song:a", [{ field: "title", value: BUTAI, lang: "ja", origin: "youtube", role: "original", copy: "youtube:a", at: 1 },
                                  { field: "title", value: "Hisutorionikku", lang: "ja-Latn", origin: "generated", role: "", copy: "", at: 1 }]);
    };
    const theirs = (title: string) => found("soundcloud", "sc:1", { title, artists: ["Kikuo"] });

    it("is offered, never merged", () => {
      named();
      expect(identity().sideOf("song:a").names).toEqual([{ title: BUTAI }]);
      for (const merge of ["exact", "likely"] as const) {
        settings = { ...settings, merge };
        store().dropCopy("soundcloud", "sc:1");
        expect(identity().consider("song:a", theirs(BUTAI)).result).toBe("offered");
        expect(rows("song:a")).toEqual([["soundcloud:sc:1", "offered", "likely"]]);
      }
      store().dropCopy("soundcloud", "sc:1");
      expect(identity().consider("song:a", theirs("Hisutorionikku")).result).toBe("none");
    });

    it("an artist matched only through a stored name is offered under Likely", () => {
      lib.setLibraryForTest({ tracks: [t("a", { title: BUTAI, artists: ["\u304d\u304f\u304a"], channel: "\u304d\u304f\u304a" })], playlists: [] });
      store().putNames("song:a", [{ field: "artist", value: "Kikuo", lang: "en", origin: "ytm", role: "", copy: "youtube:a", at: 1 }]);
      expect(identity().consider("song:a", theirs(BUTAI)).result).toBe("offered");
      expect(rows("song:a")).toEqual([["soundcloud:sc:1", "offered", "likely"]]);
    });

    it("sound merges it", () => {
      named();
      const id = identity();
      expect(id.consider("song:a", theirs(BUTAI)).result).toBe("offered");
      id.heard("youtube:a", print(1));
      expect(id.heard("soundcloud:sc:1", print(1))).toBe("merged");
      expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "sound"]]);
    });

    it("more than 3 s away stays an offer and is never held: a stored print alone decides it", () => {
      named();
      const s = store(), far = (id: string) => found("soundcloud", id, { title: BUTAI, artists: ["Kikuo"], duration: 206 });
      const id = identity();
      expect(id.consider("song:a", far("sc:1"))).toEqual({ result: "offered", songId: "song:a" });
      expect(asked).toEqual([]);
      expect(s.copiesOfSong("song:a")[0]).toMatchObject({ state: "offered", link: { kind: "likely", why: "metadata" } });
      expect(id.heldSongs()).toEqual([]);
      s.putPrint("youtube:a", print(1), 1);
      s.putPrint("soundcloud:sc:1", print(1), 1);
      expect(id.consider("song:a", far("sc:1"))).toEqual({ result: "merged", songId: "song:a" });
      expect(rows("song:a")).toEqual([["soundcloud:sc:1", "merged", "sound"]]);
      s.dropCopy("soundcloud", "sc:1");
      s.putPrint("soundcloud:sc:1", print(99), 1);
      expect(id.consider("song:a", far("sc:1")).result).toBe("none");
      expect(s.isApart("soundcloud:sc:1", "youtube:a")).toBe(true);
      lib.setLibraryForTest({ tracks: [t("a", { title: "Histrionic", artists: ["Kikuo"], channel: "Kikuo" }),
                                        t("sc:2", { source: "soundcloud", title: BUTAI, artists: ["Kikuo"], duration: 206 })], playlists: [] });
      expect(identity().consider("song:a", far("sc:2")).result).toBe("none");
      expect(songOf("sc:2")).toBe("song:sc:2");
    });
  });

  describe("a Likely copy more than 3 s from its song", () => {
    const far = (extra: Partial<Found["side"]> = {}): Found => found("nullbeat", "nb:1", { duration: 228, ...extra });
    const link = (why: string, kind = "likely") => ({ kind, why, at: 1000 });

    it("within 3 s is merged as before, and heard at once", () => {
      expect(identity().consider("song:a", found("soundcloud", "sc:1")).result).toBe("merged");
      expect(asked).toEqual(["song:a"]);
    });

    it("is held as an offer until its print is heard, then merged by sound", () => {
      const id = identity(), s = store();
      expect(id.consider("song:a", far())).toEqual({ result: "offered", songId: "song:a" });
      expect(asked).toEqual(["song:a"]);
      expect(s.copiesOfSong("song:a")[0]).toMatchObject({ state: "offered", link: link("checking") });
      expect(id.unheard("song:a").map((c) => c.key)).toEqual(["youtube:a", "nullbeat:nb:1"]);
      expect(id.heldSongs()).toEqual(["song:a"]);
      expect(id.heard("youtube:a", print(1))).toBe("none");
      expect(rows("song:a")).toEqual([["nullbeat:nb:1", "offered", "likely"]]);
      expect(id.consider("song:a", far())).toEqual({ result: "offered", songId: "song:a" });
      expect(s.copiesOfSong("song:a")[0].link).toEqual(link("checking"));
      expect(id.heard("nullbeat:nb:1", { ...print(1), head: true, duration: 228 })).toBe("merged");
      expect(rows("song:a")).toEqual([["nullbeat:nb:1", "merged", "sound"]]);
      expect(s.copiesOfSong("song:a")[0].link).toEqual(link("fingerprint", "sound"));
      expect(id.heldSongs()).toEqual([]);
    });

    it("a stored print on each side passes with no head asked for", () => {
      const s = store();
      s.putPrint("youtube:a", print(1), 1);
      s.putPrint("nullbeat:nb:1", print(1), 1);
      expect(identity().consider("song:a", far())).toEqual({ result: "merged", songId: "song:a" });
      expect(asked).toEqual([]);
      expect(rows("song:a")).toEqual([["nullbeat:nb:1", "merged", "sound"]]);
    });

    it("another sound refuses it: sound differs", () => {
      const id = identity(), s = store();
      s.putPrint("youtube:a", print(1), 1);
      s.putPrint("nullbeat:nb:1", print(99), 1);
      expect(id.consider("song:a", far()).result).toBe("none");
      expect(logs.join("\n")).toMatch(/sounds another recording than song:a: sound differs/);
      expect(s.copiesOfSong("song:a")).toEqual([]);
      expect(s.isApart("nullbeat:nb:1", "youtube:a")).toBe(true);
      expect(id.consider("song:a", far()).result).toBe("apart");
      lib.setLibraryForTest({ tracks: [t("b")], playlists: [] });
      expect(id.consider("song:b", found("nullbeat", "nb:2", { duration: 228 })).result).toBe("offered");
      id.heard("youtube:b", print(1));
      expect(id.heard("nullbeat:nb:2", print(99))).toBe("split");
      expect(rows("song:b")).toEqual([]);
      expect(s.isApart("nullbeat:nb:2", "youtube:b")).toBe(true);
    });

    it("a print that cannot be read uses the copy by its words", () => {
      const id = identity(), s = store();
      expect(id.consider("song:a", far()).result).toBe("offered");
      expect(id.release("youtube:a", "offline")).toBe("song:a");
      expect(rows("song:a")).toEqual([["nullbeat:nb:1", "merged", "likely"]]);
      expect(s.copiesOfSong("song:a")[0].link).toEqual(link("metadata"));
      expect(id.release("youtube:a", "offline")).toBeUndefined();
      expect(id.heldSongs()).toEqual([]);
    });

    it("a copy another song holds: the songs merge, and it waits as an offer among them", () => {
      const id = identity(), s = store();
      expect(id.played(far())).toBe("song:nb:1");
      expect(rows("song:nb:1")).toEqual([["nullbeat:nb:1", "merged", "own"]]);
      expect(id.consider("song:a", far())).toEqual({ result: "offered", songId: "song:a" });
      expect(asked).toEqual(["song:a"]);
      expect(rows("song:a")).toEqual([["nullbeat:nb:1", "offered", "likely"]]);
      expect(s.copiesOfSong("song:a")[0].link).toEqual(link("checking"));
      expect(s.songOfCopy("nullbeat", "nb:1")).toBe("song:a");
      id.heard("youtube:a", print(1));
      expect(id.heard("nullbeat:nb:1", print(1))).toBe("merged");
      expect(rows("song:a")).toEqual([["nullbeat:nb:1", "merged", "sound"]]);
    });

    it("a library track in another song merges by its words, and its sound is heard after", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("nb:1", { source: "nullbeat", duration: 228 })], playlists: [] });
      const id = identity(), s = store();
      expect(id.consider("song:a", far())).toEqual({ result: "merged", songId: "song:a" });
      expect(asked).toEqual(["song:a"]);
      expect(songOf("nb:1")).toBe("song:a");
      expect(lib.trackById("nb:1")?.songLink).toEqual(link("metadata"));
      expect(id.unheard("song:a").map((c) => c.key)).toEqual(["youtube:a", "nullbeat:nb:1"]);
      id.heard("youtube:a", print(1));
      expect(id.heard("nullbeat:nb:1", print(99))).toBe("split");
      expect(songOf("nb:1")).toBe("song:nb:1");
      expect(s.isApart("nullbeat:nb:1", "youtube:a")).toBe(true);
    });

    it("under Exact only the copy is offered as before, and heard at once", () => {
      settings = { ...settings, merge: "exact" };
      const s = store();
      expect(identity().consider("song:a", far()).result).toBe("offered");
      expect(asked).toEqual(["song:a"]);
      expect(s.copiesOfSong("song:a")[0].link).toEqual(link("metadata"));
    });

    it("the user's link of a held copy wins", () => {
      const id = identity();
      id.consider("song:a", far());
      id.link("song:a", far());
      expect(rows("song:a")).toEqual([["nullbeat:nb:1", "merged", "user"]]);
      expect(id.heldSongs()).toEqual([]);
    });
  });

  describe("a strict sound match", () => {
    const mirinae = (): Found => found("nullbeat", "nb:494309715", { title: "MIRINAE", artists: ["HIRO"], duration: 254 });
    const song = () => lib.setLibraryForTest({ tracks: [t("SHf0h8TEBlQ", { title: "MIRINAE", artists: ["TAK", "Zekk"], duration: 258 })], playlists: [] });
    const sound = { kind: "sound", why: "fingerprint", at: 1000 };
    const whole = (seed: number): Print => print(seed, 948);

    it("joins copies whose words differ", () => {
      song();
      const id = identity(), s = store();
      expect(compareSongs(normalizeSide(id.sideOf("song:SHf0h8TEBlQ")), normalizeSide(mirinae().side)).level).toBe("none");
      s.putPrint("youtube:SHf0h8TEBlQ", print(1), 1);
      s.putPrint("nullbeat:nb:494309715", print(1), 1);
      expect(id.consider("song:SHf0h8TEBlQ", mirinae())).toEqual({ result: "merged", songId: "song:SHf0h8TEBlQ" });
      expect(rows("song:SHf0h8TEBlQ")).toEqual([["nullbeat:nb:494309715", "merged", "sound"]]);
      expect(s.copiesOfSong("song:SHf0h8TEBlQ")[0].link).toEqual(sound);
      settings = { ...settings, merge: "exact" };
      song();
      store().putPrint("youtube:SHf0h8TEBlQ", print(1), 1);
      store().putPrint("nullbeat:nb:494309715", print(1), 1);
      expect(identity().consider("song:SHf0h8TEBlQ", mirinae())).toEqual({ result: "merged", songId: "song:SHf0h8TEBlQ" });
      expect(rows("song:SHf0h8TEBlQ")).toEqual([["nullbeat:nb:494309715", "merged", "sound"]]);
      song();
      expect(identity().consider("song:SHf0h8TEBlQ", mirinae()).result).toBe("none");
    });

    it("a cover-like print is not strict and does not join on sound", () => {
      song();
      const s = store(), cover: Print = { ...whole(1), raw: coverOf(whole(1).raw) };
      expect(alikeVerdict(whole(1), cover)).toBe("same");
      s.putPrint("youtube:SHf0h8TEBlQ", whole(1), 1);
      s.putPrint("nullbeat:nb:494309715", cover, 1);
      expect(identity().consider("song:SHf0h8TEBlQ", mirinae())).toEqual({ result: "none", songId: "song:SHf0h8TEBlQ" });
      expect(rows("song:SHf0h8TEBlQ")).toEqual([]);
    });

    it("an official music video is never a copy by its sound", () => {
      const video: Found = found("youtube", "uGcsIdGOuZY", { duration: 230, videoType: "omv" });
      const intro: Print = { ...whole(1), raw: [...whole(2).raw.slice(0, 242), ...whole(1).raw] };
      const s = store();
      s.putPrint("youtube:a", whole(1), 1);
      s.putPrint("youtube:uGcsIdGOuZY", intro, 1);
      expect(identity().consider("song:a", video)).toEqual({ result: "none", songId: "song:a" });
      expect(rows("song:a")).toEqual([]);
      s.putCopy({ songId: "song:a", source: "youtube", id: "v2", state: "offered", link: { kind: "likely", why: "metadata", at: 1 },
                  data: { title: "Song (Official Video)", artists: ["A"], duration: 230 }, used: 1 });
      const id = identity();
      id.heard("youtube:a", whole(1));
      expect(id.heard("youtube:v2", intro)).toBe("none");
      expect(rows("song:a")).toEqual([["youtube:v2", "offered", "likely"]]);
      expect(asked).toEqual([]);
    });

    it("far apart in length the print joins by the words beside it, never alone", () => {
      const long = (title: string, artists: string[]) => found("nullbeat", "nb:9", { title, artists, duration: 348 });
      settings = { ...settings, merge: "exact" };
      song();
      store().putPrint("youtube:SHf0h8TEBlQ", whole(1), 1);
      store().putPrint("nullbeat:nb:9", { ...whole(1), duration: 348 }, 1);
      expect(identity().consider("song:SHf0h8TEBlQ", long("MIRINAE", ["TAK"])).result).toBe("offered");
      expect(identity().consider("song:SHf0h8TEBlQ", long("Other", ["HIRO"])).result).toBe("none");
      settings = { ...settings, merge: "likely" };
      song();
      store().putPrint("youtube:SHf0h8TEBlQ", whole(1), 1);
      store().putPrint("nullbeat:nb:9", { ...whole(1), duration: 348 }, 1);
      expect(identity().consider("song:SHf0h8TEBlQ", long("MIRINAE", ["TAK"]))).toEqual({ result: "merged", songId: "song:SHf0h8TEBlQ" });
      expect(rows("song:SHf0h8TEBlQ")).toEqual([["nullbeat:nb:9", "merged", "sound"]]);
    });

    it("a version word offers the same recording, never joins it", () => {
      for (const merge of ["exact", "likely"] as const) {
        settings = { ...settings, merge };
        song();
        const s = store();
        s.putPrint("youtube:SHf0h8TEBlQ", whole(1), 1);
        s.putPrint("nullbeat:nb:494309715", whole(1), 1);
        expect(identity().consider("song:SHf0h8TEBlQ", found("nullbeat", "nb:494309715", { title: "MIRINAE (Instrumental)", duration: 254 })))
          .toEqual({ result: "offered", songId: "song:SHf0h8TEBlQ" });
        expect(rows("song:SHf0h8TEBlQ")).toEqual([["nullbeat:nb:494309715", "offered", "likely"]]);
        expect(identity().heard("nullbeat:nb:494309715", whole(1))).toBe("none");
        expect(rows("song:SHf0h8TEBlQ")).toEqual([["nullbeat:nb:494309715", "offered", "likely"]]);
      }
    });

    it("keeps a music video merged by its words when its print is heard, never as a sound copy", () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("v", { title: "Song (Music Video)", duration: 230 })], playlists: [] });
      const id = identity(), s = store();
      expect(id.consider("song:a", found("youtube", "v", { title: "Song (Music Video)", duration: 230 }))).toEqual({ result: "merged", songId: "song:a" });
      expect(lib.trackById("v")?.songLink).toEqual({ kind: "likely", why: "metadata", at: 1000 });
      const intro: Print = { ...whole(1), raw: [...whole(2).raw.slice(0, 242), ...whole(1).raw] };
      s.putPrint("youtube:a", whole(1), 1);
      expect(id.heard("youtube:v", intro)).toBe("none");
      expect(songOf("v")).toBe("song:a");
      expect(lib.trackById("v")?.songLink).toEqual({ kind: "likely", why: "metadata", at: 1000 });
      expect(s.isApart("youtube:v", "youtube:a")).toBe(false);
    });
  });

  it("sound links across a version word or to an official video become suggestions once, logged", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "Song (TV Size)", songId: "song:a", songLink: { kind: "sound", why: "fingerprint", at: 1 }, addedAt: 2 }),
                                     t("c", { title: "Song (Official Video)", songId: "song:a", songLink: { kind: "sound", why: "fingerprint", at: 1 }, addedAt: 3 })],
                          playlists: [] });
    const s = store();
    const row = (id: string, title: string, kind = "sound"): StoredCopy => ({ songId: "song:a", source: "soundcloud", id, state: "merged",
      link: { kind: kind as "sound", why: "fingerprint", at: 1 }, data: { title, artists: ["A"], duration: 200 }, used: 1 });
    s.putCopy(row("sc:1", "Song (Instrumental)"));
    s.putCopy(row("sc:2", "Song"));
    s.putCopy(row("sc:3", "Song (Official Music Video)"));
    const id = identity();
    expect(id.rejudgeSoundLinks().moved).toBe(4);
    expect(rows("song:a")).toEqual([["soundcloud:sc:1", "offered", "likely"], ["soundcloud:sc:2", "merged", "sound"], ["soundcloud:sc:3", "offered", "likely"]]);
    expect(songOf("b")).not.toBe("song:a");
    expect(songOf("c")).not.toBe("song:a");
    expect(s.suggestionsOf("song:a").map((x) => x.track)).toEqual(["b"]);
    expect(logs.filter((l) => l.includes("no longer joins"))).toHaveLength(4);
    expect(id.rejudgeSoundLinks()).toEqual({ moved: 0, songs: [] });
  });

  it("separate never leaves a song playing from a copy it lost", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b")], playlists: [] });
    const s = store(), id = identity();
    s.putCopy({ songId: "song:b", source: "soundcloud", id: "sc:1", state: "merged",
                link: { kind: "likely", why: "metadata", at: 1 }, data: { title: "Song", artists: ["A"] }, used: 1 });
    s.setSongData("song:b", { playFrom: "soundcloud:sc:1" });
    expect(id.consider("song:a", found("youtube", "b")).result).toBe("merged");
    id.separate("song:a", "soundcloud:sc:1");
    clock = 2000;
    expect(id.separate("song:a", "youtube:b")).toEqual({ songId: "song:b" });
    expect(s.songData("song:b").playFrom).toBeUndefined();
  });

  it("loose candidates find the same title and artist across sources", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud", title: "SONG", duration: 320 }),
                                     t("b", { title: "Other Song" }), t("c", { artists: ["B"] })], playlists: [] });
    const id = identity();
    expect(id.looseCandidates("song:a")).toEqual(["song:sc:1"]);
    expect(id.looseCandidates("song:sc:1")).toEqual(["song:a"]);
    expect(id.looseCandidates("song:b")).toEqual([]);
    expect(id.consider("song:a", found("soundcloud", "sc:1", { title: "SONG", duration: 320 }, true)).result).toBe("merged");
    expect(id.looseCandidates("song:a")).toEqual([]);

    lib.trackById("b")!.metadata = { cleanTitle: "Song", artist: "A" };
    expect(id.looseCandidates("song:a")).toEqual(["song:b"]);
  });

  it("a song's recording gives its artists their other names: a copy credited by one of them is its", () => {
    const M = "37fb25ca-ecf5-4b08-940a-f629eb2b4f05";
    lib.setLibraryForTest({ tracks: [t("a", { title: "memeしい", channel: "青栗鼠", artists: ["青栗鼠"], duration: 160 })], playlists: [] });
    const id = identity(), copy = found("nullbeat", "nb:1", { title: "memeしい", artists: ["Aoris"], duration: 159 });
    expect(id.consider("song:a", copy).result).toBe("none");
    id.learnedRecording(M, { title: "memeしい", artists: ["青栗鼠", "重音テト"], duration: 158.1, aliases: [], credits: [],
                             artistAliases: [["Aoris"], ["Kasane Teto"]], keys: [] });
    store().addKey("song:a", { kind: "mbid", value: M, how: "sound", copy: "youtube:a" });
    expect(id.sideOf("song:a").artistAka).toEqual([["Aoris"]]);
    expect(id.consider("song:a", copy).result).toBe("merged");
  });

  it("a song's readings are its own words by its uploader, then each of its other readings; a row no song holds is read by its own", () => {
    const M = "37fb25ca-ecf5-4b08-940a-f629eb2b4f05";
    lib.setLibraryForTest({ tracks: [t("q_mvEsO_yiM", { title: "memeしい/重音テト", channel: "Aoris", artists: undefined, duration: 160 })], playlists: [] });
    const id = identity();
    id.learnedRecording(M, { title: "memeしい", artists: ["青栗鼠", "重音テト"], duration: 158.1, aliases: [{ name: "memeism", primary: false, ended: false }], credits: [],
                             artistAliases: [["Aoris"], ["Kasane Teto"]], keys: [] });
    store().addKey("song:q_mvEsO_yiM", { kind: "mbid", value: M, how: "sound", copy: "youtube:q_mvEsO_yiM" });
    const readings = [
      { title: "memeしい/重音テト", artists: ["Aoris"] },
      { title: "memeしい", artists: ["Aoris", "重音テト"] },
      { title: "memeism", artists: ["Aoris", "重音テト"] },
      { title: "重音テト", artists: ["Aoris"] },
    ];
    expect(id.searchReadingsOf("song:q_mvEsO_yiM")).toEqual(readings);
    expect(id.searchReadingsOf(lib.trackById("q_mvEsO_yiM")!)).toEqual(readings);
    lib.setLibraryForTest({ tracks: [t("a", { channel: "A - Topic", artists: ["A", "B"], metadata: { cleanTitle: "Song", artist: "A", source: "heuristic", confidence: 1 } })], playlists: [] });
    expect(identity().searchReadingsOf("song:a")).toEqual([{ title: "Song", artists: ["A"] }]);
    const row = { id: "IJN0piNZhBE", title: "inabakumori - Hadal Abyss Zone (超深淵帯)", channel: "inabakumori", artists: [], duration: 213 };
    expect(identity().searchReadingsOf(row)).toEqual([
      { title: "inabakumori - Hadal Abyss Zone (超深淵帯)", artists: ["inabakumori"] },
      { title: "Hadal Abyss Zone", artists: ["inabakumori"] },
      { title: "超深淵帯", artists: ["inabakumori"] },
      { title: "Hadal Abyss Zone (超深淵帯)", artists: ["inabakumori"] },
    ]);
    const upload = { id: "x8VYWazR5mE", title: "YOASOBI「夜に駆ける」 Official Music Video", channel: "Ayase / YOASOBI", artists: [], duration: 275 };
    expect(identity().searchReadingsOf(upload)).toEqual([
      { title: "YOASOBI「夜に駆ける」 Official Music Video", artists: ["Ayase / YOASOBI"] },
      { title: "夜に駆ける", artists: ["YOASOBI"] },
      { title: "Official Music Video", artists: ["Ayase / YOASOBI"] },
    ]);
    lib.setLibraryForTest({ tracks: [t("a", { artists: ["A"] })], playlists: [] });
    store().putCopy({ songId: "song:sc:9", source: "soundcloud", id: "sc:9", state: "merged", used: 1, link: { kind: "key", why: "played", at: 1 },
                      data: { title: "Other Song", artists: ["B"], duration: 100 } });
    expect(identity().searchReadingsOf({ id: "sc:9", source: "soundcloud", title: "Whatever Qt shows" })).toEqual([{ title: "Other Song", artists: ["B"] }]);
  });

  it("a library track with another track's declared ISRC joins its song under Exact only", () => {
    settings = { ...settings, merge: "exact" };
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { duration: 204 }), t("c", { title: "Song (Live)" })], playlists: [] });
    expect(identity().added("a", [isrc(X, "youtube:a")])).toBe("song:a");
    expect(identity().added("b", [isrc(X, "youtube:b")])).toBe("song:a");
    expect(songOf("b")).toBe("song:a");
    expect(lib.trackById("b")!.songLink).toMatchObject({ kind: "key", why: "isrc" });
    expect(identity().added("c", [isrc(X, "youtube:c")])).toBe("song:c");
    expect(songOf("c")).toBe("song:c");
    expect(store().songOfKey({ kind: "isrc", value: X })).toBe("song:a");
  });

  it("a separated pair with one declared ISRC stays apart when its keys come again", () => {
    for (const merge of ["exact", "likely"] as const) {
      settings = { ...settings, merge };
      lib.setLibraryForTest({ tracks: [t("a", { addedAt: 1 }), t("b", { addedAt: 2, duration: 202 })], playlists: [] });
      expect(identity().added("a", [isrc(X, "youtube:a")])).toBe("song:a");
      expect(identity().added("b", [isrc(X, "youtube:b")])).toBe("song:a");
      identity().separate("song:a", "youtube:b");
      expect(songOf("b")).not.toBe("song:a");
      identity().added("b", [isrc(X, "youtube:b")]);
      identity().added("a", [isrc(X, "youtube:a")]);
      expect(songOf("b")).not.toBe(songOf("a"));
    }
  });

  it("a track added later joins the song its keys and matches point to", () => {
    onDisk();
    add("a");
    const id = identity(), s = store();
    s.addKey("song:a", isrc(X, "youtube:a"));
    expect(id.consider("song:a", found("soundcloud", "sc:9")).result).toBe("merged");
    expect(rows("song:a")).toEqual([["soundcloud:sc:9", "merged", "likely"]]);
    lib.removeTrack("a", false);
    expect(rows("song:a")).toEqual([["soundcloud:sc:9", "merged", "likely"]]);
    expect(s.keysOfSong("song:a")).toHaveLength(1);

    add("sc:2", { source: "soundcloud" });
    expect(id.added("sc:2", [isrc(X, "soundcloud:sc:2")])).toBe("song:a");
    expect(songOf("sc:2")).toBe("song:a");
    expect(rows("song:a")).toEqual([["soundcloud:sc:9", "merged", "likely"]]);

    add("sc:3", { source: "soundcloud" });
    expect(id.added("sc:3", [isrc(X, "soundcloud:sc:3")])).toBe("song:a");
    expect(lib.trackById("sc:3")?.songLink).toMatchObject({ kind: "key" });
    add("sc:4", { source: "soundcloud", title: "Song (Live)" });
    expect(id.added("sc:4", [isrc(X, "soundcloud:sc:4")])).toBe("song:sc:4");
    expect(s.keysOfSong("song:sc:4")).toEqual([isrc(X, "soundcloud:sc:4")]);
    expect(s.suggestionsOf("song:a")).toEqual([]);

    add("sc:9", { source: "soundcloud" });
    expect(id.added("sc:9")).toBe("song:a");
    expect(lib.trackById("sc:9")?.songLink).toMatchObject({ kind: "likely" });
    expect(rows("song:a")).toEqual([]);
    expect(id.songOf("soundcloud", "sc:9")).toBe("song:a");
    expect(id.songOf("youtube", "new")).toBe("song:new");
  });

  it("an added track adopts a removed song with copies only when it is that recording", () => {
    onDisk();
    const id = identity(), s = store();
    s.putCopy({ songId: "song:old", source: "soundcloud", id: "sc9", state: "merged", link: { kind: "key", why: "played", at: 1 },
                data: { title: "Song", artists: ["A"], duration: 200 }, used: 1 });
    s.addKey("song:old", isrc(X, "soundcloud:sc9"));
    add("live", { title: "Song (Live at Wembley)", channel: "A", artists: ["A"], duration: 330 });
    expect(id.added("live", [isrc(X, "youtube:live")])).toBe("song:live");
    add("re", { title: "Song", channel: "A", artists: ["A"], duration: 200 });
    expect(id.added("re", [isrc(X, "youtube:re")])).toBe("song:old");
  });

  it("tracks saved with a playlist are added as the library adds one", () => {
    onDisk();
    add("a");
    const id = identity(), seen: string[] = [];
    lib.onTracksAdded((ids) => { for (const x of ids) { seen.push(x); id.added(x); } });
    try {
      expect(id.consider("song:a", found("soundcloud", "sc:9")).result).toBe("merged");
      const row = (x: string, extra = {}) => ({ id: x, title: "Song", channel: "A", duration: 200, thumbnail: "", ...extra });
      lib.addPlaylist("local-1", "P", "", [row("a"), row("sc:9", { source: "soundcloud" })]);
      expect(seen).toEqual(["sc:9"]);
      expect(songOf("sc:9")).toBe("song:a");
      expect(rows("song:a")).toEqual([]);
      lib.addTrackToPlaylist("local-1", row("b"));
      lib.addTrackToPlaylist("local-1", row("b"));
      lib.copyPlaylist("Q", "", [row("a"), row("c")]);
      expect(seen).toEqual(["sc:9", "b", "c"]);
    } finally { lib.onTracksAdded(null); }
  });

  it("a played copy founds its song under its own link, never an exact one", () => {
    onDisk();
    const id = identity();
    const song = id.played(found("youtube", "v", { duration: 200 }));
    expect(store().storedCopy("youtube", "v")?.link).toMatchObject({ kind: "own", why: "played" });
    expect(id.confirmed(song, "youtube:v")).toBe(true);
  });

  it("an added track adopts no song through a guessed key or across a separation", () => {
    onDisk();
    const id = identity(), s = store();
    const song = id.played(found("youtube", "v", { duration: 200 }));
    s.addKey(song, { kind: "isrc", value: X, how: "inferred", copy: "youtube:v" });
    s.setApart("soundcloud:sc:1", "youtube:v", 1);
    add("sc:1", { source: "soundcloud", title: "Song (Live at Wembley)", channel: "B", artists: ["B"], duration: 300 });
    expect(id.added("sc:1", [isrc(X, "soundcloud:sc:1")])).toBe("song:sc:1");
    add("sc:2", { source: "soundcloud" });
    expect(id.added("sc:2", [isrc(X, "soundcloud:sc:2")])).toBe("song:sc:2");
    const other = id.played(found("youtube", "w", { title: "Other", duration: 180 }));
    s.addKey(other, isrc("GBAYE0601498", "youtube:w"));
    add("sc:3", { source: "soundcloud", title: "Other", duration: 180 });
    expect(id.added("sc:3", [isrc("GBAYE0601498", "soundcloud:sc:3")])).toBe(other);
    s.setApart("soundcloud:sc:4", "youtube:w", 1);
    add("sc:4", { source: "soundcloud", title: "Other", duration: 180 });
    expect(id.added("sc:4", [isrc("GBAYE0601498", "soundcloud:sc:4")])).toBe("song:sc:4");
  });

  it("a row played outside the library founds its song, and keeps its matches once added", () => {
    onDisk();
    const id = identity(), row = found("youtube", "v1", { channel: "A - Topic", artists: [] });
    expect(id.played(row)).toBe("song:v1");
    expect(rows("song:v1")).toEqual([["youtube:v1", "merged", "own"]]);
    expect(store().storedCopy("youtube", "v1")?.data).toEqual({ title: "Song", artists: [], channel: "A - Topic", duration: 201 });
    expect(id.matchTarget("song:v1")).toMatchObject({ copy: "youtube:v1", held: new Set(["youtube"]), side: { channel: "A - Topic" } });
    expect(id.consider("song:v1", found("soundcloud", "sc:1")).result).toBe("merged");
    expect(id.played(row)).toBe("song:v1");
    expect(rows("song:v1")).toEqual([["youtube:v1", "merged", "own"], ["soundcloud:sc:1", "merged", "likely"]]);
    add("v1");
    expect(id.added("v1")).toBe("song:v1");
    expect(rows("song:v1")).toEqual([["soundcloud:sc:1", "merged", "likely"]]);
    settings = { ...settings, merge: "off" };
    expect(id.played(found("youtube", "v2"))).toBe("song:v2");
    expect(rows("song:v2")).toEqual([]);
  });

  it("a song's copies by key, by id and its YouTube video", () => {
    onDisk();
    const id = identity();
    add("sc:1", { source: "soundcloud", pageUrl: "https://soundcloud.com/a/one" });
    expect(id.added("sc:1")).toBe("song:sc:1");
    expect(id.consider("song:sc:1", found("youtube", "v1")).result).toBe("merged");
    store().addKey("song:sc:1", isrc(X, "soundcloud:sc:1"));
    expect(id.copyOfKeys([{ kind: "isrc", value: X }])).toEqual({
      copy: { source: "soundcloud", id: "sc:1", pageUrl: "https://soundcloud.com/a/one", media: "sound" }, key: isrc(X, "soundcloud:sc:1") });
    expect(id.copyOfKeys([{ kind: "isrc", value: X }], (s) => s === "youtube")?.copy).toEqual({ source: "youtube", id: "v1", media: "both" });
    expect(id.copyIds("youtube", "v1").sort()).toEqual(["sc:1", "v1"]);
    expect(id.copyIds("youtube", "v2")).toEqual(["v2"]);
    expect(id.videoOf("soundcloud", "sc:1")).toBe("v1");
    expect(id.videoOf("youtube", "v1")).toBeUndefined();
    settings = { ...settings, merge: "off" };
    expect(id.copyOfKeys([{ kind: "isrc", value: X }])).toBeUndefined();
    expect(id.copyIds("youtube", "v1")).toEqual(["v1"]);
    expect(id.videoOf("soundcloud", "sc:1")).toBeUndefined();
  });

  it("a row separated from its song stays apart once added to the Library", () => {
    onDisk();
    const id = identity();
    expect(id.played(found("youtube", "abc", { channel: "A - Topic", artists: [] }))).toBe("song:abc");
    expect(id.consider("song:abc", found("soundcloud", "sc:9")).result).toBe("merged");
    clock = 2000;
    const r = id.separate("song:abc", "youtube:abc");
    expect(r.songId).toBe("song:abc@2000");
    add("abc");
    expect(id.added("abc")).toBe("song:abc@2000");
    expect(songOf("abc")).toBe("song:abc@2000");
    expect(store().storedCopy("youtube", "abc")).toBeUndefined();
    expect(store().copiesOfSong("song:abc@2000")).toEqual([]);
    expect(rows("song:abc")).toEqual([["soundcloud:sc:9", "merged", "likely"]]);
    expect(store().isApart("youtube:abc", "soundcloud:sc:9")).toBe(true);
  });

  it("a played song's copies stay; the prune takes copies unused 90 days with no library track, with their keys", () => {
    onDisk();
    const DAY = 86_400_000, id = identity();
    clock = DAY;
    id.played(found("youtube", "v1"));
    expect(id.consider("song:v1", found("soundcloud", "sc:1", { keys: [isrc(X, "soundcloud:sc:1")] })).result).toBe("merged");
    id.played(found("youtube", "v2", { title: "Other" }));
    store().addKey("song:v2", isrc("GBAYE0601498", "youtube:v2"));
    add("a2");
    store().addKey("song:a2", isrc("USUM71703861", "youtube:a2"));
    clock = 91 * DAY;
    id.played(found("youtube", "v1"));
    clock = 92 * DAY;
    lib.removeTrack("a2", false);
    expect(lib.pruneCopies(clock)).toBe(1);
    expect(rows("song:v1")).toEqual([["youtube:v1", "merged", "own"], ["soundcloud:sc:1", "merged", "likely"]]);
    expect(store().keysOfSong("song:v1").map((k) => k.value)).toEqual([X]);
    expect(rows("song:v2")).toEqual([]);
    expect(store().keysOfSong("song:v2")).toEqual([]);
    expect(store().keysOfSong("song:a2").map((k) => k.value)).toEqual(["USUM71703861"]);
  });

  it("a library song's matches are kept 90 days from the removal of its last track", () => {
    onDisk();
    const DAY = 86_400_000, id = identity();
    add("a1");
    add("a2");
    store().setSongOf(["a2"], "song:a1", { kind: "key", why: "isrc", at: 1 });
    expect(id.consider("song:a1", found("soundcloud", "sc:1", { keys: [isrc(X, "soundcloud:sc:1")] })).result).toBe("merged");
    store().touchCopy("soundcloud", "sc:1", DAY);
    vi.useFakeTimers({ now: 300 * DAY, toFake: ["Date"] });
    try {
      lib.removeTrack("a2", false);
      expect(store().storedCopy("soundcloud", "sc:1")?.used).toBe(DAY);
      vi.setSystemTime(400 * DAY);
      lib.removeTrack("a1", false);
    } finally { vi.useRealTimers(); }
    expect(lib.pruneCopies(401 * DAY)).toBe(0);
    expect(rows("song:a1")).toEqual([["soundcloud:sc:1", "merged", "likely"]]);
    expect(store().keysOfSong("song:a1").map((k) => k.value)).toEqual([X]);
    expect(lib.pruneCopies(491 * DAY)).toBe(1);
    expect(store().keysOfSong("song:a1")).toEqual([]);
  });
});
