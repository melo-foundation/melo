import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyHeldWhole, ffmpegInput, heldDir, holdPlace, holdPolicyChanged, relayHolds, relayOrigin, relayUrl, relayedFrom, setHeldRootForTest,
         setHoldPolicyForTest, setRelayTuningForTest, sweepHeld, type HoldPolicy } from "./stream-relay";
import { LEVELS, memoryLevers } from "./memory-levers";
import { headFetch } from "./songs/listen-ahead";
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

const undici = createRequire(createRequire(import.meta.url).resolve("jsdom"))("undici");
let dispatcherBefore: unknown;

const MB = 1024 * 1024;
const POLICY: HoldPolicy = { where: "both", seconds: 20 * 60, memoryBytes: 64 * MB, diskBytes: 1024 * MB };
const heldRoot = mkdtempSync(join(tmpdir(), "melo-held-"));

beforeAll(() => {
  setHoldPolicyForTest(POLICY);
  setHeldRootForTest(heldRoot);
  setRelayTuningForTest({ chunk: CHUNK, headersMs: MS, idleMs: MS });
  dispatcherBefore = undici.getGlobalDispatcher();
  setUpFetch({});
});

afterAll(() => {
  undici.setGlobalDispatcher(dispatcherBefore);
  setHoldPolicyForTest(null);
  setHeldRootForTest(null);
  rmSync(heldRoot, { recursive: true, force: true });
});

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
    expect(notified()).toHaveLength(0);
    await until(() => upstreamClosed.length === hits);
  });

  it("(b) recovers from a body that stalls mid-chunk, from the same offset", async () => {
    behave = (req, res, n) => {
      if (n !== 0) return serve(req, res);
      const [s, e] = range(req);
      head206(res, s, e);
      res.write(DATA.subarray(s, s + 5000));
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
    expect(notified()).toEqual([{ url, videoId: "vid12345678", at: 300 }]);
  });

  it("tells melo of an upstream error after the headers, not of the silence scan's", async () => {
    behave = (req, res) => {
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
    behave = (req, res) => serve(req, res);
    await get(url, `bytes=${CHUNK}-`, undefined, { "User-Agent": "Lavf/61.7.100" });
    expect(resumed()).toHaveLength(0);
    const again = await get(url, `bytes=${CHUNK}-`);
    expect(again.body.equals(DATA.subarray(CHUNK))).toBe(true);
    expect(resumed()).toEqual([{ url, videoId: "vid12345678" }]);
    await get(url, `bytes=${CHUNK}-`);
    expect(resumed()).toHaveLength(1);
  });

  it("a loudness measure failing after its headers tells melo nothing", async () => {
    behave = (req, res) => {
      if (range(req)[0] === 0) return serve(req, res);
      res.writeHead(500); res.end();
    };
    const url = await fresh();
    const measure = await get(url, "bytes=0-", undefined, { "User-Agent": "melo-measure" });
    expect(measure.cut).toBe(true);
    expect(notified()).toHaveLength(0);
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
      res.write(DATA.subarray(s, s + 4000));
    };
    const url = await fresh();
    const p = get(url, "bytes=0-", (req) => { setTimeout(() => req.destroy(), 30); });
    await p;
    await until(() => relayLines(" end ").length === 1, MS * 2);
    expect(relayLines(" end ")[0]).toMatch(/client closed$/);
    expect(hits).toBe(2);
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

describe("stream relay, an upstream that drops unread responses", () => {
  const SIZE = 16 * 1024 * 1024;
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

function station(req: http.IncomingMessage, res: http.ServerResponse, icy = true): void {
  res.writeHead(200, { "content-type": "audio/mpeg", ...(icy ? { "icy-name": "Test FM", "icy-br": "128" } : {}),
                       ...(icy && req.headers["icy-metadata"] === "1" ? { "icy-metaint": "16000" } : {}) });
  const frame = Buffer.alloc(417, 0xff);
  const timer = setInterval(() => res.write(frame), 10);
  res.on("close", () => clearInterval(timer));
}

function getSome(url: string, bytes: number, headers: Record<string, string> = {}):
    Promise<{ status: number; headers: http.IncomingHttpHeaders; got: number }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      let got = 0;
      res.on("data", (d: Buffer) => {
        got += d.length;
        if (got >= bytes) { resolve({ status: res.statusCode || 0, headers: res.headers, got }); req.destroy(); }
      });
      res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, got }));
    });
    req.on("error", reject);
  });
}

