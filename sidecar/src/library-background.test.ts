import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "fs";
import { basename, join } from "path";

const measure = vi.hoisted(() => vi.fn());
vi.mock("./file-tags", async (orig) => ({ ...(await orig<typeof import("./file-tags")>()), measureLoudness: measure,
                                         writeFileTags: async () => null }));

import { setEnv } from "./env";
import * as lib from "./library";
import type { FilePrints, LibraryTrack } from "./library";
import { tempDir } from "./test-temp";

const OPUS = { codec: "opus", bitrate: 133, sampleRate: 48000, channels: 2, lossless: false, estimated: false };
const t = (id: string, addedAt: number): LibraryTrack =>
  ({ id, title: id, channel: "A", duration: 200, thumbnail: "", downloaded: true, fileName: `${id}.opus`, addedAt, fileQuality: { ...OPUS } });

describe("the background passes", () => {
  let ran: string[] = [];
  let running = 0, most = 0;
  const run = async (name: string) => {
    ran.push(name);
    most = Math.max(most, ++running);
    await new Promise((ok) => setTimeout(ok, 100));
    running--;
  };
  const files = (): FilePrints => ({
    print: async (x) => {
      await run(`print:${x.id}`);
      lib.songStore().putPrint(`downloaded:${x.id}`, { duration: 1, raw: [1], compressed: "x" }, 1);
      return "done";
    },
    lookup: async () => "skipped", lookups: () => false, busy: () => false,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    ran = []; running = 0; most = 0;
    measure.mockReset();
    measure.mockImplementation(async (file: string) => { await run(`levels:${basename(file, ".opus")}`); return { loudness: -9, peak: 0.9 }; });
    const dir = tempDir("melo-bg-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    lib.initLibrary(join(dir, "dl"));
    mkdirSync(join(dir, "dl"), { recursive: true });
    for (const id of ["a", "b", "c"]) writeFileSync(join(dir, "dl", `${id}.opus`), "x");
    lib.setLibraryForTest({ tracks: [t("a", 1), t("b", 2), t("c", 3)], playlists: [] });
  });
  afterEach(() => {
    lib.closeLibrary();
    vi.useRealTimers();
  });

  it("take turns, one file at a time, neither starving the other", async () => {
    lib.startLevelsPass(() => false);
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(most).toBe(1);
    expect(ran.filter((r) => r.startsWith("levels:")).sort()).toEqual(["levels:a", "levels:b", "levels:c"]);
    expect(ran.filter((r) => r.startsWith("print:")).sort()).toEqual(["print:a", "print:b", "print:c"]);
    for (let i = 1; i < 6; i++) expect(ran[i].split(":")[0], ran.join(" ")).not.toBe(ran[i - 1].split(":")[0]);
  });

  it("one play request holds both", async () => {
    lib.holdBackground(5000);
    lib.startLevelsPass(() => false);
    lib.startPrints(files());
    await vi.advanceTimersByTimeAsync(4500);
    expect(ran).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ran.length).toBe(1);
  });

  it("a busy app holds each pass", async () => {
    let busy = true;
    lib.startLevelsPass(() => busy);
    lib.startPrints({ ...files(), busy: () => busy });
    await vi.advanceTimersByTimeAsync(5000);
    expect(ran).toEqual([]);
    busy = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ran.length).toBeGreaterThanOrEqual(2);
  });
});
