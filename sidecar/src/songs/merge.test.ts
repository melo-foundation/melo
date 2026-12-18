import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync, writeFileSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { setEnv } from "../env";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import type { StoredCopy } from "../library-db";
import type { LinkData, Segment, SongLink, StoredKey, StoredLink } from "./model";
import { mergeSongs, separateCopy } from "./merge";
import type { StoredName } from "../names/model";
import { tempDir } from "../test-temp";

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const isrc = (value: string, copy: string): StoredKey => ({ kind: "isrc", value, how: "declared", copy });
const stored = (songId: string, source: string, id: string): StoredCopy =>
  ({ songId, source, id, state: "merged", link: { kind: "likely", why: "title", at: 1 }, data: { title: id, artists: ["A"] }, used: 1 });
const title = (value: string, copy: string): StoredName =>
  ({ field: "title", value, lang: "und-Latn", origin: "source", role: "", copy, at: 1 });
const keyLink: SongLink = { kind: "key", why: "isrc USRC17607839", at: 1000 };
const X = "USRC17607839", Y = "GBAYE0601498", Z = "USUM70905526";

let clock = 1000;
const store = () => ({ ...lib.songStore(), now: () => clock });
const playlist = () => lib.getLibrary().playlists[0].trackIds;
const songOf = (id: string) => lib.trackById(id)?.songId;

