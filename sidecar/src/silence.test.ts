import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "fs";
import { execFileSync } from "child_process";
import http from "node:http";
import { createCipheriv } from "node:crypto";
import { join } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { setEnv } from "./env";
import { detectSilence, setRemoteScanDelayForTest } from "./silence";
import { shutdownYtdlp } from "./ytdlp-proc";
import { noteStreamType, setHlsPublicCheckForTest } from "./hls";
import { tempDir } from "./test-temp";

const FFMPEG = process.env.MELO_TEST_FFMPEG || fileURLToPath(new URL("../../vendor/ffmpeg/bin/ffmpeg", import.meta.url));
const SYSTEM_FFMPEG = (() => { try { execFileSync("ffmpeg", ["-version"]); return "ffmpeg"; } catch { return ""; } })();

function wav(path: string, sections = [{ amp: 0, s: 3 }, { amp: 0.5, s: 5 }, { amp: 0, s: 3 }]): void {
  const rate = 48000;
  const secs = sections.map((x) => ({ amp: x.amp, n: x.s * rate }));
  const n = secs.reduce((a, s) => a + s.n, 0);
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  let i = 0;
  for (const s of secs)
    for (let k = 0; k < s.n; k++, i++)
      b.writeInt16LE(Math.round(s.amp * 32767 * Math.sin((2 * Math.PI * 440 * k) / rate)), 44 + i * 2);
  writeFileSync(path, b);
}

const quietly = async <T>(f: () => Promise<T>): Promise<T> => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try { return await f(); } finally { log.mockRestore(); }
};

describe.skipIf(!existsSync(FFMPEG))("silence scan with melo's ffmpeg", () => {
  let file = "";
  let silent = "";
  beforeAll(() => {
    const dir = tempDir("melo-silence-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: FFMPEG,
             osPrefersDark: true, appVersion: "test" });
    file = join(dir, "t.wav");
    wav(file);
    silent = join(dir, "silent.wav");
    wav(silent, [{ amp: 0, s: 5 }]);
  });

  it("finds the silence at both ends", async () => {
    const r = await detectSilence(file, 11, -40, 5, 5);
    expect(r.skipStart).toBeCloseTo(3, 1);
    expect(r.skipEnd).toBeCloseTo(8, 1);
  });

  it("an unknown length leaves the end unknown, never before the start", async () => {
    const r = await quietly(() => detectSilence(file, 0, -40, 5, 5));
    expect(r.skipStart).toBeCloseTo(3, 1);
    expect(r.skipEnd).toBe(0);
    expect((await quietly(() => detectSilence(file, 2, -40, 5, 5))).skipEnd).toBe(0);
  });

  it("a quiet scan logs nothing", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect((await detectSilence(file, 11, -40, 5, 5, undefined, { quiet: true })).skipEnd).toBeCloseTo(8, 1);
      expect(log).not.toHaveBeenCalled();
    } finally { log.mockRestore(); }
  });

  it("skips nothing in a track with nothing audible", async () => {
    const r = await detectSilence(silent, 5, -40, 15, 15);
    expect(r.skipStart).toBe(0);
    expect(r.skipEnd).toBe(5);
  });

  it("scans a file:// URL whose path needs escaping", async () => {
    const dir = join(tempDir("melo-silence-url-"), "Music folder #1");
    mkdirSync(dir);
    const spaced = join(dir, "01 Ünder 100%.wav");
    wav(spaced);
    const { r, lines } = await quiet(() => detectSilence(pathToFileURL(spaced).href, 11, -40, 5, 5, "folder:url-1"));
    expect(lines.filter((l) => !l.startsWith("[silence] folder:url-1: skipStart"))).toEqual([]);
    expect(r.skipStart).toBeCloseTo(3, 1);
    expect(r.skipEnd).toBeCloseTo(8, 1);
  });

  it("scans a file served on the loopback with byte ranges", async () => {
    const body = readFileSync(file);
    const server = http.createServer((req, res) => {
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      const from = m ? Number(m[1]) : 0, to = m && m[2] ? Number(m[2]) : body.length - 1;
      res.writeHead(m ? 206 : 200, { "content-type": "audio/wav", "accept-ranges": "bytes", "content-length": to - from + 1,
                                     ...(m ? { "content-range": `bytes ${from}-${to}/${body.length}` } : {}) });
      res.end(req.method === "HEAD" ? undefined : body.subarray(from, to + 1));
    });
    const port = await new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
    setRemoteScanDelayForTest(0);
    try {
      const { r, lines } = await quiet(() => detectSilence(`http://127.0.0.1:${port}/a1b2/Music%20folder/t.wav`, 11, -40, 5, 5, "share:url-2"));
      expect(lines.filter((l) => !/^\[(relay|silence\] share:url-2: skipStart)/.test(l))).toEqual([]);
      expect(r.skipStart).toBeCloseTo(3, 1);
      expect(r.skipEnd).toBeCloseTo(8, 1);
    } finally { server.close(); setRemoteScanDelayForTest(null); }
  });
});

