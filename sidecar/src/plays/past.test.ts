import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { LibraryDb } from "../library-db";
import { PastSender, PAST_BATCH, type PastDeps } from "./past";
import { ScrobbleQueue, scrobbleTargets, setScrobbler, startScrobbleSettings, type QueueDeps,
         type ScrobbleSettingsDeps } from "./scrobble";
import type { Finished } from "./record";

const T0 = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;
const LB = "lb@guest:A";

function rig(o: { db?: LibraryDb } = {}) {
  const db = o.db ?? new LibraryDb(":memory:");
  const s = { scrobblers: {} as Record<string, boolean>, sources: ["lb"],
              known: {} as Record<string, "running" | "waiting" | "gone">,
              limits: {} as Record<string, { maxAgeDays?: number; batch?: number; minSeconds?: number }>,
              many: undefined as undefined | ((plays: any[]) => Promise<{ rejected: number[] } | { retry: true } | { wait: number }
                | "missing" | "signedOut">),
              one: undefined as undefined | ((params: any) => Promise<"ok" | "rejected">) };
  const calls: Array<{ source: string; params: any }> = [], logs: string[] = [], told: string[] = [];
  const batches: any[][] = [];
  let past: PastSender | undefined;
  const qd: QueueDeps = {
    store: db, targets: () => s.sources, known: (source) => s.known[source] ?? "running",
    call: async (source, _call, params) => {
      const r = await (s.one ?? (async () => "ok" as const))(params);
      calls.push({ source, params });
      return r;
    },
    callMany: async (source, plays) => {
      batches.push(plays);
      const r = await (s.many ?? (async () => ({ rejected: [] })))(plays);
      if (typeof r === "object" && "retry" in r) return "unbatch";
      if (typeof r === "object" && "rejected" in r) for (const params of plays) calls.push({ source, params });
      return r;
    },
    describe: (f) => ({ title: String(f.track.title), artists: ["Artist"], keys: [] }),
    settings: () => ({ history: true, scrobblers: s.scrobblers, sendLikes: true, scrobblerLikes: {} }),
    limits: (source) => s.limits[source] ?? {},
    now: () => Date.now(),
    setTimer: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    log: (m) => logs.push(m),
    pastMoved: (target) => past?.moved(target),
    dropped: (target) => past?.stop(target),
  };
  const q = new ScrobbleQueue(qd);
  const pd: PastDeps = {
    store: db, queue: q, limits: (source) => s.limits[source] ?? {}, now: () => Date.now(),
    progress: (target) => told.push(target), log: (m) => logs.push(m),
  };
  past = new PastSender(pd);
  return { db, s, q, past, calls, logs, told, batches, qd };
}

let n = 0;
function play(db: LibraryDb, ago: number, profile = "guest:A", duration = 200): number {
  const key = `p${++n}`;
  const id = db.addPlay({ key, at: Date.now() - ago, songId: "song:a", copy: "youtube:a", profile, seconds: 120,
                          duration, track: { id: "a", title: `Song ${n}` } }).id;
  db.endPlay(key, 120, "youtube:a");
  return id;
}
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const sent = (db: LibraryDb, target: string) => Number((db as unknown as { db: DatabaseSync }).db
  .prepare("SELECT COUNT(*) AS n FROM scrobble_sent WHERE target = ?").get(target)!.n);
const sentAt = (calls: Array<{ params: any }>) => calls.map((c) => c.params.at as number);

