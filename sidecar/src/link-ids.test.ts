import { describe, it, expect } from "vitest";
import { LinkQueue, Refused, linksOf, GAP_MIN_MS, GAP_MAX_MS, HOUR_MAX, BACKOFF_FIRST_MS, BACKOFF_MAX_MS, type LinkNet, type ArtistIds } from "./link-ids";

const ch = (n: number) => "UC" + String(n).padStart(22, "x");
const ids = (n: number) => Array.from({ length: n }, (_, i) => ch(i + 1));

// a clock that moves only when the queue sleeps
function harness(answer: (id: string, n: number) => Promise<ArtistIds | null> = async () => null, random = () => 0.5) {
  const h = { clock: 0, asks: [] as Array<{ id: string; at: number }>, sleeps: [] as number[], found: [] as string[] };
  const net: LinkNet = {
    lookup: (id) => { h.asks.push({ id, at: h.clock }); return answer(id, h.asks.length); },
    sleep: async (ms) => { h.sleeps.push(ms); h.clock += ms; },
    now: () => h.clock,
    random,
  };
  const q = new LinkQueue((id) => { h.found.push(id); }, net);
  return { h, q };
}

describe("the link queue", () => {
  it("asks one at a time, 5 to 10 s apart", async () => {
    let r = 0;
    const { h, q } = harness(undefined, () => [0, 0.999, 0.5][r++ % 3]);
    await q.sweep(ids(6));
    expect(h.asks.length).toBe(6);
    const gaps = h.asks.slice(1).map((a, i) => a.at - h.asks[i].at);
    for (const g of gaps) { expect(g).toBeGreaterThanOrEqual(GAP_MIN_MS); expect(g).toBeLessThan(GAP_MAX_MS); }
  });

  it("asks at most 200 in any hour", async () => {
    const { h, q } = harness(undefined, () => 0);
    await q.sweep(ids(HOUR_MAX + 50));
    const firstHour = h.asks.filter((a) => a.at < 60 * 60_000).length;
    expect(firstHour).toBe(Math.min(HOUR_MAX, Math.ceil(60 * 60_000 / GAP_MIN_MS)));
    for (let i = HOUR_MAX; i < h.asks.length; i++) expect(h.asks[i].at - h.asks[i - HOUR_MAX].at).toBeGreaterThanOrEqual(60 * 60_000);
  });

  it("sweeps in shuffled order", async () => {
    let s = 7;
    const { h, q } = harness(undefined, () => { s = (s * 9301 + 49297) % 233280; return s / 233280; });
    await q.sweep(ids(20));
    const order = h.asks.map((a) => a.id);
    expect([...order].sort()).toEqual(ids(20).sort());
    expect(order).not.toEqual(ids(20));
  });

  it("a song's creator goes ahead of the sweep", async () => {
    const { h, q } = harness();
    const sweep = q.sweep(ids(3));
    void q.learn([ch(99)]);
    await sweep;
    expect(h.asks[0].id === ch(99) || h.asks[1].id === ch(99)).toBe(true);
    // and once a session
    await q.learn([ch(99)]);
    expect(h.asks.filter((a) => a.id === ch(99)).length).toBe(1);
  });

  it("the sweep waits while something plays; a song's creator does not", async () => {
    const { h, q } = harness();
    q.setPlaying(true);
    const sweep = q.sweep(ids(2));
    void q.learn([ch(99)]);
    for (let i = 0; i < 20 && !h.asks.length; i++) await new Promise((ok) => setTimeout(ok, 0));
    for (let i = 0; i < 20; i++) await new Promise((ok) => setTimeout(ok, 0));
    expect(h.asks.map((a) => a.id)).toEqual([ch(99)]);
    q.setPlaying(false);
    await sweep;
    expect(h.asks.length).toBe(3);
  });

  it("a refusal backs off from 2 min, doubling to a day, and a success resets it", async () => {
    const refusals = 14;
    const { h, q } = harness(async (_id, n) => { if (n <= refusals) throw new Refused("429"); return null; });
    await q.sweep([ch(1), ch(2)]);
    const waits = h.asks.slice(1).map((a, i) => a.at - h.asks[i].at);
    expect(waits[0]).toBe(BACKOFF_FIRST_MS);
    expect(waits[1]).toBe(BACKOFF_FIRST_MS * 2);
    expect(Math.max(...waits)).toBe(BACKOFF_MAX_MS);
    // the refused id is asked again, then the next goes at the usual gap
    expect(h.asks.slice(-2).map((a) => a.id)).toEqual([ch(1), ch(2)]);
    expect(waits[waits.length - 1]).toBeLessThan(GAP_MAX_MS);
  });

  it("a failure is not asked again in the same sweep; the found ids are handed on", async () => {
    const { h, q } = harness(async (id) => { if (id === ch(1)) throw new Error("offline"); return null; });
    await q.sweep([ch(1), ch(2)]);
    await q.sweep([ch(1), ch(2)]);
    expect(h.asks.filter((a) => a.id === ch(1)).length).toBe(1);
    expect(h.found).toEqual([ch(2), ch(2)]);
  });
});

describe("links from a page", () => {
  const OAC = ch(1), TOPIC = ch(2);
  const page = { header: "immersive", subscribeId: OAC, topicId: TOPIC };
  it("asked by the OAC: its Topic id; asked by the Topic id: its OAC", () => {
    expect(linksOf(OAC, page)).toEqual({ topic: TOPIC, artist: TOPIC });
    expect(linksOf(TOPIC, page)).toEqual({ oac: OAC });
  });
  it("a plain channel or no page: none", () => {
    expect(linksOf(OAC, { header: "visual", subscribeId: OAC, topicId: "" })).toEqual({});
    expect(linksOf(OAC, null)).toEqual({});
  });
});
