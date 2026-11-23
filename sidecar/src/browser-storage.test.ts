import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  decodeMozLz4, lz4Block, sessionValueFromJson, firefoxSessionStorage, firefoxLocalStorageFile, readBrowserStorage,
  decodeChromiumString, chromiumSessionStorage, chromiumLocalStorage, normalizeOrigin,
  sessionValuesFromJson, firefoxSessionStorageAll, chromiumSessionStorageAll, readBrowserStorageAll,
} from "./browser-storage";
import {
  isRefusedStorageSite, registrableDomain, storageSiteOf, validatePermissions,
} from "./plugins/permissions";
import * as fx from "./browser-storage-fixtures";

const ORIGIN = "https://soundcloud.com";
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "melo-bs-test-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

// Firefox sessionStorage lives in mozLz4-compressed session-restore files.
describe("Firefox session restore", () => {
  it("round-trips mozLz4 and reads the value out of the JSON", () => {
    const json = fx.sessionRestoreJson(ORIGIN, "token", "abc123");
    const back = decodeMozLz4(fx.mozLz4(json));
    expect(back?.toString("utf-8")).toBe(json);
    expect(sessionValueFromJson(json, ORIGIN, "token")).toBe("abc123");
  });

  it("picks the value from the most recently used tab, not the first", () => {
    // two tabs on one origin with the same key: the live (later lastAccessed)
    // tab wins, so a stale tab never shadows it
    const json = JSON.stringify({
      windows: [{ tabs: [
        { lastAccessed: 100, storage: { [ORIGIN]: { token: "stale" } } },
        { lastAccessed: 200, storage: { [ORIGIN]: { token: "fresh" } } },
      ] }],
    });
    expect(sessionValueFromJson(json, ORIGIN, "token")).toBe("fresh");
    const flipped = JSON.stringify({
      windows: [{ tabs: [
        { lastAccessed: 200, storage: { [ORIGIN]: { token: "fresh" } } },
        { lastAccessed: 100, storage: { [ORIGIN]: { token: "stale" } } },
      ] }],
    });
    expect(sessionValueFromJson(flipped, ORIGIN, "token")).toBe("fresh");
  });

  it("decodes an LZ4 block that contains a back-reference (match)", () => {
    // literal "A", then an 8-byte match at offset 1 -> nine A's
    expect(lz4Block(Buffer.from([0x14, 0x41, 0x01, 0x00]), 9).toString()).toBe("AAAAAAAAA");
  });

  it("takes the value from the newer of recovery / baklz4", () => {
    const backups = join(dir, "sessionstore-backups");
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(backups, "recovery.jsonlz4"), fx.mozLz4(fx.sessionRestoreJson(ORIGIN, "k", "fromRecovery")));
    writeFileSync(join(backups, "recovery.baklz4"), fx.mozLz4(fx.sessionRestoreJson(ORIGIN, "k", "fromBak")));

    const older = new Date(2020, 0, 1), newer = new Date(2024, 0, 1);
    utimesSync(join(backups, "recovery.baklz4"), older, older);
    utimesSync(join(backups, "recovery.jsonlz4"), newer, newer);
    expect(firefoxSessionStorage(backups, ORIGIN, "k")?.value).toBe("fromRecovery");

    utimesSync(join(backups, "recovery.baklz4"), newer, newer);
    utimesSync(join(backups, "recovery.jsonlz4"), older, older);
    expect(firefoxSessionStorage(backups, ORIGIN, "k")?.value).toBe("fromBak");
  });

  it("reads a Firefox sessionStorage value through the full copy path", () => {
    // the copy step must keep recovery.jsonlz4's name: the reader finds the file by it
    const ff = join(dir, ".mozilla", "firefox", "abcd.default-release");
    const backups = join(ff, "sessionstore-backups");
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(dir, ".mozilla", "firefox", "profiles.ini"),
      "[Install1]\nDefault=abcd.default-release\n\n[Profile0]\nPath=abcd.default-release\nIsRelative=1\n");
    writeFileSync(join(backups, "recovery.jsonlz4"), fx.mozLz4(fx.sessionRestoreJson(ORIGIN, "k", "live")));
    expect(readBrowserStorage("firefox", ORIGIN, "k",
      { platform: "linux", home: dir, env: {}, exists: existsSync })).toBe("live");
  });

  it("returns null for a different origin or a missing key", () => {
    const backups = join(dir, "sessionstore-backups");
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(backups, "recovery.jsonlz4"), fx.mozLz4(fx.sessionRestoreJson(ORIGIN, "k", "v")));
    expect(firefoxSessionStorage(backups, "https://evil.test", "k")).toBeNull();
    expect(firefoxSessionStorage(backups, ORIGIN, "other")).toBeNull();
  });
});

