import { closeSync, fstatSync, openSync, readdirSync, readSync, rmSync, writeSync } from "fs";
import { fileURLToPath } from "url";
import { readdir, rm } from "fs/promises";
import { join } from "path";
import { edgeSlices, fetchPart, isHlsType, isHlsUrl, mapUri, partRange, readMedia, type Fetcher } from "../hls";
import { HEAD_AGENT, relayOrigin } from "../stream-relay";
import { fetchPublic, publicUrl } from "./urls";
import type { Copy } from "./copies";
import { FRAMES_PER_SECOND, MIN_OVERLAP, type Print } from "./fingerprint";
import type { Identity, IdentitySettings, IdentityStore } from "./identity";
import { BACKGROUND_GAP_MS, MISS_TTL_BACKGROUND_MS, REST_AFTER, REST_MS, type MatchQueue } from "./matching";
import type { Quality } from "./model";
import { codecFamily } from "./quality";
import { HeadSizer } from "./head-size";

export const LISTEN_SECONDS = 120;
export const LISTEN_DAILY = 200;
const HEAD_EXTRA_S = 5;
const MAX_HEAD_BYTES = 32 * 1024 * 1024;
const HEAD_MS = 60_000;
const MAX_WHOLE_BYTES = 64 * 1024 * 1024;
const WHOLE_MS = 600_000;
const LISTEN = "listen";
const IDLE_MS = 3_600_000;
const BUSY_MS = 250;
const WALK_SLICE = 200;
const DAY_MS = 86_400_000;
const HEAD_NAME = /^ahead-(\d+)-\d+\.head$/;
const CONFIRMS_KEPT = 2;

export interface Resolved { url: string; mime?: string; quality?: Quality; duration?: number; headers?: Record<string, string> }
export interface HeadDeps {
  resolve(c: Copy, o?: { whole?: boolean }): Promise<Resolved>;
  fetch: typeof fetch;
  fetchFor?(source: string): typeof fetch;
  tmp(): string;
  signal?: AbortSignal;
  request?(): void;
  log?(m: string): void;
}

export class SourceDown extends Error {}

export type HeadFault = "source" | "copy" | "stopped";
export type Head = { file: string; ended?: true } | { fault: HeadFault; why: string };

const COPY_GONE = new RegExp([
  "\\bHTTP (404|410)\\b", "\\breturned (404|410)\\b", "video unavailable", "video is unavailable", "private video", "video is private",
  "no longer available", "isn.t available anymore",
  "has been removed", "removed by", "deleted", "account .*terminated", "copyright", "in your (region|country)",
  "available only in", "only in (other|some) countries", "members[- ]only",
  "Go\\+", "preview only", "preview-only", "DRM", "encrypted", "melo: refused a",
].join("|"), "i");

export class GoneRun {
  private last: boolean[] = [];
  note(gone: boolean): boolean {
    this.last.push(gone);
    if (this.last.length > 6) this.last.shift();
    return gone && this.last.filter(Boolean).length >= 5;
  }
}

const said = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0].replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>");

const SOURCE_LIMIT = /try again later|rate[- ]?limit(ed)?|captcha|sign in to confirm|\b429\b|too many requests/i;
const AGE_GATE = /confirm your age|age[- ]restricted/i;

function faultOf(e: unknown, stop?: AbortSignal): HeadFault {
  if (stop?.aborted) return "stopped";
  const err = e as Error | undefined;
  if (e instanceof SourceDown || err?.name === "TimeoutError" || err?.name === "AbortError" || e instanceof TypeError) return "source";
  const m = said(e);
  if (AGE_GATE.test(m)) return "copy";
  return !SOURCE_LIMIT.test(m) && COPY_GONE.test(m) ? "copy" : "source";
}

function declaredKbps(q?: Quality): number | undefined {
  if (!q || q.guess) return undefined;
  if (q.lossless ?? codecFamily(q.codec) === "lossless") return (q.sampleRate && q.sampleRate > 0 ? q.sampleRate : 44100) * 32 / 1000;
  return q.bitrate && q.bitrate > 0 ? q.bitrate : undefined;
}

