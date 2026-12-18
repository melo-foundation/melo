import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { rmSync, writeFileSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, pluginCheck, _resetForTests } from "./manager";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
let root: string;
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => { root = tempDir("melo-check-"); });
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

let approved: Array<[string, string]> = [];
function plugin(def: string, roles = ["stream", "catalogue"], extra: Record<string, unknown> = {},
                row: Record<string, unknown> = {}) {
  approved = [];
  const dir = join(root, "plugins", "p");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id: "p", name: "P", version: "0.1.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    source: { roles }, ...extra }));
  writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
    melo.registerSource({ id: "p", name: "P", resolveStream: async () => ({ url: "https://x/" }), ${def} });
  }`);
  initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                box: null, hostPath: HOST, enabled: { p: true }, grants: {}, onChanged: () => {},
                onApprove: (id, url) => { approved.push([id, url]); }, settingsFor: () => row });
}

describe("check", () => {
  it("passes with the account a plugin's check names", async () => {
    plugin(`search: async () => ({ tracks: [] }), check: async () => ({ ok: true, account: "anna" })`);
    expect(await pluginCheck("p")).toEqual({ ok: true, account: "anna" });
  });

  it("fails with the text the check throws", async () => {
    plugin(`search: async () => ({ tracks: [] }), check: async () => { throw new Error("Jellyfin: wrong user or password") }`);
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "Jellyfin: wrong user or password" });
  });

  it("names the setting a thrown error asks the user to fix", async () => {
    plugin(`search: async () => ({ tracks: [] }),
            check: async () => { throw Object.assign(new Error("P: no user set."), { setting: "user" }) }`);
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "P: no user set.", setting: "user" });
  });

  it("drops a setting that is not a key", async () => {
    plugin(`search: async () => ({ tracks: [] }),
            check: async () => { throw Object.assign(new Error("P: no user set."), { setting: "a b" }) }`);
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "P: no user set." });
  });

  it("without a check, a catalogue source passes when a search answers", async () => {
    plugin(`search: async () => ({ tracks: [] })`);
    expect(await pluginCheck("p")).toEqual({ ok: true });
  });

  it("without a check, a catalogue source fails when its search throws", async () => {
    plugin(`search: async () => { throw new Error("the server did not answer") }`);
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "the server did not answer" });
  });

  it("without a check, any other source passes", async () => {
    plugin(``, ["stream"]);
    expect(await pluginCheck("p")).toEqual({ ok: true });
  });

  it("a check that never answers fails after its timeout", async () => {
    plugin(`search: async () => ({ tracks: [] }), check: () => new Promise(() => {})`, ["stream", "catalogue"],
           { source: { roles: ["stream", "catalogue"], timeouts: { check: 1000 } } });
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "No answer." });
  });

  it("an account that is not a short string is dropped", async () => {
    plugin(`search: async () => ({ tracks: [] }), check: async () => ({ ok: true, account: { x: 1 } })`);
    expect(await pluginCheck("p")).toEqual({ ok: true });
  });

  it("names the profile's account slot to a check", async () => {
    plugin(`search: async () => ({ tracks: [] }), check: async (o) => ({ ok: true, account: "slot " + o.account })`);
    expect(await pluginCheck("p", "a1")).toEqual({ ok: true, account: "slot a1" });
  });

  it("auth.approve hands an https page on a listed host to melo to open", async () => {
    plugin(`search: async () => ({ tracks: [] }), check: async () => {
      await melo.auth.approve("https://www.example.com/api/auth?token=t1"); return { ok: true, account: "anna" } }`,
           ["stream", "catalogue"], { permissions: { network: ["www.example.com"] } });
    expect(await pluginCheck("p")).toEqual({ ok: true, account: "anna" });
    expect(approved).toEqual([["p", "https://www.example.com/api/auth?token=t1"]]);
  });

  it("auth.approve refuses a page on a host the plugin does not list, or not https", async () => {
    plugin(`search: async () => ({ tracks: [] }), check: async () => {
      await melo.auth.approve("https://evil.example.org/x"); return { ok: true } }`,
           ["stream", "catalogue"], { permissions: { network: ["www.example.com"] } });
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "melo: evil.example.org is not one of this plugin's network hosts" });
    await _resetForTests();
    plugin(`search: async () => ({ tracks: [] }), check: async () => {
      await melo.auth.approve("http://www.example.com/x"); return { ok: true } }`,
           ["stream", "catalogue"], { permissions: { network: ["www.example.com"] } });
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "melo: auth.approve takes an https:// address" });
    expect(approved).toEqual([]);
  });

  it("auth.approve opens a page on the user's server row: https, or http when the user gave http", async () => {
    const approve = (url: string) => `search: async () => ({ tracks: [] }), check: async () => {
      await melo.auth.approve("${url}"); return { ok: true } }`;
    const withServer = { settings: [{ key: "server", type: "text", label: "Server" }], permissions: { server: "server" } };
    plugin(approve("https://gnufm.example.org/api/auth/?token=t1"), ["stream", "catalogue"], withServer,
           { server: "https://gnufm.example.org/2.0/" });
    expect(await pluginCheck("p")).toEqual({ ok: true });
    expect(approved).toEqual([["p", "https://gnufm.example.org/api/auth/?token=t1"]]);
    await _resetForTests();
    plugin(approve("http://192.168.1.5:8080/api/auth/?token=t1"), ["stream", "catalogue"], withServer,
           { server: "http://192.168.1.5:8080/2.0/" });
    expect(await pluginCheck("p")).toEqual({ ok: true });
    expect(approved).toEqual([["p", "http://192.168.1.5:8080/api/auth/?token=t1"]]);
    await _resetForTests();
    plugin(approve("https://gnufm.example.org:8443/x"), ["stream", "catalogue"], withServer,
           { server: "https://gnufm.example.org/2.0/" });
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "melo: gnufm.example.org is not one of this plugin's network hosts" });
    await _resetForTests();
    plugin(approve("http://gnufm.example.org/x"), ["stream", "catalogue"], withServer,
           { server: "https://gnufm.example.org/2.0/" });
    expect(await pluginCheck("p")).toEqual({ ok: false, error: "melo: auth.approve takes an https:// address" });
    expect(approved).toEqual([]);
  });

  it("a plugin that is not there or not on fails", async () => {
    plugin(`search: async () => ({ tracks: [] })`);
    expect(await pluginCheck("nope")).toEqual({ ok: false, error: "Not installed" });
  });
});