describe.skipIf(process.platform === "win32")("silence scan ffmpeg arguments", () => {
  it("limits every ffmpeg input to file and http", async () => {
    const dir = tempDir("melo-silence-args-");
    const log = join(dir, "args.log");
    const fake = join(dir, "ffmpeg");
    writeFileSync(fake, `#!/bin/sh\necho "$@" >> '${log}'\nexit 0\n`, { mode: 0o755 });
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: fake,
             osPrefersDark: true, appVersion: "test" });
    const src = join(dir, "t.wav");
    writeFileSync(src, "x");
    await detectSilence(src, 100, -40, 15, 15);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l).toMatch(/-protocol_whitelist file,http,tcp -i /);
  });

  it("hands ffmpeg a server's stream through the relay, never its signed URL", async () => {
    const dir = tempDir("melo-silence-args-");
    const log = join(dir, "args.log");
    const fake = join(dir, "ffmpeg");
    writeFileSync(fake, `#!/bin/sh\necho "$@" >> '${log}'\nexit 0\n`, { mode: 0o755 });
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: fake,
             osPrefersDark: true, appVersion: "test" });
    setRemoteScanDelayForTest(0);
    try {
      for (const src of ["http://192.168.1.5:4533/rest/stream?id=1&u=me&t=0123456789abcdef0123456789abcdef&s=a1b2c3d4e5f6",
                         "http://192.168.1.5:4533/rest/stream?id=2&apiKey=SECRETKEY123"]) {
        noteStreamType(src, "audio/flac");
        await detectSilence(src, 100, -40, 15, 15);
      }
    } finally { setRemoteScanDelayForTest(null); }
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toHaveLength(4);
    for (const l of lines) {
      expect(l).toMatch(/-i http:\/\/127\.0\.0\.1:\d+\/s\//);
      expect(l).not.toMatch(/192\.168|t=|s=|apiKey|SECRETKEY/);
    }
  });
});

function boxes(b: Buffer): [string, Buffer][] {
  const out: [string, Buffer][] = [];
  for (let i = 0; i < b.length;) {
    const n = b.readUInt32BE(i);
    out.push([b.toString("latin1", i + 4, i + 8), b.subarray(i, i + n)]);
    i += n;
  }
  return out;
}

