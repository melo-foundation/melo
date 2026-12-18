import { dataDir } from "./env";
import { join, win32 } from "path";
import { readFileSync, writeFileSync, unlinkSync, existsSync, mkdirSync, renameSync, cpSync, readdirSync, chmodSync, openSync, closeSync, constants as fsc } from "fs";
import { spawn, spawnSync, type ChildProcess } from "child_process";
import { Socket } from "net";
import type { Readable, Writable } from "stream";
import { USER_AGENT } from "./platform";
import { ytdlp } from "./ytdlp";
import { makeTempDir, removeTempDir, trackChild } from "./ytdlp-proc";
import { writeFileAtomic } from "./atomic";
import { canReadFirefox, firefoxDirectOn, isYoutubeHost, newestFirefoxCookieDb, readFirefoxCookies, setFirefoxDirect } from "./firefox-cookies";
import { firefoxRoots, isChromium, type BrowserProbe } from "./browsers";
import { assertBrowserAllowed, browserAllowed, BrowserNotAllowedError } from "./browser-access";
import { CdpPipe } from "./signin/cdp-pipe";
import { assertNotRealProfile } from "./real-home-guard";

export { cdpFrames } from "./signin/cdp-pipe";


export interface GuestCookie {
  domain: string;
  path: string;
  secure: boolean;
  expiry: number;
  name: string;
  value: string;
}

export interface Cookie {
  domain: string;
  name: string;
  value: string;
}


const cachedCookies = new Map<string, Cookie[]>();

function profilesDir(): string {
  return join(dataDir(), "guest-cookies");
}

const MAX_NAME_BYTES = 200;

const PROFILE_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.()'-]{0,63}$/u;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
export const BAD_PROFILE_NAME = "Use letters, digits, spaces and _ - . ( ) ' for a profile name, up to 64, starting with a letter or digit.";

export function validProfileName(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const n = name.normalize("NFC");
  return PROFILE_NAME.test(n) && !/[. ]$/.test(n) && !WINDOWS_RESERVED.test(n.split(".")[0].trim())
    && Buffer.byteLength(n) <= MAX_NAME_BYTES;
}

export function checkProfileName(name: unknown): string {
  if (!validProfileName(name)) throw new Error(BAD_PROFILE_NAME);
  return name.normalize("NFC");
}

function cookiesJsonPath(profile: string): string {
  return join(profilesDir(), `${checkProfileName(profile)}.json`);
}

export function cookiesTxtPath(profile: string): string {
  return join(profilesDir(), `${checkProfileName(profile)}.txt`);
}

const sameName = (a: string, b: string): boolean =>
  a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

function refuseTaken(name: string, except?: string): void {
  const taken = profileFileNames().find((p) => sameName(p, name) && !(except !== undefined && sameName(p, except)));
  if (taken !== undefined) throw new Error(`A profile named ${taken} exists`);
}

function profileFileNames(): string[] {
  try {
    return [...new Set(readdirSync(profilesDir()).filter((f) => /\.(json|txt)$/.test(f)).map((f) => f.replace(/\.(json|txt)$/, "")))];
  } catch { return []; }
}

const clipName = (s: string, max = 64): string => {
  const cps = [...s].slice(0, max);
  while (Buffer.byteLength(cps.join("")) > MAX_NAME_BYTES) cps.pop();
  return cps.join("").replace(/[. \-]+$/, "");
};