// browserStorageAll returns every candidate, so a plugin can pick one (e.g. the
// unexpired token when another tab's has gone stale).
describe("browserStorageAll (every candidate)", () => {
  it("collects every distinct value across tabs, where single-value picks the newest", () => {
    const json = JSON.stringify({
      windows: [{ tabs: [
        { lastAccessed: 100, storage: { [ORIGIN]: { token: "stale" } } },
        { lastAccessed: 200, storage: { [ORIGIN]: { token: "fresh" } } },
      ] }],
      _closedWindows: [{ tabs: [
        { lastAccessed: 50, storage: { [ORIGIN]: { token: "closed" } } },
        { lastAccessed: 60, storage: { [ORIGIN]: { token: "fresh" } } },   // duplicate -> deduped
      ] }],
    });
    expect(sessionValuesFromJson(json, ORIGIN, "token").sort()).toEqual(["closed", "fresh", "stale"]);
    expect(sessionValueFromJson(json, ORIGIN, "token")).toBe("fresh");   // single still the newest tab
    expect(sessionValuesFromJson(json, "https://evil.test", "token")).toEqual([]);
  });

  it("Firefox: unions both recovery and bak files", () => {
    const backups = join(dir, "sessionstore-backups");
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(backups, "recovery.jsonlz4"), fx.mozLz4(fx.sessionRestoreJson(ORIGIN, "k", "fromRecovery")));
    writeFileSync(join(backups, "recovery.baklz4"), fx.mozLz4(fx.sessionRestoreJson(ORIGIN, "k", "fromBak")));
    expect(firefoxSessionStorageAll(backups, ORIGIN, "k").sort()).toEqual(["fromBak", "fromRecovery"]);
  });

  it("Chromium: collects every tab's map value, where single picks the newest", () => {
    const db = join(dir, "sessAll"); mkdirSync(db);
    writeFileSync(join(db, "000003.log"), fx.leveldbLog([
      fx.chromeSessionNamespace(ORIGIN, "1", 10, "aaaaaaaa-0000-0000-0000-000000000001"),
      fx.chromeSessionMap("1", "token", "tab-one", 11),
      fx.chromeSessionNamespace(ORIGIN, "2", 12, "bbbbbbbb-0000-0000-0000-000000000002"),
      fx.chromeSessionMap("2", "token", "tab-two", 13),
    ]));
    expect(chromiumSessionStorageAll(db, ORIGIN, "token").sort()).toEqual(["tab-one", "tab-two"]);
    expect(chromiumSessionStorage(db, ORIGIN, "token")?.value).toBe("tab-two");   // newest seq
    expect(chromiumSessionStorageAll(db, "https://evil.test", "token")).toEqual([]);
  });

  it("reads every value through the full Firefox copy path, single still the newest tab", () => {
    const ff = join(dir, ".mozilla", "firefox", "abcd.default-release");
    const backups = join(ff, "sessionstore-backups");
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(dir, ".mozilla", "firefox", "profiles.ini"),
      "[Install1]\nDefault=abcd.default-release\n\n[Profile0]\nPath=abcd.default-release\nIsRelative=1\n");
    const json = JSON.stringify({
      windows: [{ tabs: [
        { lastAccessed: 100, storage: { [ORIGIN]: { k: "stale" } } },
        { lastAccessed: 200, storage: { [ORIGIN]: { k: "fresh" } } },
      ] }],
    });
    writeFileSync(join(backups, "recovery.jsonlz4"), fx.mozLz4(json));
    const probe = { platform: "linux" as const, home: dir, env: {}, exists: existsSync };
    expect(readBrowserStorageAll("firefox", ORIGIN, "k", probe).sort()).toEqual(["fresh", "stale"]);
    expect(readBrowserStorage("firefox", ORIGIN, "k", probe)).toBe("fresh");
  });
});

