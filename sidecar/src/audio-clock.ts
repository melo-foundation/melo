const MP3_KBPS: Record<string, number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_HZ = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];
const ADTS_HZ = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const FLAC_HZ = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000];

interface Frame { len: number; samples: number; hz: number }
type Header = Frame | null | "more";

function mpegAt(b: Buffer, i: number): Header {
  if (i + 4 > b.length) return "more";
  if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, idx = b[i + 2] >> 4, hzi = (b[i + 2] >> 2) & 3;
  if (ver === 1 || layer === 0 || idx === 0 || idx === 15 || hzi === 3) return null;
  const l = 4 - layer, v1 = ver === 3, hz = MP3_HZ[ver][hzi], pad = (b[i + 2] >> 1) & 1;
  const kbps = MP3_KBPS[v1 ? `1-${l}` : l === 1 ? "2-1" : "2-2"][idx];
  if (l === 1) return { len: (Math.floor(12000 * kbps / hz) + pad) * 4, samples: 384, hz };
  const samples = l === 3 && !v1 ? 576 : 1152;
  return { len: Math.floor(samples / 8 * 1000 * kbps / hz) + pad, samples, hz };
}

function adtsAt(b: Buffer, i: number): Header {
  if (i + 7 > b.length) return "more";
  if (b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0) return null;
  const hz = ADTS_HZ[(b[i + 2] >> 2) & 0xf];
  const len = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
  if (!hz || len < 7) return null;
  return { len, samples: 1024 * ((b[i + 6] & 3) + 1), hz };
}

function crc8(b: Buffer, from: number, to: number): number {
  let c = 0;
  for (let i = from; i < to; i++) {
    c ^= b[i];
    for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  }
  return c;
}

interface FlacHead { size: number; samples: number; hz: number; number: number; variable: boolean }
function flacAt(b: Buffer, i: number, streamHz: number): FlacHead | null | "more" {
  if (i + 16 > b.length) return "more";
  if (b[i] !== 0xff || (b[i + 1] & 0xfe) !== 0xf8) return null;
  const bs = b[i + 2] >> 4, sr = b[i + 2] & 0xf, ch = b[i + 3] >> 4, ss = (b[i + 3] >> 1) & 7;
  if (bs === 0 || sr === 15 || ch > 10 || ss === 3 || (b[i + 3] & 1)) return null;
  let at = i + 4;
  const lead = b[at];
  let extra = 0, number = lead;
  if (lead >= 0xc0) { extra = lead >= 0xfe ? 6 : lead >= 0xfc ? 5 : lead >= 0xf8 ? 4 : lead >= 0xf0 ? 3 : lead >= 0xe0 ? 2 : 1; number = lead & (0x3f >> extra); }
  else if (lead >= 0x80) return null;
  for (let k = 1; k <= extra; k++) { if ((b[at + k] & 0xc0) !== 0x80) return null; number = number * 64 + (b[at + k] & 0x3f); }
  at += 1 + extra;
  let samples = bs === 1 ? 192 : bs <= 5 ? 576 << (bs - 2) : bs >= 8 ? 256 << (bs - 8) : 0;
  if (bs === 6) samples = b[at++] + 1;
  else if (bs === 7) { samples = b.readUInt16BE(at) + 1; at += 2; }
  let hz = sr === 0 ? streamHz : sr <= 11 ? FLAC_HZ[sr] : 0;
  if (sr === 12) hz = b[at++] * 1000;
  else if (sr === 13) { hz = b.readUInt16BE(at); at += 2; }
  else if (sr === 14) { hz = b.readUInt16BE(at) * 10; at += 2; }
  if (!hz || crc8(b, i, at) !== b[at]) return null;
  return { size: at + 1 - i, samples, hz, number, variable: (b[i + 1] & 1) === 1 };
}

type Kind = "detect" | "mpeg" | "adts" | "ogg" | "flac" | "rate";

export class AudioClock {
  private static spacing = 0.2;
  private static lostBytes = 1024 * 1024;
  private static detectBytes = 64 * 1024;
  kind: Kind = "detect";
  private bytes = new Float64Array(256);
  private secs = new Float64Array(256);
  private first = 0;
  private n = 0;
  endByte = 0;
  endSec = 0;
  private total = 0;
  private pend: Buffer = Buffer.alloc(0);
  private pendAt = 0;
  private locked = false;
  private sinceFrame = 0;
  private hz = 0;
  private rate: number;
  private base = { byte: 0, sec: 0 };
  private ogg: { serial: number; hz: number; g0: number | null; at: number } | null = null;
  private flacHz = 0;
  private flacPrev: { at: number; samples: number; hz: number; number: number; variable: boolean } | null = null;

  constructor(rate = 16000) { this.rate = rate; }

  setRate(r: number): void { if (r > 0) this.rate = r; }

  push(b: Buffer): void {
    if (!b.length) return;
    this.total += b.length;
    if (this.kind === "rate") return;
    this.pend = this.pend.length ? Buffer.concat([this.pend, b]) : b;
    this.parse();
  }

