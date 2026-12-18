import { closeSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statfsSync, writeSync } from "node:fs";
import type http from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { relayOrigin, relayRoute } from "./stream-relay";
import { meloUserAgent } from "./acoustid";
import { AudioClock } from "./audio-clock";
import { appName } from "./env";

const tuning = {
  segment: 4 * 1024 * 1024,
  cap: 1024 * 1024 * 1024,
  minFree: 2 * 1024 * 1024 * 1024,
  freeCheckMs: 30_000,
  retryMs: [1000, 2000, 4000, 8000, 16000, 30000],
  firstMs: 10_000,
  idleMs: 15_000,
  leadSeconds: 2,
  most: 3,
  settleMs: 3000,
};

export function setTimeshiftTuningForTest(t: Partial<typeof tuning>): void { Object.assign(tuning, t); }

const log = (m: string) => console.error(`[timeshift] ${m}`);

export function timeshiftRoot(env: NodeJS.ProcessEnv = process.env, name = appName()): string {
  if (env.MELO_CONFIG_DIR) return join(env.MELO_CONFIG_DIR, "tmp", "timeshift");
  if (process.platform === "linux") return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), name, "timeshift");
  return join(tmpdir(), `${name}-timeshift`);
}

const MP3_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

export function mp3Rate(b: Uint8Array): number {
  for (let i = 0; i + 3 < b.length; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, idx = b[i + 2] >> 4;
    if (version === 1 || layer !== 1 || idx === 0 || idx === 15 || ((b[i + 2] >> 2) & 3) === 3) continue;
    return (version === 3 ? MP3_V1 : MP3_V2)[idx] * 125;
  }
  return 0;
}

export function streamTitleOf(block: Buffer): string | null {
  const text = block.toString("utf8").replace(/\0+$/, "");
  const m = /StreamTitle='(.*?)';/s.exec(text);
  return m ? m[1].trim() : null;
}

export class IcyReader {
  private left: number;
  private metaLeft = -1;
  private meta: Buffer[] = [];
  constructor(private metaint: number, private onTitle: (title: string) => void) { this.left = metaint; }
  audio(chunk: Uint8Array): Buffer[] {
    const out: Buffer[] = [];
    let b = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    while (b.length) {
      if (this.metaLeft < 0 && this.left > 0) {
        const n = Math.min(this.left, b.length);
        out.push(b.subarray(0, n));
        this.left -= n;
        b = b.subarray(n);
      } else if (this.metaLeft < 0) {
        this.metaLeft = b[0] * 16;
        b = b.subarray(1);
        if (this.metaLeft === 0) { this.metaLeft = -1; this.left = this.metaint; }
      } else {
        const n = Math.min(this.metaLeft, b.length);
        this.meta.push(b.subarray(0, n));
        this.metaLeft -= n;
        b = b.subarray(n);
        if (this.metaLeft === 0) {
          const title = streamTitleOf(Buffer.concat(this.meta));
          this.meta = [];
          this.metaLeft = -1;
          this.left = this.metaint;
          if (title !== null) this.onTitle(title);
        }
      }
    }
    return out;
  }
}

export function oggHead(b: Buffer): Buffer | null {
  let at = 0;
  while (at + 27 <= b.length) {
    if (b.toString("latin1", at, at + 4) !== "OggS") return null;
    const segments = b[at + 26];
    if (at + 27 + segments > b.length) return null;
    let size = 27 + segments;
    for (let i = 0; i < segments; i++) size += b[at + 27 + i];
    const granule = b.readBigInt64LE(at + 6);
    if (granule !== 0n && granule !== -1n) return at > 0 ? b.subarray(0, at) : null;
    at += size;
  }
  return null;
}

class Recording {
  readonly id = randomUUID().slice(0, 8);
  readonly dir: string;
  private fds = new Map<number, number>();
  first = 0;
  total = 0;
  rate = 16000;
  readonly clock = new AudioClock();
  private rateKnown = false;
  private measure: { at: number; bytes: number } | null = null;
  type = "audio/mpeg";
  titles: Array<{ at: number; title: string }> = [];
  private arrivals: Array<{ sec: number; ms: number }> = [];
  gaps: number[] = [];
  head: Buffer | null = null;
  private opening: Buffer[] | null = [];
  private ac = new AbortController();
  private waiters = new Set<() => void>();
  closed = false;
  used = Date.now();
  private full = false;
  private freeAt = 0;
  private started: Promise<void>;
  private gotFirst!: () => void;

