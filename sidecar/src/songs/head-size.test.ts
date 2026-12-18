import { describe, expect, it } from "vitest";
import { adts, mp3 } from "../audio-frames-fixtures";
import { HeadSizer, LOSSLESS_CAP, LOSSY_CAP } from "./head-size";

function sized(b: Buffer, secs: number, o: { total?: number; duration?: number; chunk?: number } = {}): { n: number; how: string } {
  const s = new HeadSizer(secs, o.duration ?? 0);
  s.total = o.total;
  const step = o.chunk ?? 64 * 1024;
  let n = 0;
  for (let at = 0; at < b.length; at += step) {
    if (n >= (s.limit() ?? s.cap())) break;
    const v = b.subarray(at, at + step);
    s.push(v);
    n += Math.max(0, Math.min(v.length, (s.limit() ?? s.cap()) - n));
  }
  return { n, how: s.how };
}

const be32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const be16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const box = (type: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([be32(8 + body.length), Buffer.from(type, "latin1"), body]); };
const full = (type: string, v: number, ...parts: Buffer[]) => box(type, Buffer.from([v, 0, 0, 0]), ...parts);

function mp4Init(dur: number, fragmented: boolean): Buffer {
  const scale = 48000;
  const mvhd = full("mvhd", 0, be32(0), be32(0), be32(1000), be32(dur * 1000), Buffer.alloc(80));
  const trak = box("trak", full("tkhd", 0, be32(0), be32(0), be32(1), Buffer.alloc(68)),
    box("mdia", full("mdhd", 0, be32(0), be32(0), be32(scale), be32(dur * scale), Buffer.alloc(4)),
      full("hdlr", 0, be32(0), Buffer.from("soun"), Buffer.alloc(13))));
  const mvex = box("mvex", full("mehd", 0, be32(dur * 1000)), full("trex", 0, be32(1), Buffer.alloc(16)));
  return Buffer.concat([box("ftyp", Buffer.from("iso6"), be32(0)), box("moov", mvhd, trak, ...(fragmented ? [mvex] : []))]);
}
const fragment = (t: number, bytes: number) => Buffer.concat([
  box("moof", full("mfhd", 0, be32(1)), box("traf", full("tfhd", 0, be32(1)), full("tfdt", 0, be32(t)))),
  box("mdat", Buffer.alloc(bytes)),
]);

const el = (id: number[], ...parts: Buffer[]) => {
  const body = Buffer.concat(parts), size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(body.length)); size[0] |= 0x01;
  return Buffer.concat([Buffer.from(id), size, body]);
};

function oggPage(flags: number, granule: bigint, body: Buffer): Buffer {
  const segs: number[] = [];
  let left = body.length;
  while (left >= 255) { segs.push(255); left -= 255; }
  segs.push(left);
  const h = Buffer.alloc(27);
  h.write("OggS", 0, "latin1"); h[5] = flags; h.writeBigInt64LE(granule, 6); h.writeUInt32LE(7, 14); h[26] = segs.length;
  return Buffer.concat([h, Buffer.from(segs), body]);
}

function crc8(b: Buffer): number {
  let c = 0;
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; }
  return c;
}
function flacHead(samples: number): Buffer {
  const si = Buffer.alloc(34);
  si.writeUInt16BE(4096, 0); si.writeUInt16BE(4096, 2);
  si[10] = 44100 >> 12; si[11] = (44100 >> 4) & 0xff; si[12] = ((44100 & 0xf) << 4) | (1 << 1);
  si[13] = (15 << 4) | Math.floor(samples / 2 ** 32); si.writeUInt32BE(samples % 2 ** 32, 14);
  return Buffer.concat([Buffer.from("fLaC", "latin1"), Buffer.from([0x80, 0, 0, 34]), si]);
}
function flacFrame(n: number, len: number): Buffer {
  const h = Buffer.from([0xff, 0xf8, 0xc9, 0x18, n]);
  const f = Buffer.alloc(len);
  Buffer.concat([h, Buffer.from([crc8(h)])]).copy(f);
  return f;
}

