import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { readFirefoxCookies } from "./firefox-cookies";
import { firefoxLocalStorageFile } from "./browser-storage";
import { runYtdlp } from "./ytdlp-proc";
import { RealProfileError, isRealProfile } from "./real-home-guard";
import { forgetTrips, realProfileTrips } from "./test-tripwire";

describe("the suite's home", () => {
  const real = process.env.MELO_TEST_REAL_HOME!;
  const firefox = join(real, ".mozilla", "firefox", "x.default", "cookies.sqlite");

  it("is not the real home", () => {
    expect(real).toBeTruthy();
    expect(homedir()).not.toBe(real);
    for (const k of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "APPDATA", "LOCALAPPDATA"])
      expect(process.env[k]!.startsWith(real + "/") && !process.env[k]!.includes("melo-vitest-")).toBe(false);
    expect(process.env.DBUS_SESSION_BUS_ADDRESS).toContain("no-bus");
    expect(process.env.MELO_CONFIG_DIR).toBeUndefined();
  });

  it("names the real profiles and nothing else", () => {
    for (const p of [firefox, join(real, ".config", "google-chrome", "Default", "Cookies"), join(real, ".config", "chromium"),
                     join(real, ".local", "share", "keyrings", "login.keyring"), join(real, ".config", "melo", "settings.v2.json"),
                     join(real, ".var", "app", "org.mozilla.firefox")])
      expect(isRealProfile(p)).toBe(true);
    for (const p of [join(homedir(), ".mozilla", "firefox"), join(real, "Documents", "x.sqlite"), "/tmp/.mozilla/x"])
      expect(isRealProfile(p)).toBe(false);
  });

  it("refuses a real profile in every reader, and the tripwire keeps it", async () => {
    const before = realProfileTrips().length;
    expect(() => readFirefoxCookies(firefox, () => true)).toThrow(RealProfileError);
    expect(() => firefoxLocalStorageFile(join(real, ".mozilla", "firefox", "x", "webappsstore.sqlite"), "k")).toThrow(RealProfileError);
    expect(() => readFileSync(firefox)).toThrow(RealProfileError);
    expect(() => new DatabaseSync(join(real, ".config", "chromium", "Default", "Cookies"))).toThrow(RealProfileError);
    expect(() => existsSync(firefox)).not.toThrow();
    const trips = realProfileTrips().slice(before);
    expect(trips.length).toBeGreaterThanOrEqual(2);
    forgetTrips(before);
  });

  it("starts no yt-dlp that reads a browser with the real HOME", async () => {
    const was = process.env.HOME;
    process.env.HOME = real;
    try {
      await expect(runYtdlp("/bin/false", ["--cookies-from-browser", "firefox", "about:blank"])).rejects.toThrow(RealProfileError);
    } finally { process.env.HOME = was; }
  });
});
