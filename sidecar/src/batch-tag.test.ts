import { describe, it, expect, vi, beforeEach } from "vitest";

const tracks = [1, 2, 3].map((n) => ({ id: `t${n}`, title: `T${n}`, channel: "C", duration: 100, thumbnail: "", downloaded: false, addedAt: 0 }));
vi.mock("./library", () => ({ getLibrary: () => ({ tracks, playlists: [] }) }));
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ cookieSource: "guest", browser: "", cookieProfile: "t" }),
}));

import { startBatch, stopBatch, batchState, __batchRunForTest } from "./batch-tag";
import { lookupYoutubeMusic, __setWatchInfoForTest, __setLibraryPaceForTest, setLibraryPace } from "./metadata";

const S = {} as any;
let sent: [string, any][];
beforeEach(() => { sent = []; });
const notify = (m: string, p: any) => { sent.push([m, p]); };

describe("Auto-tag library run", () => {
  it("tags every track in the background and reports progress and the end", async () => {
    const tag = vi.fn(async (t: any) => t.id !== "t2");
    expect(startBatch("api+heuristic", S, notify, tag)).toBe(true);
    expect(batchState()).toMatchObject({ running: true, total: 3 });
    expect(startBatch("api+heuristic", S, notify, tag)).toBe(false);   // one run at a time
    await __batchRunForTest();
    expect(tag).toHaveBeenCalledTimes(3);
    expect(sent.filter(([m]) => m === "metadata/batchProgress").map(([, p]) => p.done)).toEqual([1, 2, 3]);
    expect(sent.at(-1)).toEqual(["metadata/batchDone", { running: false, mode: "api+heuristic", done: 3, total: 3, tagged: 2, stopped: false }]);
  });

  it("stops after the track in hand", async () => {
    const tag = vi.fn(async () => { stopBatch(); return true; });
    startBatch("api+heuristic", S, notify, tag);
    await __batchRunForTest();
    expect(tag).toHaveBeenCalledTimes(1);
    expect(sent.at(-1)![1]).toMatchObject({ done: 1, stopped: true });
  });
});

describe("YouTube Music pace", () => {
  it("spaces a library run's requests and leaves a single track's alone", async () => {
    const at: number[] = [];
    __setWatchInfoForTest(async () => { at.push(Date.now()); return null; });
    __setLibraryPaceForTest(400);
    for (const id of ["aaaaaaaaaa1", "aaaaaaaaaa2", "aaaaaaaaaa3"]) await lookupYoutubeMusic(id);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(390);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(390);
    setLibraryPace(false);
    at.length = 0;
    for (const id of ["aaaaaaaaaa4", "aaaaaaaaaa5"]) await lookupYoutubeMusic(id);
    expect(at[1] - at[0]).toBeLessThan(390);
  });
});
