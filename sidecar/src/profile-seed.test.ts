import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { setEnv } from "./env";
import * as gc from "./guest-cookies";
import * as wt from "./watchtime";
import {
  SeedQueue, seedTracks, freeName, createSeedProfile, ACTIVE_PROFILE, CONCURRENCY, WATCH_S, UNKNOWN_LENGTH_S,
  type SeedDeps, type SeedProgress,
} from "./profile-seed";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `vid${String(i).padStart(8, "0")}`);

function fakeNet(over: Partial<SeedDeps> = {}) {
  const calls: string[] = [];
  const progress: SeedProgress[] = [];
  let inFlight = 0, maxInFlight = 0;
  const deps: SeedDeps = {
    playback: async (v, _d, p) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      calls.push(`playback ${v} ${p}`);
      return "cpn-" + v;
    },
    tracked: () => true,
    delayplay: async (v, c, _d, p) => { calls.push(`delayplay ${v} ${c} ${p}`); },
    watchtime: async (v, c, s, e, _d, p) => { calls.push(`watchtime ${v} ${c} ${s}-${e} ${p}`); },
    next: async (v, p) => { calls.push(`next ${v} ${p}`); },
    activeProfile: () => "Default",
    progress: (p) => progress.push({ ...p }),
    ...over,
  };
  return { deps, calls, progress, max: () => maxInFlight };
}

describe("seedTracks", () => {
  it("keeps YouTube ids once, in order, with a length", () => {
    expect(seedTracks([
      { id: "aaaaaaaaaaa", duration: 200.4 },
      { id: "local-123" },
      { id: "local-9", youtubeId: "bbbbbbbbbbb", duration: 0 },
      { id: "aaaaaaaaaaa", duration: 10 },
      { id: 42 } as any,
    ])).toEqual([{ id: "aaaaaaaaaaa", duration: 200 }, { id: "bbbbbbbbbbb", duration: UNKNOWN_LENGTH_S }]);
  });
});

describe("freeName", () => {
  it("numbers a taken name, in any case", () => {
    expect(freeName("Jazz", ["Default"])).toBe("Jazz");
    expect(freeName("Jazz", ["jazz", "Jazz 2"])).toBe("Jazz 3");
  });
  it("stays within 64 characters", () => {
    const long = "x".repeat(64);
    expect([...freeName(long, [long])].length).toBe(64);
  });
});

