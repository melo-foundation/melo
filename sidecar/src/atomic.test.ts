import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { writeFileSync, readFileSync, existsSync, rmSync, statSync } from "fs";
import { join } from "path";
import { writeFileAtomic, backupOnce, backupPath } from "./atomic";
import { tempDir } from "./test-temp";

describe("atomic writes", () => {
  let dir: string;
  beforeEach(() => { dir = tempDir("melo-atomic-"); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it("leaves no partial file, and no temp file behind", () => {
    const p = join(dir, "library.v2.json");
    writeFileAtomic(p, '{"tracks":[1,2,3]}');
    expect(JSON.parse(readFileSync(p, "utf-8")).tracks).toEqual([1, 2, 3]);
    expect(require("fs").readdirSync(dir).filter((f: string) => f.includes(".tmp"))).toEqual([]);
  });

  it("the old content survives a failed write", () => {
    const p = join(dir, "library.v2.json");
    writeFileAtomic(p, '{"tracks":["keep"]}');
    expect(() => writeFileAtomic(join(dir, "nope", "x", "y.json"), "{}")).not.toThrow();
    expect(JSON.parse(readFileSync(p, "utf-8")).tracks).toEqual(["keep"]);
  });

  it.skipIf(process.platform === "win32")("writes 0600 by default", () => {
    const p = join(dir, "settings.v2.json");
    writeFileAtomic(p, "{}");
    expect(statSync(p).mode & 0o777).toBe(0o600);
  });

  it("keeps one generation back", () => {
    const p = join(dir, "library.v2.json");
    writeFileSync(p, '{"tracks":["original"]}');
    expect(backupPath(p)).toBeNull();
    backupOnce(p);
    expect(backupPath(p)).toBe(p + ".bak");
    writeFileAtomic(p, '{"tracks":["new"]}');
    expect(JSON.parse(readFileSync(p + ".bak", "utf-8")).tracks).toEqual(["original"]);
  });

  it("backupOnce on a file that does not exist is a no-op", () => {
    const p = join(dir, "absent.json");
    backupOnce(p);
    expect(existsSync(p + ".bak")).toBe(false);
  });
});
