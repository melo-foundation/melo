import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { rmSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { tempDir } from "./test-temp";

const calls: string[] = [];
vi.mock("fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("fs")>();
  return {
    ...fs,
    fsyncSync: (fd: number) => { calls.push("fsync"); return fs.fsyncSync(fd); },
    renameSync: (a: string, b: string) => { calls.push("rename"); return fs.renameSync(a, b); },
  };
});

vi.resetModules();
const { writeFileAtomic, renameReplacing } = await import("./atomic");

describe("durable atomic writes", () => {
  let dir: string;
  beforeEach(() => { dir = tempDir("melo-durable-"); calls.length = 0; });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it("flushes the temp file before it replaces the old one", () => {
    writeFileAtomic(join(dir, "Default.json"), "[]");
    expect(calls.indexOf("fsync")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("fsync")).toBeLessThan(calls.indexOf("rename"));
  });

  it("writes bytes as given", () => {
    const p = join(dir, "blob");
    writeFileAtomic(p, new Uint8Array([0, 1, 2, 255]));
    expect([...readFileSync(p)]).toEqual([0, 1, 2, 255]);
  });

  it.skipIf(process.platform === "win32")("a stale temp file from an earlier crash still ends 0600", () => {
    const p = join(dir, "Default.json");
    const fs = require("fs");
    fs.writeFileSync(join(dir, `.Default.json.${process.pid}.tmp`), "junk", { mode: 0o644 });
    writeFileAtomic(p, "[]");
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(readFileSync(p, "utf8")).toBe("[]");
  });
});

describe("renameReplacing", () => {
  const busy = (code: string) => Object.assign(new Error(code), { code });

  it("retries a held target on Windows", () => {
    let n = 0;
    const rename = vi.fn(() => { if (++n < 3) throw busy("EPERM"); });
    renameReplacing("a", "b", "win32", rename);
    expect(rename).toHaveBeenCalledTimes(3);
  });

  it("gives up on Windows after the retries", () => {
    const rename = vi.fn(() => { throw busy("EBUSY"); });
    expect(() => renameReplacing("a", "b", "win32", rename)).toThrow("EBUSY");
    expect(rename.mock.calls.length).toBeGreaterThan(3);
  });

  it("does not retry elsewhere, or other errors", () => {
    const rename = vi.fn(() => { throw busy("EPERM"); });
    expect(() => renameReplacing("a", "b", "linux", rename)).toThrow("EPERM");
    expect(rename).toHaveBeenCalledTimes(1);
    const missing = vi.fn(() => { throw busy("ENOENT"); });
    expect(() => renameReplacing("a", "b", "win32", missing)).toThrow("ENOENT");
    expect(missing).toHaveBeenCalledTimes(1);
  });
});
