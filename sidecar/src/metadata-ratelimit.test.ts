import { describe, it, expect, vi, afterEach } from "vitest";

describe("rate limiter", () => {
  it("serialises overlapping callers instead of letting them race", async () => {
    vi.resetModules();
    const at: number[] = [];
    vi.stubGlobal("fetch", async () => { at.push(Date.now()); return new Response("{}"); });
    const { __rateLimitedFetchForTest: rl } = await import("./metadata");
    const t0 = Date.now();
    await Promise.all([rl("https://x/1", 60), rl("https://x/2", 60), rl("https://x/3", 60)]);
    expect(at.length).toBe(3);
    at.sort((a, b) => a - b);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(45);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(45);
    expect(at[2] - t0).toBeGreaterThanOrEqual(150);
    vi.unstubAllGlobals();
  });
});

describe("MusicBrainz's pace", () => {
  const ID = "833f00e1-781f-4edd-90e4-e52712618862";
  const load = async (answer: (n: number) => Response) => {
    vi.resetModules();
    vi.useFakeTimers();
    const at: number[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).includes("musicbrainz.org")) at.push(Date.now());
      return answer(at.length);
    });
    const m = await import("./metadata");
    return { m, at };
  };
  const quiet = () => vi.spyOn(console, "log").mockImplementation(() => {});
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("callers in parallel never send within 1.1 s of each other", async () => {
    quiet();
    const { m, at } = await load(() => new Response(JSON.stringify({ recordings: [], artists: [] })));
    const all = Promise.all([m.mbRecording(ID), m.lookupMusicBrainz("Daft Punk", "Get Lucky"), m.mbRecording(ID),
                             m.lookupMusicBrainz("Justice", "D.A.N.C.E.")]);
    await vi.advanceTimersByTimeAsync(20_000);
    await all;
    expect(at.length).toBeGreaterThanOrEqual(4);
    at.sort((a, b) => a - b);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(1100);
  });

  const holds = async (answers: (() => Response)[]) => {
    const { m, at } = await load((n) => answers[n - 1]());
    const all = (async () => { for (const _ of answers) await m.mbRecording(ID).catch(() => {}); })();
    await vi.advanceTimersByTimeAsync(600_000);
    await all;
    return at.slice(1).map((t, i) => t - at[i]);
  };
  const busy = (retry?: string) => () => new Response("", { status: 503, ...(retry ? { headers: { "Retry-After": retry } } : {}) });
  const fine = () => new Response(JSON.stringify({ title: "" }));

  it("a 503 holds the next request 5 s, doubling while 503s repeat, to a minute; an answer resets it", async () => {
    quiet();
    const gaps = await holds([busy(), busy(), busy(), busy(), busy(), busy(), fine, busy(), fine]);
    expect(gaps.slice(0, 5).map((g) => Math.round(g / 1000))).toEqual([5, 10, 20, 40, 60]);
    expect(gaps[5]).toBeGreaterThanOrEqual(60_000);
    expect(gaps[5]).toBeLessThan(61_000);
    expect(Math.round(gaps[7] / 1000)).toBe(5);
  });

  it("a 503 holds the next request for its Retry-After, at most a minute", async () => {
    quiet();
    const gaps = await holds([busy("7"), busy("3600"), fine]);
    expect(Math.round(gaps[0] / 1000)).toBe(7);
    expect(Math.round(gaps[1] / 1000)).toBe(60);
  });
});

describe("a request that never answers", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("a hung Deezer lookup ends after 30 s", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", (_u: string, init?: RequestInit) => new Promise((_ok, no) => {
      init?.signal?.addEventListener("abort", () => no(init.signal!.reason));
    }));
    const m = await import("./metadata");
    let done = false;
    const run = m.lookupDeezer("Nirvana", "Smells Like Teen Spirit", 301).finally(() => { done = true; });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(done).toBe(true);
    expect(await run).toBeNull();
  });
});
