import { describe, expect, it } from "vitest";
import { judge, EXACT, LIKELY } from "./judge";
import { normalizeSide, type MatchSide } from "./match";
import type { StoredKey } from "./model";

const side = (extra: Partial<MatchSide> = {}) => normalizeSide({ title: "Song", artists: ["A"], duration: 200, keys: [], ...extra });
const isrc = (value: string, how: StoredKey["how"] = "declared"): StoredKey => ({ kind: "isrc", value, how, copy: "" });
const levels = (j: ReturnType<typeof judge>) => Object.fromEntries(j.facts.map((f) => [f.field, f.level]));

describe("judge", () => {
  it("weighs titles, credits and length; a length never refuses on its own", () => {
    for (const [d, level] of [[201, "3s"], [206, "8s"], [215, "20s"], [290, "further"]] as const) {
      const j = judge(side(), side({ duration: d }));
      expect(j.level).toBe("likely");
      expect(levels(j)).toMatchObject({ title: "equal", artist: "meet", length: level });
      expect(j.score).toBeGreaterThanOrEqual(LIKELY);
    }
    const near = judge(side(), side({ duration: 201 })), far = judge(side(), side({ duration: 290 }));
    expect(near.score).toBeGreaterThan(far.score);
  });

  it("a shared trusted key needs a second fact to be exact; alone it is held", () => {
    const exact = judge(side({ keys: [isrc("X")] }), side({ duration: 290, keys: [isrc("X")] }));
    expect(exact).toMatchObject({ level: "exact", verdict: { level: "exact", why: "isrc" } });
    expect(exact.score).toBeGreaterThanOrEqual(EXACT);
    const alone = judge(side({ keys: [isrc("X")] }), side({ title: "Other", keys: [isrc("X")] }));
    expect(alone.verdict).toEqual({ level: "likely", why: "isrc", held: true });
    expect(levels(judge(side({ keys: [isrc("X", "deezer")] }), side({ keys: [isrc("X")] }))).isrc).toBeUndefined();
  });

  it("differing trusted ISRCs are a negative fact, never a veto", () => {
    const j = judge(side({ keys: [isrc("X")] }), side({ duration: 201, keys: [isrc("Y")] }));
    expect(j.level).toBe("likely");
    expect(j.facts).toContainEqual({ field: "isrc", level: "differ", weight: -1 });
    expect(j.score).toBe(judge(side(), side({ duration: 201 })).score - 1);
  });

  it("vetoes are never outvoted: a version word, differing MBIDs, an official video", () => {
    expect(judge(side(), side({ title: "Song (Instrumental)" }))).toMatchObject({ level: "none", veto: "version differs" });
    const m = (v: string): StoredKey => ({ kind: "mbid", value: v, how: "declared", copy: "" });
    expect(judge(side({ keys: [m("1"), isrc("X")] }), side({ keys: [m("2"), isrc("X")] }))).toMatchObject({ level: "none", veto: "mbid differs" });
    expect(judge(side(), side({ videoType: "omv" }))).toMatchObject({ level: "none", veto: "music video" });
  });

  it("agreement through another name only is an offer", () => {
    const j = judge(side(), side({ title: "Lied", names: [{ title: "Song" }] }));
    expect(j.verdict).toMatchObject({ level: "likely", names: true });
    expect(j.level).toBe("offer");
  });

  it("by words, keys and lengths are left out", () => {
    const j = judge(side({ duration: undefined }), side({ duration: 400, keys: [isrc("X")] }), { words: true });
    expect(j.verdict).toEqual({ level: "likely", why: "words" });
    expect(levels(j)).toEqual({ title: "equal", artist: "meet" });
  });
});
