import { describe, it, expect, vi, afterEach } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { printOf } from "./fingerprint";
import { fpcalc } from "../acoustid";

const FPCALC = process.env.MELO_TEST_FPCALC || fileURLToPath(new URL("../../../vendor/ffmpeg/bin/fpcalc", import.meta.url));
const HEAD = join(__dirname, "fixtures", "fmp4-head.m4a");

afterEach(() => { vi.restoreAllMocks(); delete process.env.MELO_FPCALC; });

describe.skipIf(!existsSync(FPCALC))("a head cut inside an fMP4 fragment", () => {
  it("is printed from what was read", async () => {
    process.env.MELO_FPCALC = FPCALC;
    const p = await printOf(HEAD);
    expect(p).not.toBeNull();
    expect(p).not.toBe("missing");
    if (!p || p === "missing") return;
    expect(p.raw.length).toBeGreaterThan(50);
    expect(p.compressed).toMatch(/^AQAA/);
  });

  it("logs fpcalc's reason when it fails", async () => {
    process.env.MELO_FPCALC = FPCALC;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await fpcalc(["-json", "-raw", HEAD])).toBeNull();
    expect(log.mock.calls.flat().join("\n")).toMatch(/\[fpcalc\] no fingerprint \(.*: Error reading from the audio source \(Invalid data/);
  });
});
