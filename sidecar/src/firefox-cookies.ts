import { copyFileSync, existsSync, readdirSync, rmSync, statSync } from "fs";
import { createRequire } from "module";
import { join } from "path";
import { makeTempDir, removeTempDir } from "./ytdlp-proc";
import { assertNotRealProfile } from "./real-home-guard";

export interface FirefoxCookie {
  domain: string; path: string; secure: boolean; expiry: number; name: string; value: string;
}

function sqlite(): typeof import("node:sqlite") | null {
  try { return createRequire(import.meta.url)("node:sqlite"); } catch { return null; }
}

export function canReadFirefox(): boolean { return sqlite() !== null; }

let direct = true;
export function firefoxDirectOn(): boolean { return direct; }
export function setFirefoxDirect(on: boolean): void { direct = on; }

export function newestFirefoxCookieDb(roots: string[]): string | undefined {
  let best: string | undefined, bestTime = -1;
  for (const root of roots) {
    let names: string[];
    try { names = readdirSync(root); } catch { continue; }
    for (const name of names) {
      const db = join(root, name, "cookies.sqlite");
      try { const t = statSync(db).mtimeMs; if (t > bestTime) { best = db; bestTime = t; } } catch { }
    }
  }
  return best;
}

function stamp(dbPath: string): string {
  const one = (f: string): string => { try { const s = statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };
  return `${one(dbPath)}|${one(dbPath + "-wal")}`;
}

let copyHook: (() => void) | null = null;
export function setCopyHookForTest(fn: (() => void) | null): void { copyHook = fn; }

export function isYoutubeHost(host: string): boolean {
  const d = host.replace(/^\./, "").toLowerCase();
  return d === "youtube.com" || d.endsWith(".youtube.com");
}

export function readFirefoxCookies(dbPath: string, keep: (host: string) => boolean,
                                   now = Math.floor(Date.now() / 1000)): FirefoxCookie[] {
  assertNotRealProfile(dbPath);
  const sq = sqlite();
  if (!sq) throw new Error("node:sqlite unavailable");
  const dir = makeTempDir("melo-firefox-");
  try {
    const copy = join(dir, "cookies.sqlite");
    for (let tries = 0; tries < 2; tries++) {
      const before = stamp(dbPath);
      copyFileSync(dbPath, copy);
      rmSync(copy + "-wal", { force: true });
      if (existsSync(dbPath + "-wal")) copyFileSync(dbPath + "-wal", copy + "-wal");
      copyHook?.();
      if (stamp(dbPath) === before) break;
    }
    const db = new sq.DatabaseSync(copy, { readOnly: true });
    try {
      const version = Number((db.prepare("PRAGMA user_version").get() as any)?.user_version ?? 0);
      const rows = db.prepare("SELECT host, name, value, path, expiry, isSecure FROM moz_cookies WHERE originAttributes = ''").all() as any[];
      return rows
        .map((r) => ({ domain: String(r.host), path: String(r.path || "/"), secure: !!r.isSecure, name: String(r.name), value: String(r.value),
                       expiry: Number(r.expiry) ? Math.floor(Number(r.expiry) / (version >= 16 ? 1000 : 1)) : now + 86400 * 365 }))
        .filter((c) => keep(c.domain) && c.expiry > now);
    } finally { db.close(); }
  } finally { removeTempDir(dir); }
}