export function sanitizeProfileName(name: string): string {
  let n = clipName(name.normalize("NFC")
    .replace(/&/g, " and ")
    .replace(/[:/\\|]+/g, " - ")
    .replace(/[^\p{L}\p{M}\p{N} _.()'-]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+/u, ""));
  const [first, ...rest] = n.split(".");
  if (WINDOWS_RESERVED.test(first.trim())) n = clipName([`${first.trim()} profile`, ...rest].join("."));
  return validProfileName(n) ? n : "Profile";
}

export function migrateProfiles(current: string): { moved: Map<string, string>; profile: string } {
  const moved = migrateProfileNames();
  const was = current || "Default";
  const profile = moved.get(was) ?? (validProfileName(was) ? was.normalize("NFC") : sanitizeProfileName(was));
  return { moved, profile: validProfileName(profile) ? profile : "Default" };
}

export function migrateProfileNames(): Map<string, string> {
  const moved = new Map<string, string>();
  const names = profileFileNames();
  const keep = names.filter((n) => validProfileName(n) && n === n.normalize("NFC"));
  for (const old of names) {
    if (keep.includes(old)) continue;
    const nfc = old.normalize("NFC");
    if (validProfileName(nfc) && !keep.some((k) => sameName(k, nfc))
        && [".json", ".txt"].some((ext) => existsSync(join(profilesDir(), nfc + ext)))) {
      keep.push(nfc);
      continue;
    }
    const base = sanitizeProfileName(old);
    const free = (n: string): boolean => validProfileName(n) && !keep.some((k) => sameName(k, n));
    let next = base;
    for (let i = 2; !free(next); i++) {
      next = `${clipName(base, 60)} ${i}`;
      if (!free(next)) next = `Profile ${i}`;
    }
    for (const ext of [".json", ".txt"]) {
      const from = join(profilesDir(), old + ext);
      if (!existsSync(from)) continue;
      try { renameSync(from, join(profilesDir(), next + ext)); }
      catch (e: any) { console.error(`[guest-cookies] could not rename a profile file: ${e?.code ?? "error"}`); }
    }
    keep.push(next);
    moved.set(old, next);
    cachedCookies.delete(old);
  }
  return moved;
}

export function listProfiles(): string[] {
  try {
    const names = readdirSync(profilesDir())
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .filter(validProfileName)
      .sort();
    return names.length ? names : ["Default"];
  } catch {
    return ["Default"];
  }
}

function parseSetCookie(header: string): GuestCookie | null {
  const parts = header.split(";").map((s) => s.trim());
  if (parts.length === 0) return null;

  const [nameValue, ...attrs] = parts;
  const eqIdx = nameValue.indexOf("=");
  if (eqIdx < 0) return null;

  const name = nameValue.slice(0, eqIdx).trim();
  const value = nameValue.slice(eqIdx + 1).trim();
  if (!name) return null;

  let domain = ".youtube.com";
  let path = "/";
  let secure = false;
  let expiry = 0;

  for (const attr of attrs) {
    const lower = attr.toLowerCase();
    if (lower.startsWith("domain=")) {
      domain = attr.slice(7).trim();
      if (!domain.startsWith(".")) domain = "." + domain;
    } else if (lower.startsWith("path=")) {
      path = attr.slice(5).trim();
    } else if (lower === "secure") {
      secure = true;
    } else if (lower.startsWith("max-age=")) {
      const maxAge = parseInt(attr.slice(8).trim(), 10);
      if (!isNaN(maxAge)) {
        expiry = Math.floor(Date.now() / 1000) + maxAge;
      }
    } else if (lower.startsWith("expires=")) {
      const date = new Date(attr.slice(8).trim());
      if (!isNaN(date.getTime())) {
        expiry = Math.floor(date.getTime() / 1000);
      }
    }
  }

  if (expiry === 0) {
    expiry = Math.floor(Date.now() / 1000) + 86400 * 365;
  }

  return { domain, path, secure, expiry, name, value };
}

export function withConsent(cookieHeader: string): string {
  const parts = cookieHeader ? cookieHeader.split("; ") : [];
  const name = (p: string) => p.slice(0, p.indexOf("="));
  if (parts.some((p) => name(p) === "SAPISID" || name(p) === "__Secure-3PAPISID")) return cookieHeader;
  const socs = parts.find((p) => name(p) === "SOCS");
  if (socs && !socs.startsWith("SOCS=CAA")) return cookieHeader;
  return [...parts.filter((p) => name(p) !== "SOCS"), "SOCS=CAI"].join("; ");
}

async function fetchGuestCookies(): Promise<GuestCookie[]> {
  const res = await fetch("https://www.youtube.com", {
    headers: { "User-Agent": USER_AGENT, Cookie: withConsent("") },
    redirect: "follow",
  });

  const setCookieHeaders = res.headers.getSetCookie();
  const cookies: GuestCookie[] = [];

  for (const header of setCookieHeaders) {
    const parsed = parseSetCookie(header);
    if (parsed) cookies.push(parsed);
  }

  return cookies;
}

function saveFreshGuest(profile: string, fresh: GuestCookie[]): GuestCookie[] {
  const now = loadGuestCookies(profile);
  if (now.length > 0) return now;
  if (fresh.length > 0) saveGuestCookies(profile, fresh);
  return fresh;
}

function saveGuestCookies(profile: string, cookies: GuestCookie[]): void {
  mkdirSync(profilesDir(), { recursive: true, mode: 0o700 });
  writeFileAtomic(cookiesJsonPath(profile), JSON.stringify(cookies, null, 2));
}

function loadGuestCookies(profile: string): GuestCookie[] {
  try {
    const raw = readFileSync(cookiesJsonPath(profile), "utf-8");
    const cookies: GuestCookie[] = JSON.parse(raw);
    const now = Math.floor(Date.now() / 1000);
    return cookies.filter((c) => c.expiry > now);
  } catch {
    return [];
  }
}

export function mergeGuestCookies(profile: string, incoming: GuestCookie[]): void {
  checkProfileName(profile);
  const now = Math.floor(Date.now() / 1000);
  const newCookies = youtubeCookies(incoming).filter((c) => c.expiry > now);
  if (newCookies.length === 0) return;

  const stored = loadGuestCookies(profile);
  const map = new Map<string, GuestCookie>();
  for (const c of stored) map.set(`${c.domain}\t${c.name}`, c);

  const newNames: string[] = [];
  const updatedNames: string[] = [];
  for (const c of newCookies) {
    const key = `${c.domain}\t${c.name}`;
    if (map.has(key)) updatedNames.push(c.name);
    else newNames.push(c.name);
    map.set(key, c);
  }

  const merged = Array.from(map.values());
  saveGuestCookies(profile, merged);
  cachedCookies.set(profile, merged.map((c) => ({ domain: c.domain, name: c.name, value: c.value })));

  if (newNames.length > 0) console.log(`[guest-cookies:${profile}] New cookies: ${newNames.join(", ")}`);
  if (updatedNames.length > 0) console.log(`[guest-cookies:${profile}] Updated cookies: ${updatedNames.join(", ")}`);
  console.log(`[guest-cookies:${profile}] Total: ${merged.length} cookies`);
}

export function captureResponseCookies(profile: string, res: Response): void {
  const setCookieHeaders = res.headers.getSetCookie();
  if (!setCookieHeaders || setCookieHeaders.length === 0) return;

  const cookies: GuestCookie[] = [];
  for (const header of setCookieHeaders) {
    const parsed = parseSetCookie(header);
    if (parsed) cookies.push(parsed);
  }

  if (cookies.length > 0) {
    console.log(`[guest-cookies:${profile}] Captured ${cookies.length} cookies from ${new URL(res.url).pathname}`);
    mergeGuestCookies(profile, cookies);
  }
}

export function parseNetscapeCookieFile(path: string): GuestCookie[] {
  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch {
    return [];
  }
  return parseNetscapeCookies(raw);
}

export function parseNetscapeCookies(raw: string): GuestCookie[] {
  const cookies: GuestCookie[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("#") || !line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 7) continue;
    let expiry = parseInt(parts[4], 10) || 0;
    if (expiry === 0) {
      expiry = Math.floor(Date.now() / 1000) + 86400 * 365;
    }
    cookies.push({
      domain: parts[0].trim(),
      path: parts[2].trim(),
      secure: parts[3].trim() === "TRUE",
      expiry,
      name: parts[5].trim(),
      value: parts[6].trim(),
    });
  }
  return cookies;
}

export const CHROMIUM_WIN: Record<string, { app: string[]; data: string[] }> = {
  chrome: { app: ["Google", "Chrome", "Application", "chrome.exe"], data: ["Google", "Chrome", "User Data"] },
  edge: { app: ["Microsoft", "Edge", "Application", "msedge.exe"], data: ["Microsoft", "Edge", "User Data"] },
  brave: { app: ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"], data: ["BraveSoftware", "Brave-Browser", "User Data"] },
  chromium: { app: ["Chromium", "Application", "chrome.exe"], data: ["Chromium", "User Data"] },
};

export function chromiumOnWindows(browser: string, env: Record<string, string | undefined> = process.env,
                                  exists: (p: string) => boolean = existsSync): { exe: string | null; dataDir: string | null } {
  const at = CHROMIUM_WIN[browser.toLowerCase()];
  if (!at) return { exe: null, dataDir: null };
  const local = env.LOCALAPPDATA || "";
  const roots = [local, env.PROGRAMFILES || "", env["PROGRAMFILES(X86)"] || ""].filter(Boolean);
  const exe = roots.map((r) => win32.join(r, ...at.app)).find((p) => exists(p)) ?? null;
  const data = local ? win32.join(local, ...at.data) : "";
  return { exe, dataDir: data && exists(data) ? data : null };
}

function exited(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms);
    child.once("exit", () => { clearTimeout(t); resolve(true); });
  });
}

