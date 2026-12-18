import { describe, expect, it } from "vitest";
import { compareSongs, normalizeSide, type MatchSide } from "./match";

const side = (title: string): MatchSide => ({ title, artists: ["A"], duration: 200, keys: [] });

describe("match budgets", () => {
  it("a title with many separators compares in linear time, under 1 s", () => {
    const cpu = (f: () => void) => {
      const c0 = process.cpuUsage();
      for (let runs = 1; ; runs++) {
        f();
        const c = process.cpuUsage(c0), ms = (c.user + c.system) / 1000;
        if (ms >= 80) return ms / runs;
      }
    };
    for (const unit of ["a  ", "A  ", "a/", "A/", "\u3042\u3000", "A\u3000"]) {
      const best = (n: number) => {
        const a = side(unit.repeat(n)), b = side(unit.repeat(n) + "c");
        return Math.min(...Array.from({ length: 3 }, () => cpu(() => compareSongs(normalizeSide(a), normalizeSide(b)))));
      };
      const small = best(1000), large = best(4000);
      expect(large / Math.max(small, 1), unit).toBeLessThan(8);
      expect(large, unit).toBeLessThan(1000);
    }
  });
});
