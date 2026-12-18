import { afterEach, describe, expect, it } from "vitest";
import { execFile } from "child_process";
import { chmodSync, existsSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { promisify } from "util";
import { tempDir } from "../test-temp";

const run = promisify(execFile);
const script = join(__dirname, "..", "..", "..", "scripts", "fpcompare.mjs");
const RUNNABLE = existsSync(script) && process.platform !== "win32";

describe.skipIf(!RUNNABLE)("scripts/fpcompare.mjs", () => {
  let dir = "";
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

  const fake = (frames: number) => {
    dir = tempDir("melo-fpcompare-");
    const bin = join(dir, "fpcalc");
    const raw = Array.from({ length: frames }, (_, i) => (i * 2654435761) >>> 0);
    writeFileSync(bin, `#!/bin/sh
case "$*" in *-raw*) echo '${JSON.stringify({ duration: 200, fingerprint: raw })}' ;; *) echo '{"duration":200,"fingerprint":"AQAA"}' ;; esac
`);
    chmodSync(bin, 0o755);
    return bin;
  };

  it("says a pair too short to overlap was not compared", async () => {
    const { stdout } = await run(process.execPath, [script, "a.mp3", "b.mp3"], { env: { ...process.env, MELO_FPCALC: fake(100) } });
    expect(stdout.trim()).toBe("not compared: under 240 frames in common verdict unsure");
  }, 20_000);

  it("gives the similarity of a pair it compared", async () => {
    const { stdout } = await run(process.execPath, [script, "a.mp3", "b.mp3"], { env: { ...process.env, MELO_FPCALC: fake(400) } });
    expect(stdout.trim()).toBe("similarity 1.0000 offset 0 verdict same");
  }, 20_000);
});
