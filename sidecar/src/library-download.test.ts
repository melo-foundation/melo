import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { existsSync, writeFileSync, unlinkSync } from "fs";
import { basename, dirname, join } from "path";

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

const probe = vi.hoisted(() => vi.fn());
const measure = vi.hoisted(() => vi.fn());
const writeTags = vi.hoisted(() => vi.fn(async (_file: string, ..._rest: unknown[]): Promise<string | null> => null));
vi.mock("./file-tags", async (orig) => ({ ...(await orig<typeof import("./file-tags")>()), probeAudio: probe, measureLoudness: measure,
                                         writeFileTags: writeTags }));

import { setEnv } from "./env";
import { saveSettings } from "./settings";
import { AUDIO_FORMAT } from "./ytdlp-proc";
import { LoudnessUnavailable } from "./file-tags";
import { initLibrary, closeLibrary, addTrack, getLibrary, downloadTrack, downloadVideo, downloadError, videoFormat, onDownloadState,
         trackById, fileQualityOf, removeAudioDownload, removeTrack, replaceFile, importLocalFiles, needsDownload,
         IMPORT_MISSING, setPlainDownload, startLevelsPass, holdBackground, noteFileLevels, fileRev, tagFile, songStore } from "./library";
import { tempDir } from "./test-temp";

const ID = "F5V5fxKVLXo";
const clients = () => ["default", "web_music", "web_embedded"].map((c) => async () => ["--client", c]);
const clientOf = (args: string[]) => args[args.indexOf("--client") + 1];
const NOT_AVAILABLE = "Requested format is not available. Use --list-formats for a list of available formats";

