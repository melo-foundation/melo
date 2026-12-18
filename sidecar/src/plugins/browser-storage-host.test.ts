import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { rmSync, writeFileSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";

const logs: string[] = [];
vi.mock("../rpc", () => ({ log: (...a: unknown[]) => { logs.push(a.map(String).join(" ")); } }));

import { initPlugins, listPlugins, pluginResolveStream, _resetForTests } from "./manager";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const SECRET = "SECRET-oauth-token-9f3a2";
const ID = "storageplug";
let root: string;

beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => {
  logs.length = 0;
  root = tempDir("melo-bsh-");
  const dir = join(root, "plugins", ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.js"),
    "export default function activate(melo){melo.registerSource({id:'" + ID + "',name:'S'," +
    "search:async()=>({tracks:[],continuation:null})," +
    "resolveStream:async(trackId)=>trackId.indexOf('all:')===0" +
    "?({url:'https://soundcloud.com/s',title:JSON.stringify(await melo.auth.browserStorageAll('https://'+trackId.slice(4),'oauth_token'))})" +
    ":({url:'https://soundcloud.com/s',title:await melo.auth.browserStorage('https://'+trackId,'oauth_token')})});}\n");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id: ID, name: ID, version: "1.0.0", apiVersion: 3,
    capabilities: ["source"], entry: { sidecar: "main.js" },
    permissions: { network: ["soundcloud.com", "example.com"], browserStorage: ["soundcloud.com"] },
  }));
});
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});
const running = () => listPlugins().find((p) => p.id === ID)?.state === "running";

function boot() {
  initPlugins({
    pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
    box: null, hostPath: HOST, enabled: { [ID]: true }, grants: {}, onChanged: () => {},
    readBrowserStorage: async () => SECRET,
    readBrowserStorageAll: async () => [SECRET, SECRET + "-2"],
  });
}

describe("melo.auth.browserStorage through the host", () => {
  it("refuses a site the plugin never declared", async () => {
    boot();
    await until(running);
    await expect(pluginResolveStream(ID, "example.com")).rejects.toThrow(/browser storage for example\.com is not granted/);
  });

  it("resolves a declared site granted by enabling, and never logs the value", async () => {
    boot();
    await until(running);

    const p0 = listPlugins().find((x) => x.id === ID)!;
    expect(p0.grants.browserStorage).toEqual(["soundcloud.com"]);

    const r = await pluginResolveStream(ID, "soundcloud.com");
    expect(r.title).toBe(SECRET);

    expect(logs.some((l) => l.includes(SECRET))).toBe(false);
    expect(logs.some((l) => l.includes("browser storage soundcloud.com: hit"))).toBe(true);

    const p = listPlugins().find((x) => x.id === ID)!;
    expect(typeof p.storageRead["soundcloud.com"]).toBe("number");
  });

  it("browserStorageAll returns every candidate for a granted site", async () => {
    boot();
    await until(running);
    const r = await pluginResolveStream(ID, "all:soundcloud.com");
    expect(JSON.parse(r.title)).toEqual([SECRET, SECRET + "-2"]);
  });

  it("browserStorageAll refuses a site the plugin never declared", async () => {
    boot();
    await until(running);
    await expect(pluginResolveStream(ID, "all:example.com")).rejects.toThrow(/browser storage for example\.com is not granted/);
  });
});
