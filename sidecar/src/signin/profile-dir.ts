import { spawnSync } from "child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ownerOnlyDir } from "../firefox-jar";
import { ownTmpDirs, privateTmp, removeTempDir, shortTmp, tempDirTracked, trackTempDir } from "../ytdlp-proc";
import type { SignInBrowser } from "./browsers";
import { SignInError } from "./errors";

export const PREFIX = "melo-signin-";
const OWNER_FILE = "melo-owner.json";
const RM_RETRIES = { maxRetries: 5, retryDelay: 200 } as const;
const NAME = new RegExp(`^${PREFIX}(\\d+)-`);
const APP_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

export interface Owner { sidecarPid: number; browserPid: number; browserStart: string }

const uid = (): number | undefined => process.getuid?.();

function ownerOnly(dir: string): boolean {
  try {
    const st = lstatSync(dir);
    if (process.platform === "win32") return st.isDirectory();
    return st.isDirectory() && (uid() === undefined || st.uid === uid()) && (st.mode & 0o077) === 0;
  } catch { return false; }
}

function checked(dir: string): string {
  if (!ownerOnly(dir)) throw new SignInError("folder", "not owner-only");
  return dir;
}

const SOCKET_TAIL = 80;
const SOCKET_ROOM = 107;
const fits = (root: string): boolean => Buffer.byteLength(root) + SOCKET_TAIL <= SOCKET_ROOM;

export { shortTmp };

function madeShortTmp(env: NodeJS.ProcessEnv, base: string): string {
  const dir = shortTmp(base);
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { }
  if (ownerOnly(dir)) return dir;
  const own = ownTmpDirs(env)[0];
  if (!fits(own)) throw new SignInError("folder", "no short folder");
  try { mkdirSync(own, { recursive: true, mode: 0o700 }); }
  catch (e: any) { throw new SignInError("folder", e?.code ?? "mkdir"); }
  return checked(own);
}

export function signInRoot(b: SignInBrowser, env: NodeJS.ProcessEnv = process.env,
                           platform: NodeJS.Platform = process.platform, tmpBase = "/tmp"): string {
  if (platform === "win32") return tmpdir();
  if (platform !== "linux") return privateTmp();
  const run = env.XDG_RUNTIME_DIR;
  const sandbox = b.packaging === "flatpak" || b.packaging === "snap";
  if (!run || !existsSync(run)) {
    if (sandbox) throw new SignInError("folder", "no runtime folder");
    return madeShortTmp(env, tmpBase);
  }
  checked(run);
  if (!sandbox) return fits(run) ? run : madeShortTmp(env, tmpBase);
  if (!b.appId || !APP_ID.test(b.appId)) throw new SignInError("folder", "no app id");
  const root = b.packaging === "flatpak" ? join(run, "app", b.appId) : join(run, `snap.${b.appId}`);
  try { mkdirSync(root, { recursive: true, mode: 0o700 }); }
  catch (e: any) { throw new SignInError("folder", e?.code ?? "mkdir"); }
  return checked(root);
}

export function makeSignInDir(b: SignInBrowser, env: NodeJS.ProcessEnv = process.env,
                              platform: NodeJS.Platform = process.platform, tmpBase = "/tmp"): string {
  const root = signInRoot(b, env, platform, tmpBase);
  const prefix = `${PREFIX}${process.pid}-`;
  let dir: string;
  if (platform === "win32") {
    const made = ownerOnlyDir(root, prefix);
    if (!made) throw new SignInError("folder", "acl");
    dir = made;
  } else {
    try { dir = mkdtempSync(join(root, prefix)); chmodSync(dir, 0o700); }
    catch (e: any) { throw new SignInError("folder", e?.code ?? "mkdtemp"); }
  }
  trackTempDir(dir);
  return dir;
}

export function writeOwner(dir: string, o: Owner): void {
  const f = join(dir, OWNER_FILE);
  writeFileSync(f, JSON.stringify({ sidecarPid: o.sidecarPid, browserPid: o.browserPid, browserStart: o.browserStart }),
                { mode: 0o600 });
  chmodSync(f, 0o600);
}

export function processStart(pid: number, procRoot = "/proc"): string {
  if (process.platform !== "linux") return "";
  try {
    const stat = readFileSync(join(procRoot, String(pid), "stat"), "utf-8");
    return stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[22 - 3] ?? "";
  } catch { return ""; }
}

export function removeSignInDir(dir: string): boolean {
  let entries: string[];
  try { entries = readdirSync(dir); } catch (e: any) { return e?.code === "ENOENT" ? removeTempDir(dir) : false; }
  let failed = "";
  for (const name of entries) {
    if (name === OWNER_FILE) continue;
    try { rmSync(join(dir, name), { recursive: true, force: true, ...RM_RETRIES }); }
    catch (e: any) { failed ||= e?.code ?? "error"; }
  }
  if (!failed) return removeTempDir(dir);
  console.error(`[signin] could not remove ${dir}: ${failed}`);
  return false;
}

