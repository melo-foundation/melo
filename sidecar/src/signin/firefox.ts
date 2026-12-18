import type { ChildProcess } from "child_process";
import { existsSync, statSync } from "fs";
import { join } from "path";
import { isYoutubeHost, readFirefoxCookies } from "../firefox-cookies";
import type { Outcome, WatchOpts } from "./chromium";
import { endBrowser, endBrowserGroup } from "./launch";
import { hasSession, settled, type JarCookie } from "./session";

export interface FirefoxWatchOpts extends WatchOpts {
  read?: (dir: string) => JarCookie[] | null;
}

const SPAWN_ERRORS: Record<string, string> = { ENOENT: "not found", EACCES: "not allowed to run" };

const SIGNAL_EXIT_MIN = 129, SIGNAL_EXIT_MAX = 128 + 64;

const LOG_AFTER_FAILURES = 3;

function failReason(e: unknown): string {
  const x = e as { code?: unknown; errcode?: unknown; errstr?: unknown };
  if (typeof x?.errcode === "number" && typeof x.errstr === "string") return `${x.errcode} ${x.errstr}`;
  if (typeof x?.code === "string" && /^E[A-Z]+$/.test(x.code)) return x.code;
  return "unknown";
}

export function readFirefoxSession(dir: string): JarCookie[] | null {
  const db = join(dir, "cookies.sqlite");
  if (!existsSync(db)) return null;
  return readFirefoxCookies(db, isYoutubeHost);
}

function stamp(file: string): string {
  try { const s = statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; }
}

export function watchFirefox(child: ChildProcess, dir: string, o: FirefoxWatchOpts): Promise<Outcome> {
  const pollMs = o.pollMs ?? 1000;
  const settleMs = o.settleMs ?? 5000;
  const startMs = o.startMs ?? 5000;
  const readSession = o.read ?? readFirefoxSession;
  const db = join(dir, "cookies.sqlite");
  const t0 = Date.now();

  return new Promise<Outcome>((resolveOutcome) => {
    let finished = false;
    let last: JarCookie[] = [];
    let seen = "";
    let settleTimer: NodeJS.Timeout | undefined;
    let pollTimer: NodeJS.Timeout | undefined;
    let deadlineTimer: NodeJS.Timeout | undefined;
    const onAbort = (): void => { void finish({ kind: "cancelled" }); };

    async function finish(out: Outcome, spawned = true): Promise<void> {
      if (finished) return;
      finished = true;
      for (const t of [settleTimer, pollTimer, deadlineTimer]) if (t) clearTimeout(t);
      o.signal.removeEventListener("abort", onAbort);
      if (spawned) await endBrowser(child, () => endBrowserGroup(child, false));
      resolveOutcome(out);
    }

    const failures = new Map<string, number>();
    function readNow(): JarCookie[] | null {
      try { return readSession(dir); } catch (e) {
        seen = "";
        const why = failReason(e);
        const count = (failures.get(why) ?? 0) + 1;
        failures.set(why, count);
        if (count === LOG_AFTER_FAILURES) console.error(`[signin] firefox cookies unreadable: ${why}`);
        return null;
      }
    }

    function take(got: JarCookie[] | null): void {
      if (got && (hasSession(got) || !hasSession(last))) last = got;
    }

    function takeSession(): void {
      if (finished) return;
      take(readNow());
      void finish({ kind: "session", cookies: last });
    }

    function check(): void {
      if (finished) return;
      const now = `${stamp(db)}|${stamp(db + "-wal")}`;
      if (now === seen) return;
      seen = now;
      take(readNow());
      if (settled(last)) { takeSession(); return; }
      if (hasSession(last) && !settleTimer) settleTimer = setTimeout(takeSession, settleMs);
    }

    function poll(): void {
      pollTimer = setTimeout(() => { check(); if (!finished) poll(); }, pollMs);
    }

    function exited(code: number | null, signal: NodeJS.Signals | null): void {
      if (finished) return;
      take(readNow());
      if (hasSession(last)) { void finish({ kind: "session", cookies: last }); return; }
      if (code === 0) void finish({ kind: "closed" });
      else if (code === null) void finish({ kind: "crashed", code: signal ?? "unknown" });
      else if (code >= SIGNAL_EXIT_MIN && code <= SIGNAL_EXIT_MAX) void finish({ kind: "crashed", code });
      else if (Date.now() - t0 < startMs) void finish({ kind: "start-failed", detail: `exited with code ${code}` });
      else void finish({ kind: "crashed", code });
    }

    child.once("error", (e: NodeJS.ErrnoException) => {
      void finish({ kind: "start-failed", detail: SPAWN_ERRORS[e.code ?? ""] ?? (/^E[A-Z]+$/.test(e.code ?? "") ? e.code! : "") }, child.pid !== undefined);
    });
    child.once("exit", exited);
    if (child.exitCode !== null || child.signalCode !== null) { exited(child.exitCode, child.signalCode); return; }
    if (o.signal.aborted) { onAbort(); return; }
    o.signal.addEventListener("abort", onAbort);
    deadlineTimer = setTimeout(() => { if (hasSession(last)) takeSession(); else void finish({ kind: "timeout" }); },
      Math.max(0, o.deadline - Date.now()));
    check();
    poll();
  });
}
