import { writeFileSync, renameSync, existsSync, copyFileSync, unlinkSync, mkdirSync, openSync, closeSync,
         fsyncSync, statSync } from "fs";
import { dirname, basename, join } from "path";

export function ensureDir(dir: string, mkdir: (dir: string, o: { recursive: true; mode: number }) => unknown = mkdirSync): void {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) mkdir(dir, { recursive: true, mode: 0o700 });
}

export function writeFileAtomic(path: string, data: string | Uint8Array, mode = 0o600): void {
  ensureDir(dirname(path));
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    try { unlinkSync(tmp); } catch { }
    const fd = openSync(tmp, "wx", mode);
    try {
      writeFileSync(fd, data);
      flush(fd);
    } finally {
      closeSync(fd);
    }
    renameReplacing(tmp, path);
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { }
    throw e;
  }
  syncDir(dirname(path));
}

function flush(fd: number): void {
  try { fsyncSync(fd); }
  catch (e) { if ((e as { code?: string })?.code !== "ERR_ACCESS_DENIED") throw e; }
}

function syncDir(dir: string): void {
  if (process.platform === "win32") return;
  let fd = -1;
  try { fd = openSync(dir, "r"); fsyncSync(fd); } catch { }
  finally { if (fd >= 0) try { closeSync(fd); } catch { } }
}

const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

export function renameReplacing(from: string, to: string, platform: NodeJS.Platform = process.platform,
                                rename: (a: string, b: string) => void = renameSync): void {
  for (let attempt = 0; ; attempt++) {
    try { rename(from, to); return; }
    catch (e) {
      const code = (e as { code?: string })?.code ?? "";
      if (platform !== "win32" || !HELD.has(code) || attempt >= 10) throw e;
      Atomics.wait(sleepCell, 0, 0, 10 * (attempt + 1));
    }
  }
}

export function backupOnce(path: string): void {
  if (!existsSync(path)) return;
  try { copyFileSync(path, path + ".bak"); } catch { }
}

export function backupPath(path: string): string | null {
  const b = path + ".bak";
  return existsSync(b) ? b : null;
}
