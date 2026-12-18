import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as lib from "./library";
import type { FilePrints, LibraryTrack } from "./library";

const t = (id: string, addedAt: number, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "A", duration: 200, thumbnail: "", downloaded: true, fileName: `${id}.opus`, addedAt, ...extra });

describe("the fingerprint pass", () => {
  let ran: string[] = [];
  let running = 0, most = 0;
  let busy = false;
  let answer: Awaited<ReturnType<FilePrints["print"]>> = "done";
  let lookups = false;
  const job = (kind: string) => async (x: LibraryTrack) => {
    ran.push(kind === "print" ? x.id : `${kind}:${x.id}`);
    most = Math.max(most, ++running);
    await new Promise((ok) => setTimeout(ok, 100));
    running--;
    if (answer === "done" && kind === "print") lib.songStore().putPrint(`downloaded:${x.id}`, { duration: 1, raw: [1], compressed: "x" }, 1);
    if (answer === "done" && kind === "lookup") lib.songStore().noteCheck(`downloaded:${x.id}`, "acoustid", false, 1);
    return answer;
  };
  const files = (): FilePrints => ({ print: job("print"), lookup: job("lookup"), lookups: () => lookups, busy: () => busy });

  beforeEach(() => {
    vi.useFakeTimers();
    ran = []; running = 0; most = 0; busy = false; answer = "done"; lookups = false;
    lib.setLibraryForTest({ tracks: [t("old", 1), t("new", 3), t("done", 2), t("streamed", 4, { downloaded: false, fileName: undefined })],
                            playlists: [] });
    lib.songStore().putPrint("downloaded:done", { duration: 1, raw: [1], compressed: "x" }, 1);
  });
  afterEach(() => {
    lib.closeLibrary();
    vi.useRealTimers();
  });

  it("prints unprinted files newest first, one at a time, 2 s apart", async () => {
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(150);
    expect(ran).toEqual(["new"]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(ran).toEqual(["new"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ran).toEqual(["new", "old"]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ran).toEqual(["new", "old"]);
    expect(most).toBe(1);
  });

  it("waits while busy and while a play starts", async () => {
    busy = true;
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(5000);
    expect(ran).toEqual([]);
    busy = false;
    lib.holdBackground();
    await vi.advanceTimersByTimeAsync(4000);
    expect(ran).toEqual([]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(ran).toEqual(["new"]);
  });

  it("a failed file waits for the next launch; no fpcalc ends the pass", async () => {
    answer = "failed";
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ran).toEqual(["new", "old"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ran).toEqual(["new", "old"]);

    lib.closeLibrary();
    lib.setLibraryForTest({ tracks: [t("a", 2), t("b", 1)], playlists: [] });
    ran = [];
    answer = "missing";
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ran).toEqual(["a"]);
  });

  it("a print never looked up is looked up at launch, and again when the key changes", async () => {
    lookups = true;
    lib.songStore().putPrint("downloaded:old", { duration: 1, raw: [1], compressed: "x" }, 1);
    lib.songStore().noteCheck("downloaded:done", "acoustid", false, 1);
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["new", "lookup:old"]);

    lib.closeLibrary();
    lib.setLibraryForTest({ tracks: [t("a", 2), t("b", 1)], playlists: [] });
    lookups = false;
    ran = [];
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["a", "b"]);
    lookups = true;
    ran = [];
    lib.resweepPrints();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["lookup:a", "lookup:b"]);
    ran = [];
    lib.resweepPrints();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual([]);
  });

  it("a file AcoustID answered under older rules, naming no recording, is looked up again while the files say so", async () => {
    lookups = true;
    for (const id of ["old", "done"]) {
      lib.songStore().putPrint(`downloaded:${id}`, { duration: 1, raw: [1], compressed: "x" }, 1);
      lib.songStore().noteCheck(`downloaded:${id}`, "acoustid", true, 1);
    }
    lib.songStore().addKey("song:old", { kind: "acoustid", value: "9ff43b6a-4f16-427c-93c2-92307ca505e0", how: "sound", copy: "downloaded:old" });
    lib.songStore().noteCheck("downloaded:done", "acoustid", true, 1, 9);
    const stale = new Set(["downloaded:old"]);
    lib.startPrints({ ...files(), stale: (copy) => stale.delete(copy) });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["new", "lookup:old"]);
    ran = [];
    lib.resweepPrints();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["lookup:new"]);
  });

  it("queued lookups are dropped once lookups cannot run", async () => {
    lookups = true;
    for (const id of ["old", "new"]) lib.songStore().putPrint(`downloaded:${id}`, { duration: 1, raw: [1], compressed: "x" }, 1);
    lib.closeLibrary();
    lib.setLibraryForTest({ tracks: [t("a", 4), t("b", 3), t("c", 2), t("d", 1)], playlists: [] });
    for (const id of ["a", "b", "c"]) lib.songStore().putPrint(`downloaded:${id}`, { duration: 1, raw: [1], compressed: "x" }, 1);
    answer = "failed";
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(150);
    expect(ran).toEqual(["lookup:a"]);
    lookups = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["lookup:a", "d"]);
    lookups = true;
    ran = [];
    lib.resweepPrints();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["lookup:a", "lookup:b", "lookup:c"]);
  });

  it("a file that failed is not printed again by a resweep", async () => {
    answer = "failed";
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual(["new", "old"]);
    ran = [];
    lib.resweepPrints();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ran).toEqual([]);
  });

  it("closing the library ends the pass", async () => {
    busy = true;
    lib.startPrints(files());
    lib.closeLibrary();
    busy = false;
    lib.setLibraryForTest({ tracks: [t("a", 1)], playlists: [] });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ran).toEqual([]);
  });
});
