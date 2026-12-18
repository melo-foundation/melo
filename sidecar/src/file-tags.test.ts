import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setEnv } from "./env";
import { ffmetadata, ffmetaEscape, fileTagsOf, parseFfmetadata, pictureBlock, pictureMime, taggedName, writeFileTags, readFileTags, writeEditedTags,
         probeAudio, probeVideo, measureLoudness, LoudnessUnavailable, lowPriorityCommand, runLowPriority, __setFfmpegForTest, __execRunForTest } from "./file-tags";
import { tempDir } from "./test-temp";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("file tags, as ffmpeg is given them", () => {
  it("escapes ffmetadata and reads it back", () => {
    expect(ffmetaEscape("a=b;c#d" + "\\" + "e")).toBe(["a", "=b", ";c", "#d", "\\e"].join("\\"));
    const text = ffmetadata({ title: "T = é", artist: "A; B", album: "Al", year: 1987 });
    expect(parseFfmetadata(text)).toEqual({ title: "T = é", artist: "A; B", album: "Al", album_artist: "A; B", date: "1987" });
  });

  it("writes the album's own artist, the track and disc, the ISRC and the MusicBrainz recording", () => {
    const tags = fileTagsOf({ title: "x", channel: "y", metadata: { cleanTitle: "Song", artist: "Singer", album: "Hits", albumArtist: "Various Artists",
                                                                    trackNumber: 3, discNumber: 2 } },
                            [{ kind: "isrc", value: "USRC17607839", how: "declared", copy: "" }, { kind: "mbid", value: "m-1", how: "sound", copy: "" },
                             { kind: "isrc", value: "GBXXX0000000", how: "deezer", copy: "" }]);
    expect(parseFfmetadata(ffmetadata(tags))).toEqual({ title: "Song", artist: "Singer", album: "Hits", album_artist: "Various Artists",
      track: "3", disc: "2", isrc: "USRC17607839", musicbrainz_trackid: "m-1" });
  });

  it("puts a JPEG or PNG cover in a FLAC picture block, nothing else", () => {
    expect(pictureMime(JPEG)).toBe("image/jpeg");
    expect(pictureMime(Buffer.from("RIFF....WEBP"))).toBeNull();
    const b = pictureBlock(JPEG, "image/jpeg");
    expect(b.readUInt32BE(0)).toBe(3);
    expect(b.subarray(8, 18).toString()).toBe("image/jpeg");
    expect(b.subarray(b.length - JPEG.length).equals(JPEG)).toBe(true);
  });

  it("turns WebM into .opus and keeps m4a, mp3 and flac; leaves other files alone", () => {
    expect(taggedName("abc.webm")).toBe("abc.opus");
    expect(taggedName("abc.opus")).toBe("abc.opus");
    expect(taggedName("abc.m4a")).toBe("abc.m4a");
    expect(taggedName("abc.mp3")).toBe("abc.mp3");
    expect(taggedName("abc.flac")).toBe("abc.flac");
    expect(taggedName("abc.wav")).toBeNull();
  });
});

