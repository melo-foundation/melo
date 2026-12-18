import { ytdlpProxyEnv } from "./proxy";
import { spawn, type ChildProcess } from "child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, statfsSync, symlinkSync, unlinkSync } from "fs";
import { homedir, tmpdir } from "os";
import { basename, dirname, isAbsolute, join } from "path";
import { BrowserNotAllowedError, browserCookiesAllowed, cookieBrowsersIn } from "./browser-access";
import { appName } from "./env";
import { assertChildHome } from "./real-home-guard";
import { lowerIfLow } from "./low-priority";

const unixGroups = process.platform !== "win32";

export interface DirRoom { dir: string; free: number }

const UNPACK_ROOM = 512 * 1024 ** 2;

export function chooseUnpackDir(dirs: DirRoom[]): string {
  const usable = dirs.filter((d) => d.free >= 0);
  if (!usable.length) return dirs[0].dir;
  if (usable[0].free >= UNPACK_ROOM) return usable[0].dir;
  return usable.reduce((a, b) => (b.free > a.free ? b : a)).dir;
}

function isOwnFolder(dir: string): boolean {
  try {
    const st = lstatSync(dir);
    return st.isDirectory() && !(process.getuid && st.uid !== process.getuid());
  } catch { return false; }
}

function ownFolder(dir: string): string | null {
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { return null; }
  return isOwnFolder(dir) ? dir : null;
}

function freeBytes(dir: string | null): number {
  if (!dir) return -1;
  try { const s = statfsSync(dir); return s.bavail * s.bsize; } catch { return -1; }
}

export function shortTmp(base = "/tmp"): string {
  return join(base, `melo-${process.getuid ? process.getuid() : 0}`);
}

export function ownTmpDirs(env: NodeJS.ProcessEnv = process.env, name = appName()): string[] {
  const cache = env.XDG_CACHE_HOME || join(homedir(), ".cache");
  const own = env.MELO_CONFIG_DIR ? join(env.MELO_CONFIG_DIR, "tmp") : join(cache, name, "tmp");
  return [own, shortTmp()];
}

export function privateTmp(dirs: string[] = ownTmpDirs()): string {
  if (process.platform !== "linux") return tmpdir();
  const [own, short] = dirs;
  const o = ownFolder(own);
  const shortRoom = isOwnFolder(short) ? short : existsSync(short) ? null : dirname(short);
  const rooms = [{ dir: o ?? own, free: freeBytes(o) }, { dir: short, free: freeBytes(shortRoom) }];
  const pick = chooseUnpackDir(rooms);
  return pick === short ? ownFolder(short) ?? rooms[0].dir : pick;
}

const running = new Set<ChildProcess>();
const tempDirs = new Set<string>();

export function trackChild(child: ChildProcess): void {
  running.add(child);
  child.once("exit", () => running.delete(child));
}

const TEMP_PREFIXES = ["melo-cookies-", "melo-subs-", "melo-chrome-", "melo-run-", "melo-libc-",
  "melo-storage-", "melo-firefox-", "melo-jar-"] as const;
export type TempPrefix = typeof TEMP_PREFIXES[number];

export function makeTempDir(prefix: TempPrefix): string {
  const dir = mkdtempSync(join(privateTmp(), `${prefix}${process.pid}-`));
  tempDirs.add(dir);
  return dir;
}

export function trackTempDir(dir: string): void {
  tempDirs.add(dir);
}

export function untrackTempDir(dir: string): void {
  tempDirs.delete(dir);
}

export function tempDirTracked(dir: string): boolean {
  return tempDirs.has(dir);
}

const RM_RETRIES = { maxRetries: 5, retryDelay: 200 } as const;

export function removeTempDir(dir: string): boolean {
  tempDirs.delete(dir);
  try { rmSync(dir, { recursive: true, force: true, ...RM_RETRIES }); return true; }
  catch (e: any) {
    console.error(`[ytdlp-proc] could not remove ${dir}: ${e?.code ?? "error"}`);
    return false;
  }
}

const LOADER = "ld-linux-x86-64.so.2";
const LIBC_FILES = [LOADER, "libc.so.6", "libm.so.6", "libdl.so.2", "libpthread.so.0", "librt.so.1", "libutil.so.1",
  "libresolv.so.2", "libanl.so.1", "libnss_dns.so.2", "libnss_files.so.2", "libmvec.so.1", "libz.so.1"];

export function bundledLibDir(env: NodeJS.ProcessEnv = process.env,
                              platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== "linux" || !env.SHARUN_DIR) return null;
  const lib = join(env.SHARUN_DIR, "shared", "lib");
  return existsSync(join(lib, LOADER)) ? lib : null;
}

