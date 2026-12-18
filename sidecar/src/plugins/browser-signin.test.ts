import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { browserCookieValue, browserNames } from "./browser-signin";
import { readFirefoxDirectForTest } from "../guest-cookies";
import { setBrowserAccessForTest } from "../browser-access";
import * as fx from "../browser-storage-fixtures";
import { tempDir } from "../test-temp";

let dir: string;
const probe = () => ({ platform: "linux" as const, home: dir, env: {}, exists: existsSync });
const later = Math.floor(Date.now() / 1000) + 86400;

function profile(cookies: [string, string, string][]) {
  const root = join(dir, ".mozilla", "firefox"), ff = join(root, "abcd.default-release");
  mkdirSync(join(ff, "sessionstore-backups"), { recursive: true });
  writeFileSync(join(root, "profiles.ini"), "[Install1]\nDefault=abcd.default-release\n\n[Profile0]\nPath=abcd.default-release\nIsRelative=1\n");
  rmSync(join(ff, "cookies.sqlite"), { force: true });
  rmSync(join(ff, "storage"), { recursive: true, force: true });
  const db = new DatabaseSync(join(ff, "cookies.sqlite"));
  db.exec(`CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT '',
    name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER); PRAGMA user_version = 16;`);
  const ins = db.prepare("INSERT INTO moz_cookies (originAttributes, name, value, host, path, expiry, isSecure) VALUES ('', ?, ?, ?, '/', ?, 1)");
  for (const [name, value, host] of cookies) ins.run(name, value, host, later * 1000);
  db.close();
  const ls = join(ff, "storage", "default", "https+++music.example.com", "ls");
  mkdirSync(ls, { recursive: true });
  fx.writeFirefoxLocalStorage(join(ls, "data.sqlite"), "access_token", "tok-123");
  writeFileSync(join(ff, "sessionstore-backups", "recovery.jsonlz4"),
                fx.mozLz4(fx.sessionRestoreJson("https://music.example.com", "csrf", "c-1")));
}

beforeEach(() => { dir = tempDir("melo-signin-"); readFirefoxDirectForTest(true); });
afterEach(() => { readFirefoxDirectForTest(false); setBrowserAccessForTest(() => true); rmSync(dir, { recursive: true, force: true }); });

describe("browser sign-in", () => {
  it("lists a site's cookie and storage names, never their values", async () => {
    profile([["session", "s-secret", ".music.example.com"], ["theme", "dark", "music.example.com"], ["sid", "other", ".elsewhere.net"]]);
    const r = await browserNames("music.example.com", "firefox", probe());
    expect(r.browser).toBe("firefox");
    expect(r.names).toEqual([{ name: "session", kind: "cookie" }, { name: "theme", kind: "cookie" },
                             { name: "csrf", kind: "storage" }, { name: "access_token", kind: "storage" }]);
    expect(JSON.stringify(r)).not.toMatch(/s-secret|dark|tok-123|c-1/);
  });

  it("reads one cookie fresh on each use, the site's own first", async () => {
    profile([["session", "sub", ".api.music.example.com"], ["session", "own", ".music.example.com"]]);
    expect(await browserCookieValue("firefox", "https://music.example.com", "session", probe())).toBe("own");
    expect(await browserCookieValue("firefox", "https://music.example.com", "missing", probe())).toBeNull();
    profile([["session", "new", ".music.example.com"]]);
    expect(await browserCookieValue("firefox", "https://music.example.com", "session", probe())).toBe("new");
  });

  it("asks for the browser's Allow first, and reads nothing without it", async () => {
    profile([["session", "s", ".music.example.com"]]);
    setBrowserAccessForTest(() => false);
    expect(await browserNames("music.example.com", "firefox", probe())).toEqual({ browser: "firefox", allow: "firefox" });
    expect(await browserCookieValue("firefox", "https://music.example.com", "session", probe())).toBeNull();
  });

  it("refuses the sign-in sites, public suffixes and no browser", async () => {
    expect((await browserNames("accounts.google.com", "firefox", probe())).error).toBe("accounts.google.com can never be read.");
    expect((await browserNames("youtube.com", "firefox", probe())).error).toBe("youtube.com can never be read.");
    expect((await browserNames("co.uk", "firefox", probe())).error).toBe("co.uk is a public suffix, not a site.");
    expect((await browserNames("music.example.com", "", probe())).error).toBe("No browser set for your account.");
  });
});
