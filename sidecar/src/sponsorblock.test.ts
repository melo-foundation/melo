import { describe, it, expect, beforeEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { clearSegmentCache, getSegments, lookupUrl, parseSegments, warmSegments } from "./sponsorblock";

const ID = "dQw4w9WgXcQ";
const answer = [
  { videoID: "aaaaaaaaaaa", segments: [{ segment: [1, 2], category: "sponsor", actionType: "skip", UUID: "x" }] },
  { videoID: ID, segments: [
    { segment: [200, 215.5], category: "music_offtopic", actionType: "skip", UUID: "b", videoDuration: 240.2 },
    { segment: [100, 100.4], category: "sponsor", actionType: "skip", UUID: "short" },
    { segment: [0, 12], category: "music_offtopic", actionType: "skip", UUID: "a" },
    { segment: [30, 40], category: "sponsor", actionType: "mute", UUID: "m" },
    { segment: [50, 40], category: "sponsor", actionType: "skip", UUID: "bad" },
    { segment: [60, 60], category: "poi_highlight", actionType: "poi", UUID: "p" },
  ] },
];

function reply(status: number, body?: unknown) {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(body === undefined ? "Not Found" : JSON.stringify(body), { status }));
}

beforeEach(() => clearSegmentCache());

describe("lookupUrl", () => {
  it("sends a four-character hash prefix, never the id", () => {
    const url = lookupUrl(ID);
    const prefix = createHash("sha256").update(ID).digest("hex").slice(0, 4);
    expect(url.startsWith(`https://sponsor.ajay.app/api/skipSegments/${prefix}?`)).toBe(true);
    expect(url).not.toContain(ID);
    const q = new URL(url).searchParams;
    expect(JSON.parse(q.get("categories")!)).toContain("music_offtopic");
    expect(JSON.parse(q.get("actionTypes")!)).toEqual(["skip"]);
  });
});

describe("parseSegments", () => {
  it("keeps this video's skip ranges in time order", () => {
    expect(parseSegments(answer, ID)).toEqual([
      { start: 0, end: 12, category: "music_offtopic", uuid: "a", videoDuration: 0 },
      { start: 200, end: 215.5, category: "music_offtopic", uuid: "b", videoDuration: 240.2 },
    ]);
  });

  it("is empty for another id or a malformed body", () => {
    expect(parseSegments(answer, "zzzzzzzzzzz")).toEqual([]);
    expect(parseSegments({ error: 1 }, ID)).toEqual([]);
    expect(parseSegments(null, ID)).toEqual([]);
  });
});

describe("getSegments", () => {
  it("reads the hashed answer and caches it per id", async () => {
    const f = reply(200, answer);
    expect(await getSegments(ID, f as any)).toHaveLength(2);
    expect(await getSegments(ID, f as any)).toHaveLength(2);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("shares one request between overlapping asks", async () => {
    const f = reply(200, answer);
    const [a, b] = await Promise.all([getSegments(ID, f as any), getSegments(ID, f as any)]);
    expect(a).toBe(b);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("caches a 404 as no segments", async () => {
    const f = reply(404);
    expect(await getSegments(ID, f as any)).toEqual([]);
    await getSegments(ID, f as any);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("asks again once a miss is five minutes old and a hit an hour", async () => {
    let t = 0;
    const clock = () => t;
    const miss = reply(404);
    await getSegments(ID, miss as any, clock);
    t = 299_000; await getSegments(ID, miss as any, clock);
    expect(miss).toHaveBeenCalledTimes(1);
    t = 301_000;
    const hit = reply(200, answer);
    expect(await getSegments(ID, hit as any, clock)).toHaveLength(2);
    t = 301_000 + 3_599_000; await getSegments(ID, hit as any, clock);
    expect(hit).toHaveBeenCalledTimes(1);
    t = 301_000 + 3_601_000; await getSegments(ID, hit as any, clock);
    expect(hit).toHaveBeenCalledTimes(2);
  });

  it("answers a failure with nothing and asks again next time", async () => {
    const down = reply(503, { error: "down" });
    expect(await getSegments(ID, down as any)).toEqual([]);
    const thrown = vi.fn(async () => { throw new TypeError("fetch failed"); });
    expect(await getSegments(ID, thrown as any)).toEqual([]);
    const sync = vi.fn(() => { throw new Error("no network"); });
    expect(await getSegments(ID, sync as any)).toEqual([]);
    const up = reply(200, answer);
    expect(await getSegments(ID, up as any)).toHaveLength(2);
  });

  it("never asks for an id that is not a YouTube video", async () => {
    const f = reply(200, answer);
    expect(await getSegments("plugin:track/1", f as any)).toEqual([]);
    expect(await getSegments("", f as any)).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("warmSegments", () => {
  it("asks each valid id once, at most twelve, and play then reads the cache", async () => {
    const f = reply(200, answer);
    const ids = [ID, ID, "bad", 5, ...Array.from({ length: 20 }, (_, i) => `abcdefghi${String(i).padStart(2, "0")}`)];
    expect(warmSegments(ids, f as any)).toBe(12);
    expect(f).toHaveBeenCalledTimes(12);
    expect(await getSegments(ID, f as any)).toHaveLength(2);
    expect(f).toHaveBeenCalledTimes(12);
    expect(warmSegments("x", f as any)).toBe(0);
  });
});