const MUSL_LOADER = "/lib/ld-musl-x86_64.so.1";
const GLIBC_LOADER = `/lib64/${LOADER}`;

function readOrNull(path: string): Buffer | null {
  try { return readFileSync(path); } catch { return null; }
}

export function hostIsMusl(exists: (path: string) => boolean = existsSync,
                           read: (path: string) => Buffer | null = readOrNull): boolean {
  if (!exists(MUSL_LOADER)) return false;
  const glibc = read(GLIBC_LOADER);
  return !glibc || !glibc.includes("GLIBC_PRIVATE");
}

const LIBC_PATHS = ["/lib/x86_64-linux-gnu/libc.so.6", "/lib64/libc.so.6", "/usr/lib/libc.so.6",
  "/usr/lib64/libc.so.6", "/lib/libc.so.6"];

export function hostGlibc(read: (path: string) => Buffer | null = readOrNull,
                          paths: string[] = LIBC_PATHS): [number, number] | null {
  for (const p of paths) {
    const m = /release version (\d+)\.(\d+)/.exec(read(p)?.toString("latin1") ?? "");
    if (m) return [Number(m[1]), Number(m[2])];
  }
  return null;
}

export function hostNeedsLibc(musl: () => boolean = hostIsMusl,
                              glibc: () => [number, number] | null = hostGlibc): boolean {
  if (musl()) return true;
  const v = glibc();
  return v !== null && (v[0] < 2 || (v[0] === 2 && v[1] < 17));
}

export interface BundledLibc { loader: string; libDir: string; bin: string }
let libc: BundledLibc | null | undefined;

export function bundledLibc(): BundledLibc | null {
  if (libc !== undefined) return libc;
  libc = null;
  const lib = bundledLibDir();
  if (!lib || !hostNeedsLibc()) return null;
  try {
    const dir = makeTempDir("melo-libc-");
    for (const f of LIBC_FILES) if (existsSync(join(lib, f))) symlinkSync(join(lib, f), join(dir, f));
    libc = { loader: join(dir, LOADER), libDir: dir, bin: join(dirname(dirname(lib)), "bin") };
    console.error("[ytdlp-proc] yt-dlp runs on the bundled glibc");
  } catch (e: any) {
    console.error(`[ytdlp-proc] no folder for the bundled glibc: ${e?.code ?? e}`);
  }
  return libc;
}

export function launchCommand(bin: string, argv: string[], env: NodeJS.ProcessEnv, via: BundledLibc | null):
    { file: string; args: string[]; env: NodeJS.ProcessEnv } {
  if (!via) return { file: bin, args: argv, env };
  return { file: via.loader, args: [bin, ...argv], env: { ...env, LD_LIBRARY_PATH: via.libDir, PATH: via.bin } };
}

const INT_GRACE_MS = 3000;
const KILL_GRACE_MS = 2000;

function stopTree(child: ChildProcess, grace = true): void {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (!unixGroups) {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try { process.kill(-pid, grace ? "SIGINT" : "SIGTERM"); }
  catch {
    try { child.kill(grace ? "SIGINT" : "SIGTERM"); } catch { }
    if (grace) setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); },
                          INT_GRACE_MS + KILL_GRACE_MS).unref();
    return;
  }
  if (!grace) return;
  let closed = false;
  child.once("close", () => { closed = true; });
  const gone = (): boolean => closed;
  setTimeout(() => {
    if (gone()) return;
    try { process.kill(-pid, "SIGTERM"); } catch { return; }
    setTimeout(() => {
      if (gone()) return;
      try { process.kill(-pid, "SIGKILL"); } catch { }
    }, KILL_GRACE_MS).unref();
  }, INT_GRACE_MS).unref();
}

export interface RunOptions {
  timeout?: number; maxBuffer?: number; onLine?: (line: string) => boolean;
  cookieBrowser?: string;
}
export interface RunResult { stdout: string; stderr: string }

export const AUDIO_FORMAT =
  "bestaudio[acodec=opus][audio_channels<=2]/bestaudio[ext=m4a][audio_channels<=2]/bestaudio[audio_channels<=2]/bestaudio/best";

export const HEAD_AUDIO_FORMAT = "249/139/worstaudio[audio_channels<=2]/worstaudio/bestaudio/best";

export const UNPACK_FAILED = /Failed to extract|No space left on device|Disk quota exceeded/;
export const unpackFailedMessage = (): string => `yt-dlp could not unpack into ${privateTmp()}: the disk is full`;

