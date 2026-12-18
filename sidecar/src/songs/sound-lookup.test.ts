import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { SoundAnswer } from "../acoustid";
import type { LibraryTrack } from "../library";
import type { Copy } from "./copies";
import { FRAMES_PER_SECOND, type Print } from "./fingerprint";
import { headResult } from "./listen-ahead";
import { lookupSound, opensCopy, type SoundLookupDeps } from "./sound-lookup";
import { tempDir } from "../test-temp";

const track = (extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id: "bmbAm-fKnbQ", title: "クローンクローン", channel: "Atena", duration: 214, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const stream = (key: string): Copy => {
  const [source, id] = key.split(":");
  return { key, kind: "stream", source, id, media: "sound", trackId: "bmbAm-fKnbQ" };
};
const print = (seconds: number, extra: Partial<Print> = {}): Print =>
  ({ duration: 214, raw: Array.from({ length: Math.round(seconds * FRAMES_PER_SECOND) }, (_, i) => i), compressed: `AQAD${seconds}`, ...extra });
const hit: SoundAnswer = { hit: { source: "acoustid", cleanTitle: "クローンクローン", artist: "Atena", confidence: 0.98 },
                           ids: { acoustid: "29739e18-afe0-42a1-867a-cafb66ec5960", mbid: "d5e41e79-e2d1-4330-9d3d-e37fa38196a4", score: 0.98 } };

function deps(o: Partial<SoundLookupDeps> & { prints?: Record<string, Print> } = {}) {
  const calls = { asked: [] as Array<{ duration: number; fingerprint: string }>, kept: [] as Array<[string, Print]>, printed: [] as string[],
                  heads: [] as string[], dropped: [] as string[] };
  const d: SoundLookupDeps = {
    storedPrint: (copy) => o.prints?.[copy],
    fileOf: () => undefined,
    streams: () => [stream("youtube:bmbAm-fKnbQ")],
    printOf: async (file) => { calls.printed.push(file); return print(120, { duration: 214.2 }); },
    fetchHead: async (c) => { calls.heads.push(c.key); return { file: "/heard/head", duration: 214 }; },
    drop: (file) => { calls.dropped.push(file); },
    keep: (copy, p) => { calls.kept.push([copy, p]); },
    ask: async (fp) => { calls.asked.push(fp); return hit; },
    log: () => {},
    ...o,
  };
  return { d, calls };
}

describe("Look up's AcoustID print", () => {
  it("takes a print that opens the copy and covers 120 s, or a shorter copy whole", () => {
    expect(opensCopy(print(118))).toBe(true);
    expect(opensCopy(print(60, { duration: 62, head: true }))).toBe(true);
    expect(opensCopy(print(120, { from: 40, head: true }))).toBe(false);
    expect(opensCopy(print(30, { head: true }))).toBe(false);
    expect(opensCopy(print(120, { duration: 0, head: true }))).toBe(false);
    expect(opensCopy(print(120, { duration: 0, head: true }), 214)).toBe(true);
    expect(opensCopy(print(120, { compressed: "" }))).toBe(false);
  });

  it("a playing song with no stream to fetch is printed from the bytes its play holds", async () => {
    const { d, calls } = deps({ streams: () => [], held: async () => "/heard/held" });
    const r = await lookupSound(track(), d);
    expect(r).toMatchObject({ how: "held", copy: "youtube:bmbAm-fKnbQ" });
    expect(calls.printed).toEqual(["/heard/held"]);
    expect(calls.heads).toEqual([]);
    expect(calls.dropped).toEqual(["/heard/held"]);
    expect(calls.kept.map(([k]) => k)).toEqual(["youtube:bmbAm-fKnbQ"]);
    expect(calls.asked).toHaveLength(1);
    const none = deps({ streams: () => [], held: async () => undefined });
    expect(await lookupSound(track(), none.d)).toEqual({ none: "no stream" });
  });

  it("reuses a print melo holds: nothing is fetched or printed", async () => {
    const stored = print(120, { head: true });
    const { d, calls } = deps({ prints: { "youtube:bmbAm-fKnbQ": stored } });
    const r = await lookupSound(track(), d);
    expect(r).toMatchObject({ how: "stored", copy: "youtube:bmbAm-fKnbQ", answer: hit });
    expect(calls.asked).toEqual([{ duration: 214, fingerprint: "AQAD120" }]);
    expect([calls.heads, calls.printed, calls.kept]).toEqual([[], [], []]);
  });

  it("reuses the file's print before the stream's, and asks a head of unknown length with the entry's", async () => {
    const both = deps({ prints: { "downloaded:bmbAm-fKnbQ": print(120, { duration: 213.9 }), "youtube:bmbAm-fKnbQ": print(120, { head: true }) } });
    expect(await lookupSound(track(), both.d)).toMatchObject({ how: "stored", copy: "downloaded:bmbAm-fKnbQ" });
    expect(both.calls.asked[0].duration).toBe(213.9);
    const unknown = deps({ prints: { "youtube:bmbAm-fKnbQ": print(120, { head: true, duration: 0 }) } });
    await lookupSound(track(), unknown.d);
    expect(unknown.calls.asked[0].duration).toBe(214);
  });

  it("prints the file when melo holds no print that opens the copy", async () => {
    const { d, calls } = deps({ prints: { "youtube:bmbAm-fKnbQ": print(120, { head: true, from: 31 }) }, fileOf: () => "/music/clone.opus" });
    expect(await lookupSound(track(), d)).toMatchObject({ how: "file", copy: "downloaded:bmbAm-fKnbQ" });
    expect(calls.printed).toEqual(["/music/clone.opus"]);
    expect(calls.kept.map(([k]) => k)).toEqual(["downloaded:bmbAm-fKnbQ"]);
    expect(calls.heads).toEqual([]);
  });

  it("with no fpcalc, or no stream that answers, asks nothing", async () => {
    const missing = deps({ printOf: async () => "missing" });
    expect(await lookupSound(track(), missing.d)).toEqual({ none: "no fpcalc" });
    const gone = deps({ fetchHead: async () => ({ why: "HTTP 403" }) });
    expect(await lookupSound(track(), gone.d)).toEqual({ none: "no stream answered" });
    expect([missing.calls.asked, gone.calls.asked]).toEqual([[], []]);
  });

  it("a second stream is tried when the first gives no audio", async () => {
    let n = 0;
    const { d, calls } = deps({ streams: () => [stream("youtube:x"), stream("nullbeat:y")],
                                fetchHead: async (c) => (n++ ? { file: `/heard/${c.id}`, duration: 0, ended: true } : { why: "HTTP 403" }) });
    const r = await lookupSound(track(), d);
    expect(r).toMatchObject({ how: "stream", copy: "nullbeat:y", print: { duration: 214.2, head: true } });
    expect(calls.dropped).toEqual(["/heard/y"]);
  });
});

describe("Look up's AcoustID print from a fake stream", () => {
  let server: Server, dir: string, served: string[];
  const body = Buffer.alloc(300 * 16000, 0).map((_, i) => i % 251);
  beforeEach(async () => {
    dir = tempDir("melo-sound-");
    served = [];
    server = createServer((req, res) => {
      served.push(String(req.headers.range ?? ""));
      const m = /bytes=(\d+)-(\d+)/.exec(String(req.headers.range ?? ""));
      const from = m ? Number(m[1]) : 0, to = m ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
      res.writeHead(m ? 206 : 200, { "Content-Type": "audio/webm", "Content-Length": String(to - from + 1) });
      res.end(body.subarray(from, to + 1));
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  });
  afterEach(async () => {
    await new Promise((ok) => server.close(ok));
    rmSync(dir, { recursive: true, force: true });
  });

  it("fetches the stream's first 120 s through the head path, prints it, keeps it for the copy and deletes the file", async () => {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/videoplayback`;
    let seq = 0, headFile = "", headBytes = 0;
    const { d, calls } = deps({
      fetchHead: async (c, seconds) => {
        const h = await headResult(c, seconds, {
          resolve: async () => ({ url, mime: "audio/webm", quality: { codec: "opus", bitrate: 128, estimated: false }, duration: 300 }),
          fetch: globalThis.fetch, tmp: () => join(dir, `ahead-${++seq}.head`),
        });
        return "file" in h ? { file: h.file, duration: 300 } : { why: h.why };
      },
      printOf: async (file) => {
        headFile = file;
        const bytes = readFileSync(file);
        headBytes = bytes.length;
        expect(bytes.equals(body.subarray(0, bytes.length))).toBe(true);
        return print(120, { duration: 125 });
      },
      drop: (file) => rmSync(file, { force: true }),
    });
    const r = await lookupSound(track({ duration: 300 }), d);
    expect(r).toMatchObject({ how: "stream", copy: "youtube:bmbAm-fKnbQ", answer: hit });
    expect(served).toEqual([`bytes=0-${125 * 16000 - 1}`]);
    expect(headBytes).toBe(125 * 16000);
    expect(existsSync(headFile)).toBe(false);
    expect(calls.kept).toEqual([["youtube:bmbAm-fKnbQ", expect.objectContaining({ duration: 300, head: true, compressed: "AQAD120" })]]);
    expect(calls.asked).toEqual([{ duration: 300, fingerprint: "AQAD120" }]);
  });
});
