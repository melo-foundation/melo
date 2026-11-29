import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { relayUrl, setRelayTuningForTest } from "./stream-relay";
import { notify } from "./rpc";
import { setUpFetch } from "./proxy";

vi.mock("./rpc", () => ({ notify: vi.fn() }));
const notified = () => vi.mocked(notify).mock.calls.filter((c) => c[0] === "stream/dropped").map((c) => c[1]);
const resumed = () => vi.mocked(notify).mock.calls.filter((c) => c[0] === "stream/resumed").map((c) => c[1]);

const CHUNK = 16 * 1024;
const MS = 150;
const DATA = Buffer.alloc(CHUNK * 4 + 1000);
for (let i = 0; i < DATA.length; i++) DATA[i] = (i * 31 + (i >> 8)) & 0xff;

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, n: number) => void;
let behave: Handler = () => {};
let hits = 0;
const upstreamClosed: number[] = [];
let upstream: http.Server;
let base = "";
let seq = 0;

function range(req: http.IncomingMessage): [number, number] {
  const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || "")!;
  return [parseInt(m[1]), Math.min(parseInt(m[2]), DATA.length - 1)];
}

function head206(res: http.ServerResponse, s: number, e: number): void {
  res.writeHead(206, {
    "content-type": "audio/webm",
    "content-range": `bytes ${s}-${e}/${DATA.length}`,
    "content-length": String(e - s + 1),
  });
}

// a correct ranged answer, at most `cap` bytes
function serve(req: http.IncomingMessage, res: http.ServerResponse, cap = Infinity): void {
  const [s, e0] = range(req);
  const e = Math.min(e0, s + cap - 1);
  head206(res, s, e);
  res.end(DATA.subarray(s, e + 1));
}

interface Got { status: number; body: Buffer; cut: boolean }

function get(url: string, rangeHdr?: string, onData?: (req: http.ClientRequest) => void,
             extra: Record<string, string> = {}): Promise<Got> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    let status = 0;
    let done = false;
    const finish = (cut: boolean) => {
      if (done) return;
      done = true;
      resolve({ status, body: Buffer.concat(parts), cut });
    };
    const req = http.get(url, { headers: { ...(rangeHdr ? { Range: rangeHdr } : {}), ...extra } }, (res) => {
      status = res.statusCode || 0;
      res.on("data", (d: Buffer) => { parts.push(d); onData?.(req); });
      res.on("end", () => finish(false));
      res.on("aborted", () => finish(true));
      res.on("error", () => finish(true));
      res.on("close", () => finish(!res.complete));
    });
    req.on("error", () => finish(true));
  });
}

let lines: string[] = [];
const relayLines = (word: string) => lines.filter((l) => l.startsWith("[relay]") && l.includes(word));
async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// The relay fetches through the dispatcher melo installs (setUpFetch: jsdom's
// undici), not Node's own. Each test gets its own upstream: a socket an earlier
// test closed must not wait in the pool to fail the next request (502 for 504).
const undici = createRequire(createRequire(import.meta.url).resolve("jsdom"))("undici");
let dispatcherBefore: unknown;

beforeAll(() => {
  setRelayTuningForTest({ chunk: CHUNK, headersMs: MS, idleMs: MS });
  dispatcherBefore = undici.getGlobalDispatcher();
  setUpFetch({});
});

afterAll(() => { undici.setGlobalDispatcher(dispatcherBefore); });

let spy: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  upstream = http.createServer((req, res) => {
    const n = hits++;
    res.on("close", () => upstreamClosed.push(n));
    behave(req, res, n);
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  lines = [];
  hits = 0;
  upstreamClosed.length = 0;
  vi.mocked(notify).mockClear();
  spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { lines.push(a.join(" ")); });
});
afterEach(async () => {
  spy.mockRestore();
  upstream.closeAllConnections();
  await new Promise((r) => upstream.close(r));
});

const fresh = (vid = "vid12345678") => relayUrl(`${base}/v${seq++}?secret=sig`, undefined, undefined, vid);

