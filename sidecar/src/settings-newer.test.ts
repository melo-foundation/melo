import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

// a newer melo's settings file is read as far as this build can, and never written
describe("settings a newer melo saved", () => {
  it("are read, and a change lasts the session without touching the file", async () => {
    vi.resetModules();
    const { setEnv } = await import("./env");
    const settings = await import("./settings");
    const dir = mkdtempSync(join(tmpdir(), "melo-settings-newer-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    const file = join(dir, "settings.v2.json");
    const raw = JSON.stringify({ version: 3, crossfadeSeconds: 4, newerOnly: { a: 1 }, ui: { theme: "gel" } });
    writeFileSync(file, raw);
    expect(settings.loadSettings().crossfadeSeconds).toBe(4);
    expect(settings.saveSettings({ crossfadeSeconds: 6 }).crossfadeSeconds).toBe(6);
    expect(settings.loadSettings().crossfadeSeconds).toBe(6);
    expect(readFileSync(file, "utf-8")).toBe(raw);
    expect(existsSync(file + ".bak")).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it("this build's own version saves as before", async () => {
    vi.resetModules();
    const { setEnv } = await import("./env");
    const settings = await import("./settings");
    const dir = mkdtempSync(join(tmpdir(), "melo-settings-own-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    writeFileSync(join(dir, "settings.v2.json"), JSON.stringify({ version: 2, crossfadeSeconds: 4 }));
    settings.saveSettings({ crossfadeSeconds: 6 });
    expect(JSON.parse(readFileSync(join(dir, "settings.v2.json"), "utf-8")).crossfadeSeconds).toBe(6);
    rmSync(dir, { recursive: true, force: true });
  });
});
