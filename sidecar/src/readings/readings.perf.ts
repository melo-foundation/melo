import { describe, expect, it } from "vitest";
import fixture from "./fixtures/names-ja.json";
import { hanLanguage } from "./readings";
import { builtHelper } from "./mecab-testing";
import { readItem } from "./other";
import { Readings } from "./readings";
import type { ReadItem } from "./other";

const WO_AI_NI = "我愛你";
const IU = "아이유";

function songs(): ReadItem[] {
  const out: ReadItem[] = [];
  for (let i = 0; i < 10_000; i++) {
    const t = fixture.titles[i % 100].text, a = fixture.artists[i % 100].text;
    if (i % 4 === 3) out.push({ text: `${WO_AI_NI}${i}`, lang: "zh" }, { text: `${IU} ${i}`, lang: "ko" });
    else out.push({ text: `${t} ${i}`, lang: "ja" }, { text: a, lang: "ja" });
  }
  return out;
}

describe("readings perf", () => {
  const helper = builtHelper();
  it("the helper answers its first name in under 300 ms", async () => {
    const r = new Readings({ level: () => "smooth", mecab: () => helper, log: () => {} });
    const t0 = performance.now();
    const out = await r.read([{ text: fixture.titles[0].text, lang: "ja" }]);
    const ms = performance.now() - t0;
    r.stop();
    console.log(`[perf] helper start and first name ${ms.toFixed(1)} ms`);
    expect(out?.[0]).toBeTruthy();
    expect(ms).toBeLessThan(300);
  });

  it("a library of 10,000 songs reads in under 6 s", async () => {
    const r = new Readings({ level: () => "smooth", mecab: () => helper, load: () => ({ readItem }), log: () => {} });
    const items = songs();
    const t0 = performance.now();
    const out = await r.read(items);
    const ms = performance.now() - t0;
    r.stop();
    console.log(`[perf] 10,000 songs (${items.length} names) read in ${ms.toFixed(0)} ms`);
    expect(out!.filter(Boolean).length).toBeGreaterThan(items.length * 0.95);
    expect(ms).toBeLessThan(6000);
  });

  it("10,000 songs take their Han language in under 300 ms", () => {
    const at = 1;
    const list = Array.from({ length: 10_000 }, (_, i) => ({
      names: [{ field: "title" as const, value: `${fixture.titles[i % 100].text}`, lang: "zh-Hani", origin: "source" as const,
                role: "" as const, copy: `youtube:${i}`, at }],
      artistNames: [{ field: "artist" as const, value: fixture.artists[i % 100].text, lang: "zh-Hani", origin: "ytm" as const,
                      role: "original" as const, copy: "", at }],
      channel: `Channel ${i}`,
    }));
    const t0 = performance.now();
    for (const s of list) hanLanguage(s);
    const ms = performance.now() - t0;
    console.log(`[perf] hanLanguage x10,000 ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(300);
  });
});
