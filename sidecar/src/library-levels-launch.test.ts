import { describe, expect, it, beforeEach, vi } from "vitest";
import { writeFileSync } from "fs";
import { join } from "path";

const stats = vi.hoisted(() => ({ n: 0 }));
vi.mock("fs", async (orig) => {
  const real = await orig<typeof import("fs")>();
  return { ...real, default: real, statSync: ((...a: Parameters<typeof real.statSync>) => { stats.n++; return real.statSync(...a); }) as typeof real.statSync };
});
const probe = vi.hoisted(() => vi.fn());
const measure = vi.hoisted(() => vi.fn());
vi.mock("./file-tags", async (orig) => ({ ...(await orig<typeof import("./file-tags")>()), probeAudio: probe, measureLoudness: measure,
                                         writeFileTags: async () => null }));

import { setEnv } from "./env";
import { initLibrary, addTrack, trackById, startLevelsPass, fileRev, importLocalFiles } from "./library";
import { tempDir } from "./test-temp";

const OPUS = { codec: "opus", bitrate: 133, sampleRate: 48000, channels: 2, lossless: false, estimated: false, loudness: -9, peak: 0.9 };
let dir = "";

describe("the launch pass", () => {
  beforeEach(() => {
    probe.mockReset();
    probe.mockResolvedValue(OPUS);
    measure.mockReset();
    measure.mockResolvedValue(undefined);
    dir = tempDir("melo-lv-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(join(dir, "dl"));
  });

  it("reads no file's rev while it starts", async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `id${String(i).padStart(9, "0")}`);
    for (const id of ids) {
      addTrack({ id, title: "t", channel: "c", duration: 200, thumbnail: "" });
      writeFileSync(join(dir, "dl", `${id}.opus`), "x");
      const t = trackById(id)!;
      Object.assign(t, { downloaded: true, fileName: `${id}.opus`, fileQuality: OPUS, levelsChecked: 1 });
      t.levelsRev = fileRev(t);
    }
    stats.n = 0;
    startLevelsPass(() => false);
    expect(stats.n).toBe(0);
    await vi.waitFor(() => expect(stats.n).toBeGreaterThanOrEqual(50), { timeout: 5000 });
    expect(probe).not.toHaveBeenCalled();
  });

  it("an earlier import gets its track number from one probe", async () => {
    const src = join(dir, "song.flac");
    writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    await new Promise((r) => setTimeout(r, 50));
    probe.mockClear();
    const t = trackById(imp.id)!;
    Object.assign(t, { fileQuality: OPUS, levelsChecked: 1, metadata: { source: "file", album: "Hits", artist: "Freddie" } });
    probe.mockImplementation(async (_f: string, place?: (p: unknown) => void) => {
      place?.({ track: 3, disc: 2, albumArtist: "Queen" });
      return OPUS;
    });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(imp.id)!.metadata).toMatchObject({ trackNumber: 3, discNumber: 2, albumArtist: "Queen" }),
                     { timeout: 5000 });
    expect(probe).toHaveBeenCalledTimes(1);
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 100));
    expect(probe).toHaveBeenCalledTimes(1);
    const u = trackById(imp.id)!;
    Object.assign(u, { metadata: { source: "manual", album: "Hits" }, placeChecked: undefined });
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 100));
    expect(trackById(imp.id)!.metadata).toEqual({ source: "manual", album: "Hits" });
  });
});
