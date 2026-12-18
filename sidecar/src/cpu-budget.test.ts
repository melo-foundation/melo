import { describe, expect, it } from "vitest";
import { BACKGROUND_SHARE, CpuBudget, backgroundTurn, processCpuSeconds } from "./cpu-budget";

describe("the background CPU budget", () => {
  const meter = () => {
    const m = { cpu: 0, now: 1_000_000 };
    const budget = new CpuBudget({ cpu: () => m.cpu, now: () => m.now });
    return { m, budget };
  };

  it("lets background work run within 2% of a core averaged, and holds it once it runs ahead", () => {
    const { m, budget } = meter();
    expect(budget.over()).toBe(false);
    m.cpu += 5; m.now += 10_000;
    expect(budget.over()).toBe(true);
    expect(budget.waitMs()).toBeGreaterThan(180_000);
    m.now += 200_000;
    expect(budget.over()).toBe(false);
    expect(5 / 210).toBeLessThan(BACKGROUND_SHARE * 1.25);
  });

  it("counts the play's own work too: background waits while melo is busy", () => {
    const { m, budget } = meter();
    for (let i = 0; i < 60; i++) { m.cpu += 0.1; m.now += 1000; }
    expect(budget.over()).toBe(true);
  });

  it("a start-up or a long play delays background work by about 200 s at most", () => {
    const { m, budget } = meter();
    m.cpu += 1000;
    expect(budget.over()).toBe(true);
    m.now += 190_000;
    expect(budget.over()).toBe(true);
    m.now += 15_000;
    expect(budget.over()).toBe(false);
  });

  it("a turn waits in steps until the share allows it, or the caller stops", async () => {
    const { m, budget } = meter();
    m.cpu += 3; m.now += 1000;
    const slept: number[] = [];
    const go = await backgroundTurn(async (ms) => { slept.push(ms); m.now += ms; }, () => true, budget);
    expect(go).toBe(true);
    expect(slept.every((ms) => ms <= 5000)).toBe(true);
    expect(slept.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(95_000);
    m.cpu += 3;
    let live = true;
    const stopped = backgroundTurn(async (ms) => { m.now += ms; live = false; }, () => live, budget);
    expect(await stopped).toBe(false);
  });

  it("reads this process's CPU", () => {
    const a = processCpuSeconds();
    let x = 0, b = a;
    for (const end = Date.now() + 2000; b <= a && Date.now() < end; b = processCpuSeconds())
      for (let i = 0; i < 2e6; i++) x += Math.sqrt(i);
    expect(x).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
  });
});
