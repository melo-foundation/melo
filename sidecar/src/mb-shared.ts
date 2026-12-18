import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface SharedState {
  pids: Record<string, { at: number; who: string; n?: number }>;
  until: number;
}

const KEEP_MS = 10 * 60_000;
const STALE_LOCK_MS = 2000;

export function sharedFile(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = env.MELO_MB_SHARED;
  if (v === "off") return null;
  if (v) return v;
  return join(env.XDG_RUNTIME_DIR || tmpdir(), "melo-musicbrainz.json");
}

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

export function readShared(file: string, now = Date.now()): SharedState {
  let s: SharedState = { pids: {}, until: 0 };
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    if (j && typeof j === "object") s = { pids: typeof j.pids === "object" && j.pids ? j.pids : {}, until: Number(j.until) || 0 };
  } catch { }
  for (const [pid, e] of Object.entries(s.pids))
    if (!e || typeof e.at !== "number" || now - e.at > KEEP_MS || (Number(pid) !== process.pid && !alive(Number(pid)))) delete s.pids[pid];
  return s;
}

function writeShared(file: string, s: SharedState): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s));
  renameSync(tmp, file);
}

function withLock<T>(file: string, fn: () => T): T | undefined {
  const lock = `${file}.lock`;
  for (let i = 0; i < 2; i++) {
    try { closeSync(openSync(lock, "wx")); }
    catch {
      try { if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) unlinkSync(lock); } catch { }
      continue;
    }
    try { return fn(); } finally { try { unlinkSync(lock); } catch { } }
  }
  return undefined;
}

export function claimTurn(gap: number, who: string, file = sharedFile(), now = Date.now, yieldMs = 0): number {
  if (!file) return 0;
  try { mkdirSync(dirname(file), { recursive: true }); } catch { }
  try {
    const wait = withLock(file, () => {
      const t = now(), s = readShared(file, t);
      const others = Object.entries(s.pids).filter(([pid]) => Number(pid) !== process.pid)
        .map(([, e]) => e.at + (e.who === who ? gap : Math.max(gap, yieldMs)));
      const w = Math.max(s.until, ...others) - t;
      if (w > 0) return w;
      s.pids[String(process.pid)] = { at: t, who, n: (s.pids[String(process.pid)]?.n ?? 0) + 1 };
      writeShared(file, s);
      return 0;
    });
    return wait ?? 50;
  } catch { return 0; }
}

export async function sharedTurn(gap: number, who = process.env.MELO_MB_WHO || "melo", file = sharedFile(),
                                 yieldMs = Number(process.env.MELO_MB_YIELD) || 0): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    const w = claimTurn(gap, who, file, Date.now, yieldMs);
    if (w <= 0) return;
    await new Promise((ok) => setTimeout(ok, Math.min(w, 60_000)));
  }
}

export function sharedHold(until: number, file = sharedFile()): void {
  if (!file) return;
  try {
    withLock(file, () => {
      const s = readShared(file);
      if (until > s.until) { s.until = until; writeShared(file, s); }
    });
  } catch { }
}

export function noteRequest(key: number, who: string, at = Date.now(), file = sharedFile()): void {
  if (!file) return;
  try {
    withLock(file, () => {
      const s = readShared(file);
      const e = s.pids[String(key)];
      if (!e || e.at < at) { s.pids[String(key)] = { at, who, n: (e?.n ?? 0) + 1 }; writeShared(file, s); }
    });
  } catch { }
}
