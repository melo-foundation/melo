import { mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, sep } from "path";

const made = new Set<string>();

export function tempDir(prefix = "melo-test-"): string {
  const base = join(tmpdir(), "tests");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, prefix));
  made.add(dir);
  return dir;
}

function openPaths(): string[] {
  if (process.platform !== "linux") return [];
  const out: string[] = [];
  for (const fd of readdirSync("/proc/self/fd")) {
    try { out.push(readlinkSync(`/proc/self/fd/${fd}`)); } catch { }
  }
  return out;
}

export function removeTempDirs(): void {
  const open = openPaths();
  for (const dir of made) {
    if (open.some((p) => p.startsWith(dir + sep))) continue;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { }
  }
  made.clear();
}