const OPUS_133 = { codec: "opus", bitrate: 133, sampleRate: 48000, channels: 2, lossless: false, estimated: false };
let dir = "";

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 }))); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("download clients", () => {
  beforeEach(() => {
    calls.length = 0;
    answers = [];
    probe.mockReset();
    probe.mockResolvedValue(OPUS_133);
    measure.mockReset();
    measure.mockResolvedValue(undefined);
    dir = tempDir("melo-dl-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(join(dir, "dl"));
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
  });

  const formatOf = (args: string[]) => args[args.indexOf("-f") + 1];

  it("a Low setting from an older melo still downloads the format that plays", async () => {
    saveSettings({ downloadQuality: "low" } as any);
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(calls.map(formatOf)).toEqual([AUDIO_FORMAT]);
  });

  it("a download asks for AUDIO_FORMAT", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(calls.map(formatOf)).toEqual([AUDIO_FORMAT]);
  });

  it("the format ends in a muxed stream", () => {
    expect(AUDIO_FORMAT.split("/").at(-1)).toBe("best");
  });

  it("an import whose file is gone is never downloaded, linked or not", async () => {
    writeFileSync(join(dir, "mine.opus"), "x");
    const [imp] = importLocalFiles([join(dir, "mine.opus")]);
    unlinkSync(join(dir, "dl", imp.fileName!));
    closeLibrary();
    initLibrary(join(dir, "dl"));
    expect(trackById(imp.id)!.downloaded).toBe(false);
    expect(await downloadTrack(imp.id, clients)).toBe(false);
    expect(downloadError(imp.id)).toBe(IMPORT_MISSING);
    trackById(imp.id)!.youtubeId = ID;
    expect(await downloadTrack(imp.id, clients)).toBe(false);
    expect(calls).toEqual([]);
    expect(needsDownload(imp.id, () => true)).toBe(false);
  });

  it("Download All takes YouTube tracks not downloaded and a plugin's only while its source downloads", async () => {
    addTrack({ id: "sc:1", title: "s", channel: "c", duration: 1, thumbnail: "", source: "soundcloud" } as any);
    expect(needsDownload(ID, () => false)).toBe(true);
    expect(needsDownload("sc:1", () => false)).toBe(false);
    expect(needsDownload("sc:1", (src) => src === "soundcloud")).toBe(true);
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(trackById(ID)!.fileFrom).toBe(`youtube:${ID}`);
    expect(needsDownload(ID, () => true)).toBe(false);
    expect(needsDownload("nope", () => true)).toBe(false);
  });

  it("a plain download stores the copy that plays, and Download all takes a track whose own source cannot download", async () => {
    const OTHER = "dQw4w9WgXcQ";
    addTrack({ id: "bc:1", title: "b", channel: "c", duration: 1, thumbnail: "", source: "bandcamp" } as any);
    setPlainDownload(() => ({ key: `youtube:${OTHER}`, source: "youtube", id: OTHER }));
    try {
      expect(needsDownload("bc:1", () => false)).toBe(true);
      expect(await downloadTrack(ID, clients)).toBe(true);
      expect(calls.map((a) => a.at(-1))).toEqual([`https://www.youtube.com/watch?v=${OTHER}`]);
      expect(trackById(ID)!.fileFrom).toBe(`youtube:${OTHER}`);
      setPlainDownload(() => undefined);
      expect(needsDownload("bc:1", () => false)).toBe(false);
    } finally { setPlainDownload(null); }
  });

  it("Add + download shows queued at once and picks its copy once matching is done", async () => {
    const OTHER = "dQw4w9WgXcQ";
    let found = false, matched!: () => void;
    const matching = new Promise<void>((r) => { matched = () => { found = true; r(); }; });
    setPlainDownload(() => found ? { key: `youtube:${OTHER}`, source: "youtube", id: OTHER } : undefined);
    const seen: string[] = [];
    onDownloadState((s) => seen.push(s.state));
    try {
      const done = downloadTrack(ID, clients, undefined, undefined, matching);
      await new Promise((r) => setTimeout(r, 0));
      expect(seen).toEqual(["queued"]);
      expect(calls).toEqual([]);
      matched();
      expect(await done).toBe(true);
      expect(trackById(ID)!.fileFrom).toBe(`youtube:${OTHER}`);
    } finally { setPlainDownload(null); onDownloadState(() => {}); }
  });

  it("a chosen YouTube copy is fetched and stored as the track's own file", async () => {
    const OTHER = "dQw4w9WgXcQ";
    expect(await downloadTrack(ID, clients, undefined, { key: `youtube:${OTHER}`, source: "youtube", id: OTHER })).toBe(true);
    expect(calls.map((a) => a.at(-1))).toEqual([`https://www.youtube.com/watch?v=${OTHER}`]);
    expect(calls[0][calls[0].indexOf("-o") + 1]).toBe(join(dir, "dl", `${ID}.%(ext)s`));
    const t = trackById(ID)!;
    expect([t.id, t.downloaded, t.fileName]).toEqual([ID, true, `${ID}.opus`]);
    expect(t.fileFrom).toBe(`youtube:${OTHER}`);
  });

  it("a new file drops the lead its last file had; the reference moves to the next measured copy", async () => {
    const OTHER = "dQw4w9WgXcQ", song = `song:${ID}`, file = `downloaded:${ID}`;
    expect(await downloadTrack(ID, clients)).toBe(true);
    songStore().putLead(song, file, 0, "window");
    songStore().putLead(song, `youtube:${ID}`, 0.25, "switch");
    expect(songStore().songData(song).leadRef).toBe(file);
    unlinkSync(join(dir, "dl", trackById(ID)!.fileName!));
    expect(await downloadTrack(ID, clients, undefined, { key: `youtube:${OTHER}`, source: "youtube", id: OTHER })).toBe(true);
    expect([...songStore().leads(song).keys()]).toEqual([`youtube:${ID}`]);
    expect(songStore().songData(song).leadRef).toBe(`youtube:${ID}`);
  });

  it("a failed download keeps the copy the last file came from", async () => {
    const OTHER = "dQw4w9WgXcQ";
    expect(await downloadTrack(ID, clients, undefined, { key: `youtube:${OTHER}`, source: "youtube", id: OTHER })).toBe(true);
    unlinkSync(join(dir, "dl", trackById(ID)!.fileName!));
    answers = [NOT_AVAILABLE, NOT_AVAILABLE, "Video unavailable"];
    expect(await downloadTrack(ID, clients)).toBe(false);
    expect(trackById(ID)!.fileFrom).toBe(`youtube:${OTHER}`);
  });

  it("a plugin track's chosen YouTube copy is stored under the track's own stem", async () => {
    addTrack({ id: "sc:1", title: "s", channel: "c", duration: 1, thumbnail: "", source: "soundcloud" } as any);
    expect(await downloadTrack("sc:1", clients, undefined, { key: `youtube:${ID}`, source: "youtube", id: ID })).toBe(true);
    expect(calls.map((a) => a.at(-1))).toEqual([`https://www.youtube.com/watch?v=${ID}`]);
    const t = trackById("sc:1")!;
    expect(t.source).toBe("soundcloud");
    expect(t.fileName).toMatch(/^p-sc-1-[0-9a-f]{16}\.opus$/);
    expect(trackById(ID)!.downloaded).toBe(false);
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

  it("a second request while the first runs joins it, and one after it is done fetches nothing", async () => {
    const seen: string[] = [];
    onDownloadState((s) => seen.push(s.state));
    const [a, b] = await Promise.all([downloadTrack(ID, clients), downloadTrack(ID, clients)]);
    expect([a, b]).toEqual([true, true]);
    expect(calls.length).toBe(1);
    expect(seen).toEqual(["queued", "active", "done"]);
    seen.length = 0;
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(calls.length).toBe(1);
    expect(seen).toEqual([]);
  });

  it("a second video request joins the first, and one after it is done fetches nothing", async () => {
    const [a, b] = await Promise.all([downloadVideo(ID, clients, 720, ["vp9"]), downloadVideo(ID, clients, 720, ["vp9"])]);
    expect([a, b]).toEqual([true, true]);
    expect(calls.length).toBe(2);
    expect(await downloadVideo(ID, clients, 720, ["vp9"])).toBe(true);
    expect(calls.length).toBe(2);
  });

  it("a video request while the audio downloads waits for that audio instead of fetching it again", async () => {
    const [a, v] = await Promise.all([downloadTrack(ID, clients), downloadVideo(ID, clients, 720, ["vp9"])]);
    expect([a, v]).toEqual([true, true]);
    expect(calls.length).toBe(2);
    expect(getLibrary().tracks[0].videoFile).toBe(`${ID}.webm`);
  });

  it("the picture's format falls back to any height, then any stream with a picture", () => {
    const f = videoFormat(720, ["vp9", "h264"]).split("/");
    expect(f.slice(0, 4)).toEqual(["bv[height<=720][vcodec^=vp09]", "bv[height<=720][vcodec^=vp9]",
                                   "bv[height<=720][vcodec^=avc1]", "bv[height<=720]"]);
    expect(f.slice(-3)).toEqual(["b[height<=720]", "bv", "b"]);
  });

  it("a finished download records its file's quality", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(trackById(ID)!.fileQuality!.bitrate).toBe(133);
    expect(probe).toHaveBeenCalledWith(join(dir, "dl", `${ID}.opus`), undefined, expect.any(Function));
  });

  it("a file that is gone loses its quality", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    unlinkSync(join(dir, "dl", trackById(ID)!.fileName!));
    closeLibrary();
    initLibrary(join(dir, "dl"));
    expect(trackById(ID)!.downloaded).toBe(false);
    expect(trackById(ID)!.fileQuality).toBeUndefined();

    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(await removeAudioDownload(ID)).toBe(true);
    expect(trackById(ID)!.fileQuality).toBeUndefined();
  });

  it("a preview never deletes a download melo shares with it", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    const file = join(dir, "dl", trackById(ID)!.fileName!);
    closeLibrary();
    writeFileSync(join(dir, "import.json"), JSON.stringify({ result: "imported", from: "/home/u/.config/melo" }));
    initLibrary(join(dir, "dl"));
    expect(trackById(ID)!.downloaded).toBe(true);
    expect(await removeAudioDownload(ID)).toBe(true);
    expect(trackById(ID)!.downloaded).toBe(false);
    expect(existsSync(file)).toBe(true);
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(await removeTrack(ID, true)).toBe(true);
    expect(existsSync(file)).toBe(true);
    unlinkSync(join(dir, "import.json"));
  });

  it("fileQualityOf tries an unreadable file once a session and shares a running probe", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    delete trackById(ID)!.fileQuality;
    probe.mockReset();
    let answer: (q: unknown) => void = () => {};
    probe.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    const both = Promise.all([fileQualityOf(trackById(ID)!), fileQualityOf(trackById(ID)!)]);
    answer(undefined);
    expect(await both).toEqual([undefined, undefined]);
    expect(await fileQualityOf(trackById(ID)!)).toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(1);
    closeLibrary();
    initLibrary(join(dir, "dl"));
    delete trackById(ID)!.fileQuality;
    probe.mockResolvedValue(OPUS_133);
    expect(await fileQualityOf(trackById(ID)!)).toEqual(OPUS_133);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("fileQualityOf probes an older download once", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    delete trackById(ID)!.fileQuality;
    probe.mockClear();
    expect(await fileQualityOf(trackById(ID)!)).toEqual(OPUS_133);
    expect(await fileQualityOf(trackById(ID)!)).toEqual(OPUS_133);
    expect(probe).toHaveBeenCalledTimes(1);
    closeLibrary();
    initLibrary(join(dir, "dl"));
    expect(trackById(ID)!.fileQuality).toEqual(OPUS_133);
  });

  const asDownloaded = (id: string) => {
    writeFileSync(join(dir, "dl", `${id}.opus`), "x");
    Object.assign(trackById(id)!, { downloaded: true, fileName: `${id}.opus`, fileQuality: OPUS_133 });
  };

  it("a loudness measured while playing is kept on the file, never over its own, and spares the measure", async () => {
    asDownloaded(ID);
    const rev = fileRev(trackById(ID)!)!;
    expect(rev).toMatch(new RegExp(`^${ID}\\.opus:1:\\d+$`));
    expect(await noteFileLevels(ID, rev, { loudness: -11, peak: 0.9 })).toEqual({ ok: true, written: true });
    expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -11, peak: 0.9 });
    expect(await noteFileLevels(ID, rev, { loudness: -6, peak: 1 })).toEqual({ ok: true, written: false });
    expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -11, peak: 0.9 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.levelsChecked).toBeGreaterThan(0));
    expect(measure).not.toHaveBeenCalled();
    closeLibrary();
    initLibrary(join(dir, "dl"));
    expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -11, peak: 0.9 });
    expect(await noteFileLevels("nope", rev, { loudness: -11, peak: 0.9 })).toEqual({ ok: false, written: false });
  });

  it("a measured pair stands in for a loudness the file's tags state without a peak", async () => {
    asDownloaded(ID);
    trackById(ID)!.fileQuality = { ...OPUS_133, loudness: -20 };
    const rev = fileRev(trackById(ID)!)!;
    expect(await noteFileLevels(ID, rev, { loudness: -20.2, peak: 0.3 })).toEqual({ ok: true, written: true });
    expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -20.2, peak: 0.3 });
    expect(await noteFileLevels(ID, rev, { loudness: -6, peak: 1 })).toEqual({ ok: true, written: false });
  });

  it("a loudness measured on a file since replaced or downloaded again is refused", async () => {
    asDownloaded(ID);
    const rev = fileRev(trackById(ID)!)!;
    writeFileSync(join(dir, "dl", `${ID}.opus`), "another encode");
    expect(await noteFileLevels(ID, rev, { loudness: -11, peak: 0.9 })).toEqual({ ok: false, written: false });
    expect(trackById(ID)!.fileQuality).toEqual(OPUS_133);
    expect(await noteFileLevels(ID, fileRev(trackById(ID)!)!, { loudness: -11, peak: 0.9 })).toEqual({ ok: true, written: true });
  });

  it("a file not probed yet is probed for a measured loudness without queueing a measure", async () => {
    startLevelsPass(() => false);
    asDownloaded(ID);
    delete trackById(ID)!.fileQuality;
    const old = { codec: "opus", bitrate: 133, sampleRate: 48000, lossless: false, estimated: false };
    probe.mockResolvedValue(old);
    expect(await noteFileLevels(ID, fileRev(trackById(ID)!)!, { loudness: -11, peak: 0.9 })).toEqual({ ok: true, written: true });
    expect(trackById(ID)!.fileQuality).toEqual({ ...old, loudness: -11, peak: 0.9 });
    await new Promise((r) => setTimeout(r, 300));
    expect(probe).toHaveBeenCalledTimes(1);
    expect(measure).not.toHaveBeenCalled();
  });

  it("probing an older file quality again keeps a loudness the player measured, and its tags win over it", async () => {
    asDownloaded(ID);
    const old = { codec: "opus", bitrate: 133, sampleRate: 48000, lossless: false, estimated: false };
    trackById(ID)!.fileQuality = { ...old, loudness: -11, peak: 0.9 };
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.levelsChecked).toBeGreaterThan(0));
    expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -11, peak: 0.9 });
    expect(measure).not.toHaveBeenCalled();
    closeLibrary();
    initLibrary(join(dir, "dl"));
    Object.assign(trackById(ID)!, { fileQuality: { ...old, loudness: -11, peak: 0.9 }, levelsChecked: undefined });
    probe.mockResolvedValue({ ...OPUS_133, loudness: -12, peak: 0.95 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.levelsChecked).toBeGreaterThan(0));
    expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -12, peak: 0.95 });
    expect(measure).not.toHaveBeenCalled();
  });

  it("a file whose tags state a loudness without a peak is measured once", async () => {
    asDownloaded(ID);
    Object.assign(trackById(ID)!, { fileQuality: { ...OPUS_133, loudness: -20 }, levelsChecked: 1, levelsRev: fileRev(trackById(ID)!) });
    measure.mockResolvedValue({ loudness: -20.3, peak: 0.31 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -20.3, peak: 0.31 }));
    expect(measure).toHaveBeenCalledTimes(1);
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 50));
    expect(measure).toHaveBeenCalledTimes(1);
    closeLibrary();
    initLibrary(join(dir, "dl"));
    expect(trackById(ID)!.peakChecked).toBeGreaterThan(0);
    Object.assign(trackById(ID)!, { fileQuality: { ...OPUS_133, loudness: -20 }, levelsChecked: 1, levelsRev: fileRev(trackById(ID)!),
                                    peakChecked: undefined });
    measure.mockResolvedValue(undefined);
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(2));
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 50));
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it("probing a file again keeps a measured pair over tags that state no peak", async () => {
    asDownloaded(ID);
    const old = { codec: "opus", bitrate: 133, sampleRate: 48000, lossless: false, estimated: false };
    Object.assign(trackById(ID)!, { fileQuality: { ...old, loudness: -20.3, peak: 0.31 } });
    probe.mockResolvedValue({ ...OPUS_133, loudness: -20 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.levelsChecked).toBeGreaterThan(0));
    expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -20.3, peak: 0.31 });
    expect(measure).not.toHaveBeenCalled();
  });

  it("a file without tags is measured once", async () => {
    startLevelsPass(() => false);
    measure.mockResolvedValue({ loudness: -9.3, peak: 0.955 });
    expect(await downloadTrack(ID, clients)).toBe(true);
    await fileQualityOf(trackById(ID)!);
    await fileQualityOf(trackById(ID)!);
    await vi.waitFor(() => expect(trackById(ID)!.fileQuality).toMatchObject({ loudness: -9.3, peak: 0.955 }));
    expect(await fileQualityOf(trackById(ID)!)).toMatchObject({ ...OPUS_133, loudness: -9.3, peak: 0.955 });
    expect(measure).toHaveBeenCalledTimes(1);
    expect(measure).toHaveBeenCalledWith(join(dir, "dl", `${ID}.opus`), expect.any(AbortSignal));
    closeLibrary();
    initLibrary(join(dir, "dl"));
    expect(trackById(ID)!.fileQuality).toMatchObject({ loudness: -9.3, peak: 0.955 });
    await fileQualityOf(trackById(ID)!);
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 50));
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it("a file an older melo put in place is measured, its tag writes are not", async () => {
    asDownloaded(ID);
    measure.mockResolvedValue({ loudness: -9.3, peak: 0.955 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.levelsChecked).toBeGreaterThan(0));
    expect(measure).toHaveBeenCalledTimes(1);
    writeTags.mockImplementationOnce(async (file: string) => { writeFileSync(file, "tagged"); return file; });
    trackById(ID)!.metadata = { artist: "A", cleanTitle: "T" };
    expect(await tagFile(ID)).toBe(true);
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 100));
    expect(measure).toHaveBeenCalledTimes(1);
    writeFileSync(join(dir, "dl", `${ID}.opus`), "another encode, longer");
    delete trackById(ID)!.fileQuality;
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(2), { timeout: 3000 });
  });

  it("a file probed before levels were read is probed again once, and its tags spare the measure", async () => {
    const t = trackById(ID)!;
    writeFileSync(join(dir, "dl", `${ID}.opus`), "x");
    Object.assign(t, { downloaded: true, fileName: `${ID}.opus`,
                       fileQuality: { codec: "opus", bitrate: 133, sampleRate: 48000, lossless: false, estimated: false } });
    probe.mockResolvedValue({ ...OPUS_133, loudness: -12, peak: 0.9 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.fileQuality).toEqual({ ...OPUS_133, loudness: -12, peak: 0.9 }));
    expect(trackById(ID)!.levelsChecked).toBeGreaterThan(0);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(measure).not.toHaveBeenCalled();
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 50));
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("the pass waits while melo is busy, and an ffmpeg that cannot measure stops it for the session", async () => {
    asDownloaded(ID);
    let busy = true;
    measure.mockResolvedValue({ loudness: -14, peak: 1 });
    startLevelsPass(() => busy);
    await new Promise((r) => setTimeout(r, 50));
    expect(measure).not.toHaveBeenCalled();
    busy = false;
    await vi.waitFor(() => expect(trackById(ID)!.fileQuality).toMatchObject({ loudness: -14 }), { timeout: 3000 });

    const other = "dQw4w9WgXcQ";
    addTrack({ id: other, title: "u", channel: "c", duration: 200, thumbnail: "" });
    asDownloaded(other);
    measure.mockClear();
    measure.mockRejectedValue(new LoudnessUnavailable("no ebur128"));
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(trackById(other)!.levelsChecked).toBeUndefined();
    await fileQualityOf(trackById(other)!);
    await new Promise((r) => setTimeout(r, 50));
    expect(measure).toHaveBeenCalledTimes(1);
    const old = "jNQXAC9IVRw";
    addTrack({ id: old, title: "v", channel: "c", duration: 200, thumbnail: "" });
    asDownloaded(old);
    trackById(old)!.fileQuality = { codec: "opus", estimated: false };
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(old)!.fileQuality).toEqual(OPUS_133), { timeout: 3000 });
    expect(trackById(old)!.levelsChecked).toBeUndefined();
    expect(measure).toHaveBeenCalledTimes(1);
  }, 10000);

  it("a measure that ends without its answer is tried again next launch, not this session", async () => {
    asDownloaded(ID);
    measure.mockRejectedValue(new Error("ffmpeg stopped by SIGKILL"));
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(trackById(ID)!.levelsChecked).toBeUndefined();
    await fileQualityOf(trackById(ID)!);
    await new Promise((r) => setTimeout(r, 50));
    expect(measure).toHaveBeenCalledTimes(1);
    closeLibrary();
    initLibrary(join(dir, "dl"));
    asDownloaded(ID);
    measure.mockResolvedValue({ loudness: -11, peak: 0.8 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(trackById(ID)!.fileQuality).toMatchObject({ loudness: -11 }));
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it("nothing is read before the launch pass starts, and a play holds it", async () => {
    asDownloaded(ID);
    measure.mockResolvedValue({ loudness: -11, peak: 0.8 });
    await fileQualityOf(trackById(ID)!);
    await new Promise((r) => setTimeout(r, 50));
    expect(measure).not.toHaveBeenCalled();
    holdBackground(400);
    startLevelsPass(() => false);
    await new Promise((r) => setTimeout(r, 150));
    expect(measure).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });

  it("removing a download ends the measure of its file before the file goes", async () => {
    asDownloaded(ID);
    const file = join(dir, "dl", `${ID}.opus`);
    let existedAtStop: boolean | undefined;
    let signal: AbortSignal | undefined;
    measure.mockImplementation((_f: string, s: AbortSignal) => new Promise((_ok, no) => {
      signal = s;
      s.addEventListener("abort", () => setTimeout(() => { existedAtStop = existsSync(file); no(new Error("ffmpeg stopped")); }, 50));
    }));
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(1));
    expect(await removeAudioDownload(ID)).toBe(true);
    expect(signal!.aborted).toBe(true);
    expect(existedAtStop).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  const heldMeasure = (file: string) => {
    const seen: { existedAtStop?: boolean; signal?: AbortSignal } = {};
    measure.mockImplementationOnce((_f: string, s: AbortSignal) => new Promise((_ok, no) => {
      seen.signal = s;
      s.addEventListener("abort", () => setTimeout(() => { seen.existedAtStop = existsSync(file); no(new Error("ffmpeg stopped")); }, 50));
    }));
    return seen;
  };

  it("removing the track with its file ends the measure of that file first", async () => {
    asDownloaded(ID);
    const file = join(dir, "dl", `${ID}.opus`);
    const seen = heldMeasure(file);
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(1));
    expect(await removeTrack(ID, true)).toBe(true);
    expect(seen.signal!.aborted).toBe(true);
    expect(seen.existedAtStop).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(trackById(ID)).toBeUndefined();
  });

  it("a Replace… that stops a measure has the new file measured, under the same name", async () => {
    asDownloaded(ID);
    heldMeasure(join(dir, "dl", `${ID}.opus`));
    measure.mockResolvedValue({ loudness: -10, peak: 0.7 });
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(1));
    writeFileSync(join(dir, "mine.opus"), "y");
    expect((await replaceFile(ID, join(dir, "mine.opus"))).ok).toBe(true);
    expect(trackById(ID)!.fileName).toBe(`${ID}.opus`);
    await vi.waitFor(() => expect(trackById(ID)!.fileQuality).toMatchObject({ loudness: -10 }), { timeout: 5000 });
    expect(measure).toHaveBeenCalledTimes(2);
  }, 10000);

  it("a Remove download that waited on a measure keeps a file Replace… put there meanwhile", async () => {
    asDownloaded(ID);
    heldMeasure(join(dir, "dl", `${ID}.opus`));
    startLevelsPass(() => false);
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(1));
    writeFileSync(join(dir, "mine.opus"), "y");
    const replaced = replaceFile(ID, join(dir, "mine.opus"));
    const removed = removeAudioDownload(ID);
    expect((await replaced).ok).toBe(true);
    expect(await removed).toBe(false);
    expect(trackById(ID)!.ownFile).toBe(true);
    expect(existsSync(join(dir, "dl", `${ID}.opus`))).toBe(true);
  });

  it("a Replace… and an import record their file's quality", async () => {
    const flac = { codec: "flac", sampleRate: 96000, lossless: true, estimated: false };
    probe.mockResolvedValue(flac);
    writeFileSync(join(dir, "mine.flac"), "x");
    expect((await replaceFile(ID, join(dir, "mine.flac"))).ok).toBe(true);
    await vi.waitFor(() => expect(trackById(ID)!.fileQuality).toEqual(flac));
    const [imp] = importLocalFiles([join(dir, "mine.flac")]);
    await vi.waitFor(() => expect(trackById(imp.id)!.fileQuality).toEqual(flac));
  });

  it.each([".wv", ".aif", ".aiff"])("Replace… takes a %s file", async (ext) => {
    writeFileSync(join(dir, `mine${ext}`), "x");
    expect(await replaceFile(ID, join(dir, `mine${ext}`))).toEqual({ ok: true });
    expect(trackById(ID)!.fileName).toBe(`${ID}${ext}`);
  });

  it("Replace… drops the old file's print and what it taught", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    const s = songStore();
    s.putPrint(`downloaded:${ID}`, { duration: 1, raw: [1], compressed: "x" }, 1);
    s.putPrint(`youtube:${ID}`, { duration: 1, raw: [1], compressed: "x" }, 1);
    s.addKey(`song:${ID}`, { kind: "acoustid", value: "9ff43b6a-4f16-427c-93c2-92307ca505e0", how: "sound", copy: `downloaded:${ID}` });
    s.addKey(`song:${ID}`, { kind: "isrc", value: "GBARL9300135", how: "declared", copy: `youtube:${ID}` });
    s.noteCheck(`downloaded:${ID}`, "acoustid", true, 1);
    writeFileSync(join(dir, "mine.flac"), "x");
    expect((await replaceFile(ID, join(dir, "mine.flac"))).ok).toBe(true);
    expect(s.storedPrint(`downloaded:${ID}`)).toBeUndefined();
    expect(s.checkOf(`downloaded:${ID}`, "acoustid")).toBeUndefined();
    expect(s.keysOfSong(`song:${ID}`).map((k) => k.kind)).toEqual(["isrc"]);
    expect(s.storedPrint(`youtube:${ID}`)).toBeDefined();
  });
});