describe("head size", () => {
  it("MPEG audio: its frames' decoded time", () => {
    const b = Buffer.concat(Array.from({ length: 2000 }, () => mp3(14)));
    const { n, how } = sized(b, 10);
    expect(how).toBe("decoded time (mpeg)");
    expect(Math.abs(n - 10 * 40000)).toBeLessThan(1044 * 10);
  });

  it("MPEG audio: a Xing header's bytes and frames when the frames cannot be read", () => {
    const f = mp3(9);
    Buffer.from("Xing", "latin1").copy(f, 36); f.writeUInt32BE(3, 40); f.writeUInt32BE(1000, 44); f.writeUInt32BE(200_000, 48);
    const b = Buffer.concat([f, Buffer.alloc(300_000, 0x11)]);
    const { n, how } = sized(b, 10);
    expect(how).toBe("container bitrate");
    expect(n).toBe(Math.ceil(200_000 / (1000 * 1152 / 44100) * 10));
  });

  it("ADTS AAC: its frames' decoded time", () => {
    const b = Buffer.concat(Array.from({ length: 1000 }, () => adts(500)));
    const { n, how } = sized(b, 10);
    expect(how).toBe("decoded time (adts)");
    expect(Math.abs(n - 10 * 44100 / 1024 * 500)).toBeLessThan(500 * 10);
  });

  it("Ogg Opus: its pages' granule positions", () => {
    const head = Buffer.concat([Buffer.from("OpusHead", "latin1"), Buffer.from([1, 2]), Buffer.alloc(9)]);
    const pages = [oggPage(2, 0n, head), oggPage(0, 0n, Buffer.from("OpusTags", "latin1"))];
    for (let k = 1; k <= 100; k++) pages.push(oggPage(0, BigInt(k * 24000), Buffer.alloc(4000, 1)));
    const b = Buffer.concat(pages);
    const { n, how } = sized(b, 10);
    expect(how).toBe("decoded time (ogg)");
    const page = 4000 + 27 + 16;
    expect(Math.abs(n - (pages[0].length + pages[1].length + 20 * page))).toBeLessThanOrEqual(page);
  });

  it("FLAC: its frames' decoded time, at the lossless cap", () => {
    const b = Buffer.concat([flacHead(44100 * 200), ...Array.from({ length: 200 }, (_, i) => flacFrame(i, 12_000))]);
    const s = new HeadSizer(10);
    s.push(b);
    expect(s.cap()).toBe(LOSSLESS_CAP);
    expect(s.how).toBe("decoded time (flac)");
    const frames = Math.ceil(10 / (4096 / 44100));
    expect(Math.abs(s.limit()! - (42 + frames * 12_000))).toBeLessThanOrEqual(3 * 12_000);
  });

  it("FLAC: STREAMINFO's length over its file when no frame can be read", () => {
    const b = Buffer.concat([flacHead(44100 * 200), Buffer.alloc(3_000_000)]);
    const { n, how } = sized(b, 10, { total: 40_000_000 });
    expect(how).toBe("length over container duration");
    expect(n).toBe(2_000_000);
  });

  it("fMP4 with a segment index: the subsegments covering the time, exactly", () => {
    const init = mp4Init(200, true);
    const frags = Array.from({ length: 100 }, (_, k) => fragment(k * 96000, 64_000 - 0));
    const refs = frags.map((f) => Buffer.concat([be32(f.length), be32(96000), be32(0x90000000)]));
    const sidx = full("sidx", 0, be32(1), be32(48000), be32(0), be32(0), be16(0), be16(refs.length), ...refs);
    const b = Buffer.concat([init, sidx, ...frags]);
    const { n, how } = sized(b, 10);
    expect(how).toBe("fMP4 segment index");
    expect(n).toBe(init.length + sidx.length + 5 * frags[0].length);
  });

  it("fMP4 with no index: the first fragment at or past the time", () => {
    const init = mp4Init(200, true);
    const frags = Array.from({ length: 100 }, (_, k) => fragment(1000 + k * 96000, 64_000));
    const b = Buffer.concat([init, ...frags]);
    const { n, how } = sized(b, 10);
    expect(how).toBe("fMP4 fragment time");
    expect(n).toBe(init.length + 5 * frags[0].length);
  });

  it("MP4 with its samples whole: the movie's length over the file's", () => {
    const init = mp4Init(200, false);
    const b = Buffer.concat([init, box("mdat", Buffer.alloc(3_000_000))]);
    expect(sized(b, 10, { total: b.length })).toEqual({ n: Math.ceil(b.length * 10 / 200), how: "length over container duration" });
    expect(sized(b, 10, { total: b.length, duration: 100 })).toEqual({ n: Math.ceil(b.length * 10 / 100), how: "length over duration" });
  });

  it("WebM: the first cluster at or past the time", () => {
    const ebml = el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], Buffer.from("webm")));
    const dur = Buffer.alloc(8); dur.writeDoubleBE(200_000);
    const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40])), el([0x44, 0x89], dur));
    const tracks = el([0x16, 0x54, 0xae, 0x6b], el([0x86], Buffer.from("A_OPUS")));
    const clusters = Array.from({ length: 100 }, (_, k) => el([0x1f, 0x43, 0xb6, 0x75], el([0xe7], be32(k * 2000)), el([0xa3], Buffer.alloc(32_000))));
    const segHead = Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    const b = Buffer.concat([ebml, segHead, info, tracks, ...clusters]);
    const { n, how } = sized(b, 10);
    expect(how).toBe("Matroska cluster time");
    expect(n).toBe(ebml.length + segHead.length + info.length + tracks.length + 5 * clusters[0].length);
  });

  it("WAV: its byte rate from the data chunk", () => {
    const fmt = Buffer.alloc(16); fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(2, 2); fmt.writeUInt32LE(44100, 4); fmt.writeUInt32LE(176400, 8);
    const chunk = (id: string, body: Buffer) => { const h = Buffer.alloc(8); h.write(id, 0, "latin1"); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body]); };
    const data = chunk("data", Buffer.alloc(5_000_000));
    const riff = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), chunk("fmt ", fmt), data]);
    expect(sized(riff, 10)).toEqual({ n: 44 + 1_764_000, how: "WAV byte rate" });
  });

  it("a stream it cannot read: its length over its duration, else the cap", () => {
    const b = Buffer.alloc(12_000_000, 0x5a);
    expect(sized(b, 125, { total: b.length, duration: 300 })).toEqual({ n: 5_000_000, how: "length over duration" });
    expect(sized(b, 125)).toEqual({ n: LOSSY_CAP, how: "cap" });
  });
});
