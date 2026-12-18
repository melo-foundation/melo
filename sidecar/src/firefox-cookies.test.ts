import { describe, it, expect } from "vitest";
import { mkdirSync, utimesSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { isYoutubeHost, newestFirefoxCookieDb, readFirefoxCookies, setCopyHookForTest } from "./firefox-cookies";
import { tempDir } from "./test-temp";

const now = Math.floor(Date.now() / 1000);

function makeDb(path: string, rows: [string, string, string, string, number][], version = 16): void {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT '',
    name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER); PRAGMA user_version = ${version};`);
  const ins = db.prepare("INSERT INTO moz_cookies (originAttributes, name, value, host, path, expiry, isSecure) VALUES (?, ?, ?, ?, '/', ?, 1)");
  for (const [oa, name, value, host, expiry] of rows) ins.run(oa, name, value, host, version >= 16 ? expiry * 1000 : expiry);
  db.close();
}

function makeDbRow(path: string, name: string, expiry: number): void {
  const db = new DatabaseSync(path);
  db.prepare("INSERT INTO moz_cookies (originAttributes, name, value, host, path, expiry, isSecure) VALUES ('', ?, 'v', '.youtube.com', '/', ?, 1)")
    .run(name, expiry * 1000);
  db.close();
}

describe("reading Firefox's YouTube cookies", () => {
  it("keeps youtube.com's own identity, not a container's or an embed's copy", () => {
    const dir = tempDir("melo-ff-");
    const db = join(dir, "cookies.sqlite");
    makeDb(db, [
      ["", "VISITOR_INFO1_LIVE", "mine", ".youtube.com", now + 86400],
      ["^userContextId=2", "VISITOR_INFO1_LIVE", "container", ".youtube.com", now + 86400],
      ["^partitionKey=%28https%2Cexample.org%29", "VISITOR_INFO1_LIVE", "embed", ".youtube.com", now + 86400],
      ["", "ST-abc", "x".repeat(3000), ".youtube.com", now - 60],
      ["", "NID", "google", ".google.com", now + 86400],
      ["", "YSC", "music", "music.youtube.com", now + 86400],
    ]);
    const got = readFirefoxCookies(db, isYoutubeHost, now);
    expect(got.map((c) => `${c.name}=${c.value}`).sort()).toEqual(["VISITOR_INFO1_LIVE=mine", "YSC=music"]);
    expect(got[0].expiry).toBeLessThan(now * 10);
  });
  it("keeps the hosts it is asked for", () => {
    const dir = tempDir("melo-ff-");
    const db = join(dir, "cookies.sqlite");
    makeDb(db, [["", "SID", "g", ".google.com", now + 86400], ["", "YSC", "y", ".youtube.com", now + 86400],
                ["", "X", "n", ".notyoutube.com", now + 86400]]);
    expect(readFirefoxCookies(db, (h) => h === ".google.com", now).map((c) => c.name)).toEqual(["SID"]);
    expect(readFirefoxCookies(db, isYoutubeHost, now).map((c) => c.name)).toEqual(["YSC"]);
  });
  it("copies again when the file changed during the copy", () => {
    const dir = tempDir("melo-ff-");
    const db = join(dir, "cookies.sqlite");
    makeDb(db, [["", "YSC", "y", ".youtube.com", now + 86400]]);
    let copies = 0;
    setCopyHookForTest(() => {
      if (++copies === 1) makeDbRow(db, "SAPISID", now + 86400);
    });
    try {
      expect(readFirefoxCookies(db, isYoutubeHost, now).map((c) => c.name).sort()).toEqual(["SAPISID", "YSC"]);
      expect(copies).toBe(2);
    } finally { setCopyHookForTest(null); }
  });
  it("reads a schema older than 16, whose expiry is in seconds", () => {
    const dir = tempDir("melo-ff-");
    const db = join(dir, "cookies.sqlite");
    makeDb(db, [["", "PREF", "f6=1", ".youtube.com", now + 86400]], 15);
    expect(readFirefoxCookies(db, isYoutubeHost, now).map((c) => c.name)).toEqual(["PREF"]);
  });
  it("picks the most recently written profile, as yt-dlp does", () => {
    const root = tempDir("melo-ff-");
    for (const [p, age] of [["old.default", 9000], ["new.default-release", 10]] as const) {
      mkdirSync(join(root, p));
      makeDb(join(root, p, "cookies.sqlite"), []);
      utimesSync(join(root, p, "cookies.sqlite"), now - age, now - age);
    }
    expect(newestFirefoxCookieDb([join(root, "missing"), root])).toBe(join(root, "new.default-release", "cookies.sqlite"));
    expect(newestFirefoxCookieDb([join(root, "missing")])).toBeUndefined();
  });
});