describe("download log lines", () => {
  let lines: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    answers = [];
    probe.mockReset();
    probe.mockResolvedValue(OPUS_133);
    lines = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    dir = tempDir("melo-dl-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(join(dir, "dl"));
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
  });
  afterEach(() => vi.restoreAllMocks());
  const downloads = () => lines.filter((l) => l.startsWith("[download]"));

  it("a download names its copy and format when it starts, and its file and quality when done", async () => {
    expect(await downloadTrack(ID, clients)).toBe(true);
    expect(downloads()).toEqual([
      `[download] ${ID} audio queued`,
      `[download] ${ID} audio active`,
      `[download] ${ID} audio from youtube:${ID} (YouTube: ${AUDIO_FORMAT})`,
      `[download] ${ID} audio done: ${ID}.opus, Opus 133 kbps`,
    ]);
  });

  it("a refusal says why in one line", async () => {
    writeFileSync(join(dir, "mine.opus"), "x");
    const [imp] = importLocalFiles([join(dir, "mine.opus")]);
    unlinkSync(join(dir, "dl", imp.fileName!));
    closeLibrary();
    initLibrary(join(dir, "dl"));
    lines = [];
    expect(await downloadTrack(imp.id, clients)).toBe(false);
    expect(downloads()).toEqual([
      `[download] ${imp.id} audio queued`,
      `[download] ${imp.id} audio active`,
      `[download] ${imp.id} audio refused: ${IMPORT_MISSING}`,
    ]);
  });

  it("a failure is one line with yt-dlp's words and no stack", async () => {
    answers = [NOT_AVAILABLE, NOT_AVAILABLE, "Video unavailable"];
    expect(await downloadTrack(ID, clients)).toBe(false);
    const end = downloads().at(-1)!;
    expect(end).toMatch(new RegExp(`^\\[download\\] ${ID} audio failed: .*Video unavailable`));
    expect(lines.every((l) => !l.includes("\n") && !/\bat .*\.ts:\d+/.test(l))).toBe(true);
  });

  it("a video download names its copy, height and format, then its file", async () => {
    expect(await downloadVideo(ID, clients, 720, ["vp9"])).toBe(true);
    expect(downloads()).toEqual([
      `[download] ${ID} video queued`,
      `[download] ${ID} video active`,
      `[download] ${ID} audio from youtube:${ID} (YouTube: ${AUDIO_FORMAT})`,
      `[download] ${ID} audio done: ${ID}.opus, Opus 133 kbps`,
      `[download] ${ID} video from youtube:${ID} (YouTube, 720p: ${videoFormat(720, ["vp9"])})`,
      `[download] ${ID} video done: ${ID}.webm`,
    ]);
  });
});