describe("probeAudio reads the audio stream", () => {
  const stderrOf = (lines: string[]) => async () => ({ code: 1, stdout: Buffer.alloc(0), stderr: lines.join("\n") });
  afterAll(() => __setFfmpegForTest(null));

  it("probeAudio reads the audio stream", async () => {
    __setFfmpegForTest(stderrOf([
      "Input #0, matroska,webm, from 'a.webm':",
      "  Duration: 00:03:30.02, start: -0.007000, bitrate: 133 kb/s",
      "  Stream #0:0(eng): Audio: opus, 48000 Hz, stereo, fltp",
      "At least one output file must be specified",
    ]));
    expect(await probeAudio("a.webm")).toEqual({ codec: "opus", bitrate: 133, sampleRate: 48000, channels: 2, lossless: false, estimated: false });

    __setFfmpegForTest(stderrOf([
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'b.m4a':",
      "  Duration: 00:03:30.05, start: 0.000000, bitrate: 131 kb/s",
      "  Stream #0:0[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 127 kb/s (default)",
    ]));
    expect(await probeAudio("b.m4a")).toEqual({ codec: "aac", bitrate: 127, sampleRate: 44100, channels: 2, lossless: false, estimated: false });

    __setFfmpegForTest(stderrOf([
      "Input #0, flac, from 'c.flac':",
      "  Duration: 00:03:30.00, start: 0.000000, bitrate: 3021 kb/s",
      "  Stream #0:0: Audio: flac, 96000 Hz, stereo, s32 (24 bit)",
    ]));
    expect(await probeAudio("c.flac")).toMatchObject({ codec: "flac", sampleRate: 96000, lossless: true, estimated: false });

    __setFfmpegForTest(stderrOf(["d.bin: Invalid data found when processing input"]));
    expect(await probeAudio("d.bin")).toBeUndefined();
  });

  it("probeVideo reads the picture's height", async () => {
    __setFfmpegForTest(stderrOf([
      "Input #0, matroska,webm, from 'v.webm':",
      "  Duration: 00:03:30.02, start: 0.000000, bitrate: 2400 kb/s",
      "  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv), 1920x1080, SAR 1:1 DAR 16:9, 25 fps, 25 tbr, 1k tbn (default)",
    ]));
    expect(await probeVideo("v.webm")).toEqual({ codec: "vp9", height: 1080, estimated: false });

    __setFfmpegForTest(stderrOf(["  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1280x720 [SAR 1:1 DAR 16:9], 2500 kb/s"]));
    expect(await probeVideo("m.mp4")).toEqual({ codec: "h264", height: 720, estimated: false });

    __setFfmpegForTest(stderrOf(["  Stream #0:0: Video: h264 (High), yuv420p, 1920x99999"]));
    expect(await probeVideo("w.mp4")).toEqual({ codec: "h264", estimated: false });

    __setFfmpegForTest(stderrOf(["  Stream #0:0: Audio: opus, 48000 Hz, stereo, fltp"]));
    expect(await probeVideo("a.opus")).toBeNull();
    __setFfmpegForTest(stderrOf(["x.mkv: Invalid data found when processing input"]));
    expect(await probeVideo("x.mkv")).toBeNull();
    __setFfmpegForTest(async () => ({ code: 1, stdout: Buffer.alloc(0), stderr: "", failure: "could not start: ENOENT" }));
    expect(await probeVideo("v.webm")).toBeUndefined();
    __setFfmpegForTest(async () => { throw new Error("gone"); });
    expect(await probeVideo("v.webm")).toBeUndefined();

    __setFfmpegForTest(stderrOf([
      "  Stream #0:0: Video: mjpeg (Baseline), yuvj420p(pc, bt470bg/unknown/unknown), 600x600 [SAR 1:1 DAR 1:1], 90k tbr, 90k tbn (attached pic)",
      "  Stream #0:1: Video: av1 (libdav1d) (Main), yuv420p(tv, bt709), 3840x2160, 24 fps",
    ]));
    expect(await probeVideo("c.mkv")).toEqual({ codec: "av1", height: 2160, estimated: false });
    __setFfmpegForTest(stderrOf(["  Stream #0:1: Video: png, rgb24(pc), 500x500, 90k tbr (attached pic)"]));
    expect(await probeVideo("a.m4a")).toBeNull();
  });

  it("probeAudio names ALAC lossless", async () => {
    __setFfmpegForTest(stderrOf([
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'f.m4a':",
      "  Duration: 00:03:30.00, start: 0.000000, bitrate: 2116 kb/s",
      "  Stream #0:0[0x1](und): Audio: alac (alac / 0x63616C61), 44100 Hz, stereo, s32p (24 bit), 2115 kb/s (default)",
    ]));
    expect(await probeAudio("f.m4a")).toMatchObject({ codec: "alac", sampleRate: 44100, channels: 2, lossless: true, bitDepth: 24 });
  });

  it("reads ISRC and recording id tags", async () => {
    const meta = (lines: string[]) => async (args: string[]) =>
      ({ code: 0, stdout: Buffer.from(args.includes("ffmetadata") ? [";FFMETADATA1", ...lines].join("\n") + "\n" : ""), stderr: "" });
    const uuid = "8f3471b5-7e6a-48da-86a9-c1c07a0f47ae";
    __setFfmpegForTest(meta(["title=Song", "TSRC=GBARL9300135", `MusicBrainz Track Id=${uuid.toUpperCase()}`]));
    expect(await readFileTags("a.mp3")).toMatchObject({ title: "Song", isrc: "GBARL9300135", mbid: uuid });
    __setFfmpegForTest(meta(["ISRC=GB-ARL-93-00135", `MUSICBRAINZ_TRACKID=${uuid}`]));
    expect(await readFileTags("a.opus")).toMatchObject({ isrc: "GBARL9300135", mbid: uuid });
    __setFfmpegForTest(meta(["ISRC=not an isrc", "MUSICBRAINZ_TRACKID=12345"]));
    const r = await readFileTags("b.opus");
    expect(r.isrc).toBeUndefined();
    expect(r.mbid).toBeUndefined();
  });

  it("reads sort tags as each writer spells them", async () => {
    const meta = (lines: string[]) => async (args: string[]) =>
      ({ code: 0, stdout: Buffer.from(args.includes("ffmetadata") ? [";FFMETADATA1", ...lines].join("\n") + "\n" : ""), stderr: "" });
    __setFfmpegForTest(meta(["title=T", "TITLESORT=\u3088\u308b\u306b\u304b\u3051\u308b", "ARTISTSORT=Yoasobi", "ALBUMSORT=Book, The"]));
    expect((await readFileTags("a.flac")).sort).toEqual({ title: "\u3088\u308b\u306b\u304b\u3051\u308b", artist: "Yoasobi", album: "Book, The" });
    __setFfmpegForTest(meta(["sort_name=N", "sort_artist=A", "sort_album=L"]));
    expect((await readFileTags("a.m4a")).sort).toEqual({ title: "N", artist: "A", album: "L" });
    __setFfmpegForTest(meta(["title-sort=N", "artist-sort=A"]));
    expect((await readFileTags("a.mp3")).sort).toEqual({ title: "N", artist: "A" });
    __setFfmpegForTest(meta(["title=T"]));
    expect((await readFileTags("b.mp3")).sort).toBeUndefined();
  });

  it("a tag that reads like a stream line is not the stream", async () => {
    __setFfmpegForTest(stderrOf([
      "Input #0, flac, from 'e.flac':",
      "  Metadata:",
      "    comment         : Stream #0:0: Audio: mp3, 8000 Hz, mono, fltp, 64 kb/s",
      "    description     : Duration: 00:00:01.00, start: 0.000000, bitrate: 8 kb/s",
      "  Duration: 00:03:30.00, start: 0.000000, bitrate: 3021 kb/s",
      "  Stream #0:0: Audio: flac, 96000 Hz, stereo, s32 (24 bit)",
    ]));
    expect(await probeAudio("e.flac")).toEqual({ codec: "flac", bitrate: 3021, sampleRate: 96000, channels: 2, bitDepth: 24, lossless: true, estimated: false });
  });

  it("probeAudio reads channels and bit depth", async () => {
    __setFfmpegForTest(stderrOf([
      "Input #0, flac, from 'c.flac':",
      "  Duration: 00:03:30.00, start: 0.000000, bitrate: 3021 kb/s",
      "  Stream #0:0: Audio: flac, 96000 Hz, stereo, s32 (24 bit)",
    ]));
    expect(await probeAudio("c.flac")).toMatchObject({ channels: 2, bitDepth: 24 });

    __setFfmpegForTest(stderrOf([
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'b.m4a':",
      "  Duration: 00:03:30.05, start: 0.000000, bitrate: 131 kb/s",
      "  Stream #0:0[0x1](und): Audio: aac (LC), 44100 Hz, 5.1, fltp",
    ]));
    const aac = await probeAudio("b.m4a");
    expect(aac).toMatchObject({ channels: 6 });
    expect(aac).not.toHaveProperty("bitDepth");

    __setFfmpegForTest(stderrOf([
      "Input #0, wav, from 'w.wav':",
      "  Duration: 00:03:30.00, bitrate: 1411 kb/s",
      "  Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, mono, s16, 705 kb/s",
    ]));
    expect(await probeAudio("w.wav")).toMatchObject({ channels: 1, bitDepth: 16 });

    __setFfmpegForTest(stderrOf([
      "Input #0, flac, from 'f.flac':",
      "  Duration: 00:03:30.00, bitrate: 3021 kb/s",
      "  Stream #0:0: Audio: flac, 48000 Hz, 3 channels, s32",
    ]));
    expect(await probeAudio("f.flac")).toMatchObject({ channels: 3, bitDepth: 32 });
  });

  it("probeAudio counts the channels of every layout ffmpeg names", async () => {
    const lines: [string, number][] = [
      ["flac, 44100 Hz, quad, s16", 4],
      ["flac, 44100 Hz, 5.0, s16", 5],
      ["flac, 44100 Hz, 2.1, s16", 3],
      ["flac, 44100 Hz, 3.0, s16", 3],
      ["flac, 44100 Hz, 5.1.2, s16", 8],
      ["flac, 44100 Hz, hexagonal, s16", 6],
      ["flac, 44100 Hz, octagonal, s16", 8],
      ["flac, 44100 Hz, 3 channels (FL+FR+TFL), s16", 3],
      ["pcm_s24le, 44100 Hz, 22.2, s32 (24 bit), 25401 kb/s", 24],
      ["pcm_s24le, 44100 Hz, 7.1.4, s32 (24 bit), 12700 kb/s", 12],
      ["pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, 5.1(side), s16, 4233 kb/s", 6],
      ["pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, 7.1(wide), s16, 5644 kb/s", 8],
      ["pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, cube, s16, 5644 kb/s", 8],
    ];
    for (const [line, channels] of lines) {
      __setFfmpegForTest(stderrOf([`  Stream #0:0: Audio: ${line}`]));
      expect((await probeAudio("x"))?.channels, line).toBe(channels);
    }
    __setFfmpegForTest(stderrOf(["  Stream #0:0: Audio: flac, 0 channels"]));
    expect(await probeAudio("x")).not.toHaveProperty("channels");
  });

  it("a malformed gain is dropped, not cut short", async () => {
    __setFfmpegForTest(stderrOf([
      "Input #0, flac, from 'j.flac':",
      "  Metadata:",
      "    REPLAYGAIN_TRACK_GAIN: -7,89 dB",
      "    REPLAYGAIN_TRACK_PEAK: 0,988",
      "    REPLAYGAIN_ALBUM_GAIN: -6.5",
      "  Stream #0:0: Audio: flac, 44100 Hz, stereo, s16",
    ]));
    const q = await probeAudio("j.flac");
    expect(q).not.toHaveProperty("loudness");
    expect(q).not.toHaveProperty("peak");
    expect(q!.albumLoudness).toBeCloseTo(-11.5, 5);
  });

  it("probeAudio reads ReplayGain and R128 tags", async () => {
    __setFfmpegForTest(stderrOf([
      "Input #0, flac, from 'g.flac':",
      "  Metadata:",
      "    REPLAYGAIN_TRACK_GAIN: -7.89 dB",
      "    REPLAYGAIN_TRACK_PEAK: 0.988",
      "    REPLAYGAIN_ALBUM_GAIN: -8.50 dB",
      "    REPLAYGAIN_ALBUM_PEAK: 1.000000",
      "  Duration: 00:03:30.00, start: 0.000000, bitrate: 1021 kb/s",
      "  Stream #0:0: Audio: flac, 44100 Hz, stereo, s16",
    ]));
    const rg = await probeAudio("g.flac");
    expect(rg!.loudness).toBeCloseTo(-10.11, 5);
    expect(rg!.peak).toBe(0.988);
    expect(rg!.albumLoudness).toBeCloseTo(-9.5, 5);
    expect(rg!.albumPeak).toBe(1);

    __setFfmpegForTest(stderrOf([
      "Input #0, ogg, from 'h.opus':",
      "  Duration: 00:03:30.00, start: 0.000000, bitrate: 128 kb/s",
      "  Stream #0:0: Audio: opus, 48000 Hz, stereo, fltp",
      "    Metadata:",
      "      R128_TRACK_GAIN : -2048",
      "      R128_ALBUM_GAIN : 256",
    ]));
    const r128 = await probeAudio("h.opus");
    expect(r128).toMatchObject({ loudness: -15, albumLoudness: -24 });
    expect(r128).not.toHaveProperty("peak");

    __setFfmpegForTest(stderrOf([
      "Input #0, flac, from 'i.flac':",
      "  Metadata:",
      "    REPLAYGAIN_TRACK_GAIN: loud",
      "  Duration: 00:03:30.00, start: 0.000000, bitrate: 1021 kb/s",
      "  Stream #0:0: Audio: flac, 44100 Hz, stereo, s16",
    ]));
    expect(await probeAudio("i.flac")).not.toHaveProperty("loudness");
  });
});