describe.skipIf(!existsSync(FFMPEG))("silence scan of an HLS stream", () => {
  let server: http.Server;
  let url = "";
  beforeAll(async () => {
    const dir = tempDir("melo-silence-hls-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: FFMPEG,
             osPrefersDark: true, appVersion: "test" });
    setRemoteScanDelayForTest(0);
    setHlsPublicCheckForTest(async () => true);
    const src = join(dir, "t.wav"), frag = join(dir, "t.mov");
    wav(src);
    execFileSync(FFMPEG, ["-v", "error", "-i", src, "-c:a", "pcm_f32le", "-f", "mov", "-movflags",
                          "frag_keyframe+empty_moov+default_base_moof", "-frag_duration", "1000000", "-y", frag]);
    const all = boxes(readFileSync(frag));
    const init = Buffer.concat(all.filter(([t]) => t === "ftyp" || t === "moov").map(([, b]) => b));
    const segs: Buffer[] = [];
    all.forEach(([t, b], i) => { if (t === "moof") segs.push(Buffer.concat([b, all[i + 1][1]])); });
    const per = 11 / segs.length;
    const playlist = ["#EXTM3U", "#EXT-X-TARGETDURATION:2", '#EXT-X-MAP:URI="init.mp4"',
                      ...segs.flatMap((_, i) => [`#EXTINF:${per.toFixed(4)},`, `s${i}.m4s`]), "#EXT-X-ENDLIST"].join("\n");
    server = http.createServer((req, res) => {
      const u = req.url ?? "";
      if (u === "/t/playlist.m3u8") return void res.end(playlist);
      if (u === "/t/init.mp4") return void res.end(init);
      const m = /^\/t\/s(\d+)\.m4s$/.exec(u);
      if (m && segs[Number(m[1])]) return void res.end(segs[Number(m[1])]);
      res.writeHead(404); res.end();
    });
    const port = await new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
    url = `http://127.0.0.1:${port}/t/playlist.m3u8`;
  });
  afterAll(() => { server?.close(); setHlsPublicCheckForTest(null); setRemoteScanDelayForTest(null); });

  it("finds the silence at both ends", async () => {
    const r = await detectSilence(url, 11, -40, 5, 5, "sc:hls-1");
    expect(r.skipStart).toBeCloseTo(3, 1);
    expect(r.skipEnd).toBeCloseTo(8, 1);
  });

  it("logs a failed scan in one line naming the track", async () => {
    const lines: string[] = [];
    const spy = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
    const e = vi.spyOn(console, "error").mockImplementation(spy);
    const l = vi.spyOn(console, "log").mockImplementation(spy);
    try {
      const r = await detectSilence(url.replace("playlist", "gone"), 11, -40, 5, 5, "sc:hls-2");
      expect(r).toEqual({ skipStart: 0, skipEnd: 11 });
    } finally { e.mockRestore(); l.mockRestore(); }
    expect(lines).toEqual(["[silence] sc:hls-2: HTTP 404"]);
  });
});

const quiet = async <T>(f: () => Promise<T>): Promise<{ r: T; lines: string[] }> => {
  const lines: string[] = [];
  const spy = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  const e = vi.spyOn(console, "error").mockImplementation(spy);
  const l = vi.spyOn(console, "log").mockImplementation(spy);
  try { return { r: await f(), lines: lines.filter((x) => !x.startsWith("[relay] listening")) }; }
  finally { e.mockRestore(); l.mockRestore(); }
};