async function endChrome(child: ChildProcess, pipe: CdpPipe | null): Promise<void> {
  pipe?.call("Browser.close", {}, 5000).catch(() => { });
  if (await exited(child, 5000)) return;
  if (process.platform === "win32" && child.pid !== undefined)
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else child.kill("SIGKILL");
  await exited(child, 3000);
}

export async function readChromeCookies(chromeExe: string, chromeDataDir: string, timeoutMs = 20000,
                                        browser = "chrome"): Promise<any[]> {
  assertBrowserAllowed(browser);
  assertNotRealProfile(chromeDataDir);
  const tmpDir = makeTempDir("melo-chrome-");
  let chrome: ChildProcess | null = null;
  let pipe: CdpPipe | null = null;
  try {
    mkdirSync(join(tmpDir, "Default", "Network"), { recursive: true });
    const localStateSrc = join(chromeDataDir, "Local State");
    if (existsSync(localStateSrc)) cpSync(localStateSrc, join(tmpDir, "Local State"));
    const cookiesSrc = existsSync(join(chromeDataDir, "Default", "Network", "Cookies"))
      ? join(chromeDataDir, "Default", "Network", "Cookies")
      : join(chromeDataDir, "Default", "Cookies");
    if (!existsSync(cookiesSrc)) throw new Error("Chrome Cookies file not found");
    cpSync(cookiesSrc, join(tmpDir, "Default", "Network", "Cookies"));
    const journalSrc = cookiesSrc + "-journal";
    if (existsSync(journalSrc)) cpSync(journalSrc, join(tmpDir, "Default", "Network", "Cookies-journal"));

    const proc = spawn(chromeExe, [
      `--user-data-dir=${tmpDir}`,
      "--remote-debugging-pipe",
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--disable-features=Translate",
      "--disable-extensions",
      "--disable-sync",
      "about:blank",
    ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });
    chrome = proc;
    trackChild(proc);
    pipe = new CdpPipe(proc.stdio[3] as Writable, proc.stdio[4] as Readable);
    const asked = pipe.call<{ cookies?: unknown }>("Storage.getCookies", {}, timeoutMs);

    return await new Promise<any[]>((resolve, reject) => {
      proc.once("error", reject);
      proc.once("exit", () => reject(new Error("Chrome exited before answering")));
      asked.then(
        (r) => Array.isArray(r?.cookies) ? resolve(r.cookies) : reject(new Error("No cookies in response")),
        (e: Error) => reject(e.message.endsWith("timed out") ? new Error("Chrome did not answer") : e),
      );
    });
  } finally {
    if (chrome) await endChrome(chrome, pipe);
    pipe?.dispose();
    removeTempDir(tmpDir);
  }
}