// Firefox localStorage is a SQLite file.
describe("Firefox localStorage data.sqlite", () => {
  it("reads a UTF-8 value and a UTF-16 value", () => {
    const utf8 = join(dir, "u8.sqlite"), utf16 = join(dir, "u16.sqlite");
    fx.writeFirefoxLocalStorage(utf8, "k", "hello", 1);
    fx.writeFirefoxLocalStorage(utf16, "k", "héllo ☃", 0);
    expect(firefoxLocalStorageFile(utf8, "k")?.value).toBe("hello");
    expect(firefoxLocalStorageFile(utf16, "k")?.value).toBe("héllo ☃");
    expect(firefoxLocalStorageFile(utf8, "missing")).toBeNull();
    expect(firefoxLocalStorageFile(join(dir, "nope.sqlite"), "k")).toBeNull();
  });
});

// Chromium stores are LevelDB; the newest writes sit in the .log.
describe("Chromium LevelDB", () => {
  it("decodes a type-prefixed string (0=utf16, 1=latin1)", () => {
    expect(decodeChromiumString(Buffer.concat([Buffer.from([1]), Buffer.from("hi", "latin1")]))).toBe("hi");
    expect(decodeChromiumString(Buffer.concat([Buffer.from([0]), Buffer.from("hi", "utf16le")]))).toBe("hi");
    expect(decodeChromiumString(Buffer.alloc(0))).toBe("");
  });

  it("reads sessionStorage from a value in the .log", () => {
    const db = join(dir, "sess"); mkdirSync(db);
    writeFileSync(join(db, "000003.log"), fx.leveldbLog([
      fx.chromeSessionNamespace(ORIGIN, "1", 10),
      fx.chromeSessionMap("1", "token", "sess-value", 11),
    ]));
    expect(chromiumSessionStorage(db, ORIGIN, "token")?.value).toBe("sess-value");
    expect(chromiumSessionStorage(db, ORIGIN, "missing")).toBeNull();
    expect(chromiumSessionStorage(db, "https://evil.test", "token")).toBeNull();
  });

  it("the newest write wins across .log and .ldb (either way round)", () => {
    const db = join(dir, "sess2"); mkdirSync(db);
    writeFileSync(join(db, "000005.ldb"), fx.leveldbTable([
      fx.chromeSessionNamespace(ORIGIN, "1", 2),
      fx.chromeSessionMap("1", "token", "old-in-table", 3),
    ]));
    writeFileSync(join(db, "000006.log"), fx.leveldbLog([fx.chromeSessionMap("1", "token", "new-in-log", 20)]));
    expect(chromiumSessionStorage(db, ORIGIN, "token")?.value).toBe("new-in-log");

    // table newer than log: table wins
    const db2 = join(dir, "sess3"); mkdirSync(db2);
    writeFileSync(join(db2, "000006.log"), fx.leveldbLog([
      fx.chromeSessionNamespace(ORIGIN, "1", 2),
      fx.chromeSessionMap("1", "token", "old-in-log", 3),
    ]));
    writeFileSync(join(db2, "000007.ldb"), fx.leveldbTable([fx.chromeSessionMap("1", "token", "new-in-table", 30)]));
    expect(chromiumSessionStorage(db2, ORIGIN, "token")?.value).toBe("new-in-table");
  });

  it("reads localStorage from a value in the .log, origin-scoped", () => {
    const db = join(dir, "local"); mkdirSync(db);
    writeFileSync(join(db, "000003.log"), fx.leveldbLog([
      fx.chromeLocal(ORIGIN, "token", "local-value", 10),
      fx.chromeLocal("https://evil.test", "token", "not-yours", 11),
    ]));
    expect(chromiumLocalStorage(db, ORIGIN, "token")?.value).toBe("local-value");
    expect(chromiumLocalStorage(db, ORIGIN, "missing")).toBeNull();
    expect(chromiumLocalStorage(db, "https://other.test", "token")).toBeNull();
  });

  it("an empty / unreadable folder reads as null (private window, nothing on disk)", () => {
    const empty = join(dir, "empty"); mkdirSync(empty);
    expect(chromiumSessionStorage(empty, ORIGIN, "token")).toBeNull();
    expect(chromiumLocalStorage(join(dir, "does-not-exist"), ORIGIN, "token")).toBeNull();
  });
});

