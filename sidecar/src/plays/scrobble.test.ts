import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as lib from "../library";
import type { DatabaseSync } from "node:sqlite";
import { LibraryDb } from "../library-db";
import type { SongDescription } from "../songs/model";
import { PlayRecord, type Finished } from "./record";
import { followScrobblers, QUEUE_MAX, ScrobbleQueue, scrobbleTargets, setScrobbler, setScrobblerLikes, startScrobbleSettings,
         type QueueDeps, type ScrobbleSettingsDeps } from "./scrobble";

const src = (id: string, name: string, pluginId: string, roles: string[] = ["scrobbler"]) => ({ id, name, pluginId, roles });

describe("the scrobbler rows", () => {
  let saved: Record<string, boolean> = {};
  let savedLikes: Record<string, boolean> = {};
  let granted = new Set<string>();
  let sources = [src("lastfm", "Last.fm", "lastfm"), src("lb", "ListenBrainz", "listenbrainz"),
                 src("soundcloud", "SoundCloud", "soundcloud", ["stream", "catalogue"])];
  const deps = (): ScrobbleSettingsDeps => ({
    sources: () => sources, granted: (pluginId) => granted.has(pluginId),
    scrobblers: () => saved, save: (m) => { saved = m; }, store: lib.playStore(),
    likes: () => savedLikes, saveLikes: (m) => { savedLikes = m; },
  });
  beforeEach(() => {
    saved = {};
    savedLikes = {};
    granted = new Set(["lastfm", "listenbrainz", "soundcloud"]);
    sources = [src("lastfm", "Last.fm", "lastfm"), src("lb", "ListenBrainz", "listenbrainz"),
               src("soundcloud", "SoundCloud", "soundcloud", ["stream", "catalogue"])];
    lib.setLibraryForTest({ tracks: [], playlists: [] });
  });
  afterEach(() => lib.closeLibrary());

  it("targets lists only granted scrobblers", () => {
    expect(scrobbleTargets(deps())).toEqual({ targets: [
      { source: "lastfm", name: "Last.fm", on: true, missed: 0 },
      { source: "lb", name: "ListenBrainz", on: true, missed: 0 }] });
    granted.delete("lastfm");
    saved = { lb: false };
    expect(scrobbleTargets(deps())).toEqual({ targets: [{ source: "lb", name: "ListenBrainz", on: false, missed: 0 }] });
    sources = [];
    expect(scrobbleTargets(deps())).toEqual({ targets: [] });
  });

  it("a row says when the profile in use is signed out of it", () => {
    const out = new Set(["lb"]);
    expect(scrobbleTargets({ ...deps(), signedOut: (source) => out.has(source) })).toEqual({ targets: [
      { source: "lastfm", name: "Last.fm", on: true, missed: 0 },
      { source: "lb", name: "ListenBrainz", on: true, missed: 0, signedOut: true }] });
  });

  it("scrobble/set Off drops the queue of every profile", () => {
    const store = lib.playStore();
    store.enqueueScrobble("lb@guest:A", "played", "{}", 1, 1);
    store.enqueueScrobble("lb@guest:B", "played", "{}", 2, 2);
    store.enqueueScrobble("lastfm@guest:A", "played", "{}", 3, 1);
    expect(setScrobbler({ source: "lb", on: true }, deps()).targets.map((t) => t.on)).toEqual([true, true]);
    expect(saved).toEqual({ lb: true });
    expect(store.scrobbleTargets()).toEqual(["lastfm@guest:A", "lb@guest:A", "lb@guest:B"]);
    expect(setScrobbler({ source: "lb", on: false }, deps()).targets.map((t) => t.on)).toEqual([true, false]);
    expect(saved).toEqual({ lb: false });
    expect(store.scrobbleTargets()).toEqual(["lastfm@guest:A"]);
  });

  it("a scrobbler that takes likes has its own likes switch", () => {
    const d = { ...deps(), takesLikes: (source: string) => source === "lb" };
    expect(scrobbleTargets(d).targets.map((t) => [t.source, t.likes])).toEqual([["lastfm", undefined], ["lb", true]]);
    expect(setScrobblerLikes({ source: "lb", on: false }, d).targets.map((t) => [t.source, t.on, t.likes]))
      .toEqual([["lastfm", true, undefined], ["lb", true, false]]);
    expect(savedLikes).toEqual({ lb: false });
    expect(saved).toEqual({});
    expect(setScrobblerLikes({ source: "lastfm", on: false }, d).refused).toBe(true);
    expect(savedLikes).toEqual({ lb: false });
  });

  it("Send plays Off drops queued plays and Send likes Off queued likes, each alone", () => {
    const store = lib.playStore();
    const d = { ...deps(), takesLikes: () => true };
    store.enqueueScrobble("lb@guest:A", "played", "{}", 1, 1);
    store.enqueueScrobble("lb@guest:A", "liked", "{}", 2);
    store.enqueueScrobble("lb@guest:B", "liked", "{}", 3);
    setScrobbler({ source: "lb", on: false }, d);
    expect(store.dueScrobbles("lb@guest:A", 100, 10).map((r) => r.kind)).toEqual(["liked"]);
    expect(store.dueScrobbles("lb@guest:B", 100, 10).map((r) => r.kind)).toEqual(["liked"]);
    store.enqueueScrobble("lb@guest:A", "played", "{}", 4, 2);
    setScrobblerLikes({ source: "lb", on: false }, d);
    expect(store.dueScrobbles("lb@guest:A", 100, 10).map((r) => r.kind)).toEqual(["played"]);
    expect(store.scrobbleTargets()).toEqual(["lb@guest:A"]);
  });

  it("scrobble/setLikes answers over RPC and tells the windows", () => {
    const methods = new Map<string, (p: unknown) => unknown>(), told: Array<[string, unknown]> = [];
    startScrobbleSettings({ ...deps(), takesLikes: () => true }, { method: (n, f) => methods.set(n, f), notify: (n, p) => told.push([n, p]) });
    expect(methods.get("scrobble/setLikes")!({ source: "lb", on: false })).toMatchObject({ targets: [{}, { source: "lb", likes: false }] });
    expect(told).toEqual([["scrobble/changed", {}]]);
    methods.get("scrobble/setLikes")!({ source: "lb" });
    expect(told).toHaveLength(1);
  });

  it("a set that names no source or no switch changes nothing", () => {
    for (const p of [undefined, {}, { source: "", on: false }, { source: "lb" }, { source: "lb", on: "off" }])
      setScrobbler(p, deps());
    expect(saved).toEqual({});
  });

  it("a set for a source that is not a scrobbler here is refused", () => {
    lib.playStore().enqueueScrobble("gone@none", "played", "{}", 1, 1);
    granted.delete("lastfm");
    for (const source of ["gone", "soundcloud", "lastfm"]) setScrobbler({ source, on: false }, deps());
    expect(saved).toEqual({});
    expect(lib.playStore().scrobbleTargets()).toEqual(["gone@none"]);
  });

  it("Off is saved with the library closed", () => {
    lib.closeLibrary();
    setScrobbler({ source: "lb", on: false }, deps());
    expect(saved).toEqual({ lb: false });
  });

  it("answers over RPC and tells the windows", () => {
    const methods = new Map<string, (p: unknown) => unknown>(), told: Array<[string, unknown]> = [];
    startScrobbleSettings(deps(), { method: (n, f) => methods.set(n, f), notify: (n, p) => told.push([n, p]) });
    expect(methods.get("scrobble/targets")!({})).toMatchObject({ targets: { length: 2 } });
    expect(methods.get("scrobble/set")!({ source: "lastfm", on: false })).toMatchObject({ targets: [{ source: "lastfm", on: false }, {}] });
    expect(told).toEqual([["scrobble/changed", {}]]);
    methods.get("scrobble/set")!({ source: "gone", on: false });
    methods.get("scrobble/set")!({ source: "lastfm" });
    expect(told).toHaveLength(1);
  });
});