async function importChromiumViaCDP(browser: string, profile: string): Promise<number> {
  assertBrowserAllowed(browser);
  const { exe, dataDir } = chromiumOnWindows(browser);
  if (!exe) throw new Error(`${browser} not found`);
  if (!dataDir) throw new Error(`${browser} user data not found`);

  const ytCookies = fromCdpCookies(await readChromeCookies(exe, dataDir, 20000, browser));
  assertBrowserAllowed(browser);
  if (ytCookies.length > 0) {
    mergeGuestCookies(profile, ytCookies);
    console.log(`[guest-cookies:${profile}] Imported ${ytCookies.length} cookies from ${browser} via CDP`);
  }
  return ytCookies.length;
}

export function fromCdpCookies(raw: any[]): GuestCookie[] {
  return youtubeCookies(cdpToJar(raw));
}

export function cdpToJar(raw: unknown[]): GuestCookie[] {
  return raw.filter((c: any) => typeof c?.domain === "string" && typeof c?.name === "string")
    .map((c: any) => ({
      domain: c.domain.startsWith(".") ? c.domain : "." + c.domain,
      path: c.path || "/",
      secure: c.secure || false,
      expiry: c.expires > 0 ? Math.floor(c.expires) : Math.floor(Date.now() / 1000) + 86400 * 365,
      name: c.name,
      value: String(c.value ?? ""),
    }));
}

