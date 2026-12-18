import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tempDir } from "../test-temp";

const methods = new Map<string, (p: any) => any>();
const told: Array<[string, any]> = [];
vi.mock("../rpc", async (orig) => ({
  ...(await orig<typeof import("../rpc")>()),
  method: (name: string, fn: (p: any) => any) => { methods.set(name, fn); },
  notify: (name: string, p: any) => { told.push([name, p]); },
  log: () => {},
}));

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root = "";
const call = async (name: string, p: unknown = {}) => await methods.get(name)!(p);
const until = async (pred: () => boolean, ms = 10000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 50));
  }
};
const handed = (): string[] => {
  try { return JSON.parse(readFileSync(join(root, "data", "plugin-data", "lbfake", "storage.json"), "utf8")).tokens ?? []; }
  catch { return []; }
};
let n = 0;
async function play(): Promise<void> {
  const p = { key: `k${++n}`, track: { id: `vid${n}xxxxxx`.slice(0, 11), title: `Artist - Song ${n}`, channel: "Artist",
                                       duration: 200 },
              copy: `youtube:vid${n}xxxxxx`.slice(0, 19), at: Date.now() - 150_000, seconds: 150, duration: 200 };
  await call("plays/add", p);
  await call("plays/end", p);
}

beforeAll(async () => {
  execSync("npm run build", { cwd: resolve(__dirname, "../..") });
  root = tempDir("melo-e2e-");
  const data = join(root, "data"), dir = join(data, "plugins", "lbfake");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id: "lbfake", name: "LB Fake", version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    source: { roles: ["scrobbler"] }, permissions: { scrobbling: true },
    settings: [{ key: "token", type: "secret", label: "User token", perProfile: true }],
  }));
  writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  melo.registerSource({ id: "lbfake", name: "LB Fake", played: async (e) => {
    const token = melo.settings.get("token", e.account);
    melo.storage.set("tokens", [...(melo.storage.get("tokens") ?? []), token]);
    return token === "bad" ? { signedOut: true } : {};
  } });
}\n`);
  writeFileSync(join(data, "settings.v2.json"), JSON.stringify({ version: 2, cookieSource: "guest", cookieProfile: "A",
    plugins: { enabled: { lbfake: true }, grants: { lbfake: { intercept: [], scrobbling: true } }, settings: {} } }));
  const { setEnv } = await import("../env");
  setEnv({ dataDir: data, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
  const lib = await import("../library");
  lib.initLibrary(join(root, "music"));
  const { registerHandlers, pluginSettingsMoved } = await import("./index");
  registerHandlers();
  const plug = await import("../plugins/manager");
  const store = await import("../plugins/settings-store");
  plug.initPlugins({ pluginsDir: join(data, "plugins"), pluginDataRoot: join(data, "plugin-data"), box: null, hostPath: HOST,
                     enabled: { lbfake: true }, grants: { lbfake: { intercept: [], scrobbling: true } as any }, onChanged: () => {},
                     settingsFor: (id, schema) => store.pluginSettings(id, schema), profileSettingsFor: store.profileSettings,
                     setSettingFor: store.setPluginSetting, onSettingsChanged: (id) => pluginSettingsMoved(id) });
  await until(() => plug.listPlugins().find((p) => p.id === "lbfake")?.state === "running");
}, 120000);
afterAll(async () => {
  const plug = await import("../plugins/manager");
  await plug._resetForTests();
  const lib = await import("../library");
  await lib.videoProbesSettled();
  lib.closeLibrary();
  rmSync(root, { recursive: true, force: true });
});

describe("a scrobbler's account for each profile, through the handlers", () => {
  it("is set on the plugin's page for the profile in use, and handed to the plugin for that profile's plays", async () => {
    await call("plugins/setSetting", { id: "lbfake", key: "token", value: "tok-A" });
    expect((await call("plugins/getSettings", { id: "lbfake" })).values).toEqual({ token: "tok-A" });
    await play();
    await until(() => handed().length === 1);
    expect(handed()).toEqual(["tok-A"]);
  }, 20000);

  it("another profile signed out of it shows on the row, and its new token sends what waited", async () => {
    told.length = 0;
    await call("settings/set", { patch: { cookieProfile: "B" } });
    expect(told).toContainEqual(["plugins/settingsChanged", { id: "lbfake" }]);
    expect((await call("plugins/getSettings", { id: "lbfake" })).values).toEqual({ token: "" });
    await call("plugins/setSetting", { id: "lbfake", key: "token", value: "bad" });
    await play();
    await until(() => handed().length === 2);
    await until(() => methods.get("scrobble/targets")!({})?.targets?.[0]?.signedOut === true);
    expect((await call("scrobble/targets")).targets).toMatchObject([{ source: "lbfake", signedOut: true }]);
    await call("plugins/setSetting", { id: "lbfake", key: "token", value: "tok-B" });
    await until(() => handed().length === 3);
    expect(handed()).toEqual(["tok-A", "bad", "tok-B"]);
    await until(() => !methods.get("scrobble/targets")!({})?.targets?.[0]?.signedOut);
    await call("settings/set", { patch: { cookieProfile: "A" } });
    expect((await call("plugins/getSettings", { id: "lbfake" })).values).toEqual({ token: "tok-A" });
  }, 30000);
});