export function splitConfigArgs(args: string[]): { argv: string[]; config: string } {
  const argv: string[] = [], lines: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const v = args[i + 1];
    if (args[i] === "--extractor-args" && v !== undefined && !/['\\\n\r]/.test(v)) { lines.push(`--extractor-args '${v}'`); i++; }
    else argv.push(args[i]);
  }
  return lines.length ? { argv: ["--config-locations", "-", ...argv], config: lines.join("\n") + "\n" } : { argv, config: "" };
}

const PATH_OPTIONS: Record<string, "file" | "dir" | "template"> = {
  "--cookies": "file", "-P": "dir", "--paths": "dir", "-o": "template", "--output": "template",
};

export function linkPathArgs(args: string[], runDir: string): { argv: string[]; links: string[] } {
  const argv = [...args], links: string[] = [];
  for (let i = 0; i < argv.length - 1; i++) {
    const kind = PATH_OPTIONS[argv[i]];
    const value = argv[i + 1];
    if (!kind || !isAbsolute(value)) continue;
    const dir = kind === "dir" ? value : dirname(value);
    if (!/[$%]/.test(dir)) continue;
    const name = `p${links.length}`;
    try { symlinkSync(dir, join(runDir, name), "junction"); } catch { continue; }
    links.push(join(runDir, name));
    argv[++i] = kind === "dir" ? name : join(name, basename(value));
  }
  return { argv, links };
}

const browserRuns = new Map<ChildProcess, { browsers: string[]; revoke: (browser: string) => void }>();

export function stopBrowserRuns(browser: string): number {
  let n = 0;
  for (const [, run] of browserRuns) if (run.browsers.includes(browser)) { run.revoke(browser); n++; }
  return n;
}

export function stopAllBrowserRuns(): number {
  let n = 0;
  for (const [, run] of browserRuns) { run.revoke(run.browsers[0]); n++; }
  return n;
}

export function runYtdlp(bin: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const reads = [...cookieBrowsersIn(args), ...(opts.cookieBrowser ? [opts.cookieBrowser] : [])];
  const denied = reads.find((b) => !browserCookiesAllowed(b));
  if (denied !== undefined) return Promise.reject(new BrowserNotAllowedError(denied));
  if (reads.length) { try { assertChildHome(process.env); } catch (e) { return Promise.reject(e); } }
  const maxBuffer = opts.maxBuffer ?? 1024 * 1024;
  const split = splitConfigArgs(args);
  const config = split.config;
  if (running.size === 0) sweepStale();
  let tmp: string;
  try { tmp = makeTempDir("melo-run-"); } catch (e) { return Promise.reject(e); }
  const paths = linkPathArgs(split.argv, tmp);
  const argv = ["--ignore-config", "--no-plugin-dirs", ...paths.argv];
  const unlinkAll = (): void => { for (const l of paths.links) { try { unlinkSync(l); } catch { } } };
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      const run = launchCommand(bin, argv, { ...ytdlpProxyEnv(argv, process.env), TMPDIR: tmp, TMP: tmp, TEMP: tmp }, bundledLibc());
      child = spawn(run.file, run.args, {
        cwd: tmp,
        detached: unixGroups,
        stdio: [config ? "pipe" : "ignore", "pipe", "pipe"],
        env: run.env,
        windowsHide: true,
      });
    } catch (e) { unlinkAll(); removeTempDir(tmp); reject(e); return; }
    if (config) { child.stdin!.on("error", () => { }); child.stdin!.end(config); }
    lowerIfLow(child.pid);
    running.add(child);
    let revoked = "";
    if (reads.length) browserRuns.set(child, { browsers: reads, revoke: (b) => { revoked = b; stop(); } });
    const finished = (): void => {
      running.delete(child);
      browserRuns.delete(child);
      unlinkAll();
      removeTempDir(tmp);
      if (running.size === 0) sweepStale();
    };
    let stdout = "", stderr = "", killed = false, overflow = false;
    const stop = (): void => { killed = true; stopTree(child); };
    const timer = opts.timeout ? setTimeout(stop, opts.timeout) : null;
    child.stdout!.setEncoding("utf8");
    child.stderr!.setEncoding("utf8");
    let partial = "";
    const lines = (chunk: string): string => {
      const all = (partial + chunk).split("\n");
      partial = all.pop() ?? "";
      return all.filter((l) => !opts.onLine!(l)).map((l) => l + "\n").join("");
    };
    const take = (which: "out" | "err") => (chunk: string): void => {
      if (which === "out") stdout += opts.onLine ? lines(chunk) : chunk; else stderr += chunk;
      if (stdout.length + stderr.length > maxBuffer && !overflow) { overflow = true; stop(); }
    };
    child.stdout!.on("data", take("out"));
    child.stderr!.on("data", take("err"));
    child.on("error", (e) => { if (timer) clearTimeout(timer); finished(); reject(e); });
    child.on("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      finished();
      if (revoked) { reject(new BrowserNotAllowedError(revoked)); return; }
      if (partial && !(opts.onLine && opts.onLine(partial))) stdout += partial;
      if (code === 0 && !killed) { resolve({ stdout, stderr }); return; }
      const why = overflow ? "output exceeded maxBuffer"
        : killed ? `timed out after ${opts.timeout} ms`
        : UNPACK_FAILED.test(stderr) ? unpackFailedMessage().replace(/^yt-dlp /, "")
        : `exited with ${code ?? signal}`;
      const err: any = new Error(`yt-dlp ${why}\n${stderr.trim()}`);
      Object.assign(err, { code, signal, killed, stdout, stderr });
      reject(err);
    });
  });
}