describe("stream relay, live streams", () => {
  it("passes a station through as 200 with no length and no ranges, asking upstream for no Range", async () => {
    const asked: Array<string | undefined> = [];
    behave = (req, res) => { asked.push(req.headers.range); station(req, res); };
    const url = await fresh();
    const got = await getSome(url, 4000, { Range: "bytes=0-" });
    expect(got.status).toBe(200);
    expect(got.headers["content-length"]).toBeUndefined();
    expect(got.headers["content-range"]).toBeUndefined();
    expect(got.headers["accept-ranges"]).toBe("none");
    expect(got.headers["icy-name"]).toBe("Test FM");
    expect(got.headers["icy-metaint"]).toBeUndefined();
    expect(asked.at(-1)).toBeUndefined();
    expect(relayLines("live: no length and no ranges")).toHaveLength(1);
    expect(lines.join("\n")).not.toMatch(/ignored Range|status=502/);
  });

  it("never asks a known station for a byte past now, and answers a scan's end-of-file Range from now", async () => {
    const asked: Array<string | undefined> = [];
    behave = (req, res) => { asked.push(req.headers.range); station(req, res); };
    const url = await relayUrl(`${base}/v${seq++}`, undefined, undefined, "station1", { live: true });
    const got = await getSome(url, 2000, { Range: "bytes=9007199254740863-" });
    expect(got.status).toBe(200);
    expect(asked).toEqual([undefined]);
    await until(() => relayLines("station1 end live ").length === 1);
    expect(lines.join("\n")).not.toMatch(/ignored Range|status=502/);
  });

  it("passes icy metadata through only to a client that asks for it", async () => {
    behave = (req, res) => station(req, res);
    const url = await relayUrl(`${base}/v${seq++}`, undefined, undefined, "station2", { live: true });
    const got = await getSome(url, 1000, { "Icy-MetaData": "1" });
    expect(got.headers["icy-metaint"]).toBe("16000");
  });

  it("takes an answer with no length and no icy headers as live too", async () => {
    behave = (req, res) => station(req, res, false);
    const url = await fresh();
    const got = await getSome(url, 3000, { Range: "bytes=0-" });
    expect(got.status).toBe(200);
    expect(got.headers["accept-ranges"]).toBe("none");
  });

  it("ends the answer when the station stops sending, with no 502", async () => {
    behave = (req, res) => { res.writeHead(200, { "content-type": "audio/mpeg", "icy-name": "x" }); res.write(Buffer.alloc(500)); };
    const url = await relayUrl(`${base}/v${seq++}`, undefined, undefined, "station3", { live: true });
    const got = await get(url);
    expect(got.status).toBe(200);
    expect(got.body.length).toBe(500);
    await until(() => relayLines("station3 end live ").length === 1);
    expect(relayLines("station3 end live ")[0]).toMatch(/idle$/);
  });
});

