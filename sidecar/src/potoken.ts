import { failureDetail } from "./net-error";
import { Worker } from "worker_threads";
import { log } from "./rpc";
import { withConsent } from "./guest-cookies";
import { helpersLevel } from "./memory-levers";
import { createMinter } from "./potoken-minter";
import { backgroundTurn } from "./cpu-budget";
import { noteTokenFailure } from "./stream-stats";
import { noteClientVersion } from "./client-version";
import type { FromWorker, ToWorker } from "./potoken-worker";

interface Session {
  visitorData: string;
  expiresAt: number;
  releasable: boolean;
  mint(binding: string): Promise<string>;
  end(): void;
}

const TTL_SAFETY_MS = 30 * 60 * 1000;
const RELEASE_AFTER_MS = 10 * 60 * 1000;

let session: Promise<Session> | null = null;
let refreshTimer: NodeJS.Timeout | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let levelSeen = "";

const memoryLevel = (): string => helpersLevel();

function releaseAfterMs(): number {
  if (memoryLevel() === "smooth") return 0;
  const env = Number(process.env.MELO_POTOKEN_RELEASE_MS);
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

function createSession(): Promise<Session> {
  levelSeen = memoryLevel();
  return releaseAfterMs() ? inWorker() : inProcess();
}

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
      if (Date.now() + 60_000 < s.expiresAt + TTL_SAFETY_MS) armRefresh(s, Date.now() + 60_000);
    });
  }, Math.max(at - Date.now(), 0));
  refreshTimer.unref();
}

function armRelease(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const ms = releaseAfterMs();
  if (!ms || !session) return;
  const held = session;
  idleTimer = setTimeout(() => {
    void held.then(async (s) => {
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
    if (Date.now() < s.expiresAt + TTL_SAFETY_MS) return s;
    s.end();
    session = null;
    return getSession();
  });
}

export interface PoToken { token: string; visitorData: string }

export interface PoTokenSession {
  visitorData: string;
  mint(binding: string): Promise<string>;
}

export async function poTokenSession(): Promise<PoTokenSession | null> {
  try {
    const s = await getSession();
    return { visitorData: s.visitorData, mint: (b) => s.mint(b) };
  } catch (e) {
    log(`[potoken] session unavailable: ${failureDetail(e)}`);
    noteTokenFailure("session");
    return null;
  }
}

export async function mintPoToken(videoId: string): Promise<PoToken | null> {
  try {
    const s = await getSession();
    return { token: await s.mint(videoId), visitorData: s.visitorData };
  } catch (e) {
    log(`[potoken] mint failed: ${failureDetail(e)}`);
    noteTokenFailure("mint");
    return null;
  }
}

export function warmPoTokenSession(): void {
  if (session) { armRelease(); return; }
  const t0 = Date.now();
  getSession().then(
    () => log(`[potoken] prewarmed in ${Date.now() - t0}ms`),
    () => { },
  );
}

export function warmReleasedPoTokenSession(by = ""): void {
  if (!releaseAfterMs()) return;
  if (!session && by) log(`[potoken] built again for ${by}`);
  warmPoTokenSession();
}

const AHEAD_VALID_MS = 6 * 60 * 60 * 1000;
const AHEAD_REMINT_MS = 30 * 60 * 1000;

const LIBRARY_REMINT_MS = AHEAD_VALID_MS - 2 * 60 * 60 * 1000;

interface Held { token: string; at: number; until: number }
const ahead = new Map<string, Held>();
let wanted: string[] = [];
let library = new Set<string>();
let topping: Promise<void> | null = null;
let wantedChanged = false;

function topUp(s: Session): Promise<void> {
  if (!releaseAfterMs()) return Promise.resolve();
  wantedChanged = true;
  if (topping) return topping;
  let done = false;
  const p: Promise<void> = (async () => {
    try {
      while (wantedChanged) {
        wantedChanged = false;
        const keep = new Set(wanted);
        for (const k of [...ahead.keys()]) if (!keep.has(k)) ahead.delete(k);
        let n = 0;
        for (const id of wanted) {
          const h = ahead.get(id), background = library.has(id);
          if (h && Date.now() - h.at < (background ? LIBRARY_REMINT_MS : AHEAD_REMINT_MS)) continue;
          if (background && !await backgroundTurn((ms) => new Promise((ok) => setTimeout(ok, ms).unref?.()), () => !wantedChanged)) break;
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
  if (!done) topping = p;
  return p;
}

export function setTokensAhead(ids: string[], fromLibrary: string[] = []): void {
  wanted = [...new Set([...ids, ...fromLibrary])];
  const queued = new Set(ids);
  library = new Set(fromLibrary.filter((id) => !queued.has(id)));
  if (!releaseAfterMs()) { ahead.clear(); return; }
  void session?.then((s) => topUp(s), () => {});
}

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

export function heldPoToken(videoId: string): string | null {
  const h = ahead.get(videoId);
  if (!h) return null;
  if (Date.now() < h.until) return h.token;
  ahead.delete(videoId);
  return null;
}

export function dropHeldPoTokens(why: string): void {
  if (!ahead.size) return;
  log(`[potoken] ${ahead.size} held tokens dropped: ${why}`);
  ahead.clear();
}

export function dropHeldPoToken(videoId: string): void {
  ahead.delete(videoId);
}

export function libraryTokensWanted(): boolean {
  return memoryLevel() === "low";
}
