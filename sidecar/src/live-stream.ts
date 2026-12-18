import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { meloUserAgent } from "./acoustid";

const HLS_TYPE = /^(application\/(vnd\.apple\.mpegurl|x-mpegurl)|audio\/(x-)?mpegurl)$/i;
const isHlsType = (type: string) => HLS_TYPE.test(type.split(";")[0].trim());
const isHlsUrl = (url: string) => { try { return new URL(url).pathname.toLowerCase().endsWith(".m3u8"); } catch { return false; } };

interface HeaderReader { get(name: string): string | null }

const ICY = ["icy-metaint", "icy-name", "icy-br", "icy-genre", "icy-description", "icy-url", "icy-pub"];
const AUDIO = /^(audio\/(mpeg|mp3|aac|aacp|x-aac|ogg|opus|flac|x-flac|wav|x-wav|webm|mp4)|application\/ogg)$/i;
const STATION_SERVER = /\b(icecast|shoutcast)\b/i;

const tuning = {
  probeMs: 4000,
  skipMs: 1000,
  windowMs: 3000,
  liveRatio: 1.5,
};

export function setLiveTuningForTest(t: Partial<typeof tuning>): void { Object.assign(tuning, t); }

export function liveMark(status: number, h: HeaderReader): "live" | "file" | "unknown" {
  if (status === 206 || status < 200 || status >= 300) return "file";
  const type = (h.get("content-type") ?? "").split(";")[0].trim();
  if (isHlsType(type)) return "file";
  if (ICY.some((k) => h.get(k) !== null) || STATION_SERVER.test(h.get("server") ?? "")) return "live";
  if (h.get("content-length") !== null || h.get("content-range") !== null) return "file";
  if ((h.get("accept-ranges") ?? "").trim().toLowerCase() === "bytes") return "file";
  return AUDIO.test(type) ? "unknown" : "file";
}

export function looksLive(status: number, h: HeaderReader): boolean {
  return liveMark(status, h) === "live";
}

const MP3_RATES: Record<string, number[]> = {
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_HZ = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];
const ADTS_HZ = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

interface Mp3Frame { at: number; kbps: number; mpeg1: boolean; mono: boolean }
interface AdtsFrame { at: number; hz: number; length: number }

function id3End(b: Buffer): number {
  if (b.length < 10 || b.toString("latin1", 0, 3) !== "ID3") return 0;
  const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  return 10 + size + (b[5] & 0x10 ? 10 : 0);
}

function mp3At(b: Buffer, i: number): Mp3Frame | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, rate = b[i + 2] >> 4, hz = (b[i + 2] >> 2) & 3;
  if (ver === 1 || layer === 0 || rate === 0 || rate === 15 || hz === 3) return null;
  const l = 4 - layer, mpeg1 = ver === 3;
  const kbps = MP3_RATES[mpeg1 ? `1-${l}` : l === 1 ? "2-1" : "2-2"][rate];
  return { at: i, kbps, mpeg1, mono: (b[i + 3] >> 6) === 3 };
}

function adtsAt(b: Buffer, i: number): AdtsFrame | null {
  if (i + 7 > b.length || b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0) return null;
  const hz = ADTS_HZ[(b[i + 2] >> 2) & 0xf];
  const length = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
  return hz && length >= 7 ? { at: i, hz, length } : null;
}

function firstFrame<T extends { at: number }>(b: Buffer, at: (b: Buffer, i: number) => T | null, size: (f: T) => number): T | null {
  for (let i = id3End(b); i < Math.min(b.length, 64 * 1024); i++) {
    const f = at(b, i);
    if (!f) continue;
    const n = size(f);
    if (n > 0 && at(b, i + n)) return f;
  }
  return null;
}
const mp3Size = (f: Mp3Frame, b?: Buffer) => {
  const hz = b ? MP3_HZ[(b[f.at + 1] >> 3) & 3][(b[f.at + 2] >> 2) & 3] : 0;
  const pad = b ? (b[f.at + 2] >> 1) & 1 : 0;
  return hz ? Math.floor((f.mpeg1 ? 144000 : 72000) * f.kbps / hz) + pad : 0;
};

function box(b: Buffer, from: number, to: number, type: string): { at: number; end: number } | null {
  for (let i = from; i + 8 <= to;) {
    let size = b.readUInt32BE(i);
    const head = size === 1 ? 16 : 8;
    if (size === 1) { if (i + 16 > to) return null; size = Number(b.readBigUInt64BE(i + 8)); }
    if (size === 0) size = to - i;
    if (size < head) return null;
    if (b.toString("latin1", i + 4, i + 8) === type) return { at: i + head, end: Math.min(to, i + size) };
    i += size;
  }
  return null;
}

