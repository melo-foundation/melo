import { beforeAll, describe, expect, it } from "vitest";
import { existsSync, statSync } from "fs";
import { join } from "path";
import { DRIFT_DATA_DIR, isBotWall } from "./setup";
import { ensureYtdlp, downloadYtdlp } from "../src/ytdlp";
import { getEnv, setEnv } from "../src/env";
import { setUpFetch } from "../src/proxy";
import { downloadAttempts } from "../src/streams";
import { initLibrary, addTrack, getLibrary, downloadTrack, downloadVideo, downloadError, VIDEO_DIR } from "../src/library";

// Downloads as melo makes them, guest and fresh: the audio, and the picture for two.
const DL = join(DRIFT_DATA_DIR, "dl");
const VIDEOS: Array<[string, string, boolean]> = [
  ["q_mvEsO_yiM", "a user's 'Requested format is not available' (2026-11-16)", true],
  ["dQw4w9WgXcQ", "a music video", false],
  ["jNQXAC9IVRw", "an old 240p-only video", true],
  ["3BR7-AzE2dQ", "a Topic track", false],
];

const fileOf = (id: string) => getLibrary().tracks.find((t) => t.id === id);
const sizeOf = (p: string) => (existsSync(p) ? statSync(p).size : 0);
const walled = (id: string) => isBotWall(downloadError(id));

describe("downloads drift (yt-dlp)", () => {
  beforeAll(async () => {
    setUpFetch();   // as main.ts: youtube.com's headers pass undici's 16 KB
    // MELO_DRIFT_YTDLP: a yt-dlp already on this machine, used as it is
    if (process.env.MELO_DRIFT_YTDLP) setEnv({ ...getEnv(), ytdlpPath: process.env.MELO_DRIFT_YTDLP });
    if (!ensureYtdlp() && !(await downloadYtdlp())) throw new Error("could not download yt-dlp");
    initLibrary(DL);
  });

  for (const [id, what, picture] of VIDEOS) {
    it(`downloads ${what}`, async () => {
      addTrack({ id, title: id, channel: "", duration: 0, thumbnail: "" });
      const ok = picture ? await downloadVideo(id, downloadAttempts, 360, ["av1", "vp9", "h264"])
                         : await downloadTrack(id, downloadAttempts);
      if (!ok && walled(id)) { console.warn(`[drift] ${id} hit a bot wall:`, downloadError(id)); return; }
      expect(ok, downloadError(id)).toBe(true);
      const t = fileOf(id)!;
      expect(sizeOf(join(DL, t.fileName!))).toBeGreaterThan(10_000);
      if (picture) expect(sizeOf(join(DL, VIDEO_DIR, t.videoFile!))).toBeGreaterThan(10_000);
    });
  }

  it("a client with only storyboards hands the download on", async () => {
    const id = "q_mvEsO_yiM";
    const t = fileOf(id);
    if (t) { t.downloaded = false; delete t.fileName; }
    addTrack({ id, title: id, channel: "", duration: 0, thumbnail: "" });
    const tried: string[] = [];
    const imagesFirst = (v: string) => [
      async () => { tried.push("web"); return ["--extractor-args", "youtube:player_client=web"]; },
      ...downloadAttempts(v).map((a, i) => async () => { tried.push(`client ${i}`); return a(); }),
    ];
    const ok = await downloadTrack(id, imagesFirst);
    if (!ok && walled(id)) return;
    expect(ok, downloadError(id)).toBe(true);
    expect(tried[0]).toBe("web");
    expect(tried.length).toBeGreaterThan(1);
  });
});
