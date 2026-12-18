import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { join, resolve, sep } from "path";
import type { SignInBrowser } from "./browsers";
import { discoverLinux, hostProbe } from "./discover-linux";
import {
  CHROMIUM_PREFERENCES, FIREFOX_PREFS, browserEnv, browserSpawnOptions, chromiumArgs, endBrowser, firefoxArgs,
  setLaunchExtrasForTest, signInUrl, spawnBrowser, writeChromiumPreferences, writeFirefoxPrefs,
} from "./launch";
import { tempDir } from "../test-temp";

const linux = process.platform === "linux";
const scratch = tempDir("melo-launch-test-");
const ENV_KEYS = ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "APPDIR", "LD_LIBRARY_PATH"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
let n = 0;
const started: ChildProcess[] = [];

const DBSC = "--disable-features=DeviceBoundSessions,EnableBoundSessionCredentials,EnableChromeRefreshTokenBinding,"
  + "EnableOAuthMultiloginCookiesBinding,EnableOAuthMultiloginCookiesBindingServerExperiment,"
  + "EnableOAuthMultiloginStandardCookiesBindingForSecondaryPartitions";

const FAKE = join(scratch, "fake-browser.mjs");
writeFileSync(FAKE, `
import { writeFileSync, readFileSync } from "fs";
const [out, mode, ...args] = process.argv.slice(2);
const stat = readFileSync("/proc/self/stat", "utf-8");
const pgrp = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
writeFileSync(out, JSON.stringify({ args, env: process.env, pid: process.pid, pgrp }));
if (mode === "stay" || mode === "family") { process.on("SIGTERM", () => process.exit(0)); setInterval(() => {}, 1000); }
`);
const SPAWNER = join(scratch, "fake-family.mjs");
writeFileSync(SPAWNER, `
import { spawn } from "child_process";
import { writeFileSync } from "fs";
const [out] = process.argv.slice(2);
// a renderer: same group, ignores SIGTERM, outlives its parent
const g = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: "ignore" });
writeFileSync(out, JSON.stringify({ args: [], env: {}, pid: process.pid, pgrp: 0, grandchild: g.pid }));
process.on("SIGTERM", () => process.exit(0));
setInterval(() => {}, 1000);
`);

function sealed(): void {
  const inside = resolve(scratch) + sep;
  for (const k of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR"]) {
    const v = process.env[k];
    if (v !== undefined && !resolve(v).startsWith(inside)) throw new Error(`${k} outside the scratch folder`);
  }
}

function fresh(): string {
  const d = join(scratch, `profile-${++n}`);
  mkdirSync(d, { mode: 0o700 });
  return d;
}

function fake(family: "chromium" | "firefox", out: string, mode = "once", wrapper?: string): SignInBrowser {
  const argv = wrapper ? [wrapper] : [process.execPath, FAKE, out, mode];
  return { id: family === "chromium" ? "chromium" : "firefox", label: "Fake", family, packaging: "native", argv };
}

async function record(out: string): Promise<{ args: string[]; env: Record<string, string>; pid: number; pgrp: number; grandchild?: number }> {
  for (let i = 0; i < 200 && !existsSync(out); i++) await new Promise((r) => setTimeout(r, 25));
  for (let i = 0; i < 40; i++) {
    try { return JSON.parse(readFileSync(out, "utf-8")); } catch { await new Promise((r) => setTimeout(r, 25)); }
  }
  throw new Error("the fake browser wrote nothing");
}

const exited = (c: ChildProcess): Promise<void> =>
  c.exitCode !== null || c.signalCode !== null ? Promise.resolve() : new Promise((r) => c.once("exit", () => r()));

const mode = (p: string): number => statSync(p).mode & 0o777;
const posixModes = process.platform !== "win32";

beforeAll(() => {
  process.env.HOME = join(scratch, "realhome");
  process.env.XDG_CONFIG_HOME = join(scratch, "realhome", ".config");
  process.env.XDG_DATA_HOME = join(scratch, "realhome", ".local", "share");
  process.env.XDG_RUNTIME_DIR = join(scratch, "run");
  mkdirSync(process.env.HOME, { recursive: true });
  sealed();
});

afterAll(() => {
  for (const c of started) if (c.exitCode === null && c.signalCode === null && c.pid) {
    try { process.kill(-c.pid, "SIGKILL"); } catch { }
  }
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(scratch, { recursive: true, force: true });
});

