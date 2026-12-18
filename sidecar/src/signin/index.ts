import type { ChildProcess } from "child_process";
import type { Readable, Writable } from "stream";
import * as gc from "../guest-cookies";
import * as it from "../innertube";
import type { AccountInfo } from "../innertube";
import { log, notify } from "../rpc";
import { localePref } from "../settings";
import * as st from "../streams";
import { onShutdown, untrackTempDir } from "../ytdlp-proc";
import { bySignInOrder, pickSignInBrowser, type BrowserId, type Discovery, type SignInBrowser } from "./browsers";
import { CdpPipe } from "./cdp-pipe";
import { watchChromium, type Outcome, type WatchOpts } from "./chromium";
import { discoverLinux, hostProbe } from "./discover-linux";
import { discoverWindows, regFromSnapshot } from "./discover-windows";
import { SignInError, type SignInCode } from "./errors";
import { watchFirefox } from "./firefox";
import { chromiumArgs, endBrowserGroup, firefoxArgs, signInUrl, spawnBrowser, writeChromiumPreferences, writeFirefoxPrefs } from "./launch";
import { exitedWithin, makeSignInDir, processStart, recordBrowserStart, removeSignInDir, writeOwner } from "./profile-dir";
import { liveSession, type JarCookie } from "./session";

export type SignInState =
  | { state: "idle" }
  | { state: "waiting"; profile: string; browser: string }
  | { state: "done"; profile: string; account: AccountInfo | null }
  | { state: "cancelled"; profile: string }
  | { state: "failed"; profile: string; code: SignInCode; browser: string; detail: string };

export const SIGN_IN_TIMEOUT_MS = 15 * 60 * 1000;

export const BUSY_TEXT = "Finish or cancel the open sign-in.";

interface Run {
  profile: string;
  b: SignInBrowser;
  dir: string;
  child: ChildProcess;
  ac: AbortController;
  ended: boolean;
}

interface Seams {
  discover?: (registry: unknown) => Discovery;
  now?: () => number;
  watch?: Pick<WatchOpts, "pollMs" | "settleMs" | "startMs">;
  afterSpawn?: (pid: number) => void;
}

let seams: Seams = {};
let current: Run | null = null;
let state: SignInState = { state: "idle" };

export function setSignInSeamsForTest(s: Seams | null): void { seams = s ?? {}; }

export function discoverFor(platform: NodeJS.Platform, registry: unknown): Discovery {
  if (platform === "win32") return discoverWindows(regFromSnapshot(registry));
  if (platform === "linux") return discoverLinux(hostProbe());
  return { preferred: null, found: [], skipped: [] };
}

export function signInState(): SignInState {
  return state;
}

function setState(s: SignInState): void {
  state = s;
  notify("signin/state", s);
}

const who = (label: string, packaging: string): string => `${label} (${packaging})`;

function logState(name: string, profile: string, s: SignInState): void {
  const what = s.state === "failed" ? `failed ${s.code}${s.detail ? ` ${s.detail}` : ""}` : s.state;
  log(`[signin] ${name} for ${profile}: ${what}`);
}

function fsCode(e: unknown): string {
  const code = (e as { code?: unknown })?.code;
  return typeof code === "string" && /^E[A-Z]+$/.test(code) ? code : "error";
}

function choose(d: Discovery, id: BrowserId | undefined): SignInBrowser | null {
  if (!id) return pickSignInBrowser(d);
  return d.found.filter((b) => b.id === id).sort(bySignInOrder)[0] ?? null;
}

const sameName = (a: string, b: string): boolean => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

export function signingInto(...profiles: string[]): boolean {
  const open = current;
  return open !== null && profiles.some((p) => sameName(p, open.profile));
}

export async function startSignIn(profile: string, o: { browser?: BrowserId; registry?: unknown; activationToken?: string } = {}):
    Promise<{ browser: string; browserPid: number }> {
  const name = gc.checkProfileName(profile);
  if (current) throw new SignInError("busy");
  let label = "", packaging = "";
  let dir = "";
  let child: ChildProcess | undefined;
  let ac: AbortController | undefined;
  try {
    const d = (seams.discover ?? ((r) => discoverFor(process.platform, r)))(o.registry);
    const b = choose(d, o.browser);
    if (!b) {
      const skip = o.browser ? d.skipped.find((s) => s.id === o.browser) : d.defaultSkipped;
      if (skip?.why === "sandbox") { label = skip.label; packaging = skip.packaging; throw new SignInError("sandboxed", skip.packaging); }
      throw new SignInError("no-browser");
    }
    label = b.label; packaging = b.packaging;
    dir = makeSignInDir(b);
    try { if (b.family === "chromium") writeChromiumPreferences(dir); else writeFirefoxPrefs(dir); }
    catch (e) { throw new SignInError("folder", fsCode(e)); }
    const url = signInUrl(localePref().hl);
    const token = typeof o.activationToken === "string" ? o.activationToken : "";
    try { child = spawnBrowser(b, dir, b.family === "chromium" ? chromiumArgs(dir, url) : firefoxArgs(dir, url), token); }
    catch (e) { throw new SignInError("start-failed", fsCode(e) === "error" ? "" : fsCode(e)); }
    ac = new AbortController();
    const wo: WatchOpts = { signal: ac.signal, deadline: (seams.now ?? Date.now)() + SIGN_IN_TIMEOUT_MS, ...seams.watch };
    const outcome = b.family === "chromium"
      ? watchChromium(child, new CdpPipe(child.stdio[3] as Writable, child.stdio[4] as Readable), wo)
      : watchFirefox(child, dir, wo);
    const pid = child.pid ?? 0;
    if (pid) {
      try { writeOwner(dir, { sidecarPid: process.pid, browserPid: pid, browserStart: processStart(pid) }); }
      catch (e) { log(`[signin] owner file not written: ${fsCode(e)}`); }
    }
    seams.afterSpawn?.(pid);
    const r: Run = { profile: name, b, dir, child, ac, ended: false };
    current = r;
    setState({ state: "waiting", profile: name, browser: b.label });
    logState(who(b.label, b.packaging), name, state);
    void outcome.then((out) => settle(r, out), () => settle(r, { kind: "crashed", code: "unknown" }));
    return { browser: b.label, browserPid: pid };
  } catch (e) {
    if (child) { ac?.abort(); endNow(child, dir); }
    else if (dir) removeSignInDir(dir);
    const err = e instanceof SignInError ? e : new SignInError("start-failed", fsCode(e) === "error" ? "" : fsCode(e));
    setState({ state: "failed", profile: name, code: err.code, browser: label, detail: err.detail });
    logState(label ? who(label, packaging) : "no browser", name, state);
    throw err;
  }
}

