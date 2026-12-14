import { mkdtempSync, rmSync, statfsSync, statSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { tmpdir, userInfo } from "os";
import { join } from "path";
import { browserAllowed } from "./browser-access";
import { firefoxRoots } from "./browsers";
import { removeTempDir, trackTempDir } from "./ytdlp-proc";
import { canReadFirefox, firefoxDirectOn, newestFirefoxCookieDb, readFirefoxYoutubeCookies } from "./firefox-cookies";

// Browser mode's yt-dlp runs get Firefox's youtube.com cookies only: yt-dlp's
// own read mixes in every container's and embed's visitor cookies. The jar is
// written per run where nothing reaches disk and only the user can read, and
// removed when the run ends. Where there is no such place yt-dlp reads Firefox.

/** Stands for the jar in `--cookies`, until the run that uses it starts. */
export const FIREFOX_JAR = "melo:firefox-youtube-jar";

const TMPFS_MAGIC = 0x01021994;
const RAMFS_MAGIC = 0x858458f6;

/** A new 0700 folder for one jar: tmpfs $XDG_RUNTIME_DIR on Linux, the user's
 *  temp with an owner-only ACL on Windows; null elsewhere. */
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
  if (platform === "win32") {
    let dir: string;
    try { dir = mkdtempSync(join(tmpdir(), `melo-jar-${process.pid}-`)); } catch { return null; }
    const r = spawnSync("icacls", [dir, "/inheritance:r", "/grant:r", `${userInfo().username}:(OI)(CI)F`],
                        { stdio: "ignore", windowsHide: true });
    if (r.status === 0) return dir;
    rmSync(dir, { recursive: true, force: true });
    return null;
  }
  return null;
}

/** Whether a run can be given the jar instead of reading Firefox itself. */
export function firefoxJarPossible(): boolean {
  return firefoxDirectOn() && canReadFirefox() && newestFirefoxCookieDb(firefoxRoots()) !== undefined;
}

/** The run's arguments with the jar written in place of FIREFOX_JAR, or with
 *  --cookies-from-browser firefox when it cannot be; done() removes the jar. */
export function withFirefoxJar(args: string[]): { args: string[]; done: () => void } {
  const at = args.indexOf(FIREFOX_JAR);
  if (at < 1 || args[at - 1] !== "--cookies") return { args, done: () => {} };
  const fallback = [...args.slice(0, at - 1), "--cookies-from-browser", "firefox", ...args.slice(at + 1)];
  // a browser melo may not read is not read here either; the run is refused for it
  if (!browserAllowed("firefox")) return { args: fallback, done: () => {} };
  const db = firefoxDirectOn() && canReadFirefox() ? newestFirefoxCookieDb(firefoxRoots()) : undefined;
  if (!db) return { args: fallback, done: () => {} };
  const dir = jarFolder();
  if (!dir) return { args: fallback, done: () => {} };
  // removed at exit too, and by the next start's sweep after a crash
  trackTempDir(dir);
  const done = () => { removeTempDir(dir); };
  try {
    const lines = ["# Netscape HTTP Cookie File"];
    for (const c of readFirefoxYoutubeCookies(db))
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
