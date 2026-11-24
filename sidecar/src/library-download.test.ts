import { describe, expect, it, beforeEach, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { basename, dirname, join } from "path";

// yt-dlp as scripted per test: each call takes the next answer; "file" writes what -o names
const calls: string[][] = [];
let answers: Array<"file" | string> = [];
vi.mock("./ytdlp", () => ({
  updateOnEvidence: async () => "skipped",
  ytdlp: vi.fn(async (args: string[]) => {
    calls.push(args);
    const a = answers.shift() ?? "file";
    if (a !== "file") throw new Error(`yt-dlp exited with 1\nERROR: [youtube] F5V5fxKVLXo: ${a}`);
    const out = args[args.indexOf("-o") + 1];
    writeFileSync(out.replace("%(ext)s", basename(dirname(out)) === "video" ? "webm" : "opus"), "x");
    return { stdout: "", stderr: "" };
  }),
}));

import { setEnv } from "./env";
import { initLibrary, addTrack, getLibrary, downloadTrack, downloadVideo, downloadError, videoFormat } from "./library";

const ID = "F5V5fxKVLXo";
// three clients, as streams.downloadAttempts gives them: each a set of yt-dlp arguments
const clients = () => ["default", "web_music", "web_embedded"].map((c) => async () => ["--client", c]);
const clientOf = (args: string[]) => args[args.indexOf("--client") + 1];
const NOT_AVAILABLE = "Requested format is not available. Use --list-formats for a list of available formats";

describe("download clients", () => {
  beforeEach(() => {
    calls.length = 0;
    answers = [];
    const dir = mkdtempSync(join(tmpdir(), "melo-dl-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(join(dir, "dl"));
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
  });

  it("a client that has no usable format hands the download to the next", async () => {
    answers = [NOT_AVAILABLE, "file"];
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(calls.map(clientOf)).toEqual(["default", "web_music"]);
    expect(getLibrary().tracks[0].downloaded).toBe(true);
    expect(downloadError(ID)).toBe("");
  });

  it("the first client that downloads is the last one asked", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(calls.map(clientOf)).toEqual(["default"]);
  });

  it("every client failing reports the last one's words", async () => {
    answers = [NOT_AVAILABLE, NOT_AVAILABLE, "Video unavailable"];
    expect(await downloadTrack(ID, clients)).toBe(false);
    expect(calls.length).toBe(3);
    expect(downloadError(ID)).toMatch(/Video unavailable/);
  });

  it("the picture walks the clients too", async () => {
    answers = ["file", NOT_AVAILABLE, "file"];
    expect(await downloadVideo(ID, clients, 720, ["vp9"])).toBe(true);
    expect(calls.map(clientOf)).toEqual(["default", "default", "web_music"]);
    expect(getLibrary().tracks[0].videoFile).toBe(`${ID}.webm`);
  });

  it("the picture's format falls back to any height, then any stream with a picture", () => {
    const f = videoFormat(720, ["vp9", "h264"]).split("/");
    expect(f.slice(0, 4)).toEqual(["bv[height<=720][vcodec^=vp09]", "bv[height<=720][vcodec^=vp9]",
                                   "bv[height<=720][vcodec^=avc1]", "bv[height<=720]"]);
    expect(f.slice(-3)).toEqual(["b[height<=720]", "bv", "b"]);
  });
});