export function youtubeCookies<T extends { domain: string }>(cookies: T[]): T[] {
  return cookies.filter((c) => isYoutubeHost(c.domain));
}

export const KEYRING_FAILED =
  /kwallet-query (failed|command not found)|failed to read from keyring|failed to read NetworkWallet|exception (while obtaining NetworkWallet|running kwallet-query)|secretstorage not available/i;

const SIGN_IN_COOKIE = /^(SAPISID|APISID|SID|HSID|SSID|LOGIN_INFO|__Secure-[13]P(API)?SID)$/;
export function hasSignInCookie(cookies: { name: string }[]): boolean {
  return cookies.some((c) => SIGN_IN_COOKIE.test(c.name));
}
export function jarSignedIn(profile: string): boolean {
  return hasSignInCookie(loadGuestCookies(profile));
}

export class KeyringError extends Error {
  constructor(readonly stderr: string) { super("the browser's keyring gave no key"); }
}

const DUMP_TIMEOUT_MS = 45000;

let fifoAllowed = true;
let chromiumCdp = true;
export function readChromiumOverCdpForTest(on: boolean): void { chromiumCdp = on; }
export function readFirefoxDirectForTest(on: boolean): void { setFirefoxDirect(on); }
export function useFifoForTest(on: boolean): void { fifoAllowed = on; }

export function makeFifo(path: string): boolean {
  if (process.platform === "win32") return false;
  try { return spawnSync("mkfifo", ["-m", "600", path], { stdio: "ignore", windowsHide: true }).status === 0; }
  catch { return false; }
}

export async function readThroughFifo(path: string, run: () => Promise<unknown>): Promise<{ text: string; error: unknown }> {
  const rfd = openSync(path, fsc.O_RDONLY | fsc.O_NONBLOCK);
  const wfd = openSync(path, fsc.O_WRONLY | fsc.O_NONBLOCK);
  chmodSync(path, 0o200);
  const pipe = new Socket({ fd: rfd, readable: true, writable: false });
  const chunks: Buffer[] = [];
  const ended = new Promise<void>((resolve) => {
    pipe.on("data", (c: Buffer) => chunks.push(c));
    pipe.on("end", resolve);
    pipe.on("close", () => resolve());
    pipe.on("error", () => resolve());
  });
  let error: unknown = null;
  try { await run(); } catch (e) { error = e; }
  closeSync(wfd);
  await ended;
  pipe.destroy();
  return { text: Buffer.concat(chunks).toString("utf-8"), error };
}

export async function dumpBrowserCookies(browser: string): Promise<GuestCookie[]> {
  return readCookiesWhere(browser, isYoutubeHost, hasSignInCookie, assertBrowserAllowed);
}

export async function siteBrowserCookies(browser: string, site: string, probe?: BrowserProbe): Promise<GuestCookie[]> {
  const s = site.toLowerCase();
  const keep = (domain: string) => { const d = domain.replace(/^\./, "").toLowerCase(); return d === s || d.endsWith("." + s); };
  const allowed = (b: string) => { if (!browserAllowed(b)) throw new BrowserNotAllowedError(b); };
  return readCookiesWhere(browser, keep, (got) => got.length > 0, allowed, probe);
}

