import { mkdtempSync, rmSync, statfsSync, statSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { tmpdir, userInfo } from "os";
import { join } from "path";
import { browserCookiesAllowed } from "./browser-access";
import { firefoxRoots } from "./browsers";
import { removeTempDir, trackTempDir } from "./ytdlp-proc";
import { canReadFirefox, firefoxDirectOn, isYoutubeHost, newestFirefoxCookieDb, readFirefoxCookies } from "./firefox-cookies";

export const FIREFOX_JAR = "melo:firefox-youtube-jar";

const TMPFS_MAGIC = 0x01021994;
const RAMFS_MAGIC = 0x858458f6;

export function jarFolder(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  if (platform === "linux") {
    const run = env.XDG_RUNTIME_DIR;
    if (!run) return null;
    try {
      const st = statSync(run);
      if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid()) || (st.mode & 0o077)) return null;
      const type = Number(statfsSync(run).type);
      if (type !== TMPFS_MAGIC && type !== RAMFS_MAGIC) return null;
      return mkdtempSync(join(run, `melo-jar-${process.pid}-`));
    } catch { return null; }
  }
  if (platform === "win32") return ownerOnlyDir(tmpdir(), `melo-jar-${process.pid}-`);
  return null;
}

export function ownerOnlyDir(base: string, prefix: string): string | null {
  let dir: string;
  try { dir = mkdtempSync(join(base, prefix)); } catch { return null; }
  const r = spawnSync("icacls", [dir, "/inheritance:r", "/grant:r", `${userInfo().username}:(OI)(CI)F`],
                      { stdio: "ignore", windowsHide: true });
  if (r.status === 0) return dir;
  rmSync(dir, { recursive: true, force: true });
  return null;
}

export function firefoxJarPossible(): boolean {
  return firefoxDirectOn() && canReadFirefox() && newestFirefoxCookieDb(firefoxRoots()) !== undefined;
}

export function withFirefoxJar(args: string[]): { args: string[]; done: () => void } {
  const at = args.indexOf(FIREFOX_JAR);
  if (at < 1 || args[at - 1] !== "--cookies") return { args, done: () => {} };
  const fallback = [...args.slice(0, at - 1), "--cookies-from-browser", "firefox", ...args.slice(at + 1)];
  if (!browserCookiesAllowed("firefox")) return { args: fallback, done: () => {} };
  const db = firefoxDirectOn() && canReadFirefox() ? newestFirefoxCookieDb(firefoxRoots()) : undefined;
  if (!db) return { args: fallback, done: () => {} };
  const dir = jarFolder();
  if (!dir) return { args: fallback, done: () => {} };
  trackTempDir(dir);
  const done = () => { removeTempDir(dir); };
  try {
    const lines = ["# Netscape HTTP Cookie File"];
    for (const c of readFirefoxCookies(db, isYoutubeHost))
      lines.push(`${c.domain}\t${c.domain.startsWith(".") ? "TRUE" : "FALSE"}\t${c.path}\t${c.secure ? "TRUE" : "FALSE"}\t${c.expiry}\t${c.name}\t${c.value}`);
    const path = join(dir, "cookies.txt");
    writeFileSync(path, lines.join("\n") + "\n", { mode: 0o600, flag: "wx" });
    return { args: [...args.slice(0, at), path, ...args.slice(at + 1)], done };
  } catch (e) {
    console.error(`[firefox-jar] ${String(e).split("\n")[0]}`);
    done();
    return { args: fallback, done: () => {} };
  }
}