describe("the sign-in browser's arguments", () => {
  it("Chromium gets a pipe and never a port", () => {
    const a = chromiumArgs("/run/p", "https://x/", "linux");
    expect(a).toContain("--remote-debugging-pipe");
    expect(a).toContain("--user-data-dir=/run/p");
    for (const bad of ["--remote-debugging-port", "--remote-allow-origins", "--enable-automation", "--headless"])
      expect(a.some((x) => x.startsWith(bad))).toBe(false);
    expect(a.at(-1)).toBe("https://x/");
    expect(a).toContain("--password-store=basic");
    expect(chromiumArgs("C:\\p", "https://x/", "win32")).not.toContain("--password-store=basic");
  });

  it("Firefox gets no remote agent", () => {
    const dir = fresh();
    const a = firefoxArgs(dir, "https://x/", "linux");
    expect(a).toEqual(["--no-remote", "--new-instance", "--profile", dir, "https://x/"]);
    for (const bad of ["--marionette", "--remote-debugging-port", "-start-debugger-server"])
      expect(a.some((x) => x.startsWith(bad))).toBe(false);
    writeFirefoxPrefs(dir);
    const keys = [...readFileSync(join(dir, "user.js"), "utf-8").matchAll(/user_pref\("([^"]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBe(Object.keys(FIREFOX_PREFS).length);
    expect(keys.some((k) => k.startsWith("remote.") || k.startsWith("marionette.") || k.startsWith("devtools.debugger.remote")))
      .toBe(false);
  });

  it("Windows Firefox waits for the browser behind its launcher", () => {
    expect(firefoxArgs("C:\\p", "https://x/", "win32"))
      .toEqual(["--wait-for-browser", "--no-remote", "--new-instance", "--profile", "C:\\p", "https://x/"]);
    expect(firefoxArgs("/p", "https://x/", "linux")).not.toContain("--wait-for-browser");
    expect(firefoxArgs("/p", "https://x/", "darwin")).not.toContain("--wait-for-browser");
  });

  it("a fork's own shutdown wipe and isolation are off", () => {
    expect(FIREFOX_PREFS["privacy.sanitize.sanitizeOnShutdown"]).toBe(false);
    expect(FIREFOX_PREFS["privacy.firstparty.isolate"]).toBe(false);
  });

  it("test-only prefs and files reach a Firefox profile only while set", () => {
    const src = join(scratch, `nss-${n++}`, "cert9.db");
    mkdirSync(join(src, ".."));
    writeFileSync(src, "MELO-SENTINEL-DB");
    setLaunchExtrasForTest(["--headless"], { firefoxPrefs: { "network.dns.forceResolve": "127.0.0.1" }, firefoxFiles: [src] });
    try {
      const dir = fresh();
      writeFirefoxPrefs(dir);
      expect(readFileSync(join(dir, "user.js"), "utf-8")).toContain('user_pref("network.dns.forceResolve", "127.0.0.1");');
      expect(readFileSync(join(dir, "cert9.db"), "utf-8")).toBe("MELO-SENTINEL-DB");
      if (posixModes) expect(mode(join(dir, "cert9.db"))).toBe(0o600);
      expect(firefoxArgs("/p", "https://x/", "linux")).toContain("--headless");
    } finally { setLaunchExtrasForTest([]); }
    const dir = fresh();
    writeFirefoxPrefs(dir);
    expect(readFileSync(join(dir, "user.js"), "utf-8")).not.toContain("forceResolve");
    expect(existsSync(join(dir, "cert9.db"))).toBe(false);
    expect(firefoxArgs("/p", "https://x/", "linux")).not.toContain("--headless");
  });

  it("crash reporting is off", () => {
    const a = chromiumArgs("/p", "https://x/", "linux");
    expect(a).toContain("--disable-breakpad");
    expect(a).toContain("--disable-crash-reporter");
    const dir = fresh();
    const ff = fake("firefox", "");
    expect(browserEnv(ff, dir, {}, join(scratch, "nohome")).MOZ_CRASHREPORTER_DISABLE).toBe("1");
    writeFirefoxPrefs(dir);
    const js = readFileSync(join(dir, "user.js"), "utf-8");
    if (posixModes) expect(mode(join(dir, "user.js"))).toBe(0o600);
    for (const k of ["toolkit.telemetry.enabled", "toolkit.telemetry.unified", "toolkit.telemetry.archive.enabled",
      "toolkit.telemetry.newProfilePing.enabled", "toolkit.telemetry.firstShutdownPing.enabled",
      "toolkit.telemetry.shutdownPingSender.enabled", "toolkit.telemetry.updatePing.enabled",
      "toolkit.telemetry.bhrPing.enabled", "datareporting.healthreport.uploadEnabled", "datareporting.usage.uploadEnabled",
      "app.normandy.enabled", "app.shield.optoutstudies.enabled", "browser.crashReports.unsubmittedCheck.enabled",
      "datareporting.policy.dataSubmissionEnabled", "default-browser-agent.enabled"])
      expect(js).toContain(`user_pref("${k}", false);`);
  });

  it("the first-run pages and password saving are off", () => {
    const dir = fresh();
    writeChromiumPreferences(dir);
    const f = join(dir, "Default", "Preferences");
    expect(JSON.parse(readFileSync(f, "utf-8"))).toEqual({
      credentials_enable_service: false, profile: { password_manager_enabled: false },
      browser: { has_seen_welcome_page: true }, signin: { allowed: false },
    });
    expect(CHROMIUM_PREFERENCES).toEqual(JSON.parse(readFileSync(f, "utf-8")));
    if (linux) expect(mode(f)).toBe(0o600);
    writeFirefoxPrefs(dir);
    const js = readFileSync(join(dir, "user.js"), "utf-8");
    expect(js).toContain(`user_pref("signon.rememberSignons", false);`);
    expect(js).toContain(`user_pref("browser.startup.homepage_override.mstone", "ignore");`);
    expect(js).toContain(`user_pref("trailhead.firstrun.didSeeAboutWelcome", true);`);
  });

  it("the sign-in URL carries the language and continues to YouTube Music", () => {
    expect(signInUrl("de")).toBe(
      "https://accounts.google.com/ServiceLogin?service=youtube&hl=de&continue=https%3A%2F%2Fmusic.youtube.com%2F");
    expect(signInUrl("pt-BR&x=1")).toContain("hl=pt-BR%26x%3D1&");
  });
});

describe("the sign-in browser's environment", () => {
  it("a native browser's home is inside its profile", () => {
    const dir = fresh();
    const e = browserEnv(fake("chromium", ""), dir,
      { HOME: "/home/u", XDG_CONFIG_HOME: "/home/u/.config", XDG_STATE_HOME: "/home/u/.local/state" }, "/home/u");
    const home = join(dir, "home");
    expect(e.HOME).toBe(home);
    expect(e.XDG_CONFIG_HOME).toBe(join(home, ".config"));
    expect(e.XDG_DATA_HOME).toBe(join(home, ".local", "share"));
    expect(e.XDG_CACHE_HOME).toBe(join(home, ".cache"));
    expect(e.XDG_STATE_HOME).toBe(join(home, ".local", "state"));
    expect(e.TMPDIR).toBe(join(dir, "tmp"));
    for (const k of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "TMPDIR"]) {
      expect(existsSync(e[k]!)).toBe(true);
      if (linux) expect(mode(e[k]!)).toBe(0o700);
    }
    if (linux) expect(mode(join(home, ".local"))).toBe(0o700);
  });

  it("the display, bus and proxy variables pass through", () => {
    const pass = {
      WAYLAND_DISPLAY: "wayland-9", DISPLAY: ":7", XDG_RUNTIME_DIR: "/run/user/1000",
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", https_proxy: "http://proxy:3128",
      LANG: "de_DE.UTF-8", LC_TIME: "C", XCURSOR_THEME: "Breeze",
    };
    const e = browserEnv(fake("chromium", ""), fresh(), { ...pass, HOME: "/home/u" }, "/home/u");
    expect(e).toMatchObject(pass);
  });

  it("melo's activation token goes to the browser, and none melo was started with", () => {
    const b = fake("chromium", ""), home = join(scratch, "nohome");
    const inherited = { XDG_ACTIVATION_TOKEN: "old", DESKTOP_STARTUP_ID: "old-id" };
    const none = browserEnv(b, fresh(), inherited, home);
    expect(none.XDG_ACTIVATION_TOKEN).toBeUndefined();
    expect(none.DESKTOP_STARTUP_ID).toBeUndefined();
    expect(browserEnv(b, fresh(), inherited, home, "kwin-1234_TIME5").XDG_ACTIVATION_TOKEN).toBe("kwin-1234_TIME5");
    for (const bad of ["a\nb", "a b", "x".repeat(513), ""])
      expect(browserEnv(b, fresh(), {}, home, bad).XDG_ACTIVATION_TOKEN).toBeUndefined();
  });

  it("XAUTHORITY points at the real ~/.Xauthority when unset", () => {
    const real = join(scratch, `xhome-${++n}`);
    mkdirSync(real);
    const b = fake("chromium", "");
    expect(browserEnv(b, fresh(), {}, real).XAUTHORITY).toBeUndefined();
    writeFileSync(join(real, ".Xauthority"), "");
    expect(browserEnv(b, fresh(), {}, real).XAUTHORITY).toBe(join(real, ".Xauthority"));
    expect(browserEnv(b, fresh(), { XAUTHORITY: "/run/user/1000/xauth_abc" }, real).XAUTHORITY)
      .toBe("/run/user/1000/xauth_abc");
  });

  it("a Flatpak browser keeps the real HOME", () => {
    const dir = fresh();
    const b: SignInBrowser = { ...fake("chromium", ""), packaging: "flatpak", appId: "org.chromium.Chromium" };
    const env = { HOME: "/home/u", XDG_CONFIG_HOME: "/home/u/.config" };
    expect(browserEnv(b, dir, env, "/home/u")).toEqual(env);
    expect(existsSync(join(dir, "home"))).toBe(false);
    const ff: SignInBrowser = { ...fake("firefox", ""), packaging: "flatpak", appId: "org.mozilla.firefox" };
    expect(browserEnv(ff, dir, env, "/home/u")).toEqual({ ...env, MOZ_CRASHREPORTER_DISABLE: "1" });
  });

  it("Windows keeps the real HOME and replaces a variable whatever its case", () => {
    const b: SignInBrowser = { ...fake("firefox", ""), packaging: "windows", argv: ["C:\\ff\\firefox.exe"] };
    const e = browserEnv(b, fresh(), { USERPROFILE: "C:\\Users\\u", moz_crashreporter_disable: "0" }, "C:\\Users\\u");
    expect(Object.keys(e).filter((k) => k.toUpperCase() === "MOZ_CRASHREPORTER_DISABLE")).toHaveLength(1);
    expect(Object.entries(e).find(([k]) => k.toUpperCase() === "MOZ_CRASHREPORTER_DISABLE")?.[1]).toBe("1");
    expect(e.HOME).toBeUndefined();
    expect(e.USERPROFILE).toBe("C:\\Users\\u");
  });
});

describe("starting the sign-in browser", () => {
  it("the browser's stdout is not melo's protocol channel", () => {
    const o = browserSpawnOptions(fake("chromium", ""), fresh(), "linux");
    expect(o.stdio).toEqual(["ignore", "ignore", "ignore", "pipe", "pipe"]);
    expect(browserSpawnOptions(fake("firefox", ""), fresh(), "linux").stdio).toBe("ignore");
  });

  it("the window is not hidden on Windows", () => {
    const b: SignInBrowser = { ...fake("chromium", ""), packaging: "windows", argv: ["C:\\c\\chrome.exe"] };
    const o = browserSpawnOptions(b, fresh(), "win32");
    expect(o.windowsHide).toBe(false);
    expect(o.detached).toBe(false);
    expect(browserSpawnOptions(fake("chromium", ""), fresh(), "linux").detached).toBe(true);
  });

  it.skipIf(!linux)("melo's --disable-features is the session-binding list and comes last", async () => {
    const out = join(scratch, `argv-${++n}.json`);
    const wrapper = join(scratch, `chromium-wrapper-${n}`);
    writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "${out}" once --disable-features=LensOverlay "$@"\n`);
    chmodSync(wrapper, 0o700);
    const dir = fresh();
    const c = spawnBrowser(fake("chromium", out, "once", wrapper), dir, chromiumArgs(dir, "https://x/", "linux"));
    started.push(c);
    const { args } = await record(out);
    const features = args.filter((a) => a.startsWith("--disable-features="));
    expect(features[0]).toBe("--disable-features=LensOverlay");
    expect(features.at(-1)).toBe(DBSC);
    expect(features.at(-1)).not.toContain("LensOverlay");
    await exited(c);
  });

  it.skipIf(!linux)("the desktop file's own arguments never reach the browser", async () => {
    const out = join(scratch, `exec-${++n}.json`);
    const wrapper = join(scratch, `exec-wrapper-${n}`);
    writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "${out}" once "$@"\n`);
    chmodSync(wrapper, 0o700);
    const data = join(scratch, `data-${n}`);
    mkdirSync(join(data, "applications"), { recursive: true });
    writeFileSync(join(data, "applications", "google-chrome.desktop"),
      `[Desktop Entry]\nType=Application\nExec=${wrapper} --remote-debugging-port=9222 -P x %U\n`);
    const env = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_DATA_HOME: data,
      XDG_DATA_DIRS: join(scratch, "none"), XDG_CONFIG_DIRS: join(scratch, "none"), PATH: join(scratch, "none") };
    const b = discoverLinux(hostProbe(env), true).found.find((x) => x.id === "chrome");
    expect(b).toBeDefined();
    const dir = fresh();
    const c = spawnBrowser(b!, dir, chromiumArgs(dir, "https://x/", "linux"));
    started.push(c);
    const { args } = await record(out);
    expect(args.some((a) => a.startsWith("--remote-debugging-port"))).toBe(false);
    expect(args).not.toContain("-P");
    expect(args).not.toContain("x");
    expect(args).toContain("--remote-debugging-pipe");
    await exited(c);
  });

  it.skipIf(!linux)("an AppImage's library path does not reach the browser", async () => {
    process.env.APPDIR = "/tmp/.mount_meloXYZ";
    process.env.LD_LIBRARY_PATH = "/tmp/.mount_meloXYZ/usr/lib";
    const out = join(scratch, `env-${++n}.json`);
    try {
      const c = spawnBrowser(fake("chromium", out), fresh(), []);
      started.push(c);
      const { env } = await record(out);
      expect(env.LD_LIBRARY_PATH).toBeUndefined();
      expect(env.APPDIR).toBeUndefined();
      await exited(c);
    } finally { delete process.env.APPDIR; delete process.env.LD_LIBRARY_PATH; }
  });

  it.skipIf(!linux)("the browser leads its own group on Linux", async () => {
    const out = join(scratch, `group-${++n}.json`);
    const dir = fresh();
    const c = spawnBrowser(fake("firefox", out), dir, []);
    started.push(c);
    const r = await record(out);
    expect(r.pgrp).toBe(c.pid);
    expect(r.pgrp).not.toBe(Number(readFileSync("/proc/self/stat", "utf-8").split(") ")[1].split(" ")[2]));
    expect(r.env.HOME).toBe(join(dir, "home"));
    await exited(c);
  });

  it.skipIf(!linux)("endBrowser ends only the child it was given", async () => {
    const outA = join(scratch, `a-${++n}.json`), outB = join(scratch, `b-${n}.json`);
    const a = spawnBrowser(fake("chromium", outA, "stay"), fresh(), []);
    const b = spawn(process.execPath, [FAKE, outB, "stay"], { stdio: "ignore", detached: true });
    started.push(a, b);
    await record(outA); await record(outB);
    await endBrowser(a, () => {}, 200);
    expect(a.signalCode).toBe("SIGKILL");
    expect(() => process.kill(b.pid!, 0)).not.toThrow();
    expect(b.exitCode).toBeNull();
    process.kill(-b.pid!, "SIGKILL");
    await exited(b);
  });

  it.skipIf(!linux)("endBrowser waits for the browser's whole group", async () => {
    const out = join(scratch, `fam-${++n}.json`);
    const b: SignInBrowser = { ...fake("chromium", out), argv: [process.execPath, SPAWNER, out] };
    const c = spawnBrowser(b, fresh(), []);
    started.push(c);
    const { grandchild } = await record(out);
    expect(grandchild).toBeGreaterThan(1);
    const alive = (pid: number): boolean => {
      try { return !readFileSync(`/proc/${pid}/stat`, "utf-8").split(") ")[1]!.startsWith("Z"); } catch { return false; }
    };
    try {
      await endBrowser(c, () => process.kill(c.pid!, "SIGTERM"), 300);
      expect(alive(grandchild!)).toBe(false);
    } finally {
      try { process.kill(grandchild!, "SIGKILL"); } catch { }
    }
  });

  it.skipIf(!linux)("a browser that closes on the graceful ending is not killed", async () => {
    const out = join(scratch, `g-${++n}.json`);
    const c = spawnBrowser(fake("firefox", out, "stay"), fresh(), []);
    started.push(c);
    await record(out);
    const t0 = Date.now();
    await endBrowser(c, () => process.kill(-c.pid!, "SIGTERM"), 5000);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(c.exitCode).toBe(0);
  });
});