async function readCookiesWhere(browser: string, keep: (domain: string) => boolean,
                                signedIn: (cookies: GuestCookie[]) => boolean, allowed: (browser: string) => void,
                                probe?: BrowserProbe): Promise<GuestCookie[]> {
  allowed(browser);
  if (process.platform === "win32" && isChromium(browser) && chromiumCdp) {
    const { exe, dataDir: dir } = chromiumOnWindows(browser);
    if (exe && dir) {
      const got = cdpToJar(await readChromeCookies(exe, dir, 20000, browser.toLowerCase())).filter((c) => keep(c.domain));
      allowed(browser);
      return got;
    }
  }
  if (browser === "firefox" && firefoxDirectOn() && canReadFirefox()) {
    const db = newestFirefoxCookieDb(probe ? firefoxRoots(probe) : firefoxRoots());
    if (db) {
      let got: GuestCookie[] | null = null;
      try { got = readFirefoxCookies(db, keep); }
      catch (e) { console.error(`[guest-cookies] firefox read through yt-dlp: ${String(e).split("\n")[0]}`); }
      if (got) { allowed(browser); return got; }
    }
  }
  const dir = makeTempDir("melo-cookies-");
  const file = join(dir, "cookies.txt");
  const args = ["--cookies-from-browser", browser, "--cookies", file, "--skip-download", "--flat-playlist", "about:blank"];
  let stderr = "";
  const run = async (): Promise<void> => {
    try { stderr = (await ytdlp(args, { timeout: DUMP_TIMEOUT_MS })).stderr; }
    catch (e: any) { stderr = String(e?.stderr ?? ""); throw e; }
  };
  try {
    let all: GuestCookie[];
    let exitError: any = null;
    if (fifoAllowed && process.getuid?.() !== 0 && makeFifo(file)) {
      const got = await readThroughFifo(file, run);
      exitError = got.error;
      all = parseNetscapeCookies(got.text);
    } else {
      writeFileSync(file, "# Netscape HTTP Cookie File\n", { mode: 0o600 });
      try { await run(); } catch (e) { exitError = e; }
      all = existsSync(file) ? parseNetscapeCookieFile(file) : [];
    }
    allowed(browser);
    const kept = all.filter((c) => keep(c.domain));
    if ((KEYRING_FAILED.test(stderr) || (exitError?.killed && !/^(firefox|safari)/i.test(browser)))
        && !signedIn(kept))
      throw new KeyringError(stderr);
    if (all.length === 0) throw exitError ?? new Error("yt-dlp wrote no cookies");
    return kept;
  } finally {
    removeTempDir(dir);
  }
}

export async function importBrowserCookies(browser: string, profile: string): Promise<number> {
  checkProfileName(profile);
  assertBrowserAllowed(browser);
  let all: GuestCookie[];
  try {
    all = await dumpBrowserCookies(browser);
  } catch (e: any) {
    const stderr = e?.stderr || String(e);
    if (stderr.includes("Failed to decrypt with DPAPI")) {
      if (process.platform === "win32" && isChromium(browser)) {
        console.log(`[guest-cookies] DPAPI failed, trying ${browser} over CDP...`);
        return importChromiumViaCDP(browser.toLowerCase(), profile);
      }
      throw new Error("Failed to decrypt with DPAPI");
    }
    throw e;
  }

  assertBrowserAllowed(browser);
  const ytCookies = youtubeCookies(all);
  if (ytCookies.length > 0) {
    mergeGuestCookies(profile, ytCookies);
    console.log(`[guest-cookies:${profile}] Imported ${ytCookies.length} cookies from ${browser}`);
  }
  return ytCookies.length;
}

export async function getGuestCookies(profile: string): Promise<Cookie[]> {
  checkProfileName(profile);
  const cached = cachedCookies.get(profile);
  if (cached) return cached;

  let stored = loadGuestCookies(profile);
  if (stored.length === 0) {
    console.log(`[guest-cookies:${profile}] No stored cookies, fetching fresh...`);
    const fresh = await fetchGuestCookies();
    stored = saveFreshGuest(profile, fresh);
    if (stored === fresh && fresh.length > 0) console.log(`[guest-cookies:${profile}] Saved ${stored.length} cookies`);
  } else {
    console.log(`[guest-cookies:${profile}] Loaded ${stored.length} cookies from disk`);
  }

  const result = stored.map((c) => ({ domain: c.domain, name: c.name, value: c.value }));
  cachedCookies.set(profile, result);
  return result;
}

