import { AudioClock } from "../audio-clock";

export const LOSSY_CAP = 8 * 1024 * 1024;
export const LOSSLESS_CAP = 32 * 1024 * 1024;
const MAX_BOX = 4 * 1024 * 1024;

type Family = "detect" | "mp4" | "mkv" | "wav" | "frames";

class Window {
  start = 0;
  buf: Buffer = Buffer.alloc(0);
  pos = 0;
  private keepFrom = 0;
  push(b: Buffer): void {
    const from = this.pos;
    this.pos += b.length;
    if (this.pos <= this.keepFrom) { this.buf = Buffer.alloc(0); this.start = this.pos; return; }
    const skip = Math.max(0, this.keepFrom - from);
    const part = b.subarray(skip);
    if (!this.buf.length) { this.buf = part; this.start = from + skip; }
    else this.buf = Buffer.concat([this.buf, part]);
  }
  has(off: number, len: number): boolean { return off >= this.start && off + len <= this.pos; }
  at(off: number, len: number): Buffer { return this.buf.subarray(off - this.start, off - this.start + len); }
  drop(off: number): void {
    this.keepFrom = off;
    if (off <= this.start) return;
    if (off >= this.pos) { this.buf = Buffer.alloc(0); this.start = this.pos; return; }
    this.buf = this.buf.subarray(off - this.start);
    this.start = off;
  }
}

const LOSSLESS_MARKS = ["alac", "fLaC", "A_FLAC", "A_PCM", "A_ALAC", "\x7fFLAC"];

export class HeadSizer {
  total: number | undefined;
  how = "";
  private family: Family = "detect";
  private win = new Window();
  private clock = new AudioClock();
  private first = Buffer.alloc(0);
  private pushed = 0;
  private lossless = false;
  private exact: number | undefined;
  private pending = true;
  private ownDuration = 0;
  private rate = 0;
  private rateFrom = 0;
  private next = 0;
  private moofSeen = false;
  private scale = 0;
  private soundTrack = 0;
  private movieScale = 0;
  private t0: number | undefined;
  private mkvScale = 1_000_000;
  private clusterAt = -1;

  constructor(private secs: number, private duration = 0) {}

  cap(): number { return this.lossless ? LOSSLESS_CAP : LOSSY_CAP; }

  limit(): number | undefined {
    if (this.exact !== undefined) return Math.min(this.exact, this.cap());
    if (this.pending) return undefined;
    const e = this.estimate();
    return e === undefined ? undefined : Math.min(e, this.cap());
  }

  private estimate(): number | undefined {
    if (this.total && this.duration > 0) { this.how = "length over duration"; return Math.min(this.total, Math.ceil(this.total * this.secs / this.duration)); }
    if (this.rate > 0) { this.how = "container bitrate"; return Math.ceil(this.rateFrom + this.rate * this.secs); }
    if (this.total && this.ownDuration > 0) { this.how = "length over container duration"; return Math.min(this.total, Math.ceil(this.total * this.secs / this.ownDuration)); }
    this.how = "cap";
    return undefined;
  }

  push(chunk: Uint8Array): void {
    const b = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    this.pushed += b.length;
    if (this.first.length < 64 * 1024) {
      this.first = Buffer.concat([this.first, b.subarray(0, 64 * 1024 - this.first.length)]);
      const s = this.first.toString("latin1");
      if (LOSSLESS_MARKS.some((m) => s.includes(m))) this.lossless = true;
    }
    if (this.exact !== undefined) return;
    if (this.family === "detect") {
      this.win.push(b);
      if (!this.detect()) return;
      const held = this.win.buf;
      this.win = new Window();
      if ((this.family as Family) === "frames") { this.clock.push(held); this.frames(); return; }
      this.win.push(held);
    } else if (this.family === "frames") { this.clock.push(b); this.frames(); return; }
    else this.win.push(b);
    if (this.family === "mp4") this.mp4();
    else if (this.family === "mkv") this.mkv();
    else if (this.family === "wav") this.wav();
  }

  private detect(): boolean {
    const b = this.win.buf;
    if (b.length < 12) return false;
    const box = b.toString("latin1", 4, 8);
    if (["ftyp", "styp", "moov", "sidx", "moof", "free", "mdat"].includes(box)) this.family = "mp4";
    else if (b.readUInt32BE(0) === 0x1a45dfa3) this.family = "mkv";
    else if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE") { this.family = "wav"; this.lossless = true; }
    else {
      this.family = "frames";
      this.headers(b);
    }
    return true;
  }

  private frames(): void {
    const kind = this.clock.kind;
    if (kind === "flac") this.lossless = true;
    if (kind === "rate" || (this.clock.edge() === 0 && this.pushed > 1024 * 1024)) { this.pending = false; return; }
    if (kind === "detect" || this.clock.edge() < this.secs) return;
    this.exact = this.clock.byteAt(this.secs).byte;
    this.how = `decoded time (${kind})`;
  }

