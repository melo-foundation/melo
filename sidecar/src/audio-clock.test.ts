import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AudioClock } from "./audio-clock";
import { adts, mp3 } from "./audio-frames-fixtures";

const crcTable = (() => {
  const t: number[] = [];
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; t.push(c); }
  return t;
})();
const crc8 = (b: Buffer) => b.reduce((c, x) => crcTable[c ^ x], 0);
function oggPage(granule: bigint, body: Buffer, flags = 0, serial = 7): Buffer {
  const segs: number[] = [];
  let left = body.length;
  while (left >= 255) { segs.push(255); left -= 255; }
  segs.push(left);
  const h = Buffer.alloc(27 + segs.length);
  h.write("OggS", 0, "latin1"); h[5] = flags; h.writeBigInt64LE(granule, 6); h.writeUInt32LE(serial, 14); h[26] = segs.length;
  segs.forEach((s, i) => { h[27 + i] = s; });
  return Buffer.concat([h, body]);
}
function opusHead(preskip: number): Buffer {
  const b = Buffer.alloc(19); b.write("OpusHead", 0, "latin1"); b[8] = 1; b[9] = 2; b.writeUInt16LE(preskip, 10); b.writeUInt32LE(48000, 12);
  return b;
}
function flacStart(): Buffer {
  const si = Buffer.alloc(34);
  const hz = 44100;
  si[10] = (hz >> 12) & 0xff; si[11] = (hz >> 4) & 0xff; si[12] = ((hz & 0xf) << 4) | (1 << 1);
  return Buffer.concat([Buffer.from("fLaC", "latin1"), Buffer.from([0x80, 0, 0, 34]), si]);
}
function flacFrame(n: number, body = 3000): Buffer {
  const h = Buffer.from([0xff, 0xf8, (12 << 4) | 9, (1 << 4) | (4 << 1), n]);
  return Buffer.concat([h, Buffer.from([crc8(h)]), Buffer.alloc(body, 0x11)]);
}

function feed(c: AudioClock, b: Buffer, seed = 1): void {
  let x = seed;
  for (let i = 0; i < b.length;) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    const n = 1 + (x % 4000);
    c.push(b.subarray(i, i + n));
    i += n;
  }
}

describe("audio clock", () => {
  it("counts AAC by its frames: 64 kbps declared as 128 is still a second a second", () => {
    const frames = Array.from({ length: 1000 }, () => adts(186));
    const c = new AudioClock(16000);
    feed(c, Buffer.concat(frames));
    expect(c.kind).toBe("adts");
    expect(c.edge()).toBeCloseTo(1000 * 1024 / 44100, 6);
    expect(186_000 / 16000).toBeLessThan(c.edge() * 0.6);
    expect(c.secondsAt(500 * 186)).toBeCloseTo(500 * 1024 / 44100, 1);
  });

  it("counts VBR MP3 frame by frame, and a reading starts on a frame at its own second", () => {
    let x = 7;
    const idx = Array.from({ length: 800 }, () => { x = (x * 69069 + 1) >>> 0; return 1 + (x % 14); });
    const frames = idx.map(mp3);
    const starts: number[] = [];
    let at = 0;
    for (const f of frames) { starts.push(at); at += f.length; }
    const c = new AudioClock(16000);
    feed(c, Buffer.concat(frames), 3);
    expect(c.kind).toBe("mpeg");
    const d = 1152 / 44100;
    expect(c.edge()).toBeCloseTo(800 * d, 6);
    for (const t of [0, 1.234, 5.5, 10, 20.01]) {
      const r = c.byteAt(t);
      const k = starts.indexOf(r.byte);
      expect(k).toBeGreaterThanOrEqual(0);
      expect(r.sec).toBeCloseTo(k * d, 6);
      expect(t - r.sec).toBeGreaterThanOrEqual(-1e-9);
      expect(t - r.sec).toBeLessThan(0.2 + d);
    }
    for (let k = 0; k < 800; k += 37) expect(Math.abs(c.secondsAt(starts[k] + 50) - k * d)).toBeLessThan(0.2);
  });

  it("adds no time for a frame a drop cut short, and finds the frames after the reconnect", () => {
    const c = new AudioClock(16000);
    feed(c, Buffer.concat(Array.from({ length: 10 }, () => adts(300))));
    c.push(adts(300).subarray(0, 120));
    c.gap();
    feed(c, Buffer.concat([Buffer.from([1, 2, 3, 4, 5, 6, 7]), ...Array.from({ length: 10 }, () => adts(300))]));
    expect(c.edge()).toBeCloseTo(20 * 1024 / 44100, 6);
    const after = 10 * 300 + 120 + 7;
    expect(c.byteAt(10 * 1024 / 44100 + 0.001).byte).toBeLessThanOrEqual(after);
    expect(c.secondsAt(after)).toBeCloseTo(10 * 1024 / 44100, 6);
  });

  it("reads Ogg by granule positions, the pre-skip left out, a new stream at each reconnect", () => {
    const c = new AudioClock(16000);
    const tags = Buffer.from("OpusTags\0\0\0\0\0\0\0\0", "latin1");
    const stream = (pages: number, serial: number) => Buffer.concat([oggPage(0n, opusHead(312), 2, serial), oggPage(0n, tags, 0, serial),
      ...Array.from({ length: pages }, (_, i) => oggPage(BigInt(312 + (i + 1) * 48000 / 2), Buffer.alloc(4000, 1), 0, serial))]);
    feed(c, stream(20, 1));
    expect(c.kind).toBe("ogg");
    expect(c.edge()).toBeCloseTo(10, 6);
    c.gap();
    feed(c, stream(10, 2));
    expect(c.edge()).toBeCloseTo(15, 6);
  });

  it("reads FLAC frames by their headers", () => {
    const c = new AudioClock(16000);
    feed(c, Buffer.concat([flacStart(), ...Array.from({ length: 40 }, (_, n) => flacFrame(n))]));
    expect(c.kind).toBe("flac");
    expect(c.edge()).toBeCloseTo(39 * 4096 / 44100, 6);
  });

  it("counts at the byte rate when the frames cannot be read", () => {
    const c = new AudioClock(8000);
    feed(c, Buffer.alloc(80_000, 0x22));
    expect(c.kind).toBe("rate");
    expect(c.edge()).toBeCloseTo(10, 6);
    expect(c.byteAt(4).byte).toBe(32000);
  });

  it("keeps time across the oldest bytes dropping", () => {
    const c = new AudioClock(16000);
    feed(c, Buffer.concat(Array.from({ length: 2000 }, () => adts(186))));
    c.trim(100_000);
    const s = c.startAt(100_000);
    expect(s).toBeGreaterThan(100_000 / 186 * 1024 / 44100 - 0.01);
    expect(c.byteAt(0, 100_000).byte).toBeGreaterThanOrEqual(100_000);
    expect(c.edge()).toBeCloseTo(2000 * 1024 / 44100, 6);
  });
});