describe("origin normalisation", () => {
  it("canonicalises and rejects nonsense", () => {
    expect(normalizeOrigin("https://SoundCloud.com/foo")).toBe("https://soundcloud.com");
    expect(normalizeOrigin("https://host:8443")).toBe("https://host:8443");
    expect(normalizeOrigin("not a url")).toBeNull();
  });
});

// The permission model: per-site grant, sites limited to the plugin's network
// hosts, a refuse-list that can never be granted.
describe("browserStorage permission", () => {
  const perms = (p: object) => validatePermissions(p);

  it("accepts a site the plugin's network hosts play from", () => {
    const r = perms({ network: ["api.soundcloud.com"], browserStorage: ["soundcloud.com"] });
    expect(r.error).toBeNull();
    expect(r.permissions.browserStorage).toEqual(["soundcloud.com"]);
    // the exact host is a valid site too
    expect(perms({ network: ["api.soundcloud.com"], browserStorage: ["api.soundcloud.com"] }).error).toBeNull();
    // a wildcard host maps to its registrable domain
    expect(perms({ network: ["*.soundcloud.com"], browserStorage: ["soundcloud.com"] }).error).toBeNull();
  });

  it("refuses a site no network host plays from", () => {
    const r = perms({ network: ["soundcloud.com"], browserStorage: ["bandcamp.com"] });
    expect(r.error).toMatch(/is not a site this plugin's network hosts play from/);
    // and a plugin with no network at all cannot request any
    expect(perms({ browserStorage: ["soundcloud.com"] }).error).toMatch(/network hosts play from/);
  });

  it("refuses the sign-in domains whatever the manifest says", () => {
    for (const site of ["youtube.com", "accounts.google.com", "google.com", "login.microsoftonline.com", "appleid.apple.com"]) {
      const r = perms({ network: [site], browserStorage: [site] });
      expect(r.error, site).toMatch(/can never be granted/);
    }
    expect(isRefusedStorageSite("music.youtube.com")).toBe(true);
    expect(isRefusedStorageSite("soundcloud.com")).toBe(false);
  });

  it("rejects a non-array value", () => {
    expect(perms({ network: ["x.com"], browserStorage: "x.com" }).error).toMatch(/must be an array/);
  });

  // A public suffix is refused as a site: granting `net` would grant every .net site.
  it("refuses a public suffix as a site", () => {
    for (const [network, site] of [["*.net", "net"], ["*.co.uk", "co.uk"], ["*.github.io", "github.io"],
                                   ["*.com.au", "com.au"], ["*.s3.amazonaws.com", "s3.amazonaws.com"],
                                   ["*.pvt.k12.ma.us", "pvt.k12.ma.us"]]) {
      expect(perms({ network: [network], browserStorage: [site] }).error, site).toMatch(/is a public suffix/);
    }
    expect(perms({ network: ["alice.github.io"], browserStorage: ["alice.github.io"] }).error).toBeNull();
  });

  it("maps a host under a long suffix to its registrable domain", () => {
    expect(registrableDomain("a.b.example.pvt.k12.ma.us")).toBe("example.pvt.k12.ma.us");
    expect(registrableDomain("x.alice.github.io")).toBe("alice.github.io");
  });

  it("maps hosts to registrable domains", () => {
    expect(registrableDomain("api.soundcloud.com")).toBe("soundcloud.com");
    expect(registrableDomain("www.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("soundcloud.com")).toBe("soundcloud.com");
  });

  // The gate a plugin's read passes through: only a granted site, and its
  // subdomains, resolve; anything else is refused.
  it("resolves an origin to a granted site, and only a granted one", () => {
    expect(storageSiteOf("soundcloud.com", ["soundcloud.com"])).toBe("soundcloud.com");
    expect(storageSiteOf("api.soundcloud.com", ["soundcloud.com"])).toBe("soundcloud.com");
    expect(storageSiteOf("soundcloud.com", [])).toBeNull();
    expect(storageSiteOf("evil.test", ["soundcloud.com"])).toBeNull();
  });
});
