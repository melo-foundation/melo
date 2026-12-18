import { existsSync } from "fs";
import { win32 } from "path";
import { canReadFirefox } from "../firefox-cookies";
import { CHROMIUM_WIN } from "../guest-cookies";
import {
  bySignInOrder, FAMILY, LABELS, pickSignInBrowser,
  type BrowserId, type Discovery, type SignInBrowser, type Skipped,
} from "./browsers";

export type RegQuery = (key: string, value: string | null) => string | null;

type Env = Record<string, string | undefined>;
type Exists = (p: string) => boolean;

export const ASSOC_EXE = "AssocQueryString\\https|Executable";

export function regFromSnapshot(snapshot: unknown): RegQuery {
  const map = new Map<string, string>();
  if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)) {
    for (const [k, v] of Object.entries(snapshot)) if (typeof v === "string") map.set(k.toLowerCase(), v);
  }
  return (key, value) => map.get(`${key}|${value ?? ""}`.toLowerCase()) ?? null;
}

export const regQuery: RegQuery = regFromSnapshot({});

function safe(reg: RegQuery): RegQuery {
  return (key, value) => { try { return reg(key, value); } catch { return null; } };
}

function envGet(env: Env, name: string): string | undefined {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(env)) if (k.toLowerCase() === want) return v;
  return undefined;
}

const ASSOC = "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https";

export function defaultProgId(reg: RegQuery): string | null {
  return reg(`${ASSOC}\\UserChoiceLatest`, "ProgId") || reg(`${ASSOC}\\UserChoice`, "ProgId") || null;
}

export const PROGIDS: Array<[RegExp, BrowserId]> = [
  [/^MSEdgeHTM$/, "edge"],
  [/^ChromeHTML$/, "chrome"],
  [/^ChromiumHTM/, "chromium"],
  [/^BraveHTML$/, "brave"],
  [/^VivaldiHTM/, "vivaldi"],
  [/^OperaStable$/, "opera"],
  [/^Opera ?GXStable$/, "opera-gx"],
  [/^FirefoxURL-/, "firefox"],
  [/^LibreWolfHTM$/, "librewolf"],
  [/^WaterfoxURL-/, "waterfox"],
];

const APP_PATHS = "Microsoft\\Windows\\CurrentVersion\\App Paths";
const APP_PATH_ROOTS = ["HKCU\\Software", "HKLM\\Software", "HKLM\\SOFTWARE\\WOW6432Node"];

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/, "$1");

export function appPath(reg: RegQuery, exe: string, exists: Exists = existsSync,
                        accept: (p: string) => boolean = () => true): string | null {
  for (const root of APP_PATH_ROOTS) {
    const data = unquote(reg(`${root}\\${APP_PATHS}\\${exe}`, null) ?? "");
    if (data && data !== "(value not set)" && accept(data) && exists(data)) return data;
  }
  return null;
}

const CHROMIUM_ROOTS = ["LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"];
const under = (roots: string[], app: string[]) => roots.map((r) => [r, ...app]);

export const WIN_EXES: Partial<Record<BrowserId, { exe: string; fallback: string[][] }>> = {
  edge: { exe: "msedge.exe", fallback: under(["PROGRAMFILES(X86)", "PROGRAMFILES"], CHROMIUM_WIN.edge.app) },
  chrome: { exe: "chrome.exe", fallback: under(CHROMIUM_ROOTS, CHROMIUM_WIN.chrome.app) },
  chromium: { exe: "chrome.exe", fallback: under(CHROMIUM_ROOTS, CHROMIUM_WIN.chromium.app) },
  brave: { exe: "brave.exe", fallback: under(CHROMIUM_ROOTS, CHROMIUM_WIN.brave.app) },
  vivaldi: { exe: "vivaldi.exe", fallback: under(["LOCALAPPDATA", "PROGRAMFILES"], ["Vivaldi", "Application", "vivaldi.exe"]) },
  opera: { exe: "opera.exe", fallback: [["LOCALAPPDATA", "Programs", "Opera", "opera.exe"], ["PROGRAMFILES", "Opera", "opera.exe"]] },
  "opera-gx": { exe: "opera.exe", fallback: [["LOCALAPPDATA", "Programs", "Opera GX", "opera.exe"], ["PROGRAMFILES", "Opera GX", "opera.exe"]] },
  firefox: { exe: "firefox.exe", fallback: under(["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"], ["Mozilla Firefox", "firefox.exe"]) },
  librewolf: { exe: "librewolf.exe", fallback: [["PROGRAMFILES", "LibreWolf", "librewolf.exe"]] },
  floorp: { exe: "floorp.exe", fallback: under(["PROGRAMFILES", "LOCALAPPDATA"], ["Ablaze Floorp", "floorp.exe"]) },
  zen: { exe: "zen.exe", fallback: [["PROGRAMFILES", "Zen Browser", "zen.exe"]] },
  waterfox: { exe: "waterfox.exe", fallback: [["PROGRAMFILES", "Waterfox", "waterfox.exe"]] },
};

