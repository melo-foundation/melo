import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { setEnv } from "./env";
import { saveSettings, fromSaved, defaultSettings, loadSettings } from "./settings";
import {
  BrowserNotAllowedError, browserAllowed, browserCookiesAllowed, browserKey, cookieBrowsersIn, fallbackAfterLegacyOff, fallbackAfterRevoke,
  legacyEvidence, revokedBy, setBrowserAccessForTest,
} from "./browser-access";
import { dumpBrowserCookies, importBrowserCookies, readChromeCookies } from "./guest-cookies";
import { clearCookieCache, resolveCookies } from "./innertube";
import { cookieArgs, streamCookieArgs } from "./streams";
import { runYtdlp, stopBrowserRuns } from "./ytdlp-proc";
import { readBrowserStorage, readBrowserStorageAll } from "./browser-storage";
import * as fx from "./browser-storage-fixtures";
import { tempDir } from "./test-temp";

const unix = process.platform !== "win32";

describe.skipIf(!unix)("reading a browser needs its permission", () => {
  const root = tempDir("melo-access-test-");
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
[ -n "$MELO_FAKE_SLOW" ] && sleep "$MELO_FAKE_SLOW"
b=""; f=""
while [ $# -gt 0 ]; do
  case "$1" in --cookies-from-browser) b="$2"; shift 2 ;; --cookies) f="$2"; shift 2 ;; *) shift ;; esac
done
# a jar written anywhere but the absolute path melo gave lands in the repo
case "$f" in /*) ;; *) echo "ERROR: --cookies is not an absolute path: '$f'" >&2; exit 2 ;; esac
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
    allow({}, { cookieSource: "guest", streamCookieSource: "same", browser: "chrome", legacyLogin: "used" });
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

  it("an import turned off while it reads keeps nothing", async () => {
    allow({ chrome: true });
    process.env.MELO_FAKE_SLOW = "0.6";
    try {
      const imp = importBrowserCookies("chrome", "Default");
      await new Promise((r) => setTimeout(r, 150));
      allow({ chrome: false });
      await expect(imp).rejects.toBeInstanceOf(BrowserNotAllowedError);
    } finally { delete process.env.MELO_FAKE_SLOW; }
    const jar = join(root, "guest-cookies", "Default.json");
    expect(existsSync(jar) ? readFileSync(jar, "utf8") : "").not.toContain("SAPISID");
  });

  it("turning a browser off ends the yt-dlp runs reading it, and only those", async () => {
    allow({ chrome: true, firefox: true });
    process.env.MELO_FAKE_SLOW = "5";
    try {
      const t0 = Date.now();
      const chrome = runYtdlp(fake, ["--cookies-from-browser", "chrome", "-j", "x"]);
      const firefox = runYtdlp(fake, ["--cookies-from-browser", "firefox", "-j", "x"]);
      await new Promise((r) => setTimeout(r, 150));
      expect(stopBrowserRuns("chrome")).toBe(1);
      await expect(chrome).rejects.toBeInstanceOf(BrowserNotAllowedError);
      expect(Date.now() - t0).toBeLessThan(4000);
      expect(stopBrowserRuns("firefox")).toBe(1);
      await expect(firefox).rejects.toBeInstanceOf(BrowserNotAllowedError);
    } finally { delete process.env.MELO_FAKE_SLOW; }
  }, 15000);

  it("no prefix of --cookies-from-browser yt-dlp would expand gets past", async () => {
    for (const args of [["--cookies-from-b", "chrome"], ["--cookies-", "chrome"], ["--cookies-f=chrome"],
                        ["--cookies-from-browser=chrome"], ["-j", "--cookies-from-browse", "chrome:Profile 1"]])
      await expect(runYtdlp(fake, [...args, "x"]), args.join(" ")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    expect(ran()).toEqual([]);
  });

  it("with legacy login off no browser's cookies are read, and a granted browser's storage still is", async () => {
    allow({ chrome: true, firefox: true }, { legacyLogin: "off" });
    await expect(importBrowserCookies("chrome", "Default")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(resolveCookies("browser", "chrome", "")).rejects.toBeInstanceOf(BrowserNotAllowedError);
    await expect(runYtdlp(fake, ["--cookies-from-browser", "chrome", "-j", "x"])).rejects.toBeInstanceOf(BrowserNotAllowedError);
    allow({ chrome: true, firefox: true }, { legacyLogin: "off", cookieSource: "browser", streamCookieSource: "browser" });
    expect(await cookieArgs()).toEqual([]);
    expect(await streamCookieArgs()).toEqual([]);
    expect(ran()).toEqual([]);
    expect(readBrowserStorage("firefox", ORIGIN, "k", probe())).toBe("live");
    expect(browserAllowed("chrome")).toBe(true);
    expect(browserCookiesAllowed("chrome")).toBe(false);
    setBrowserAccessForTest(() => true);
    try { expect(browserCookiesAllowed("brave")).toBe(false); } finally { setBrowserAccessForTest(null); }
    allow({ chrome: true }, { legacyLogin: "on", cookieSource: "guest", streamCookieSource: "same" });
    expect(browserCookiesAllowed("chrome")).toBe(true);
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
    expect(cookieBrowsersIn(["--no-cookies-from-browser", "--cookies=/tmp/c.txt"])).toEqual([]);
    expect(cookieBrowsersIn(["--cookies-from-br", "Brave", "--cookies-fr=edge"])).toEqual(["brave", "edge"]);
    expect(cookieBrowsersIn(["--cookies-from-browser"])).toEqual([""]);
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

describe("legacy login", () => {
  const guest = { browserAccess: {}, cookieSource: "guest", streamCookieSource: "same" } as const;
  it("any browser ever asked about, a browser identity or a signed-in jar is evidence", () => {
    expect(legacyEvidence(guest, false)).toBe(false);
    expect(legacyEvidence({ ...guest, browserAccess: { firefox: false } }, false)).toBe(true);
    expect(legacyEvidence({ ...guest, cookieSource: "browser" }, false)).toBe(true);
    expect(legacyEvidence({ ...guest, streamCookieSource: "browser" }, false)).toBe(true);
    expect(legacyEvidence(guest, true)).toBe(true);
    expect(legacyEvidence({ cookieSource: "none", streamCookieSource: "same" }, false)).toBe(false);
  });

  it("turning it off leaves a browser identity for Guest and Same", () => {
    const s = { browser: "chrome", cookieSource: "browser", streamCookieSource: "browser" };
    expect(fallbackAfterLegacyOff(s)).toEqual({ cookieSource: "guest", streamCookieSource: "same" });
    expect(fallbackAfterLegacyOff({ ...s, browser: "some-fork" })).toEqual({ cookieSource: "guest", streamCookieSource: "same" });
    expect(fallbackAfterLegacyOff({ ...s, cookieSource: "none" })).toEqual({ streamCookieSource: "same" });
    expect(fallbackAfterLegacyOff({ ...s, cookieSource: "guest", streamCookieSource: "same" })).toEqual({});
  });
});

describe("browser access from before it was asked", () => {
  const root = tempDir("melo-access-saved-");
  beforeAll(() => setEnv({ dataDir: root, musicDir: root, ytdlpPath: "", osPrefersDark: false, appVersion: "t" } as any));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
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