function subfolders(dir: string, prefix: string): string[] {
  try { return readdirSync(dir).filter((n) => n.startsWith(prefix)).map((n) => join(dir, n)); }
  catch { return []; }
}

export function allSignInRoots(env: NodeJS.ProcessEnv = process.env,
                               platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "win32") return [tmpdir()];
  if (platform !== "linux") return [privateTmp()];
  const run = env.XDG_RUNTIME_DIR;
  const roots = run ? [run, ...subfolders(join(run, "app"), ""), ...subfolders(run, "snap.")] : [];
  for (const d of ownTmpDirs(env)) if (!roots.includes(d)) roots.push(d);
  return roots;
}

function alive(pid: number, procRoot: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "linux") return existsSync(join(procRoot, String(pid)));
  try { process.kill(pid, 0); return true; }
  catch (e: any) { return e?.code === "EPERM"; }
}

const EXIT_GRACE_MS = 500;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

function goneWithin(pid: number, procRoot: string, graceMs: number): boolean {
  for (let waited = 0; alive(pid, procRoot, "win32"); waited += 20) {
    if (waited >= graceMs) return false;
    Atomics.wait(sleeper, 0, 0, 20);
  }
  return true;
}

export function exitedWithin(pid: number, start: string, procRoot: string, graceMs: number): boolean {
  const done = (): boolean => {
    try {
      const stat = readFileSync(join(procRoot, String(pid), "stat"), "utf-8");
      return stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z") || processStart(pid, procRoot) !== start;
    } catch { return true; }
  };
  for (let waited = 0; !done(); waited += 20) {
    if (waited >= graceMs) return false;
    Atomics.wait(sleeper, 0, 0, 20);
  }
  return true;
}

function readOwner(dir: string): Owner | null {
  try {
    const o = JSON.parse(readFileSync(join(dir, OWNER_FILE), "utf-8"));
    return typeof o?.browserPid === "number" && typeof o?.browserStart === "string" ? o : null;
  } catch { return null; }
}

export function sweepSignInDirs(roots: string[] = allSignInRoots(), procRoot = "/proc",
                                kill: (pid: number, force: boolean) => void = (pid, force) => endLeftover(pid, force),
                                graceMs = EXIT_GRACE_MS,
                                startOf: (pid: number) => string = (pid) => processStart(pid, procRoot),
                                platform: NodeJS.Platform = process.platform): number {
  let removed = 0;
  for (const root of roots) {
    if (!ownerOnly(root)) continue;
    for (const dir of subfolders(root, PREFIX)) {
      const m = NAME.exec(dir.slice(root.length + 1));
      if (!m || !ownerOnly(dir) || tempDirTracked(dir)) continue;
      const sidecar = Number(m[1]);
      if (sidecar !== process.pid && alive(sidecar, procRoot, platform)) continue;
      const o = readOwner(dir);
      if (o && Number.isInteger(o.browserPid) && o.browserPid > 1 && o.browserPid !== process.pid
          && o.browserPid !== sidecar && o.browserStart !== ""
          && startOf(o.browserPid) === o.browserStart) {
        const end = (force: boolean): void => { try { kill(o.browserPid, force); } catch { } };
        end(false);
        if (platform === "win32") {
          if (!goneWithin(o.browserPid, procRoot, graceMs)) {
            end(true);
            if (!goneWithin(o.browserPid, procRoot, graceMs)) continue;
          }
        } else if (!exitedWithin(o.browserPid, o.browserStart, procRoot, graceMs)) continue;
      }
      if (removeSignInDir(dir)) removed++;
    }
  }
  return removed;
}

export function endLeftover(pid: number, force = false, platform: NodeJS.Platform = process.platform,
                            run: typeof spawnSync = spawnSync): void {
  if (platform === "win32") {
    run("taskkill", ["/pid", String(pid), "/T", ...(force ? ["/F"] : [])], { stdio: "ignore", windowsHide: true });
  } else process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
}

export function windowsStarts(snapshot: unknown): (pid: number) => string {
  const map = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot as Record<string, unknown> : {};
  return (pid) => {
    const v = Object.hasOwn(map, String(pid)) ? map[String(pid)] : undefined;
    return typeof v === "string" ? v : "";
  };
}

export function recordBrowserStart(dir: string, pid: number, start: string): boolean {
  const o = readOwner(dir);
  if (!o || o.browserPid !== pid || start === "") return false;
  writeOwner(dir, { ...o, browserStart: start });
  return true;
}