async function pour(next: () => Promise<Uint8Array | undefined>, out: number, room: number, sizer?: HeadSizer):
    Promise<{ n: number; ended: boolean }> {
  let n = 0;
  for (;;) {
    const most = Math.min(room, sizer ? sizer.limit() ?? sizer.cap() : room);
    if (n >= most) return { n, ended: sizer?.total !== undefined && n >= sizer.total };
    const v = await next();
    if (!v) return { n, ended: true };
    sizer?.push(v);
    const upto = Math.min(room, sizer ? sizer.limit() ?? sizer.cap() : room);
    const take = Math.max(0, Math.min(v.byteLength, upto - n));
    if (take) writeSync(out, take < v.byteLength ? v.subarray(0, take) : v);
    n += take;
  }
}

function fileChunks(src: string): { next: () => Promise<Uint8Array | undefined>; close(): void; size: number } {
  const fd = openSync(src, "r");
  let at = 0;
  return {
    size: fstatSync(fd).size,
    next: async () => {
      const buf = Buffer.alloc(1 << 16), got = readSync(fd, buf, 0, buf.length, at);
      at += got;
      return got ? buf.subarray(0, got) : undefined;
    },
    close: () => closeSync(fd),
  };
}

async function writeBody(res: Response, out: number, room: number): Promise<number> {
  let n = 0;
  if (!res.body) return 0;
  const reader = res.body.getReader();
  try {
    while (n < room) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.byteLength > room - n ? value.subarray(0, room - n) : value;
      writeSync(out, take);
      n += take.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return n;
}

function totalOf(res: Response): number | undefined {
  const cr = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "");
  const n = Number(cr ? cr[1] : res.status === 200 ? res.headers.get("content-length") : NaN);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export async function headOf(c: Copy, seconds: number, d: HeadDeps): Promise<string | null> {
  const r = await headResult(c, seconds, d);
  if ("file" in r) return r.file;
  d.log?.(`[listen] ${c.key}: ${r.why}`);
  return null;
}

export async function headResult(c: Copy, seconds: number, d: HeadDeps): Promise<Head> {
  const copyFault = (why: string): Head => ({ fault: "copy", why });
  let path: string | undefined, out: number | undefined;
  const whole = seconds === Infinity;
  const most = whole ? MAX_WHOLE_BYTES : MAX_HEAD_BYTES, ms = whole ? WHOLE_MS : HEAD_MS;
  const signal = d.signal ? AbortSignal.any([d.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  let own: Record<string, string> = {};
  const get: Fetcher = async (url, headers) => {
    d.request?.();
    const res = await (d.fetchFor?.(c.source) ?? d.fetch)(url, { signal, headers: { ...own, ...headers } });
    return { res, url: res.url || url };
  };
  try {
    const r = await d.resolve(c, { whole });
    if (r?.headers) own = r.headers;
    const url = String(r?.url ?? "");
    const local = /^file:/i.test(url);
    if (!local && !/^https?:\/\//i.test(url)) return copyFault("no web stream");
    const secs = seconds + HEAD_EXTRA_S;
    const file = d.tmp();
    out = openSync(file, "wx", 0o600);
    path = file;
    let wrote = 0;
    const kbps = whole ? undefined : declaredKbps(r.quality ?? c.quality);
    const sizer = whole || kbps ? undefined : new HeadSizer(secs, r.duration && r.duration > 0 ? r.duration : 0);
    const asked = whole || sizer ? most : Math.min(most, Math.ceil(secs * kbps! * 1000 / 8));
    let ended = false;
    if (local) {
      const f = fileChunks(fileURLToPath(url));
      if (sizer) sizer.total = f.size;
      try { ({ n: wrote, ended } = await pour(f.next, out, asked, sizer)); } finally { f.close(); }
    }
    let hls = !local && (isHlsType(r.mime) || isHlsUrl(url));
    if (!local && !hls) {
      const { res } = await fetchPart(get, url, `bytes=0-${asked - 1}`);
      if (isHlsType(res.headers.get("content-type"))) { await res.body?.cancel().catch(() => {}); hls = true; }
      else if (res.body) {
        if (sizer) sizer.total = totalOf(res);
        const reader = res.body.getReader();
        try { ({ n: wrote, ended } = await pour(async () => { const x = await reader.read(); return x.done ? undefined : x.value; }, out, asked, sizer)); }
        finally { await reader.cancel().catch(() => {}); }
      } else ended = true;
    }
    if (sizer && !hls) d.log?.(`[listen] ${c.key}: head ${wrote} bytes by ${sizer.how || "cap"}`);
    if (hls) {
      const media = await readMedia(url, get);
      if (whole && !media.ended) return copyFault("live stream");
      const [from, to] = edgeSlices(media, secs, 0).head;
      const segs = media.segments.slice(from, to);
      if (segs.some((s) => s.key)) return copyFault("encrypted HLS");
      let map: string | undefined;
      for (const s of segs) {
        if (s.map && s.map !== map) {
          const uri = mapUri(s.map);
          if (!uri) return copyFault("HLS map without a URI");
          wrote += await writeBody((await fetchPart(get, uri, partRange(s.map))).res, out, most - wrote);
          map = s.map;
        }
        wrote += await writeBody((await fetchPart(get, s.uri, partRange(s.tags))).res, out, most - wrote);
        if (wrote >= most) break;
      }
    }
    if (!wrote) return copyFault("empty head");
    if (whole && wrote >= most) return copyFault("longer than 64 MB");
    closeSync(out);
    out = undefined;
    const done = path;
    path = undefined;
    return { file: done, ...(ended && !hls ? { ended: true as const } : {}) };
  } catch (e) {
    return { fault: faultOf(e, d.signal), why: said(e) };
  } finally {
    if (out !== undefined) try { closeSync(out); } catch { }
    if (path) try { rmSync(path, { force: true }); } catch { }
  }
}

export function headFetchFor(allowed: (url: string) => Promise<boolean>): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(`${await relayOrigin()}/`)) {
      const headers = new Headers(init?.headers);
      headers.set("user-agent", HEAD_AGENT);
      return fetch(url, { ...init, headers });
    }
    const headers = init?.headers ? Object.fromEntries(new Headers(init.headers)) : undefined;
    return (await fetchPublic(url, allowed, init?.signal ?? AbortSignal.timeout(HEAD_MS), headers)).res;
  };
}

export const headFetch: typeof fetch = headFetchFor(publicUrl);

export async function sweepHeads(dir: string, self = process.pid): Promise<void> {
  let names: string[];
  try { names = await readdir(dir); } catch { return; }
  for (const name of names) {
    const pid = Number(HEAD_NAME.exec(name)?.[1]);
    if (!pid || pid === self || alive(pid)) continue;
    await rm(join(dir, name), { force: true }).catch(() => {});
  }
}

export function removeOwnHeads(dir: string, self = process.pid): void {
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (Number(HEAD_NAME.exec(name)?.[1]) !== self) continue;
    try { rmSync(join(dir, name), { force: true }); } catch { }
  }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException)?.code === "EPERM"; }
}

