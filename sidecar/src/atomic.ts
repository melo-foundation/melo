import { writeFileSync, renameSync, existsSync, copyFileSync, unlinkSync, mkdirSync, openSync, closeSync,
         fsyncSync } from "fs";
import { dirname, basename, join } from "path";

/**
 * Write a file so that an interrupted write cannot destroy the old one.
 *
 * writeFileSync truncates in place, and a truncated library or settings file
 * loads as empty/defaults, which the next save makes permanent. The sidecar is
 * SIGKILLed at shutdown, so a normal quit can interrupt a write. The temp file
 * sits in the same directory because rename is only atomic within a
 * filesystem, and is flushed first so a power loss cannot rename an empty file
 * into place. Same contract as ThemeStore::writeUserTheme (QSaveFile).
 */
export function writeFileAtomic(path: string, data: string | Uint8Array, mode = 0o600): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    // a temp file left by a crashed run with this pid would keep its old mode
    try { unlinkSync(tmp); } catch { /* none */ }
    const fd = openSync(tmp, "wx", mode);
    try {
      writeFileSync(fd, data);
      flush(fd);
    } finally {
      closeSync(fd);
    }
    renameReplacing(tmp, path);
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* nothing to clean */ }
    throw e;
  }
  syncDir(dirname(path));
}

// Node's permission model (the plugin box) refuses fsync: the rename alone still keeps the old file whole
function flush(fd: number): void {
  try { fsyncSync(fd); }
  catch (e) { if ((e as { code?: string })?.code !== "ERR_ACCESS_DENIED") throw e; }
}

// the rename itself reaches the disk with the folder's entry; Windows cannot open a folder
function syncDir(dir: string): void {
  if (process.platform === "win32") return;
  let fd = -1;
  try { fd = openSync(dir, "r"); fsyncSync(fd); } catch { /* best effort */ }
  finally { if (fd >= 0) try { closeSync(fd); } catch { /* closed */ } }
}

const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

/**
 * rename over an existing file. Windows' MoveFileEx replaces it but fails while
 * another process holds it open (yt-dlp reading a jar, a virus scanner), so a
 * held target is retried for about a second.
 */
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

/**
 * Keep one generation back, so a file that is corrupt for a reason a rename
 * cannot prevent — a disk error, a second instance writing concurrently — is
 * still recoverable rather than silently replaced by an empty one.
 */
export function backupOnce(path: string): void {
  if (!existsSync(path)) return;
  try { copyFileSync(path, path + ".bak"); } catch { /* best effort */ }
}

/** True when a .bak exists to fall back to. */
export function backupPath(path: string): string | null {
  const b = path + ".bak";
  return existsSync(b) ? b : null;
}
