import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateGate, urgently, urgentActive, whenCalm, YIELD_MAX_MS } from "./lookup-priority";
import { LookupQueue } from "./songs/auto-lookup";
import type { LibraryTrack } from "./library";

const t = (id: string): LibraryTrack =>
  ({ id, title: `T ${id}`, channel: "C", duration: 200, thumbnail: "", downloaded: false, addedAt: 0 });

describe("a service's gate", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps every request its gap apart, the playing song's first", async () => {
    const g = new RateGate({ gap: 1000 });
    const at: Array<[string, number]> = [];
    const t0 = Date.now();
    const ask = (name: string) => g.turn().then(() => { at.push([name, Date.now() - t0]); });
    const all = [ask("bg1"), ask("bg2"), ask("bg3")];
    let release!: () => void;
    const playing = urgently(async () => { await ask("playing"); await new Promise<void>((ok) => { release = ok; }); });
    await vi.advanceTimersByTimeAsync(1500);
    expect(at).toEqual([["bg1", 0], ["playing", 1000]]);
    release();
    await playing;
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all(all);
    expect(at.map(([n]) => n)).toEqual(["bg1", "playing", "bg2", "bg3"]);
    for (let i = 1; i < at.length; i++) expect(at[i][1] - at[i - 1][1]).toBeGreaterThanOrEqual(1000);
  });

  it("a background request waits for the playing song's lookup at most YIELD_MAX_MS", async () => {
    const g = new RateGate({ gap: 100 });
    let went = -1;
    const t0 = Date.now();
    let release!: () => void;
    const playing = urgently(() => new Promise<void>((ok) => { release = ok; }));
    expect(urgentActive()).toBe(true);
    void g.turn().then(() => { went = Date.now() - t0; });
    await vi.advanceTimersByTimeAsync(YIELD_MAX_MS - 100);
    expect(went).toBe(-1);
    await vi.advanceTimersByTimeAsync(200);
    expect(went).toBeGreaterThanOrEqual(YIELD_MAX_MS);
    release();
    await playing;
    expect(urgentActive()).toBe(false);
  });

  it("a background gap (the library pace) holds background requests only", async () => {
    const g = new RateGate({ gap: 0, backgroundGap: () => 18_000 });
    const at: Array<[string, number]> = [];
    const t0 = Date.now();
    await g.turn(); at.push(["bg", Date.now() - t0]);
    const bg = g.turn().then(() => { at.push(["bg", Date.now() - t0]); });
    const playing = urgently(async () => { await g.turn(1200); at.push(["playing", Date.now() - t0]); });
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.all([playing, bg]);
    expect(at).toEqual([["bg", 0], ["playing", 1200], ["bg", 19_200]]);
  });

  it("a refusal holds every turn for its Retry-After or the backoff, whichever is longer", async () => {
    const g = new RateGate({ gap: 1000, hold: 5000, holdMax: 60_000 });
    expect(g.refused(1000)).toBe(5000);
    expect(g.refused(1000)).toBe(10_000);
    expect(g.refused(30_000)).toBe(30_000);
    expect(g.refused()).toBe(40_000);
    expect(g.refused(3_600_000)).toBe(60_000);
    g.answered();
    expect(g.holding).toBe(false);
    expect(g.refused()).toBe(5000);
  });

  it("a serial gate sends the next request only after the last one answered", async () => {
    const g = new RateGate({ gap: 100, serial: true });
    const order: string[] = [];
    const slow = g.run(async () => { order.push("a start"); await new Promise((ok) => setTimeout(ok, 2000)); order.push("a end"); });
    const next = g.run(async () => { order.push("b start"); });
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all([slow, next]);
    expect(order).toEqual(["a start", "a end", "b start"]);
  });
});

describe("Scan library and a song played", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("the played song's names are applied first, within 25 s, while the scan's lookups wait", async () => {
    const mb = new RateGate({ gap: 1100, serial: true });
    const ytm = new RateGate({ gap: 0, backgroundGap: () => 18_000 });
    const t0 = Date.now();
    const applied: Array<[string, number]> = [];
    const lookup = async (x: LibraryTrack) => {
      await ytm.turn(300); await ytm.turn(1200);
      for (let i = 0; i < 5; i++) await mb.run(async () => { await new Promise((ok) => setTimeout(ok, 400)); });
      applied.push([x.id, Date.now() - t0]);
      return "found";
    };
    const done = new Set<string>();
    const L = new LookupQueue<string>({
      enabled: () => true, track: (id) => t(id), songOf: (x) => `song:${x.id}`,
      last: (x) => (done.has(x.id) ? { found: Date.now() } : {}),
      run: async (x) => { const r = await lookup(x); done.add(x.id); return r; },
      busy: () => false, now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: () => {},
    });
    let stopped = false;
    const scan = (async () => {
      for (let i = 0; i < 20 && !stopped; i++) { await whenCalm(); await L.lookUp(t(`scan${i}`)); }
    })();
    await vi.advanceTimersByTimeAsync(30_000);
    const played = Date.now() - t0;
    L.play("lemon", { id: "lemon", title: "Lemon", channel: "Kenshi Yonezu" });
    await vi.advanceTimersByTimeAsync(40_000);
    const lemon = applied.find(([id]) => id === "lemon");
    expect(lemon).toBeDefined();
    expect(lemon![1] - played).toBeLessThan(25_000);
    const scanBefore = applied.filter(([id, at]) => id !== "lemon" && at > played && at < lemon![1]);
    expect(scanBefore.length).toBeLessThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(applied.filter(([id, at]) => id !== "lemon" && at > lemon![1]).length).toBeGreaterThan(0);
    stopped = true;
    await vi.advanceTimersByTimeAsync(600_000);
    await scan;
  });
});