export class HeadLog {
  private held = false;
  private at: number[] | undefined;
  constructor(private d: { checks: Pick<IdentityStore, "checksSince">; now(): number; log(m: string): void }) {}

  private list(): number[] {
    const since = this.d.now() - DAY_MS;
    if (!this.at) {
      try { this.at = this.d.checks.checksSince(since).filter((c) => c.source === LISTEN).map((c) => c.at).sort((a, b) => a - b); }
      catch (e) { this.d.log(`[listen] checks: ${said(e)}`); this.at = []; }
    }
    while (this.at.length && this.at[0] <= since) this.at.shift();
    return this.at;
  }

  claim(): (() => void) | undefined {
    if (this.held) return undefined;
    this.held = true;
    let done = false;
    return () => { if (!done) { done = true; this.held = false; } };
  }
  get fetching(): boolean { return this.held; }

  today(): number { return this.list().length; }
  frees(): number { const l = this.list(); return l.length ? l[0] + DAY_MS : this.d.now(); }
  note(at: number): void { this.list().push(at); }
}

export interface AlwaysDeps {
  identity: Identity;
  settings(): IdentitySettings;
  queue: Pick<MatchQueue, "requests" | "working">;
  checks: Pick<IdentityStore, "noteCheck" | "checkOf" | "checksSince">;
  heads?: HeadLog;
  plays(source: string): boolean;
  head: Pick<HeadDeps, "resolve" | "fetch" | "fetchFor" | "tmp">;
  printOf(file: string): Promise<Print | "missing" | null>;
  headLevels?(key: string, file: string, duration: number): Promise<void>;
  busy(): boolean;
  downloading(): boolean;
  metered(): boolean;
  changed(songIds: string[]): void;
  stop?(songId: string): AbortSignal | undefined;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(m: string): void;
}