describe("stream relay", () => {
  it("serves a whole file across chunks with one open and one end line", async () => {
    behave = (req, res) => serve(req, res);
    const url = await fresh();
    const got = await get(url, "bytes=0-");
    expect(got.status).toBe(206);
    expect(got.body.equals(DATA)).toBe(true);
    expect(relayLines(" open ")).toHaveLength(1);
    expect(relayLines(" open ")[0]).toMatch(/vid12345678 open range=bytes=0- status=206 size=\d+/);
    expect(relayLines(" end ")).toHaveLength(1);
    expect(relayLines(" end ")[0]).toMatch(new RegExp(`end sent=${DATA.length} in \\d+ms complete$`));
    expect(notified()).toHaveLength(0);
    expect(lines.join("\n")).not.toContain("secret");
    expect(lines.join("\n")).not.toContain(base);
  });

  it("(a) ends with a timeout when upstream never answers", async () => {
    behave = () => {};
    const url = await fresh();
    const t0 = Date.now();
    const got = await get(url, "bytes=0-");
    expect(Date.now() - t0).toBeLessThan(MS * 3 + 1000);
    expect(got.status).toBe(504);
    expect(relayLines(" retry ")).toHaveLength(2);
    expect(relayLines(" retry ")[0]).toContain("no headers");
    expect(relayLines(" end ")).toHaveLength(1);
    expect(relayLines(" end ")[0]).toMatch(/end sent=0 in \d+ms timeout status=504$/);
    expect(notified()).toHaveLength(0);   // no headers sent: the player sees the 504 itself
    await until(() => upstreamClosed.length === hits);
  });

  it("(b) recovers from a body that stalls mid-chunk, from the same offset", async () => {
    behave = (req, res, n) => {
      if (n !== 0) return serve(req, res);
      const [s, e] = range(req);
      head206(res, s, e);
      res.write(DATA.subarray(s, s + 5000));   // then silence
    };
    const url = await fresh();
    const got = await get(url, "bytes=0-");
    expect(got.body.equals(DATA)).toBe(true);
    expect(relayLines(" retry ")).toHaveLength(1);
    expect(relayLines(" retry ")[0]).toContain("at byte 5000: body idle");
    expect(relayLines(" end ")[0]).toMatch(/complete$/);
  });

  it("(b) cuts the response after three stalls instead of leaving it open", async () => {
    behave = (req, res) => {
      const [s, e] = range(req);
      head206(res, s, e);
      res.write(DATA.subarray(s, s + 100));
    };
    const url = await fresh();
    const t0 = Date.now();
    const got = await get(url, "bytes=0-");
    expect(Date.now() - t0).toBeLessThan(MS * 3 + 1000);
    expect(got.cut).toBe(true);
    expect(relayLines(" end ")).toHaveLength(1);
    expect(relayLines(" end ")[0]).toMatch(/timeout$/);
    // the player takes the cut for an end of stream: melo is told where it stopped
    expect(notified()).toEqual([{ url, videoId: "vid12345678", at: 300 }]);
  });

  it("tells melo of an upstream error after the headers, not of the silence scan's", async () => {
    behave = (req, res) => {   // the first chunk, then 500s
      if (range(req)[0] === 0) return serve(req, res);
      res.writeHead(500); res.end();
    };
    const url = await fresh();
    const got = await get(url, "bytes=0-");
    expect(got.cut).toBe(true);
    expect(notified()).toEqual([{ url, videoId: "vid12345678", at: CHUNK }]);
    vi.mocked(notify).mockClear();
    const scan = await get(url, "bytes=0-", undefined, { "User-Agent": "Lavf/61.7.100" });
    expect(scan.cut).toBe(true);
    expect(notified()).toHaveLength(0);
    // the player reconnects and the stream flows again: melo is told once
    behave = (req, res) => serve(req, res);
    await get(url, `bytes=${CHUNK}-`, undefined, { "User-Agent": "Lavf/61.7.100" });
    expect(resumed()).toHaveLength(0);
    const again = await get(url, `bytes=${CHUNK}-`);
    expect(again.body.equals(DATA.subarray(CHUNK))).toBe(true);
    expect(resumed()).toEqual([{ url, videoId: "vid12345678" }]);
    await get(url, `bytes=${CHUNK}-`);
    expect(resumed()).toHaveLength(1);
  });

  it("(c) a short 206 advances by the bytes received", async () => {
    behave = (req, res) => serve(req, res, 10_000);
    const url = await fresh();
    const got = await get(url, `bytes=1000-${DATA.length - 1}`);
    expect(got.status).toBe(206);
    expect(got.body.equals(DATA.subarray(1000))).toBe(true);
    expect(relayLines(" retry ")).toHaveLength(0);
    expect(relayLines(" end ")).toHaveLength(1);
    expect(relayLines(" end ")[0]).toMatch(/complete$/);
  });

  it("(d) a client disconnect mid-chunk aborts the fetch and the prefetch", async () => {
    behave = (req, res) => {
      const [s, e] = range(req);
      head206(res, s, e);
      res.write(DATA.subarray(s, s + 4000));   // then hold
    };
    const url = await fresh();
    const p = get(url, "bytes=0-", (req) => { setTimeout(() => req.destroy(), 30); });
    await p;
    await until(() => relayLines(" end ").length === 1, MS * 2);
    expect(relayLines(" end ")[0]).toMatch(/client closed$/);
    expect(hits).toBe(2);   // the chunk and its prefetch
    await until(() => upstreamClosed.length === 2, MS * 2);
    expect(relayLines(" retry ")).toHaveLength(0);
  });

  it("adds no listener per chunk", async () => {
    const warnings: string[] = [];
    const onWarn = (w: Error) => warnings.push(w.name);
    process.on("warning", onWarn);
    setRelayTuningForTest({ chunk: 1024 });
    try {
      behave = (req, res) => serve(req, res);
      const got = await get(await fresh(), "bytes=0-");
      expect(got.body.equals(DATA)).toBe(true);
      await new Promise((r) => setTimeout(r, 20));
      expect(warnings).not.toContain("MaxListenersExceededWarning");
    } finally {
      setRelayTuningForTest({ chunk: CHUNK });
      process.off("warning", onWarn);
    }
  });

  it("logs evictions and a 404 for an evicted id", async () => {
    behave = (req, res) => serve(req, res);
    const first = await fresh("evictme0001");
    for (let i = 0; i < 64; i++) await fresh();
    expect(relayLines("evictme0001 evicted")).toHaveLength(1);
    const got = await get(first, "bytes=0-");
    expect(got.status).toBe(404);
    expect(relayLines(" 404 evicted evictme0001")).toHaveLength(1);
  });
});

