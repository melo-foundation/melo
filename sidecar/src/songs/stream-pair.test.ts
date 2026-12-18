import { describe, it, expect, vi, afterEach } from "vitest";
import { streamPairs, LONGEST_MEASURE_S, type PairDeps } from "./stream-pair";
import type { Copy } from "./copies";

const copy = (key = "jellyfin:jellyfin:1") => ({ key, kind: "stream", source: "jellyfin", id: "jellyfin:1", trackId: "jellyfin:1" }) as Copy;
const URL_ = "http://jf/1.flac";

function deps(o: Partial<PairDeps> = {}) {
  return {
    input: vi.fn(o.input ?? (async (u: string) => u)),
    tags: vi.fn(o.tags ?? (async () => undefined)),
    measure: vi.fn(o.measure ?? (async () => undefined)),
    keep: vi.fn(),
    metered: vi.fn(o.metered ?? (() => false)),
    log: vi.fn(),
  };
}

describe("streamPairs", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("keeps the file's own ReplayGain pair without measuring", async () => {
    const d = deps({ tags: async () => ({ loudness: -20.1, peak: 0.32 }) });
    await streamPairs(d)(copy(), URL_, { budgetMs: 1000, duration: 40 });
    expect(d.keep).toHaveBeenCalledWith(copy(), { loudness: -20.1, peak: 0.32 });
    expect(d.measure).not.toHaveBeenCalled();
  });

  it("measures the whole stream when its tags state no peak", async () => {
    const d = deps({ tags: async () => ({ loudness: -26 }), measure: async () => ({ loudness: -26.02, peak: 0.2, until: 40 }) });
    await streamPairs(d)(copy(), URL_, { budgetMs: 1000, duration: 40 });
    expect(d.measure).toHaveBeenCalledWith(URL_);
    expect(d.keep).toHaveBeenCalledWith(copy(), { loudness: -26.02, peak: 0.2 });
  });

  it("reads the stream at the URL ffmpeg can open", async () => {
    const d = deps({ input: async () => "http://127.0.0.1:1/s/x", measure: async () => ({ loudness: -26, peak: 0.2, until: 40 }) });
    await streamPairs(d)(copy(), "https://cdn/1.m4a", { budgetMs: 1000, duration: 40 });
    expect(d.tags).toHaveBeenCalledWith("http://127.0.0.1:1/s/x");
    expect(d.measure).toHaveBeenCalledWith("http://127.0.0.1:1/s/x");
  });

  it("keeps no measure that stopped short of the end", async () => {
    const d = deps({ measure: async () => ({ loudness: -26, peak: 0.2, until: 20 }) });
    await streamPairs(d)(copy(), URL_, { budgetMs: 1000, duration: 40 });
    expect(d.keep).not.toHaveBeenCalled();
  });

  it("measures nothing without a length, past 20 min, or on a metered network", async () => {
    for (const [duration, metered] of [[undefined, false], [LONGEST_MEASURE_S + 1, false], [40, true]] as const) {
      const d = deps({ metered: () => metered, measure: async () => ({ loudness: -26, peak: 0.2, until: 40 }) });
      await streamPairs(d)(copy(), URL_, { budgetMs: 1000, duration });
      expect(d.measure).not.toHaveBeenCalled();
    }
  });

  it("stops waiting at the budget and keeps the pair when it lands", async () => {
    vi.useFakeTimers();
    let land!: (v: { loudness: number; peak: number; until: number }) => void;
    const d = deps({ measure: () => new Promise((ok) => { land = ok; }) });
    const read = streamPairs(d);
    let waited = false;
    void read(copy(), URL_, { budgetMs: 1000, duration: 40 }).then(() => { waited = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(waited).toBe(true);
    expect(d.keep).not.toHaveBeenCalled();
    land({ loudness: -26, peak: 0.2, until: 40 });
    await vi.advanceTimersByTimeAsync(0);
    expect(d.keep).toHaveBeenCalledWith(copy(), { loudness: -26, peak: 0.2 });
  });

  it("reads a copy once at a time, and not again after finding none", async () => {
    const d = deps();
    const read = streamPairs(d);
    await Promise.all([read(copy(), URL_, { budgetMs: 1000, duration: 40 }), read(copy(), URL_, { budgetMs: 1000, duration: 40 })]);
    await read(copy(), URL_, { budgetMs: 1000, duration: 40 });
    expect(d.tags).toHaveBeenCalledTimes(1);
    expect(d.measure).toHaveBeenCalledTimes(1);
  });

  it("a failed read plays on and is not tried again", async () => {
    const d = deps({ tags: async () => { throw new Error("ffmpeg timed out"); } });
    const read = streamPairs(d);
    await read(copy(), URL_, { budgetMs: 1000, duration: 40 });
    await read(copy(), URL_, { budgetMs: 1000, duration: 40 });
    expect(d.tags).toHaveBeenCalledTimes(1);
    expect(d.keep).not.toHaveBeenCalled();
  });
});