describe("measureLoudness", () => {
  afterAll(() => __setFfmpegForTest(null));
  const SUMMARY = [
    "  Stream #0:0: Audio: opus, 48000 Hz, stereo, fltp",
    "[Parsed_ebur128_0 @ 0x55d0] Summary:",
    "",
    "  Integrated loudness:",
    "    I:          -9.3 LUFS",
    "    Threshold: -19.4 LUFS",
    "",
    "  Loudness range:",
    "    LRA:         4.1 LU",
    "    Threshold: -29.4 LUFS",
    "    LRA low:   -12.8 LUFS",
    "    LRA high:   -8.7 LUFS",
    "",
    "  Sample peak:",
    "    Peak:       -0.4 dBFS",
  ];

  it("measureLoudness reads the summary", async () => {
    let args: string[] = [];
    __setFfmpegForTest(async (a) => { args = a; return { code: 0, stdout: Buffer.alloc(0), stderr: SUMMARY.join("\n") }; });
    const m = await measureLoudness("a.opus");
    expect(m!.loudness).toBe(-9.3);
    expect(m!.peak).toBeCloseTo(0.955, 3);
    expect(args.slice(args.indexOf("-i"), args.indexOf("-i") + 6))
      .toEqual(["-i", "a.opus", "-map", "0:a:0", "-filter:a", "ebur128=peak=sample:dualmono=true:framelog=quiet"]);
    expect(args.slice(-3)).toEqual(["-f", "null", "-"]);
  });

  it("a window is measured alone, with how far into the file the run reached", async () => {
    let args: string[] = [];
    __setFfmpegForTest(async (a) => { args = a; return { code: 0, stdout: Buffer.alloc(0),
                                                         stderr: ["out_time_us=45000000", ...SUMMARY, "out_time_us=90000000", "progress=end"].join("\n") }; });
    const m = await measureLoudness("a.head", undefined, { from: 30, to: 90 });
    expect(m).toMatchObject({ loudness: -9.3, until: 90 });
    expect(args[args.indexOf("-filter:a") + 1]).toBe("atrim=30:90,ebur128=peak=sample:dualmono=true:framelog=quiet");
    __setFfmpegForTest(async () => ({ code: 0, stdout: Buffer.alloc(0), stderr: SUMMARY.join("\n") }));
    expect(await measureLoudness("a.opus")).not.toHaveProperty("until");
  });

  const run = (r: { code: number; stderr: string; failure?: string }) => async () => ({ stdout: Buffer.alloc(0), ...r });

  it("a file that ends cleanly or names its own fault measures nothing", async () => {
    __setFfmpegForTest(run({ code: 1, stderr: "a.opus: Invalid data found when processing input" }));
    expect(await measureLoudness("a.opus")).toBeUndefined();
    __setFfmpegForTest(run({ code: 1, stderr: "Stream map '0:a:0' matches no streams." }));
    expect(await measureLoudness("v.mkv")).toBeUndefined();
    __setFfmpegForTest(run({ code: 0, stderr: SUMMARY.join("\n").replace("-9.3 LUFS", "-70.0 LUFS").replace("-0.4 dBFS", "-inf dBFS") }));
    expect(await measureLoudness("s.flac")).toBeUndefined();
    __setFfmpegForTest(run({ code: 0, stderr: SUMMARY.join("\n").replace("-9.3 LUFS", "-70.0 LUFS") }));
    expect(await measureLoudness("q.flac")).toBeUndefined();
  });

  it("a run that ends without its answer is a refusal", async () => {
    __setFfmpegForTest(run({ code: 1, stderr: "[AVFormatContext @ 0x1] Requested output format 'null' is not known." }));
    await expect(measureLoudness("a.opus")).rejects.toBeInstanceOf(LoudnessUnavailable);
    __setFfmpegForTest(run({ code: 1, stderr: "[AVFilterGraph @ 0x1] No such filter: 'ebur128'" }));
    await expect(measureLoudness("a.opus")).rejects.toBeInstanceOf(LoudnessUnavailable);
    __setFfmpegForTest(run({ code: 1, stderr: "", failure: "timed out" }));
    await expect(measureLoudness("a.opus")).rejects.toThrow(/timed out/);
    __setFfmpegForTest(run({ code: 1, stderr: "", failure: "stopped by SIGKILL" }));
    await expect(measureLoudness("a.opus")).rejects.toThrow(/SIGKILL/);
    __setFfmpegForTest(run({ code: 1, stderr: "", failure: "could not start: EMFILE" }));
    await expect(measureLoudness("a.opus")).rejects.toThrow(/EMFILE/);
    __setFfmpegForTest(run({ code: 139, stderr: "  Stream #0:0: Audio: opus, 48000 Hz, stereo" }));
    await expect(measureLoudness("a.opus")).rejects.toThrow(/139/);
  });

  it("execFfmpeg names how a run failed", async () => {
    const r = await __execRunForTest("/nonexistent/ffmpeg", ["-version"], {});
    expect(r.failure).toMatch(/could not start: ENOENT/);
    const big = await __execRunForTest(process.execPath, ["-e", "process.stdout.write('y'.repeat(200000))"], { maxBuffer: 1000 });
    expect(big.failure).toBe("wrote more than the limit");
  });

  it("runs at the lowest CPU and I/O priority where ionice exists", () => {
    expect(lowPriorityCommand("/x/ffmpeg", ["-i", "a"], "linux", "/usr/bin/ionice"))
      .toEqual(["/usr/bin/ionice", ["-t", "-c3", "/x/ffmpeg", "-i", "a"]]);
    expect(lowPriorityCommand("/x/ffmpeg", ["-i", "a"], "linux", null)).toEqual(["/x/ffmpeg", ["-i", "a"]]);
    expect(lowPriorityCommand("C:/x/ffmpeg.exe", ["-i", "a"], "win32", null)).toEqual(["C:/x/ffmpeg.exe", ["-i", "a"]]);
  });
});