export function declaresLength(b: Buffer): boolean {
  if (b.length < 12) return false;
  const s4 = b.toString("latin1", 0, 4);
  if (s4 === "fLaC" && b.length >= 26 && (b[4] & 0x7f) === 0) {
    const total = (b[21] & 0x0f) * 2 ** 32 + b.readUInt32BE(22);
    return total > 0;
  }
  if (s4 === "RIFF" && b.toString("latin1", 8, 12) === "WAVE") {
    const riff = b.readUInt32LE(4);
    if (riff === 0 || riff === 0xffffffff) return false;
    for (let i = 12; i + 8 <= b.length;) {
      const id = b.toString("latin1", i, i + 4), size = b.readUInt32LE(i + 4);
      if (id === "data") return size > 0 && size !== 0xffffffff;
      i += 8 + size + (size & 1);
    }
    return false;
  }
  if (b.toString("latin1", 4, 8) === "ftyp") {
    const moov = box(b, 0, b.length, "moov");
    const mvhd = moov && box(b, moov.at, moov.end, "mvhd");
    if (!mvhd || mvhd.at + 32 > b.length) return false;
    return b[mvhd.at] === 1 ? b.readBigUInt64BE(mvhd.at + 24) > 0n : b.readUInt32BE(mvhd.at + 16) > 0;
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3) {
    for (let i = 4; i + 11 <= b.length; i++) {
      if (b[i] !== 0x44 || b[i + 1] !== 0x89) continue;
      if (b[i + 2] === 0x84) return b.readFloatBE(i + 3) > 0;
      if (b[i + 2] === 0x88) return b.readDoubleBE(i + 3) > 0;
    }
    return false;
  }
  const f = firstFrame(b, mp3At, (x) => mp3Size(x, b));
  if (!f) return false;
  const side = f.mpeg1 ? (f.mono ? 17 : 32) : (f.mono ? 9 : 17);
  const x = f.at + 4 + side;
  const tag = b.toString("latin1", x, x + 4);
  if ((tag === "Xing" || tag === "Info") && x + 12 <= b.length) return (b.readUInt32BE(x + 4) & 1) === 1 && b.readUInt32BE(x + 8) > 0;
  const v = f.at + 36;
  if (b.toString("latin1", v, v + 4) === "VBRI" && v + 18 <= b.length) return b.readUInt32BE(v + 14) > 0;
  return false;
}

export function bitrateOf(b: Buffer): number {
  if (b.length < 12) return 0;
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE") {
    const fmt = b.indexOf("fmt ", 12, "latin1");
    return fmt > 0 && fmt + 16 <= b.length ? b.readUInt32LE(fmt + 16) * 8 : 0;
  }
  const vorbis = b.indexOf("\x01vorbis", 0, "latin1");
  if (vorbis >= 0 && vorbis + 24 <= b.length) return Math.max(0, b.readInt32LE(vorbis + 20));
  const adts = firstFrame(b, adtsAt, (f) => f.length);
  if (adts) {
    let bytes = 0, frames = 0;
    for (let f: AdtsFrame | null = adts; f && frames < 32; f = adtsAt(b, f.at + f.length)) { bytes += f.length; frames++; }
    return Math.round(bytes * 8 / (frames * 1024 / adts.hz));
  }
  const mp3 = firstFrame(b, mp3At, (x) => mp3Size(x, b));
  return mp3 ? mp3.kbps * 1000 : 0;
}

type Reader = ReadableStreamDefaultReader<Uint8Array>;

async function readUntil(reader: Reader, until: number): Promise<Uint8Array | "late" | "end"> {
  const left = until - Date.now();
  if (left <= 0) return "late";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => { timer = setTimeout(() => r("late"), left); });
  try {
    const r = await Promise.race([reader.read(), late]);
    return r === "late" ? r : r.done ? "end" : r.value;
  } catch { return "end"; } finally { clearTimeout(timer); }
}