describe("Send past plays", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });

  it("only plays within the service's age are offered", () => {
    const { db, s, past } = rig();
    s.limits.lb = { maxAgeDays: 14 };
    for (const days of [3, 13, 20]) play(db, days * DAY);
    expect(past.missed(LB)).toBe(2);
    expect(past.start(LB)).toEqual({ total: 2 });
  });

  it("ListenBrainz-like takes any age", () => {
    const { db, past } = rig();
    for (const days of [3, 13, 20, 4000]) play(db, days * DAY);
    expect(past.missed(LB)).toBe(4);
  });

  it("plays shorter than the service's minimum are neither offered nor sent", async () => {
    const { db, s, past, calls } = rig();
    s.limits.lb = { minSeconds: 30 };
    play(db, 3 * DAY, "guest:A", 20);
    play(db, 2 * DAY, "guest:A", 30);
    play(db, DAY, "guest:A", 0);
    expect(past.missed(LB)).toBe(2);
    expect(past.start(LB)).toEqual({ total: 2 });
    await tick(10_000);
    expect(sentAt(calls)).toEqual([T0 - 2 * DAY, T0 - DAY]);
    expect(past.progress(LB)).toBeUndefined();
  });

  it("a play goes only to the accounts of the profile it was played on", () => {
    const { db, past } = rig();
    play(db, DAY);
    play(db, DAY, "guest:B");
    play(db, DAY, "guest:B");
    expect(past.missed(LB)).toBe(1);
    expect(past.missed("lb@guest:B")).toBe(2);
  });

  it("plays already sent or queued are not sent again", async () => {
    const { db, s, q, past, calls } = rig();
    const sent = play(db, 4 * DAY), live = play(db, 3 * DAY);
    play(db, 2 * DAY);
    play(db, DAY);
    db.settleScrobble(db.enqueueScrobble(LB, "played", "{}", T0 - 1000, sent), LB, sent, T0 - 500);
    s.known.lb = "waiting";
    db.enqueueScrobble(LB, "played", JSON.stringify({ song: { title: "Live" }, at: T0 - 3 * DAY }), T0, live);
    expect(past.missed(LB)).toBe(2);
    expect(past.start(LB)).toEqual({ total: 2 });
    expect(past.missed(LB)).toBe(0);
    s.known.lb = "running";
    q.pump();
    await tick(10_000);
    expect(sentAt(calls)).toEqual([T0 - 3 * DAY, T0 - 2 * DAY, T0 - DAY]);
    expect(past.progress(LB)).toBeUndefined();
    expect(past.missed(LB)).toBe(0);
  });

  it("live plays go ahead of past ones", async () => {
    const { db, s, q, past, calls } = rig();
    for (let i = 120; i > 0; i--) play(db, i * 60_000 + DAY);
    s.known.lb = "waiting";
    expect(past.start(LB)).toEqual({ total: 120 });
    expect(db.pastQueued(LB)).toBe(PAST_BATCH);
    const f: Finished = { id: 0, key: "live", at: T0 - 300_000, songId: "song:b", copy: "", profile: "guest:A",
                          seconds: 120, track: { id: "b", title: "Live" } };
    q.played(f);
    s.known.lb = "running";
    q.pump();
    await tick(200_000);
    expect(calls).toHaveLength(121);
    expect(calls.findIndex((c) => c.params.at === f.at)).toBe(PAST_BATCH);
    const pastAt = sentAt(calls).filter((at) => at !== f.at);
    expect(pastAt).toEqual([...pastAt].sort((a, b) => a - b));
    expect(new Set(pastAt).size).toBe(120);
  });

  it("a restart resumes the job and counts on from where it was", async () => {
    const db = new LibraryDb(":memory:");
    const r1 = rig({ db });
    for (let i = 120; i > 0; i--) play(db, i * 60_000);
    r1.past.start(LB);
    r1.q.pump();
    await tick(59_500);
    expect(r1.calls).toHaveLength(60);
    expect(r1.past.progress(LB)).toEqual({ done: 60, total: 120 });
    r1.q.stop();
    const r2 = rig({ db });
    expect(r2.past.progress(LB)).toEqual({ done: 60, total: 120 });
    r2.past.resume();
    r2.q.pump();
    await tick(200_000);
    expect(r2.calls).toHaveLength(60);
    expect(new Set(sentAt([...r1.calls, ...r2.calls])).size).toBe(120);
    expect(r2.past.progress(LB)).toBeUndefined();
    expect(db.getMeta(`scrobblePast:${LB}`)).toBeUndefined();
  });

  it("a restart with the batch sent fills the next one", async () => {
    const db = new LibraryDb(":memory:");
    const r1 = rig({ db });
    for (let i = 60; i > 0; i--) play(db, i * 60_000);
    r1.s.known.lb = "waiting";
    r1.past.start(LB);
    for (const row of db.dueScrobbles(LB, Number.MAX_SAFE_INTEGER, 100)) db.settleScrobble(row.id, LB, row.play, T0);
    r1.q.stop();
    const r2 = rig({ db });
    r2.past.resume();
    r2.q.pump();
    await tick(20_000);
    expect(r2.calls).toHaveLength(10);
    expect(r2.past.progress(LB)).toBeUndefined();
  });

  it("stop drops what is queued for it", () => {
    const { db, s, q, past, told } = rig();
    for (let i = 60; i > 0; i--) play(db, i * 60_000);
    s.known.lb = "waiting";
    past.start(LB);
    q.played({ id: 0, key: "live", at: T0, songId: "song:b", copy: "", profile: "guest:A", seconds: 120,
               track: { id: "b", title: "Live" } });
    expect(db.pastQueued(LB)).toBe(PAST_BATCH);
    told.length = 0;
    past.stop(LB);
    expect(db.pastQueued(LB)).toBe(0);
    expect(db.dueScrobbles(LB, Number.MAX_SAFE_INTEGER, 100)).toHaveLength(1);
    expect(past.progress(LB)).toBeUndefined();
    expect(db.getMeta(`scrobblePast:${LB}`)).toBeUndefined();
    expect(told).toEqual([LB]);
    expect(past.missed(LB)).toBe(60);
  });

  it("a play that ages out mid-job is skipped and counted", async () => {
    const { db, s, q, past, calls, logs } = rig();
    s.limits.lb = { maxAgeDays: 14 };
    play(db, 13.5 * DAY);
    play(db, 10 * DAY);
    play(db, 5 * DAY);
    s.known.lb = "waiting";
    expect(past.start(LB)).toEqual({ total: 3 });
    vi.setSystemTime(T0 + DAY);
    expect(past.progress(LB)).toEqual({ done: 0, total: 3 });
    s.known.lb = "running";
    q.pump();
    await tick(10_000);
    expect(sentAt(calls)).toEqual([T0 - 10 * DAY, T0 - 5 * DAY]);
    expect(logs.some((l) => l.includes("older than 14 days"))).toBe(true);
    expect(past.progress(LB)).toBeUndefined();
  });

  it("the next lot queued as the last aged-out play drops is sent once", async () => {
    const { db, s, q, past, calls } = rig();
    s.limits.lb = { maxAgeDays: 14 };
    for (let i = 0; i < PAST_BATCH; i++) play(db, 13.5 * DAY + i * 60_000);
    const young = play(db, DAY);
    s.known.lb = "waiting";
    past.start(LB);
    vi.setSystemTime(T0 + DAY);
    s.known.lb = "running";
    q.pump();
    await tick(10_000);
    expect(calls.map((c) => c.params.at)).toEqual([db.playsPage({ limit: 1 })[0].at]);
    expect(db.playsPage({ limit: 1 })[0].id).toBe(young);
    expect(past.progress(LB)).toBeUndefined();
  });

  it("a grant taken away stops the job", async () => {
    const { db, s, q, past } = rig();
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    s.known.lb = "waiting";
    past.start(LB);
    s.known.lb = "gone";
    q.pump();
    await tick(0);
    expect(past.progress(LB)).toBeUndefined();
    expect(db.pastQueued(LB)).toBe(0);
  });

  it("a play not yet queued that ages out is counted done", () => {
    const { db, s, past } = rig();
    s.limits.lb = { maxAgeDays: 14 };
    for (let i = 0; i < PAST_BATCH + 2; i++) play(db, 13.5 * DAY - i * 60_000);
    s.known.lb = "waiting";
    expect(past.start(LB)).toEqual({ total: PAST_BATCH + 2 });
    vi.setSystemTime(T0 + DAY);
    expect(past.progress(LB)).toEqual({ done: 2, total: PAST_BATCH + 2 });
  });

  it("a play already playing when Send is pressed is left to the live queue", async () => {
    const { db, s, q, past, calls } = rig();
    play(db, 2 * DAY);
    play(db, DAY);
    db.addPlay({ key: "open", at: T0 - 60_000, songId: "song:a", copy: "youtube:a", profile: "guest:A", seconds: 100,
                 duration: 200, track: { id: "a", title: "Open" } });
    s.known.lb = "waiting";
    expect(past.start(LB)).toEqual({ total: 2 });
    db.endPlay("open", 150, "youtube:a");
    expect(past.progress(LB)).toEqual({ done: 0, total: 2 });
    s.known.lb = "running";
    q.pump();
    await tick(10_000);
    expect(sentAt(calls)).toEqual([T0 - 2 * DAY, T0 - DAY]);
    expect(past.progress(LB)).toBeUndefined();
  });

  it("Remove from history drops the play's past delivery and lowers the total", () => {
    const { db, s, q, past, told } = rig();
    const first = play(db, 3 * DAY);
    play(db, 2 * DAY);
    play(db, DAY);
    s.known.lb = "waiting";
    past.start(LB);
    q.played({ id: 0, key: "live", at: T0, songId: "song:b", copy: "", profile: "guest:A", seconds: 120,
               track: { id: "b", title: "Live" } });
    told.length = 0;
    expect(past.removing(() => db.removePlay(first))).toBe(true);
    expect(db.pastQueued(LB)).toBe(2);
    expect(past.progress(LB)).toEqual({ done: 0, total: 2 });
    expect(told).toEqual([LB]);
    expect(db.dueScrobbles(LB, Number.MAX_SAFE_INTEGER, 10).filter((r) => !r.past)).toHaveLength(1);
  });

  it("Clear history drops every past delivery and ends the job; live ones stay", () => {
    const { db, s, q, past, told } = rig();
    for (let i = 60; i > 0; i--) play(db, i * 60_000);
    s.known.lb = "waiting";
    past.start(LB);
    q.played({ id: 0, key: "live", at: T0, songId: "song:b", copy: "", profile: "guest:A", seconds: 120,
               track: { id: "b", title: "Live" } });
    told.length = 0;
    expect(past.removing(() => db.clearPlays())).toBe(60);
    expect(db.pastQueued(LB)).toBe(0);
    expect(past.progress(LB)).toBeUndefined();
    expect(told).toEqual([LB]);
    expect(db.dueScrobbles(LB, Number.MAX_SAFE_INTEGER, 10)).toHaveLength(1);
  });

  it("a batch goes in one request, one request a gap", async () => {
    const { db, s, q, past, calls, batches } = rig();
    s.limits.lb = { batch: 3 };
    for (let i = 7; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(0);
    expect(batches.map((b) => b.length)).toEqual([3]);
    await tick(1000);
    expect(batches.map((b) => b.length)).toEqual([3, 3]);
    await tick(10_000);
    expect(batches.map((b) => b.length)).toEqual([3, 3, 1]);
    expect(sentAt(calls)).toEqual([7, 6, 5, 4, 3, 2, 1].map((d) => T0 - d * DAY));
    expect(batches[0][0]).toEqual({ song: { title: expect.any(String), artists: ["Artist"], keys: [] }, at: T0 - 7 * DAY,
                                    seconds: 120 });
    expect(past.progress(LB)).toBeUndefined();
  });

  it("live plays go one a call, past plays in batches", async () => {
    const { db, s, q, past, batches, calls } = rig();
    s.limits.lb = { batch: 50 };
    s.known.lb = "waiting";
    const live = (k: string): Finished => ({ id: 0, key: k, at: T0 - 300_000, songId: "song:b", copy: "", profile: "guest:A",
                                            seconds: 120, track: { id: "b", title: k } });
    q.played(live("live1"));
    q.played(live("live2"));
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    s.known.lb = "running";
    q.pump();
    await tick(10_000);
    expect(calls).toHaveLength(5);
    expect(batches.map((b) => b.map((p: any) => p.at))).toEqual([[3, 2, 1].map((d) => T0 - d * DAY)]);
  });

  it("a batch names its account on every play, and a signed-out batch waits whole", async () => {
    const { db, s, q, past, calls, batches, qd } = rig();
    s.limits.lb = { batch: 3 };
    qd.account = () => "slot1";
    s.many = async () => "signedOut";
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(10_000);
    expect(batches).toHaveLength(1);
    expect(batches[0].map((p) => p.account)).toEqual(["slot1", "slot1", "slot1"]);
    expect(q.signedOut(LB)).toBe(true);
    expect(db.dueScrobbles(LB, Number.MAX_SAFE_INTEGER, 10).map((r) => r.tries)).toEqual([0, 0, 0]);
    s.many = undefined;
    q.wake("lb");
    await tick(0);
    expect(sentAt(calls)).toEqual([3, 2, 1].map((d) => T0 - d * DAY));
    expect(q.signedOut(LB)).toBe(false);
  });

  it("a plugin without playedMany is sent one play at a time", async () => {
    const { db, s, q, past, calls, batches } = rig();
    s.limits.lb = { batch: 3 };
    s.many = async () => "missing";
    for (let i = 4; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(10_000);
    expect(batches).toHaveLength(1);
    expect(sentAt(calls)).toEqual([4, 3, 2, 1].map((d) => T0 - d * DAY));
    expect(past.progress(LB)).toBeUndefined();
  });

  it("a play refused inside a batch is settled and the rest are sent", async () => {
    const { db, s, q, past, batches, logs } = rig();
    s.limits.lb = { batch: 3 };
    s.many = async () => ({ rejected: [1] });
    const ids = [3, 2, 1].map((d) => play(db, d * DAY));
    past.start(LB);
    q.pump();
    await tick(5_000);
    expect(batches).toHaveLength(1);
    expect(db.pastQueued(LB)).toBe(0);
    expect(db.missedCount(LB, 0)).toBe(0);
    expect(logs.filter((l) => l.startsWith("[scrobble] lb rejected"))).toHaveLength(1);
    expect(logs.filter((l) => l.startsWith("[scrobble] lb played"))).toHaveLength(2);
    expect(sent(db, LB)).toBe(ids.length);
    expect(past.progress(LB)).toBeUndefined();
  });

  it("a batch that throws is retried whole, as one batch", async () => {
    const { db, s, q, past, batches, calls } = rig();
    s.limits.lb = { batch: 3 };
    let down = true;
    s.many = async () => { if (down) throw new Error("rate limited"); return { rejected: [] }; };
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(1000);
    expect(db.pastQueued(LB)).toBe(3);
    down = false;
    await tick(30_000);
    expect(batches.map((b) => b.length)).toEqual([3, 3]);
    expect(sentAt(calls)).toEqual([3, 2, 1].map((d) => T0 - d * DAY));
    expect(db.pastQueued(LB)).toBe(0);
  });

  it("a batch that throws whole 5 times in a row is split with the normal probe, and the play at fault given up", async () => {
    const { db, s, q, past, batches, calls, logs } = rig();
    s.limits.lb = { batch: 5 };
    const bad = T0 - 2 * DAY;
    s.many = async (plays) => { if (plays.some((p) => p.at === bad)) throw new Error("HTTP 503"); return { rejected: [] }; };
    s.one = async (params) => { if (params.at === bad) throw new Error("HTTP 503"); return "ok"; };
    for (let i = 5; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(2 * DAY);
    expect(batches.length).toBeGreaterThanOrEqual(5);
    expect(sentAt(calls).filter((at) => at !== bad).sort()).toEqual([5, 4, 3, 1].map((d) => T0 - d * DAY));
    expect(logs.some((l) => l.includes("gave up on") && l.includes("HTTP 503"))).toBe(true);
    expect(db.pastQueued(LB)).toBe(0);
  });

  it("a rate-limit wait is no failure: the batch stays whole however often it waits", async () => {
    const { db, s, q, past, batches, calls } = rig();
    s.limits.lb = { batch: 3 };
    let waits = 8;
    s.many = async () => waits-- > 0 ? { wait: 60_000 } : { rejected: [] };
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(0);
    expect(db.dueScrobbles(LB, Number.MAX_SAFE_INTEGER, 10).map((r) => r.tries)).toEqual([0, 0, 0]);
    await tick(10 * 60_000);
    expect(batches.map((b) => b.length)).toEqual(Array(9).fill(3));
    expect(sentAt(calls)).toEqual([3, 2, 1].map((d) => T0 - d * DAY));
  });

  it("a batch the service refuses goes one a call, then batches again", async () => {
    const { db, s, q, past, batches, calls } = rig();
    s.limits.lb = { batch: 3 };
    let refuse = true;
    s.many = async () => refuse ? { retry: true } : { rejected: [] };
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(5_000);
    expect(batches.map((b) => b.length)).toEqual([3]);
    expect(sentAt(calls)).toEqual([3, 2, 1].map((d) => T0 - d * DAY));
    expect(db.pastQueued(LB)).toBe(0);
    refuse = false;
    for (let i = 3; i > 0; i--) play(db, i * 60_000);
    past.start(LB);
    await tick(5_000);
    expect(batches.map((b) => b.length)).toEqual([3, 3]);
  });

  it("a play a refused batch holds is found one a call and given up", async () => {
    const { db, s, q, past, batches, calls, logs } = rig();
    s.limits.lb = { batch: 5 };
    const bad = T0 - 2 * DAY;
    s.many = async (plays) => plays.some((p) => p.at === bad) ? { retry: true } : { rejected: [] };
    s.one = async (params) => { if (params.at === bad) throw new Error("bad play"); return "ok"; };
    for (let i = 5; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(600_000);
    expect(batches).toHaveLength(1);
    expect(sentAt(calls).filter((at) => at !== bad)).toEqual([5, 4, 3, 1].map((d) => T0 - d * DAY));
    expect(logs.some((l) => l.includes("gave up on") && l.includes("bad play"))).toBe(true);
    expect(db.pastQueued(LB)).toBe(0);
    expect(past.progress(LB)).toBeUndefined();
  });

  it("an outage in batch mode drops nothing", async () => {
    const { db, s, q, past, logs } = rig();
    s.limits.lb = { batch: 5 };
    let singles = 0;
    s.many = async () => { throw new Error("offline"); };
    s.one = async () => { singles++; throw new Error("offline"); };
    for (let i = 5; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(2 * DAY);
    expect(db.pastQueued(LB)).toBe(5);
    expect(logs.some((l) => l.includes("gave up"))).toBe(false);
    expect(singles).toBeGreaterThan(0);
  });

  it("a renamed profile's sent plays stay sent, and its running job carries on under the new name", async () => {
    const { db, s, q, past, calls } = rig();
    s.limits.lb = { batch: 1 };
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(0);
    expect(sentAt(calls)).toEqual([T0 - 3 * DAY]);
    q.profileMoved("guest:A", "guest:New");
    past.resume();
    expect(past.progress("lb@guest:New")).toEqual({ done: 1, total: 3 });
    await tick(5_000);
    expect(sentAt(calls)).toEqual([3, 2, 1].map((d) => T0 - d * DAY));
    expect(past.missed("lb@guest:New")).toBe(0);
    expect(past.progress("lb@guest:New")).toBeUndefined();
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("a plugin restart asks for playedMany again", async () => {
    const { db, s, q, past, batches } = rig();
    s.limits.lb = { batch: 3 };
    s.many = async () => "missing";
    for (let i = 2; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(5_000);
    expect(batches).toHaveLength(1);
    s.many = undefined;
    for (let i = 2; i > 0; i--) play(db, i * 60_000);
    q.pump();
    past.start(LB);
    await tick(5_000);
    expect(batches.map((b) => b.length)).toEqual([2, 2]);
  });

  it("each sent play is told", async () => {
    const { db, q, past, told } = rig();
    for (let i = 3; i > 0; i--) play(db, i * DAY);
    past.start(LB);
    q.pump();
    await tick(10_000);
    expect(told).toEqual([LB, LB, LB, LB]);
  });
});

describe("the Send past plays row", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });

  const settings = (r: ReturnType<typeof rig>, saved: Record<string, boolean> = {}): ScrobbleSettingsDeps => ({
    sources: () => [{ id: "lb", name: "ListenBrainz", pluginId: "listenbrainz", roles: ["scrobbler"] }],
    granted: () => true, scrobblers: () => saved, save: (m) => { Object.assign(saved, m); }, store: r.db, past: r.past,
    likes: () => ({}), saveLikes: () => {},
  });

  it("each profile's missed plays are listed, and only the chosen profiles are sent", async () => {
    const r = rig();
    play(r.db, DAY);
    play(r.db, DAY, "guest:B");
    play(r.db, 2 * DAY, "guest:B");
    play(r.db, DAY, "none");
    r.s.known.lb = "waiting";
    const methods = new Map<string, (p: unknown) => unknown>(), told: Array<[string, unknown]> = [];
    startScrobbleSettings(settings(r), { method: (m, f) => methods.set(m, f), notify: (m, p) => told.push([m, p]) });
    expect(methods.get("scrobble/targets")!({})).toEqual({ targets: [{
      source: "lb", name: "ListenBrainz", on: true, missed: 4,
      profiles: [{ profile: "guest:A", missed: 1 }, { profile: "guest:B", missed: 2 }, { profile: "none", missed: 1 }] }] });
    const r1 = methods.get("scrobble/sendPast")!({ source: "lb", profiles: ["guest:B", "none"] }) as any;
    expect(r1.targets[0]).toMatchObject({ missed: 1, sending: { done: 0, total: 3 },
                                         profiles: [{ profile: "guest:A", missed: 1 }] });
    expect(r.past.progress("lb@guest:B")).toEqual({ done: 0, total: 2 });
    expect(r.past.progress(LB)).toBeUndefined();
    const r2 = methods.get("scrobble/stopPast")!({ source: "lb" }) as any;
    expect(r2.targets[0].sending).toBeUndefined();
    expect(r2.targets[0].missed).toBe(4);
    expect(r.db.pastQueued("lb@guest:B") + r.db.pastQueued("lb@none")).toBe(0);
  });

  it("a profile with no account is left out of the checklist, and a send to it starts nothing", () => {
    const r = rig();
    play(r.db, DAY);
    play(r.db, DAY, "guest:B");
    play(r.db, DAY, "none");
    r.s.known.lb = "waiting";
    const methods = new Map<string, (p: unknown) => unknown>();
    const accounts: Record<string, boolean | undefined> = { "lb@guest:B": false, "lb@none": undefined };
    startScrobbleSettings({ ...settings(r), hasAccount: (t) => t in accounts ? accounts[t] : true },
                          { method: (m, f) => methods.set(m, f), notify: () => {} });
    expect(methods.get("scrobble/targets")!({})).toMatchObject({ targets: [{ missed: 2,
      profiles: [{ profile: "guest:A", missed: 1 }, { profile: "none", missed: 1 }] }] });
    methods.get("scrobble/sendPast")!({ source: "lb", profiles: ["guest:B", "guest:A"] });
    expect(r.past.progress("lb@guest:B")).toBeUndefined();
    expect(r.past.progress(LB)).toEqual({ done: 0, total: 1 });
  });

  it("a profile sending is marked, so another can still be added", () => {
    const r = rig();
    for (let i = PAST_BATCH + 1; i > 0; i--) play(r.db, i * 60_000 + DAY, "guest:B");
    play(r.db, DAY);
    r.s.known.lb = "waiting";
    const methods = new Map<string, (p: unknown) => unknown>();
    startScrobbleSettings(settings(r), { method: (m, f) => methods.set(m, f), notify: () => {} });
    const t = (methods.get("scrobble/sendPast")!({ source: "lb", profiles: ["guest:B"] }) as any).targets[0];
    expect(t.profiles).toEqual([{ profile: "guest:A", missed: 1 }, { profile: "guest:B", missed: 1, sending: true }]);
    const t2 = (methods.get("scrobble/sendPast")!({ source: "lb", profiles: ["guest:A"] }) as any).targets[0];
    expect(t2.sending).toEqual({ done: 0, total: PAST_BATCH + 2 });
  });

  it("a send for a source that is off or not a scrobbler starts nothing", () => {
    const r = rig();
    play(r.db, DAY);
    const deps = settings(r, { lb: false });
    for (const p of [{ source: "lb", profiles: ["guest:A"] }, { source: "gone", profiles: ["guest:A"] },
                     { source: "lb", profiles: "guest:A" }, undefined]) {
      const methods = new Map<string, (p: unknown) => unknown>();
      startScrobbleSettings(deps, { method: (m, f) => methods.set(m, f), notify: () => {} });
      methods.get("scrobble/sendPast")!(p);
    }
    expect(r.past.progress(LB)).toBeUndefined();
    expect(r.db.pastQueued(LB)).toBe(0);
  });

  it("turning a scrobbler off stops its job", () => {
    const r = rig();
    play(r.db, DAY);
    r.s.known.lb = "waiting";
    const saved: Record<string, boolean> = {};
    r.past.start(LB);
    setScrobbler({ source: "lb", on: false }, settings(r, saved));
    expect(r.past.progress(LB)).toBeUndefined();
    expect(scrobbleTargets(settings(r, saved)).targets[0].sending).toBeUndefined();
  });
});
