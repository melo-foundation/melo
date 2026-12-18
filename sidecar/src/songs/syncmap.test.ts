import { describe, it, expect } from "vitest";
import { normalizeMap, coverage, inSoundTime, toRecording, copyMap, nudge, split, join, shiftAll, leadFromWindow,
         oneSegmentOffsetMs } from "./syncmap";
import type { Segment } from "./model";

const near = (map: Segment[]) => map.map((s) => ({ ...s, from: +s.from.toFixed(6), to: +s.to.toFixed(6), videoAt: +s.videoAt.toFixed(6) }));

describe("sync maps", () => {
  it("a migrated file link is one open segment", () => {
    expect(normalizeMap([{ from: 0, to: 0, videoAt: 0.25 }], 200)).toEqual([{ from: 0, to: 200, videoAt: 0.25 }]);
    expect(normalizeMap([{ from: 0, to: 0, videoAt: 0.25 }])).toEqual([{ from: 0, to: 0, videoAt: 0.25 }]);
  });

  it("overlaps are clipped and order restored", () => {
    const raw = [
      { from: 50, to: 120, videoAt: 80, score: 0.9 },
      { from: 0, to: 60, videoAt: 20, user: true },
      { from: 100, to: 110, videoAt: 5 },
      { from: Number.NaN, to: 10, videoAt: 0 }, { from: 0, to: Infinity, videoAt: 0 }, { from: 0, to: 1 }, "x", null,
    ];
    expect(normalizeMap(raw)).toEqual([
      { from: 0, to: 60, videoAt: 20, user: true },
      { from: 60, to: 120, videoAt: 90, score: 0.9 },
    ]);
    expect(normalizeMap("[]")).toEqual([]);
    expect(normalizeMap([{ from: 0, to: 60, videoAt: 0 }, { from: 50, to: 60, videoAt: 9 }]))
      .toEqual([{ from: 0, to: 60, videoAt: 0 }]);
  });

  it("the closed segment wins over an open one from the same time, in either order", () => {
    const closed = { from: 0, to: 60, videoAt: 10 }, opened = { from: 0, to: 0, videoAt: 5 };
    const both = [{ from: 0, to: 60, videoAt: 10 }, { from: 60, to: 0, videoAt: 65 }];
    expect(normalizeMap([opened, closed])).toEqual(both);
    expect(normalizeMap([closed, opened])).toEqual(both);
  });

  it("the user's segments win overlaps: an automatic one is clipped around them", () => {
    expect(normalizeMap([
      { from: 0, to: 100, videoAt: 0, score: 0.9 },
      { from: 30, to: 50, videoAt: 200, user: true },
    ])).toEqual([
      { from: 0, to: 30, videoAt: 0, score: 0.9 },
      { from: 30, to: 50, videoAt: 200, user: true },
      { from: 50, to: 100, videoAt: 50, score: 0.9 },
    ]);
    expect(normalizeMap([{ from: 0, to: 0, videoAt: 3 }, { from: 40, to: 90, videoAt: 70, user: true }])).toEqual([
      { from: 0, to: 40, videoAt: 3 },
      { from: 40, to: 90, videoAt: 70, user: true },
    ]);
    expect(normalizeMap([{ from: 0, to: 10, videoAt: 0, user: "yes", score: 7 }])).toEqual([{ from: 0, to: 10, videoAt: 0 }]);
  });

  it("coverage counts only segments", () => {
    expect(coverage([{ from: 10, to: 70, videoAt: 30 }, { from: 100, to: 160, videoAt: 100 }], 200)).toBeCloseTo(0.6);
    expect(coverage([{ from: 0, to: 0, videoAt: 1 }], 200)).toBe(1);
    expect(coverage([{ from: 150, to: 300, videoAt: 0 }], 200)).toBeCloseTo(0.25);
    expect(coverage([], 200)).toBe(0);
    expect(coverage([{ from: 0, to: 10, videoAt: 0 }], 0)).toBe(0);
    expect(coverage([{ from: -50, to: 50, videoAt: 0 }], 200)).toBeCloseTo(0.25);
  });

  it("sound time and recording time round-trip", () => {
    const map: Segment[] = [{ from: 10, to: 70, videoAt: 30, user: true }, { from: 80, to: 0, videoAt: 100 }];
    const sound = inSoundTime(map, 1.3);
    expect(near(sound)).toEqual([{ from: 11.3, to: 71.3, videoAt: 30, user: true }, { from: 81.3, to: 1.3, videoAt: 100 }]);
    expect(near(toRecording(sound, 1.3))).toEqual(map);
  });

  it("a head from the song's start keeps from = 0 in a copy that runs later", () => {
    expect(near(inSoundTime([{ from: 0, to: 60, videoAt: 7 }, { from: 70, to: 0, videoAt: 90 }], 1.3)))
      .toEqual([{ from: 0, to: 61.3, videoAt: 5.7 }, { from: 71.3, to: 1.3, videoAt: 90 }]);
    expect(near(inSoundTime([{ from: 0, to: 0, videoAt: 7 }], 1.3))).toEqual([{ from: 0, to: 0, videoAt: 5.7 }]);
    expect(near(inSoundTime([{ from: 2, to: 60, videoAt: 7 }], 1.3))).toEqual([{ from: 3.3, to: 61.3, videoAt: 7 }]);
    expect(near(inSoundTime([{ from: 0, to: 60, videoAt: 7 }], -1.3))).toEqual([{ from: -1.3, to: 58.7, videoAt: 7 }]);
  });

  it("a copy of the same recording is one open segment at the lead difference", () => {
    expect(near(copyMap(1.3, 0.5))).toEqual([{ from: 0, to: 0, videoAt: -0.8 }]);
    expect(copyMap(0, 0)).toEqual([{ from: 0, to: 0, videoAt: 0 }]);
  });

  it("nudge, split at 61.5 and join mark the user's segments", () => {
    const map: Segment[] = [{ from: 10, to: 70, videoAt: 30, score: 0.8 }, { from: 80, to: 150, videoAt: 100 }];
    expect(near(nudge(map, 1, -0.4))).toEqual([map[0], { from: 80, to: 150, videoAt: 99.6, user: true }]);
    expect(map[1]).toEqual({ from: 80, to: 150, videoAt: 100 });
    const two = split(map, 0, 61.5);
    expect(two).toEqual([
      { from: 10, to: 61.5, videoAt: 30, score: 0.8, user: true },
      { from: 61.5, to: 70, videoAt: 81.5, score: 0.8, user: true },
      map[1],
    ]);
    expect(split(map, 0, 70)).toEqual(map);
    expect(join(two, 0)).toEqual([{ from: 10, to: 70, videoAt: 30, user: true }, map[1]]);
    expect(join(map, 0)).toEqual([{ from: 10, to: 150, videoAt: 30, user: true }]);
    expect(split(map, 0, 10)).toEqual(map);
    expect(join(map, 1)).toEqual(map);
    expect(join([{ from: 5, to: 60, videoAt: 0 }, { from: 60, to: 0, videoAt: 70 }], 0))
      .toEqual([{ from: 5, to: 5, videoAt: 0, user: true }]);
  });

  it("shiftAll moves every videoAt", () => {
    const map: Segment[] = [{ from: 10, to: 70, videoAt: 30 }, { from: 80, to: 0, videoAt: 100, score: 0.5 }];
    expect(near(shiftAll(map, 0.25))).toEqual([
      { from: 10, to: 70, videoAt: 30.25, user: true }, { from: 80, to: 0, videoAt: 100.25, score: 0.5, user: true }]);
    expect(map[0].videoAt).toBe(30);
  });

  it("a window inside a segment gives the copy's lead", () => {
    expect(leadFromWindow([{ from: 10, to: 70, videoAt: 30 }], 40, 21.3)).toBeCloseTo(-1.3);
    expect(leadFromWindow([{ from: 0, to: 60, videoAt: 0 }, { from: 100, to: 160, videoAt: 0 }], 102, -100)).toBeCloseTo(0);
    expect(leadFromWindow([{ from: 80, to: 0, videoAt: 100 }], 300, 0.5)).toBeCloseTo(19.5);
  });

  it("a window in a gap gives none", () => {
    expect(leadFromWindow([{ from: 10, to: 70, videoAt: 30 }], 40, 60)).toBeUndefined();
    expect(leadFromWindow([{ from: 10, to: 70, videoAt: 30 }], 40, -15)).toBeUndefined();
    expect(leadFromWindow([], 40, 0)).toBeUndefined();
    expect(leadFromWindow([{ from: 10, to: 70, videoAt: 30 }], 40, -10)).toBeCloseTo(30);
    expect(leadFromWindow([{ from: 10, to: 70, videoAt: 30 }], 40, 50)).toBeUndefined();
  });

  it("only a single segment from 0 mirrors to videoOffsetMs", () => {
    expect(oneSegmentOffsetMs([{ from: 0, to: 60, videoAt: 1.25 }], 0)).toBe(1250);
    expect(oneSegmentOffsetMs([{ from: 0, to: 0, videoAt: -0.0004 }], 0)).toBe(0);
    expect(oneSegmentOffsetMs([{ from: 2, to: 60, videoAt: 1.25 }], 0)).toBeUndefined();
    expect(oneSegmentOffsetMs([{ from: 0, to: 60, videoAt: 1 }, { from: 60, to: 90, videoAt: 70 }], 0)).toBeUndefined();
    expect(oneSegmentOffsetMs([], 0)).toBeUndefined();
  });

  it("a track that is not the reference copy mirrors its map through its lead", () => {
    expect(oneSegmentOffsetMs([{ from: -1.5, to: 58.5, videoAt: 1.25 }], 1.5)).toBe(1250);
    expect(oneSegmentOffsetMs([{ from: -2, to: 0, videoAt: 1 }], 1.5)).toBe(1500);
    expect(oneSegmentOffsetMs([{ from: 0, to: 60, videoAt: 1.25 }], 1.5)).toBe(-250);
    expect(oneSegmentOffsetMs([{ from: 0.5, to: 60, videoAt: 1.25 }], 1.5)).toBeUndefined();
  });
});