export class AlwaysPass {
  private gen = 0;
  private running = false;
  private wakers = new Set<() => void>();
  private abort: AbortController | undefined;
  private heads: HeadLog;
  private last = -Infinity;
  private hearing = new Set<string>();
  private unanswered = new Map<string, number>();
  private rests = new Map<string, number>();
  private restUntil = new Map<string, number>();
  private urgent = 0;
  private walking = false;
  private failed = new Map<string, string>();
  private confirms: AbortController[] = [];

  constructor(private d: AlwaysDeps) {
    this.heads = d.heads ?? new HeadLog({ checks: d.checks, now: d.now, log: d.log });
  }

  start(): void {
    if (!this.on()) { void this.resume(); return; }
    if (this.running) { this.wake(); return; }
    this.running = true;
    const gen = this.gen;
    void this.run(gen)
      .catch((e) => this.d.log(`[listen] ${said(e)}`))
      .finally(() => { if (gen === this.gen) this.running = false; });
  }

  stop(): void {
    this.gen++;
    this.running = false;
    this.abort?.abort();
    this.wake();
  }

  private on(): boolean {
    const s = this.d.settings();
    return s.merge !== "off" && s.matchBySound === "always";
  }

  private wake(): void {
    for (const ok of this.wakers) ok();
    this.wakers.clear();
  }

  private async rest(ms: number): Promise<void> {
    let ok!: () => void;
    const woken = new Promise<void>((r) => { ok = r; this.wakers.add(r); });
    await Promise.race([this.d.sleep(ms), woken]);
    this.wakers.delete(ok);
  }

  private answered(source: string): void {
    this.unanswered.delete(source);
    this.rests.delete(source);
    this.forget(source);
  }

  private forget(source: string): void {
    for (const [k, src] of this.failed) if (src === source) this.failed.delete(k);
  }

  private noteUnanswered(source: string): void {
    const n = (this.unanswered.get(source) ?? 0) + 1;
    this.unanswered.set(source, n);
    if (n < REST_AFTER) return;
    const level = this.rests.get(source) ?? 0, ms = REST_MS[Math.min(level, REST_MS.length - 1)];
    this.rests.set(source, level + 1);
    this.unanswered.delete(source);
    this.restUntil.set(source, this.d.now() + ms);
    this.d.log(`[listen] ${source} is not answering; heads wait ${ms / 3_600_000} h`);
  }

  private due(key: string): boolean {
    const was = this.d.checks.checkOf(key, LISTEN);
    return !was || this.d.now() - was.at >= MISS_TTL_BACKGROUND_MS;
  }

  private async ready(live: () => boolean): Promise<(() => void) | false> {
    for (;;) {
      if (!live()) return false;
      if (this.heads.today() >= LISTEN_DAILY) { await this.rest(this.heads.frees() - this.d.now() + 1); continue; }
      const wait = this.last + BACKGROUND_GAP_MS - this.d.now();
      if (wait > 0) { await this.rest(wait); continue; }
      const release = this.urgent || this.d.busy() || this.d.downloading() || this.d.metered() || this.d.queue.working()
        ? undefined : this.heads.claim();
      if (release) return release;
      await this.rest(BUSY_MS);
    }
  }

