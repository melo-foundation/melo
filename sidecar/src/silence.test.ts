import { describe, it, expect, beforeAll } from "vitest";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath } from "url";
import { setEnv } from "./env";
import { detectSilence } from "./silence";
import { shutdownYtdlp } from "./ytdlp-proc";

// The ffmpeg melo ships (scripts/build-ffmpeg.sh), not whatever is on PATH:
// the point is that the minimal build decodes and measures what the scan
// hands it. Skips when it has not been built.
const FFMPEG = fileURLToPath(new URL("../../vendor/ffmpeg/bin/ffmpeg", import.meta.url));

// 16-bit mono WAV of 440 Hz sections; by default 3 s silence, 5 s at half scale, 3 s silence.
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

describe.skipIf(!existsSync(FFMPEG))("silence scan with melo's ffmpeg", () => {
  let file = "";
  let silent = "";
  beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), "melo-silence-"));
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

  it("skips nothing in a track with nothing audible", async () => {
    const r = await detectSilence(silent, 5, -40, 15, 15);
    expect(r.skipStart).toBe(0);
    expect(r.skipEnd).toBe(5);
  });
});

// ffmpeg runs on stream URLs a plugin returned; it may open nothing but a file
// or plain http (the relay).
describe.skipIf(process.platform === "win32")("silence scan ffmpeg arguments", () => {
  it("limits every ffmpeg input to file and http", async () => {
    const dir = mkdtempSync(join(tmpdir(), "melo-silence-args-"));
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
});

// the scan's ffmpeg is a child melo ends when it quits
describe.skipIf(process.platform === "win32")("silence scan at quit", () => {
  it("ends its ffmpeg", async () => {
    const dir = mkdtempSync(join(tmpdir(), "melo-silence-quit-"));
    const slow = join(dir, "ffmpeg");
    writeFileSync(slow, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), ffmpegPath: slow, osPrefersDark: true, appVersion: "test" });
    const began = Date.now();
    const scan = detectSilence(join(dir, "a.wav"), 100, -40, 15, 15);
    await new Promise((r) => setTimeout(r, 300));
    shutdownYtdlp();
    expect(await scan).toEqual({ skipStart: 0, skipEnd: 100 });
    expect(Date.now() - began).toBeLessThan(5000);
  });
});