const FFMPEG = (() => { try { execFileSync("ffmpeg", ["-version"]); return "ffmpeg"; } catch { return ""; } })();

function decoded(dir: string, file: Buffer, n: number, ext: string): number {
  const cut = join(dir, `cut.${ext}`);
  writeFileSync(cut, file.subarray(0, n));
  const pcm = execFileSync(FFMPEG, ["-v", "quiet", "-i", cut, "-ac", "1", "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  const hz = Number(execFileSync("ffprobe", ["-v", "quiet", "-show_entries", "stream=sample_rate", "-of", "csv=p=0", cut]).toString().trim());
  return pcm.length / 4 / hz;
}

describe.skipIf(!FFMPEG)("audio clock against ffmpeg's decoder", () => {
  const cases: Array<[string, string, string[], number]> = [
    ["AAC 64 kbps", "aac", ["-ar", "44100", "-c:a", "aac", "-b:a", "64k", "-f", "adts"], 0.3],
    ["VBR MP3", "mp3", ["-ar", "44100", "-c:a", "libmp3lame", "-q:a", "4", "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3"], 0.3],
    ["Opus", "opus", ["-ar", "48000", "-c:a", "libopus", "-b:a", "96k", "-f", "ogg"], 1.2],
    ["Vorbis", "ogg", ["-ar", "44100", "-c:a", "libvorbis", "-q:a", "3", "-f", "ogg"], 1.2],
    ["FLAC", "flac", ["-ar", "44100", "-c:a", "flac", "-f", "flac"], 0.3],
  ];
  for (const [name, ext, args, step] of cases) {
    it(`${name}: a reading's second is the decoder's within 0.2 s`, () => {
      const dir = mkdtempSync(join(tmpdir(), "melo-clock-"));
      try {
        const src = join(dir, `src.${ext}`);
        execFileSync(FFMPEG, ["-v", "quiet", "-f", "lavfi", "-i", "anoisesrc=d=30:c=pink:a=0.3,volume='0.2+0.8*abs(sin(t))':eval=frame",
                              "-ac", "2", ...args, src]);
        const file = readFileSync(src);
        const c = new AudioClock(16000);
        feed(c, file, 11);
        expect(Math.abs(c.edge() - decoded(dir, file, file.length, ext))).toBeLessThan(0.2);
        for (const t of [3.3, 11.7, 22.2]) {
          const r = c.byteAt(t);
          expect(Math.abs(r.sec - decoded(dir, file, r.byte, ext))).toBeLessThan(0.2);
          expect(Math.abs(r.sec - t)).toBeLessThan(step);
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  }
});
