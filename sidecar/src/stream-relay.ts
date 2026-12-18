import http from "node:http";
import { randomUUID } from "node:crypto";
import { closeSync, copyFileSync, mkdirSync, openSync, read as readFd, readdirSync, rmSync, write as writeFd, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { notify } from "./rpc";
import { looksLive } from "./live-stream";
import { appName } from "./env";
import { memoryLevers, type HeldWhere } from "./memory-levers";

interface Entry {
  url: string;
  headers?: Record<string, string>;
  videoId?: string;
  onUpstreamError?: (status: number) => void;
  dropped?: boolean;
  live?: boolean;
  store?: Store;
  seconds?: number;
  noHold?: boolean;
  hold?: boolean;
  size?: number;
  sized?: boolean;
  sizing?: Promise<void>;
  redirect?: boolean;
}

const STORES_KEPT = 3;
interface Store {
  total: number;
  buf?: Buffer;
  path?: string;
  fd?: number;
  users: number;
  filled: number;
  type: string | null;
  running: boolean;
  failed?: { status: number; why: string; timeout: boolean };
  chunk: Pending | null;
  waiters: Set<() => void>;
  playerAt: number;
  madeAt: number;
  closed: boolean;
}
const stores = new Set<Entry>();

function wakeStore(st: Store): void {
  const w = [...st.waiters];
  st.waiters.clear();
  for (const f of w) f();
}

function unuse(st: Store): void {
  if (st.users > 0) st.users--;
  if (!st.closed || st.users > 0 || st.fd === undefined) return;
  try { closeSync(st.fd); } catch { }
  st.fd = undefined;
  try { rmSync(st.path!, { force: true }); } catch { }
}

function dropStore(e: Entry): void {
  const st = e.store;
  if (!st) return;
  st.closed = true;
  st.chunk?.ctrl.abort();
  wakeStore(st);
  e.store = undefined;
  stores.delete(e);
  st.users++;
  unuse(st);
}

const sizeOf = (e: Entry): number | undefined => byteCount(/[?&]clen=(\d+)/.exec(e.url)?.[1]) ?? e.size;
const secondsOf = (e: Entry): number | undefined => {
  const d = Number(/[?&]dur=([\d.]+)/.exec(e.url)?.[1]);
  return Number.isFinite(d) && d > 0 ? d : e.seconds;
};

export interface HoldPolicy {
  where: HeldWhere;
  seconds: number;
  memoryBytes: number;
  diskBytes: number;
}

const MAX_RATE = 768 * 1024;

export function holdPlace(p: HoldPolicy, total: number, seconds?: number): "memory" | "disk" | null {
  if (p.where === "off" || total <= 0) return null;
  if (seconds !== undefined && seconds > p.seconds) return null;
  if (total > p.seconds * MAX_RATE) return null;
  if ((p.where === "both" || p.where === "memory") && total <= p.memoryBytes) return "memory";
  if ((p.where === "both" || p.where === "disk") && total <= p.diskBytes) return "disk";
  return null;
}

const MB = 1024 * 1024;
let policyOverride: HoldPolicy | null = null;
function holdPolicy(): HoldPolicy {
  if (policyOverride) return policyOverride;
  let l;
  try { l = memoryLevers(); } catch { l = memoryLevers({}); }
  return { where: l.heldSongs, seconds: l.heldMinutes * 60, memoryBytes: l.heldMemoryMb * MB, diskBytes: l.heldDiskMb * MB };
}

export function setHoldPolicyForTest(p: HoldPolicy | null): void {
  policyOverride = p;
}

let heldRoot: string | null = null;
let runDir: string | null = null;

export function heldRootOf(env: NodeJS.ProcessEnv = process.env, name = appName()): string {
  if (env.MELO_CACHE_DIR) return join(env.MELO_CACHE_DIR, "held");
  if (env.MELO_CONFIG_DIR) return join(env.MELO_CONFIG_DIR, "cache", "held");
  if (process.platform === "linux") return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), name, "held");
  if (process.platform === "win32") return join(env.LOCALAPPDATA || tmpdir(), name, "cache", "held");
  return join(homedir(), "Library", "Caches", name, "held");
}