describe("SeedQueue", () => {
  it("sends playback, delayplay, 30 s of watchtime and /next per track, under the new profile", async () => {
    const n = fakeNet();
    const q = new SeedQueue(n.deps);
    const end = await q.run("Jazz", [{ id: "aaaaaaaaaaa", duration: 200 }, { id: "bbbbbbbbbbb", duration: 12 }]);
    expect(n.calls).toContain("playback aaaaaaaaaaa Jazz");
    expect(n.calls).toContain("delayplay aaaaaaaaaaa cpn-aaaaaaaaaaa Jazz");
    expect(n.calls).toContain(`watchtime aaaaaaaaaaa cpn-aaaaaaaaaaa 0-${WATCH_S} Jazz`);
    expect(n.calls).toContain("watchtime bbbbbbbbbbb cpn-bbbbbbbbbbb 0-12 Jazz");
    expect(n.calls).toContain("next bbbbbbbbbbb Jazz");
    const per = n.calls.filter((c) => c.includes("aaaaaaaaaaa")).map((c) => c.split(" ")[0]);
    expect(per).toEqual(["playback", "delayplay", "watchtime", "next"]);
    expect(end).toEqual({ profile: "Jazz", done: 2, failed: 0, total: 2, state: "done" });
    expect(q.list()).toEqual([]);
  });

  it("runs three at a time and counts each batch", async () => {
    const n = fakeNet();
    await new SeedQueue(n.deps).run("Jazz", seedTracks(ids(7).map((id) => ({ id }))));
    expect(n.max()).toBe(CONCURRENCY);
    expect(n.progress.map((p) => `${p.done} of ${p.total} ${p.state}`))
      .toEqual(["0 of 7 seeding", "3 of 7 seeding", "6 of 7 seeding", "7 of 7 seeding", "7 of 7 done"]);
  });

  it("refuses the profile in use", async () => {
    const n = fakeNet({ activeProfile: () => "Jazz" });
    await expect(new SeedQueue(n.deps).run("Jazz", [{ id: "aaaaaaaaaaa", duration: 1 }])).rejects.toThrow(ACTIVE_PROFILE);
    expect(n.calls).toEqual([]);
  });

  it("stops when the profile becomes the one in use", async () => {
    let active = "Default";
    const n = fakeNet({ activeProfile: () => active });
    const q = new SeedQueue({ ...n.deps, progress: (p) => { n.progress.push(p); if (p.done === 3) active = "Jazz"; } });
    const end = await q.run("Jazz", seedTracks(ids(9).map((id) => ({ id }))));
    expect(end.state).toBe("stopped");
    expect(end.done).toBe(3);
  });

  it("counts a track without tracking URLs as failed and goes on", async () => {
    const n = fakeNet({ tracked: (cpn) => !cpn.endsWith("aaaaaaaaaaa") });
    const end = await new SeedQueue(n.deps).run("Jazz", [{ id: "aaaaaaaaaaa", duration: 9 }, { id: "bbbbbbbbbbb", duration: 9 }]);
    expect(end).toMatchObject({ done: 2, failed: 1, state: "done" });
    expect(n.calls.some((c) => c.startsWith("delayplay aaaaaaaaaaa"))).toBe(false);
  });

  it("a thrown report fails only its track", async () => {
    const n = fakeNet({ next: async (v) => { if (v === "bbbbbbbbbbb") throw new Error("net"); } });
    const end = await new SeedQueue(n.deps).run("Jazz", [{ id: "aaaaaaaaaaa", duration: 9 }, { id: "bbbbbbbbbbb", duration: 9 }]);
    expect(end).toMatchObject({ done: 2, failed: 1 });
  });

  it("follows a rename and stops on a delete", async () => {
    const n = fakeNet();
    const q = new SeedQueue({ ...n.deps, progress: (p) => {
      n.progress.push({ ...p });
      if (p.done === 3 && p.profile === "Jazz") q.renamed("Jazz", "Bop");
      if (p.done === 6) q.drop("Bop");
    } });
    const end = await q.run("Jazz", seedTracks(ids(12).map((id) => ({ id }))));
    expect(n.calls.filter((c) => c.startsWith("playback")).slice(3).every((c) => c.endsWith(" Bop"))).toBe(true);
    expect(end).toMatchObject({ profile: "Jazz", done: 6, state: "stopped" });
    expect(q.has("Bop")).toBe(false);
  });

  it("will not make one profile twice at once", async () => {
    const n = fakeNet();
    const q = new SeedQueue(n.deps);
    const first = q.run("Jazz", [{ id: "aaaaaaaaaaa", duration: 1 }]);
    await expect(q.run("Jazz", [{ id: "bbbbbbbbbbb", duration: 1 }])).rejects.toThrow(/already/);
    await first;
  });
});

describe("making the profile", () => {
  const dir = mkdtempSync(join(tmpdir(), "melo-seed-"));
  const realFetch = globalThis.fetch;
  const sent: string[] = [];
  beforeAll(() => {
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    (globalThis as any).fetch = async (url: string) => {
      sent.push(url);
      return new Response("x", { headers: [["set-cookie", "VISITOR_INFO1_LIVE=VI_NEW; Domain=.youtube.com; Path=/"]] });
    };
  });
  afterAll(() => { globalThis.fetch = realFetch; rmSync(dir, { recursive: true, force: true }); });

  it("is a fresh guest named after the list, numbered when taken", async () => {
    const deps = { profiles: gc.listProfiles, create: gc.createProfile, sanitize: gc.sanitizeProfileName };
    expect(await createSeedProfile("Essential Jazz: Vol/1", deps)).toBe("Essential Jazz - Vol - 1");
    expect(await createSeedProfile("Essential Jazz: Vol/1", deps)).toBe("Essential Jazz - Vol - 1 2");
    expect(await createSeedProfile("", deps)).toBe("Playlist");
    const file = join(dir, "guest-cookies", "Essential Jazz - Vol - 1.json");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf-8")).toContain("VI_NEW");
    expect(sent.every((u) => u === "https://www.youtube.com")).toBe(true);
  });

  it("reports a play as tracked only when the watch page had tracking URLs", () => {
    expect(wt.tracked("no-such-cpn")).toBe(false);
  });
});