function outcomeState(r: Run, out: Exclude<Outcome, { kind: "session" }>): SignInState {
  const failed = (code: SignInCode, detail = ""): SignInState =>
    ({ state: "failed", profile: r.profile, code, browser: r.b.label, detail });
  switch (out.kind) {
    case "closed": case "cancelled": return { state: "cancelled", profile: r.profile };
    case "crashed": return failed("crashed", String(out.code));
    case "start-failed": return failed("start-failed", out.detail);
    case "timeout": return failed("timeout");
  }
}

async function store(r: Run, cookies: JarCookie[]): Promise<SignInState> {
  const failed = (code: SignInCode, detail = ""): SignInState =>
    ({ state: "failed", profile: r.profile, code, browser: r.b.label, detail });
  const session = liveSession(cookies);
  const asked = await it.accountWith(session);
  if (asked.answered && !asked.account) return failed("refused");
  if (r.ended) return state;
  try { gc.mergeGuestCookies(r.profile, session); } catch (e) { return failed("save", fsCode(e)); }
  gc.bumpJar(r.profile);
  log(`[signin] stored ${session.length} cookies for ${r.profile}: ${session.map((c) => c.name).join(", ")}`);
  gc.clearGuestCache(r.profile);
  it.clearCookieCache();
  st.resetSession();
  return { state: "done", profile: r.profile, account: asked.account };
}

async function settle(r: Run, out: Outcome): Promise<void> {
  removeSignInDir(r.dir);
  if (r.ended) return;
  let next: SignInState;
  try { next = out.kind === "session" ? await store(r, out.cookies) : outcomeState(r, out); }
  catch (e) { next = { state: "failed", profile: r.profile, code: "save", browser: r.b.label, detail: fsCode(e) }; }
  if (r.ended) return;
  r.ended = true;
  if (current === r) current = null;
  setState(next);
  logState(who(r.b.label, r.b.packaging), r.profile, next);
}

export function cancelSignIn(): void {
  current?.ac.abort();
}

export function recordSignInBrowserStart(pid: number, start: string): boolean {
  const r = current;
  if (!r || r.child.exitCode !== null || r.child.signalCode !== null || r.child.pid !== pid) return false;
  return recordBrowserStart(r.dir, pid, start);
}

const END_GRACE_MS = 500;
function endNow(child: ChildProcess, dir: string): void {
  const pid = child.pid;
  const start = pid ? processStart(pid) : "";
  endBrowserGroup(child, false);
  if (!pid || process.platform !== "linux" || exitedWithin(pid, start, "/proc", END_GRACE_MS)) {
    if (!removeSignInDir(dir)) untrackTempDir(dir);
  } else {
    endBrowserGroup(child, true);
    untrackTempDir(dir);
  }
}

function quit(): void {
  const r = current;
  if (!r) return;
  r.ended = true;
  current = null;
  r.ac.abort();
  endNow(r.child, r.dir);
  setState({ state: "cancelled", profile: r.profile });
  logState(who(r.b.label, r.b.packaging), r.profile, state);
}
onShutdown(quit);

export async function resetProfile(name: string, code: "signout" | "reset"): Promise<void> {
  try {
    try { gc.dropGuestSession(name); }
    catch (e) { throw new SignInError(code, fsCode(e)); }
    try { await gc.freshGuestSession(name); }
    catch (e) {
      if (fsCode(e) === "ENOSPC") throw new SignInError(code, "ENOSPC");
      log(`[signin] ${name}: no fresh guest yet (${fsCode(e)})`);
    }
  }
  finally {
    it.clearCookieCache();
    st.resetSession();
  }
}

export async function signOut(profile: string): Promise<void> {
  const name = gc.checkProfileName(profile);
  if (signingInto(name)) throw new SignInError("busy");
  let full: SignInError | null = null;
  try { await resetProfile(name, "signout"); }
  catch (e) {
    if (e instanceof SignInError && e.detail === "ENOSPC") full = e; else throw e;
  }
  log(`[signin] signed out of ${name}`);
  if (state.state === "done" && sameName(state.profile, name)) setState({ state: "idle" });
  if (full) throw full;
}
