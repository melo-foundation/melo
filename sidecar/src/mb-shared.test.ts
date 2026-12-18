import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claimTurn, noteRequest, readShared, sharedFile, sharedHold } from "./mb-shared";
import { tempDir } from "./test-temp";

const fileIn = () => join(tempDir("mb-shared-"), "mb.json");

describe("MusicBrainz's pace shared between melos", () => {
  it("lives in XDG_RUNTIME_DIR, another file by MELO_MB_SHARED, none when off", () => {
    expect(sharedFile({ XDG_RUNTIME_DIR: "/run/user/7" })).toBe(join("/run/user/7", "melo-musicbrainz.json"));
    expect(sharedFile({ MELO_MB_SHARED: "/x/y.json" })).toBe("/x/y.json");
    expect(sharedFile({ MELO_MB_SHARED: "off" })).toBeNull();
  });

  it("a turn waits for another live process's last request, then is written down", () => {
    const f = fileIn(), t = 1_000_000;
    writeFileSync(f, JSON.stringify({ pids: { [process.ppid]: { at: t - 300, who: "melo" } }, until: 0 }));
    expect(claimTurn(1100, "fuzz", f, () => t)).toBe(800);
    expect(claimTurn(1100, "fuzz", f, () => t + 800)).toBe(0);
    expect(readShared(f, t + 800).pids[process.pid]).toEqual({ at: t + 800, who: "fuzz", n: 1 });
    expect(claimTurn(1100, "fuzz", f, () => t + 900)).toBe(0);
  });

  it("a dead process's entry and an old one are dropped", () => {
    const f = fileIn(), t = Date.now();
    writeFileSync(f, JSON.stringify({ pids: { 2147483646: { at: t, who: "melo" }, [process.ppid]: { at: t - 11 * 60_000, who: "melo" } }, until: 0 }));
    expect(claimTurn(1100, "melo", f, () => t)).toBe(0);
    expect(Object.keys(readShared(f, t).pids)).toEqual([String(process.pid)]);
  });

  it("a refusal anywhere holds every process; a later hold never shortens it", () => {
    const f = fileIn(), t = Date.now();
    sharedHold(t + 20_000, f);
    sharedHold(t + 5_000, f);
    expect(readShared(f).until).toBe(t + 20_000);
    expect(claimTurn(1100, "melo", f, () => t)).toBe(20_000);
  });

  it("a torn file starts over", () => {
    const f = fileIn();
    writeFileSync(f, "{\"pids\":");
    expect(claimTurn(1100, "melo", f)).toBe(0);
    expect(JSON.parse(readFileSync(f, "utf8")).pids[process.pid].who).toBe("melo");
  });

  it("a background user yields to the others: it waits its yield after their requests, only the pace after its kind's", () => {
    const f = fileIn(), t = Date.now();
    noteRequest(process.ppid, "live", t - 500, f);
    expect(claimTurn(1100, "fuzz", f, () => t, 3000)).toBe(2500);
    expect(claimTurn(1100, "melo", f, () => t, 0)).toBe(600);
    writeFileSync(f, JSON.stringify({ pids: { [process.ppid]: { at: t - 500, who: "fuzz" } }, until: 0 }));
    expect(claimTurn(1100, "fuzz", f, () => t, 3000)).toBe(600);
  });

  it("a request seen from outside never moves its owner's last start back", () => {
    const f = fileIn(), t = Date.now();
    noteRequest(process.ppid, "live", t, f);
    noteRequest(process.ppid, "live", t - 5000, f);
    expect(readShared(f).pids[process.ppid]).toEqual({ at: t, who: "live", n: 1 });
  });
});
