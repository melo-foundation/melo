import type { ChildProcess } from "child_process";
import { cdpToJar, youtubeCookies } from "../guest-cookies";
import type { CdpPipe } from "./cdp-pipe";
import { endBrowser } from "./launch";
import { hasSession, settled, type JarCookie } from "./session";

export type Outcome =
  | { kind: "session"; cookies: JarCookie[] } | { kind: "closed" } | { kind: "crashed"; code: number | string }
  | { kind: "start-failed"; detail: string } | { kind: "cancelled" } | { kind: "timeout" };

export interface WatchOpts {
  signal: AbortSignal; deadline: number; pollMs?: number; settleMs?: number;
  startMs?: number;
}

const YOUTUBE_HOSTS = new Set(["music.youtube.com", "www.youtube.com"]);
const READ_TIMEOUT_MS = 10000;

const SPAWN_ERRORS: Record<string, string> = { ENOENT: "not found", EACCES: "not allowed to run" };

function sessionCookies(raw: unknown): JarCookie[] {
  return youtubeCookies(cdpToJar(Array.isArray(raw) ? raw : []));
}

const PIPE_EXIT_GRACE_MS = 250;

function hostOf(url: unknown): string {
  try { return new URL(String(url)).hostname; } catch { return ""; }
}

export function watchChromium(child: ChildProcess, pipe: CdpPipe, o: WatchOpts): Promise<Outcome> {
  const pollMs = o.pollMs ?? 1000;
  const settleMs = o.settleMs ?? 5000;
  const startMs = o.startMs ?? 30000;

  return new Promise<Outcome>((resolveOutcome) => {
    let finished = false;
    let started = false;
    let pipeGone = false;
    let last: JarCookie[] = [];
    let sessionTimer: NodeJS.Timeout | undefined;
    let pollTimer: NodeJS.Timeout | undefined;
    let reading = false, readAgain = false;
    const pages = new Set<string>();
    let hadPage = false;

    const timers: NodeJS.Timeout[] = [];
    const onAbort = (): void => { void finish({ kind: "cancelled" }); };

    async function finish(out: Outcome, spawned = true): Promise<void> {
      if (finished) return;
      finished = true;
      for (const t of [...timers, sessionTimer, pollTimer]) if (t) clearTimeout(t);
      o.signal.removeEventListener("abort", onAbort);
      if (spawned) await endBrowser(child, () => { pipe.call("Browser.close", {}, 5000).catch(() => {}); });
      pipe.dispose();
      resolveOutcome(out);
    }

    async function takeSession(): Promise<void> {
      if (finished) return;
      try {
        const got = sessionCookies((await pipe.call("Storage.getCookies", {}, READ_TIMEOUT_MS))?.cookies);
        if (hasSession(got)) last = got;
      } catch { }
      await finish({ kind: "session", cookies: last });
    }

    async function read(): Promise<void> {
      if (finished || !started) return;
      if (reading) { readAgain = true; return; }
      reading = true;
      try {
        const got = sessionCookies((await pipe.call("Storage.getCookies", {}, READ_TIMEOUT_MS))?.cookies);
        if (finished) return;
        if (hasSession(got) || !hasSession(last)) last = got;
        if (settled(got)) { void takeSession(); return; }
        if (hasSession(got) && !sessionTimer) sessionTimer = setTimeout(() => { void takeSession(); }, settleMs);
      } catch { }
      finally {
        reading = false;
        if (readAgain && !finished) { readAgain = false; void read(); }
      }
    }

    function poll(): void {
      pollTimer = setTimeout(() => { void read().then(() => { if (!finished) poll(); }); }, pollMs);
    }

    function onPage(info: any): void {
      if (info?.type !== "page" || typeof info.targetId !== "string") return;
      pages.add(info.targetId);
      hadPage = true;
      if (YOUTUBE_HOSTS.has(hostOf(info.url))) void read();
    }

    function windowGone(exit?: { code: number | null; signal: NodeJS.Signals | null }): void {
      if (finished) return;
      if (hasSession(last)) { void takeSession(); return; }
      if (!exit || exit.code === 0) void finish({ kind: "closed" });
      else void finish({ kind: "crashed", code: exit.code ?? exit.signal ?? "unknown" });
    }

    child.once("error", (e: NodeJS.ErrnoException) => {
      void finish({ kind: "start-failed", detail: SPAWN_ERRORS[e.code ?? ""] ?? (/^E[A-Z]+$/.test(e.code ?? "") ? e.code! : "") }, child.pid !== undefined);
    });
    child.once("exit", (code, signal) => windowGone({ code, signal }));
    pipe.on("Target.targetCreated", (p) => onPage(p.targetInfo));
    pipe.on("Target.targetInfoChanged", (p) => onPage(p.targetInfo));
    pipe.on("Target.targetDestroyed", (p) => {
      if (!pages.delete(p.targetId)) return;
      if (hadPage && pages.size === 0) windowGone();
    });

    pipe.onClose(() => {
      pipeGone = true;
      setTimeout(() => {
        if (finished || child.exitCode !== null || child.signalCode !== null) return;
        if (hasSession(last)) void finish({ kind: "session", cookies: last });
        else if (started) void finish({ kind: "crashed", code: "pipe closed" });
        else void finish({ kind: "start-failed", detail: "the pipe closed" });
      }, PIPE_EXIT_GRACE_MS);
    });
    if (child.exitCode !== null || child.signalCode !== null) {
      windowGone({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    if (o.signal.aborted) { onAbort(); return; }
    o.signal.addEventListener("abort", onAbort);
    timers.push(setTimeout(() => { if (hasSession(last)) void takeSession(); else void finish({ kind: "timeout" }); },
      Math.max(0, o.deadline - Date.now())));

    pipe.call("Browser.getVersion", {}, startMs).then(async () => {
      started = true;
      await pipe.call("Target.setDiscoverTargets", { discover: true }, READ_TIMEOUT_MS).catch(() => {});
      await read();
      if (!finished) poll();
    }, (e: Error) => {
      if (e.message.endsWith("timed out")) void finish({ kind: "start-failed", detail: `no answer in ${startMs / 1000} seconds` });
      else if (!pipeGone) void finish({ kind: "start-failed", detail: "no answer" });
    });
  });
}