describe.skipIf(process.platform !== "linux")("ionice", () => {
  const dir = tempDir("melo-ionice-");
  const log = join(dir, "calls");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fake = (name: string, takesT: boolean) => {
    const p = join(dir, name);
    writeFileSync(p, `#!/bin/sh\necho "$*" >> ${log}\n` + (takesT
      ? `shift 2\nexec "$@"\n`
      : `[ "$1" = "-t" ] && { echo "ionice: invalid option -- 't'" >&2; echo "BusyBox v1.36.1 multi-call binary." >&2; exit 1; }\nshift\nexec "$@"\n`),
      { mode: 0o755 });
    return p;
  };
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0);
  const sh = (script: string): [string, string[]] => ["/bin/sh", ["-c", script]];

  it("an ionice that refuses -t runs ffmpeg without it, then and from then on", async () => {
    writeFileSync(log, "");
    const busybox = fake("busybox-ionice", false);
    const first = await runLowPriority(...sh("echo ran"), {}, busybox);
    expect(first).toMatchObject({ code: 0 });
    expect(first.stdout.toString()).toBe("ran\n");
    expect(calls()).toBe(1);
    const again = await runLowPriority(...sh("echo ran"), {}, busybox);
    expect(again.stdout.toString()).toBe("ran\n");
    expect(calls()).toBe(1);
  });

  it("an ionice that takes -t runs ffmpeg through it, and ffmpeg's own failure is not run again", async () => {
    writeFileSync(log, "");
    const utilLinux = fake("ionice", true);
    expect((await runLowPriority(...sh("echo ran"), {}, utilLinux)).stdout.toString()).toBe("ran\n");
    expect(calls()).toBe(1);
    const bad = await runLowPriority(...sh("echo 'Unrecognized option' >&2; exit 1"), {}, utilLinux);
    expect(bad.code).toBe(1);
    expect(calls()).toBe(2);
  });
});

