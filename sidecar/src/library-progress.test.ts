import { describe, expect, it, beforeEach, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// yt-dlp writes progress lines as its template asks, then the file -o names
let fail = false;
vi.mock("./ytdlp", () => ({
  updateOnEvidence: async () => "skipped",
  ytdlp: vi.fn(async (args: string[], opts: { onLine?: (l: string) => boolean }) => {
    if (fail) throw new Error("yt-dlp exited with 1\nERROR: nope");
    for (const [d, t] of [[0, 100], [50, 100], [100, 100]]) opts.onLine?.(`melo-progress ${d} ${t} NA`);
    const out = args[args.indexOf("-o") + 1];
    writeFileSync(out.replace("%(ext)s", out.includes("/video/") ? "webm" : "opus"), "x");
    return { stdout: "", stderr: "" };
  }),
}));

import { setEnv } from "./env";
import {
  initLibrary, addTrack, downloadTrack, downloadVideo, onDownloadState, downloadsNow, progressOf, importLocalFiles,
  setLocalVideo, replaceFile, getLibrary,
  type DownloadState,
} from "./library";

const ID = "F5V5fxKVLXo";
const once = () => [async () => [] as string[]];

describe("download progress", () => {
  let seen: DownloadState[] = [];
  beforeEach(() => {
    fail = false;
    seen = [];
    const dir = mkdtempSync(join(tmpdir(), "melo-dlp-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(join(dir, "dl"));
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
    onDownloadState((s) => seen.push({ ...s }));
  });

  it("reads yt-dlp's progress line, with the estimate when the size is unknown", () => {
    expect(progressOf("melo-progress 25 100 NA")).toBe(0.25);
    expect(progressOf("melo-progress 30 NA 60.0")).toBe(0.5);
    expect(progressOf("melo-progress 5 NA NA")).toBeNull();
    expect(progressOf("[download] Destination: x")).toBeNull();
  });

  it("an audio download goes queued, active with its progress, then done", async () => {
    expect(await downloadTrack(ID, once)).toBe(true);
    expect(seen.map((s) => s.state)).toEqual(["queued", "active", "active", "active", "done"]);
    expect(seen.every((s) => s.kind === "audio")).toBe(true);
    expect(seen.map((s) => s.progress)).toEqual([0, 0, 0.5, 1, 1]);
    expect(downloadsNow().active).toEqual([]);
    expect(downloadsNow().audio).toEqual([ID]);
  });

  it("a video download shows as one download, its audio step first", async () => {
    expect(await downloadVideo(ID, once, 720, ["vp9"])).toBe(true);
    expect(seen.every((s) => s.kind === "video")).toBe(true);
    const p = seen.filter((s) => s.state === "active").map((s) => s.progress);
    expect(p).toEqual([0, 0.125, 0.25, 0.625, 1]);
    expect(seen.at(-1)!.state).toBe("done");
    expect(downloadsNow().video).toEqual([ID]);
  });

  it("an imported file and a linked video are not downloads", () => {
    const dir = mkdtempSync(join(tmpdir(), "melo-imp-"));
    writeFileSync(join(dir, "song.opus"), "x");
    writeFileSync(join(dir, "clip.mkv"), "x");
    const [imp] = importLocalFiles([join(dir, "song.opus")]);
    expect(imp.downloaded).toBe(true);   // its file is in the download folder all the same
    expect(setLocalVideo(ID, join(dir, "clip.mkv")).ok).toBe(true);
    const now = downloadsNow();
    expect(now.audio).not.toContain(imp.id);
    expect(now.video).toEqual([]);
  });

  it("a track whose audio was replaced with the person's own file is theirs, not a download", async () => {
    expect(await downloadTrack(ID, once)).toBe(true);
    expect(downloadsNow().audio).toEqual([ID]);
    const dir = mkdtempSync(join(tmpdir(), "melo-own-"));
    writeFileSync(join(dir, "mine.flac"), "x");
    expect(replaceFile(ID, join(dir, "mine.flac")).ok).toBe(true);
    expect(getLibrary().tracks[0].downloaded).toBe(true);   // it still plays from the file
    expect(downloadsNow().audio).toEqual([]);
  });

  it("is in the list while it runs, and a failure ends it", async () => {
    fail = true;
    const p = downloadTrack(ID, once);
    expect(downloadsNow().active.map((s) => s.videoId)).toEqual([ID]);
    expect(await p).toBe(false);
    expect(seen.at(-1)!.state).toBe("failed");
    expect(downloadsNow().active).toEqual([]);
  });
});