describe("stream relay, a small file held whole", () => {
  const held = (vid = "vid12345678", onErr?: (s: number) => void) =>
    relayUrl(`${base}/v${seq++}?clen=${DATA.length}&secret=sig`, undefined, onErr, vid);

  it("plays on from memory after its URL expired, with no upstream request", async () => {
    behave = (req, res) => serve(req, res);
    const url = await held();
    const first = await get(url, "bytes=0-");
    expect(first.body.equals(DATA)).toBe(true);
    await until(() => relayLines(" held whole ").length === 1);
    const asked = hits;
    expect(asked).toBe(Math.ceil(DATA.length / CHUNK));
    behave = (_req, res) => { res.writeHead(403); res.end(); };
    const resume = await get(url, `bytes=${CHUNK + 123}-`);
    expect(resume.status).toBe(206);
    expect(resume.body.equals(DATA.subarray(CHUNK + 123))).toBe(true);
    const scan = await get(url, "bytes=0-", undefined, { "User-Agent": "Lavf/61.7.100" });
    expect(scan.body.equals(DATA)).toBe(true);
    const plain = await get(url);
    expect(plain.status).toBe(200);
    expect(plain.body.equals(DATA)).toBe(true);
    expect(hits).toBe(asked);
    expect(notified()).toHaveLength(0);
  });

  it("hands a playing song's held bytes to its print, with no upstream request", async () => {
    behave = (req, res) => serve(req, res);
    const dir = mkdtempSync(join(tmpdir(), "melo-held-"));
    try {
      const url = await held("vidHELD0001");
      expect(await copyHeldWhole("vidHELD0001", join(dir, "a"))).toBe(false);
      await get(url, "bytes=0-");
      await until(() => relayLines(" held whole ").length === 1);
      const asked = hits;
      expect(await copyHeldWhole("vidHELD0001", join(dir, "b"))).toBe(true);
      expect(readFileSync(join(dir, "b")).equals(DATA)).toBe(true);
      expect(hits).toBe(asked);
      expect(await copyHeldWhole("otherVideo1", join(dir, "c"))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("serves several readers from one download", async () => {
    behave = (req, res) => setTimeout(() => serve(req, res), 30);
    const url = await held();
    const all = await Promise.all([get(url, "bytes=0-"), get(url, "bytes=0-", undefined, { "User-Agent": "melo-measure" }),
                                   get(url, `bytes=${CHUNK}-`)]);
    expect(all[0].body.equals(DATA)).toBe(true);
    expect(all[1].body.equals(DATA)).toBe(true);
    expect(all[2].body.equals(DATA.subarray(CHUNK))).toBe(true);
    expect(hits).toBe(Math.ceil(DATA.length / CHUNK));
  });

  it("answers 403 for bytes it never read once upstream refuses, and says so to its owner", async () => {
    behave = (req, res) => {
      if (range(req)[0] === 0) return serve(req, res);
      res.writeHead(403); res.end();
    };
    const errors: number[] = [];
    const url = await held("vid12345678", (s) => errors.push(s));
    const got = await get(url, "bytes=0-");
    expect(got.cut).toBe(true);
    expect(got.body.equals(DATA.subarray(0, CHUNK))).toBe(true);
    expect(notified()).toEqual([{ url, videoId: "vid12345678", at: CHUNK }]);
    expect(errors).toEqual([403]);
    const later = await get(url, `bytes=${CHUNK + 10}-`);
    expect(later.status).toBe(403);
    const head = await get(url, "bytes=0-99");
    expect(head.status).toBe(206);
    expect(head.body.equals(DATA.subarray(0, 100))).toBe(true);
  });

  it("reads on after a failure that passed", async () => {
    let fail = true;
    behave = (req, res) => {
      if (range(req)[0] === 0 || !fail) return serve(req, res);
      res.writeHead(500); res.end();
    };
    const url = await held();
    const got = await get(url, "bytes=0-");
    expect(got.cut).toBe(true);
    fail = false;
    const again = await get(url, `bytes=${CHUNK}-`);
    expect(again.body.equals(DATA.subarray(CHUNK))).toBe(true);
    expect(resumed()).toEqual([{ url, videoId: "vid12345678" }]);
  });

  it("streams a file past the size limit as before", async () => {
    setHoldPolicyForTest({ ...POLICY, where: "memory", memoryBytes: DATA.length - 1 });
    try {
      behave = (req, res) => serve(req, res);
      const url = await held();
      const got = await get(url, "bytes=0-");
      expect(got.body.equals(DATA)).toBe(true);
      expect(relayLines(" held whole ")).toHaveLength(0);
      await get(url, "bytes=0-");
      expect(hits).toBe(2 * Math.ceil(DATA.length / CHUNK));
    } finally { setHoldPolicyForTest(POLICY); }
  });
});

describe("stream relay, a plugin's stream held whole", () => {
  let upstreamBytes = 0;
  const counted = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const [s, e] = range(req);
    upstreamBytes += e - s + 1;
    serve(req, res);
  };
  beforeEach(() => { upstreamBytes = 0; });
  const plugin = (onErr?: (s: number) => void, path = `/p${seq++}?api_key=tok`) =>
    relayUrl(`${base}${path}`, undefined, onErr, undefined, { hold: true });

  it("holds a file its first 206 sizes, and plays on from memory once upstream is gone", async () => {
    behave = counted;
    const url = await plugin();
    expect(relayedFrom(url)).toBe(`${base}/p${seq - 1}?api_key=tok`);
    const first = await get(url);
    expect(first.status).toBe(200);
    expect(first.body.equals(DATA)).toBe(true);
    await until(() => relayLines(" held whole ").length === 1);
    expect(relayHolds(url)).toBe(true);
    expect(upstreamBytes).toBe(DATA.length);
    const asked = hits;
    behave = (_req, res) => { res.socket?.destroy(); };
    const resume = await get(url, `bytes=${CHUNK * 2 + 7}-`);
    expect(resume.status).toBe(206);
    expect(resume.body.equals(DATA.subarray(CHUNK * 2 + 7))).toBe(true);
    expect(hits).toBe(asked);
    expect(notified()).toHaveLength(0);
  });

  it("holds a file a server that ignores Range sends whole, sized by its Content-Length", async () => {
    behave = (_req, res) => {
      upstreamBytes += DATA.length;
      res.writeHead(200, { "content-type": "audio/flac", "content-length": String(DATA.length) });
      res.end(DATA);
    };
    const url = await plugin();
    const got = await get(url, "bytes=0-");
    expect(got.body.equals(DATA)).toBe(true);
    await until(() => relayLines(" held whole ").length === 1);
    expect(hits).toBe(1);
    behave = (_req, res) => { res.writeHead(403); res.end(); };
    const resume = await get(url, `bytes=${CHUNK}-`);
    expect(resume.body.equals(DATA.subarray(CHUNK))).toBe(true);
    expect(hits).toBe(1);
  });

  it("answers 403 for an expired link it does not hold, and tells its owner, so the play resolves afresh", async () => {
    setHoldPolicyForTest({ ...POLICY, where: "off" });
    try {
      behave = counted;
      const errors: number[] = [];
      const url = await plugin((st) => errors.push(st));
      const first = await get(url, "bytes=0-");
      expect(first.body.equals(DATA)).toBe(true);
      expect(relayHolds(url)).toBe(false);
      behave = (_req, res) => { res.writeHead(403); res.end(); };
      const resume = await get(url, `bytes=${CHUNK + 5}-`);
      expect(resume.status).toBe(403);
      expect(errors).toEqual([403]);
      behave = counted;
      const again = await plugin();
      const rest = await get(again, `bytes=${CHUNK + 5}-`);
      expect(rest.status).toBe(206);
      expect(rest.body.equals(DATA.subarray(CHUNK + 5))).toBe(true);
    } finally { setHoldPolicyForTest(POLICY); }
  });

  it("a fingerprint head of the playing copy reads the held bytes: one upstream fetch for both", async () => {
    behave = (req, res) => setTimeout(() => counted(req, res), 20);
    const url = await plugin();
    const [play, head] = await Promise.all([
      get(url),
      (async () => {
        await until(() => relayLines(" size ").length === 1);
        const r = await headFetch(url, { headers: { Range: `bytes=0-${CHUNK * 2 - 1}` } });
        return Buffer.from(await r.arrayBuffer());
      })(),
    ]);
    expect(play.body.equals(DATA)).toBe(true);
    expect(head.equals(DATA.subarray(0, CHUNK * 2))).toBe(true);
    await until(() => relayLines(" held whole ").length === 1);
    expect(upstreamBytes).toBe(DATA.length);
    expect(hits).toBe(Math.ceil(DATA.length / CHUNK));
    expect(notified()).toHaveLength(0);
  });

  it("sends a server's own headers on every request, and never logs its address", async () => {
    const auth: Array<string | undefined> = [];
    behave = (req, res) => { auth.push(req.headers["x-emby-token"] as string | undefined); counted(req, res); };
    const url = await relayUrl(`${base}/p${seq++}?api_key=tok`, { "X-Emby-Token": "tok2" }, undefined, undefined, { hold: true });
    const got = await get(url);
    expect(got.body.equals(DATA)).toBe(true);
    await until(() => relayLines(" held whole ").length === 1);
    expect(auth.length).toBe(Math.ceil(DATA.length / CHUNK));
    expect(auth.every((a) => a === "tok2")).toBe(true);
    expect(lines.join("\n")).not.toMatch(/tok|127\.0\.0\.1:\d+\/p/);
  });

  it("a head alone reads only its range and holds nothing", async () => {
    behave = counted;
    const url = await plugin();
    const r = await headFetch(url, { headers: { Range: "bytes=0-999" } });
    expect(Buffer.from(await r.arrayBuffer()).equals(DATA.subarray(0, 1000))).toBe(true);
    expect(relayHolds(url)).toBe(false);
    expect(upstreamBytes).toBe(1000);
    expect(relayLines(" held whole ")).toHaveLength(0);
  });

  it("never holds a station: it plays live", async () => {
    behave = (req, res) => station(req, res);
    const url = await plugin();
    const got = await getSome(url, 4000);
    expect(got.status).toBe(200);
    expect(got.headers["accept-ranges"]).toBe("none");
    expect(relayHolds(url)).toBe(false);
    expect(relayLines("live: no length and no ranges")).toHaveLength(1);
  });

  it("sends the player to a playlist's own URL", async () => {
    behave = (_req, res) => { res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }); res.end("#EXTM3U\n"); };
    const url = await plugin(undefined, `/list${seq++}.php?x=1`);
    const got = await new Promise<{ status: number; location?: string }>((resolve) =>
      http.get(url, (res) => { res.resume(); res.on("end", () => resolve({ status: res.statusCode || 0, location: res.headers.location })); }));
    expect(got.status).toBe(302);
    expect(got.location).toBe(relayedFrom(url));
    expect(relayHolds(url)).toBe(false);
  });
});

describe("hold policy", () => {
  const policyOf = (l: typeof LEVELS.smooth): HoldPolicy =>
    ({ where: l.heldSongs, seconds: l.heldMinutes * 60, memoryBytes: l.heldMemoryMb * MB, diskBytes: l.heldDiskMb * MB });
  const opus = 5 * MB, flac5 = 34 * MB, flac15 = 100 * MB, hires = 190 * MB;

  it("Off holds lossless songs up to 64 MB in memory and the rest on disk", () => {
    const p = policyOf(LEVELS.smooth);
    expect(holdPlace(p, opus, 240)).toBe("memory");
    expect(holdPlace(p, flac5, 300)).toBe("memory");
    expect(holdPlace(p, flac15, 900)).toBe("disk");
    expect(holdPlace(p, hires, 600)).toBe("disk");
  });

  it("Balanced holds lossy songs in memory and lossless ones on disk", () => {
    const p = policyOf(LEVELS.balanced);
    expect(holdPlace(p, opus, 240)).toBe("memory");
    expect(holdPlace(p, flac5, 300)).toBe("disk");
    expect(holdPlace(p, hires, 600)).toBe("disk");
  });

  it("Maximum holds every song on disk", () => {
    const p = policyOf(LEVELS.low);
    for (const [b, d] of [[opus, 240], [flac5, 300], [hires, 600]]) expect(holdPlace(p, b, d)).toBe("disk");
  });

  it("a song past the length limit is never held, nor one too large for it at hi-res rates", () => {
    const p = policyOf(LEVELS.smooth);
    expect(holdPlace(p, opus, 21 * 60)).toBeNull();
    expect(holdPlace(p, 20 * 60 * 768 * 1024 + 1)).toBeNull();
    expect(holdPlace(p, flac15)).toBe("disk");
    expect(holdPlace({ ...p, diskBytes: flac15 - 1 }, flac15, 900)).toBeNull();
    expect(holdPlace({ ...p, where: "off" }, opus, 240)).toBeNull();
    expect(holdPlace({ ...p, where: "memory" }, flac15, 900)).toBeNull();
  });

  it("Custom reads each lever, and a bad value reads as Off's", () => {
    expect(memoryLevers({ memory: "balanced", heldSongs: "off" })).toEqual(LEVELS.balanced);
    expect(memoryLevers({ memory: "custom", heldSongs: "disk", heldMinutes: 60, heldMemoryMb: "128", heldDiskMb: 4096,
                          memoryHelpers: "soon" }))
      .toEqual({ memoryHelpers: "soon", heldSongs: "disk", heldMinutes: 60, heldMemoryMb: 128, heldDiskMb: 4096 });
    expect(memoryLevers({ memory: "custom", heldSongs: "tape", heldMinutes: -1 })).toEqual(LEVELS.smooth);
    expect(memoryLevers({ memory: "nonsense" })).toEqual(LEVELS.smooth);
    expect(memoryLevers({})).toEqual(LEVELS.smooth);
  });
});

describe("stream relay, a song held on disk", () => {
  const files = () => { try { return readdirSync(heldDir()).filter((f) => f.endsWith(".part")); } catch { return []; } };
  const held = (extra = "") => relayUrl(`${base}/d${seq++}?clen=${DATA.length}${extra}&secret=sig`, undefined, undefined, "vid12345678");
  const disk = (o: Partial<HoldPolicy> = {}) => setHoldPolicyForTest({ ...POLICY, where: "disk", ...o });
  afterEach(() => { setHoldPolicyForTest({ ...POLICY, where: "off" }); holdPolicyChanged(); setHoldPolicyForTest(POLICY); });

  it("plays on from disk after its URL expired, with no upstream request", async () => {
    disk();
    behave = (req, res) => serve(req, res);
    const url = await held();
    const first = await get(url, "bytes=0-");
    expect(first.body.equals(DATA)).toBe(true);
    await until(() => relayLines(" held whole ").length === 1);
    expect(relayLines(" held whole ")[0]).toMatch(/on disk/);
    expect(relayHolds(url)).toBe(true);
    expect(files()).toHaveLength(1);
    const asked = hits;
    behave = (_req, res) => { res.socket?.destroy(); };
    const resume = await get(url, `bytes=${CHUNK * 3 + 11}-`);
    expect(resume.status).toBe(206);
    expect(resume.body.equals(DATA.subarray(CHUNK * 3 + 11))).toBe(true);
    const plain = await get(url);
    expect(plain.body.equals(DATA)).toBe(true);
    expect(hits).toBe(asked);
    expect(notified()).toHaveLength(0);
  });

  it("a plugin's stream with its length given is held on disk too", async () => {
    disk();
    behave = (req, res) => serve(req, res);
    const url = await relayUrl(`${base}/p${seq++}?api_key=tok`, undefined, undefined, undefined, { hold: true, seconds: 200 });
    expect((await get(url)).body.equals(DATA)).toBe(true);
    await until(() => relayLines(" held whole ").length === 1);
    behave = (_req, res) => { res.writeHead(403); res.end(); };
    expect((await get(url, `bytes=${CHUNK}-`)).body.equals(DATA.subarray(CHUNK))).toBe(true);
  });

  it("a song longer than the limit streams and holds nothing", async () => {
    disk({ seconds: 600 });
    behave = (req, res) => serve(req, res);
    const url = await held("&dur=601.5");
    expect((await get(url, "bytes=0-")).body.equals(DATA)).toBe(true);
    expect(relayHolds(url)).toBe(false);
    expect(files()).toHaveLength(0);
    const plugin = await relayUrl(`${base}/p${seq++}`, undefined, undefined, undefined, { hold: true, seconds: 700 });
    expect((await get(plugin)).body.equals(DATA)).toBe(true);
    expect(relayHolds(plugin)).toBe(false);
  });

  it("keeps the disk cap: the one a player opened longest ago goes, its file deleted", async () => {
    disk({ diskBytes: DATA.length * 2 + 10 });
    behave = (req, res) => serve(req, res);
    const urls = [await held(), await held(), await held()];
    for (const u of urls) {
      expect((await get(u, "bytes=0-")).body.equals(DATA)).toBe(true);
      await new Promise((r) => setTimeout(r, 5));
    }
    await until(() => relayLines(" held whole ").length === 3);
    expect(relayHolds(urls[0])).toBe(false);
    expect(relayHolds(urls[1])).toBe(true);
    expect(relayHolds(urls[2])).toBe(true);
    expect(files()).toHaveLength(2);
  });

  it("holds three songs at most, across memory and disk", async () => {
    setHoldPolicyForTest({ ...POLICY, where: "both", memoryBytes: DATA.length });
    behave = (req, res) => serve(req, res);
    const mem = [await held(), await held()];
    for (const u of mem) { await get(u, "bytes=0-"); await new Promise((r) => setTimeout(r, 5)); }
    disk();
    const onDisk = [await held(), await held()];
    for (const u of onDisk) { await get(u, "bytes=0-"); await new Promise((r) => setTimeout(r, 5)); }
    await until(() => relayLines(" held whole ").length === 4);
    expect([...mem, ...onDisk].map((u) => relayHolds(u))).toEqual([false, true, true, true]);
    expect(files()).toHaveLength(2);
  });

  it("a reader keeps a dropped hold's file until it ends", async () => {
    const BIG = Buffer.alloc(16 * MB);
    for (let i = 0; i < BIG.length; i += 4096) BIG[i] = (i >> 12) & 0xff;
    setRelayTuningForTest({ chunk: MB });
    try {
      disk();
      behave = (req, res) => {
        const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range!)!;
        const s0 = Number(m[1]), e0 = Math.min(Number(m[2]), BIG.length - 1);
        res.writeHead(206, { "content-range": `bytes ${s0}-${e0}/${BIG.length}`, "content-length": String(e0 - s0 + 1) });
        res.end(BIG.subarray(s0, e0 + 1));
      };
      const url = await relayUrl(`${base}/d${seq++}?clen=${BIG.length}`, undefined, undefined, "vid12345678");
      await get(url, "bytes=0-0");
      await until(() => relayLines(" held whole ").length === 1, 10000);
      behave = (_req, res) => { res.writeHead(403); res.end(); };
      let resume: (() => void) | null = null;
      const reading = new Promise<Buffer>((resolve) => {
        const parts: Buffer[] = [];
        http.get(url, (res) => {
          res.once("data", (d: Buffer) => {
            parts.push(d);
            res.pause();
            resume = () => { res.on("data", (x: Buffer) => parts.push(x)); res.resume(); };
          });
          res.on("end", () => resolve(Buffer.concat(parts)));
        });
      });
      await until(() => resume !== null);
      await new Promise((r) => setTimeout(r, 50));
      setHoldPolicyForTest({ ...POLICY, where: "off" });
      holdPolicyChanged();
      expect(relayHolds(url)).toBe(false);
      expect(files()).toHaveLength(1);
      resume!();
      expect((await reading).equals(BIG)).toBe(true);
      await until(() => files().length === 0);
    } finally { setRelayTuningForTest({ chunk: CHUNK }); }
  });

  it("a level that no longer holds on disk lets the holds go and deletes their files", async () => {
    disk();
    behave = (req, res) => serve(req, res);
    const url = await held();
    await get(url, "bytes=0-");
    await until(() => relayLines(" held whole ").length === 1);
    expect(files()).toHaveLength(1);
    setHoldPolicyForTest({ ...POLICY, where: "memory" });
    holdPolicyChanged();
    expect(relayHolds(url)).toBe(false);
    expect(files()).toHaveLength(0);
  });
});

