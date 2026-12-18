import { spawn, type ChildProcess, type SpawnOptions } from "child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { basename, join } from "path";
import { trackChild } from "../ytdlp-proc";
import type { SignInBrowser } from "./browsers";
import { hostEnv } from "./host-env";

export const DBSC_FEATURES = "DeviceBoundSessions,EnableBoundSessionCredentials,EnableChromeRefreshTokenBinding,"
  + "EnableOAuthMultiloginCookiesBinding,EnableOAuthMultiloginCookiesBindingServerExperiment,"
  + "EnableOAuthMultiloginStandardCookiesBindingForSecondaryPartitions";

export const CHROMIUM_PREFERENCES = {
  credentials_enable_service: false,
  profile: { password_manager_enabled: false },
  browser: { has_seen_welcome_page: true },
  signin: { allowed: false },
};

export const FIREFOX_ENV: Record<string, string> = { MOZ_CRASHREPORTER_DISABLE: "1" };

export const FIREFOX_PREFS: Record<string, string | number | boolean> = {
  "browser.shell.checkDefaultBrowser": false,
  "browser.aboutwelcome.enabled": false,
  "trailhead.firstrun.didSeeAboutWelcome": true,
  "browser.startup.homepage_override.mstone": "ignore",
  "startup.homepage_welcome_url": "",
  "startup.homepage_welcome_url.additional": "",
  "datareporting.policy.firstRunURL": "",
  "datareporting.policy.dataSubmissionPolicyBypassNotification": true,
  "datareporting.policy.dataSubmissionEnabled": false,
  "toolkit.telemetry.reportingpolicy.firstRun": false,
  "signon.rememberSignons": false,
  "browser.sessionstore.resume_from_crash": false,
  "browser.tabs.warnOnClose": false,
  "toolkit.telemetry.enabled": false,
  "toolkit.telemetry.unified": false,
  "toolkit.telemetry.archive.enabled": false,
  "toolkit.telemetry.newProfilePing.enabled": false,
  "toolkit.telemetry.firstShutdownPing.enabled": false,
  "toolkit.telemetry.shutdownPingSender.enabled": false,
  "toolkit.telemetry.updatePing.enabled": false,
  "toolkit.telemetry.bhrPing.enabled": false,
  "datareporting.healthreport.uploadEnabled": false,
  "datareporting.usage.uploadEnabled": false,
  "app.normandy.enabled": false,
  "app.shield.optoutstudies.enabled": false,
  "browser.crashReports.unsubmittedCheck.enabled": false,
  "default-browser-agent.enabled": false,
  "privacy.sanitize.sanitizeOnShutdown": false,
  "privacy.firstparty.isolate": false,
};

export let TEST_ARGS: string[] = [];
interface FirefoxExtras {
  firefoxPrefs?: Record<string, string | number | boolean>;
  firefoxFiles?: string[];
}
let TEST_FIREFOX: FirefoxExtras = {};
export function setLaunchExtrasForTest(args: string[], firefox: FirefoxExtras = {}): void {
  TEST_ARGS = [...args];
  TEST_FIREFOX = { firefoxPrefs: { ...firefox.firefoxPrefs }, firefoxFiles: [...(firefox.firefoxFiles ?? [])] };
}

export function signInUrl(hl: string): string {
  return `https://accounts.google.com/ServiceLogin?service=youtube&hl=${encodeURIComponent(hl)}`
    + `&continue=${encodeURIComponent("https://music.youtube.com/")}`;
}

export function chromiumArgs(dir: string, url: string, platform: NodeJS.Platform = process.platform): string[] {
  return [
    `--user-data-dir=${dir}`, "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check",
    "--disable-sync", "--disable-search-engine-choice-screen", "--disable-breakpad", "--disable-crash-reporter",
    `--disable-features=${DBSC_FEATURES}`,
    ...(platform === "linux" ? ["--password-store=basic"] : []),
    "--new-window", ...TEST_ARGS, url,
  ];
}

export function firefoxArgs(dir: string, url: string, platform: NodeJS.Platform = process.platform): string[] {
  return [...(platform === "win32" ? ["--wait-for-browser"] : []), "--no-remote", "--new-instance", "--profile", dir, ...TEST_ARGS, url];
}