let haveFfmpeg = false;
try { execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { stdio: "pipe" }).toString().includes("libopus") && (haveFfmpeg = true); } catch { }
let haveMp3 = false;
try { haveMp3 = haveFfmpeg && execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { stdio: "pipe" }).toString().includes("libmp3lame"); } catch { }

describe.skipIf(!haveFfmpeg)("file tags through ffmpeg", () => {
  const dir = tempDir("melo-tags-");
  const cover = join(dir, "c.jpg");
  beforeAll(() => {
    const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a], { stdio: "pipe" });
    ff("-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "libopus", join(dir, "a.webm"));
    ff("-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "aac", join(dir, "b.m4a"));
    ff("-f", "lavfi", "-i", "color=red:s=32x32:d=1", "-frames:v", "1", cover);
  });
  const tags = { title: "Never Gonna Give You Up", artist: "Rick Astley", album: "Whenever You Need Somebody", year: 1987 };

  it("moves WebM's Opus into .opus by stream copy, with tags and cover", async () => {
    const out = await writeFileTags(join(dir, "a.webm"), tags, cover);
    expect(out).toBe(join(dir, "a.opus"));
    expect(existsSync(join(dir, "a.webm"))).toBe(false);
    const codec = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name", "-of", "csv=p=0", out!]).toString().trim();
    expect(codec).toBe("opus");
    expect(await readFileTags(out!)).toMatchObject({ ...tags, duration: 2, cover: { ext: "jpg" } });
  });

  it("replaces an .opus file's tags on the next write", async () => {
    const out = await writeFileTags(join(dir, "a.opus"), { title: "Second", artist: "Other" }, cover);
    expect(await readFileTags(out!)).toMatchObject({ title: "Second", artist: "Other" });
    expect((await readFileTags(out!)).album).toBeUndefined();
  });

  it("writes MP4 atoms and a cover into m4a", async () => {
    const out = await writeFileTags(join(dir, "b.m4a"), tags, cover);
    expect(out).toBe(join(dir, "b.m4a"));
    expect(await readFileTags(out!)).toMatchObject({ ...tags, cover: { ext: "jpg" } });
  });

  it.skipIf(!haveMp3)("writes ID3 tags and a cover into mp3", async () => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "libmp3lame", join(dir, "d.mp3")]);
    const out = await writeFileTags(join(dir, "d.mp3"), tags, cover);
    expect(out).toBe(join(dir, "d.mp3"));
    expect(await readFileTags(out!)).toMatchObject({ ...tags, cover: { ext: "jpg" } });
  });

  it("probes a real file's codec and sample rate", async () => {
    expect(await probeAudio(join(dir, "b.m4a"))).toMatchObject({ codec: "aac", sampleRate: 44100, lossless: false, estimated: false });
    expect((await probeAudio(join(dir, "b.m4a")))!.bitrate).toBeGreaterThan(0);
    expect(await probeAudio(join(dir, "none.m4a"))).toBeUndefined();
  });

  it("measures a real file's loudness and peak", async () => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=1000:d=5", "-c:a", "flac", join(dir, "e.flac")]);
    const m = await measureLoudness(join(dir, "e.flac"));
    expect(m!.peak).toBeCloseTo(0.125, 2);
    expect(m!.loudness).toBeGreaterThan(-25);
    expect(m!.loudness).toBeLessThan(-15);
  });

  it("reads a file's track and disc number and its album artist", async () => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=1", "-c:a", "flac",
                            "-metadata", "album=Hits", "-metadata", "album_artist=Queen", "-metadata", "artist=Freddie",
                            "-metadata", "track=3/12", "-metadata", "disc=2/2", join(dir, "n.flac")]);
    expect(await readFileTags(join(dir, "n.flac"))).toMatchObject({ album: "Hits", artist: "Freddie", albumArtist: "Queen",
                                                                    track: 3, disc: 2 });
    expect((await readFileTags(join(dir, "e.flac"))).track).toBeUndefined();
    let place: unknown;
    await probeAudio(join(dir, "n.flac"), (p) => { place = p; });
    expect(place).toEqual({ track: 3, disc: 2, albumArtist: "Queen" });
  });

  const ripped = (name: string) => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "flac", "-sample_fmt", "s32",
                            "-metadata", "title=Old", "-metadata", "artist=Old Artist", "-metadata", "album_artist=Various Artists",
                            "-metadata", "track=3/12", "-metadata", "date=1987-07-27", "-metadata", "isrc=GBARL9300135",
                            "-metadata", "REPLAYGAIN_TRACK_GAIN=-6.5 dB", join(dir, name)]);
    return join(dir, name);
  };
  const pcm = (f: string) => execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a:0", "-c:a", "pcm_s32le", "-f", "md5", "-"]).toString();

  it("writes Vorbis comments and a front-cover picture into FLAC, and leaves its audio and other tags as they were", async () => {
    const f = ripped("r.flac"), before = pcm(f);
    const out = await writeFileTags(f, tags, cover);
    expect(out).toBe(f);
    expect(pcm(f)).toBe(before);
    expect(await readFileTags(f)).toMatchObject({ ...tags, albumArtist: "Various Artists", track: 3, isrc: "GBARL9300135",
                                                  cover: { ext: "jpg" } });
    const probe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name:stream_disposition=attached_pic:stream_tags=comment",
                                           "-show_entries", "format_tags=date,REPLAYGAIN_TRACK_GAIN", "-of", "json", f]).toString();
    const j = JSON.parse(probe);
    expect(j.streams.map((x: any) => [x.codec_name, x.disposition?.attached_pic, x.tags?.comment])).toEqual(
      [["flac", 0, undefined], ["mjpeg", 1, "Cover (front)"]]);
    expect(j.format.tags).toMatchObject({ date: "1987-07-27", REPLAYGAIN_TRACK_GAIN: "-6.5 dB" });
    await writeFileTags(f, { title: "Again" });
    expect(await readFileTags(f)).toMatchObject({ title: "Again", artist: tags.artist, cover: { ext: "jpg" } });
    expect(pcm(f)).toBe(before);
  });

  it("leaves a FLAC untouched when the rewritten copy's audio differs or does not decode", async () => {
    const f = ripped("s.flac"), bytes = readFileSync(f);
    for (const spoil of ["other audio", "garbage"]) {
      __setFfmpegForTest(async (args) => {
        const r = await __execRunForTest("ffmpeg", ["-hide_banner", "-nostdin", ...args], {});
        const out = args.at(-1)!;
        if (args.includes("-f") && args[args.indexOf("-f") + 1] === "flac" && existsSync(out)) {
          if (spoil === "garbage") writeFileSync(out, Buffer.concat([readFileSync(out).subarray(0, 200), Buffer.alloc(4000, 7)]));
          else execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=880:d=2", "-c:a", "flac", "-f", "flac", out]);
        }
        return r;
      });
      try {
        expect(await writeFileTags(f, tags, cover), spoil).toBeNull();
      } finally { __setFfmpegForTest(null); }
      expect(readFileSync(f).equals(bytes), spoil).toBe(true);
      expect(readdirSync(dir).filter((n) => n.startsWith("s.flac") && n !== "s.flac"), spoil).toEqual([]);
    }
  });

  it("writes no cover it cannot carry, and still tags", async () => {
    writeFileSync(join(dir, "c.webp"), Buffer.from("RIFF0000WEBPVP8 "));
    const out = await writeFileTags(join(dir, "b.m4a"), { ...tags, title: "Other" }, join(dir, "c.webp"));
    expect((await readFileTags(out!)).title).toBe("Other");
  });

  const imported = (name: string, codec: string[]) => {
    const f = join(dir, name), art = name.endsWith(".opus") ? [] : ["-i", cover, "-map", "0:a", "-map", "1:v", "-disposition:v:0", "attached_pic"];
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=2", ...art, ...codec,
                            "-metadata", "title=Old", "-metadata", "artist=Old Artist", "-metadata", "album=Old Album",
                            "-metadata", "album_artist=Various Artists", "-metadata", "track=3/12", "-metadata", "genre=Pop",
                            ...(name.endsWith(".opus") ? ["-metadata:s:a:0", "title=Old", "-metadata:s:a:0", "artist=Old Artist",
                                                          "-metadata:s:a:0", "album=Old Album", "-metadata:s:a:0", "album_artist=Various Artists",
                                                          "-metadata:s:a:0", "track=3/12", "-metadata:s:a:0", "genre=Pop"] : []), f]);
    return f;
  };

  it.each([
    ["i.flac", ["-c:a", "flac"]],
    ["i.m4a", ["-c:a", "aac", "-c:v", "mjpeg"]],
    ["i.opus", ["-c:a", "libopus"]],
    ["i.mp3", ["-c:a", "libmp3lame", "-c:v", "mjpeg"]],
  ])("writes only the given fields into an imported %s, in place, keeping its audio, other tags and cover", async (name, codec) => {
    const f = imported(name, codec), before = pcm(f), hadCover = (await readFileTags(f)).cover?.ext;
    expect(await writeEditedTags(f, { album: "Mine", genre: null })).toBe("written");
    expect(pcm(f)).toBe(before);
    const now = await readFileTags(f);
    expect(now).toMatchObject({ title: "Old", artist: "Old Artist", album: "Mine", albumArtist: "Various Artists", track: 3 });
    expect(now.genre).toBeUndefined();
    expect(now.cover?.ext).toBe(hadCover);
    expect(readdirSync(dir).filter((n) => n.startsWith(name) && n !== name)).toEqual([]);
    expect(await writeEditedTags(f, { album: "Mine" })).toBe("unchanged");
  });

  it("leaves an imported file untouched when the rewritten copy's audio differs, and a format it cannot write", async () => {
    const f = imported("j.m4a", ["-c:a", "aac", "-c:v", "mjpeg"]), bytes = readFileSync(f);
    __setFfmpegForTest(async (args) => {
      const r = await __execRunForTest("ffmpeg", ["-hide_banner", "-nostdin", ...args], {});
      const out = args.at(-1)!;
      if (out.endsWith(".tagging") && existsSync(out))
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=880:d=2", "-c:a", "aac", "-f", "ipod", out]);
      return r;
    });
    try {
      expect(await writeEditedTags(f, { album: "Mine" })).toBe("failed");
    } finally { __setFfmpegForTest(null); }
    expect(readFileSync(f).equals(bytes)).toBe(true);
    expect(readdirSync(dir).filter((n) => n.startsWith("j.m4a") && n !== "j.m4a")).toEqual([]);
    writeFileSync(join(dir, "k.wav"), "x");
    expect(await writeEditedTags(join(dir, "k.wav"), { album: "Mine" })).toBe("unsupported");
    expect(readFileSync(join(dir, "k.wav"), "utf8")).toBe("x");
  });
});

