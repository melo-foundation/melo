import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "fs";
import { join } from "path";

const calls: string[][] = [];
vi.mock("./ytdlp", () => ({
  updateOnEvidence: async () => "skipped",
  ytdlp: vi.fn(async (args: string[]) => {
    calls.push(args);
    const out = args[args.indexOf("-o") + 1];
    const f = args[args.indexOf("-f") + 1];
    writeFileSync(out.replace("%(ext)s", f.startsWith("bv") ? "webm" : "opus"), "x");
    return { stdout: "", stderr: "" };
  }),
}));

const probeVideo = vi.hoisted(() => vi.fn(async (_file: string): Promise<object | null | undefined> =>
  ({ codec: "vp9", height: 1080, estimated: false })));
vi.mock("./file-tags", async (orig) => ({ ...(await orig<typeof import("./file-tags")>()), probeVideo }));

import { setEnv } from "./env";
import {
  initLibrary, addTrack, getLibrary, removeTrack, downloadVideo, removeVideoDownload, removeAudioDownload,
  setLocalVideo, clearLocalVideo, setVideoOffset, videoFormat, VIDEO_DIR, closeLibrary, backfillVideoQuality,
  videoProbesSettled, videoFileError, videoFileHeight, songStore,
} from "./library";
import { tempDir } from "./test-temp";

const ID = "F5V5fxKVLXo";
const noCookies = () => [async () => [] as string[]];
const track = (id = ID) => ({ id, title: "t", channel: "c", duration: 200, thumbnail: "" });
const saved = async (dir: string) => { await videoProbesSettled(); closeLibrary(); initLibrary(join(dir, "dl")); return getLibrary(); };
const forgetDb = async (dir: string) => { await videoProbesSettled(); closeLibrary(); for (const f of ["library.db", "library.db-wal", "library.db-shm"]) rmSync(join(dir, f), { force: true }); };

