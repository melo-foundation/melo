import { envSet } from "./env";
import { loadSettings } from "./settings";

export class BrowserNotAllowedError extends Error {
  constructor(readonly browser: string) { super(`reading ${browser} is not allowed`); }
}

export function browserKey(spec: string): string {
  return String(spec ?? "").split(/[+:]/)[0].trim().toLowerCase();
}

let override: ((browser: string) => boolean) | null = null;
export function setBrowserAccessForTest(f: ((browser: string) => boolean) | null): void { override = f; }

export function browserAllowed(browser: string): boolean {
  const b = browserKey(browser);
  if (!b) return false;
  if (override) return override(b);
  return loadSettings().browserAccess?.[b] === true;
}

function legacyOff(): boolean {
  if (override && !envSet()) return false;
  return loadSettings().legacyLogin === "off";
}

export function browserCookiesAllowed(browser: string): boolean {
  return !legacyOff() && browserAllowed(browser);
}

export function assertBrowserAllowed(browser: string): void {
  if (!browserCookiesAllowed(browser)) throw new BrowserNotAllowedError(browserKey(browser));
}

const FROM_BROWSER = "--cookies-from-browser";

function readsBrowser(opt: string): boolean {
  return opt.length > "--cookies".length && FROM_BROWSER.startsWith(opt);
}

export function cookieBrowsersIn(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const eq = a.indexOf("=");
    if (eq > 0 && a.startsWith("--") && readsBrowser(a.slice(0, eq))) out.push(browserKey(a.slice(eq + 1)));
    else if (readsBrowser(a)) out.push(i + 1 < args.length ? browserKey(args[++i]) : "");
  }
  return out;
}

export function revokedBy(before: Record<string, boolean> | undefined,
                          after: Record<string, boolean> | undefined): string[] {
  return Object.keys(before ?? {}).filter((b) => before![b] === true && after?.[b] !== true);
}

export function fallbackAfterRevoke(s: { browser: string; cookieSource: string; streamCookieSource: string },
                                    revoked: string[]): { cookieSource?: "guest"; streamCookieSource?: "same" } {
  if (!revoked.includes(browserKey(s.browser))) return {};
  const out: { cookieSource?: "guest"; streamCookieSource?: "same" } = {};
  if (s.cookieSource === "browser") out.cookieSource = "guest";
  if (s.streamCookieSource === "browser") out.streamCookieSource = "same";
  return out;
}

export function legacyEvidence(s: { browserAccess?: Record<string, boolean>; cookieSource: string; streamCookieSource: string },
                               signedInJars: boolean): boolean {
  return Object.keys(s.browserAccess ?? {}).length > 0 || s.cookieSource === "browser"
    || s.streamCookieSource === "browser" || signedInJars;
}

export function fallbackAfterLegacyOff(s: { browser: string; cookieSource: string; streamCookieSource: string }):
    { cookieSource?: "guest"; streamCookieSource?: "same" } {
  return fallbackAfterRevoke(s, [browserKey(s.browser)]);
}
