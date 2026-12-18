import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { judge } from "./judge";
import type { Normalized } from "./match";
import { matchScore } from "../tag-match";
import { linkVerdict } from "./video-find";

interface Row { fn: "compareSongs" | "wordsVerdict" | "linkVerdict" | "matchScore"; a: any; b: any; out: any; keys?: any; merge?: any; o?: any;
                renditionOf?: string }
const ROWS: Row[] = JSON.parse(readFileSync(join(__dirname, "fixtures", "pairs.json"), "utf8"));

describe("judge against today's verdicts", () => {
  it("covers every kind of call", () => {
    expect(new Set(ROWS.map((r) => r.fn))).toEqual(new Set(["compareSongs", "wordsVerdict", "linkVerdict", "matchScore"]));
  });

  it("linkVerdict and matchScore: every pair gets today's answer", () => {
    const wrong: string[] = [];
    for (const r of ROWS) {
      const got = r.fn === "linkVerdict" ? linkVerdict(r.a, r.b, r.keys, r.merge, r.o)
        : r.fn === "matchScore" ? matchScore(r.a, r.b, r.renditionOf) : r.out;
      if (JSON.stringify(got) !== JSON.stringify(r.out)) wrong.push(`${r.fn} ${r.a.title} | ${r.b.title}: ${JSON.stringify(got)}`);
    }
    expect(wrong).toEqual([]);
  });

  for (const fn of ["compareSongs", "wordsVerdict"] as const) {
    it(`${fn}: every pair gets today's verdict`, () => {
      const wrong: string[] = [];
      for (const r of ROWS.filter((x) => x.fn === fn)) {
        let got: unknown;
        try { got = judge(r.a as Normalized, r.b as Normalized, { words: fn === "wordsVerdict" }).verdict; } catch (e) { got = String(e); }
        if (JSON.stringify(got) !== JSON.stringify(r.out)) wrong.push(`${r.a.title} | ${r.b.title}: ${JSON.stringify(got)} != ${JSON.stringify(r.out)}`);
      }
      expect(wrong.slice(0, 20), `${wrong.length} wrong`).toEqual([]);
    });
  }
});
