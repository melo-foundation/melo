import { describe, expect, it } from "vitest";
import { headLevels, keepHeadLevels } from "./head-levels";
import type { Measure } from "./model";

type Window = { from: number; to: number } | undefined;
const meter = (until: number | undefined) => {
  const asked: Window[] = [];
  const measure = async (_file: string, _signal?: AbortSignal, window?: Window) => {
    asked.push(window);
    return { loudness: -9, peak: 0.9, ...(until !== undefined ? { until } : {}) };
  };
  return { asked, measure };
};

describe("a head's level", () => {
  it("is an estimate from 60 s starting 30 s in", async () => {
    const m = meter(90);
    expect(await headLevels("h", 200, m.measure)).toEqual({ loudness: -9, peak: 0.9, estimate: true, seconds: 90 });
    expect(m.asked).toEqual([{ from: 30, to: 90 }]);
    expect(await headLevels("h", 0, meter(90).measure)).toMatchObject({ estimate: true });
  });

  it("is none when the head runs out before the window ends", async () => {
    expect(await headLevels("h", 200, meter(70).measure)).toBeUndefined();
    expect(await headLevels("h", 200, meter(undefined).measure)).toBeUndefined();
  });

  it("is the whole song's when the head holds all of it", async () => {
    const m = meter(99.6);
    expect(await headLevels("h", 100, m.measure)).toEqual({ loudness: -9, peak: 0.9 });
    expect(m.asked).toEqual([undefined]);
    expect(await headLevels("h", 100, meter(60).measure)).toBeUndefined();
  });

  it("is kept unless the copy has a whole measure or a longer estimate", async () => {
    const kept = new Map<string, Measure>();
    const d = { measure: meter(90).measure, levels: { get: (k: string) => kept.get(k), put: (k: string, m: Measure) => { kept.set(k, m); } },
                log: () => {} };
    await keepHeadLevels("youtube:a", "h", 200, d);
    expect(kept.get("youtube:a")).toEqual({ loudness: -9, peak: 0.9, estimate: true, seconds: 90 });
    kept.set("youtube:b", { loudness: -12, peak: 1 });
    kept.set("youtube:c", { loudness: -12, peak: 1, estimate: true, seconds: 121 });
    kept.set("youtube:d", { loudness: -12, peak: 1, estimate: true, seconds: 45 });
    for (const k of ["youtube:b", "youtube:c", "youtube:d"]) await keepHeadLevels(k, "h", 200, d);
    expect(kept.get("youtube:b")).toEqual({ loudness: -12, peak: 1 });
    expect(kept.get("youtube:c")).toMatchObject({ loudness: -12, seconds: 121 });
    expect(kept.get("youtube:d")).toEqual({ loudness: -9, peak: 0.9, estimate: true, seconds: 90 });
  });
});