export function setHeldRootForTest(dir: string | null): void {
  heldRoot = dir;
  runDir = null;
  swept = null;
}

const alive = (pid: number): boolean => {
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

let swept: string | null = null;
export function sweepHeld(): number {
  const root = heldRoot ?? heldRootOf();
  if (swept === root) return 0;
  swept = root;
  let names: string[];
  try { names = readdirSync(root); } catch { return 0; }
  let gone = 0;
  for (const name of names) {
    const pid = Number(name);
    if (Number.isInteger(pid) && pid > 0 && alive(pid)) continue;
    try { rmSync(join(root, name), { recursive: true, force: true }); gone++; } catch { }
  }
  return gone;
}

export function heldDir(): string {
  if (runDir) return runDir;
  sweepHeld();
  const dir = join(heldRoot ?? heldRootOf(), String(process.pid));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  runDir = dir;
  return dir;
}

process.once("exit", () => { if (runDir) try { rmSync(runDir, { recursive: true, force: true }); } catch { } });

const diskHeld = (but?: Entry): number =>
  [...stores].reduce((n, x) => n + (x !== but && x.store?.path ? x.store.total : 0), 0);

const oldestBut = (e: Entry, where?: (x: Entry) => boolean): Entry | undefined =>
  [...stores].filter((x) => x !== e && (!where || where(x)))
    .sort((a, b) => (a.store!.playerAt - b.store!.playerAt) || (a.store!.madeAt - b.store!.madeAt))[0];

function storeFor(e: Entry, player: boolean, make = true): Store | undefined {
  if (!e.store) {
    if (!make || e.noHold) return undefined;
    const total = sizeOf(e);
    if (total === undefined) return undefined;
    const policy = holdPolicy();
    const place = holdPlace(policy, total, secondsOf(e));
    if (!place) return undefined;
    const st: Store = { total, users: 0, filled: 0, type: null, running: false, chunk: null,
                        waiters: new Set(), playerAt: 0, madeAt: Date.now(), closed: false };
    if (place === "memory") st.buf = Buffer.allocUnsafe(total);
    else {
      while (diskHeld(e) + total > policy.diskBytes) {
        const x = oldestBut(e, (o) => !!o.store?.path);
        if (!x) break;
        dropStore(x);
      }
      try {
        st.path = join(heldDir(), `${randomUUID()}.part`);
        st.fd = openSync(st.path, "w+", 0o600);
      } catch (err) {
        console.error(`[relay] no disk hold: ${String(err).split("\n")[0]}`);
        return undefined;
      }
    }
    e.store = st;
    stores.add(e);
    while (stores.size > STORES_KEPT) dropStore(oldestBut(e)!);
  }
  if (player) e.store.playerAt = Date.now();
  return e.store;
}

export function holdPolicyChanged(): void {
  const p = holdPolicy();
  for (const e of [...stores]) {
    const st = e.store!;
    if (holdPlace(p, st.total, secondsOf(e)) !== (st.buf ? "memory" : "disk")) dropStore(e);
  }
  while (diskHeld() > p.diskBytes) {
    const x = [...stores].filter((o) => o.store?.path)
      .sort((a, b) => (a.store!.playerAt - b.store!.playerAt) || (a.store!.madeAt - b.store!.madeAt))[0];
    if (!x) break;
    dropStore(x);
  }
}

const writeAt = promisify(writeFd);
const readAt = promisify(readFd);

async function putStore(st: Store, v: Uint8Array, at: number): Promise<void> {
  if (st.buf) { st.buf.set(v, at); return; }
  let done = 0;
  while (done < v.byteLength) {
    const { bytesWritten } = await writeAt(st.fd!, v, done, v.byteLength - done, at + done);
    done += bytesWritten;
  }
}

async function takeStore(st: Store, from: number, to: number): Promise<Uint8Array> {
  if (st.buf) return st.buf.subarray(from, to);
  const out = Buffer.allocUnsafe(to - from);
  let got = 0;
  while (got < out.length) {
    const { bytesRead } = await readAt(st.fd!, out, got, out.length - got, from + got);
    if (!bytesRead) throw new Error("held file short");
    got += bytesRead;
  }
  return out;
}

async function fillStore(e: Entry, t: string, first?: Pending): Promise<void> {
  const st = e.store;
  if (!st || st.running || st.filled >= st.total) { first?.ctrl.abort(); return; }
  st.running = true;
  st.users++;
  st.failed = undefined;
  let retries = 0;
  while (!st.closed && st.filled < st.total) {
    const from = st.filled;
    const p = first?.from === from ? first : startChunk(e, from, Math.min(from + tuning.chunk - 1, st.total - 1));
    if (first && first !== p) first.ctrl.abort();
    first = undefined;
    st.chunk = p;
    let received = 0;
    try {
      const up = await p.res;
      if (!(up.status === 206 || (up.status === 200 && from === 0))) {
        p.ctrl.abort();
        console.error(`[relay] ${t} upstream ${up.status} at byte ${from}`);
        if (!st.closed) e.onUpstreamError?.(up.status);
        st.failed = { status: up.status, why: `upstream ${up.status}`, timeout: false };
        break;
      }
      st.type ??= up.headers.get("content-type");
      for (;;) {
        await more(p);
        if (st.closed) break;
        const v = p.parts.shift();
        if (!v) {
          if (p.err !== undefined) throw p.err;
          break;
        }
        p.held -= v.byteLength;
        signal(p);
        const n = Math.min(v.byteLength, st.total - st.filled);
        try { await putStore(st, v.subarray(0, n), st.filled); } catch (err) {
          if (st.closed) break;
          console.error(`[relay] ${t} disk hold dropped: ${String(err).split("\n")[0]}`);
          e.noHold = true;
          p.ctrl.abort();
          dropStore(e);
          break;
        }
        if (st.closed) break;
        st.filled += n;
        received += n;
        wakeStore(st);
      }
      if (st.closed) break;
      if (received === 0) throw new Error("empty body");
      retries = 0;
    } catch (err) {
      if (st.closed) break;
      const reason = p.why ?? `error ${String(err).split("\n")[0]}`;
      if (retries >= tuning.retries) {
        console.error(`[relay] ${t} gave up at byte ${st.filled}: ${reason}`);
        st.failed = { status: p.why ? 504 : 502, why: reason, timeout: !!p.why };
        break;
      }
      retries++;
      console.error(`[relay] ${t} retry ${retries}/${tuning.retries} at byte ${st.filled}: ${reason}`);
    }
  }
  st.chunk = null;
  st.running = false;
  if (!st.closed && st.filled >= st.total) console.error(`[relay] ${t} held whole (${st.total} bytes${st.path ? " on disk" : ""})`);
  wakeStore(st);
  unuse(st);
}

async function serveStored(e: Entry, st: Store, t: string, relayed: string, isScan: boolean,
                           req: http.IncomingMessage, res: http.ServerResponse, startPos: number, clientEnd: number): Promise<void> {
  const t0 = Date.now();
  let closed = false;
  let wake: (() => void) | null = null;
  res.on("close", () => { closed = true; wake?.(); });
  st.users++;
  try { await serveHeld(); } finally { unuse(st); }
  async function serveHeld(): Promise<void> {
    const last = Math.min(clientEnd, st.total - 1);
    const change = () => new Promise<void>((r) => { wake = r; st.waiters.add(r); });
    const kick = () => { if (!st.running && st.filled < st.total && !st.closed) void fillStore(e, t); };
    if (startPos < st.total && st.filled <= last) kick();
    let ending: Ending = "complete";
    let sent = 0;
    let pos = startPos;
    while (!closed && startPos < st.total && st.filled <= startPos && st.running && !st.closed) await change();
    if (closed) ending = "client closed";
    else if (startPos < st.total && st.filled <= startPos) {
      const f = st.failed ?? { status: 502, why: "dropped", timeout: false };
      res.writeHead(f.status === 403 ? 403 : f.timeout ? 504 : 502);
      ending = f.timeout ? "timeout" : "upstream error";
    } else {
      const head = openHead(!!req.headers.range, startPos, clientEnd, st.total, st.type);
      res.writeHead(head.status, head.headers);
      if (head.status === 416) console.error(`[relay] ${t} 416 range=${req.headers.range} size=${st.total}`);
      else {
        console.error(`[relay] ${t} open range=${req.headers.range ?? "none"} status=${res.statusCode} size=${st.total} held=${st.filled}`);
        if (e.dropped && !isScan) {
          e.dropped = false;
          notify("stream/resumed", { url: relayed, videoId: e.videoId ?? "" });
        }
        while (pos <= last && !closed) {
          if (pos < st.filled) {
            const to = Math.min(st.filled, last + 1, pos + 256 * 1024);
            let v: Uint8Array;
            try { v = await takeStore(st, pos, to); } catch (err) {
              console.error(`[relay] ${t} held read failed: ${String(err).split("\n")[0]}`);
              ending = "upstream error";
              break;
            }
            if (closed) break;
            pos = to;
            sent += v.byteLength;
            if (!res.write(v) && !closed) await new Promise<void>((r) => { wake = r; res.once("drain", r); });
            continue;
          }
          if (!st.running) {
            if (st.closed || st.failed) { ending = st.failed?.timeout ? "timeout" : "upstream error"; break; }
            kick();
          }
          await change();
        }
        if (closed && ending === "complete" && pos <= last) ending = "client closed";
      }
    }
    const failed = ending === "upstream error" || ending === "timeout";
    if (failed && res.headersSent && res.statusCode < 400 && !isScan) {
      e.dropped = true;
      notify("stream/dropped", { url: relayed, videoId: e.videoId ?? "", at: pos });
    }
    if (ending === "complete" || res.statusCode >= 400) res.end();
    else res.destroy();
    const status = res.statusCode >= 400 ? ` status=${res.statusCode}` : "";
    console.error(`[relay] ${t} end sent=${sent} in ${Date.now() - t0}ms ${ending}${status}`);
  }
}

const entries = new Map<string, Entry>();
let server: http.Server | null = null;
let port = 0;

const idByUrl = new Map<string, string>();

const evicted = new Map<string, string>();

const tuning = {
  chunk: 1024 * 1024,
  headersMs: 15_000,
  idleMs: 15_000,
  retries: 2,
};

export function setRelayTuningForTest(t: Partial<typeof tuning>): void {
  Object.assign(tuning, t);
}

export function clientRange(header: string | undefined): { start: number; end: number } | null | "inverted" {
  const m = /bytes=(\d+)-(\d+)?/.exec(header || "");
  if (!m) return null;
  const start = Number(m[1]), end = m[2] ? Number(m[2]) : Infinity;
  return end < start ? "inverted" : { start, end };
}

export function byteCount(s: string | undefined | null): number | undefined {
  if (!s || !/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : undefined;
}

export function openHead(ranged: boolean, start: number, end: number, total: number, contentType?: string | null):
    { status: number; headers: Record<string, string> } {
  const h: Record<string, string> = { "accept-ranges": "bytes" };
  if (contentType) h["content-type"] = contentType;
  if (ranged && start >= total) return { status: 416, headers: { ...h, "content-range": `bytes */${total}` } };
  if (!ranged) return { status: 200, headers: { ...h, "content-length": String(total) } };
  const last = Math.min(end, total - 1);
  return { status: 206, headers: { ...h, "content-range": `bytes ${start}-${last}/${total}`,
                                   "content-length": String(last - start + 1) } };
}

const tag = (id: string, e?: Entry) => `${id.slice(0, 8)}${e?.videoId ? ` ${e.videoId}` : ""}`;

export async function relayUrl(
  target: string, headers?: Record<string, string>,
  onUpstreamError?: (status: number) => void,
  videoId?: string,
  o: { live?: boolean; hold?: boolean; seconds?: number } = {},
): Promise<string> {
  const seconds = o.seconds !== undefined && Number.isFinite(o.seconds) && o.seconds > 0 ? o.seconds : undefined;
  await ensureServer();
  const existing = idByUrl.get(target);
  if (existing && entries.has(existing)) {
    const e = entries.get(existing)!;
    if (o.live) e.live = true;
    if (o.hold) e.hold = true;
    if (seconds) e.seconds = seconds;
    if (onUpstreamError) e.onUpstreamError = onUpstreamError;
    if (videoId) e.videoId = videoId;
    return `http://127.0.0.1:${port}/s/${existing}`;
  }

  const id = randomUUID();
  entries.set(id, { url: target, headers, onUpstreamError, videoId, ...(o.live ? { live: true } : {}),
                    ...(o.hold ? { hold: true } : {}), ...(seconds ? { seconds } : {}) });
  idByUrl.set(target, id);
  while (entries.size > 64) {
    const oldest = entries.keys().next().value as string;
    const stale = entries.get(oldest);
    if (stale) dropStore(stale);
    entries.delete(oldest);
    if (stale && idByUrl.get(stale.url) === oldest) idByUrl.delete(stale.url);
    console.error(`[relay] ${tag(oldest, stale)} evicted`);
    evicted.set(oldest, stale?.videoId ?? "");
    if (evicted.size > 256) evicted.delete(evicted.keys().next().value as string);
  }
  return `http://127.0.0.1:${port}/s/${id}`;
}

const idOf = (url: string): string | undefined => {
  const m = /^http:\/\/127\.0\.0\.1:(\d+)\/s\/([0-9a-f-]+)$/.exec(url);
  return m && Number(m[1]) === port ? m[2] : undefined;
};

export function relayedFrom(url: string): string | undefined {
  const id = idOf(url);
  return id ? entries.get(id)?.url : undefined;
}

export async function copyHeldWhole(videoId: string, dest: string, waitMs = 0): Promise<boolean> {
  const t0 = Date.now();
  for (;;) {
    const e = [...stores].find((x) => x.videoId === videoId && x.store && !x.store.closed && x.store.playerAt > 0);
    const st = e?.store;
    if (st && st.filled >= st.total) {
      st.users++;
      try {
        if (st.buf) writeFileSync(dest, st.buf.subarray(0, st.total), { mode: 0o600, flag: "wx" });
        else if (st.path) copyFileSync(st.path, dest);
        else return false;
        return true;
      } catch { return false; }
      finally { unuse(st); }
    }
    if (!st || st.failed || Date.now() - t0 >= waitMs) return false;
    await new Promise((ok) => setTimeout(ok, 250));
  }
}

export function relayHolds(url: string): boolean {
  const id = idOf(url);
  const st = id ? entries.get(id)?.store : undefined;
  return !!st && !st.closed && !(st.failed && st.failed.status >= 400 && st.failed.status < 500);
}

type Route = (rest: string, req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void;
const routes = new Map<string, Route>();

export function relayRoute(name: string, route: Route): void {
  routes.set(name, route);
}

export async function ffmpegInput(url: string): Promise<string> {
  if (!/^https?:/i.test(url) || url.startsWith(await relayOrigin() + "/")) return url;
  return relayUrl(url);
}

export async function relayOrigin(): Promise<string> {
  await ensureServer();
  return `http://127.0.0.1:${port}`;
}

function ensureServer(): Promise<void> {
  if (server) return Promise.resolve();
  return new Promise((resolve) => {
    server = http.createServer(handle);
    server.listen(0, "127.0.0.1", () => {
      port = (server!.address() as { port: number }).port;
      console.error(`[relay] listening on 127.0.0.1:${port}`);
      resolve();
    });
  });
}

interface Pending {
  from: number;
  ctrl: AbortController;
  res: Promise<Response>;
  why?: "no headers" | "body idle";
  parts: Uint8Array[];
  held: number;
  done: boolean;
  err?: unknown;
  wake: (() => void) | null;
}

function startChunk(entry: Entry, from: number, to: number): Pending {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { p.why = "no headers"; ctrl.abort(); }, tuning.headersMs);
  const res = fetch(entry.url, {
    headers: { Range: `bytes=${from}-${to}`, ...(entry.headers || {}) },
    signal: ctrl.signal,
  }).finally(() => clearTimeout(timer));
  const p: Pending = { from, ctrl, res, parts: [], held: 0, done: false, wake: null };
  p.res.then((r) => { if ((r.status === 206 || r.status === 200) && r.body) void pump(p, r.body); }, () => {});
  return p;
}

const signal = (p: Pending) => { const w = p.wake; p.wake = null; w?.(); };

async function pump(p: Pending, body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  try {
    for (;;) {
      while (p.held >= tuning.chunk && !p.ctrl.signal.aborted) await new Promise<void>((r) => { p.wake = r; });
      const idle = setTimeout(() => { p.why = "body idle"; p.ctrl.abort(); }, tuning.idleMs);
      let r: ReadableStreamReadResult<Uint8Array>;
      try { r = await reader.read(); } finally { clearTimeout(idle); }
      if (r.done) break;
      p.parts.push(r.value);
      p.held += r.value.byteLength;
      signal(p);
    }
    p.done = true;
  } catch (e) {
    p.err = e;
  }
  signal(p);
}

function more(p: Pending): Promise<void> {
  if (p.parts.length || p.done || p.err !== undefined) return Promise.resolve();
  return new Promise<void>((r) => { p.wake = r; });
}

type Ending = "complete" | "client closed" | "upstream error" | "timeout";

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const routed = /^\/([a-z]+)\/(.*)$/.exec(req.url || "");
  const route = routed && routed[1] !== "s" ? routes.get(routed[1]) : undefined;
  if (route) return route(routed![2], req, res);
  const id = (req.url || "").split("/s/")[1] || "";
  const entry = id ? entries.get(id) : undefined;
  if (!entry) {
    const was = evicted.get(id);
    const why = was !== undefined ? `evicted${was ? ` ${was}` : ""}` : "unknown id";
    console.error(`[relay] ${id.slice(0, 8)} 404 ${why}`);
    res.writeHead(404); res.end(); return;
  }
  const t = tag(id, entry);
  const relayed = `http://127.0.0.1:${port}/s/${id}`;
  const ua = req.headers["user-agent"] || "";
  const isHead = ua.startsWith(HEAD_AGENT);
  const isScan = isHead || /^(Lavf|melo-measure)/.test(ua);
  if (entry.live) return relayLive(entry, t, req, res);

  const range = clientRange(req.headers.range);
  if (range === "inverted") {
    const size = sizeOf(entry);
    res.writeHead(416, size === undefined ? {} : { "content-range": `bytes */${size}` });
    res.end();
    console.error(`[relay] ${t} 416 range=${req.headers.range}`);
    return;
  }
  const startPos = range?.start ?? 0;
  const clientEnd = range?.end ?? Infinity;
  let first: Pending | undefined;
  if (entry.hold && !entry.sized && sizeOf(entry) === undefined) {
    if (entry.sizing) await entry.sizing;
    else {
      let done = () => {};
      entry.sizing = new Promise<void>((r) => { done = r; });
      try { first = await learnSize(entry, t, startPos, clientEnd); }
      finally { entry.sizing = undefined; done(); }
    }
  }
  if (entry.redirect) {
    first?.ctrl.abort();
    res.writeHead(302, { location: entry.url });
    res.end();
    console.error(`[relay] ${t} a playlist: sent to its own URL`);
    return;
  }
  const st = storeFor(entry, !isScan, !isHead);
  if (st && startPos <= st.filled + 2 * tuning.chunk) {
    if (first?.from === 0 && !st.running && st.filled === 0) void fillStore(entry, t, first);
    else first?.ctrl.abort();
    return serveStored(entry, st, t, relayed, isScan, req, res, startPos, clientEnd);
  }

  const t0 = Date.now();
  let closed = false;
  let cur: Pending | null = null;
  let next: Pending | null = first ?? null;
  let wake: (() => void) | null = null;
  res.on("close", () => {
    closed = true;
    for (const p of [cur, next]) if (p) { p.ctrl.abort(); signal(p); }
    wake?.();
  });
  const drain = () => new Promise<void>((r) => { wake = r; res.once("drain", r); });

  let ending: Ending = "complete";
  let sent = 0;
  let retries = 0;
  let pos = startPos;
  try {
    let total = -1;
    while ((total < 0 || pos < total) && pos <= clientEnd) {
      if (closed) { ending = "client closed"; break; }
      const end = Math.min(pos + tuning.chunk - 1, clientEnd);
      if (next && next.from === pos) cur = next;
      else { next?.ctrl.abort(); cur = startChunk(entry, pos, end); }
      next = null;
      const chunk: Pending = cur;
      let received = 0;
      try {
        const upstream = await chunk.res;
        if (upstream.status === 416 && !res.headersSent) {
          const cr = upstream.headers.get("content-range");
          res.writeHead(416, cr ? { "content-range": cr } : {});
          console.error(`[relay] ${t} 416 at byte ${pos}`);
          break;
        }
        if (!(upstream.status === 206 || upstream.status === 200)) {
          console.error(`[relay] ${t} upstream ${upstream.status} at byte ${pos}`);
          entry.onUpstreamError?.(upstream.status);
          if (!res.headersSent) res.writeHead(upstream.status === 403 ? 403 : 502);
          ending = "upstream error";
          break;
        }
        if (upstream.status === 200 && !res.headersSent
            && (looksLive(200, upstream.headers) || upstream.headers.get("content-length") === null)) {
          entry.live = true;
          chunk.ctrl.abort();
          console.error(`[relay] ${t} live: no length and no ranges`);
          return relayLive(entry, t, req, res);
        }
        if (upstream.status === 200 && pos > 0) {
          console.error(`[relay] ${t} upstream ignored Range at byte ${pos}`);
          if (!res.headersSent) res.writeHead(502);
          ending = "upstream error";
          break;
        }
        if (total < 0) {
          const cr = upstream.headers.get("content-range")?.split("/")[1];
          total = (cr && cr !== "*" ? byteCount(cr) : undefined)
            ?? byteCount(/[?&]clen=(\d+)/.exec(entry.url)?.[1])
            ?? (upstream.status === 200 ? byteCount(upstream.headers.get("content-length")) : undefined)
            ?? Number.MAX_SAFE_INTEGER;
          const head = openHead(!!req.headers.range, startPos, clientEnd, total, upstream.headers.get("content-type"));
          res.writeHead(head.status, head.headers);
          if (head.status === 416) {
            console.error(`[relay] ${t} 416 range=${req.headers.range} size=${total}`);
            break;
          }
          const size = total === Number.MAX_SAFE_INTEGER ? "unknown" : String(total);
          console.error(`[relay] ${t} open range=${req.headers.range ?? "none"} status=${res.statusCode} size=${size}`);
          if (entry.dropped && !isScan) {
            entry.dropped = false;
            notify("stream/resumed", { url: relayed, videoId: entry.videoId ?? "" });
          }
        }
        const nPos = end + 1;
        if (!closed && nPos < total && nPos <= clientEnd)
          next = startChunk(entry, nPos, Math.min(nPos + tuning.chunk - 1, clientEnd));
        if (upstream.body) {
          for (;;) {
            await more(chunk);
            if (closed) break;
            const v = chunk.parts.shift();
            if (!v) {
              if (chunk.err !== undefined) throw chunk.err;
              break;
            }
            chunk.held -= v.byteLength;
            signal(chunk);
            received += v.byteLength;
            sent += v.byteLength;
            if (!res.write(v) && !closed) await drain();
            if (closed) break;
          }
        }
        if (closed) { ending = "client closed"; break; }
        if (received === 0) throw new Error("empty body");
      } catch (e) {
        if (closed) { ending = "client closed"; break; }
        pos += received;
        const cause = (e as { cause?: { code?: string; message?: string } })?.cause;
        const why = cause ? ` (${[cause.code, cause.message].filter(Boolean).join(": ")})` : "";
        const reason = chunk.why ?? `error ${String(e).split("\n")[0]}${why}`;
        if (retries >= tuning.retries) {
          console.error(`[relay] ${t} gave up at byte ${pos}: ${reason}`);
          ending = chunk.why ? "timeout" : "upstream error";
          if (!res.headersSent) res.writeHead(chunk.why ? 504 : 502);
          break;
        }
        retries++;
        console.error(`[relay] ${t} retry ${retries}/${tuning.retries} at byte ${pos}: ${reason}`);
        continue;
      }
      pos += received;
      retries = 0;
    }
  } catch (e) {
    console.error(`[relay] ${t} failed: ${String(e).split("\n")[0]}`);
    if (!res.headersSent) res.writeHead(502);
    ending = "upstream error";
  } finally {
    cur?.ctrl.abort();
    next?.ctrl.abort();
  }
  const failed = ending === "upstream error" || ending === "timeout";
  if (failed && res.headersSent && res.statusCode < 400 && !isScan) {
    entry.dropped = true;
    notify("stream/dropped", { url: relayed, videoId: entry.videoId ?? "", at: pos });
  }
  if (ending === "complete" || res.statusCode >= 400) res.end();
  else res.destroy();
  const status = res.statusCode >= 400 ? ` status=${res.statusCode}` : "";
  console.error(`[relay] ${t} end sent=${sent} in ${Date.now() - t0}ms ${ending}${status}`);
}

export const HEAD_AGENT = "melo-head";

const MANIFEST = /^(application\/(vnd\.apple\.mpegurl|x-mpegurl|dash\+xml)|audio\/(x-)?mpegurl)$/i;

async function learnSize(e: Entry, t: string, from: number, clientEnd: number): Promise<Pending> {
  const p = startChunk(e, from, Math.min(from + tuning.chunk - 1, clientEnd));
  let up: Response;
  try { up = await p.res; } catch { return p; }
  if (up.status !== 206 && up.status !== 200) return p;
  e.sized = true;
  const type = up.headers.get("content-type");
  if (MANIFEST.test((type ?? "").split(";")[0].trim())) {
    e.redirect = true;
    return p;
  }
  const total = up.status === 206 ? byteCount(up.headers.get("content-range")?.split("/")[1])
    : up.status === 200 && from === 0 && !looksLive(200, up.headers) ? byteCount(up.headers.get("content-length")) : undefined;
  if (total !== undefined && total > 0) e.size = total;
  console.error(`[relay] ${t} size ${total ?? "unknown"}`);
  return p;
}

const ICY_KEEP = /^icy-(name|br|genre|description|url|pub)$/i;
async function relayLive(entry: Entry, t: string, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const ac = new AbortController();
  const t0 = Date.now();
  let closed = false;
  let wake: (() => void) | null = null;
  res.on("close", () => { closed = true; ac.abort(); wake?.(); });
  const icy = req.headers["icy-metadata"] === "1";
  let ending = "upstream ended", sent = 0;
  try {
    const up = await fetch(entry.url, { headers: { ...(entry.headers || {}), ...(icy ? { "Icy-MetaData": "1" } : {}) },
                                        signal: ac.signal });
    if (!up.ok || !up.body) {
      console.error(`[relay] ${t} live upstream ${up.status}`);
      if (!res.headersSent) res.writeHead(up.status === 403 || up.status === 404 ? up.status : 502);
      res.end();
      return;
    }
    const h: Record<string, string> = { "accept-ranges": "none", "cache-control": "no-cache" };
    const type = up.headers.get("content-type");
    if (type) h["content-type"] = type;
    up.headers.forEach((v, k) => { if (ICY_KEEP.test(k) || (icy && k.toLowerCase() === "icy-metaint")) h[k.toLowerCase()] = v; });
    res.writeHead(200, h);
    console.error(`[relay] ${t} open live range=${req.headers.range ?? "none"}${icy ? " icy" : ""}`);
    const reader = up.body.getReader();
    for (;;) {
      const idle = setTimeout(() => { ending = "idle"; ac.abort(); }, tuning.idleMs);
      let r: ReadableStreamReadResult<Uint8Array>;
      try { r = await reader.read(); } finally { clearTimeout(idle); }
      if (r.done) break;
      sent += r.value.byteLength;
      if (!res.write(r.value) && !closed) await new Promise<void>((ok) => { wake = ok; res.once("drain", ok); });
      if (closed) { ending = "client closed"; break; }
    }
  } catch (e) {
    if (closed) ending = "client closed";
    else if (ending !== "idle") {
      ending = "upstream error";
      console.error(`[relay] ${t} live failed: ${String(e).split("\n")[0]}`);
    }
    if (!res.headersSent) res.writeHead(502);
  } finally {
    ac.abort();
  }
  res.end();
  console.error(`[relay] ${t} end live sent=${sent} in ${Date.now() - t0}ms ${ending}`);
}