function writePrivate(file: string, text: string | Uint8Array): void {
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function writeChromiumPreferences(dir: string): void {
  const profile = join(dir, "Default");
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  writePrivate(join(profile, "Preferences"), JSON.stringify(CHROMIUM_PREFERENCES));
}

export function writeFirefoxPrefs(dir: string): void {
  const prefs = { ...FIREFOX_PREFS, ...TEST_FIREFOX.firefoxPrefs };
  const lines = Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`);
  writePrivate(join(dir, "user.js"), lines.join("\n") + "\n");
  for (const f of TEST_FIREFOX.firefoxFiles ?? []) writePrivate(join(dir, basename(f)), readFileSync(f));
}

function setVar(env: NodeJS.ProcessEnv, name: string, value: string, anyCase: boolean): void {
  if (anyCase) for (const k of Object.keys(env)) if (k.toUpperCase() === name.toUpperCase()) delete env[k];
  env[name] = value;
}

function getVar(env: NodeJS.ProcessEnv, name: string, anyCase: boolean): string | undefined {
  if (!anyCase) return env[name];
  return Object.entries(env).find(([k]) => k.toUpperCase() === name.toUpperCase())?.[1];
}

const ACTIVATION_TOKEN = /^[\x21-\x7e]{1,512}$/;

export function browserEnv(b: SignInBrowser, dir: string, env: NodeJS.ProcessEnv = hostEnv(),
                           realHome: string = homedir(), activationToken = ""): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  const anyCase = b.packaging === "windows";
  for (const k of ["XDG_ACTIVATION_TOKEN", "DESKTOP_STARTUP_ID"]) delete out[k];
  if (ACTIVATION_TOKEN.test(activationToken)) out.XDG_ACTIVATION_TOKEN = activationToken;
  if (b.packaging === "native") {
    const home = join(dir, "home");
    const dirs: Record<string, string> = {
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_CACHE_HOME: join(home, ".cache"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      TMPDIR: join(dir, "tmp"),
    };
    mkdirSync(home, { recursive: true, mode: 0o700 });
    chmodSync(home, 0o700);
    for (const [k, d] of Object.entries(dirs)) {
      mkdirSync(d, { recursive: true, mode: 0o700 });
      chmodSync(d, 0o700);
      out[k] = d;
    }
    chmodSync(join(home, ".local"), 0o700);
    const xauth = join(realHome, ".Xauthority");
    if (!getVar(env, "XAUTHORITY", false) && existsSync(xauth)) out.XAUTHORITY = xauth;
  }
  if (b.family === "firefox") for (const [k, v] of Object.entries(FIREFOX_ENV)) setVar(out, k, v, anyCase);
  return out;
}

export function browserSpawnOptions(b: SignInBrowser, dir: string,
                                    platform: NodeJS.Platform = process.platform, activationToken = ""): SpawnOptions {
  return {
    stdio: b.family === "chromium" ? ["ignore", "ignore", "ignore", "pipe", "pipe"] : "ignore",
    detached: platform !== "win32",
    windowsHide: false,
    env: browserEnv(b, dir, hostEnv(), homedir(), activationToken),
  };
}

export function spawnBrowser(b: SignInBrowser, dir: string, args: string[], activationToken = ""): ChildProcess {
  const child = spawn(b.argv[0], [...b.argv.slice(1), ...args], browserSpawnOptions(b, dir, process.platform, activationToken));
  trackChild(child);
  return child;
}

function done(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function groupLeft(pid: number): boolean {
  try { process.kill(-pid, 0); return true; }
  catch (e: any) { return e?.code === "EPERM"; }
}

function closedWithin(child: ChildProcess, closed: () => boolean, ms: number): Promise<boolean> {
  const finished = (): boolean =>
    done(child) && closed() && (process.platform === "win32" || !child.pid || !groupLeft(child.pid));
  return new Promise((resolve) => {
    const start = Date.now();
    const check = (): void => {
      if (finished()) resolve(true);
      else if (Date.now() - start >= ms) resolve(false);
      else setTimeout(check, 50);
    };
    check();
  });
}

function forceGroup(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid || pid <= 1) return;
  if (process.platform === "win32") { if (!done(child)) endBrowserGroup(child, true); return; }
  if (groupLeft(pid)) try { process.kill(-pid, "SIGKILL"); } catch { }
}

export function endBrowserGroup(child: ChildProcess, force: boolean): void {
  const pid = child.pid;
  if (!pid || pid <= 1 || done(child)) return;
  if (process.platform === "win32") {
    const args = ["/pid", String(pid), "/T", ...(force ? ["/F"] : [])];
    spawn("taskkill", args, { stdio: "ignore", windowsHide: true }).on("error", () => { });
    return;
  }
  try { process.kill(-pid, force ? "SIGKILL" : "SIGTERM"); } catch { }
}

const FORCE_WAIT_MS = 3000;

export async function endBrowser(child: ChildProcess, graceful: () => void, graceMs = 5000): Promise<void> {
  let sawClose = done(child) && child.stdio.every((s) => !s || s.destroyed);
  child.once("close", () => { sawClose = true; });
  const closed = (): boolean => sawClose;
  if (await closedWithin(child, closed, 0)) return;
  if (!done(child)) { try { graceful(); } catch { } }
  if (await closedWithin(child, closed, graceMs)) return;
  forceGroup(child);
  await closedWithin(child, closed, FORCE_WAIT_MS);
}