const isChromiumBuild = (path: string) => /\\Chromium\\Application\\chrome\.exe$/i.test(path);
const isOperaGx = (path: string) => /\\Opera GX\\/i.test(path);
const sameExe = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function belongs(id: BrowserId, path: string): boolean {
  const at = WIN_EXES[id];
  if (!at || !sameExe(win32.basename(path), at.exe)) return false;
  if (at.exe === "chrome.exe") return isChromiumBuild(path) === (id === "chromium");
  if (at.exe === "opera.exe") return isOperaGx(path) === (id === "opera-gx");
  return true;
}

function findExe(id: BrowserId, reg: RegQuery, env: Env, exists: Exists): string | null {
  const at = WIN_EXES[id];
  if (!at) return null;
  const registered = appPath(reg, at.exe, exists, (p) => belongs(id, p));
  if (registered) return registered;
  for (const [name, ...rest] of at.fallback) {
    const root = envGet(env, name);
    if (!root) continue;
    const p = win32.join(root, ...rest);
    if (exists(p)) return p;
  }
  return null;
}

export function programOfCommand(cmd: string): string | null {
  const s = cmd.trim();
  if (s.startsWith("\"")) {
    const end = s.indexOf("\"", 1);
    return end > 1 ? s.slice(1, end) : null;
  }
  const at = s.toLowerCase().indexOf(".exe");
  return at > 0 ? s.slice(0, at + 4) : null;
}

function defaultExe(reg: RegQuery, progId: string | null, exists: Exists): string | null {
  let exe = reg("AssocQueryString\\https", "Executable");
  for (const hive of ["HKCU", "HKLM"]) {
    if (exe || !progId) break;
    const cmd = reg(`${hive}\\Software\\Classes\\${progId}\\shell\\open\\command`, null);
    exe = cmd ? programOfCommand(cmd) : null;
  }
  if (!exe) return null;
  if (sameExe(win32.basename(exe), "launcher.exe")) {
    const opera = win32.join(win32.dirname(exe), "opera.exe");
    if (exists(opera)) return opera;
  }
  return exe;
}

function nameDefault(exe: string, progId: string | null): BrowserId | undefined {
  const byProgId = progId ? PROGIDS.find(([re]) => re.test(progId))?.[1] : undefined;
  const known = byProgId ? WIN_EXES[byProgId] : undefined;
  if (byProgId && known && sameExe(win32.basename(exe), known.exe)) return byProgId;
  return (Object.keys(WIN_EXES) as BrowserId[]).find((id) => belongs(id, exe));
}

export function discoverWindows(reg: RegQuery = regQuery, env: Env = process.env,
                                exists: Exists = existsSync,
                                sqliteOk: boolean = canReadFirefox()): Discovery {
  const r = safe(reg);
  const found: SignInBrowser[] = [];
  const skipped: Skipped[] = [];
  const byId = new Map<BrowserId, SignInBrowser | Skipped>();
  const byExe = new Map<string, SignInBrowser | Skipped>();
  const add = (id: BrowserId, exe: string): SignInBrowser | Skipped => {
    const family = FAMILY[id];
    let e: SignInBrowser | Skipped;
    if (family === "firefox" && !sqliteOk) { e = { id, label: LABELS[id], packaging: "windows", why: "no-sqlite" }; skipped.push(e); }
    else { e = { id, label: LABELS[id], family, packaging: "windows", argv: [exe] }; found.push(e); }
    byExe.set(exe.toLowerCase(), e);
    return e;
  };
  for (const id of Object.keys(WIN_EXES) as BrowserId[]) {
    const exe = findExe(id, r, env, exists);
    if (exe) byId.set(id, add(id, exe));
  }

  const progId = defaultProgId(r);
  const exe = defaultExe(r, progId, exists);
  let chosen: SignInBrowser | Skipped | undefined;
  if (exe) {
    chosen = byExe.get(exe.toLowerCase());
    const id = chosen ? undefined : nameDefault(exe, progId);
    const same = id ? byId.get(id) : undefined;
    if (same && "argv" in same && exists(exe)) { byExe.set(exe.toLowerCase(), same); same.argv = [exe]; chosen = same; }
    else if (same && "why" in same) chosen = same;
    else if (id && exists(exe)) chosen = add(id, exe);
  } else if (progId) {
    const id = PROGIDS.find(([re]) => re.test(progId))?.[1];
    chosen = id ? byId.get(id) : undefined;
  }

  found.sort(bySignInOrder);
  const d: Discovery = { preferred: null, found, skipped };
  if (chosen && "why" in chosen) d.defaultSkipped = chosen;
  else if (chosen) d.preferred = chosen;
  d.preferred = pickSignInBrowser(d);
  return d;
}
