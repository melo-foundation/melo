import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { rmSync, writeFileSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, pluginSearch, sourceList, _resetForTests } from "./manager";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root: string;
let stored: Record<string, unknown>;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => {
  root = tempDir("melo-req-");
  const dir = join(root, "plugins", "srv");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.js"), `
let asked = 0;
export default function activate(melo) {
  melo.registerSource({
    id: "srv", name: "Srv",
    search: async () => ({ tracks: [{ id: "n" + (++asked), source: "srv", title: "t" }], continuation: null }),
    resolveStream: async () => ({ url: "file:///x" }),
  });
}
`);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id: "srv", name: "Srv", version: "1.0.0", apiVersion: 1,
    capabilities: ["source"], entry: { sidecar: "main.js" },
    settings: [{ key: "server", type: "text", label: "Server", required: true },
               { key: "user", type: "text", label: "User", required: { unless: "apiKey" } },
               { key: "token", type: "secret", label: "Token", required: true },
               { key: "apiKey", type: "secret", label: "API key" }],
  }));
  stored = { server: "http://127.0.0.1:1", user: "me", token: "t" };
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                box: null, hostPath: HOST, enabled: { srv: true }, grants: {}, onChanged: () => {},
                settingsFor: () => ({ ...stored }) });
});
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});
const listed = () => sourceList().find((s) => s.id === "srv");

describe("a source not set up", () => {
  it("is set up with every required row filled", async () => {
    await until(() => !!listed());
    expect(listed()!.unset).toBeUndefined();
    expect((await pluginSearch("srv", "q")).tracks.map((t: any) => t.id)).toEqual(["n1"]);
  });

  it("with no server is listed as not set up and never asked", async () => {
    await until(() => !!listed());
    stored.server = "  ";
    expect(listed()!.unset).toBe(true);
    expect(await pluginSearch("srv", "q")).toEqual({ tracks: [] });
    stored.server = "http://127.0.0.1:1";
    expect(listed()!.unset).toBeUndefined();
    expect((await pluginSearch("srv", "q")).tracks.map((t: any) => t.id)).toEqual(["n1"]);
  });

  it("needs a user unless the API key has a value", async () => {
    await until(() => !!listed());
    delete stored.user;
    stored.apiKey = "";
    expect(listed()!.unset).toBe(true);
    stored.apiKey = "k";
    expect(listed()!.unset).toBeUndefined();
  });

  it("a secret the keyring has not read counts as set; an empty one does not", async () => {
    await until(() => !!listed());
    delete stored.token;
    expect(listed()!.unset).toBeUndefined();
    stored.token = "";
    expect(listed()!.unset).toBe(true);
  });
});