  constructor(readonly source: string, root: string) {
    this.dir = join(root, String(process.pid), this.id);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.started = new Promise((r) => { this.gotFirst = r; });
    void this.run();
  }

  async settled(): Promise<void> {
    const until = Date.now() + tuning.settleMs;
    while (Date.now() < until && !this.closed) {
      const now = Date.now(), back = this.arrivals.find((x) => x.ms >= now - 500);
      if (back && now - this.arrivals[0].ms >= 500 && (this.clock.edge() - back.sec) / Math.max(0.1, (now - back.ms) / 1000) < 1.5) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async ready(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<false>((r) => { timer = setTimeout(() => r(false), tuning.firstMs); });
    try { return await Promise.race([this.started.then(() => true), late]); }
    finally { clearTimeout(timer); }
  }

  oldest(): number { return this.first * tuning.segment; }
  seconds(bytes: number): number { return this.clock.secondsAt(bytes); }
  edge(): number { return this.clock.edge(); }
  start(): number { return this.clock.startAt(this.oldest()); }
  at(sec: number): { byte: number; sec: number } { return this.clock.byteAt(sec, this.oldest()); }
  pace(): number { return this.clock.average() || this.rate; }

  titleAt(byte: number): string {
    let t = "";
    for (const x of this.titles) { if (x.at > byte) break; t = x.title; }
    return t;
  }

  private async run(): Promise<void> {
    let attempt = 0;
    while (!this.closed) {
      let ended = "ended";
      try {
        const r = await fetch(this.source, { headers: { "Icy-MetaData": "1", "User-Agent": meloUserAgent() }, signal: this.ac.signal });
        if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
        this.type = (r.headers.get("content-type") || this.type).split(";")[0].trim();
        const br = Number(r.headers.get("icy-br")?.split(",")[0]);
        if (!this.rateKnown && br > 0 && br <= 1500) { this.rate = br * 125; this.rateKnown = true; this.clock.setRate(this.rate); }
        const metaint = Number(r.headers.get("icy-metaint"));
        const icy = metaint > 0 ? new IcyReader(metaint, (t) => this.title(t)) : null;
        const reader = r.body.getReader();
        for (;;) {
          let timer: NodeJS.Timeout | undefined;
          const idle = new Promise<"idle">((ok) => { timer = setTimeout(() => ok("idle"), tuning.idleMs); });
          const got = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
          if (got === "idle") { ended = "silent"; void reader.cancel().catch(() => {}); break; }
          if (got.done || this.closed) break;
          for (const part of icy ? icy.audio(got.value) : [Buffer.from(got.value)]) this.append(part);
          attempt = 0;
        }
      } catch (e) {
        if (this.closed) break;
        ended = String((e as Error)?.message ?? e).split("\n")[0];
      }
      if (this.closed) break;
      this.gaps.push(this.total);
      this.clock.gap();
      const wait = tuning.retryMs[Math.min(attempt++, tuning.retryMs.length - 1)];
      log(`${this.id} ${ended}; reconnecting in ${wait} ms, gap at byte ${this.total}`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  private title(t: string): void {
    if (this.titles.at(-1)?.title === t) return;
    this.titles.push({ at: this.total, title: t });
    while (this.titles.length > 1 && this.titles[1].at <= this.oldest()) this.titles.shift();
  }

  private append(buf: Buffer): void {
    if (!buf.length) return;
    if (this.total === 0) {
      if (!this.rateKnown && /mpeg|mp3/i.test(this.type)) {
        const r = mp3Rate(buf);
        if (r) { this.rate = r; this.rateKnown = true; this.clock.setRate(r); }
      }
    }
    if (this.opening) {
      this.opening.push(buf);
      const so = Buffer.concat(this.opening);
      const h = so.toString("latin1", 0, 4) === "OggS" ? oggHead(so) : null;
      if (h) this.head = Buffer.from(h);
      if (h || so.toString("latin1", 0, 4) !== "OggS" || so.length > 256 * 1024) this.opening = null;
    }
    this.measureRate(buf.length);
    let b = buf;
    while (b.length) {
      const seg = Math.floor(this.total / tuning.segment), off = this.total % tuning.segment;
      const n = Math.min(tuning.segment - off, b.length);
      writeSync(this.fd(seg), b, 0, n, off);
      this.total += n;
      b = b.subarray(n);
    }
    this.clock.push(buf);
    this.trim();
    const now = Date.now(), last = this.arrivals.at(-1);
    if (!last || now - last.ms >= 100) this.arrivals.push({ sec: this.clock.edge(), ms: now });
    while (this.arrivals.length > 50) this.arrivals.shift();
    if (this.total === buf.length) this.gotFirst();
    for (const w of [...this.waiters]) w();
  }

  private measureRate(n: number): void {
    if (this.rateKnown) return;
    const now = Date.now();
    if (!this.measure) { this.measure = { at: now, bytes: -1 }; return; }
    const since = now - this.measure.at;
    if (this.measure.bytes < 0 && since >= 5000) this.measure = { at: now, bytes: this.total + n };
    else if (this.measure.bytes >= 0 && since >= 10_000) {
      const r = (this.total + n - this.measure.bytes) / (since / 1000);
      if (r > 1000) { this.rate = r; this.rateKnown = true; this.clock.setRate(r); log(`${this.id} measured ${Math.round(r * 8 / 1000)} kbps`); }
    }
  }

  private fd(seg: number): number {
    let fd = this.fds.get(seg);
    if (fd === undefined) {
      fd = openSync(join(this.dir, `${seg}`), "w+", 0o600);
      this.fds.set(seg, fd);
    }
    return fd;
  }

  private trim(): void {
    const now = Date.now();
    if (now - this.freeAt >= tuning.freeCheckMs) {
      this.freeAt = now;
      try {
        const st = statfsSync(this.dir);
        const short = Number(st.bavail) * Number(st.bsize) < tuning.minFree;
        if (short && !this.full) log(`${this.id} the disk has under ${tuning.minFree >> 30} GB free; the recording grows no further`);
        this.full = short;
      } catch { }
    }
    const last = Math.floor(Math.max(0, this.total - 1) / tuning.segment);
    const kept = (last - this.first + 1) * tuning.segment;
    const room = this.full ? Math.max(2 * tuning.segment, kept - tuning.segment) : tuning.cap;
    while ((last - this.first + 1) * tuning.segment > room && this.first < last) this.drop(this.first++);
    this.clock.trim(this.oldest());
  }

  private drop(seg: number): void {
    const fd = this.fds.get(seg);
    if (fd !== undefined) { try { closeSync(fd); } catch { } this.fds.delete(seg); }
    try { rmSync(join(this.dir, `${seg}`), { force: true }); } catch { }
  }

  read(pos: number, max: number): Buffer {
    const seg = Math.floor(pos / tuning.segment), off = pos % tuning.segment;
    const n = Math.min(max, tuning.segment - off, this.total - pos);
    const fd = this.fds.get(seg);
    if (n <= 0 || fd === undefined) return Buffer.alloc(0);
    const b = Buffer.alloc(n);
    const got = readSync(fd, b, 0, n, off);
    return b.subarray(0, got);
  }

  nextPage(pos: number): number {
    let at = pos;
    while (at < this.total) {
      const b = this.read(at, 64 * 1024);
      if (!b.length) break;
      const i = b.indexOf("OggS", 0, "latin1");
      if (i >= 0) return at + i;
      at += Math.max(1, b.length - 3);
    }
    return pos;
  }

  wait(ms: number): Promise<void> {
    return new Promise((r) => {
      const done = () => { clearTimeout(t); this.waiters.delete(done); r(); };
      const t = setTimeout(done, ms);
      this.waiters.add(done);
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ac.abort();
    for (const seg of [...this.fds.keys()]) this.drop(seg);
    try { rmSync(this.dir, { recursive: true, force: true }); } catch { }
    for (const w of [...this.waiters]) w();
  }
}

const recordings = new Map<string, Recording>();
const byId = new Map<string, Recording>();

export interface Opened { url: string; from: number; at: number; rate: number; start: number; edge: number }

export async function openTimeshift(source: string, from: number | "live"): Promise<Opened> {
  let rec = recordings.get(source);
  if (!rec || rec.closed) {
    rec = new Recording(source, timeshiftRoot());
    recordings.set(source, rec);
    byId.set(rec.id, rec);
    log(`${rec.id} recording a station`);
    while (recordings.size > tuning.most) {
      const oldest = [...recordings.values()].sort((a, b) => a.used - b.used)[0];
      closeTimeshift(oldest.source);
    }
    if (!(await rec.ready())) {
      closeTimeshift(source);
      throw new Error("The station sent nothing.");
    }
    if (from === "live") await rec.settled();
  }
  rec.used = Date.now();
  const edge = rec.edge();
  const at = rec.at(from === "live" ? edge - tuning.leadSeconds : from);
  return { url: `${await relayOrigin()}/t/${rec.id}/${at.byte}`, from: at.byte, at: at.sec, rate: rec.pace(),
           start: rec.start(), edge };
}

export interface ShiftState { rate: number; start: number; edge: number; title: string; gaps: number; fromAt?: number }

export function timeshiftState(source: string, q: { at?: number; second?: number; from?: number } = {}): ShiftState | null {
  const rec = recordings.get(source);
  if (!rec || rec.closed) return null;
  const byte = q.second !== undefined ? rec.at(q.second).byte : q.at ?? rec.total;
  return { rate: rec.pace(), start: rec.start(), edge: rec.edge(), title: rec.titleAt(byte), gaps: rec.gaps.length,
           ...(q.from !== undefined ? { fromAt: rec.seconds(q.from) } : {}) };
}

export function closeTimeshift(source: string): void {
  const rec = recordings.get(source);
  if (!rec) return;
  recordings.delete(source);
  byId.delete(rec.id);
  rec.close();
  log(`${rec.id} closed`);
}

export function closeAllTimeshift(): void {
  for (const s of [...recordings.keys()]) closeTimeshift(s);
}
process.on("exit", () => {
  closeAllTimeshift();
  try { rmSync(join(timeshiftRoot(), String(process.pid)), { recursive: true, force: true }); } catch { }
});

export function sweepTimeshift(root = timeshiftRoot()): number {
  let gone = 0;
  let names: string[];
  try { names = readdirSync(root); } catch { return 0; }
  for (const name of names) {
    const pid = Number(name);
    if (pid === process.pid) continue;
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); continue; } catch (e) { if ((e as NodeJS.ErrnoException).code === "EPERM") continue; }
    }
    try { rmSync(join(root, name), { recursive: true, force: true }); gone++; } catch { }
  }
  return gone;
}

relayRoute("t", async (rest: string, req: http.IncomingMessage, res: http.ServerResponse) => {
  const [id, fromRaw] = rest.split("/");
  const rec = byId.get(id);
  if (!rec || rec.closed) { res.writeHead(404); res.end(); return; }
  let pos = Math.max(rec.oldest(), Math.min(rec.total, Number(fromRaw) || 0));
  let closed = false;
  let wake: (() => void) | null = null;
  res.on("close", () => { closed = true; wake?.(); });
  res.writeHead(200, { "content-type": rec.type, "accept-ranges": "none", "cache-control": "no-cache" });
  const t0 = Date.now(), from = pos;
  const write = async (b: Buffer) => {
    if (!res.write(b) && !closed) await new Promise<void>((ok) => { wake = ok; res.once("drain", ok); });
  };
  if (rec.head && pos > 0) { await write(rec.head); pos = rec.nextPage(Math.max(pos, rec.head.length)); }
  let sent = 0;
  while (!closed && !rec.closed) {
    if (pos < rec.oldest()) { log(`${rec.id} the reading fell behind the oldest byte; it goes on from there`); pos = rec.oldest(); }
    if (pos >= rec.total) { await rec.wait(1000); continue; }
    const b = rec.read(pos, 64 * 1024);
    if (!b.length) { await rec.wait(1000); continue; }
    pos += b.length;
    sent += b.length;
    await write(b);
  }
  res.end();
  log(`${rec.id} reading from byte ${from} ended: sent ${sent} in ${Date.now() - t0} ms`);
});