const MELO_FFMPEG = process.env.MELO_TEST_FFMPEG || fileURLToPath(new URL("../../vendor/ffmpeg/bin/ffmpeg", import.meta.url));
let haveLossless = false;
try {
  const enc = execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { stdio: "pipe" }).toString();
  haveLossless = ["alac", "wavpack", "pcm_s24be", "pcm_s32be", "pcm_f32be", "pcm_f64be", "pcm_s8"].every((e) => new RegExp(`\\s${e}\\s`).test(enc));
} catch { }

describe.skipIf(!haveLossless || !existsSync(MELO_FFMPEG))("melo's ffmpeg reads ALAC, WavPack and AIFF", () => {
  let dir = "";
  beforeAll(() => {
    dir = tempDir("melo-lossless-");
    const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=1000:d=3", ...a], { stdio: "pipe" });
    ff("-c:a", "alac", "-sample_fmt", "s32p", join(dir, "a.m4a"));
    ff("-c:a", "wavpack", join(dir, "w.wv"));
    ff("-c:a", "pcm_s16be", join(dir, "s16.aiff"));
    ff("-c:a", "pcm_s24be", join(dir, "s24.aiff"));
    ff("-c:a", "pcm_s32be", join(dir, "s32.aiff"));
    ff("-c:a", "pcm_f32be", join(dir, "f32.aiff"));
    ff("-c:a", "pcm_f64be", join(dir, "f64.aiff"));
    ff("-c:a", "pcm_s8", join(dir, "s8.aiff"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: MELO_FFMPEG, osPrefersDark: true, appVersion: "test" });
  });
  afterAll(() => {
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: "", osPrefersDark: true, appVersion: "test" });
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["a.m4a", "alac", 24],
    ["w.wv", "wavpack", 16],
    ["s16.aiff", "pcm_s16be", 16],
    ["s24.aiff", "pcm_s24be", 24],
    ["s32.aiff", "pcm_s32be", 32],
    ["f32.aiff", "pcm_f32be", undefined],
    ["f64.aiff", "pcm_f64be", undefined],
    ["s8.aiff", "pcm_s8", 8],
  ])("%s: %s, lossless, its bit depth and loudness", async (file, codec, bitDepth) => {
    const q = await probeAudio(join(dir, file));
    expect(q).toMatchObject({ codec, sampleRate: 44100, lossless: true });
    expect(q!.bitDepth).toBe(bitDepth);
    const m = await measureLoudness(join(dir, file));
    expect(m!.peak).toBeCloseTo(0.125, 2);
  });
});