  private resume(): void {
    for (const songId of new Set([...this.d.identity.heldSongs(), ...this.d.identity.guessedSongs(), ...this.d.identity.unheardLinkSongs()]))
      void this.hear(songId);
  }

  async hear(songId: string): Promise<void> {
    if (this.hearing.has(songId)) return;
    this.hearing.add(songId);
    const skip = this.d.stop?.(songId);
    const gen = this.gen, live = () => gen === this.gen && this.d.settings().merge !== "off" && !skip?.aborted;
    const held = this.d.identity.heldSongs().includes(songId);
    try {
      let copies: Array<{ key: string; source: string; id: string }>;
      try { copies = this.d.identity.unheard(songId); }
      catch (e) { this.d.log(`[listen] ${songId}: ${said(e)}`); return; }
      for (const c of copies) {
        if (!live()) return;
        if (!this.d.plays(c.source) || this.failed.has(c.key) || this.d.now() < (this.restUntil.get(c.source) ?? 0)) continue;
        const release = await this.ready(live);
        if (!release) return;
        try {
          const request = this.d.queue.requests(c.source);
          if (request) await this.listen(songId, c, request, live, release, skip);
        } finally { release(); }
        if (held && !this.d.identity.heldSongs().includes(songId)) return;
      }
    } finally { this.hearing.delete(songId); }
  }

  async confirm(songId: string, key: string): Promise<boolean> {
    const mine = new AbortController();
    const skip = this.d.stop?.(songId);
    const stop = skip ? AbortSignal.any([skip, mine.signal]) : mine.signal;
    const live = () => this.d.settings().merge !== "off" && !stop.aborted;
    if (!live() || this.d.metered()) return false;
    this.confirms.push(mine);
    while (this.confirms.length > CONFIRMS_KEPT) this.confirms.shift()!.abort();
    try { return await this.confirming(songId, key, live, stop); }
    finally { this.confirms = this.confirms.filter((c) => c !== mine); }
  }

  private async confirming(songId: string, key: string, live: () => boolean, stop: AbortSignal): Promise<boolean> {
    let copies: Array<{ key: string; source: string; id: string }>;
    try { copies = this.d.identity.toConfirm(songId, key); }
    catch (e) { this.d.log(`[listen] ${songId}: ${said(e)}`); return false; }
    this.urgent++;
    if (this.walking) this.abort?.abort();
    try {
      for (const c of copies) {
        if (!live() || !this.d.plays(c.source) || this.d.now() < (this.restUntil.get(c.source) ?? 0)) return false;
        let release: (() => void) | undefined;
        while (!(release = this.heads.claim())) {
          if (!live()) return false;
          await this.rest(BUSY_MS);
        }
        try {
          const request = this.d.queue.requests(c.source);
          if (!request || !live()) return false;
          this.d.log(`[listen] ${c.key}: heard first, it would play before ${songId}'s sure copies`);
          await this.listen(songId, c, request, live, release, stop);
        } finally { release(); }
      }
    } finally { this.urgent--; }
    return this.d.identity.confirmed(songId, key) === true;
  }

  private release(c: { key: string }, why: string): void {
    const song = this.d.identity.release(c.key, why);
    if (song) this.d.changed([song]);
  }

  private async run(gen: number): Promise<void> {
    const live = () => gen === this.gen && this.on();
    while (live()) {
      let tried = 0, read = 0;
      const waited = new Set<string>(), asked = new Set<string>();
      for (const s of this.d.identity.librarySongs()) {
        if (!live()) return;
        if (++read % WALK_SLICE === 0) await this.d.sleep(0);
        let copies: Array<{ key: string; source: string; id: string }>;
        try { copies = this.d.identity.unheard(s.songId); }
        catch (e) { this.d.log(`[listen] ${s.songId}: ${said(e)}`); continue; }
        for (const c of copies) {
          if (!this.d.plays(c.source) || this.d.now() < (this.restUntil.get(c.source) ?? 0) || !this.due(c.key)) continue;
          if (this.failed.has(c.key)) { waited.add(c.source); continue; }
          const release = await this.ready(live);
          if (!release) return;
          let goOn: boolean;
          try {
            const request = this.d.queue.requests(c.source);
            if (!request) continue;
            tried++;
            asked.add(c.source);
            this.walking = true;
            goOn = await this.listen(s.songId, c, request, live, release);
          } finally { this.walking = false; release(); }
          if (!goOn) return;
        }
      }
      for (const source of waited) if (!asked.has(source) && this.d.now() >= (this.restUntil.get(source) ?? 0)) this.forget(source);
      if (!tried && live()) await this.rest(IDLE_MS);
    }
  }