const T0 = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;

function queueRig(o: { db?: LibraryDb } = {}) {
  const db = o.db ?? new LibraryDb(":memory:");
  const s = { history: true, scrobblers: {} as Record<string, boolean>, likes: {} as Record<string, boolean>, sources: ["lb", "lastfm"],
              known: {} as Record<string, "running" | "waiting" | "gone">,
              limits: {} as Record<string, { maxAgeDays?: number; minSeconds?: number }>,
              answer: undefined as undefined | ((source: string, params: any) => Promise<"ok" | "rejected" | "signedOut">) };
  const calls: Array<{ source: string; call: string; params: any; at: number }> = [], logs: string[] = [];
  const answers: Array<(source: string, params: any) => Promise<"ok" | "rejected" | "signedOut">> = [];
  const deps: QueueDeps = {
    store: db, targets: () => s.sources, known: (source) => s.known[source] ?? "running",
    call: (source, call, params) => {
      calls.push({ source, call, params, at: Date.now() });
      return (answers.shift() ?? s.answer ?? (async () => "ok" as const))(source, params);
    },
    describe: (f) => ({ title: String(f.track.title), artists: ["Artist"], keys: [],
                        ...(typeof f.track.duration === "number" ? { duration: f.track.duration } : {}),
                        ...(f.copy ? { copy: { source: f.copy.split(":")[0], id: f.copy.split(":")[1], media: "sound" as const } } : {}) }),
    settings: () => ({ history: s.history, scrobblers: s.scrobblers, sendLikes: true, scrobblerLikes: s.likes }),
    limits: (source) => s.limits[source] ?? {},
    now: () => Date.now(),
    setTimer: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    log: (m) => logs.push(m),
  };
  const q = new ScrobbleQueue(deps);
  return { db, s, q, deps, calls, logs, answers };
}

