import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync, writeFileSync } from "fs";
import { join } from "path";
import { setEnv } from "./env";
import * as lib from "./library";
import type { LibraryDelta } from "./library";
import { noteScrolling, uiScrolling } from "./handlers/index";
import { tempDir } from "./test-temp";

let dir = "";
let got: LibraryDelta[] = [];
const sent = (id: string, title = "T " + id) => ({ id, title, channel: "C", duration: 60, thumbnail: "" });
const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };

beforeEach(() => {
  vi.useFakeTimers();
  dir = tempDir("melo-libdelta-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  got = [];
  lib.onLibraryDelta((d) => got.push(JSON.parse(JSON.stringify(d))));
  open();
  lib.flushDelta();
  got = [];
});
afterEach(() => { vi.useRealTimers(); lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("library deltas", () => {
  it("changes within 50 ms go as one delta, each row as it is last", async () => {
    lib.addTrack(sent("aaaaaaaaaaa"));
    lib.addTrack(sent("bbbbbbbbbbb"));
    lib.updateTrackMetadata("aaaaaaaaaaa", { cleanTitle: "Tagged", artist: "A", source: "manual" });
    expect(got).toEqual([]);
    vi.advanceTimersByTime(50);
    expect(got).toHaveLength(1);
    const rev = got[0].rev;
    expect(got[0].tracks.upsert.map((t) => t.id)).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]);
    expect(got[0].tracks.upsert[0].metadata?.cleanTitle).toBe("Tagged");
    await lib.removeTrack("aaaaaaaaaaa", false);
    lib.addTrack({ ...sent("bbbbbbbbbbb"), thumbnail: "https://i.ytimg.com/vi/b/hq.jpg" });
    vi.advanceTimersByTime(50);
    expect(got[1]).toMatchObject({ rev: rev + 1, tracks: { remove: ["aaaaaaaaaaa"] } });
    expect(got[1].tracks.upsert.map((t) => t.thumbnail)).toEqual(["https://i.ytimg.com/vi/b/hq.jpg"]);
  });

  it("an entry added and removed before the delta goes is only a removal", async () => {
    lib.addTrack(sent("aaaaaaaaaaa"));
    await lib.removeTrack("aaaaaaaaaaa", false);
    vi.advanceTimersByTime(50);
    expect(got[0].tracks).toEqual({ upsert: [], remove: ["aaaaaaaaaaa"] });
  });

  it("a removed track leaves the playlists that held it in the same delta", async () => {
    lib.addPlaylist("local-1", "P", "", [sent("aaaaaaaaaaa"), sent("bbbbbbbbbbb")]);
    vi.advanceTimersByTime(50);
    await lib.removeTrack("aaaaaaaaaaa", false);
    vi.advanceTimersByTime(50);
    expect(got[1].tracks.remove).toEqual(["aaaaaaaaaaa"]);
    expect(got[1].playlists.upsert).toEqual([expect.objectContaining({ playlistId: "local-1", trackIds: ["bbbbbbbbbbb"] })]);
  });

  it("a rehomed playlist is the old id removed and the new one written", () => {
    lib.addPlaylist("PLx", "Saved", "", [sent("aaaaaaaaaaa")]);
    vi.advanceTimersByTime(50);
    const id = lib.rehomePlaylist("PLx");
    vi.advanceTimersByTime(50);
    expect(got[1].playlists.remove).toEqual(["PLx"]);
    expect(got[1].playlists.upsert.map((p) => p.playlistId)).toEqual([id]);
  });

  it("a whole read sends what waits first, and carries the revision after it", () => {
    lib.addTrack(sent("aaaaaaaaaaa"));
    lib.flushDelta();
    expect(got).toHaveLength(1);
    expect(lib.libraryRev()).toBe(got[0].rev);
  });

  it("a migration moves the revision on without a delta, so Qt reads the library whole", () => {
    lib.closeLibrary();
    rmSync(join(dir, "library.db"), { force: true });
    writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks: [{ ...sent("aaaaaaaaaaa"), downloaded: false, addedAt: 1 }], playlists: [] }));
    process.env.MELO_LIBRARY_MIGRATE_FAIL = "1";
    try { open(); } finally { delete process.env.MELO_LIBRARY_MIGRATE_FAIL; }
    expect(lib.libraryStatus().store).toBe("json");
    const before = lib.libraryRev();
    expect(lib.migrateLibrary().ok).toBe(true);
    vi.advanceTimersByTime(50);
    expect(got).toEqual([]);
    expect(lib.libraryRev()).toBe(before + 1);
  });

  it("the backfill's marks go with its next save", () => {
    lib.addTrack(sent("aaaaaaaaaaa"));
    vi.advanceTimersByTime(50);
    lib.markChannelChecked("aaaaaaaaaaa", "UCaaaaaaaaaaaaaaaaaaaaaa", 7);
    vi.advanceTimersByTime(50);
    expect(got).toHaveLength(1);
    lib.saveLibraryNow();
    lib.flushDelta();
    expect(got[1].tracks.upsert[0]).toMatchObject({ channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", channelChecked: 7 });
  });
});