describe("held songs left by an ended run", () => {
  it("are deleted at start; a live run's stay", () => {
    const root = mkdtempSync(join(tmpdir(), "melo-held-sweep-"));
    try {
      setHeldRootForTest(root);
      for (const name of ["999999999", String(process.ppid), "junk"]) {
        mkdirSync(join(root, name));
        writeFileSync(join(root, name, "a.part"), "x");
      }
      expect(sweepHeld()).toBe(2);
      expect(readdirSync(root)).toEqual([String(process.ppid)]);
      expect(sweepHeld()).toBe(0);
      const mine = heldDir();
      expect(mine).toBe(join(root, String(process.pid)));
      expect(existsSync(mine)).toBe(true);
    } finally {
      setHeldRootForTest(heldRoot);
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("ffmpegInput", () => {
  it("an https URL goes through the relay", async () => {
    const u = await ffmpegInput("https://cdn.example/a.m4a?sig=1");
    expect(u.startsWith(await relayOrigin() + "/s/")).toBe(true);
  });
  it("a relay URL, a file and a file URL stay as given", async () => {
    const relayed = await ffmpegInput("https://cdn.example/b.m4a");
    expect(await ffmpegInput(relayed)).toBe(relayed);
    expect(await ffmpegInput("/music/a.flac")).toBe("/music/a.flac");
    expect(await ffmpegInput("file:///music/a.flac")).toBe("file:///music/a.flac");
  });
});