export async function arrivesLive(reader: Reader, brHint = 0): Promise<boolean> {
  const t0 = Date.now(), deadline = t0 + tuning.skipMs + tuning.windowMs + 1000;
  const head: Buffer[] = [];
  let headLen = 0, checked = false, bytes = 0, mark = -1, markAt = 0, bps = brHint;
  const check = (): boolean => {
    checked = true;
    const h = Buffer.concat(head);
    if (declaresLength(h)) return false;
    bps ||= bitrateOf(h);
    return bps > 0;
  };
  for (;;) {
    const c = await readUntil(reader, deadline);
    if (c === "end") return false;
    if (c === "late") break;
    bytes += c.byteLength;
    const now = Date.now();
    if (!checked) {
      head.push(Buffer.from(c)); headLen += c.byteLength;
      if ((headLen >= 8192 || now - t0 >= tuning.skipMs) && !check()) return false;
    }
    if (mark < 0) { if (now - t0 >= tuning.skipMs) { mark = bytes; markAt = now; } continue; }
    if (bytes - mark > 3 * bps / 8 * tuning.windowMs / 1000) return false;
    if (now - markAt >= tuning.windowMs) return (bytes - mark) / (bps / 8 * (now - markAt) / 1000) < tuning.liveRatio;
  }
  if (!checked && !check()) return false;
  if (mark < 0) return false;
  const span = Date.now() - markAt;
  return span >= tuning.windowMs && bytes > mark && (bytes - mark) / (bps / 8 * span / 1000) < tuning.liveRatio;
}

export interface LiveVerdict { live: boolean; later?: Promise<boolean> }

type Probe = (url: string) => Promise<LiveVerdict>;

export function icyHead(url: string, ms = tuning.probeMs): Promise<{ status: number; headers: Headers } | null> {
  return new Promise((resolve) => {
    let u: URL;
    try { u = new URL(url); } catch { resolve(null); return; }
    const tls = u.protocol === "https:";
    const port = Number(u.port) || (tls ? 443 : 80);
    const sock = tls ? tlsConnect({ host: u.hostname, port, servername: u.hostname }) : netConnect({ host: u.hostname, port });
    let got = Buffer.alloc(0);
    const done = (v: { status: number; headers: Headers } | null) => { clearTimeout(timer); sock.destroy(); resolve(v); };
    const timer = setTimeout(() => done(null), ms);
    sock.on(tls ? "secureConnect" : "connect", () =>
      sock.write(`GET ${u.pathname}${u.search} HTTP/1.0\r\nHost: ${u.host}\r\nIcy-MetaData: 1\r\nUser-Agent: ${meloUserAgent()}\r\n\r\n`));
    sock.on("data", (c: Buffer) => {
      got = Buffer.concat([got, c]);
      const end = got.indexOf("\r\n\r\n");
      if (end < 0 && got.length < 16384) return;
      const lines = got.subarray(0, end < 0 ? got.length : end).toString("latin1").split("\r\n");
      const m = /^(?:ICY|HTTP\/1\.[01]) (\d{3})/.exec(lines[0] ?? "");
      if (!m) { done(null); return; }
      const headers = new Headers();
      for (const l of lines.slice(1)) {
        const i = l.indexOf(":");
        if (i > 0) try { headers.append(l.slice(0, i).trim(), l.slice(i + 1).trim()); } catch { }
      }
      if (lines[0].startsWith("ICY") && !headers.has("icy-name")) headers.set("icy-name", "");
      done({ status: Number(m[1]), headers });
    });
    sock.on("error", () => done(null));
    sock.on("end", () => done(null));
  });
}
const fetchRefusedIcy = (e: unknown) => /HPE_INVALID_CONSTANT|HPE_INVALID_VERSION/.test(String((e as { cause?: { code?: string } })?.cause?.code ?? ""));

const probeStream: Probe = async (url) => {
  if (!/^https?:/i.test(url) || isHlsUrl(url)) return { live: false };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), tuning.probeMs);
  let r: Response;
  try {
    r = await fetch(url, { headers: { "Icy-MetaData": "1", "User-Agent": meloUserAgent() }, signal: ac.signal });
  } catch (e) {
    clearTimeout(timer);
    ac.abort();
    if (!fetchRefusedIcy(e)) return { live: false };
    const h = await icyHead(url);
    return { live: !!h && looksLive(h.status, h.headers) };
  }
  clearTimeout(timer);
  const mark = liveMark(r.status, r.headers);
  if (mark !== "unknown" || !r.body) { ac.abort(); return { live: mark === "live" }; }
  const reader = r.body.getReader();
  const later = arrivesLive(reader).catch(() => false).finally(() => { ac.abort(); reader.cancel().catch(() => {}); });
  return { live: false, later };
};

let probe: Probe = probeStream;

export function setLiveProbeForTest(f: Probe | null): void {
  probe = f ?? probeStream;
}

export function probeLive(url: string): Promise<LiveVerdict> {
  return probe(url);
}

export function mayBeLive(answer: { url?: unknown; duration?: unknown; live?: unknown; mime?: unknown }): boolean {
  if (answer.live === true || answer.live === false) return false;
  const url = typeof answer.url === "string" ? answer.url : "";
  if (!/^https?:/i.test(url) || isHlsUrl(url) || isHlsType(typeof answer.mime === "string" ? answer.mime : "")) return false;
  return !(typeof answer.duration === "number" && answer.duration > 0);
}