function netscapeBody(cookies: GuestCookie[]): string {
  const lines = ["# Netscape HTTP Cookie File"];
  for (const c of cookies) {
    const flag = c.domain.startsWith(".") ? "TRUE" : "FALSE";
    const secureTxt = c.secure ? "TRUE" : "FALSE";
    lines.push(`${c.domain}\t${flag}\t${c.path}\t${secureTxt}\t${c.expiry}\t${c.name}\t${c.value}`);
  }
  return lines.join("\n") + "\n";
}

const BROWSER_JAR_MS = 30 * 60 * 1000;
const browserJars = new Map<string, { at: number; body: string }>();
function browserJarPath(browser: string): string {
  return join(dataDir(), "browser-cookies", `${browser.toLowerCase().replace(/[^a-z]/g, "")}.txt`);
}

export async function writeBrowserCookieFile(browser: string): Promise<string> {
  assertBrowserAllowed(browser);
  let jar = browserJars.get(browser);
  if (!jar || Date.now() - jar.at > BROWSER_JAR_MS) {
    jar = { at: Date.now(), body: netscapeBody(await dumpBrowserCookies(browser)) };
    assertBrowserAllowed(browser);
    browserJars.set(browser, jar);
  }
  const path = browserJarPath(browser);
  if (!(existsSync(path) && readFileSync(path, "utf8") === jar.body)) {
    mkdirSync(join(dataDir(), "browser-cookies"), { recursive: true, mode: 0o700 });
    writeFileAtomic(path, jar.body);
  }
  return path;
}

export function dropBrowserCookieFile(browser?: string): void {
  const names = browser ? [browser] : [...browserJars.keys()];
  if (!browser) browserJars.clear(); else browserJars.delete(browser);
  for (const b of names) { try { unlinkSync(browserJarPath(b)); } catch { } }
  if (browser) return;
  let dir = "", left: string[] = [];
  try { dir = join(dataDir(), "browser-cookies"); left = readdirSync(dir).filter((f) => f.endsWith(".txt")); } catch { }
  for (const f of left) { try { unlinkSync(join(dir, f)); } catch { } }
}

const generations = new Map<string, number>();
export function jarGeneration(profile: string): number {
  return generations.get(profile) ?? 0;
}
export function bumpJar(profile: string): void { generations.set(profile, jarGeneration(profile) + 1); }
const bump = bumpJar;

export const GUEST_JAR = "melo:guest-jar:";
const GUEST_JAR_ARG = /^melo:guest-jar:(\d+):(.+)$/;

function guestJarOf(arg: string | undefined): { gen: number; profile: string } | null {
  const m = arg ? GUEST_JAR_ARG.exec(arg) : null;
  return m && validProfileName(m[2]) ? { gen: Number(m[1]), profile: m[2] } : null;
}

export async function guestJarArgs(profile: string): Promise<string[]> {
  checkProfileName(profile);
  const gen = jarGeneration(profile);
  if (loadGuestCookies(profile).length === 0) saveFreshGuest(profile, await fetchGuestCookies());
  return ["--cookies", `${GUEST_JAR}${gen}:${profile}`];
}

export function guestJarHasEntries(arg: string): boolean {
  const j = guestJarOf(arg);
  return j !== null && loadGuestCookies(j.profile).length > 0;
}

export function withGuestJar(args: string[]): { args: string[]; done: (ok: boolean) => void } {
  const at = args.findIndex((a, i) => i > 0 && args[i - 1] === "--cookies" && guestJarOf(a) !== null);
  if (at < 0) return { args, done: () => {} };
  const { gen, profile } = guestJarOf(args[at])!;
  const without = [...args.slice(0, at - 1), ...args.slice(at + 1)];
  let dir: string;
  try { dir = makeTempDir("melo-cookies-"); } catch (e) {
    console.error(`[guest-cookies:${profile}] no folder for the run's jar: ${(e as { code?: string })?.code ?? "error"}`);
    return { args: without, done: () => {} };
  }
  const path = join(dir, "cookies.txt");
  try { writeFileSync(path, netscapeBody(loadGuestCookies(profile)), { mode: 0o600, flag: "wx" }); }
  catch (e) {
    console.error(`[guest-cookies:${profile}] the run's jar was not written: ${(e as { code?: string })?.code ?? "error"}`);
    removeTempDir(dir);
    return { args: without, done: () => {} };
  }
  const done = (ok: boolean): void => {
    try {
      if (ok && gen === jarGeneration(profile)) {
        const back = parseNetscapeCookieFile(path);
        if (back.length > 0) mergeGuestCookies(profile, back);
      }
    } catch { }
    removeTempDir(dir);
  };
  return { args: [...args.slice(0, at), path, ...args.slice(at + 1)], done };
}