describe.skipIf(!existsSync(FFMPEG) || !SYSTEM_FFMPEG)("silence scan of an encrypted MPEG-TS HLS stream", () => {
  let server: http.Server;
  let base = "";
  const key = Buffer.from("00112233445566778899aabbccddeeff", "hex");
  const SEQ = 5;
  let segs: Buffer[] = [];
  let durs: string[] = [];
  let forbid = false;
  beforeAll(async () => {
    const dir = tempDir("melo-silence-ts-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: FFMPEG,
             osPrefersDark: true, appVersion: "test" });
    setRemoteScanDelayForTest(0);
    setHlsPublicCheckForTest(async () => true);
    const src = join(dir, "t.wav");
    wav(src);
    execFileSync(SYSTEM_FFMPEG, ["-v", "error", "-i", src, "-c:a", "aac", "-f", "hls", "-hls_time", "2",
                                 "-hls_playlist_type", "vod", "-hls_segment_filename", join(dir, "s%d.ts"), join(dir, "p.m3u8")]);
    durs = readFileSync(join(dir, "p.m3u8"), "utf8").split("\n").filter((l) => l.startsWith("#EXTINF"));
    segs = readdirSync(dir).filter((f) => /^s\d+\.ts$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))
      .map((f, i) => {
        const iv = Buffer.alloc(16); iv.writeUInt32BE(SEQ + i, 12);
        const c = createCipheriv("aes-128-cbc", key, iv);
        return Buffer.concat([c.update(readFileSync(join(dir, f))), c.final()]);
      });
    const playlist = (ended: boolean) => ["#EXTM3U", "#EXT-X-TARGETDURATION:3", `#EXT-X-MEDIA-SEQUENCE:${SEQ}`,
      '#EXT-X-KEY:METHOD=AES-128,URI="/keys/k"', ...segs.flatMap((_, i) => [durs[i], `seg/${i}.ts`]),
      ...(ended ? ["#EXT-X-ENDLIST"] : [])].join("\n");
    server = http.createServer((req, res) => {
      const u = req.url ?? "";
      if (u === "/ts/stream?id=1" || u === "/ts/live?id=1") {
        res.setHeader("content-type", "application/vnd.apple.mpegurl");
        return void res.end(playlist(u.includes("stream")));
      }
      if (u === "/keys/k") return void res.end(key);
      const m = /^\/ts\/seg\/(\d+)\.ts$/.exec(u);
      if (m && segs[Number(m[1])]) {
        if (forbid) { res.writeHead(403); return void res.end(); }
        return void res.end(segs[Number(m[1])]);
      }
      res.writeHead(404); res.end();
    });
    const port = await new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
    base = `http://127.0.0.1:${port}/ts/`;
  });
  afterAll(() => { server?.close(); setHlsPublicCheckForTest(null); setRemoteScanDelayForTest(null); });

  it("decrypts both ends and finds the silence", async () => {
    const url = `${base}stream?id=1`;
    noteStreamType(url, undefined);
    const { r, lines } = await quiet(() => detectSilence(url, 11, -40, 5, 5, "sc:ts-1"));
    expect(lines).toHaveLength(1);
    expect(Math.abs(r.skipStart - 3)).toBeLessThan(0.15);
    expect(Math.abs(r.skipEnd - 8)).toBeLessThan(0.15);
  });

  it("scans a live stream's start only, in one line", async () => {
    const url = `${base}live?id=1`;
    noteStreamType(url, "application/x-mpegURL");
    const { r, lines } = await quiet(() => detectSilence(url, 11, -40, 5, 5, "sc:ts-live"));
    expect(Math.abs(r.skipStart - 3)).toBeLessThan(0.15);
    expect(r.skipEnd).toBe(11);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[silence\] sc:ts-live: skipStart=3\.\d\ds, live HLS: start only/);
  });

  it("logs a segment the CDN refuses in one line", async () => {
    const url = `${base}stream?id=1`;
    noteStreamType(url, "application/vnd.apple.mpegurl");
    forbid = true;
    try {
      const { r, lines } = await quiet(() => detectSilence(url, 11, -40, 5, 5, "sc:ts-403"));
      expect(r).toEqual({ skipStart: 0, skipEnd: 11 });
      expect(lines).toEqual(["[silence] sc:ts-403: HTTP 403"]);
    } finally { forbid = false; }
  });
});

describe.skipIf(process.platform === "win32")("silence scan failure", () => {
  it("logs ffmpeg's reason in one line, not its command or dump", async () => {
    const dir = tempDir("melo-silence-fail-");
    const fake = join(dir, "ffmpeg");
    writeFileSync(fake, "#!/bin/sh\n" +
      "echo '[in#0 @ 0x10e16c0] Error opening input: Invalid data found when processing input' >&2\n" +
      "echo 'Error opening input file x.' >&2\necho 'Error opening input files: Invalid data' >&2\nexit 183\n",
      { mode: 0o755 });
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: fake,
             osPrefersDark: true, appVersion: "test" });
    const src = join(dir, "t.wav");
    writeFileSync(src, "x");
    const lines: string[] = [];
    const spy = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
    const e = vi.spyOn(console, "error").mockImplementation(spy);
    const l = vi.spyOn(console, "log").mockImplementation(spy);
    try {
      expect(await detectSilence(src, 100, -40, 15, 15, "sc:fail")).toEqual({ skipStart: 0, skipEnd: 100 });
    } finally { e.mockRestore(); l.mockRestore(); }
    expect(lines).toEqual(["[silence] sc:fail: Error opening input: Invalid data found when processing input"]);
  });
});

describe.skipIf(process.platform === "win32")("silence scan at quit", () => {
  it("ends its ffmpeg", async () => {
    const dir = tempDir("melo-silence-quit-");
    const slow = join(dir, "ffmpeg");
    writeFileSync(slow, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: slow, osPrefersDark: true, appVersion: "test" });
    const began = Date.now();
    const scan = detectSilence(join(dir, "a.wav"), 100, -40, 15, 15, undefined, { quiet: true });
    await new Promise((r) => setTimeout(r, 300));
    shutdownYtdlp();
    expect(await scan).toEqual({ skipStart: 0, skipEnd: 100 });
    expect(Date.now() - began).toBeLessThan(5000);
  });
});
