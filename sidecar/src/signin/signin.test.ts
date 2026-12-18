import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { join, resolve, sep } from "path";
import { fileURLToPath } from "url";
import type { Discovery, SignInBrowser } from "./browsers";
import { processStart, sweepSignInDirs } from "./profile-dir";

const failWrite = vi.hoisted(() => ({ suffix: "", code: "" }));
vi.mock("fs", async (orig) => {
  const real = await orig<typeof import("fs")>();
  const { sep } = await import("path");
  const hits = (p: unknown) => {
    if (!failWrite.suffix || typeof p !== "string") return false;
    const name = failWrite.suffix.slice(sep.length);
    return p.endsWith(failWrite.suffix) || (p.includes(`${sep}.${name}.`) && p.endsWith(".tmp"));
  };
  const fail = (p: unknown) => Object.assign(new Error(`MELO-SENTINEL ${failWrite.code} ${String(p)}`), { code: failWrite.code });
  const writeFileSync = ((...a: Parameters<typeof real.writeFileSync>) => {
    if (hits(a[0])) throw fail(a[0]);
    return real.writeFileSync(...a);
  }) as typeof real.writeFileSync;
  const openSync = ((...a: Parameters<typeof real.openSync>) => {
    if (hits(a[0])) throw fail(a[0]);
    return real.openSync(...a);
  }) as typeof real.openSync;
  return { ...real, default: { ...real, writeFileSync, openSync }, writeFileSync, openSync };
});

const methods = new Map<string, (p: any) => any>();
const told: Array<[string, any]> = [];
const said: string[] = [];
vi.mock("../rpc", async (orig) => ({
  ...(await orig<typeof import("../rpc")>()),
  method: (name: string, fn: (p: any) => any) => { methods.set(name, fn); },
  notify: (name: string, p: any) => { told.push([name, JSON.parse(JSON.stringify(p))]); },
  log: (...a: unknown[]) => { said.push(a.map(String).join(" ")); },
}));

const linux = process.platform === "linux";
const FAKE_CHROMIUM = fileURLToPath(new URL("./fixtures/fake-chromium.mjs", import.meta.url));
const FAKE_FIREFOX = fileURLToPath(new URL("./fixtures/fake-firefox.mjs", import.meta.url));
const scratch = linux ? mkdtempSync("/tmp/mse-") : "";
const data = join(scratch, "data");
const run = join(scratch, "run");
const jarDir = join(data, "guest-cookies");
const ENV_KEYS = ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "FAKE_CDP_SCRIPT", "FAKE_FF_SCRIPT"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

const CHROMIUM: SignInBrowser = { id: "chromium", label: "Chromium", family: "chromium", packaging: "native",
                                  argv: [process.execPath, FAKE_CHROMIUM] };
const FIREFOX: SignInBrowser = { id: "firefox", label: "Firefox", family: "firefox", packaging: "native",
                                 argv: [process.execPath, FAKE_FIREFOX] };
let discovery: Discovery = { preferred: CHROMIUM, found: [CHROMIUM, FIREFOX], skipped: [] };

const in1y = Math.floor(Date.now() / 1000) + 365 * 86400;
const cdp = (domain: string, name: string) =>
  ({ domain, name, value: `MELO-SENTINEL-${name}`, path: "/", expires: in1y, secure: true, httpOnly: true, size: 10, session: false });
const SESSION = [cdp(".youtube.com", "SAPISID"), cdp(".youtube.com", "LOGIN_INFO"), cdp(".youtube.com", "__Secure-1PSIDTS"),
                 cdp(".google.com", "GSID"), cdp(".google.com", "NID"), cdp("accounts.google.com", "LSID")];

let account: "named" | "none" | "throw" | "hang" | 401 | 403 | 429 | 500 = "named";
const requests: string[] = [];
let offline: Error | null = null;
const MENU = { actions: [{ openPopupAction: { popup: { multiPageMenuRenderer: { header: { activeAccountHeaderRenderer: {
  accountName: { simpleText: "Ada Lovelace" }, channelHandle: { simpleText: "@ada" },
  accountPhoto: { thumbnails: [{ url: "https://yt3.ggpht.com/ada" }] },
} } } } } }] };
async function fakeFetch(input: unknown, _init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  requests.push(url);
  if (url.includes("/youtubei/v1/account/account_menu")) {
    if (account === "throw") throw new TypeError("fetch failed");
    if (account === "hang") {
      const signal = _init?.signal;
      return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
    }
    if (typeof account === "number") return new Response("", { status: account });
    return new Response(JSON.stringify(account === "named" ? MENU : { responseContext: {} }), { status: 200 });
  }
  if (new URL(url).hostname === "www.youtube.com") {
    if (offline) throw offline;
    return new Response("", { headers: [
      ["set-cookie", "VISITOR_INFO1_LIVE=MELO-SENTINEL-GUEST; Domain=.youtube.com; Path=/; Max-Age=15552000; Secure"],
      ["set-cookie", "YSC=MELO-SENTINEL-YSC; Domain=.youtube.com; Path=/; Secure"],
    ] });
  }
  throw new TypeError("no network in tests");
}

const call = async (name: string, p: unknown = {}): Promise<any> => {
  const out = await methods.get(name)!(p);
  answers.push(JSON.stringify(out ?? null));
  return out;
};
const answers: string[] = [];
const refusal = async (name: string, p: unknown): Promise<{ message: string; data?: any }> => {
  try { await call(name, p); } catch (e: any) {
    answers.push(JSON.stringify({ message: String(e?.message), data: e?.data }));
    return { message: String(e?.message), data: e?.data };
  }
  throw new Error(`${name} was not refused`);
};

