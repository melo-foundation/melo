// Which browsers melo may read (cookies, storage), per browser, from
// settings.browserAccess. Every read of a browser's files or a yt-dlp
// --cookies-from-browser run checks here first.
import { loadSettings } from "./settings";

export class BrowserNotAllowedError extends Error {
  constructor(readonly browser: string) { super(`reading ${browser} is not allowed`); }
}

/** The browser yt-dlp names in BROWSER[+KEYRING][:PROFILE][::CONTAINER]. */
export function browserKey(spec: string): string {
  return String(spec ?? "").split(/[+:]/)[0].trim().toLowerCase();
}

let override: ((browser: string) => boolean) | null = null;
/** @internal test seam; null restores the settings check. */
export function setBrowserAccessForTest(f: ((browser: string) => boolean) | null): void { override = f; }

export function browserAllowed(browser: string): boolean {
  const b = browserKey(browser);
  if (!b) return false;
  if (override) return override(b);
  return loadSettings().browserAccess?.[b] === true;
}

export function assertBrowserAllowed(browser: string): void {
  if (!browserAllowed(browser)) throw new BrowserNotAllowedError(browserKey(browser));
}

const FROM_BROWSER = "--cookies-from-browser";

// yt-dlp's optparse takes any unique prefix of a long option: past "--cookies"
// (its own option) every prefix of --cookies-from-browser is that option.
function readsBrowser(opt: string): boolean {
  return opt.length > "--cookies".length && FROM_BROWSER.startsWith(opt);
}

/** The browsers a yt-dlp argv reads through --cookies-from-browser, spelled
 *  whole or as any prefix yt-dlp expands to it, spaced or with "=". */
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

/** The browsers whose access a patch turns off. */
export function revokedBy(before: Record<string, boolean> | undefined,
                          after: Record<string, boolean> | undefined): string[] {
  return Object.keys(before ?? {}).filter((b) => before![b] === true && after?.[b] !== true);
}

/** What an identity on a browser turned off goes back to: the account to
 *  Guest, streams to the account's own cookies. */
export function fallbackAfterRevoke(s: { browser: string; cookieSource: string; streamCookieSource: string },
                                    revoked: string[]): { cookieSource?: "guest"; streamCookieSource?: "same" } {
  if (!revoked.includes(browserKey(s.browser))) return {};
  const out: { cookieSource?: "guest"; streamCookieSource?: "same" } = {};
  if (s.cookieSource === "browser") out.cookieSource = "guest";
  if (s.streamCookieSource === "browser") out.streamCookieSource = "same";
  return out;
}