// undici #5360: a peer that closes after a body the reader has not taken yet left
// the parser paused, and Node 22's undici (6.x) threw an uncatchable assertion
// that ended the sidecar. melo's dispatcher (undici 8.6+, #5474) completes it.
describe("stream relay, an upstream that closes each connection", () => {
  const BIG = Buffer.alloc(1024 * 1024 + 80 * 1024);
  for (let i = 0; i < BIG.length; i++) BIG[i] = (i * 13 + (i >> 10)) & 0xff;

  it("serves the whole file to a player that holds off, its last chunk read after the close", async () => {
    setRelayTuningForTest({ chunk: 1024 * 1024 });
    try {
      behave = (req, res) => {
        const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || "")!;
        const s = +m[1], e = Math.min(+m[2], BIG.length - 1);
        res.writeHead(206, { "content-type": "audio/webm", connection: "close",
          "content-range": `bytes ${s}-${e}/${BIG.length}`, "content-length": String(e - s + 1) });
        res.end(BIG.subarray(s, e + 1));
      };
      const url = await fresh();
      // the 80 KB last chunk is prefetched, sent and closed while the first one waits on the player
      const body = await new Promise<Buffer>((resolve, reject) => {
        http.get(url, { headers: { Range: "bytes=0-" } }, (res) => {
          const parts: Buffer[] = [];
          res.pause();
          setTimeout(() => { res.on("data", (d: Buffer) => parts.push(d)); res.resume(); }, 600);
          res.on("end", () => resolve(Buffer.concat(parts)));
          res.on("error", reject);
        }).on("error", reject);
      });
      expect(body.length).toBe(BIG.length);
      expect(body.equals(BIG)).toBe(true);
      expect(hits).toBe(2);
    } finally { setRelayTuningForTest({ chunk: CHUNK }); }
  });
});

