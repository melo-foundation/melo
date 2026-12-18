import { siteBrowserCookies, KeyringError } from "../guest-cookies";
import { readBrowserStorageKeys } from "../browser-storage";
import { browserAllowed, browserKey } from "../browser-access";
import { isChromium, type BrowserProbe } from "../browsers";
import type { GuestCookie } from "../guest-cookies";
import { isPublicSuffix, isRefusedStorageSite } from "./permissions";

export const CHROMIUM_KEEP_MS = 60_000;
const kept = new Map<string, { at: number; cookies: GuestCookie[] }>();
export function forgetBrowserCookies(): void { kept.clear(); }

async function cookiesOf(browser: string, host: string, probe?: BrowserProbe, now = Date.now()): Promise<GuestCookie[]> {
  if (!isChromium(browser)) return siteBrowserCookies(browser, host, probe);
  const k = `${browser.toLowerCase()} ${host}`;
  const hit = kept.get(k);
  if (hit && now - hit.at < CHROMIUM_KEEP_MS) return hit.cookies;
  const cookies = await siteBrowserCookies(browser, host, probe);
  for (const [key, v] of kept) if (now - v.at >= CHROMIUM_KEEP_MS) kept.delete(key);
  kept.set(k, { at: now, cookies });
  return cookies;
}

const SITE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export async function browserCookieValue(browser: string, origin: string, name: string, probe?: BrowserProbe,
                                         now = Date.now()): Promise<string | null> {
  let host: string;
  try { host = new URL(origin).hostname.toLowerCase(); } catch { return null; }
  if (!browser || !browserAllowed(browser)) return null;
  let cookies;
  try { cookies = await cookiesOf(browser, host, probe, now); }
  catch { return null; }
  const hits = cookies.filter((c) => c.name === name)
    .sort((a, b) => a.domain.replace(/^\./, "").length - b.domain.replace(/^\./, "").length);
  return hits.length ? hits[0].value : null;
}

export interface BrowserName { name: string; kind: "cookie" | "storage" }
export interface BrowserNames { browser?: string; allow?: string; names?: BrowserName[]; error?: string }

export async function browserNames(site: string, browser: string, probe?: BrowserProbe): Promise<BrowserNames> {
  const s = String(site ?? "").trim().toLowerCase();
  if (!SITE.test(s)) return { error: `${site} is not a site.` };
  if (isRefusedStorageSite(s)) return { error: `${s} can never be read.` };
  if (isPublicSuffix(s)) return { error: `${s} is a public suffix, not a site.` };
  const b = browserKey(browser);
  if (!b) return { error: "No browser set for your account." };
  if (!browserAllowed(b)) return { browser: b, allow: b };
  const names: BrowserName[] = [];
  try {
    kept.delete(`${b} ${s}`);
    for (const c of await cookiesOf(browser, s, probe))
      if (!names.some((n) => n.kind === "cookie" && n.name === c.name)) names.push({ name: c.name, kind: "cookie" });
  } catch (e) {
    if (e instanceof KeyringError) return { browser: b, error: "The browser's keyring gave no key." };
    return { browser: b, error: `${b} could not be read.` };
  }
  for (const k of readBrowserStorageKeys(browser, `https://${s}`, probe)) names.push({ name: k, kind: "storage" });
  return { browser: b, names };
}
