import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, rmSync } from "fs";
import { join } from "path";
import { ensureDir } from "./atomic";
import { tempDir } from "./test-temp";

const boxedMkdir = (p: string, o: { recursive: true; mode: number }) => {
  if (existsSync(p)) throw Object.assign(new Error(`EPERM: operation not permitted, mkdir '${p}'`), { code: "EPERM" });
  return mkdirSync(p, o);
};

describe("a plugin's data folder in its box", () => {
  let dir: string;
  beforeEach(() => { dir = tempDir("melo-atomic-box-"); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it("an existing folder is not made again", () => {
    const data = join(dir, "plugin-data", "soundcloud");
    mkdirSync(data, { recursive: true });
    expect(() => ensureDir(data, boxedMkdir)).not.toThrow();
  });

  it("a missing folder is made", () => {
    const data = join(dir, "a", "b");
    ensureDir(data, boxedMkdir);
    expect(existsSync(data)).toBe(true);
  });
});
