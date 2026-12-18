import { describe, it, expect, beforeEach } from "vitest";
import { LookupQueue, PLAYED_KEPT, type AutoLookupDeps } from "./auto-lookup";
import type { LibraryTrack } from "../library";
import { Skips } from "./skips";

const SOURCES = ["ytmusic", "musicbrainz", "deezer", "acoustid"];
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: `T ${id}`, channel: "C", duration: 200, thumbnail: "", downloaded: false, addedAt: 0, ...extra });

describe("Look up, whoever asks", () => {
  let tracks: Map<string, LibraryTrack>, outside: Map<string, LibraryTrack>, last: Map<string, { found?: number }>, requests: Record<string, number>;
  let ran: string[], busy: boolean, on: boolean, clock: number, wait: Promise<void> | undefined;
  const deps = (): AutoLookupDeps<string> => ({
    enabled: () => on, track: (id) => tracks.get(id), outside: (r) => outside.get(r.id), songOf: (x) => x.songId || `song:${x.id}`,
    last: (x) => last.get(x.songId || `song:${x.id}`) ?? {},
    run: async (x) => {
      ran.push(x.id);
      if (wait) await wait;
      for (const s of SOURCES) requests[s] = (requests[s] ?? 0) + 1;
      last.set(x.songId || `song:${x.id}`, { found: clock });
      return "found";
    },
    busy: () => busy,
    now: () => clock, sleep: async (ms) => { clock += ms; if (clock > 1_000_000_000) busy = false; await new Promise((ok) => setImmediate(ok)); },
    log: () => {},
  });
  beforeEach(() => {
    tracks = new Map(["a", "b", "c"].map((id) => [id, t(id)]));
    outside = new Map();
    last = new Map(); requests = {}; ran = []; busy = false; on = true; clock = 1_000_000; wait = undefined;
  });

  it("two asks for one song at once are one lookup", async () => {
    let go!: () => void;
    wait = new Promise((ok) => { go = ok; });
    tracks.set("b2", t("b2", { songId: "song:b" }));
    tracks.set("b", t("b", { songId: "song:b" }));
    const L = new LookupQueue(deps());
    const one = L.lookUp(tracks.get("b")!), two = L.lookUp(tracks.get("b2")!);
    go();
    expect(await one).toBe("found");
    expect(await two).toBe("found");
    expect(ran).toEqual(["b"]);
  });

  it("an added song is looked up at once while Look up songs automatically is on, and not once it was looked up", async () => {
    const L = new LookupQueue(deps());
    await L.added("a");
    expect(ran).toEqual(["a"]);
    expect(L.added("a")).toBeUndefined();
    on = false;
    expect(L.added("b")).toBeUndefined();
    expect(L.added("gone")).toBeUndefined();
    tracks.set("radio", t("radio", { live: true }));
    on = true;
    expect(L.added("radio")).toBeUndefined();
    expect(ran).toEqual(["a"]);
  });

  it("a played song waits for an idle melo and is looked up newest played first", async () => {
    busy = true;
    const L = new LookupQueue(deps());
    L.play("a");
    L.play("b");
    L.play("missing");
    expect(ran).toEqual([]);
    expect(L.working()).toBe(true);
    busy = false;
    await L.whenIdle();
    expect(L.working()).toBe(false);
    expect(ran).toEqual(["b", "a"]);
    L.play("a");
    await L.whenIdle();
    expect(ran).toEqual(["b", "a"]);
  });

  it("keeps the newest played songs only, and nothing while Look up songs automatically is off", async () => {
    for (let i = 0; i < PLAYED_KEPT + 5; i++) tracks.set(`p${i}`, t(`p${i}`));
    busy = true;
    const L = new LookupQueue(deps());
    on = false;
    L.play("a");
    on = true;
    for (let i = 0; i < PLAYED_KEPT + 5; i++) L.play(`p${i}`);
    busy = false;
    await L.whenIdle();
    expect(ran).toHaveLength(PLAYED_KEPT);
    expect(ran[0]).toBe(`p${PLAYED_KEPT + 4}`);
    expect(ran).not.toContain("a");
  });

  it("skipping through 10 songs in a few seconds stops each skipped song's lookup and leaves no more than two", async () => {
    for (let i = 0; i < 10; i++) tracks.set(`p${i}`, t(`p${i}`));
    const skips = new Skips(() => clock);
    let flying = 0, most = 0, release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    const stopped: string[] = [], done: string[] = [];
    const L = new LookupQueue({
      ...deps(), stop: (id) => skips.signal(id),
      run: async (x, signal) => {
        flying++; most = Math.max(most, flying);
        try {
          await Promise.race([gate, new Promise<void>((ok) => signal?.addEventListener("abort", () => ok()))]);
          if (signal?.aborted) { stopped.push(x.id); return "stopped"; }
          done.push(x.id);
          return "found";
        } finally { flying--; }
      },
    });
    for (let i = 0; i < 10; i++) {
      L.skip(skips.played(`p${i}`));
      L.play(`p${i}`);
      clock += 300;
      for (let k = 0; k < 5; k++) await new Promise((ok) => setImmediate(ok));
      expect(flying).toBeLessThanOrEqual(2);
    }
    release();
    await L.whenIdle();
    expect(most).toBeLessThanOrEqual(2);
    expect(flying).toBe(0);
    expect(done).toEqual(["p9"]);
    expect(stopped.every((id) => id !== "p9")).toBe(true);
  });

  it("the playing song's lookup never waits behind the one before it, nor a busy melo for long", async () => {
    let release!: () => void;
    const slow = new Promise<void>((ok) => { release = ok; });
    const started: string[] = [];
    const L = new LookupQueue({ ...deps(), run: async (x) => { started.push(x.id); if (x.id === "a") await slow; return "found"; } });
    L.play("a");
    for (let k = 0; k < 5; k++) await new Promise((ok) => setImmediate(ok));
    expect(started).toEqual(["a"]);
    busy = true;
    L.play("b");
    for (let k = 0; k < 60; k++) await new Promise((ok) => setImmediate(ok));
    expect(started).toEqual(["a", "b"]);
    release();
    busy = false;
    await L.whenIdle();
  });

  it("a song added, then played, then scanned asks each source once", async () => {
    const L = new LookupQueue(deps());
    await L.added("a");
    L.play("a");
    await L.whenIdle();
    for (const id of ["a"]) { const x = tracks.get(id)!; if (L.due(x)) await L.lookUp(x); }
    expect(requests).toEqual({ ytmusic: 1, musicbrainz: 1, deezer: 1, acoustid: 1 });
  });
  it("a song played outside the Library is looked up too, its song found once melo is idle; never a station", async () => {
    busy = true;
    const L = new LookupQueue(deps());
    L.play("x", { id: "x", title: "T x", channel: "C" });
    L.play("live", { id: "live", title: "Radio", channel: "C", live: true });
    outside.set("x", t("x", { songId: "song:x" }));
    outside.set("live", t("live", { songId: "song:live" }));
    busy = false;
    await L.whenIdle();
    expect(ran).toEqual(["x"]);
    L.play("x", { id: "x", title: "T x", channel: "C" });
    await L.whenIdle();
    tracks.set("x", t("x", { songId: "song:x" }));
    expect(L.added("x")).toBeUndefined();
    expect(ran).toEqual(["x"]);
  });
});
