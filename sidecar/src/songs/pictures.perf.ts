import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync, writeFileSync } from "fs";
import { join } from "path";
import { setEnv } from "../env";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { storeCopies } from "./play";
import { pictureFor, StillMemo, type PictureDeps } from "./pictures";
import { tempDir } from "../test-temp";

const TRACKS = 10_000, RUNS = 200;
let dir = "";

beforeAll(() => {
  dir = tempDir("melo-pictures-perf-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  const tracks: LibraryTrack[] = Array.from({ length: TRACKS }, (_, i) => ({
    id: `v${String(i).padStart(10, "0")}`, title: `Song ${i}`, channel: "C", duration: 200, thumbnail: "", downloaded: false, addedAt: i,
    ...(i === TRACKS / 2 ? { videoStill: true as const } : {}),
  }));
  writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks, playlists: [] }));
  lib.initLibrary(join(dir, "dl"));
});
afterAll(() => { lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("song/picture", () => {
  it("song/picture for a mapped song in a 10,000-track library answers in under 5 ms (median of 200)", async () => {
    const songs = lib.songStore(), id = `v${String(TRACKS / 2).padStart(10, "0")}`, songId = lib.trackById(id)!.songId!;
    songs.putCopy({ songId, source: "soundcloud", id: "sc1", state: "merged", link: { kind: "likely", why: "metadata", at: 1 },
                    data: { title: "Song", artists: ["A"] }, used: 1 });
    songs.putLead(songId, `youtube:${id}`, 0, "window");
    songs.putLead(songId, "soundcloud:sc1", 1.3, "window");
    songs.putVideoLink({ songId, source: "youtube", id: "omv", data: { how: "likely", state: "linked", at: 1, title: "Song (Official Video)" },
                         map: [{ from: 0, to: 40, videoAt: 12 }, { from: 40, to: 150, videoAt: 70 }, { from: 160, to: 200, videoAt: 185 }] });
    const copyLib = storeCopies({ store: songs, identity: { songOf: (_source, x) => `song:${x}` }, mergeOn: () => true,
                                  fileExists: () => false, streamQuality: () => undefined, streamLevels: () => undefined,
                                  sourceQualities: () => undefined });
    const stills = new StillMemo();
    const deps: PictureDeps = {
      lib: { ...copyLib, videoLinks: songs.videoLinks, videoFileOf: lib.videoFileOf, isStill: (k) => stills.has(k), videoSources: () => [] },
      store: songs, still: stills,
      settings: () => ({ videoRanking: "order", videoOrder: null, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace" }),
      youtubeVideo: async (v) => ({ ok: true, url: `https://yt/${v}`, still: false }),
      plugin: async () => ({}), sound: async (k) => `https://snd/${k}`, fileExists: () => false,
      markStill: () => {}, setVideoOffset: () => {}, unlinkFile: () => {}, changed: () => {}, now: () => 1, log: () => {},
    };
    const ask = () => pictureFor({ id }, { sound: "soundcloud:sc1", maxHeight: 1080, codecs: ["vp9"] }, deps);
    expect(await ask()).toMatchObject({ key: "link:youtube:omv", map: [{ from: 0, to: 41.3, videoAt: 10.7 }, expect.anything(), expect.anything()] });
    for (let i = 0; i < 20; i++) await ask();
    const ms: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      await ask();
      ms.push(performance.now() - t0);
    }
    ms.sort((a, b) => a - b);
    const median = ms[RUNS / 2];
    console.log(`[perf] song/picture, mapped song, ${TRACKS} tracks: median ${median.toFixed(3)} ms, p95 ${ms[Math.floor(RUNS * 0.95)].toFixed(3)} ms`);
    expect(median).toBeLessThan(5);
  });
});