  gap(): void {
    this.pendAt += this.pend.length;
    this.pend = Buffer.alloc(0);
    this.locked = false;
    this.flacPrev = null;
    if (this.ogg) this.ogg.g0 = null;
  }

  edge(): number { return this.kind === "rate" ? this.base.sec + (this.total - this.base.byte) / this.rate : this.endSec; }

  secondsAt(byte: number): number {
    if (this.kind === "rate" && byte > this.endByte)
      return this.base.sec + (Math.min(byte, this.total) - this.base.byte) / this.rate;
    if (byte >= this.endByte) return this.endSec;
    const i = this.find(byte);
    if (i < this.first) return this.n > this.first ? this.secs[this.first] : this.endSec;
    const b1 = i + 1 < this.n ? this.bytes[i + 1] : this.endByte, s1 = i + 1 < this.n ? this.secs[i + 1] : this.endSec;
    const b0 = this.bytes[i], s0 = this.secs[i];
    return b1 > b0 ? s0 + (byte - b0) / (b1 - b0) * (s1 - s0) : s0;
  }

  byteAt(sec: number, min = 0): { byte: number; sec: number } {
    if (this.kind === "rate" && (sec >= this.base.sec || this.n <= this.first)) {
      const byte = Math.max(min, this.base.byte, Math.min(this.total, Math.round(this.base.byte + (sec - this.base.sec) * this.rate)));
      return { byte, sec: this.secondsAt(byte) };
    }
    if (sec >= this.endSec) return { byte: Math.max(min, this.endByte), sec: this.secondsAt(Math.max(min, this.endByte)) };
    let lo = this.first, hi = this.n - 1, at = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (this.secs[m] <= sec) { at = m; lo = m + 1; } else hi = m - 1;
    }
    let i = at < 0 ? this.first : at;
    while (i < this.n && this.bytes[i] < min) i++;
    if (i >= this.n) return { byte: Math.max(min, this.endByte), sec: this.secondsAt(Math.max(min, this.endByte)) };
    return { byte: this.bytes[i], sec: this.secs[i] };
  }

  startAt(min: number): number { return this.byteAt(-1, min).sec; }

  trim(min: number): void {
    while (this.first + 1 < this.n && this.bytes[this.first + 1] <= min) this.first++;
    if (this.first > 4096 && this.first > this.n / 2) {
      this.bytes.copyWithin(0, this.first, this.n);
      this.secs.copyWithin(0, this.first, this.n);
      this.n -= this.first;
      this.first = 0;
    }
  }

  average(): number {
    if (this.kind === "rate") return this.rate;
    if (this.n <= this.first) return 0;
    const ds = this.endSec - this.secs[this.first];
    return ds > 0 ? (this.endByte - this.bytes[this.first]) / ds : 0;
  }

  private find(byte: number): number {
    let lo = this.first, hi = this.n - 1, at = this.first - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (this.bytes[m] <= byte) { at = m; lo = m + 1; } else hi = m - 1;
    }
    return at;
  }

  private mark(byte: number, sec: number): void {
    if (this.n === this.bytes.length) {
      const nb = new Float64Array(this.n * 2), ns = new Float64Array(this.n * 2);
      nb.set(this.bytes); ns.set(this.secs);
      this.bytes = nb; this.secs = ns;
    }
    this.bytes[this.n] = byte; this.secs[this.n] = sec; this.n++;
  }

  private frame(at: number, len: number, dur: number): void {
    if (this.n <= this.first || this.endSec - this.secs[this.n - 1] >= AudioClock.spacing || at !== this.endByte) this.mark(at, this.endSec);
    this.endByte = at + len;
    this.endSec += dur;
    this.sinceFrame = 0;
  }

  private consume(i: number): void {
    this.sinceFrame += i;
    this.pend = this.pend.subarray(i);
    this.pendAt += i;
    if (this.kind !== "detect" && this.sinceFrame > AudioClock.lostBytes) this.toRate();
  }

  private toRate(): void {
    this.base = { byte: this.endByte, sec: this.endSec };
    this.kind = "rate";
    this.pend = Buffer.alloc(0);
  }

  private parse(): void {
    if (this.kind === "detect") this.detect();
    if (this.kind === "mpeg") this.frames(mpegAt);
    else if (this.kind === "adts") this.frames(adtsAt);
    else if (this.kind === "ogg") this.pages();
    else if (this.kind === "flac") this.flac();
  }

  private detect(): void {
    const b = this.pend;
    if (b.length < 4) return;
    const s4 = b.toString("latin1", 0, 4);
    if (s4 === "OggS") { this.kind = "ogg"; return; }
    if (s4 === "fLaC") {
      let at = 4;
      for (;;) {
        if (at + 4 > b.length) return;
        const last = b[at] & 0x80, type = b[at] & 0x7f, len = b.readUIntBE(at + 1, 3);
        if (at + 4 + len > b.length) { if (b.length > 16 * 1024 * 1024) this.toRate(); return; }
        if (type === 0 && len >= 18) this.flacHz = (b[at + 14] << 12) | (b[at + 15] << 4) | (b[at + 16] >> 4);
        at += 4 + len;
        if (last) break;
      }
      this.kind = "flac";
      this.consume(at);
      this.sinceFrame = 0;
      return;
    }
    let from = 0;
    if (s4.startsWith("ID3")) {
      if (b.length < 10) return;
      from = 10 + (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f)) + (b[5] & 0x10 ? 10 : 0);
    }
    for (const [kind, at] of [["adts", adtsAt], ["mpeg", mpegAt]] as const) {
      for (let i = from; i < b.length; i++) {
        const f = at(b, i);
        if (f === "more") break;
        if (!f) continue;
        const g = at(b, i + f.len);
        if (g && g !== "more" && g.hz === f.hz) { this.kind = kind; return; }
      }
    }
    if (b.length >= AudioClock.detectBytes) this.toRate();
  }

  private frames(at: (b: Buffer, i: number) => Header): void {
    const b = this.pend;
    let i = 0;
    while (i < b.length) {
      const f = at(b, i);
      if (f === "more") break;
      if (!f || (this.locked && f.hz !== this.hz)) { this.locked = false; i++; continue; }
      if (i + f.len > b.length) break;
      if (!this.locked) {
        const g = at(b, i + f.len);
        if (g === "more") break;
        if (!g || g.hz !== f.hz) { i++; continue; }
        this.locked = true;
        this.hz = f.hz;
      }
      this.frame(this.pendAt + i, f.len, f.samples / f.hz);
      i += f.len;
    }
    this.consume(i);
  }

  private pages(): void {
    const b = this.pend;
    let i = 0;
    while (i + 27 <= b.length) {
      if (b[i] !== 0x4f || b.toString("latin1", i, i + 4) !== "OggS") {
        const next = b.indexOf("OggS", i + 1, "latin1");
        i = next < 0 ? Math.max(i + 1, b.length - 3) : next;
        continue;
      }
      const segs = b[i + 26];
      if (i + 27 + segs > b.length) break;
      let size = 27 + segs;
      for (let k = 0; k < segs; k++) size += b[i + 27 + k];
      if (i + size > b.length) break;
      const flags = b[i + 5], g = b.readBigInt64LE(i + 6), serial = b.readUInt32LE(i + 14), body = i + 27 + segs;
      if (flags & 2) {
        const id = b.toString("latin1", body, body + 8);
        let hz = 0, g0 = 0;
        if (id === "OpusHead") { hz = 48000; g0 = b.readUInt16LE(body + 10); }
        else if (id.startsWith("\x01vorbis")) hz = b.readUInt32LE(body + 12);
        else if (id.startsWith("\x7fFLAC") && body + 30 <= b.length) hz = (b[body + 27] << 12) | (b[body + 28] << 4) | (b[body + 29] >> 4);
        else if (id === "Speex   ") hz = b.readUInt32LE(body + 36);
        this.ogg = hz > 0 ? { serial, hz, g0, at: this.endSec } : null;
      } else if (this.ogg && g !== -1n && g !== 0n) {
        const pos = Number(g);
        if (this.ogg.g0 === null || serial !== this.ogg.serial || pos < this.ogg.g0) this.ogg = { ...this.ogg, serial, g0: pos, at: this.endSec };
        const t = this.ogg.at + (pos - this.ogg.g0!) / this.ogg.hz;
        this.frame(this.pendAt + i, size, Math.max(0, t - this.endSec));
      }
      i += size;
    }
    this.consume(i);
  }

  private flac(): void {
    const b = this.pend;
    let i = this.flacPrev ? Math.max(this.flacPrev.at - this.pendAt + 2, 0) : 0;
    let keep = this.flacPrev ? this.flacPrev.at - this.pendAt : b.length;
    for (; i < b.length; i++) {
      if (b[i] !== 0xff) continue;
      const h = flacAt(b, i, this.flacHz);
      if (h === "more") break;
      if (!h) continue;
      const p = this.flacPrev;
      const follows = p && p.variable === h.variable && h.number === (p.variable ? p.number + p.samples : p.number + 1);
      if (p && !follows && this.pendAt + i - p.at < 256 * 1024) continue;
      if (p && follows) this.frame(p.at, this.pendAt + i - p.at, p.samples / p.hz);
      this.flacPrev = { at: this.pendAt + i, samples: h.samples, hz: h.hz, number: h.number, variable: h.variable };
      keep = i;
      i += h.size - 1;
    }
    if (!this.flacPrev) keep = Math.max(0, b.length - 16);
    const settled = Math.max(0, keep);
    this.sinceFrame = this.flacPrev ? this.pendAt + b.length - this.flacPrev.at : this.sinceFrame;
    this.pend = b.subarray(settled);
    this.pendAt += settled;
    if (this.sinceFrame > AudioClock.lostBytes) this.toRate();
  }
}