describe("merge and separate", () => {
  let dir = "";
  beforeEach(() => {
    clock = 1000;
    lib.setLibraryForTest({
      tracks: [t("a"), t("sc:1", { source: "soundcloud" })],
      playlists: [{ playlistId: "local-1", title: "P", thumbnail: "", trackIds: ["a", "sc:1"], addedAt: 1 }],
    });
  });
  afterEach(async () => {
    lib.onLibraryDelta(() => {});
    await lib.videoProbesSettled();
    lib.closeLibrary();
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = ""; }
  });

  const onDisk = () => {
    dir = tempDir("melo-merge-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    lib.closeLibrary(); lib.initLibrary(join(dir, "dl"));
    lib.addTrack({ id: "a", title: "a", channel: "C", duration: 60, thumbnail: "" });
    lib.addTrack({ id: "sc:1", title: "sc:1", channel: "C", duration: 60, thumbnail: "", source: "soundcloud" });
    lib.flushDelta();
  };
  const fileLinks = () => {
    lib.closeLibrary();
    const raw = new DatabaseSync(join(dir, "library.db"));
    try { return raw.prepare("SELECT song_id, copy_id FROM video_links WHERE source = 'file' ORDER BY song_id").all(); }
    finally { raw.close(); }
  };

  it("merging moves tracks, copies and keys", () => {
    dir = tempDir("melo-merge-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };
    open();
    lib.addTrack({ id: "a", title: "a", channel: "C", duration: 60, thumbnail: "" });
    lib.addTrack({ id: "sc:1", title: "sc:1", channel: "C", duration: 60, thumbnail: "", source: "soundcloud" });
    const s = store();
    s.addKey("song:a", isrc(X, "youtube:a"));
    s.addKey("song:sc:1", isrc(Y, "soundcloud:sc:1"));
    s.putCopy(stored("song:sc:1", "youtube", "v"));
    s.setSongData("song:sc:1", { playFrom: "soundcloud:sc:1" });

    const r = mergeSongs("song:a", "song:sc:1", keyLink, s);

    expect(songOf("sc:1")).toBe("song:a");
    expect(lib.trackById("sc:1")?.songLink).toEqual(keyLink);
    expect(lib.trackById("a")?.songLink).toBeUndefined();
    expect(s.songOfCopy("soundcloud", "sc:1")).toBe("song:a");
    expect(s.songOfCopy("youtube", "v")).toBe("song:a");
    expect(s.keysOfSong("song:a").map((k) => k.value)).toEqual([X, Y]);
    expect(s.keysOfSong("song:sc:1")).toEqual([]);
    expect(r).toMatchObject({ at: 1000, into: "song:a", from: "song:sc:1", tracks: [{ id: "sc:1", link: null }],
                              copies: ["youtube:v"], fromData: { playFrom: "soundcloud:sc:1" } });
    expect(r.keys.map((k) => k.value)).toEqual([Y]);
    expect(s.lastMergeOf("song:a", "soundcloud:sc:1")?.id).toBe(r.id);

    lib.closeLibrary();
    const raw = new DatabaseSync(join(dir, "library.db"));
    try {
      expect(raw.prepare("SELECT id FROM songs ORDER BY id").all()).toEqual([{ id: "song:a" }]);
      expect(raw.prepare("SELECT song_id FROM tracks WHERE id = 'sc:1'").get()).toEqual({ song_id: "song:a" });
    } finally { raw.close(); }
    open();
    expect(lib.trackById("sc:1")).toMatchObject({ songId: "song:a", songLink: keyLink });
  });

  it("a moved track takes its delta along; the song's video file follows a merge and stays with the song on separate", async () => {
    onDisk();
    const video = join(dir, "sc1.mkv");
    writeFileSync(video, "");
    expect(lib.setLocalVideo("sc:1", video).ok).toBe(true);
    const deltas: lib.LibraryDelta[] = [];
    lib.onLibraryDelta((d) => deltas.push(d));
    lib.flushDelta();
    deltas.length = 0;
    const s = store();

    mergeSongs("song:a", "song:sc:1", keyLink, s);
    lib.flushDelta();
    expect(deltas.map((d) => d.tracks.upsert.map((x) => [x.id, x.songId, x.songLink])))
      .toEqual([[["sc:1", "song:a", keyLink], ["a", "song:a", undefined]]]);
    clock = 2000;
    separateCopy("song:a", "soundcloud:sc:1", s);
    lib.flushDelta();
    expect(deltas[1].tracks.upsert.map((x) => [x.id, x.songId, x.songLink]))
      .toEqual([["sc:1", "song:sc:1", undefined], ["a", "song:a", undefined]]);

    mergeSongs("song:a", "song:sc:1", keyLink, s);
    expect(fileLinks()).toEqual([{ song_id: "song:a", copy_id: video }]);
    await lib.videoProbesSettled();
    lib.initLibrary(join(dir, "dl"));
    separateCopy("song:a", "soundcloud:sc:1", s);
    expect(fileLinks()).toEqual([{ song_id: "song:a", copy_id: video }]);
  });

  it("a merge that fails after moving the tracks leaves them and sends nothing", () => {
    onDisk();
    const deltas: lib.LibraryDelta[] = [];
    lib.onLibraryDelta((d) => deltas.push(d));
    const s = store();
    const failing = { ...s, tx: <T>(f: () => T): T => s.tx(() => { f(); throw new Error("commit failed"); }) };
    expect(() => mergeSongs("song:a", "song:sc:1", keyLink, failing)).toThrow("commit failed");
    lib.flushDelta();
    expect(deltas).toEqual([]);
    expect(lib.trackById("sc:1")).toMatchObject({ songId: "song:sc:1" });
    expect(lib.trackById("sc:1")?.songLink).toBeUndefined();
    expect(s.songOfCopy("soundcloud", "sc:1")).toBe("song:sc:1");
  });

  it("merging keeps both sides' names", () => {
    const s = store();
    s.putNames("song:a", [title("A one", "youtube:a"), title("Shared", "youtube:a")]);
    s.putNames("song:sc:1", [title("Sc one", "soundcloud:sc:1"), title("Shared", "soundcloud:sc:1")]);
    mergeSongs("song:a", "song:sc:1", keyLink, s);
    expect(s.namesOf("song:a").map((n) => n.value).sort()).toEqual(["A one", "Sc one", "Shared"]);
    expect(s.namesOf("song:sc:1")).toEqual([]);
  });

  it("separating takes the copy's names with it", () => {
    const s = store();
    s.putNames("song:a", [title("A one", "youtube:a"), title("Song's", "")]);
    s.putNames("song:sc:1", [title("Sc one", "soundcloud:sc:1"), title("Sc file", "downloaded:sc:1")]);
    mergeSongs("song:a", "song:sc:1", keyLink, s);
    clock = 2000;
    expect(separateCopy("song:a", "soundcloud:sc:1", s)).toEqual({ songId: "song:sc:1" });
    expect(s.namesOf("song:sc:1").map((n) => n.value).sort()).toEqual(["Sc file", "Sc one"]);
    expect(s.namesOf("song:a").map((n) => n.value).sort()).toEqual(["A one", "Song's"]);
  });

  it("separate goes back to the merge that took the track alone", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud" }), t("c")], playlists: [] });
    const s = store();
    s.putCopy(stored("song:a", "youtube", "w"));
    s.addKey("song:a", isrc(X, "youtube:w"));
    s.putCopy(stored("song:sc:1", "youtube", "v"));
    lib.setKeptCopy("a", "youtube:w");
    mergeSongs("song:a", "song:sc:1", keyLink, s);
    clock = 2000;
    mergeSongs("song:c", "song:a", keyLink, s);
    clock = 3000;

    expect(separateCopy("song:c", "soundcloud:sc:1", s)).toEqual({ songId: "song:sc:1" });

    expect(songOf("a")).toBe("song:c");
    expect(s.songOfCopy("youtube", "v")).toBe("song:sc:1");
    expect(s.songOfCopy("youtube", "w")).toBe("song:c");
    expect(s.keysOfSong("song:c").map((k) => k.value)).toEqual([X]);
    expect(s.keysOfSong("song:sc:1")).toEqual([]);
    expect(lib.keptCopy("a")).toBe("youtube:w");
    expect(lib.keptCopy("sc:1")).toBeUndefined();
    expect(s.isApart("youtube:w", "youtube:a")).toBe(false);
    expect(s.isApart("soundcloud:sc:1", "youtube:w")).toBe(true);
    expect(s.isApart("youtube:v", "youtube:a")).toBe(true);
  });

  it("a track merged together with others leaves alone, to a fresh song", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud" }), t("sc:2", { source: "soundcloud" })], playlists: [] });
    const s = store();
    mergeSongs("song:sc:1", "song:sc:2", keyLink, s);
    s.putCopy(stored("song:sc:1", "youtube", "q"));
    clock = 2000;
    mergeSongs("song:a", "song:sc:1", keyLink, s);
    clock = 3000;

    expect(separateCopy("song:a", "soundcloud:sc:1", s)).toEqual({ songId: "song:sc:1@3000" });

    expect(songOf("sc:2")).toBe("song:a");
    expect(s.songOfCopy("youtube", "q")).toBe("song:a");
    expect(s.isApart("youtube:q", "soundcloud:sc:2")).toBe(false);
    expect(s.isApart("soundcloud:sc:1", "youtube:q")).toBe(true);
    expect(s.isApart("soundcloud:sc:1", "soundcloud:sc:2")).toBe(true);
    clock = 4000;
    expect(separateCopy("song:a", "soundcloud:sc:2", s)).toEqual({ songId: "song:sc:2" });
  });

  it("separate gives back the link the track had before the merge", () => {
    const s = store();
    const userLink: SongLink = { kind: "user", why: "", at: 500 };
    s.putCopy(stored("song:x", "youtube", "x"));
    mergeSongs("song:x", "song:sc:1", userLink, s);
    mergeSongs("song:a", "song:x", keyLink, s);
    expect(lib.trackById("sc:1")?.songLink).toEqual(keyLink);

    expect(separateCopy("song:a", "soundcloud:sc:1", s)).toEqual({ songId: "song:x" });
    expect(lib.trackById("sc:1")?.songLink).toEqual(userLink);
    expect(s.songOfCopy("youtube", "x")).toBe("song:x");
  });

  it("merge then separate gives everything back", () => {
    const s = store();
    s.addKey("song:a", isrc(X, "youtube:a"));
    s.addKey("song:sc:1", isrc(Y, "soundcloud:sc:1"));
    s.addKey("song:sc:1", isrc(Z, "youtube:v"));
    s.putCopy(stored("song:sc:1", "youtube", "v"));
    s.putCopy(stored("song:a", "youtube", "w"));
    expect(lib.setKeptCopy("sc:1", "soundcloud:sc:1")).toBe(true);
    expect(playlist()).toEqual(["a", "sc:1"]);

    mergeSongs("song:a", "song:sc:1", keyLink, s);
    expect(playlist()).toEqual(["a", "sc:1"]);
    expect(lib.keptCopy("a")).toBe("soundcloud:sc:1");
    expect(s.songOfCopy("youtube", "v")).toBe("song:a");

    clock = 2000;
    expect(separateCopy("song:a", "soundcloud:sc:1", s)).toEqual({ songId: "song:sc:1" });
    expect(playlist()).toEqual(["a", "sc:1"]);
    expect(songOf("sc:1")).toBe("song:sc:1");
    expect(songOf("a")).toBe("song:a");
    expect(lib.trackById("sc:1")?.songLink).toBeUndefined();
    expect(s.songOfCopy("soundcloud", "sc:1")).toBe("song:sc:1");
    expect(lib.keptCopy("sc:1")).toBe("soundcloud:sc:1");
    expect(lib.keptCopy("a")).toBeUndefined();
    expect(s.keysOfSong("song:sc:1").map((k) => k.value)).toEqual([Y, Z]);
    expect(s.keysOfSong("song:a").map((k) => k.value)).toEqual([X]);
    expect(s.songOfCopy("youtube", "v")).toBe("song:sc:1");
    expect(s.songOfCopy("youtube", "w")).toBe("song:a");
    expect(s.isApart("soundcloud:sc:1", "youtube:a")).toBe(true);
    expect(s.isApart("soundcloud:sc:1", "youtube:w")).toBe(true);
    expect(s.isApart("youtube:v", "youtube:a")).toBe(true);
    expect(s.isApart("youtube:v", "youtube:w")).toBe(true);
    expect(s.isApart("soundcloud:sc:1", "youtube:v")).toBe(false);
  });

  it("a separated track whose old song holds something else gets a fresh song", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud" }), t("c")], playlists: [] });
    const s = store();
    mergeSongs("song:a", "song:sc:1", keyLink, s);
    s.setSongOf(["c"], "song:sc:1", null);
    clock = 3000;
    expect(separateCopy("song:a", "soundcloud:sc:1", s)).toEqual({ songId: "song:sc:1@3000" });
    expect(songOf("sc:1")).toBe("song:sc:1@3000");
    expect(songOf("c")).toBe("song:sc:1");
  });

  it("separating a matched copy drops it and keeps it apart", () => {
    const s = store();
    s.putCopy(stored("song:a", "soundcloud", "sc:9"));
    s.putCopy(stored("song:a", "youtube", "w"));
    s.addKey("song:a", isrc(X, "youtube:a"));
    s.addKey("song:a", isrc(Z, "soundcloud:sc:9"));
    lib.setKeptCopy("a", "soundcloud:sc:9");

    const { songId } = separateCopy("song:a", "soundcloud:sc:9", s);

    expect(s.songOfCopy("soundcloud", "sc:9")).toBeUndefined();
    expect(s.copiesOfSong("song:a").map((c) => `${c.source}:${c.id}`)).toEqual(["youtube:w"]);
    expect(s.isApart("soundcloud:sc:9", "youtube:a")).toBe(true);
    expect(s.isApart("soundcloud:sc:9", "youtube:w")).toBe(true);
    expect(s.isApart("youtube:a", "youtube:w")).toBe(false);
    expect(s.keysOfSong("song:a").map((k) => k.value)).toEqual([X]);
    expect(songId).toBe("song:sc:9@1000");
    expect(s.keysOfSong(songId).map((k) => k.value)).toEqual([Z]);
    expect(lib.keptCopy("a")).toBeUndefined();
    expect(songOf("a")).toBe("song:a");
    expect(playlist()).toEqual(["a", "sc:1"]);
  });

  it("separating the founding copy moves it to a fresh song", () => {
    const s = store();
    s.addKey("song:a", isrc(X, "youtube:a"));
    s.addKey("song:sc:1", isrc(Y, "soundcloud:sc:1"));
    lib.setKeptCopy("a", "youtube:a");
    mergeSongs("song:a", "song:sc:1", keyLink, s);
    clock = 2000;

    const { songId } = separateCopy("song:a", "youtube:a", s);

    expect(songId.startsWith("song:a@")).toBe(true);
    expect(songOf("a")).toBe(songId);
    expect(songOf("sc:1")).toBe("song:a");
    expect(lib.trackById("sc:1")?.songLink).toEqual(keyLink);
    expect(s.keysOfSong(songId).map((k) => k.value)).toEqual([X]);
    expect(s.keysOfSong("song:a").map((k) => k.value)).toEqual([Y]);
    expect(lib.keptCopy("a")).toBe("youtube:a");
    expect(lib.keptCopy("sc:1")).toBeUndefined();
    expect(s.isApart("youtube:a", "soundcloud:sc:1")).toBe(true);
    expect(playlist()).toEqual(["a", "sc:1"]);
  });

  it("separate on a song with one copy changes nothing", () => {
    const s = store();
    expect(separateCopy("song:a", "youtube:a", s)).toEqual({ songId: "song:a" });
    expect(songOf("a")).toBe("song:a");
    expect(s.apartOf("youtube:a")).toEqual([]);
    expect(() => separateCopy("song:a", "youtube:nope", s)).toThrow();
  });

  it("a merge that fails part way moves nothing", () => {
    const s = store();
    s.addKey("song:sc:1", isrc(Y, "soundcloud:sc:1"));
    s.putCopy(stored("song:sc:1", "youtube", "v"));
    lib.setKeptCopy("sc:1", "soundcloud:sc:1");
    const failing = { ...s, logMerge: () => { throw new Error("disk full"); } };
    expect(() => mergeSongs("song:a", "song:sc:1", keyLink, failing)).toThrow("disk full");
    expect(songOf("sc:1")).toBe("song:sc:1");
    expect(s.songOfCopy("youtube", "v")).toBe("song:sc:1");
    expect(s.keysOfSong("song:sc:1").map((k) => k.value)).toEqual([Y]);
    expect(lib.keptCopy("sc:1")).toBe("soundcloud:sc:1");
    expect(lib.keptCopy("a")).toBeUndefined();
  });

  it("the kept copy of the song merged into wins", () => {
    const s = store();
    lib.setKeptCopy("a", "youtube:a");
    lib.setKeptCopy("sc:1", "soundcloud:sc:1");
    const r = mergeSongs("song:a", "song:sc:1", keyLink, s);
    expect(lib.keptCopy("a")).toBe("youtube:a");
    expect(lib.keptCopy("sc:1")).toBe("youtube:a");
    expect(r.fromData).toEqual({ playFrom: "soundcloud:sc:1" });
  });

  const omv = (songId: string, map: Segment[], extra: Partial<LinkData> = {}): StoredLink =>
    ({ songId, source: "youtube", id: "omv", map, data: { how: "likely", state: "linked", at: 5, ...extra } });

  it("a merge moves links and shifts their maps by the from-song's lead", () => {
    const s = store();
    s.setSongData("song:a", { leadRef: "youtube:a" });
    s.setSongData("song:sc:1", { leadRef: "soundcloud:sc:1" });
    s.putLead("song:a", "youtube:a", 0, "print");
    s.putLead("song:a", "soundcloud:sc:1", -1.5, "print");
    s.putLead("song:a", "youtube:x", 3, "window");
    s.putLead("song:sc:1", "soundcloud:sc:1", 0, "print");
    s.putLead("song:sc:1", "youtube:x", 0.25, "window");
    s.putLead("song:sc:1", "youtube:y", 0.25, "window");
    s.putVideoLink(omv("song:sc:1", [{ from: 10, to: 60, videoAt: 20, score: 0.9 }, { from: 80, to: 100, videoAt: 95, user: true }],
                       { unmatchedFrom: 100.5 }));

    mergeSongs("song:a", "song:sc:1", keyLink, s);

    expect(s.videoLinks("song:a")).toEqual([omv("song:a",
      [{ from: 11.5, to: 61.5, videoAt: 20, score: 0.9 }, { from: 81.5, to: 101.5, videoAt: 95, user: true }], { unmatchedFrom: 102 })]);
    expect(s.videoLinks("song:sc:1")).toEqual([]);
    expect([...s.leads("song:a")]).toEqual([["youtube:a", { lead: 0, how: "print" }],
      ["soundcloud:sc:1", { lead: -1.5, how: "print" }], ["youtube:x", { lead: 3, how: "window" }],
      ["youtube:y", { lead: -1.25, how: "window" }]]);
    expect(s.leads("song:sc:1").size).toBe(0);
    expect(s.songData("song:a").leadRef).toBe("youtube:a");
  });

  it("an unknown shift clears automatic maps and keeps the user's segments marked to re-anchor", () => {
    const s = store();
    s.setSongData("song:a", { leadRef: "youtube:a" });
    s.setSongData("song:sc:1", { leadRef: "soundcloud:sc:1" });
    s.putLead("song:a", "youtube:a", 0, "print");
    s.putLead("song:sc:1", "youtube:x", 0.25, "window");
    s.putVideoLink(omv("song:sc:1", [{ from: 10, to: 60, videoAt: 20 }, { from: 80, to: 100, videoAt: 95, user: true }], { unmatchedFrom: 100.5 }));

    mergeSongs("song:a", "song:sc:1", keyLink, s);

    expect(s.videoLinks("song:a")).toEqual([{ ...omv("song:a", [{ from: 80, to: 100, videoAt: 95, user: true }]),
      data: { how: "likely", state: "linked", at: 5, reanchor: "soundcloud:sc:1" } }]);
    expect([...s.leads("song:a").keys()]).toEqual(["youtube:a"]);
  });

  it("Separate drops the separated copies' leads", () => {
    const s = store();
    mergeSongs("song:a", "song:sc:1", keyLink, s);
    s.putLead("song:a", "youtube:a", 0, "print");
    s.putLead("song:a", "soundcloud:sc:1", -1.5, "print");
    s.putLead("song:a", "downloaded:sc:1", -1.5, "print");
    clock = 2000;

    separateCopy("song:a", "soundcloud:sc:1", s);

    expect([...s.leads("song:a").keys()]).toEqual(["youtube:a"]);
  });

  it("a copy both songs measured gives the shift when the from-song's reference was not", () => {
    const s = store();
    s.setSongData("song:a", { leadRef: "youtube:a" });
    s.setSongData("song:sc:1", { leadRef: "soundcloud:sc:1" });
    s.putLead("song:a", "youtube:a", 0, "print");
    s.putLead("song:a", "youtube:x", -0.5, "window");
    s.putLead("song:sc:1", "soundcloud:sc:1", 0, "print");
    s.putLead("song:sc:1", "youtube:x", 0.25, "window");
    s.putVideoLink(omv("song:sc:1", [{ from: 10, to: 60, videoAt: 20 }]));

    mergeSongs("song:a", "song:sc:1", keyLink, s);

    expect(s.videoLinks("song:a")).toEqual([omv("song:a", [{ from: 10.75, to: 60.75, videoAt: 20 }])]);
    expect(s.leads("song:a").get("soundcloud:sc:1")).toEqual({ lead: -0.75, how: "print" });
  });

  it("an into-song that measured nothing takes the from-song's recording time as it is", () => {
    const s = store();
    s.setSongData("song:sc:1", { leadRef: "soundcloud:sc:1" });
    s.putLead("song:sc:1", "soundcloud:sc:1", 0, "print");
    s.putLead("song:sc:1", "youtube:x", 0.25, "window");
    s.putVideoLink(omv("song:sc:1", [{ from: 10, to: 60, videoAt: 20 }]));

    mergeSongs("song:a", "song:sc:1", keyLink, s);

    expect(s.videoLinks("song:a")).toEqual([omv("song:a", [{ from: 10, to: 60, videoAt: 20 }])]);
    expect([...s.leads("song:a")]).toEqual([["soundcloud:sc:1", { lead: 0, how: "print" }],
      ["youtube:x", { lead: 0.25, how: "window" }]]);
    expect(s.songData("song:a").leadRef).toBe("soundcloud:sc:1");
  });

  it("a from-song that measured nothing has no shift into a measured song", () => {
    const s = store();
    s.setSongData("song:a", { leadRef: "youtube:a" });
    s.putLead("song:a", "youtube:a", 0, "print");
    s.putVideoLink(omv("song:sc:1", [{ from: 10, to: 60, videoAt: 20 }, { from: 80, to: 100, videoAt: 95, user: true }]));

    mergeSongs("song:a", "song:sc:1", keyLink, s);

    expect(s.videoLinks("song:a")).toEqual([{ ...omv("song:a", [{ from: 80, to: 100, videoAt: 95, user: true }]),
      data: { how: "likely", state: "linked", at: 5, reanchor: "" } }]);
  });

  it("when both songs link the same video and the dropped map is empty, nothing is logged", () => {
    const logged = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const s = store();
      s.putVideoLink(omv("song:a", []));
      s.putVideoLink(omv("song:sc:1", []));
      mergeSongs("song:a", "song:sc:1", keyLink, s);
      expect(s.videoLinks("song:a").map((l) => l.id)).toEqual(["omv"]);
      expect(logged.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[video]"))).toEqual([]);
    } finally { logged.mockRestore(); }
  });

  it("when both songs link the same video, the map with the user's segments stays and the other is logged", () => {
    const logged = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const s = store();
      s.setSongData("song:a", { leadRef: "youtube:a" });
      s.setSongData("song:sc:1", { leadRef: "soundcloud:sc:1" });
      s.putLead("song:a", "youtube:a", 0, "print");
      s.putLead("song:a", "soundcloud:sc:1", -1.5, "print");
      s.putVideoLink(omv("song:a", [{ from: 0, to: 50, videoAt: 1 }]));
      s.putVideoLink(omv("song:sc:1", [{ from: 80, to: 100, videoAt: 95, user: true }]));
      s.putVideoLink({ ...omv("song:sc:1", [{ from: 5, to: 9, videoAt: 1 }]), id: "omv2" });
      s.putVideoLink({ ...omv("song:a", [{ from: 3, to: 9, videoAt: 2, user: true }]), id: "omv2" });

      mergeSongs("song:a", "song:sc:1", keyLink, s);

      expect(s.videoLinks("song:a").map((l) => [l.id, l.map])).toEqual([
        ["omv", [{ from: 81.5, to: 101.5, videoAt: 95, user: true }]], ["omv2", [{ from: 3, to: 9, videoAt: 2, user: true }]]]);
      const lines = logged.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[video]"));
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("youtube:omv");
    } finally { logged.mockRestore(); }
  });
});
