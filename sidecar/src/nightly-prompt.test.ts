import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

// The switch to yt-dlp nightly is asked once, only when the newest stable still
// fails like stale extraction and a newer nightly exists; the answer is kept.
const h = vi.hoisted(() => ({
  settings: { ytdlpNightlyAsked: false } as Record<string, unknown>,
  channel: "stable",
  evidence: "current" as "updated" | "current" | "skipped" | "failed",
  nightly: "2026.11.16.232655",
  notify: vi.fn(),
}));
vi.mock("./ytdlp", async (orig) => ({
  ...(await orig<typeof import("./ytdlp")>()),
  ytdlp: vi.fn(), ytdlpChannel: () => h.channel,
  updateOnEvidence: async () => h.evidence,
  newerNightly: async () => h.nightly,
}));
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => h.settings,
}));
vi.mock("./rpc", async (orig) => ({ ...(await orig<typeof import("./rpc")>()), notify: h.notify }));

import { onStaleFailure, resetStaleForTest, nightlyOffered } from "./streams";

const STALE = "Requested format is not available. Use --list-formats for a list of available formats";
const asked = () => h.notify.mock.calls.filter(([m]) => m === "ytdlp/stale");

beforeEach(() => {
  h.settings = { ytdlpNightlyAsked: false };
  h.channel = "stable";
  h.evidence = "current";
  h.nightly = "2026.11.16.232655";
  h.notify.mockClear();
  resetStaleForTest();
});

describe("nightly prompt", () => {
  it("asks once when the newest stable fails and a newer nightly exists", async () => {
    await onStaleFailure(STALE);
    await onStaleFailure(STALE);
    expect(asked()).toHaveLength(1);
    expect(asked()[0][1]).toMatchObject({ channel: "stable", nightly: "2026.11.16.232655" });
  });

  it("does not ask when a new stable was just installed", async () => {
    h.evidence = "updated";
    await onStaleFailure(STALE);
    expect(asked()).toHaveLength(0);
  });

  it("asks after a stable updated within the hour still fails", async () => {
    h.evidence = "skipped";
    await onStaleFailure(STALE);
    expect(asked()).toHaveLength(1);
  });

  it("does not ask when no newer nightly exists", async () => {
    h.nightly = "";
    await onStaleFailure(STALE);
    expect(asked()).toHaveLength(0);
  });

  it("does not ask for a failure that is not stale extraction", async () => {
    await onStaleFailure("Video unavailable");
    expect(asked()).toHaveLength(0);
  });

  it("does not ask once answered, or on nightly", async () => {
    h.settings = { ytdlpNightlyAsked: true };
    await onStaleFailure(STALE);
    expect(nightlyOffered()).toBe(false);
    h.settings = { ytdlpNightlyAsked: false };
    h.channel = "nightly";
    await onStaleFailure(STALE);
    expect(nightlyOffered()).toBe(false);
    expect(asked()).toHaveLength(0);
  });
});

describe("nightly answer", () => {
  it("is saved and read back after a restart", async () => {
    const { setEnv } = await import("./env");
    const dir = mkdtempSync(join(tmpdir(), "melo-nightly-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), osPrefersDark: true, appVersion: "test" });
    const settings = await vi.importActual<typeof import("./settings")>("./settings");
    expect(settings.defaultSettings().ytdlpNightlyAsked).toBe(false);
    settings.saveSettings({ ytdlpNightlyAsked: true });
    const saved = JSON.parse(readFileSync(join(dir, "settings.v2.json"), "utf8"));
    expect(settings.fromSaved(saved).ytdlpNightlyAsked).toBe(true);
  });
});