  private headers(b: Buffer): void {
    if (b.toString("latin1", 0, 4) === "fLaC" && b.length >= 8 + 18) {
      const d = 8, hz = (b[d + 10] << 12) | (b[d + 11] << 4) | (b[d + 12] >> 4);
      const samples = (b[d + 13] & 0x0f) * 2 ** 32 + b.readUInt32BE(d + 14);
      if (hz > 0 && samples > 0) this.ownDuration = samples / hz;
      this.lossless = true;
      return;
    }
    let i = 0;
    if (b.toString("latin1", 0, 3) === "ID3" && b.length >= 10)
      i = 10 + (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f)) + (b[5] & 0x10 ? 10 : 0);
    for (; i + 4 <= b.length && i < 64 * 1024; i++) {
      if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
      const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, hzi = (b[i + 2] >> 2) & 3;
      if (ver === 1 || layer !== 1 || hzi === 3) continue;
      const hz = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]][ver][hzi];
      const v1 = ver === 3, mono = (b[i + 3] >> 6) === 3, spf = v1 ? 1152 : 576;
      const x = i + 4 + (v1 ? (mono ? 17 : 32) : (mono ? 9 : 17));
      let frames = 0, bytes = 0;
      if (x + 16 <= b.length && /^(Xing|Info)$/.test(b.toString("latin1", x, x + 4))) {
        const flags = b.readUInt32BE(x + 4);
        let at = x + 8;
        if (flags & 1) { frames = b.readUInt32BE(at); at += 4; }
        if (flags & 2) bytes = b.readUInt32BE(at);
      } else if (i + 36 + 18 <= b.length && b.toString("latin1", i + 36, i + 40) === "VBRI") {
        bytes = b.readUInt32BE(i + 36 + 10);
        frames = b.readUInt32BE(i + 36 + 14);
      }
      if (frames > 0) {
        this.ownDuration = frames * spf / hz;
        if (bytes > 0) { this.rate = bytes / this.ownDuration; this.rateFrom = i; }
      }
      return;
    }
  }

  private wav(): void {
    let at = 12, byteRate = 0;
    for (;;) {
      if (!this.win.has(at, 8)) return;
      const id = this.win.at(at, 4).toString("latin1"), size = this.win.at(at + 4, 4).readUInt32LE(0);
      if (id === "fmt ") {
        if (!this.win.has(at + 8, 12)) return;
        byteRate = this.win.at(at + 16, 4).readUInt32LE(0);
      } else if (id === "data") {
        if (byteRate > 0) { this.exact = Math.ceil(at + 8 + byteRate * this.secs); this.how = "WAV byte rate"; }
        else this.pending = false;
        return;
      }
      at += 8 + size + (size & 1);
      if (at > 1024 * 1024) { this.pending = false; return; }
    }
  }

  private mp4(): void {
    for (;;) {
      const at = this.next;
      if (!this.win.has(at, 8)) { this.win.drop(at); return; }
      const h = this.win.at(at, 16 <= this.win.pos - at ? 16 : 8);
      let size = h.readUInt32BE(0), head = 8;
      const type = h.toString("latin1", 4, 8);
      if (size === 1) {
        if (h.length < 16) { this.win.drop(at); return; }
        size = Number(h.readBigUInt64BE(8)); head = 16;
      }
      if (size === 0 || size < head) { this.pending = false; return; }
      if (type === "moov" || type === "sidx" || type === "moof") {
        if (size > MAX_BOX) { this.pending = false; return; }
        if (!this.win.has(at, size)) { this.win.drop(at); return; }
        const body = this.win.at(at + head, size - head);
        if (type === "moov") this.moov(body);
        else if (type === "sidx") { if (this.sidx(body, at + size)) return; }
        else if (this.moof(body, at)) return;
      } else if (type === "mdat" && !this.moofSeen) {
        this.pending = false;
        return;
      }
      this.next = at + size;
    }
  }

  private moov(b: Buffer): void {
    let track = 0;
    walk(b, 0, b.length, (type, s, e) => {
      if (type === "mvhd") { const v = b[s]; this.movieScale = b.readUInt32BE(s + (v ? 20 : 12)); const dur = v ? Number(b.readBigUInt64BE(s + 24)) : b.readUInt32BE(s + 16); if (this.movieScale) this.ownDuration ||= dur / this.movieScale; }
      else if (type === "mehd" && this.movieScale) { const dur = b[s] ? Number(b.readBigUInt64BE(s + 4)) : b.readUInt32BE(s + 4); if (dur) this.ownDuration = dur / this.movieScale; }
      else if (type === "trak") {
        let id = 0, scale = 0, sound = false;
        walk(b, s, e, (t, ts) => {
          if (t === "tkhd") id = b.readUInt32BE(ts + (b[ts] ? 20 : 12));
          else if (t === "mdhd") scale = b.readUInt32BE(ts + (b[ts] ? 20 : 12));
          else if (t === "hdlr") sound ||= b.toString("latin1", ts + 8, ts + 12) === "soun";
        });
        if (sound && !track) { track = id; this.scale = scale; this.soundTrack = id; }
      }
    });
  }

  private sidx(b: Buffer, end: number): boolean {
    const v = b[0], scale = b.readUInt32BE(8);
    let at = v ? 32 : 24;
    if (b.length < at) return false;
    const first = v ? Number(b.readBigUInt64BE(20)) : b.readUInt32BE(16);
    const count = b.readUInt16BE(at - 2);
    if (!scale) return false;
    let off = end + first, t = 0;
    for (let k = 0; k < count && at + 12 <= b.length; k++, at += 12) {
      const ref = b.readUInt32BE(at);
      if (ref & 0x80000000) return false;
      off += ref & 0x7fffffff;
      t += b.readUInt32BE(at + 4);
      if (t / scale >= this.secs) break;
    }
    this.exact = off;
    this.how = "fMP4 segment index";
    return true;
  }

  private moof(b: Buffer, at: number): boolean {
    this.moofSeen = true;
    let time: number | undefined;
    walk(b, 0, b.length, (type, s, e) => {
      if (type !== "traf" || time !== undefined) return;
      let id = 0, base: number | undefined;
      walk(b, s, e, (t, ts) => {
        if (t === "tfhd") id = b.readUInt32BE(ts + 4);
        else if (t === "tfdt") base = b[ts] ? Number(b.readBigUInt64BE(ts + 4)) : b.readUInt32BE(ts + 4);
      });
      if (base !== undefined && (!this.soundTrack || id === this.soundTrack)) time = base;
    });
    if (time === undefined || !this.scale) return false;
    this.t0 ??= time;
    if ((time - this.t0) / this.scale < this.secs) return false;
    this.exact = at;
    this.how = "fMP4 fragment time";
    return true;
  }

  private mkv(): void {
    for (;;) {
      const at = this.next;
      const avail = this.win.pos - at;
      if (avail < 2) { this.win.drop(at); return; }
      const h = this.win.at(at, Math.min(12, avail));
      const id = vint(h, 0, true), sz = id && vint(h, id.len, false);
      if (!id || !sz) { if (avail >= 12) this.pending = false; else this.win.drop(at); return; }
      const head = id.len + sz.len;
      if (id.value === 0x18538067 || id.value === 0x1f43b675) {
        if (id.value === 0x1f43b675) this.clusterAt = at;
        this.next = at + head;
        continue;
      }
      if (sz.unknown) { this.pending = false; return; }
      if (id.value === 0x1549a966 || id.value === 0xe7) {
        if (sz.value > MAX_BOX) { this.pending = false; return; }
        if (!this.win.has(at, head + sz.value)) { this.win.drop(at); return; }
        const b = this.win.at(at + head, sz.value);
        if (id.value === 0xe7 && this.clusterAt >= 0) {
          const tc = b.length ? b.readUIntBE(0, Math.min(6, b.length)) : 0;
          this.t0 ??= tc;
          if ((tc - this.t0) * this.mkvScale / 1e9 >= this.secs) { this.exact = this.clusterAt; this.how = "Matroska cluster time"; return; }
        } else if (id.value === 0x1549a966) this.info(b);
      }
      this.next = at + head + sz.value;
    }
  }

  private info(b: Buffer): void {
    let at = 0, dur = 0;
    while (at < b.length) {
      const id = vint(b, at, true);
      if (!id) return;
      const sz = vint(b, at + id.len, false);
      if (!sz || sz.unknown) return;
      const s = at + id.len + sz.len;
      if (id.value === 0x2ad7b1 && sz.value <= 6) this.mkvScale = b.readUIntBE(s, sz.value) || 1_000_000;
      else if (id.value === 0x4489) dur = sz.value === 4 ? b.readFloatBE(s) : sz.value === 8 ? b.readDoubleBE(s) : 0;
      at = s + sz.value;
    }
    if (dur > 0) this.ownDuration = dur * this.mkvScale / 1e9;
  }
}

function vint(b: Buffer, at: number, isId: boolean): { value: number; len: number; unknown?: boolean } | null {
  if (at >= b.length) return null;
  const lead = b[at];
  let len = 1;
  while (len <= 8 && !(lead & (0x80 >> (len - 1)))) len++;
  if (len > (isId ? 4 : 8) || at + len > b.length) return null;
  let value = isId ? lead : lead & (0xff >> len), ones = (lead & (0xff >> len)) === (0xff >> len);
  for (let k = 1; k < len; k++) { value = value * 256 + b[at + k]; if (b[at + k] !== 0xff) ones = false; }
  return { value, len, ...(!isId && ones ? { unknown: true } : {}) };
}

function walk(b: Buffer, from: number, to: number, f: (type: string, start: number, end: number) => void): void {
  let at = from;
  while (at + 8 <= to) {
    let size = b.readUInt32BE(at), head = 8;
    const type = b.toString("latin1", at + 4, at + 8);
    if (size === 1 && at + 16 <= to) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; }
    else if (size === 0) size = to - at;
    if (size < head || at + size > to) return;
    f(type, at + head, at + size);
    if (["mdia", "mvex"].includes(type)) walk(b, at + head, at + size, f);
    at += size;
  }
}
