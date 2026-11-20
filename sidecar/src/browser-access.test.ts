import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { setEnv } from "./env";
import { saveSettings, fromSaved, defaultSettings, loadSettings } from "./settings";
import {
  BrowserNotAllowedError, browserAllowed, browserKey, cookieBrowsersIn, fallbackAfterRevoke, revokedBy,
  setBrowserAccessForTest,
} from "./browser-access";
import { dumpBrowserCookies, importBrowserCookies, readChromeCookies } from "./guest-cookies";
import { clearCookieCache, resolveCookies } from "./innertube";
import { cookieArgs, streamCookieArgs } from "./streams";
import { runYtdlp } from "./ytdlp-proc";
import { readBrowserStorage, readBrowserStorageAll } from "./browser-storage";
import * as fx from "./browser-storage-fixtures";

const unix = process.platform !== "win32";

// A fake yt-dlp that notes every run and writes one YouTube cookie, and a
// fake Firefox profile: no test reads this machine's browsers.
describe.skipIf(!unix)("reading a browser needs its permission", () => {
  const root = mkdtempSync(join(tmpdir(), "melo-access-test-"));
  const fake = join(root, "yt-dlp");
  const runs = join(root, "runs");
  const oldCache = process.env.XDG_CACHE_HOME;
  const ORIGIN = "https://music.example";

  const ran = (): string[] => existsSync(runs) ? readFileSync(runs, "utf8").trim().split("\n").filter(Boolean) : [];
  const allow = (access: Record<string, boolean>, more: Record<string, unknown> = {}): void => {
    saveSettings({ browserAccess: access, ...more } as any);
  };

  beforeAll(() => {
    process.env.XDG_CACHE_HOME = join(root, "cache");
    process.env.MELO_FAKE_RUNS = runs;
    writeFileSync(fake, `#!/bin/bash
echo "$*" >> "$MELO_FAKE_RUNS"
shift 2
f="$4"
{ echo "# Netscape HTTP Cookie File"
  printf '.youtube.com\\tTRUE\\t/\\tTRUE\\t2000000000\\tSAPISID\\tyt1\\n'
} > "$f"
exit 1
`);
    chmodSync(fake, 0o755);
    setEnv({ dataDir: root, musicDir: root, ytdlpPath: fake, osPrefersDark: false, appVersion: "t" } as any);
    setBrowserAccessForTest(null);
    const ff = join(root, "home", ".mozilla", "firefox", "abcd.default-release");
    mkdirSync(join(ff, "sessionstore-backups"), { recursive: true });
    writeFileSync(join(root, "home", ".mozilla", "firefox", "profiles.ini"),
      "[Install1]\nDefault=abcd.default-release\n\n[Profile0]\nPath=abcd.default-release\nIsRelative=1\n");
    writeFileSync(join(ff, "sessionstore-backups", "recovery.jsonlz4"), fx.mozLz4(fx.sessionRestoreJson(ORIGIN, "k", "live")));
  });
  afterAll(() => {
    setBrowserAccessForTest(() => true);
    if (oldCache === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = oldCache;
    delete process.env.MELO_FAKE_RUNS;
    rmSync(root, { recursive: true, force: true });
  });
  beforeEach(() => {
    rmSync(runs, { force: true });
    clearCookieCache();
    allow({}, { cookieSource: "guest", streamCookieSource: "same", browser: "chrome" });
  });

  const probe = () => ({ platform: "linux", home: join(root, "home"), env: {}, exists: existsSync });

  it("reads nothing on any path while not allowed", async () => {
    await expect(dumpBrowserCookies("chrome")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(importBrowserCookies("chrome", "Default")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(readChromeCookies("/bin/false", root)).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(resolveCookies("browser", "chrome", "")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(runYtdlp(fake, ["--cookies-from-browser", "chrome", "-j", "x"])).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(runYtdlp(fake, ["--cookies-from-browser=chrome+gnomekeyring:Profile 1", "x"])).rejects.toBeInstanceOf(BrowserNotAllowedError);
    expect(readBrowserStorage("firefox", ORIGIN, "k", probe())).toBeNull();
    expect(readBrowserStorageAll("firefox", ORIGIN, "k", probe())).toEqual([]);
    expect(ran()).toEqual([]);
  });

  it("an account or stream identity on a browser not allowed passes no browser to yt-dlp", async () => {
    allow({}, { cookieSource: "browser", streamCookieSource: "browser", browser: "chrome" });
    expect(await cookieArgs()).toEqual([]);
    expect(await streamCookieArgs()).toEqual([]);
    allow({ chrome: true });
    expect(await cookieArgs()).toEqual(["--cookies-from-browser", "chrome"]);
    expect(await streamCookieArgs()).toEqual(["--cookies-from-browser", "chrome"]);
  });

  it("reads once allowed, and only the browser allowed", async () => {
    allow({ chrome: true });
    const got = await resolveCookies("browser", "chrome", "");
    expect(got.map((c) => c.name)).toEqual(["SAPISID"]);
    expect(ran()).toHaveLength(1);
    expect(ran()[0]).toContain("--cookies-from-browser chrome");
    await expect(dumpBrowserCookies("brave")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    expect(readBrowserStorage("firefox", ORIGIN, "k", probe())).toBeNull();
    allow({ chrome: true, firefox: true });
    expect(readBrowserStorage("firefox", ORIGIN, "k", probe())).toBe("live");
    expect(ran()).toHaveLength(1);
  });

  it("turned off, what was read is not used and nothing is read again", async () => {
    allow({ chrome: true });
    await resolveCookies("browser", "chrome", "");
    allow({ chrome: false });
    await expect(resolveCookies("browser", "chrome", "")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(runYtdlp(fake, ["--cookies-from-browser", "chrome", "x"])).rejects.toBeInstanceOf(BrowserNotAllowedError);
    expect(ran()).toHaveLength(1);
  });

  it("turned off while a read runs, the read is dropped", async () => {
    allow({ chrome: true });
    const read = resolveCookies("browser", "chrome", "");
    allow({ chrome: false });
    await expect(read).rejects.toBeInstanceOf(BrowserNotAllowedError);
  });

  it("is kept in settings, by yt-dlp's browser name", () => {
    allow({ chrome: true });
    expect(loadSettings().browserAccess).toEqual({ chrome: true });
    expect(browserAllowed("Chrome")).toBe(true);
    expect(browserAllowed("chrome:Profile 1")).toBe(true);
    expect(browserAllowed("firefox")).toBe(false);
    expect(browserAllowed("")).toBe(false);
  });
});

describe("browser names and switches", () => {
  it("names the browser in each yt-dlp spelling", () => {
    expect(browserKey("chrome+kwallet6:Profile 1::none")).toBe("chrome");
    expect(cookieBrowsersIn(["-j", "--cookies-from-browser", "Firefox", "--cookies-from-browser=brave:x"]))
      .toEqual(["firefox", "brave"]);
    expect(cookieBrowsersIn(["--cookies", "/tmp/c.txt"])).toEqual([]);
  });

  it("finds the browsers a patch turns off", () => {
    expect(revokedBy({ chrome: true, firefox: true }, { chrome: true, firefox: false })).toEqual(["firefox"]);
    expect(revokedBy({ chrome: false }, {})).toEqual([]);
    expect(revokedBy(undefined, { chrome: true })).toEqual([]);
  });

  it("an identity on a browser turned off goes to Guest", () => {
    const s = { browser: "chrome", cookieSource: "browser", streamCookieSource: "browser" };
    expect(fallbackAfterRevoke(s, ["chrome"])).toEqual({ cookieSource: "guest", streamCookieSource: "same" });
    expect(fallbackAfterRevoke({ ...s, cookieSource: "guest" }, ["chrome"])).toEqual({ streamCookieSource: "same" });
    expect(fallbackAfterRevoke(s, ["firefox"])).toEqual({});
  });
});

// Upgrading keeps the browser already in use; every other starts off.
describe("browser access from before it was asked", () => {
  it("a browser account keeps its browser", () => {
    expect(fromSaved({ cookieSource: "browser", browser: "chrome" }).browserAccess).toEqual({ chrome: true });
  });
  it("browser stream cookies keep their browser", () => {
    expect(fromSaved({ cookieSource: "guest", streamCookieSource: "browser", browser: "brave" }).browserAccess)
      .toEqual({ brave: true });
  });
  it("a plugin granted browser storage keeps the browser it reads", () => {
    const plugins = { enabled: { p: true }, grants: { p: { ui: false, rawNetwork: false, intercept: [], browserStorage: ["https://x.test"], storageSeen: [] } } };
    expect(fromSaved({ cookieSource: "guest", browser: "firefox", plugins } as any).browserAccess).toEqual({ firefox: true });
    plugins.enabled.p = false;
    expect(fromSaved({ cookieSource: "guest", browser: "firefox", plugins } as any).browserAccess).toEqual({});
  });
  it("a guest or no-account user starts with none", () => {
    expect(fromSaved({ cookieSource: "guest", browser: "firefox" }).browserAccess).toEqual({});
    expect(fromSaved({ cookieSource: "none", browser: "chrome" }).browserAccess).toEqual({});
  });
  it("a saved answer is kept, a turned-off browser stays off", () => {
    expect(fromSaved({ cookieSource: "browser", browser: "chrome", browserAccess: { chrome: false } }).browserAccess)
      .toEqual({ chrome: false });
  });
  it("a new install allows none", () => {
    expect(defaultSettings().browserAccess).toEqual({});
  });
});