let nextPlay = 1;
const finished = (extra: Partial<Finished> = {}): Finished => {
  const n = nextPlay++;
  return { id: n, key: `k${n}`, at: Date.now() - 200_000, songId: "song:a", copy: "", profile: "guest:A",
           seconds: 120, track: { id: "a", title: `Song ${n}` }, ...extra };
};
const queued = (db: LibraryDb, target: string) => db.dueScrobbles(target, Number.MAX_SAFE_INTEGER, QUEUE_MAX + 10);
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const sent = (db: LibraryDb, target: string) => Number((db as unknown as { db: DatabaseSync }).db
  .prepare("SELECT COUNT(*) AS n FROM scrobble_sent WHERE target = ?").get(target)!.n);

describe("the scrobble queue", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });

  it("every target that is on gets the play", async () => {
    const { db, q, calls, logs } = queueRig();
    const f = finished();
    q.played(f);
    await tick(0);
    const song: SongDescription = { title: f.track.title as string, artists: ["Artist"], keys: [] };
    expect(calls.map((c) => [c.source, c.call, c.params])).toEqual([
      ["lb", "played", { song, at: f.at, seconds: 120 }], ["lastfm", "played", { song, at: f.at, seconds: 120 }]]);
    expect(db.scrobbleTargets()).toEqual([]);
    expect(sent(db, "lb@guest:A")).toBe(1);
    expect(logs).toContain(`[scrobble] lb played "Artist - ${f.track.title}"`);
    expect(logs.join("\n")).not.toContain("guest:A");
  });

  it("a play goes to the accounts of the profile it was played on, once", async () => {
    const { db, s, q, calls } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    const f = finished({ profile: "browser:firefox-1" });
    q.played(f);
    q.played({ ...f, seconds: 200 });
    expect(db.scrobbleTargets()).toEqual(["lb@browser:firefox-1"]);
    expect(queued(db, "lb@browser:firefox-1")).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  it("a station is never scrobbled, as a play or a past play", async () => {
    const { db, q, calls, logs } = queueRig();
    q.played(finished({ track: { id: "rb:1", title: "Jazz FM", live: true } }));
    q.queuePast("lb@guest:A", [finished({ track: { id: "rb:1", title: "Jazz FM", live: true } })]);
    await tick(5000);
    expect(calls).toEqual([]);
    expect(db.scrobbleTargets()).toEqual([]);
    expect(logs.join("\n")).toMatch(/is a station; not queued/);
  });

  it("a target turned off gets nothing", async () => {
    const { db, s, q, calls } = queueRig();
    s.scrobblers = { lb: false };
    q.played(finished());
    await tick(5000);
    expect(calls.map((c) => c.source)).toEqual(["lastfm"]);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("a play shorter than a scrobbler's minimum is not queued for it", async () => {
    const { s, q, calls } = queueRig();
    s.limits.lastfm = { minSeconds: 30 };
    q.played(finished({ seconds: 10, track: { id: "a", title: "Short", duration: 20 } }));
    q.played(finished({ seconds: 15, track: { id: "a", title: "Thirty", duration: 30 } }));
    q.played(finished({ seconds: 20, track: { id: "a", title: "Unknown" } }));
    await tick(10_000);
    expect(calls.filter((c) => c.source === "lb").map((c) => c.params.song.title)).toEqual(["Short", "Thirty", "Unknown"]);
    expect(calls.filter((c) => c.source === "lastfm").map((c) => c.params.song.title)).toEqual(["Thirty"]);
  });

  it("likes go with Send plays Off, and plays with Send likes Off", async () => {
    const { s, q, calls } = queueRig();
    s.scrobblers = { lb: false };
    s.likes = { lastfm: false };
    q.liked({ title: "S", artists: ["A"], keys: [] }, true, "guest:A");
    q.played(finished());
    await tick(5000);
    expect(calls.map((c) => [c.source, c.call])).toEqual([["lb", "liked"], ["lastfm", "played"]]);
  });

  it("a running scrobbler without liked is queued no likes", async () => {
    const { db, s, q, deps, calls } = queueRig();
    deps.takesLikes = (source) => source === "lastfm";
    s.known.lastfm = "waiting";
    q.liked({ title: "S", artists: ["A"], keys: [] }, true, "guest:A");
    await tick(5000);
    expect(calls).toEqual([]);
    expect(db.scrobbleTargets()).toEqual(["lastfm@guest:A"]);
  });

  it("a scrobbler's plays turned off leave its queued likes to go", async () => {
    const { db, s, q, calls } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    q.liked({ title: "S", artists: ["A"], keys: [] }, true, "guest:A");
    q.played(finished());
    s.scrobblers = { lb: false };
    s.known.lb = "running";
    q.pump();
    await tick(5000);
    expect(calls.map((c) => c.call)).toEqual(["liked"]);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("History Off still sends", async () => {
    const { s, q, calls } = queueRig();
    s.history = false;
    q.played(finished({ id: 0 }));
    await tick(0);
    expect(calls.map((c) => c.source)).toEqual(["lb", "lastfm"]);
  });

  it("a failure retries with backoff and survives a restart", async () => {
    const db = new LibraryDb(":memory:");
    const r1 = queueRig({ db });
    r1.s.sources = ["lb"];
    const down = async (): Promise<"ok"> => { throw new Error("offline"); };
    r1.answers.push(down, down);
    r1.q.played(finished());
    await tick(0);
    expect(r1.calls.map((c) => c.at - T0)).toEqual([0]);
    expect(r1.logs).toContain("[scrobble] lb retry in 30 s: offline");
    await tick(29_999);
    expect(r1.calls).toHaveLength(1);
    await tick(1);
    expect(r1.calls.map((c) => c.at - T0)).toEqual([0, 30_000]);
    expect(queued(db, "lb@guest:A")).toEqual([expect.objectContaining({ tries: 2, nextAt: T0 + 90_000 })]);
    r1.q.stop();
    const r2 = queueRig({ db });
    r2.s.sources = ["lb"];
    r2.q.pump();
    await tick(59_999);
    expect(r2.calls).toEqual([]);
    await tick(1);
    expect(r2.calls.map((c) => c.at - T0)).toEqual([90_000]);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("each call names the account slot of the play's profile, never the profile", async () => {
    const { s, q, deps, calls } = queueRig();
    s.sources = ["lb"];
    (deps as QueueDeps).account = (target) => `slot-of-${target.length}`;
    q.played(finished({ profile: "guest:Alice" }));
    q.liked({ title: "T", artists: ["A"], keys: [] }, true, "guest:Alice");
    await tick(2000);
    expect(calls.map((c) => c.params.account)).toEqual(["slot-of-14", "slot-of-14"]);
    expect(JSON.stringify(calls)).not.toContain("Alice");
  });

  it("a profile with no account set for a scrobbler gets nothing queued for it; an unread one is queued", async () => {
    const { db, s, q, deps, calls } = queueRig();
    s.sources = ["lb", "lastfm"];
    const accounts: Record<string, boolean | undefined> = { "lb@guest:A": false, "lb@guest:B": undefined };
    (deps as QueueDeps).hasAccount = (target) => target in accounts ? accounts[target] : true;
    const a = finished({ profile: "guest:A" });
    q.played(a);
    q.liked({ title: "T", artists: ["A"], keys: [] }, true, "guest:A");
    q.played(finished({ profile: "guest:B" }));
    await tick(5000);
    expect(calls.map((c) => `${c.source} ${c.call} ${c.params.song.title ?? ""}`).sort()).toEqual(
      ["lastfm liked T", `lastfm played ${a.track.title}`, "lastfm played Song " + (Number(a.key.slice(1)) + 1),
       "lb played Song " + (Number(a.key.slice(1)) + 1)]);
    db.addPlay({ key: a.key, at: a.at, songId: a.songId, copy: "youtube:a", profile: "guest:A", seconds: 120, duration: 200,
                 track: a.track });
    db.endPlay(a.key, 120, "youtube:a");
    expect(db.missedPlays("lb@guest:A", 0, 10).map((r) => r.key)).toEqual([a.key]);
  });

  it("a renamed profile's queue goes on under its new name; a deleted profile's queue goes", async () => {
    const { db, s, q, deps, calls } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    const dropped: string[] = [];
    (deps as QueueDeps).dropped = (t) => dropped.push(t);
    (deps as QueueDeps).account = (target) => `slot(${target})`;
    q.played(finished({ profile: "guest:Old" }));
    q.played(finished({ profile: "guest:Gone" }));
    q.played(finished({ profile: "guest:Stay" }));
    q.profileMoved("guest:Old", "guest:New");
    q.profileMoved("guest:Gone", null);
    expect(db.scrobbleTargets()).toEqual(["lb@guest:New", "lb@guest:Stay"]);
    expect(dropped).toEqual(["lb@guest:Gone"]);
    s.known.lb = "running";
    q.pump();
    await tick(2000);
    expect(calls.map((c) => c.params.account).sort()).toEqual(["slot(lb@guest:New)", "slot(lb@guest:Stay)"]);
  });

  it("a profile renamed while its play is being sent sends it once, counted under the new name", async () => {
    const { db, s, q, calls, answers } = queueRig();
    s.sources = ["lb"];
    let answer!: (r: "ok") => void;
    answers.push(() => new Promise((r) => { answer = r; }));
    q.played(finished({ profile: "guest:Old" }));
    q.played(finished({ profile: "guest:Old" }));
    await tick(0);
    expect(calls).toHaveLength(1);
    q.profileMoved("guest:Old", "guest:New");
    await tick(5000);
    expect(calls).toHaveLength(1);
    answer("ok");
    await tick(5000);
    expect(calls.map((c) => c.params.song.title)).toEqual([calls[0].params.song.title,
                                                           expect.not.stringMatching(calls[0].params.song.title)]);
    expect(db.scrobbleTargets()).toEqual([]);
    expect(sent(db, "lb@guest:New")).toBe(2);
    expect(sent(db, "lb@guest:Old")).toBe(0);
  });

  it("a signed-out account keeps its plays, counts no tries, and goes again when its settings change", async () => {
    const { db, s, q, deps, calls, logs, answers } = queueRig();
    s.sources = ["lb"];
    const told: string[] = [];
    (deps as QueueDeps).signedOutChanged = (target) => told.push(target);
    answers.push(async () => "signedOut", async () => "signedOut");
    q.played(finished());
    q.played(finished());
    await tick(0);
    expect(calls).toHaveLength(1);
    expect(q.signedOut("lb@guest:A")).toBe(true);
    expect(told).toEqual(["lb@guest:A"]);
    expect(logs).toContain("[scrobble] lb is signed out: its plays wait for its settings");
    expect(queued(db, "lb@guest:A").map((r) => r.tries)).toEqual([0, 0]);
    await tick(3_600_000);
    expect(calls).toHaveLength(1);
    q.wake("lastfm");
    await tick(1000);
    expect(calls).toHaveLength(1);
    q.wake("lb");
    await tick(0);
    expect(calls).toHaveLength(2);
    expect(told).toEqual(["lb@guest:A"]);
    q.wake("lb");
    await tick(2000);
    expect(calls).toHaveLength(4);
    expect(db.scrobbleTargets()).toEqual([]);
    expect(q.signedOut("lb@guest:A")).toBe(false);
    expect(told).toEqual(["lb@guest:A", "lb@guest:A"]);
  });

  it("a target pausing for its plugin goes again when the plugin's settings change", async () => {
    const { s, q, calls, answers } = queueRig();
    s.sources = ["lb"];
    answers.push(async () => ({ wait: 30_000 }) as any);
    q.played(finished());
    await tick(0);
    expect(calls).toHaveLength(1);
    q.wake("lastfm");
    await tick(0);
    expect(calls).toHaveLength(1);
    q.wake("lb");
    await tick(0);
    expect(calls).toHaveLength(2);
  });

  it("the wait doubles up to 6 hours", async () => {
    const { db, s, q, answers } = queueRig();
    s.sources = ["lb"];
    for (let i = 0; i < 20; i++) answers.push(async () => { throw new Error("x"); });
    q.played(finished());
    let waited = 0;
    for (let i = 0; i < 12; i++) {
      await tick(0);
      const [row] = queued(db, "lb@guest:A");
      waited = row.nextAt - Date.now();
      await tick(waited);
    }
    expect(waited).toBe(21_600_000);
  });

  it("a plugin that is not running waits without counting tries", async () => {
    const { db, s, q, calls, answers } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    q.played(finished());
    await tick(3_600_000);
    expect(calls).toEqual([]);
    expect(queued(db, "lb@guest:A")).toEqual([expect.objectContaining({ tries: 0 })]);
    s.known.lb = "running";
    answers.push(async () => { s.known.lb = "waiting"; throw new Error("plugin exited"); });
    q.pump();
    await tick(0);
    expect(calls).toHaveLength(1);
    expect(queued(db, "lb@guest:A")).toEqual([expect.objectContaining({ tries: 0 })]);
    s.known.lb = "running";
    q.pump();
    await tick(0);
    expect(calls).toHaveLength(2);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("a plugin that is gone has its queue dropped", async () => {
    const { db, s, q, calls } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    q.played(finished());
    s.known.lb = "gone";
    q.pump();
    await tick(0);
    expect(calls).toEqual([]);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("rejected settles for good", async () => {
    const { db, s, q, calls, answers } = queueRig();
    s.sources = ["lb"];
    answers.push(async () => "rejected");
    q.played(finished());
    await tick(DAY);
    expect(calls).toHaveLength(1);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("one call in flight a second per target", async () => {
    const { s, q, calls, answers } = queueRig();
    let release = () => {};
    answers.push(() => new Promise((ok) => { release = () => ok("ok"); }));
    q.played(finished());
    q.played(finished());
    await tick(0);
    expect(calls.map((c) => c.source)).toEqual(["lb", "lastfm"]);
    await tick(10_000);
    expect(calls.map((c) => [c.source, c.at - T0])).toEqual([["lb", 0], ["lastfm", 0], ["lastfm", 1000]]);
    release();
    await tick(999);
    expect(calls.filter((c) => c.source === "lb")).toHaveLength(1);
    await tick(1);
    expect(calls.filter((c) => c.source === "lb").map((c) => c.at - T0)).toEqual([0, 11_000]);
    void s;
  });

  it("oldest first", async () => {
    const { s, q, calls } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    const plays = [finished(), finished(), finished()];
    for (const f of plays) q.played(f);
    s.known.lb = "running";
    q.pump();
    await tick(5000);
    expect(calls.map((c) => c.params.song.title)).toEqual(plays.map((f) => f.track.title));
  });

  it("too old is dropped", async () => {
    const { db, s, q, calls, logs } = queueRig();
    s.sources = ["lb"];
    s.limits.lb = { maxAgeDays: 14 };
    s.known.lb = "waiting";
    q.played(finished({ at: T0 - 13.5 * DAY }));
    q.played(finished({ at: T0 - 15 * DAY }));
    q.played(finished({ at: T0 - 2 * DAY }));
    vi.setSystemTime(T0 + DAY);
    s.known.lb = "running";
    q.pump();
    await tick(5000);
    expect(calls.map((c) => c.params.at)).toEqual([T0 - 2 * DAY]);
    expect(db.scrobbleTargets()).toEqual([]);
    expect(logs.filter((l) => l.includes("older than 14 days"))).toHaveLength(2);
  });

  it("the queue holds at most 10,000 per target", () => {
    const { db, s, q, logs } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    db.tx(() => { for (let i = 0; i < QUEUE_MAX; i++) db.enqueueScrobble("lb@guest:A", "played", "{}", T0 - 1000 + i, i + 1); });
    q.played(finished({ id: 999_999 }));
    const rows = queued(db, "lb@guest:A");
    expect(rows).toHaveLength(QUEUE_MAX);
    expect(rows.map((r) => r.play)).not.toContain(1);
    expect(rows.map((r) => r.play)).toContain(999_999);
    expect(logs).toContain("[scrobble] lb queue full: dropped the oldest 1");
  });

  it("likes are sent in turn with plays", async () => {
    const { s, q, calls } = queueRig();
    s.sources = ["lb"];
    const song: SongDescription = { title: "S", artists: ["A"], keys: [] };
    q.liked(song, true, "guest:A");
    q.played(finished());
    await tick(5000);
    expect(calls.map((c) => c.call)).toEqual(["liked", "played"]);
    expect(calls[0].params).toEqual({ song, on: true });
  });

  it("a row the plugin always throws on is given up when the next one goes through and it fails once more", async () => {
    const { db, s, q, calls, logs } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    const plays = [finished(), finished(), finished()];
    for (const f of plays) q.played(f);
    s.answer = async (_source, params) => { if (params.song.title === plays[0].track.title) throw new Error("bad song"); return "ok"; };
    s.known.lb = "running";
    q.pump();
    await tick(3_600_000);
    expect(calls.map((c) => c.params.song.title)).toEqual([...Array(5).fill(plays[0].track.title), plays[1].track.title,
                                                         plays[0].track.title, plays[2].track.title]);
    expect(db.scrobbleTargets()).toEqual([]);
    expect(logs).toContain(`[scrobble] lb gave up on "Artist - ${plays[0].track.title}" after 6 tries: bad song`);
  });

  it("a connection back just before the next row is tried sends the head, not drops it", async () => {
    const { db, s, q, calls, logs } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    const plays = [finished(), finished()];
    for (const f of plays) q.played(f);
    let online = false;
    s.answer = async () => { if (!online) throw new Error("offline"); return "ok"; };
    s.known.lb = "running";
    q.pump();
    await tick(450_000);
    expect(calls).toHaveLength(5);
    online = true;
    await tick(5000);
    expect(calls.map((c) => c.params.song.title)).toEqual([...Array(5).fill(plays[0].track.title), plays[1].track.title,
                                                         plays[0].track.title]);
    expect(db.scrobbleTargets()).toEqual([]);
    expect(sent(db, "lb@guest:A")).toBe(2);
    expect(logs.some((l) => l.includes("gave up"))).toBe(false);
  });

  it("when every row fails it is the connection, and nothing is given up", async () => {
    const { db, s, q, calls, logs } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    for (let i = 0; i < 3; i++) q.played(finished());
    s.answer = async () => { throw new Error("offline"); };
    s.known.lb = "running";
    q.pump();
    await tick(2 * DAY);
    const rows = queued(db, "lb@guest:A").sort((a, b) => a.id - b.id);
    expect(rows).toHaveLength(3);
    expect(rows[0].tries).toBeGreaterThan(5);
    expect(rows.slice(1).every((r) => r.tries === 0)).toBe(true);
    expect(logs.some((l) => l.includes("gave up"))).toBe(false);
    expect(calls.length).toBeLessThan(40);
  });

  it("a target turned off after its plays were queued drops them at the next pump", async () => {
    const { db, s, q, calls } = queueRig();
    s.known.lb = "waiting";
    q.played(finished());
    s.scrobblers = { lb: false };
    s.known.lb = "running";
    q.pump();
    await tick(5000);
    expect(calls.map((c) => c.source)).toEqual(["lastfm"]);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("a play the store did not take is queued when it comes again", () => {
    const { db, s, deps } = queueRig();
    s.sources = ["lb"];
    s.known.lb = "waiting";
    let fail = true;
    const q = new ScrobbleQueue({ ...deps, store: Object.assign(Object.create(db) as LibraryDb, {
      enqueueScrobble: (...a: Parameters<LibraryDb["enqueueScrobble"]>) => {
        if (fail) throw new Error("disk full");
        return db.enqueueScrobble(...a);
      } }) });
    const f = finished();
    q.played(f);
    fail = false;
    q.played(f);
    q.played(f);
    expect(queued(db, "lb@guest:A")).toHaveLength(1);
  });

  it("a scrobbler is never told the copy that played", async () => {
    const { s, q, calls } = queueRig();
    s.sources = ["lb", "jellyfin"];
    q.played(finished({ copy: "jellyfin:item1" }));
    q.played(finished({ copy: "soundcloud:sc1" }));
    q.played(finished({ copy: "youtube:v1" }));
    q.liked({ title: "S", artists: ["A"], keys: [], copy: { source: "youtube", id: "v1", media: "both" } }, true, "guest:A");
    await tick(10_000);
    expect(calls).toHaveLength(8);
    for (const c of calls) expect(c.params.song).not.toHaveProperty("copy");
  });

  it("a copy an older build queued is sent without it", async () => {
    const { db, s, q, calls } = queueRig();
    s.sources = ["lb"];
    const song = { title: "S", artists: ["A"], keys: [], copy: { source: "youtube", id: "v1", media: "both" } };
    db.enqueueScrobble("lb@guest:A", "played", JSON.stringify({ song, at: T0 - 1000, seconds: 100 }), T0, 7);
    db.enqueueScrobble("lb@guest:A", "liked", JSON.stringify({ song, on: true }), T0);
    q.pump();
    await tick(5000);
    expect(calls.map((c) => c.params.song)).toEqual([{ title: "S", artists: ["A"], keys: [] },
                                                     { title: "S", artists: ["A"], keys: [] }]);
  });

  it("drop empties a target's queue", () => {
    const { db, s, q } = queueRig();
    s.known.lb = "waiting";
    s.known.lastfm = "waiting";
    q.played(finished());
    q.played(finished());
    q.drop("lb@guest:A");
    expect(db.scrobbleTargets()).toEqual(["lastfm@guest:A"]);
    expect(queued(db, "lastfm@guest:A")).toHaveLength(2);
  });

  it("a play left open across two restarts is sent once to each target", async () => {
    const db = new LibraryDb(":memory:");
    const open = { key: "k-open", track: { id: "a", title: "Open" }, copy: "youtube:a", at: T0 - 300_000, seconds: 130,
                   duration: 200 };
    const session = () => {
      const r = queueRig({ db });
      r.s.known.lastfm = "waiting";
      const rec = new PlayRecord({
        store: db, settings: () => ({ history: true, scrobblers: {} }), profile: () => "guest:A", songOfCopy: () => "song:a",
        finished: (f) => r.q.played(f), added: () => {}, now: () => Date.now(), log: () => {},
        onServer: () => false, privatePage: () => false,
      });
      return { ...r, rec };
    };
    const one = session();
    one.rec.add(open);
    one.q.stop();
    const two = session();
    two.rec.closeLeftovers();
    await tick(2000);
    two.rec.add(open);
    two.q.stop();
    const three = session();
    three.rec.closeLeftovers();
    await tick(2000);
    expect([...two.calls, ...three.calls].map((c) => `${c.source} ${c.params.song.title}`)).toEqual(["lb Open"]);
    expect(queued(db, "lastfm@guest:A")).toHaveLength(1);
  });
});

describe("now playing", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });

  function rig(answer: (source: string) => Promise<boolean> = async () => true) {
    const r = queueRig();
    const told: Array<{ source: string; params: any }> = [];
    r.deps.nowPlaying = (source, params) => { told.push({ source, params }); return answer(source); };
    r.deps.account = (target) => `slot-${target}`;
    return { ...r, told };
  }

  it("a started song goes to each scrobbler that is on, for the profile's account, once and never queued", async () => {
    const { db, q, told, calls } = rig();
    q.playing({ id: "a", title: "Song", duration: 200 }, "guest:A");
    await tick(60_000);
    const song = { title: "Song", artists: ["Artist"], keys: [], duration: 200 };
    expect(told).toEqual([{ source: "lb", params: { song, account: "slot-lb@guest:A" } },
                          { source: "lastfm", params: { song, account: "slot-lastfm@guest:A" } }]);
    expect(calls).toEqual([]);
    expect(db.scrobbleTargets()).toEqual([]);
  });

  it("stations, the builder's Play, a scrobbler turned off, signed out or not running, and a profile with no account get nothing", async () => {
    const { s, q, told, deps } = rig();
    q.playing({ id: "rb:1", title: "Jazz FM", live: true }, "guest:A");
    q.playing({ id: "x", title: "Draft", source: "_try" }, "guest:A");
    s.scrobblers = { lb: false };
    s.known.lastfm = "waiting";
    q.playing({ id: "a", title: "Song" }, "guest:A");
    s.scrobblers = {};
    s.known.lastfm = "running";
    deps.hasAccount = (target) => target !== "lb@guest:A";
    q.playing({ id: "a", title: "Song" }, "guest:A");
    expect(told.map((t) => t.source)).toEqual(["lastfm"]);
  });

  it("a song shorter than the service's minimum is not announced", () => {
    const { s, q, told } = rig();
    s.limits.lastfm = { minSeconds: 31 };
    q.playing({ id: "a", title: "Jingle", duration: 20 }, "guest:A");
    expect(told.map((t) => t.source)).toEqual(["lb"]);
  });

  it("a lookup that names the playing song sends its names again once; one that changes nothing, or names another song, sends none", () => {
    const { q, told, deps } = rig();
    let named = "Song";
    deps.describe = (f) => ({ title: named, artists: ["Artist"], keys: [], ...(f.track.duration ? { duration: f.track.duration as number } : {}) });
    q.playing({ id: "a", title: "Song (Official Video)" }, "guest:A");
    q.corrected("a");
    expect(told).toHaveLength(2);
    named = "Song Proper";
    q.corrected("b");
    expect(told).toHaveLength(2);
    q.corrected("a");
    q.corrected("a");
    expect(told.map((t) => `${t.source} ${t.params.song.title}`)).toEqual(["lb Song", "lastfm Song", "lb Song Proper", "lastfm Song Proper"]);
    q.playing({ id: "b", title: "Other" }, "guest:A");
    named = "Other Proper";
    q.corrected("a");
    expect(told).toHaveLength(6);
  });

  it("a failure is logged once and not tried again", async () => {
    const { q, told, logs } = rig(async (source) => { if (source === "lb") throw new Error("ListenBrainz: HTTP 500"); return true; });
    q.playing({ id: "a", title: "Song" }, "guest:A");
    await tick(6 * 3_600_000);
    expect(told).toHaveLength(2);
    expect(logs.filter((l) => l.includes("now playing"))).toEqual(['[scrobble] lb now playing "Artist - Song" not sent: ListenBrainz: HTTP 500']);
  });
});

describe("following the scrobblers", () => {
  const rig = () => {
    const played: Finished[] = [], told: string[] = [];
    let pumps = 0;
    const follow = followScrobblers({ played: (f) => played.push(f), pump: () => { pumps++; } }, (n) => told.push(n));
    return { follow, played, told, pumps: () => pumps };
  };

  it("plays finished before the plugins load wait for the first change", () => {
    const r = rig();
    const a = finished(), b = finished(), c = finished();
    r.follow.finished(a);
    r.follow.finished(b);
    expect(r.played).toEqual([]);
    r.follow.changed();
    expect(r.played).toEqual([a, b]);
    r.follow.finished(c);
    expect(r.played).toEqual([a, b, c]);
    r.follow.changed();
    expect(r.played).toEqual([a, b, c]);
  });

  it("the windows hear every change after the first", () => {
    const r = rig();
    r.follow.changed();
    expect(r.told).toEqual([]);
    r.follow.changed();
    r.follow.changed();
    expect(r.told).toEqual(["scrobble/changed", "scrobble/changed"]);
  });

  it("every change starts the queue", () => {
    const r = rig();
    r.follow.changed();
    r.follow.changed();
    expect(r.pumps()).toBe(2);
  });
});
