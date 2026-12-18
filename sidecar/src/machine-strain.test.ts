import { describe, expect, it } from "vitest";
import { MachineStrain, STRAIN_MS } from "./machine-strain";

describe("Scan library's back-off when the machine is starved", () => {
  const machine = (load: number, cores = 4) => {
    const m = { load, now: 0, busy: 0, total: 0 };
    const strain = new MachineStrain({ load: () => m.load, cores: () => cores, times: () => ({ busy: m.busy, total: m.total }),
                                       now: () => m.now });
    return { m, strain };
  };

  it("never waits on a machine with cores to spare", () => {
    const { m, strain } = machine(3.5);
    for (let i = 0; i < 60; i++) { m.now += 2_000; expect(strain.strained()).toBe(false); }
  });

  it("waits once the load stays past the cores for 30 s, and goes on once it drops", () => {
    const { m, strain } = machine(6);
    m.now += 2_000;
    expect(strain.strained()).toBe(false);
    m.now += STRAIN_MS - 2_000;
    expect(strain.strained()).toBe(false);
    m.now += 2_000;
    expect(strain.strained()).toBe(true);
    m.load = 2;
    m.now += 2_000;
    expect(strain.strained()).toBe(false);
  });

  it("a short burst past the cores does not hold it", () => {
    const { m, strain } = machine(6);
    m.now += 2_000; strain.strained();
    m.now += 10_000; strain.strained();
    m.load = 1;
    m.now += 2_000; expect(strain.strained()).toBe(false);
    m.load = 6;
    m.now += 2_000; strain.strained();
    m.now += 20_000; expect(strain.strained()).toBe(false);
  });

  it("with no load average (Windows), every core busy counts", () => {
    const { m, strain } = machine(0);
    const tick = (busy: number) => { m.now += 2_000; m.busy += busy * 8_000; m.total += 8_000; return strain.strained(); };
    tick(1);
    for (let i = 0; i < 20; i++) tick(0.99);
    expect(tick(0.99)).toBe(true);
    expect(tick(0.5)).toBe(false);
  });
});