describe("scrolling holds the backfill", () => {
  it("while any view moves, 1 s after the last stops, and a view that never says it stopped for 10 s", () => {
    const t = 1_000_000;
    noteScrolling("a", true, t);
    noteScrolling("b", true, t);
    noteScrolling("a", false, t + 100);
    expect(uiScrolling(t + 5000)).toBe(true);
    noteScrolling("b", false, t + 6000);
    expect(uiScrolling(t + 6500)).toBe(true);
    expect(uiScrolling(t + 7100)).toBe(false);
    noteScrolling("c", true, t + 8000);
    expect(uiScrolling(t + 17000)).toBe(true);
    expect(uiScrolling(t + 18100)).toBe(false);
  });
});

describe("stream quality", () => {
  it("a changed loudness alone is saved; the same answer again is not", () => {
    lib.addTrack(sent("aaaaaaaaaaa"));
    vi.advanceTimersByTime(50);
    got = [];
    const q = { codec: "opus", bitrate: 160, estimated: false, loudness: -9 };
    lib.noteStreamQuality("aaaaaaaaaaa", q);
    vi.advanceTimersByTime(50);
    expect(got).toHaveLength(1);
    lib.noteStreamQuality("aaaaaaaaaaa", { ...q });
    vi.advanceTimersByTime(50);
    expect(got).toHaveLength(1);
    lib.noteStreamQuality("aaaaaaaaaaa", { ...q, loudness: -12 });
    vi.advanceTimersByTime(50);
    expect(got).toHaveLength(2);
    expect(got[1].tracks.upsert[0].streamQuality?.loudness).toBe(-12);
  });
  it("an import linked to another video drops the old video's quality", () => {
    lib.addTrack(sent("local-1"));
    expect(lib.setYoutubeLink("local-1", "dQw4w9WgXcQ").ok).toBe(true);
    lib.noteStreamQuality("local-1", { codec: "opus", bitrate: 130, estimated: false, loudness: -9 });
    expect(lib.setYoutubeLink("local-1", "dQw4w9WgXcQ").ok).toBe(true);
    expect(lib.trackById("local-1")!.streamQuality?.loudness).toBe(-9);
    expect(lib.setYoutubeLink("local-1", "https://youtu.be/F5V5fxKVLXo").ok).toBe(true);
    expect(lib.trackById("local-1")!.streamQuality).toBeUndefined();
    lib.noteStreamQuality("local-1", { codec: "opus", bitrate: 130, estimated: false, loudness: -9 });
    lib.noteStreamLevels("local-1", { loudness: -11, peak: 0.9 });
    expect(lib.setYoutubeLink("local-1", "").ok).toBe(true);
    expect(lib.trackById("local-1")!.streamQuality).toBeUndefined();
    expect(lib.trackById("local-1")!.streamLevels).toBeUndefined();
    expect(lib.setYoutubeLink("local-1", "dQw4w9WgXcQ").ok).toBe(true);
    lib.noteStreamLevels("local-1", { loudness: -11, peak: 0.9 });
    expect(lib.setYoutubeLink("local-1", "https://youtu.be/F5V5fxKVLXo").ok).toBe(true);
    expect(lib.trackById("local-1")!.streamLevels).toBeUndefined();
  });

  it("levels measured on a stream are saved once, apart from its quality", () => {
    lib.addTrack(sent("aaaaaaaaaaa"));
    vi.advanceTimersByTime(50);
    got = [];
    lib.noteStreamLevels("aaaaaaaaaaa", { loudness: -11, peak: 0.9 });
    lib.noteStreamLevels("aaaaaaaaaaa", { loudness: -6, peak: 1 });
    vi.advanceTimersByTime(50);
    expect(got).toHaveLength(1);
    expect(got[0].tracks.upsert[0]).toMatchObject({ streamLevels: { loudness: -11, peak: 0.9 } });
    expect(got[0].tracks.upsert[0].streamQuality).toBeUndefined();
  });
});