async function until(pred: () => boolean, ms = 15000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 25));
  }
}

let signin: typeof import("./index");
let gc: typeof import("../guest-cookies");
let ytdlpProc: typeof import("../ytdlp-proc");
let streams: typeof import("../streams");
let innertube: typeof import("../innertube");
const LEGACY_OFF_TEXT = "Turn on Enable legacy YouTube login to use a browser account.";
const state = (): any => signin.signInState();
const finished = (): Promise<void> => until(() => state().state !== "waiting");
const signInDirs = (): string[] => readdirSync(run).filter((n) => n.startsWith("melo-signin-"));
const jar = (profile: string): any[] => JSON.parse(readFileSync(join(jarDir, `${profile}.json`), "utf8"));
const groupLeft = (pid: number): boolean => {
  try { process.kill(-pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
};
const pids: number[] = [];

function script(kind: "chromium" | "firefox", steps: object[]): void {
  const f = join(scratch, `script-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(f, JSON.stringify(steps));
  process.env[kind === "chromium" ? "FAKE_CDP_SCRIPT" : "FAKE_FF_SCRIPT"] = f;
}

async function start(profile: string, steps: object[], p: Record<string, unknown> = {}): Promise<any> {
  script("chromium", steps);
  const out = await call("signin/start", { profile, ...p });
  if (out?.browserPid) pids.push(out.browserPid);
  return out;
}

function allFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allFiles(p)); else out.push(p);
  }
  return out;
}

beforeAll(async () => {
  vi.resetModules();
  (await import("../guest-cookies")).readFirefoxDirectForTest(false);
  (await import("../browser-access")).setBrowserAccessForTest(() => true);
  process.env.HOME = join(scratch, "home");
  process.env.XDG_CONFIG_HOME = join(scratch, "home", ".config");
  process.env.XDG_DATA_HOME = join(scratch, "home", ".local", "share");
  process.env.XDG_RUNTIME_DIR = run;
  mkdirSync(process.env.HOME, { recursive: true });
  mkdirSync(run, { mode: 0o700 });
  mkdirSync(data, { recursive: true });
  const inside = resolve(scratch) + sep;
  for (const k of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR"])
    if (!resolve(process.env[k]!).startsWith(inside)) throw new Error(`${k} outside the scratch folder`);
  writeFileSync(join(data, "settings.v2.json"), JSON.stringify({ version: 2, cookieSource: "guest", cookieProfile: "A", language: "en" }));
  vi.stubGlobal("fetch", fakeFetch);
  const { setEnv } = await import("../env");
  setEnv({ dataDir: data, musicDir: join(scratch, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
  const lib = await import("../library");
  lib.initLibrary(join(scratch, "music"));
  const { registerHandlers } = await import("../handlers");
  registerHandlers();
  signin = await import("./index");
  gc = await import("../guest-cookies");
  ytdlpProc = await import("../ytdlp-proc");
  streams = await import("../streams");
  innertube = await import("../innertube");
  signin.setSignInSeamsForTest({ discover: () => discovery, watch: { pollMs: 100, settleMs: 300 } });
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: any, ...rest: any[]) => { said.push(String(chunk)); return write(chunk, ...rest); }) as any;
  for (const k of ["log", "error", "warn"] as const) {
    const orig = console[k];
    console[k] = (...a: any[]) => { said.push(a.map(String).join(" ")); orig(...a); };
  }
}, 60000);

afterEach(async () => {
  if (state().state === "waiting") { await call("signin/cancel"); await finished(); }
  for (const pid of pids.splice(0)) if (groupLeft(pid)) { try { process.kill(-pid, "SIGKILL"); } catch { } }
  discovery = { preferred: CHROMIUM, found: [CHROMIUM, FIREFOX], skipped: [] };
  account = "named";
  signin.setSignInSeamsForTest({ discover: () => discovery, watch: { pollMs: 100, settleMs: 300 } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  const lib = await import("../library");
  await lib.videoProbesSettled();
  lib.closeLibrary();
  rmSync(scratch, { recursive: true, force: true });
});

describe.skipIf(!linux)("signing in through the browser", () => {
  it("a sign-in fills the profile's jar and names the account", async () => {
    const out = await start("A", [{ at: 200, cookies: SESSION }]);
    expect(out).toMatchObject({ browser: "Chromium" });
    expect(typeof out.browserPid).toBe("number");
    expect(state()).toEqual({ state: "waiting", profile: "A", browser: "Chromium" });
    expect(told).toContainEqual(["signin/state", { state: "waiting", profile: "A", browser: "Chromium" }]);
    await finished();
    expect(state()).toEqual({ state: "done", profile: "A",
                              account: { name: "Ada Lovelace", handle: "@ada", photo: "https://yt3.ggpht.com/ada" } });
    expect(told.at(-1)).toEqual(["signin/state", state()]);
    expect(jar("A").map((c) => `${c.domain} ${c.name}`).sort())
      .toEqual([".youtube.com LOGIN_INFO", ".youtube.com SAPISID", ".youtube.com __Secure-1PSIDTS"]);
    expect(statSync(join(jarDir, "A.json")).mode & 0o777).toBe(0o600);
    expect(existsSync(join(data, "google-cookies"))).toBe(false);
    for (const f of allFiles(data)) {
      const text = readFileSync(f, "latin1");
      for (const v of ["MELO-SENTINEL-GSID", "MELO-SENTINEL-NID", "MELO-SENTINEL-LSID"]) expect(text, f).not.toContain(v);
    }
    expect(signInDirs()).toEqual([]);
    expect(said.some((l) => l.includes("[signin] Chromium (native) for A: waiting"))).toBe(true);
    expect(said.some((l) => l.includes("[signin] Chromium (native) for A: done"))).toBe(true);
    expect(said.some((l) => /\[signin\] stored 3 cookies/.test(l) && l.includes("SAPISID"))).toBe(true);
  }, 20000);

  it("a rotating cookie from YouTube updates the signed-in jar", () => {
    const res = new Response(null, { headers: [["set-cookie",
      "__Secure-1PSIDTS=new; Domain=.youtube.com; Path=/; Expires=Fri, 01 Jan 2038 00:00:00 GMT; Secure; HttpOnly; Priority=HIGH; SameSite=none"]] });
    Object.defineProperty(res, "url", { value: "https://music.youtube.com/youtubei/v1/browse" });
    gc.captureResponseCookies("A", res);
    const rotated = jar("A").filter((c) => c.name === "__Secure-1PSIDTS");
    expect(rotated).toHaveLength(1);
    expect(rotated[0]).toMatchObject({ domain: ".youtube.com", value: "new" });
    expect(jar("A").find((c) => c.name === "SAPISID")?.value).toBe("MELO-SENTINEL-SAPISID");
  });

  it("the jar still holds youtube.com cookies only", async () => {
    gc.mergeGuestCookies("J", [{ domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "VISITOR_INFO1_LIVE", value: "v" }]);
    const before = readdirSync(jarDir).sort();
    await start("J", [{ at: 200, cookies: SESSION }]);
    await finished();
    expect(state().state).toBe("done");
    expect(readdirSync(jarDir).sort()).toEqual(before);
    for (const f of readdirSync(jarDir)) {
      if (!f.endsWith(".json")) continue;
      for (const c of JSON.parse(readFileSync(join(jarDir, f), "utf8"))) expect(c.domain).toMatch(/(^|\.)youtube\.com$/);
    }
    expect(jar("J").map((c) => c.name)).toContain("VISITOR_INFO1_LIVE");
  }, 20000);

  it("a Firefox sign-in fills the jar too", async () => {
    script("firefox", [{ at: 200, cookies: [
      { host: ".youtube.com", name: "SAPISID", value: "MELO-SENTINEL-FF" },
      { host: ".youtube.com", name: "LOGIN_INFO", value: "MELO-SENTINEL-FFL" },
      { host: ".google.com", name: "SID", value: "MELO-SENTINEL-FFG" },
    ] }]);
    const out = await call("signin/start", { profile: "F", browser: "firefox" });
    pids.push(out.browserPid);
    expect(out.browser).toBe("Firefox");
    await finished();
    expect(state()).toMatchObject({ state: "done", profile: "F", account: { name: "Ada Lovelace" } });
    expect(jar("F").map((c) => c.name).sort()).toEqual(["LOGIN_INFO", "SAPISID"]);
    expect(signInDirs()).toEqual([]);
  }, 20000);

  it("a refused session stores nothing", async () => {
    gc.mergeGuestCookies("B", [{ domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "VISITOR_INFO1_LIVE", value: "guest" }]);
    const before = readFileSync(join(jarDir, "B.json"), "utf8");
    account = "none";
    await start("B", [{ at: 200, cookies: SESSION }]);
    await finished();
    expect(state()).toEqual({ state: "failed", profile: "B", code: "refused", browser: "Chromium", detail: "" });
    expect(readFileSync(join(jarDir, "B.json"), "utf8")).toBe(before);
    expect(signInDirs()).toEqual([]);
  }, 20000);

  it("YouTube unreachable still signs in", async () => {
    account = "throw";
    await start("U", [{ at: 200, cookies: SESSION }]);
    await finished();
    expect(state()).toEqual({ state: "done", profile: "U", account: null });
    expect(jar("U").map((c) => c.name)).toContain("SAPISID");
  }, 20000);

  it("a second sign-in is refused while one is open", async () => {
    await start("A", [{ at: 60000, cookies: SESSION }]);
    const r = await refusal("signin/start", { profile: "B" });
    expect(r.data).toMatchObject({ code: "busy" });
    expect(state()).toEqual({ state: "waiting", profile: "A", browser: "Chromium" });
    const owner = join(run, signInDirs()[0], "melo-owner.json");
    const pid = JSON.parse(readFileSync(owner, "utf8")).browserPid;
    expect(await call("signin/browserStart", { pid: pid + 100000, start: "5" })).toEqual({});
    expect(JSON.parse(readFileSync(owner, "utf8")).browserStart).not.toBe("5");
    await call("signin/browserStart", { pid, start: "777" });
    expect(JSON.parse(readFileSync(owner, "utf8")).browserStart).toBe("777");
    await call("signin/cancel");
    await finished();
    expect(state()).toEqual({ state: "cancelled", profile: "A" });
  }, 20000);

  it("no browser is the error that says what to install", async () => {
    discovery = { preferred: null, found: [], skipped: [] };
    const r = await refusal("signin/start", { profile: "A" });
    expect(r.data).toEqual({ code: "no-browser", browser: "", detail: "" });
    expect(state()).toEqual({ state: "failed", profile: "A", code: "no-browser", browser: "", detail: "" });
    expect(signInDirs()).toEqual([]);
  });

  it("a skipped Flatpak default says which", async () => {
    const chrome = { id: "chrome" as const, label: "Chrome", packaging: "flatpak" as const, why: "sandbox" as const };
    discovery = { preferred: null, found: [], skipped: [chrome], defaultSkipped: chrome };
    const r = await refusal("signin/start", { profile: "A" });
    expect(r.data).toEqual({ code: "sandboxed", browser: "Chrome", detail: "flatpak" });
    expect(state()).toEqual({ state: "failed", profile: "A", code: "sandboxed", browser: "Chrome", detail: "flatpak" });
  });

  it("a default skipped for another reason is no browser", async () => {
    const chrome = { id: "chrome" as const, label: "Chrome", packaging: "native" as const, why: "not-runnable" as const };
    discovery = { preferred: null, found: [], skipped: [chrome], defaultSkipped: chrome };
    expect((await refusal("signin/start", { profile: "A" })).data).toMatchObject({ code: "no-browser" });
  });

  it("the timeout ends the browser and stores nothing", async () => {
    signin.setSignInSeamsForTest({ discover: () => discovery, watch: { pollMs: 100, settleMs: 300 },
                                   now: () => Date.now() - signin.SIGN_IN_TIMEOUT_MS + 500 });
    const out = await start("T", []);
    await finished();
    expect(state()).toEqual({ state: "failed", profile: "T", code: "timeout", browser: "Chromium", detail: "" });
    expect(existsSync(join(jarDir, "T.json"))).toBe(false);
    await until(() => !groupLeft(out.browserPid), 5000);
    expect(signInDirs()).toEqual([]);
  }, 20000);

  it("the folder is gone after done, cancel, failure and timeout", async () => {
    await start("A", [{ at: 300, exit: 1 }]);
    expect(signInDirs()).toHaveLength(1);
    await finished();
    expect(state()).toEqual({ state: "failed", profile: "A", code: "crashed", browser: "Chromium", detail: "1" });
    expect(signInDirs()).toEqual([]);
    await start("A", []);
    expect(signInDirs()).toHaveLength(1);
    await call("signin/cancel");
    await finished();
    expect(state()).toEqual({ state: "cancelled", profile: "A" });
    expect(signInDirs()).toEqual([]);
    await start("A", [{ at: 300, closePages: true }]);
    await finished();
    expect(state()).toEqual({ state: "cancelled", profile: "A" });
    expect(signInDirs()).toEqual([]);
  }, 30000);

  it("quitting during a sign-in ends the browser and removes the folder", async () => {
    const out = await start("A", []);
    expect(signInDirs()).toHaveLength(1);
    ytdlpProc.shutdownYtdlp();
    expect(state()).toEqual({ state: "cancelled", profile: "A" });
    expect(signInDirs()).toEqual([]);
    await until(() => !groupLeft(out.browserPid), 5000);
    await new Promise((r) => setTimeout(r, 500));
    expect(state()).toEqual({ state: "cancelled", profile: "A" });
    expect(signInDirs()).toEqual([]);
  }, 20000);

  it("deleting or renaming the profile being signed in is refused", async () => {
    gc.mergeGuestCookies("Other", [{ domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "YSC", value: "y" }]);
    await start("Busy", []);
    await refusal("cookies/delete", { name: "Busy" });
    await refusal("cookies/rename", { oldName: "Busy", newName: "Moved" });
    await refusal("cookies/rename", { oldName: "Other", newName: "Busy" });
    expect(state()).toEqual({ state: "waiting", profile: "Busy", browser: "Chromium" });
    expect(existsSync(join(jarDir, "Other.json"))).toBe(true);
    await call("signin/cancel");
    await finished();
    await call("cookies/delete", { name: "Other" });
    expect(existsSync(join(jarDir, "Other.json"))).toBe(false);
  }, 20000);

  it("sign out forgets locally and starts a fresh guest", async () => {
    await start("S", [{ at: 200, cookies: SESSION }]);
    await finished();
    expect(jar("S").map((c) => c.name)).toContain("SAPISID");
    requests.length = 0;
    await call("signin/signOut", { profile: "S" });
    for (const u of requests) expect(new URL(u).hostname).not.toMatch(/(^|\.)google\.com$/);
    expect(gc.hasSignInCookie(jar("S"))).toBe(false);
    expect(jar("S").map((c) => c.name)).toContain("VISITOR_INFO1_LIVE");
    expect((await call("signin/state")).state).toBe("idle");
  }, 20000);

  it("the Windows sign-in reads the registry Qt sent", () => {
    const exe = join(scratch, "win", "chrome.exe");
    mkdirSync(join(scratch, "win"), { recursive: true });
    writeFileSync(exe, "");
    const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe|";
    expect(signin.discoverFor("win32", { [key]: exe }).found.map((b) => b.argv[0])).toContain(exe);
    expect(signin.discoverFor("win32", undefined).found.map((b) => b.argv[0])).not.toContain(exe);
  });

  it("an account_menu that refuses the cookies is a refused sign-in", async () => {
    for (const status of [401, 403] as const) {
      gc.mergeGuestCookies("R", [{ domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "YSC", value: "guest" }]);
      const before = readFileSync(join(jarDir, "R.json"), "utf8");
      account = status;
      await start("R", [{ at: 200, cookies: SESSION }]);
      await finished();
      expect(state()).toEqual({ state: "failed", profile: "R", code: "refused", browser: "Chromium", detail: "" });
      expect(readFileSync(join(jarDir, "R.json"), "utf8")).toBe(before);
    }
  }, 20000);

  it("a busy or failing YouTube is not a refusal", async () => {
    for (const status of [429, 500] as const) {
      account = status;
      expect(await innertube.accountWith(SESSION.map((c) => ({ domain: c.domain, name: c.name, value: c.value }))))
        .toEqual({ answered: false, account: null });
    }
  });

  it("an account_menu that never answers is given up on", async () => {
    account = "hang";
    const t0 = Date.now();
    expect(await innertube.accountWith(SESSION.map((c) => ({ domain: c.domain, name: c.name, value: c.value })), 200))
      .toEqual({ answered: false, account: null });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("quitting removes the folder only after the browser has exited", async () => {
    const out = await start("A", [{ term: 200 }]);
    await new Promise((r) => setTimeout(r, 500));
    ytdlpProc.shutdownYtdlp();
    expect(signInDirs()).toEqual([]);
    let st = "";
    try { st = readFileSync(`/proc/${out.browserPid}/stat`, "utf8"); } catch { }
    expect(st === "" || st.slice(st.lastIndexOf(")") + 2).startsWith("Z")).toBe(true);
    expect(state()).toEqual({ state: "cancelled", profile: "A" });
  }, 20000);

  it("a browser that ignores quitting keeps its folder for the next start's sweep", async () => {
    const out = await start("A", [{ term: "ignore" }]);
    const dir = join(run, signInDirs()[0]);
    const start0 = processStart(out.browserPid);
    await new Promise((r) => setTimeout(r, 500));
    ytdlpProc.shutdownYtdlp();
    expect(state()).toEqual({ state: "cancelled", profile: "A" });
    expect(existsSync(join(dir, "melo-owner.json"))).toBe(true);
    const killed: number[] = [];
    const swept = sweepSignInDirs([run], "/proc", (pid) => { killed.push(pid); }, 2000,
                                  (pid) => processStart(pid), "linux");
    expect(killed).toEqual([out.browserPid]);
    expect(start0).not.toBe("");
    expect(swept).toBe(1);
    expect(existsSync(dir)).toBe(false);
    await until(() => !groupLeft(out.browserPid), 5000);
  }, 20000);

  it("a folder that will not go at quit keeps its owner file for the sweep", async () => {
    const { chmodSync } = await import("fs");
    await start("A", []);
    const dir = join(run, signInDirs()[0]);
    mkdirSync(join(dir, "locked", "inner"), { recursive: true });
    chmodSync(join(dir, "locked"), 0o500);
    let trackedAtExit: boolean | null = null;
    ytdlpProc.onShutdown(() => { if (trackedAtExit === null) trackedAtExit = ytdlpProc.tempDirTracked(dir); });
    try {
      ytdlpProc.shutdownYtdlp();
      expect(trackedAtExit).toBe(false);
      expect(existsSync(join(dir, "melo-owner.json"))).toBe(true);
    } finally {
      chmodSync(join(dir, "locked"), 0o700);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);

  it("a failure after the browser started ends it before its folder goes", async () => {
    let pid = 0;
    signin.setSignInSeamsForTest({ discover: () => discovery, watch: { pollMs: 100, settleMs: 300 },
                                   afterSpawn: (p: number) => { pid = p; throw Object.assign(new Error("x"), { code: "EIO" }); } });
    expect((await refusal("signin/start", { profile: "A" })).data).toEqual({ code: "start-failed", browser: "Chromium", detail: "EIO" });
    expect(pid).toBeGreaterThan(1);
    pids.push(pid);
    expect(signInDirs()).toEqual([]);
    await until(() => !groupLeft(pid), 5000);
  }, 20000);

  it("a sign-in folder that cannot be made is the folder error", async () => {
    const { chmodSync } = await import("fs");
    chmodSync(run, 0o750);
    try {
      const r = await refusal("signin/start", { profile: "A" });
      expect(r.data).toMatchObject({ code: "folder", browser: "Chromium" });
      expect(state()).toMatchObject({ state: "failed", profile: "A", code: "folder", browser: "Chromium" });
    } finally { chmodSync(run, 0o700); }
  });

  it("a jar that cannot be written is the save error", async () => {
    const { chmodSync } = await import("fs");
    chmodSync(jarDir, 0o500);
    try {
      await start("NoWrite", [{ at: 200, cookies: SESSION }]);
      await finished();
      expect(state()).toEqual({ state: "failed", profile: "NoWrite", code: "save", browser: "Chromium", detail: "EACCES" });
    } finally { chmodSync(jarDir, 0o700); }
    expect(existsSync(join(jarDir, "NoWrite.json"))).toBe(false);
    expect(signInDirs()).toEqual([]);
  }, 20000);

  it("a spawn that throws is a failed start with no detail made up", async () => {
    const bad: SignInBrowser = { ...CHROMIUM, argv: ["/bin/no\0such"] };
    discovery = { preferred: bad, found: [bad], skipped: [] };
    expect((await refusal("signin/start", { profile: "A" })).data).toEqual({ code: "start-failed", browser: "Chromium", detail: "" });
  });

  it("any other failure to start is a failed start with a fixed detail", async () => {
    signin.setSignInSeamsForTest({ discover: () => { throw Object.assign(new Error("MELO-SENTINEL-boom /secret/path"), { code: "EIO" }); },
                                   watch: { pollMs: 100, settleMs: 300 } });
    expect((await refusal("signin/start", { profile: "A" })).data).toEqual({ code: "start-failed", browser: "", detail: "EIO" });
    expect(state()).toEqual({ state: "failed", profile: "A", code: "start-failed", browser: "", detail: "EIO" });
    signin.setSignInSeamsForTest({ discover: () => { throw new Error("MELO-SENTINEL-boom"); }, watch: { pollMs: 100, settleMs: 300 } });
    expect((await refusal("signin/start", { profile: "A" })).data).toMatchObject({ code: "start-failed", detail: "" });
  });

  it("the profile being signed in is guarded in any case", async () => {
    await start("Busy", []);
    expect((await refusal("cookies/delete", { name: "busy" })).message).toBe(signin.BUSY_TEXT);
    await refusal("cookies/rename", { oldName: "BUSY", newName: "Moved" });
    await refusal("cookies/rename", { oldName: "Other2", newName: "bUsy" });
  }, 20000);

  it("the activation token melo got goes to the browser", async () => {
    const out = await start("Tok", [], { activationToken: "melo-test-token_1" });
    const env = readFileSync(`/proc/${out.browserPid}/environ`, "latin1").split("\0");
    expect(env).toContain("XDG_ACTIVATION_TOKEN=melo-test-token_1");
    expect(said.some((l) => l.includes("melo-test-token_1"))).toBe(false);
  }, 20000);

  it("signing out of the profile being signed in is refused", async () => {
    await start("Busy", []);
    const r = await refusal("signin/signOut", { profile: "Busy" });
    expect(r.message).toBe(signin.BUSY_TEXT);
    expect(r.data).toEqual({ code: "busy", browser: "", detail: "" });
    expect(state()).toMatchObject({ state: "waiting", profile: "Busy" });
  }, 20000);

  it("a sign-out that cannot forget the session says why", async () => {
    await start("Stuck", [{ at: 200, cookies: SESSION }]);
    await finished();
    chmodSync(jarDir, 0o500);
    try {
      const r = await refusal("signin/signOut", { profile: "Stuck" });
      expect(r.data).toEqual({ code: "signout", browser: "", detail: "EACCES" });
      expect(r.message).not.toContain(jarDir);
    } finally { chmodSync(jarDir, 0o700); }
    await call("signin/signOut", { profile: "Stuck" });
    expect(gc.hasSignInCookie(jar("Stuck"))).toBe(false);
  }, 20000);

  it("signing out offline still forgets the session", async () => {
    await start("Offline", [{ at: 200, cookies: SESSION }]);
    await finished();
    offline = new TypeError("fetch failed");
    try { await call("signin/signOut", { profile: "Offline" }); } finally { offline = null; }
    expect(existsSync(join(jarDir, "Offline.json"))).toBe(false);
  }, 20000);

  it("a file error saving the fresh guest is logged and the sign-out succeeds", async () => {
    for (const code of ["EROFS", "EDQUOT"]) {
      await start("Ro", [{ at: 200, cookies: SESSION }]);
      await finished();
      said.length = 0;
      Object.assign(failWrite, { suffix: `${sep}Ro.json`, code });
      try { await call("signin/signOut", { profile: "Ro" }); } finally { Object.assign(failWrite, { suffix: "", code: "" }); }
      expect(existsSync(join(jarDir, "Ro.json"))).toBe(false);
      expect(state()).toEqual({ state: "idle" });
      expect(said.some((l) => l.includes(code) && l.includes("Ro"))).toBe(true);
      expect(said.some((l) => l.includes("MELO-SENTINEL"))).toBe(false);
    }
  }, 30000);

  it("offline the sign-out succeeds whatever code the fetch carries", async () => {
    for (const e of [Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
                     new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" }) })]) {
      await start("Net", [{ at: 200, cookies: SESSION }]);
      await finished();
      offline = e;
      try { await call("signin/signOut", { profile: "Net" }); } finally { offline = null; }
      expect(existsSync(join(jarDir, "Net.json"))).toBe(false);
      expect(state()).toEqual({ state: "idle" });
    }
  }, 30000);

  it("a full disk after the jar is gone signs out and says the disk is full", async () => {
    await start("Full", [{ at: 200, cookies: SESSION }]);
    await finished();
    Object.assign(failWrite, { suffix: `${sep}Full.json`, code: "ENOSPC" });
    let r: { message: string; data?: any };
    try { r = await refusal("signin/signOut", { profile: "Full" }); } finally { Object.assign(failWrite, { suffix: "", code: "" }); }
    expect(r.data).toEqual({ code: "signout", browser: "", detail: "ENOSPC" });
    expect(r.message).not.toContain("SENTINEL");
    expect(existsSync(join(jarDir, "Full.json"))).toBe(false);
    expect(state()).toEqual({ state: "idle" });
    expect(said.some((l) => l.includes("[signin] signed out of Full"))).toBe(true);
  }, 20000);

  it("Reset guest session says the disk is full", async () => {
    gc.mergeGuestCookies("Reset2", [{ domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "SAPISID", value: "v" }]);
    Object.assign(failWrite, { suffix: `${sep}Reset2.json`, code: "ENOSPC" });
    let r: { message: string; data?: any };
    try { r = await refusal("cookies/resetGuest", { profile: "Reset2" }); } finally { Object.assign(failWrite, { suffix: "", code: "" }); }
    expect(r.data).toEqual({ code: "reset", browser: "", detail: "ENOSPC" });
  }, 20000);

  it("Reset guest session clears the caches when it fails and says why", async () => {
    gc.mergeGuestCookies("Reset", [{ domain: ".youtube.com", path: "/", secure: true, expiry: in1y, name: "SAPISID", value: "v" }]);
    const browserJar = join(data, "browser-cookies", "chrome.txt");
    mkdirSync(join(data, "browser-cookies"), { recursive: true });
    writeFileSync(browserJar, "# Netscape HTTP Cookie File\n");
    chmodSync(jarDir, 0o500);
    try {
      const r = await refusal("cookies/resetGuest", { profile: "Reset" });
      expect(r.data).toEqual({ code: "reset", browser: "", detail: "EACCES" });
      expect(r.message).not.toContain(jarDir);
    } finally { chmodSync(jarDir, 0o700); }
    expect(existsSync(browserJar)).toBe(false);
    offline = new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) });
    try { await call("cookies/resetGuest", { profile: "Reset" }); } finally { offline = null; }
    expect(existsSync(join(jarDir, "Reset.json"))).toBe(false);
  }, 20000);

  it("signing out of the profile just signed in leaves no sign-in state", async () => {
    await start("Done", [{ at: 200, cookies: SESSION }]);
    await finished();
    expect(state().state).toBe("done");
    await call("signin/signOut", { profile: "Elsewhere" });
    expect(state().state).toBe("done");
    told.length = 0;
    await call("signin/signOut", { profile: "Done" });
    expect(state()).toEqual({ state: "idle" });
    expect(told).toContainEqual(["signin/state", { state: "idle" }]);
  }, 20000);

  it("a yt-dlp run that ends after a sign-out does not sign back in", async () => {
    await start("A", [{ at: 200, cookies: SESSION }]);
    await finished();
    const old = gc.withGuestJar(await streams.cookieArgs());
    expect(gc.hasSignInCookie(gc.parseNetscapeCookieFile(old.args[1]))).toBe(true);
    await call("signin/signOut", { profile: "A" });
    old.done(true);
    expect(gc.hasSignInCookie(jar("A"))).toBe(false);
    const next = gc.withGuestJar(await streams.cookieArgs());
    expect(gc.hasSignInCookie(gc.parseNetscapeCookieFile(next.args[1]))).toBe(false);
    next.done(true);
    expect(existsSync(old.args[1]) || existsSync(next.args[1])).toBe(false);
  }, 20000);

  it("turning legacy login off moves a browser identity to Guest and keeps the permissions", async () => {
    await call("settings/set", { patch: { cookieSource: "browser", streamCookieSource: "browser", browser: "chrome",
                                          browserAccess: { chrome: true }, legacyLogin: "on" } });
    told.length = 0;
    const out = await call("settings/set", { patch: { legacyLogin: "off" } });
    expect(out).toMatchObject({ legacyLogin: "off", cookieSource: "guest", streamCookieSource: "same",
                                browserAccess: { chrome: true } });
    expect(JSON.parse(readFileSync(join(data, "settings.v2.json"), "utf8")))
      .toMatchObject({ legacyLogin: "off", cookieSource: "guest", streamCookieSource: "same" });
    expect(told.map(([m]) => m)).toContain("subs/changed");
    await call("settings/set", { patch: { cookieProfile: "A" } });
  });

  it("with legacy login off the handlers read no browser and refuse a browser identity", async () => {
    mkdirSync(join(process.env.XDG_CONFIG_HOME!, "google-chrome"), { recursive: true });
    await call("settings/set", { patch: { browserAccess: { chrome: true }, legacyLogin: "off" } });
    try {
      const imp = await refusal("cookies/import", { browser: "chrome", profile: "A" });
      expect(imp.message).toBe("reading chrome is not allowed");
      expect((await call("cookies/pickBrowser")).browsers).toEqual([]);
      expect(await call("cookies/status", { source: "browser", browser: "chrome", profile: "A" }))
        .toMatchObject({ allowed: false, signedIn: false });
      expect((await refusal("settings/set", { patch: { cookieSource: "browser", browser: "chrome" } })).message)
        .toBe(LEGACY_OFF_TEXT);
      expect((await refusal("settings/set", { patch: { streamCookieSource: "browser" } })).message).toBe(LEGACY_OFF_TEXT);
      expect(JSON.parse(readFileSync(join(data, "settings.v2.json"), "utf8")))
        .toMatchObject({ cookieSource: "guest", streamCookieSource: "same" });
      expect(await call("settings/set", { patch: { legacyLogin: "on", cookieSource: "browser", browser: "chrome" } }))
        .toMatchObject({ legacyLogin: "on", cookieSource: "browser" });
    } finally {
      await call("settings/set", { patch: { legacyLogin: "off", browserAccess: {}, cookieProfile: "A" } });
      rmSync(join(process.env.XDG_CONFIG_HOME!, "google-chrome"), { recursive: true, force: true });
    }
  });

  it("only on and off are taken for legacy login from settings/set", async () => {
    await call("settings/set", { patch: { legacyLogin: "off" } });
    expect(await call("settings/set", { patch: { legacyLogin: "used" } })).toMatchObject({ legacyLogin: "off" });
    await call("settings/set", { patch: { legacyLogin: "maybe" } });
    expect(JSON.parse(readFileSync(join(data, "settings.v2.json"), "utf8")).legacyLogin).toBe("off");
  });

  it("turning legacy login off ends every browser run and drops the browser jars", async () => {
    await call("settings/set", { patch: { legacyLogin: "on", browserAccess: { chrome: true } } });
    const slow = join(scratch, "slow-yt-dlp");
    writeFileSync(slow, "#!/bin/bash\nsleep 30\n", { mode: 0o755 });
    const jarFile = join(data, "browser-cookies", "chrome.txt");
    mkdirSync(join(data, "browser-cookies"), { recursive: true });
    writeFileSync(jarFile, "# Netscape HTTP Cookie File\n");
    const chrome = ytdlpProc.runYtdlp(slow, ["--cookies-from-browser", "chrome", "x"]);
    const brave = ytdlpProc.runYtdlp(slow, ["--cookies-from-browser", "brave", "x"]);
    const t0 = Date.now();
    await call("settings/set", { patch: { legacyLogin: "off" } });
    await Promise.all([
      expect(chrome).rejects.toMatchObject({ name: "Error", message: "reading chrome is not allowed" }),
      expect(brave).rejects.toMatchObject({ message: "reading brave is not allowed" }),
    ]);
    expect(Date.now() - t0).toBeLessThan(10000);
    expect(existsSync(jarFile)).toBe(false);
    await call("settings/set", { patch: { browserAccess: {}, cookieProfile: "A" } });
  }, 20000);

  it("a guest run that began before a sign-in does not write over the session", async () => {
    await call("signin/signOut", { profile: "A" });
    const old = gc.withGuestJar(await streams.cookieArgs());
    expect(gc.hasSignInCookie(gc.parseNetscapeCookieFile(old.args[1]))).toBe(false);
    await start("A", [{ at: 200, cookies: [...SESSION, cdp(".youtube.com", "VISITOR_INFO1_LIVE")] }]);
    await finished();
    expect(state().state).toBe("done");
    old.done(true);
    const visitor = jar("A").find((c) => c.name === "VISITOR_INFO1_LIVE");
    expect(visitor?.value).toBe("MELO-SENTINEL-VISITOR_INFO1_LIVE");
    expect(gc.hasSignInCookie(jar("A"))).toBe(true);
  }, 20000);

  it("a new profile takes its own copy of another profile's sign-in", async () => {
    await start("Src", [{ at: 200, cookies: SESSION }]);
    await finished();
    await call("cookies/create", { name: "Copy", signIns: [{ service: "youtube", from: "Src" }] });
    expect(jar("Copy")).toEqual(jar("Src"));
    const status = (p: string) => call("cookies/status", { source: "guest", profile: p });
    expect((await status("Copy")).account?.name).toBe("Ada Lovelace");
    await call("signin/signOut", { profile: "Src" });
    expect(gc.hasSignInCookie(jar("Src"))).toBe(false);
    expect(gc.hasSignInCookie(jar("Copy"))).toBe(true);
    expect((await status("Copy")).signedIn).toBe(true);
    await start("Src", [{ at: 200, cookies: SESSION }]);
    await finished();
    await call("cookies/create", { name: "Copy 2", signIns: [{ service: "youtube", from: "Src" }] });
    await call("signin/signOut", { profile: "Copy 2" });
    expect(gc.hasSignInCookie(jar("Copy 2"))).toBe(false);
    expect(gc.hasSignInCookie(jar("Src"))).toBe(true);
    expect((await status("Src")).signedIn).toBe(true);
  }, 30000);

  it("No sign-in makes the profile a fresh guest, as before", async () => {
    await call("cookies/create", { name: "Plain" });
    expect(jar("Plain").map((c) => [c.name, c.value]).sort()).toEqual([
      ["VISITOR_INFO1_LIVE", "MELO-SENTINEL-GUEST"], ["YSC", "MELO-SENTINEL-YSC"]]);
    expect((await call("cookies/status", { source: "guest", profile: "Plain" })).signedIn).toBe(false);
  }, 20000);

  it("a copy of a profile that is not signed in is refused and makes nothing", async () => {
    await call("cookies/create", { name: "Guest" });
    await expect(call("cookies/create", { name: "Copy 3", signIns: [{ service: "youtube", from: "Guest" }] })).rejects.toThrow("Guest is not signed in");
    await expect(call("cookies/create", { name: "Copy 3", signIns: [{ service: "youtube", from: "Nobody" }] })).rejects.toThrow("Nobody is not signed in");
    await expect(call("cookies/create", { name: "Copy 3", signIns: [{ service: "youtube", from: "../x" }] })).rejects.toThrow(gc.BAD_PROFILE_NAME);
    expect(existsSync(join(jarDir, "Copy 3.json"))).toBe(false);
  }, 20000);

  it("no cookie value reaches stderr, results or notifications", () => {
    expect(said.length).toBeGreaterThan(0);
    expect(told.length).toBeGreaterThan(0);
    for (const text of [...said, ...answers, ...told.map((t) => JSON.stringify(t))]) expect(text).not.toContain("MELO-SENTINEL");
  });
});
