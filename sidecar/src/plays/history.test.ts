import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmSync } from "fs";
import { join } from "path";
import { setEnv } from "../env";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import type { PlayRow, StoredCopy } from "../library-db";
import type { SongLink } from "../songs/model";
import { mergeSongs, separateCopy } from "../songs/merge";
import { clearHistory, historyEntry, historyPage, historyProfiles, removeFromHistory, songOfPlay, startHistory,
         type HistoryDeps } from "./history";
import { tempDir } from "../test-temp";

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const keyLink: SongLink = { kind: "key", why: "isrc USRC17607839", at: 1000 };
const stored = (songId: string, source: string, id: string): StoredCopy =>
  ({ songId, source, id, state: "merged", link: { kind: "likely", why: "title", at: 1 }, data: { title: id, artists: ["A"] }, used: 1 });

let merge = true;
const deps = (): HistoryDeps => ({
  store: lib.playStore(), songOfCopy: (source, id) => lib.songStore().songOfCopy(source, id),
  apartOf: (key) => lib.songStore().apartOf(key), trackById: lib.trackById, mergeOn: () => merge,
});
const songs = () => ({ ...lib.songStore(), now: () => 1000 });
let at = 0;
const play = (copy: string, songId: string, extra: Partial<Omit<PlayRow, "id" | "ended">> = {}) => {
  at += 1000;
  const id = copy.slice(copy.indexOf(":") + 1);
  return lib.playStore().addPlay({ key: `k${at}`, at, songId, copy, profile: "guest:Default", seconds: 100, duration: 200,
                                   track: { id, title: id, songId }, ...extra }).id;
};
const entries = () => historyPage({}, deps()).rows;
const songsShown = () => Object.fromEntries(entries().map((e) => [e.copy, e.songId]));