describe("track videos", () => {
  let dir = "";
  let dl = "";
  beforeEach(() => {
    calls.length = 0;
    dir = tempDir("melo-video-");
    dl = join(dir, "dl");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(dl);
    addTrack(track());
  });
  afterEach(() => videoProbesSettled());

  it("asks yt-dlp for a video-only stream in the codecs melo decodes, under the height", () => {
    expect(videoFormat(720, ["vp9", "h264"])).toBe(
      "bv[height<=720][vcodec^=vp09]/bv[height<=720][vcodec^=vp9]/bv[height<=720][vcodec^=avc1]/bv[height<=720]/b[height<=720]/bv/b");
    expect(videoFormat(1080, ["av1"])).toBe("bv[height<=1080][vcodec^=av01]/bv[height<=1080]/b[height<=1080]/bv/b");
  });

  it("downloads the picture as video/<id>.<ext> and the audio beside it", async () => {
    expect(await downloadVideo(ID, noCookies, 720, ["vp9"])).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === ID)!;
    expect(t.videoFile).toBe(`${ID}.webm`);
    expect(existsSync(join(dl, VIDEO_DIR, `${ID}.webm`))).toBe(true);
    expect(t.downloaded).toBe(true);
    expect(t.fileName).toBe(`${ID}.opus`);
    expect(calls.map((a) => a[a.indexOf("-o") + 1])).toEqual(
      [join(dl, `${ID}.%(ext)s`), join(dl, VIDEO_DIR, `${ID}.%(ext)s`)]);
    expect((await saved(dir)).tracks[0].videoFile).toBe(`${ID}.webm`);
  });

  it("a downloaded video keeps its probed quality, and loses it with the file", async () => {
    await downloadVideo(ID, noCookies, 1080, ["vp9"]);
    expect(probeVideo).toHaveBeenCalledWith(join(dl, VIDEO_DIR, `${ID}.webm`));
    expect((await saved(dir)).tracks[0].videoQuality).toEqual({ codec: "vp9", height: 1080, estimated: false });
    expect(removeVideoDownload(ID)).toBe(true);
    expect((await saved(dir)).tracks[0].videoQuality).toBeUndefined();
    await downloadVideo(ID, noCookies, 1080, ["vp9"]);
    rmSync(join(dl, VIDEO_DIR, `${ID}.webm`));
    expect((await saved(dir)).tracks[0].videoQuality).toBeUndefined();
  });

  it("a video file's height is probed, and one that is no video file is refused", async () => {
    const clip = join(dir, "clip.mkv"), txt = join(dir, "notes.txt");
    writeFileSync(clip, "x"); writeFileSync(txt, "x");
    expect(videoFileError(clip)).toBe("");
    expect(videoFileError(txt)).toBe("not a video file");
    expect(videoFileError(join(dir, "gone.mp4"))).toBe("file not found");
    expect(await videoFileHeight(clip)).toBe(1080);
    expect(probeVideo).toHaveBeenCalledWith(clip);
  });

  it("video files kept before their quality was probed are probed once", async () => {
    mkdirSync(join(dl, VIDEO_DIR), { recursive: true });
    writeFileSync(join(dl, VIDEO_DIR, `${ID}.webm`), "x");
    Object.assign(getLibrary().tracks[0], { videoFile: `${ID}.webm` });
    probeVideo.mockClear();
    expect(await backfillVideoQuality()).toBe(1);
    expect(probeVideo.mock.calls.map((c) => (c as unknown as string[])[0])).toEqual([join(dl, VIDEO_DIR, `${ID}.webm`)]);
    expect((await saved(dir)).tracks[0].videoQuality?.height).toBe(1080);
    expect(await backfillVideoQuality()).toBe(0);
  });

  it("a missing file is not probed, and one ffmpeg cannot read is probed once", async () => {
    mkdirSync(join(dl, VIDEO_DIR), { recursive: true });
    writeFileSync(join(dl, VIDEO_DIR, `${ID}.webm`), "x");
    Object.assign(getLibrary().tracks[0], { videoFile: `${ID}.webm`, localVideo: join(dir, "away.mkv") });
    probeVideo.mockClear();
    probeVideo.mockResolvedValueOnce(null);
    expect(await backfillVideoQuality()).toBe(0);
    expect(probeVideo.mock.calls.map((c) => c[0])).toEqual([join(dl, VIDEO_DIR, `${ID}.webm`)]);
    const t = (await saved(dir)).tracks[0];
    expect(t.videoQuality).toEqual({ estimated: true });
    expect(t.localVideoQuality).toBeUndefined();
    probeVideo.mockClear();
    expect(await backfillVideoQuality()).toBe(0);
    expect(probeVideo).not.toHaveBeenCalled();
    delete getLibrary().tracks[0].videoQuality;
    probeVideo.mockResolvedValueOnce(undefined);
    await backfillVideoQuality();
    expect(getLibrary().tracks[0].videoQuality).toBeUndefined();
  });

  it("keeps an audio download as it is and fetches only the picture", async () => {
    writeFileSync(join(dl, `${ID}.m4a`), "x");
    const t = getLibrary().tracks.find((x) => x.id === ID)!;
    t.downloaded = true; t.fileName = `${ID}.m4a`;
    expect(await downloadVideo(ID, noCookies, 480, ["h264"])).toBe(true);
    expect(calls.length).toBe(1);
    expect(t.fileName).toBe(`${ID}.m4a`);
  });

  it("forgets a downloaded video whose file is gone", async () => {
    await forgetDb(dir);
    writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks: [
      { ...track(), downloaded: false, videoFile: `${ID}.webm` }], playlists: [] }));
    initLibrary(dl);
    expect(getLibrary().tracks[0].videoFile).toBeUndefined();
  });

  it("deletes the video download, and with the track when its files go", async () => {
    await downloadVideo(ID, noCookies, 720, ["vp9"]);
    expect(removeVideoDownload(ID)).toBe(true);
    expect(existsSync(join(dl, VIDEO_DIR, `${ID}.webm`))).toBe(false);
    expect(getLibrary().tracks[0].videoFile).toBeUndefined();
    await downloadVideo(ID, noCookies, 720, ["vp9"]);
    await removeTrack(ID, true);
    expect(existsSync(join(dl, VIDEO_DIR, `${ID}.webm`))).toBe(false);
  });

  it("deletes the audio download and keeps the track, never a file the person chose", async () => {
    mkdirSync(dl, { recursive: true });
    const t = getLibrary().tracks[0];
    writeFileSync(join(dl, `${ID}.opus`), "x");
    Object.assign(t, { downloaded: true, fileName: `${ID}.opus` });
    expect(await removeAudioDownload(ID)).toBe(true);
    expect(existsSync(join(dl, `${ID}.opus`))).toBe(false);
    const after = (await saved(dir)).tracks.find((x: { id: string }) => x.id === ID)!;
    expect(after.downloaded).toBe(false);
    expect(after.fileName).toBeUndefined();
    expect(await removeAudioDownload(ID)).toBe(false);
    writeFileSync(join(dl, `${ID}.flac`), "mine");
    Object.assign(t, { downloaded: true, fileName: `${ID}.flac`, ownFile: true });
    expect(await removeAudioDownload(ID)).toBe(false);
    expect(existsSync(join(dl, `${ID}.flac`))).toBe(true);
  });

  it("a track's linked video is its song's video file after a restart, linked, never copied or moved", async () => {
    const clip = join(dir, "My Clip.mkv");
    writeFileSync(clip, "x");
    expect(setLocalVideo(ID, clip)).toEqual({ ok: true });
    await videoProbesSettled();
    initLibrary(dl);
    const t = getLibrary().tracks.find((x) => x.id === ID)!;
    expect(t.localVideo).toBeUndefined();
    expect(songStore().videoLinks(`song:${ID}`).map((l) => [l.source, l.id, l.data.how])).toEqual([["file", clip, "file"]]);
    expect(existsSync(clip)).toBe(true);
  });

  it("keeps a song's video file that is away, for a drive that comes back", async () => {
    const clip = join(dir, "away.mp4");
    songStore().putVideoLink({ songId: `song:${ID}`, source: "file", id: clip, map: [], data: { how: "file", state: "linked", at: 1 } });
    await videoProbesSettled();
    initLibrary(dl);
    expect(songStore().videoLinks(`song:${ID}`).map((l) => l.id)).toEqual([clip]);
  });

  it("refuses what is not a video file, a missing file and a track not in the library", () => {
    const txt = join(dir, "notes.txt");
    writeFileSync(txt, "x");
    expect(setLocalVideo(ID, txt).ok).toBe(false);
    expect(setLocalVideo(ID, join(dir, "gone.mp4")).ok).toBe(false);
    mkdirSync(join(dir, "v"));
    writeFileSync(join(dir, "v", "a.webm"), "x");
    expect(setLocalVideo("aaaaaaaaaaa", join(dir, "v", "a.webm")).ok).toBe(false);
  });

  it("Remove video drops the link and its offset, never the file", () => {
    const clip = join(dir, "c.mp4");
    writeFileSync(clip, "x");
    setLocalVideo(ID, clip);
    setVideoOffset(ID, -250);
    expect(clearLocalVideo(ID)).toBe(true);
    const t = getLibrary().tracks[0];
    expect(t.localVideo).toBeUndefined();
    expect(t.videoOffsetMs).toBeUndefined();
    expect(existsSync(clip)).toBe(true);
  });

  it("a new video starts at no offset, and the offset is clamped and whole", () => {
    const a = join(dir, "a.mp4"), b = join(dir, "b.mp4");
    writeFileSync(a, "x"); writeFileSync(b, "x");
    setLocalVideo(ID, a);
    setVideoOffset(ID, 9e9);
    expect(getLibrary().tracks[0].videoOffsetMs).toBe(600000);
    setLocalVideo(ID, b);
    expect(getLibrary().tracks[0].videoOffsetMs).toBeUndefined();
    expect(setVideoOffset(ID, Number.NaN)).toBe(false);
  });
});