const shutdownHooks: Array<() => void> = [];
export function onShutdown(fn: () => void): void {
  shutdownHooks.push(fn);
}

export function shutdownYtdlp(): void {
  for (const fn of shutdownHooks) { try { fn(); } catch { } }
  for (const child of running) stopTree(child, false);
  running.clear();
  for (const dir of tempDirs) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { }
  }
  tempDirs.clear();
}

process.on("exit", shutdownYtdlp);

const STALE_TEMP_MS = 10 * 60 * 1000;
const STALE_UNPACK_MS = 2 * 60 * 1000;

function olderThan(path: string, ms: number, now: number): boolean {
  try { return now - statSync(path).mtimeMs > ms; } catch { return false; }
}

export function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e: any) { return e?.code === "EPERM"; }
}

function staleMeloDir(path: string, rest: string, now: number): boolean {
  const pid = /^(\d+)-/.exec(rest)?.[1];
  if (pid === undefined) return olderThan(path, STALE_TEMP_MS, now);
  const n = Number(pid);
  return n === process.pid || !pidAlive(n);
}

export function sweepStale(
  own: string | string[] | null = process.platform === "linux" ? ownTmpDirs() : null,
  shared: string[] = [tmpdir(), ...(process.platform === "linux" && process.env.XDG_RUNTIME_DIR ? [process.env.XDG_RUNTIME_DIR] : [])],
  now = Date.now(),
): number {
  let removed = 0;
  const owned = (own === null ? [] : Array.isArray(own) ? own : [own]).filter(isOwnFolder);
  const bases = [...owned, ...shared.filter((d) => !owned.includes(d))];
  for (const base of bases) {
    let names: string[] = [];
    try { names = readdirSync(base); } catch { continue; }
    for (const name of names) {
      const path = join(base, name);
      if (tempDirs.has(path)) continue;
      const prefix = TEMP_PREFIXES.find((p) => name.startsWith(p));
      const stale = prefix !== undefined ? staleMeloDir(path, name.slice(prefix.length), now)
        : (name.startsWith("_MEI") || name.startsWith("yt_dlp")) && owned.includes(base)
          ? olderThan(path, STALE_UNPACK_MS, now)
        : false;
      if (!stale) continue;
      try { rmSync(path, { recursive: true, force: true }); removed++; } catch { }
    }
  }
  return removed;
}

export function findOrphans(bin: string, procRoot = "/proc"): number[] {
  if (!existsSync(procRoot)) return [];
  const read = (p: string): string => { try { return readFileSync(p, "utf-8"); } catch { return ""; } };
  const runs = new Map<number, number>();
  for (const name of readdirSync(procRoot)) {
    if (!/^\d+$/.test(name)) continue;
    const argv = read(join(procRoot, name, "cmdline")).split("\0");
    if (argv[0] !== bin && !(basename(argv[0]) === LOADER && argv[1] === bin)) continue;
    const stat = read(join(procRoot, name, "stat"));
    runs.set(Number(name), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
  }
  const orphans = [...runs].filter(([, ppid]) =>
    ppid === 1 || read(join(procRoot, String(ppid), "comm")).trim() === "systemd").map(([pid]) => pid);
  const children = [...runs].filter(([, ppid]) => orphans.includes(ppid)).map(([pid]) => pid);
  return [...orphans, ...children];
}

export function reapOrphans(bin: string): number {
  if (process.platform !== "linux") return 0;
  const pids = findOrphans(bin);
  let n = 0;
  const send = (sig: NodeJS.Signals): void => { for (const pid of pids) { try { process.kill(pid, sig); } catch { } } };
  for (const pid of pids) {
    try { process.kill(pid, "SIGINT"); n++; } catch { }
  }
  setTimeout(() => { send("SIGTERM"); setTimeout(() => send("SIGKILL"), KILL_GRACE_MS).unref(); }, INT_GRACE_MS).unref();
  return n;
}