// googlevideo drops a response whose body is left unread; a paced player left the
// prefetched chunk unread for ~37 s and every one of them ended in a retry.
describe("stream relay, an upstream that drops unread responses", () => {
  const SIZE = 16 * 1024 * 1024;   // past what loopback socket buffers hold
  const BIG = Buffer.alloc(SIZE * 2 + 4096);
  for (let i = 0; i < BIG.length; i += 4096) BIG[i] = (i >> 12) & 0xff;

  it("reads both chunks while the player holds off, with no retry", async () => {
    setRelayTuningForTest({ chunk: SIZE, idleMs: 5000 });
    try {
      behave = (req, res) => {
        const [s0, e0] = /bytes=(\d+)-(\d+)/.exec(req.headers.range || "")!.slice(1).map(Number);
        const e = Math.min(e0, BIG.length - 1);
        res.writeHead(206, { "content-type": "video/mp4",
          "content-range": `bytes ${s0}-${e}/${BIG.length}`, "content-length": String(e - s0 + 1) });
        const cut = setTimeout(() => res.destroy(), 800);
        res.end(BIG.subarray(s0, e + 1), () => clearTimeout(cut));
      };
      const url = await fresh();
      const body = await new Promise<Buffer>((resolve, reject) => {
        http.get(url, { headers: { Range: "bytes=0-" } }, (res) => {
          const parts: Buffer[] = [];
          res.pause();
          setTimeout(() => { res.on("data", (d: Buffer) => parts.push(d)); res.resume(); }, 1500);
          res.on("end", () => resolve(Buffer.concat(parts)));
          res.on("error", reject);
        }).on("error", reject);
      });
      expect(relayLines(" retry ")).toHaveLength(0);
      expect(body.length).toBe(BIG.length);
      expect(body.equals(BIG)).toBe(true);
    } finally { setRelayTuningForTest({ chunk: CHUNK, idleMs: MS }); }
  }, 20_000);
});

// RFC 9110: an unsatisfiable range is 416 with bytes */size, which souphttpsrc
// turns into end of stream.
describe("unsatisfiable ranges", () => {
  it("answers an inverted range 416 without asking upstream", async () => {
    behave = (req, res) => serve(req, res);
    const url = await relayUrl(`${base}/v${seq++}?clen=${DATA.length}`, undefined, undefined, "vid12345678");
    const got = await new Promise<{ status: number; cr?: string }>((resolve) =>
      http.get(url, { headers: { Range: "bytes=100-50" } }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode || 0, cr: res.headers["content-range"] as string }));
      }));
    expect(got.status).toBe(416);
    expect(got.cr).toBe(`bytes */${DATA.length}`);
    expect(hits).toBe(0);
  });
  it("passes upstream's 416 for a start past the end, and keeps the URL", async () => {
    let dropped = 0;
    behave = (req, res) => {
      const s = Number(/bytes=(\d+)-/.exec(req.headers.range || "")![1]);
      if (s >= DATA.length) { res.writeHead(416, { "content-range": `bytes */${DATA.length}` }); res.end(); return; }
      serve(req, res);
    };
    const url = await relayUrl(`${base}/v${seq++}`, undefined, () => { dropped++; }, "vid12345678");
    const got = await new Promise<{ status: number; cr?: string }>((resolve) =>
      http.get(url, { headers: { Range: `bytes=${DATA.length}-` } }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode || 0, cr: res.headers["content-range"] as string }));
      }));
    expect(got.status).toBe(416);
    expect(got.cr).toBe(`bytes */${DATA.length}`);
    expect(dropped).toBe(0);
    expect(notified()).toHaveLength(0);
  });
});