export async function resetGuestSession(profile: string): Promise<void> {
  dropGuestSession(profile);
  await freshGuestSession(profile);
}

export function dropGuestSession(profile: string): void {
  checkProfileName(profile);
  bump(profile);
  cachedCookies.delete(profile);
  for (const p of [cookiesJsonPath(profile), cookiesTxtPath(profile)]) {
    try { unlinkSync(p); } catch (e) { if ((e as NodeJS.ErrnoException)?.code !== "ENOENT") throw e; }
  }
}

export async function freshGuestSession(profile: string): Promise<void> {
  console.log(`[guest-cookies:${profile}] Session reset, fetching fresh cookies...`);
  const fresh = await fetchGuestCookies();
  if (fresh.length > 0) {
    saveGuestCookies(profile, fresh);
    console.log(`[guest-cookies:${profile}] New session: ${fresh.length} cookies`);
  }
  cachedCookies.set(profile, fresh.map((c) => ({ domain: c.domain, name: c.name, value: c.value })));
}

export function clearGuestCache(profile?: string): void {
  if (profile) {
    cachedCookies.delete(profile);
  } else {
    cachedCookies.clear();
  }
}

export async function createProfile(name: string, from?: string): Promise<void> {
  name = checkProfileName(name);
  refuseTaken(name);
  if (from !== undefined) {
    const source = checkProfileName(from);
    const copy = loadGuestCookies(source);
    if (!hasSignInCookie(copy)) throw new Error(`${source} is not signed in`);
    saveGuestCookies(name, copy);
    cachedCookies.set(name, copy.map((c) => ({ domain: c.domain, name: c.name, value: c.value })));
    console.log(`[guest-cookies] Created profile ${name} with ${source}'s sign-in`);
    return;
  }
  console.log(`[guest-cookies] Creating profile: ${name}`);
  const fresh = await fetchGuestCookies();
  refuseTaken(name);
  saveGuestCookies(name, fresh);
  console.log(`[guest-cookies:${name}] Created with ${fresh.length} cookies`);
  if (fresh.length > 0) cachedCookies.set(name, fresh.map((c) => ({ domain: c.domain, name: c.name, value: c.value })));
  else cachedCookies.delete(name);
}

export function deleteProfile(name: string): void {
  checkProfileName(name);
  console.log(`[guest-cookies] Deleting profile: ${name}`);
  bump(name);
  cachedCookies.delete(name);
  try { unlinkSync(cookiesJsonPath(name)); } catch { }
  try { unlinkSync(cookiesTxtPath(name)); } catch { }
}

export function renameProfile(oldName: string, newName: string): void {
  oldName = checkProfileName(oldName);
  newName = checkProfileName(newName);
  refuseTaken(newName, oldName);
  console.log(`[guest-cookies] Renaming profile: ${oldName} → ${newName}`);
  bump(oldName);
  bump(newName);
  const cached = cachedCookies.get(oldName);
  if (cached) {
    cachedCookies.set(newName, cached);
    cachedCookies.delete(oldName);
  }

  try {
    if (existsSync(cookiesJsonPath(oldName))) {
      renameSync(cookiesJsonPath(oldName), cookiesJsonPath(newName));
    }
  } catch (err) {
    console.error(`[guest-cookies] Failed to rename JSON:`, err);
  }

  try {
    if (existsSync(cookiesTxtPath(oldName))) {
      renameSync(cookiesTxtPath(oldName), cookiesTxtPath(newName));
    }
  } catch (err) {
    console.error(`[guest-cookies] Failed to rename TXT:`, err);
  }
}
