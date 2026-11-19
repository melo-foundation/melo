// PO token minting (BotGuard / Web Anti-Abuse). Without a valid Proof-of-Origin
// token, googlevideo 403s every byte past a per-file wall (~27-50% in), so
// playback dies a minute in and scrubbing fails. YouTube validates the token,
// so a shape-valid placeholder is not enough. One BotGuard run (~2s) per
// integrity token (~12h), then per-video tokens mint in ~0ms, so the minter is
// cached, never set up per track. On Memory Low it runs in a worker thread
// (potoken-worker.ts), ended after 10 idle minutes: ~25 MB back while released.

import { Worker } from "worker_threads";
import { log } from "./rpc";
import { withConsent } from "./guest-cookies";

interface Minter {
  mintAsWebsafeString(contentBinding: string): Promise<string>;
}

interface Session {
  visitorData: string;
  expiresAt: number;
  /** a worker session, which can be ended to give its memory back */
  releasable: boolean;
  mint(binding: string): Promise<string>;
  end(): void;
}

// Refresh a little before the reported TTL so a long queue never mints against
// an integrity token that expires mid-track.
const TTL_SAFETY_MS = 30 * 60 * 1000;
const RELEASE_AFTER_MS = 10 * 60 * 1000;

let session: Promise<Session> | null = null;
let refreshTimer: NodeJS.Timeout | null = null;
let idleTimer: NodeJS.Timeout | null = null;

function low(): boolean {
  return (loadSettings().ui as { memory?: unknown } | undefined)?.memory === "low";
}

async function createSession(): Promise<Session> {
  const { JSDOM } = await import("jsdom");
  const { getChallenge, BotGuardClient } = await import("bgutils-js/botguard");
  const { WebPoMinter } = await import("bgutils-js/webpo");

  // The token is bound to an identity; YouTube's own homepage issues one.
  const html = await (await fetch("https://www.youtube.com", {
    headers: { "User-Agent": BROWSER_UA, Cookie: withConsent("") },
  })).text();
  const m = /"visitorData":"([^"]+)"/.exec(html);
  if (!m) throw new Error("no visitorData on youtube.com");
  const visitorData = JSON.parse(`"${m[1]}"`) as string;

  installDom(new JSDOM("<!doctype html><html><body></body></html>",
    { url: "https://www.youtube.com/" }) as never);

  const challenge = await getChallenge({
    requestKey: REQUEST_KEY,
    fetchFunction: fetch as never,
  });
  const js = challenge.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
  if (!js) throw new Error("challenge carried no interpreter");
  new Function(js)();

  const client = await BotGuardClient.create({
    program: challenge.program,
    globalName: challenge.globalName,
    globalObject: globalThis,
  });

function expiry(ttlSecs: number): number {
  return Date.now() + Math.max(ttlSecs * 1000 - TTL_SAFETY_MS, 60_000);
}

async function inProcess(): Promise<Session> {
  const { visitorData, ttlSecs, minter, page } = await createMinter(withConsent(""));
  noteClientVersion(page);
  log(`[potoken] session ready (ttl ${ttlSecs}s)`);
  return {
    visitorData, expiresAt: expiry(ttlSecs), releasable: false,
    mint: (b) => minter.mintAsWebsafeString(b), end: () => {},
  };
}

function getSession(): Promise<Session> {
  if (!session) session = createSession().catch((e) => { session = null; throw e; });
  return session.then((s) => {
    if (Date.now() < s.expiresAt) return s;
    session = null;
    return getSession();
  });
}

export interface PoToken { token: string; visitorData: string }

export interface PoTokenSession {
  visitorData: string;
  /** Mint for an arbitrary binding: the visitor id for a session token, or a
   *  video id for the `pot=` that goes on a stream URL. The two are NOT
   *  interchangeable — a session-bound token on a stream URL is walled. */
  mint(binding: string): Promise<string>;
}

/** The live minter, or null if BotGuard is unreachable. */
export async function poTokenSession(): Promise<PoTokenSession | null> {
  try {
    const s = await getSession();
    return { visitorData: s.visitorData, mint: (b) => s.mint(b) };
  } catch (e) {
    log(`[potoken] session unavailable: ${String(e).split("\n")[0]}`);
    return null;
  }
}

/** Mint a gvs PO token bound to `videoId`, or null if BotGuard is unreachable.
 *  Callers fall back to resolving without one (which still plays the opening
 *  of a track) rather than failing the request outright. */
export async function mintPoToken(videoId: string): Promise<PoToken | null> {
  try {
    const s = await getSession();
    return { token: await s.mint(videoId), visitorData: s.visitorData };
  } catch (e) {
    log(`[potoken] mint failed: ${String(e).split("\n")[0]}`);
    return null;
  }
}

/** Build the BotGuard session ahead of the first play: its ~2s setup is pure
 *  latency on whatever track is clicked first. Called at initialize, and while
 *  released, whenever the user is about to pick something. */
export function warmPoTokenSession(): void {
  if (session) { armRelease(); return; }
  const t0 = Date.now();
  getSession().then(
    () => log(`[potoken] prewarmed in ${Date.now() - t0}ms`),
    () => { /* mintPoToken() logs and retries on demand */ },
  );
}

/** A released Low session built again as the user browses or points at a track. */
export function warmReleasedPoTokenSession(): void {
  if (releaseAfterMs()) warmPoTokenSession();
}