  private async listen(songId: string, c: { key: string; source: string; id: string }, request: () => void,
                       live: () => boolean, fetched: () => void, skip?: AbortSignal): Promise<boolean> {
    this.last = this.d.now();
    this.heads.note(this.last);
    const abort = this.abort = new AbortController();
    const signal = skip ? AbortSignal.any([abort.signal, skip]) : abort.signal;
    let answer: Resolved | undefined;
    const copy: Copy = { key: c.key, kind: "stream", source: c.source, id: c.id, media: "sound", trackId: "" };
    let head: Head;
    try {
      head = await headResult(copy, LISTEN_SECONDS, {
        ...this.d.head,
        resolve: async (x) => { request(); return answer = await this.d.head.resolve(x); },
        signal, request,
      });
    } finally { fetched(); }
    if (this.abort === abort) this.abort = undefined;
    if ("fault" in head) {
      if (head.fault === "stopped" || !live()) return true;
      this.d.log(`[listen] ${c.key}: ${head.why}`);
      this.release(c, head.why);
      if (head.fault === "source") {
        this.failed.set(c.key, c.source);
        this.noteUnanswered(c.source);
        return true;
      }
      this.answered(c.source);
      this.d.checks.noteCheck(c.key, LISTEN, false, this.d.now());
      return true;
    }
    this.answered(c.source);
    try {
      if (!live()) return true;
      const p = await this.d.printOf(head.file);
      if (p === "missing") { this.d.log("[listen] no fpcalc: copies are not heard ahead"); this.release(c, "no fpcalc"); return false; }
      if (!live()) return true;
      if (!p) {
        this.d.log(`[listen] ${c.key}: fpcalc could not read the head`);
        this.d.checks.noteCheck(c.key, LISTEN, false, this.d.now());
        this.release(c, "fpcalc could not read the head");
        return true;
      }
      const length = answer?.duration && answer.duration > 0 ? answer.duration : head.ended ? p.duration : 0;
      if (p.raw.length < MIN_OVERLAP && !(length > 0 && length * FRAMES_PER_SECOND < MIN_OVERLAP)) {
        this.d.log(`[listen] ${c.key}: head too short to compare`);
        this.d.checks.noteCheck(c.key, LISTEN, false, this.d.now());
        this.release(c, "head too short to compare");
        return true;
      }
      const r = this.d.identity.heard(c.key, { ...p, duration: length, head: true });
      await this.d.headLevels?.(c.key, head.file, length);
      this.d.checks.noteCheck(c.key, LISTEN, length > 0, this.d.now());
      if (r !== "none") this.d.changed([...new Set([songId, this.d.identity.holding(c.source, c.id) ?? songId])]);
    } catch (e) {
      this.d.log(`[listen] ${c.key}: ${said(e)}`);
      this.d.checks.noteCheck(c.key, LISTEN, false, this.d.now());
      this.release(c, said(e));
    } finally {
      try { rmSync(head.file, { force: true }); } catch { }
    }
    return true;
  }
}

export function followIdentity(before: IdentitySettings, after: IdentitySettings,
                               o: { background(): void; ahead: { start(): void; stop(): void } }): void {
  if (before.merge === "off" && after.merge !== "off") o.background();
  const was = before.merge !== "off" && before.matchBySound === "always";
  const now = after.merge !== "off" && after.matchBySound === "always";
  if (now && !was) o.ahead.start();
  else if (was && !now) o.ahead.stop();
}
