import http from "node:http";
import { randomUUID } from "node:crypto";
import { notify } from "./rpc";

// Localhost relay for googlevideo stream URLs. Some clients' URLs (IOS) 403
// plain GETs and only accept ranged requests — GStreamer's souphttpsrc opens
// with a plain GET. The relay always sends a Range upstream (passing the
// player's own Range through for seeks) and can attach extra headers.
interface Entry {
  url: string;
  headers?: Record<string, string>;
  videoId?: string;
  /** Called when googlevideo rejects a chunk, so the caller can drop any
   *  cached copy of this URL — otherwise the player's "retry with a fresh
   *  resolve" just gets the same dead URL back from cache and gives up. */
  onUpstreamError?: (status: number) => void;
  /** melo was told the player's last response failed after its headers */
  dropped?: boolean;
}

const entries = new Map<string, Entry>();
let server: http.Server | null = null;
let port = 0;

// Reverse index so one upstream URL keeps one relay id: the player asks for a
// stream repeatedly (~15x a track), and fresh ids would push the one the deck
// is streaming from out of the 64-slot map (a 404 mid-play).
const idByUrl = new Map<string, string>();

// Evicted ids and their videoId, so a 404 says why; capped at 256.
const evicted = new Map<string, string>();

// googlevideo 403s plain GETs and open-ended ranges (bytes=N-) on the clients
// that need relaying; only bounded ranges succeed. souphttpsrc sends
// open-ended ranges, so the relay fetches bounded 1MB chunks and stitches them.
// Chunk size is not capped: a gated client 403s any range ending past a
// per-file wall (~27% in), and picking the right client removes the wall.
const tuning = {
  chunk: 1024 * 1024,
  // a chunk with no headers, or a body silent this long, is retried
  headersMs: 15_000,
  idleMs: 15_000,
  retries: 2,
};

/** @internal test seam */
export function setRelayTuningForTest(t: Partial<typeof tuning>): void {
  Object.assign(tuning, t);
}

/** A player's Range: the first byte and the last (Infinity when open), null
 *  when absent, "inverted" when the last is before the first (RFC 9110 14.1.1). */
export function clientRange(header: string | undefined): { start: number; end: number } | null | "inverted" {
  const m = /bytes=(\d+)-(\d+)?/.exec(header || "");
  if (!m) return null;
  const start = Number(m[1]), end = m[2] ? Number(m[2]) : Infinity;
  return end < start ? "inverted" : { start, end };
}

/** A byte count from a header or URL parameter, or undefined. */
export function byteCount(s: string | undefined | null): number | undefined {
  if (!s || !/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : undefined;
}

/** The answer's status and headers once the file's size is known. A range
 *  starting at or past the end is 416 with bytes *\/size: souphttpsrc turns
 *  that into end of stream, where a 200 would fail its seek. */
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
): Promise<string> {
  await ensureServer();
  const existing = idByUrl.get(target);
  if (existing && entries.has(existing)) {
    const e = entries.get(existing)!;
    // keep the newest owner's hook; a caller with none (the silence scan)
    // must not erase the deck's
    if (onUpstreamError) e.onUpstreamError = onUpstreamError;
    if (videoId) e.videoId = videoId;
    return `http://127.0.0.1:${port}/s/${existing}`;
  }

  const id = randomUUID();
  entries.set(id, { url: target, headers, onUpstreamError, videoId });
  idByUrl.set(target, id);
  while (entries.size > 64) {
    const oldest = entries.keys().next().value as string;
    const stale = entries.get(oldest);
    entries.delete(oldest);
    if (stale && idByUrl.get(stale.url) === oldest) idByUrl.delete(stale.url);
    console.error(`[relay] ${tag(oldest, stale)} evicted`);
    evicted.set(oldest, stale?.videoId ?? "");
    if (evicted.size > 256) evicted.delete(evicted.keys().next().value as string);
  }
  return `http://127.0.0.1:${port}/s/${id}`;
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

// One upstream chunk request; `why` is set before any abort the relay makes.
// Its body is read into memory as it arrives, up to one chunk: googlevideo drops
// a response left unread (a prefetch waits ~37 s on a 360p stream).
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

// Reads a chunk's body ahead of the player; pauses only past a chunk's worth
// (a 200 that ignored the Range), where the player's pace is the limit.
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

/** Waits until the chunk has bytes, has ended or has failed. */
function more(p: Pending): Promise<void> {
  if (p.parts.length || p.done || p.err !== undefined) return Promise.resolve();
  return new Promise<void>((r) => { p.wake = r; });
}

type Ending = "complete" | "client closed" | "upstream error" | "timeout";

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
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
  // ffmpeg is the silence scan, not the player
  const isScan = /^Lavf/.test(req.headers["user-agent"] || "");

  // the player's range: "bytes=S-" or "bytes=S-E" (default whole file)
  const range = clientRange(req.headers.range);
  if (range === "inverted") {
    const size = byteCount(/[?&]clen=(\d+)/.exec(entry.url)?.[1]);
    res.writeHead(416, size === undefined ? {} : { "content-range": `bytes */${size}` });
    res.end();
    console.error(`[relay] ${t} 416 range=${req.headers.range}`);
    return;
  }
  const startPos = range?.start ?? 0;
  const clientEnd = range?.end ?? Infinity;

  const t0 = Date.now();
  let closed = false;
  let cur: Pending | null = null;
  let next: Pending | null = null;
  let wake: (() => void) | null = null;
  // the only close listener on this response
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
        // a start past the end: the player's answer too, with the size upstream gave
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
        // a 200 means the server ignored the Range and its body starts at byte 0;
        // piping it as bytes pos.. would play the wrong audio after a seek
        if (upstream.status === 200 && pos > 0) {
          console.error(`[relay] ${t} upstream ignored Range at byte ${pos}`);
          if (!res.headersSent) res.writeHead(502);
          ending = "upstream error";
          break;
        }
        if (total < 0) {   // first chunk: learn size, answer the client
          // content-range total -> the URL's clen= param -> content-length, never
          // a made-up number: gst maps time to bytes with it, so a wrong total
          // sends every seek to the wrong offset.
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
        // fetch the next chunk while this one pipes: serial fetches add an
        // upstream round-trip of silence per MB after a seek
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
        // fetch's own message is only "fetch failed": the network reason is in its cause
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
      // a short 206 advances by what arrived; the prefetch is dropped next pass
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
  // A failure after the headers can reach the player as an end of stream, so melo is told
  // and shows the dropped connection; a later request that gets its headers takes it back.
  const failed = ending === "upstream error" || ending === "timeout";
  if (failed && res.headersSent && res.statusCode < 400 && !isScan) {
    entry.dropped = true;
    notify("stream/dropped", { url: relayed, videoId: entry.videoId ?? "", at: pos });
  }
  // a short body under a sent content-length leaves the client waiting; cut it
  if (ending === "complete" || res.statusCode >= 400) res.end();
  else res.destroy();
  const status = res.statusCode >= 400 ? ` status=${res.statusCode}` : "";
  console.error(`[relay] ${t} end sent=${sent} in ${Date.now() - t0}ms ${ending}${status}`);
}
