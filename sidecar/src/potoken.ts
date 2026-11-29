// PO token minting (BotGuard / Web Anti-Abuse). Without a valid Proof-of-Origin
// token, googlevideo 403s every byte past a per-file wall (~27-50% in), so
// playback dies a minute in and scrubbing fails. YouTube validates the token,
// so a shape-valid placeholder is not enough. One BotGuard run (~2s) per
// integrity token (~12h), then per-video tokens mint in ~0ms, so the minter is
// cached, never set up per track. On Memory Balanced and Low it runs in a worker
// thread (potoken-worker.ts), ended after 10 idle minutes: ~25 MB back while
// released. Tokens for what plays next are minted before the release.

import { Worker } from "worker_threads";
import { log } from "./rpc";
import { withConsent } from "./guest-cookies";
import { loadSettings } from "./settings";
import { createMinter } from "./potoken-minter";
import { noteTokenFailure } from "./stream-stats";
import { noteClientVersion } from "./client-version";
import type { FromWorker, ToWorker } from "./potoken-worker";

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
let levelSeen = "";

function memoryLevel(): string {
  return String((loadSettings().ui as { memory?: unknown } | undefined)?.memory ?? "smooth");
}

function releaseAfterMs(): number {
  if (memoryLevel() === "smooth") return 0;
  const env = Number(process.env.MELO_POTOKEN_RELEASE_MS);   // a shorter wait for tests
  return env > 0 ? env : RELEASE_AFTER_MS;
}

function expiry(ttlSecs: number): number {
  return Date.now() + Math.max(ttlSecs * 1000 - TTL_SAFETY_MS, 60_000);
}

async function inProcess(): Promise<Session> {
  const { visitorData, ttlSecs, minter, page, dispose } = await createMinter(withConsent(""));
  noteClientVersion(page);
  log(`[potoken] session ready (ttl ${ttlSecs}s)`);
  return {
    visitorData, expiresAt: expiry(ttlSecs), releasable: false,
    mint: (b) => minter.mintAsWebsafeString(b), end: dispose,
  };
}

function inWorker(): Promise<Session> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./melo-potoken.mjs", import.meta.url),
      { workerData: { cookie: withConsent("") } });
    worker.unref();
    const pending = new Map<number, { ok(t: string): void; fail(e: Error): void }>();
    let next = 0, ready = false;
    worker.on("message", (msg: FromWorker) => {
      if ("ready" in msg) {
        if (!msg.ready) { void worker.terminate(); reject(new Error(msg.error)); return; }
        ready = true;
        noteClientVersion(msg.page);
        log(`[potoken] session ready in a worker (ttl ${msg.ttlSecs}s)`);
        resolve({
          visitorData: msg.visitorData, expiresAt: expiry(msg.ttlSecs), releasable: true,
          mint: (binding) => new Promise((ok, fail) => {
            const id = ++next;
            pending.set(id, { ok, fail });
            worker.postMessage({ id, binding } satisfies ToWorker);
          }),
          end: () => { void worker.terminate(); },
        });
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.token) p.ok(msg.token); else p.fail(new Error(msg.error ?? "mint failed"));
    });
    const died = (e: Error) => {
      for (const p of pending.values()) p.fail(e);
      pending.clear();
      if (!ready) reject(e);
    };
    worker.on("error", died);
    worker.on("exit", (code) => died(new Error(`potoken worker exited (${code})`)));
  });
}

// the level is read when a session is built: a change applies from the next build
function createSession(): Promise<Session> {
  levelSeen = memoryLevel();
  return releaseAfterMs() ? inWorker() : inProcess();
}

// The next session is built beside the old one, which mints until it is ready,
// so no play waits on the ~2s rebuild when the integrity token runs out.
function armRefresh(s: Session, at = s.expiresAt): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    createSession().then((next) => {
      session = Promise.resolve(next);
      s.end();
      armRefresh(next);
      void topUp(next);
      log("[potoken] refreshed before expiry");
    }, (e) => {
      log(`[potoken] refresh failed: ${String(e).split("\n")[0]}`);
      // tried again a minute on; past expiry the next mint builds it instead
      if (Date.now() + 60_000 < s.expiresAt + TTL_SAFETY_MS) armRefresh(s, Date.now() + 60_000);
    });
  }, Math.max(at - Date.now(), 0));
  refreshTimer.unref();
}

