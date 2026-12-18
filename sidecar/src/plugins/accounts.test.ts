import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync } from "fs";
import { join } from "path";
import { tempDir } from "../test-temp";

let root: string;
beforeEach(async () => {
  root = tempDir("melo-acct-");
  mkdirSync(join(root, "data"), { recursive: true });
  vi.resetModules();
  const { setEnv } = await import("../env");
  setEnv({ dataDir: join(root, "data"), musicDir: root, ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe("an account slot", () => {
  it("is the same each run, apart per plugin and per profile, and names no profile", async () => {
    const { accountSlot } = await import("./accounts");
    const a = accountSlot("listenbrainz", "guest:Alice");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(accountSlot("listenbrainz", "guest:Alice")).toBe(a);
    expect(accountSlot("listenbrainz", "guest:Bob")).not.toBe(a);
    expect(accountSlot("lastfm", "guest:Alice")).not.toBe(a);
    expect(a).not.toContain("Alice");
    vi.resetModules();
    (await import("../env")).setEnv({ dataDir: join(root, "data"), musicDir: root, ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
    const again = await import("./accounts");
    expect(again.accountSlot("listenbrainz", "guest:Alice")).toBe(a);
  });

  it("differs between two installs", async () => {
    const { accountSlot } = await import("./accounts");
    const a = accountSlot("listenbrainz", "none");
    const { saveSettings } = await import("../settings");
    saveSettings({ accountSalt: "" });
    expect(accountSlot("listenbrainz", "none")).not.toBe(a);
  });
});
