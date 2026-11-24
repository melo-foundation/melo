// The clientVersion melo sends YouTube: the one youtube.com's own page names, read
// from every page melo already fetches, and YouTube Music's, read from its page once
// a day in the background; FALLBACK_DATE until one has been read.
// A version months old is answered with older layouts, or refused.

import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { dataDir } from "./env";
import { withConsent } from "./guest-cookies";
import { USER_AGENT } from "./platform";

const FALLBACK_DATE = "20260301";

let web = "";
let music = "";

/** WEB's clientVersion (2.YYYYMMDD.00.00). */
export function webClientVersion(): string { return web || `2.${FALLBACK_DATE}.00.00`; }
/** WEB_REMIX's clientVersion (1.YYYYMMDD.01.00), YouTube Music's web client. */
export function musicClientVersion(): string { return music || `1.${FALLBACK_DATE}.01.00`; }

const VERSION = /"INNERTUBE_CLIENT_VERSION":"([12]\.\d{8}\.\d{2}\.\d{2})"/;
const NAME = /"INNERTUBE_CLIENT_NAME":"(WEB|WEB_REMIX)"/;

function versionOn(html: string): { name: string; v: string } | null {
  const v = VERSION.exec(html)?.[1], name = NAME.exec(html)?.[1];
  if (!v || !name) return null;
  if (name === "WEB" && v.startsWith("2.")) return { name, v };
  if (name === "WEB_REMIX" && v.startsWith("1.")) return { name, v };
  return null;
}

/** The part of a page noteClientVersion reads, for a page fetched in another thread. */
export function clientVersionMarks(html: string): string {
  const got = versionOn(html);
  return got ? `"INNERTUBE_CLIENT_VERSION":"${got.v}" "INNERTUBE_CLIENT_NAME":"${got.name}"` : "";
}

/** Keep the clientVersion a youtube.com or music.youtube.com page names. */
export function noteClientVersion(html: string): void {
  const got = versionOn(html);
  if (got?.name === "WEB") web = got.v;
  else if (got) music = got.v;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const cacheFile = () => join(dataDir(), "client-version.json");

/** YouTube Music's version: the one kept from today, else its page's, fetched now. */
export async function refreshMusicClientVersion(now = Date.now()): Promise<void> {
  try {
    const kept = JSON.parse(readFileSync(cacheFile(), "utf8")) as { music?: string; at?: number };
    if (kept.music && /^1\.\d{8}\.\d{2}\.\d{2}$/.test(kept.music)) {
      music = kept.music;
      if (now - (kept.at ?? 0) < DAY_MS) return;
    }
  } catch { /* none kept yet */ }
  try {
    const res = await fetch("https://music.youtube.com", {
      headers: { "User-Agent": USER_AGENT, Cookie: withConsent("") }, signal: AbortSignal.timeout(20000),
    });
    const got = versionOn(await res.text());
    if (got?.name !== "WEB_REMIX") return;
    music = got.v;
    writeFileSync(cacheFile(), JSON.stringify({ music, at: now }));
  } catch { /* the fallback or the kept one stays */ }
}

let ticker: NodeJS.Timeout | null = null;
/** The daily read, off the start's path. */
export function startClientVersionRefresh(delayMs = 30_000): void {
  if (ticker) return;
  setTimeout(() => { void refreshMusicClientVersion(); }, delayMs).unref();
  ticker = setInterval(() => { void refreshMusicClientVersion(); }, DAY_MS);
  ticker.unref();
}

/** @internal */
export function resetClientVersionForTest(): void { web = ""; music = ""; }