// every use pushes a worker session's release back
function armRelease(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const ms = releaseAfterMs();
  if (!ms || !session) return;
  const held = session;
  idleTimer = setTimeout(() => {
    void held.then(async (s) => {
      // an in-process session from before a switch to Low or Balanced goes too
      if (session !== held || !releaseAfterMs()) return;
      await topUp(s);
      if (session !== held || !releaseAfterMs()) return;
      session = null;
      if (refreshTimer) clearTimeout(refreshTimer);
      s.end();
      log(`[potoken] released (${ahead.size} tokens held)`);
    }, () => {});
  }, ms);
  idleTimer.unref();
}

function getSession(): Promise<Session> {
  if (!session) {
    session = createSession().catch((e) => { session = null; throw e; });
    session.then((s) => { armRefresh(s); void topUp(s); }, () => {});
  }
  armRelease();
  return session.then((s) => {
    // a refresh is due from expiresAt; the token itself lasts TTL_SAFETY_MS more
    if (Date.now() < s.expiresAt + TTL_SAFETY_MS) return s;
    // past its expiry without a refresh (a machine that slept): built now
    s.end();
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
    noteTokenFailure("session");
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
    noteTokenFailure("mint");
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
export function warmReleasedPoTokenSession(by = ""): void {
  if (!releaseAfterMs()) return;
  if (!session && by) log(`[potoken] built again for ${by}`);
  warmPoTokenSession();
}

// Tokens minted ahead, for the queue's next tracks (and on Low the library's most
// recently played), so a play while the worker is released waits on nothing.
// A token is bound to its video alone and was accepted up to 6 h old.
const AHEAD_VALID_MS = 6 * 60 * 60 * 1000;
// a loaded session re-mints older tokens, so a release starts with near 6 h on each
const AHEAD_REMINT_MS = 30 * 60 * 1000;

interface Held { token: string; at: number; until: number }
const ahead = new Map<string, Held>();
let wanted: string[] = [];
let topping: Promise<void> | null = null;
let wantedChanged = false;

function topUp(s: Session): Promise<void> {
  if (!releaseAfterMs()) return Promise.resolve();
  wantedChanged = true;
  if (topping) return topping;
  let done = false;
  const p: Promise<void> = (async () => {
    try {
      // a list that changes while minting is taken up on the next pass
      while (wantedChanged) {
        wantedChanged = false;
        const keep = new Set(wanted);
        for (const k of [...ahead.keys()]) if (!keep.has(k)) ahead.delete(k);
        let n = 0;
        for (const id of wanted) {
          const h = ahead.get(id);
          if (h && Date.now() - h.at < AHEAD_REMINT_MS) continue;
          // test switch, local builds only: MELO_POTOKEN_AHEAD_WRONG binds it to another video, so googlevideo refuses it
          const token = await s.mint(MELO_DEV_SWITCHES && process.env.MELO_POTOKEN_AHEAD_WRONG ? `${id}x` : id);
          const at = Date.now();
          ahead.set(id, { token, at, until: Math.min(at + AHEAD_VALID_MS, s.expiresAt + TTL_SAFETY_MS) });
          n++;
        }
        if (n) log(`[potoken] minted ${n} ahead (${ahead.size} held)`);
      }
    } catch (e) {
      log(`[potoken] minting ahead stopped: ${String(e).split("\n")[0]}`);
    } finally {
      done = true;
      topping = null;
    }
  })();
  // a pass with nothing to mint has finished before this line
  if (!done) topping = p;
  return p;
}

/** The videos to hold tokens for, most wanted first. Minted now if the worker is
 *  loaded, else when it next is; never loads it. */
export function setTokensAhead(ids: string[]): void {
  wanted = [...new Set(ids)];
  if (!releaseAfterMs()) { ahead.clear(); return; }
  void session?.then((s) => topUp(s), () => {});
}

/** Settings were saved; if the Memory level moved, Low and Balanced release at the next idle point, Smooth stops releasing. */
export function memoryLevelChanged(): void {
  if (memoryLevel() === levelSeen) return;
  levelSeen = memoryLevel();
  if (!releaseAfterMs()) {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    ahead.clear();
    return;
  }
  if (session) { armRelease(); void session.then((s) => topUp(s), () => {}); }
}

/** A token minted ahead for `videoId`, while it is still good. */
export function heldPoToken(videoId: string): string | null {
  const h = ahead.get(videoId);
  if (!h) return null;
  if (Date.now() < h.until) return h.token;
  ahead.delete(videoId);
  return null;
}

/** One held token failed: the rest are suspect too. */
export function dropHeldPoTokens(why: string): void {
  if (!ahead.size) return;
  log(`[potoken] ${ahead.size} held tokens dropped: ${why}`);
  ahead.clear();
}

export function dropHeldPoToken(videoId: string): void {
  ahead.delete(videoId);
}

/** The memory level asks for library tokens too. */
export function libraryTokensWanted(): boolean {
  return memoryLevel() === "low";
}