describe("the History, read by song", () => {
  let dir = "";
  beforeEach(() => {
    merge = true; at = 0;
    lib.setLibraryForTest({ tracks: [t("a"), t("sc:1", { source: "soundcloud" })], playlists: [] });
  });
  afterEach(() => {
    lib.closeLibrary();
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = ""; }
  });

  it("a merge carries the History with the song", () => {
    play("soundcloud:sc:1", "song:sc:1");
    mergeSongs("song:a", "song:sc:1", keyLink, songs());
    const [e] = entries();
    expect(e).toMatchObject({ songId: "song:a", copy: "soundcloud:sc:1", track: { songId: "song:a" } });
    expect(lib.playStore().playsPage({ limit: 5 })[0]).toMatchObject({ songId: "song:sc:1", track: { songId: "song:sc:1" } });
  });

  it("Separate takes the History back", () => {
    play("soundcloud:sc:1", "song:sc:1");
    mergeSongs("song:a", "song:sc:1", keyLink, songs());
    expect(entries()[0].songId).toBe("song:a");
    separateCopy("song:a", "soundcloud:sc:1", songs());
    expect(entries()[0]).toMatchObject({ songId: "song:sc:1", track: { songId: "song:sc:1" } });
  });

  it("a download's play follows its track's song", () => {
    play("downloaded:a", "song:a");
    mergeSongs("song:sc:1", "song:a", keyLink, songs());
    expect(entries()[0]).toMatchObject({ songId: "song:sc:1", copy: "downloaded:a", source: "downloaded" });
  });

  it("a play of a removed track keeps the song it was stored with", async () => {
    dir = tempDir("melo-history-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    lib.closeLibrary(); lib.initLibrary(join(dir, "dl"));
    lib.addTrack({ id: "sc:1", title: "sc:1", channel: "C", duration: 60, thumbnail: "", source: "soundcloud" });
    play("soundcloud:sc:1", "song:old");
    play("downloaded:sc:1", "song:old");
    expect(songsShown()).toEqual({ "soundcloud:sc:1": "song:sc:1", "downloaded:sc:1": "song:sc:1" });
    await lib.removeTrack("sc:1", false);
    expect(songsShown()).toEqual({ "soundcloud:sc:1": "song:old", "downloaded:sc:1": "song:old" });
  });

  it("Merge Off reads each copy's own song", () => {
    mergeSongs("song:a", "song:sc:1", keyLink, songs());
    songs().putCopy(stored("song:a", "youtube", "v"));
    play("soundcloud:sc:1", "song:a");
    play("downloaded:a", "song:a");
    play("youtube:v", "song:a");
    play("youtube:w", "song:w");
    expect(songsShown()).toEqual({ "soundcloud:sc:1": "song:a", "downloaded:a": "song:a", "youtube:v": "song:a",
                                   "youtube:w": "song:w" });
    merge = false;
    expect(songsShown()).toEqual({ "soundcloud:sc:1": "song:sc:1", "downloaded:a": "song:a", "youtube:v": "song:a",
                                   "youtube:w": "song:w" });
    expect(songOfPlay("soundcloud:sc:1", "song:a", deps())).toBe("song:sc:1");
  });

  it("a page reads the merge setting once", () => {
    mergeSongs("song:a", "song:sc:1", keyLink, songs());
    for (let i = 0; i < 4; i++) play("soundcloud:sc:1", "song:a");
    let calls = 0;
    const flipping: HistoryDeps = { ...deps(), mergeOn: () => calls++ % 2 === 0 };
    expect(new Set(historyPage({}, flipping).rows.map((e) => e.songId))).toEqual(new Set(["song:a"]));
    expect(calls).toBe(1);
  });

  it("Separate of a stored copy takes its plays out of the merged song", () => {
    songs().putCopy(stored("song:a", "youtube", "v"));
    play("youtube:v", "song:a");
    expect(entries()[0].songId).toBe("song:a");
    separateCopy("song:a", "youtube:v", songs());
    expect(entries()[0]).toMatchObject({ songId: "song:v", track: { songId: "song:v" } });
  });

  it("the entry names the source it played from", () => {
    play("downloaded:a", "song:a");
    play("youtube:a", "song:a");
    play("soundcloud:sc:1", "song:sc:1");
    expect(entries().map((e) => e.source)).toEqual(["soundcloud", "youtube", "downloaded"]);
    const row = lib.playStore().playsPage({ limit: 1 })[0];
    expect(historyEntry(row, deps())).toEqual({ id: row.id, at: row.at, songId: "song:sc:1", copy: "soundcloud:sc:1",
      source: "soundcloud", profile: "guest:Default", seconds: 100, track: { id: "sc:1", title: "sc:1", songId: "song:sc:1" } });
  });

  it("a library that is not open reads each play as it was stored", () => {
    const d: HistoryDeps = { ...deps(), songOfCopy: () => { throw new Error("the library is not open"); } };
    expect(songOfPlay("soundcloud:sc:1", "song:old", d)).toBe("song:old");
    expect(songOfPlay("downloaded:gone", "song:old", d)).toBe("song:old");
  });

  it("pages newest first, by profile, and says whether more follow", () => {
    for (let i = 0; i < 5; i++) play("youtube:a", "song:a", { profile: i % 2 ? "guest:Work" : "guest:Default" });
    const first = historyPage({ limit: 2 }, deps());
    expect(first.rows.map((r) => r.at)).toEqual([5000, 4000]);
    expect(first.more).toBe(true);
    const last = first.rows[1];
    const next = historyPage({ before: { at: last.at, id: last.id }, limit: 3 }, deps());
    expect(next).toMatchObject({ rows: [{ at: 3000 }, { at: 2000 }, { at: 1000 }], more: false });
    expect(historyPage({ profile: "guest:Work" }, deps()).rows.map((r) => r.at)).toEqual([4000, 2000]);
    expect(historyPage({ profile: "" }, deps()).rows).toHaveLength(5);
    expect(historyProfiles(deps())).toEqual(["guest:Default", "guest:Work"]);
  });

  it("a page is 200 rows unless asked for 1 to 500", () => {
    for (let i = 0; i < 520; i++) play("youtube:a", "song:a");
    expect(historyPage({}, deps()).rows).toHaveLength(200);
    expect(historyPage({ limit: 0 }, deps()).rows).toHaveLength(1);
    expect(historyPage({ limit: 9999 }, deps())).toMatchObject({ more: true, rows: { length: 500 } });
    expect(historyPage({ limit: Number.NaN }, deps()).rows).toHaveLength(200);
    expect(historyPage({ limit: "7" as unknown as number }, deps()).rows).toHaveLength(200);
    expect(historyPage({ before: { at: "x" } as unknown as { at: number; id: number } }, deps()).rows[0].at).toBe(520_000);
  });

  it("clearing removes every play and keeps the queue", () => {
    const one = play("youtube:a", "song:a");
    play("soundcloud:sc:1", "song:sc:1", { profile: "guest:Work" });
    const s = lib.playStore();
    s.enqueueScrobble("listenbrainz", "played", "{}", 10, one);
    s.setLike("youtube:a", "guest:Default", "song:a", "like", 10);
    expect(clearHistory(deps())).toEqual({ removed: 2 });
    expect(historyPage({}, deps())).toEqual({ rows: [], more: false });
    expect(historyProfiles(deps())).toEqual([]);
    expect(s.dueScrobbles("listenbrainz", 100, 10)).toHaveLength(1);
    expect(s.likeOf("youtube:a", "guest:Default")).toMatchObject({ rating: "like" });
  });

  it("Remove from history removes one entry", () => {
    const one = play("youtube:a", "song:a");
    play("soundcloud:sc:1", "song:sc:1");
    expect(removeFromHistory(one, deps())).toEqual({ removed: true });
    expect(removeFromHistory(one, deps())).toEqual({ removed: false });
    expect(entries().map((e) => e.copy)).toEqual(["soundcloud:sc:1"]);
  });

  it("a removal and a clear go through Send past plays", () => {
    const one = play("youtube:a", "song:a");
    const wrapped: string[] = [];
    const d = { ...deps(), removing: <T>(f: () => T): T => { wrapped.push("in"); const r = f(); wrapped.push("out"); return r; } };
    expect(removeFromHistory(one, d)).toEqual({ removed: true });
    expect(clearHistory(d)).toEqual({ removed: 0 });
    expect(wrapped).toEqual(["in", "out", "in", "out"]);
  });

  it("the sidecar answers the History's calls and tells of a clear and a removal", () => {
    const methods = new Map<string, (p: unknown) => unknown>(), told: Array<[string, unknown]> = [];
    startHistory(deps(), { method: (n, f) => methods.set(n, f), notify: (n, p) => told.push([n, p]) });
    const one = play("youtube:a", "song:a");
    const two = play("soundcloud:sc:1", "song:sc:1", { profile: "guest:Work" });
    const call = (n: string, p?: unknown) => methods.get(n)!(p);
    expect(call("history/page", { profile: "guest:Work" })).toMatchObject({ rows: [{ copy: "soundcloud:sc:1" }], more: false });
    expect(call("history/page", undefined)).toMatchObject({ rows: { length: 2 } });
    expect(call("history/page", { before: { at: 2000, id: two }, limit: 1 })).toMatchObject({ rows: [{ id: one }], more: false });
    expect(call("history/profiles", {})).toEqual({ profiles: ["guest:Default", "guest:Work"] });
    expect(call("history/remove", { id: one })).toEqual({ removed: true });
    expect(call("history/remove", { id: "x" })).toEqual({ removed: false });
    expect(call("history/clear", {})).toEqual({ removed: 1 });
    expect(told).toEqual([["history/removed", { id: one }], ["history/cleared", { removed: 1 }]]);
  });

  it("a clear or a removal that cannot reach the History fails and tells nobody", () => {
    const methods = new Map<string, (p: unknown) => unknown>(), told: unknown[] = [];
    const shut = () => { throw new Error("the library is not open"); };
    const d: HistoryDeps = { ...deps(), store: { ...lib.playStore(), clearPlays: shut, removePlay: shut } };
    startHistory(d, { method: (n, f) => methods.set(n, f), notify: (n) => told.push(n) });
    expect(() => methods.get("history/clear")!({})).toThrow("the library is not open");
    expect(() => methods.get("history/remove")!({ id: 1 })).toThrow("the library is not open");
    expect(told).toEqual([]);
  });
});
