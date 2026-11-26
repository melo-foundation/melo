import { describe, expect, it, beforeEach, vi } from "vitest";
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// yt-dlp writes what -o names, with the extension it chose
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

import { setEnv } from "./env";
import {
  initLibrary, addTrack, getLibrary, removeTrack, downloadVideo, removeVideoDownload, removeAudioDownload,
  setLocalVideo, clearLocalVideo, setVideoOffset, videoFormat, VIDEO_DIR, closeLibrary,
} from "./library";

const ID = "F5V5fxKVLXo";
const noCookies = () => [async () => [] as string[]];
const track = (id = ID) => ({ id, title: "t", channel: "c", duration: 200, thumbnail: "" });
// what is on disk, read the way a restart reads it
const saved = (dir: string) => { closeLibrary(); initLibrary(join(dir, "dl")); return getLibrary(); };
// a library.v2.json written now is one from before library.db: the database goes
const forgetDb = (dir: string) => { closeLibrary(); for (const f of ["library.db", "library.db-wal", "library.db-shm"]) rmSync(join(dir, f), { force: true }); };

describe("track videos", () => {
  let dir = "";
  let dl = "";
  beforeEach(() => {
    calls.length = 0;
    dir = mkdtempSync(join(tmpdir(), "melo-video-"));
    dl = join(dir, "dl");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(dl);
    addTrack(track());
  });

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
    expect(t.fileName).toBe(`${ID}.opus`);                    // the audio is not the video file
    expect(calls.map((a) => a[a.indexOf("-o") + 1])).toEqual(
      [join(dl, `${ID}.%(ext)s`), join(dl, VIDEO_DIR, `${ID}.%(ext)s`)]);
    expect(saved(dir).tracks[0].videoFile).toBe(`${ID}.webm`);
  });

  it("keeps an audio download as it is and fetches only the picture", async () => {
    writeFileSync(join(dl, `${ID}.m4a`), "x");
    const t = getLibrary().tracks.find((x) => x.id === ID)!;
    t.downloaded = true; t.fileName = `${ID}.m4a`;
    expect(await downloadVideo(ID, noCookies, 480, ["h264"])).toBe(true);
    expect(calls.length).toBe(1);
    expect(t.fileName).toBe(`${ID}.m4a`);
  });

  it("forgets a downloaded video whose file is gone", () => {
    forgetDb(dir);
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
    removeTrack(ID, true);
    expect(existsSync(join(dl, VIDEO_DIR, `${ID}.webm`))).toBe(false);
  });

  it("deletes the audio download and keeps the track, never a file the person chose", () => {
    mkdirSync(dl, { recursive: true });
    const t = getLibrary().tracks[0];
    writeFileSync(join(dl, `${ID}.opus`), "x");
    Object.assign(t, { downloaded: true, fileName: `${ID}.opus` });
    expect(removeAudioDownload(ID)).toBe(true);
    expect(existsSync(join(dl, `${ID}.opus`))).toBe(false);
    const after = saved(dir).tracks.find((x: { id: string }) => x.id === ID)!;
    expect(after.downloaded).toBe(false);
    expect(after.fileName).toBeUndefined();
    expect(removeAudioDownload(ID)).toBe(false);              // nothing left to delete
    writeFileSync(join(dl, `${ID}.flac`), "mine");
    Object.assign(t, { downloaded: true, fileName: `${ID}.flac`, ownFile: true });
    expect(removeAudioDownload(ID)).toBe(false);
    expect(existsSync(join(dl, `${ID}.flac`))).toBe(true);
  });

  it("links a local video by its path, and the link survives a restart", () => {
    const clip = join(dir, "My Clip.mkv");
    writeFileSync(clip, "x");
    expect(setLocalVideo(ID, clip)).toEqual({ ok: true });
    expect(setVideoOffset(ID, 1234.4)).toBe(true);
    initLibrary(dl);                                          // a restart reads the file again
    const t = getLibrary().tracks.find((x) => x.id === ID)!;
    expect(t.localVideo).toBe(clip);
    expect(t.videoOffsetMs).toBe(1234);
    expect(existsSync(clip)).toBe(true);                     // linked, never copied or moved
  });

  it("keeps a link to a file that is away, for a drive that comes back", () => {
    const clip = join(dir, "away.mp4");
    writeFileSync(clip, "x");
    setLocalVideo(ID, clip);
    initLibrary(dl);
    expect(getLibrary().tracks[0].localVideo).toBe(clip);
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
