import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, existsSync, writeFileSync } from "fs";
import { join, resolve, relative } from "path";
import { execFileSync, execSync } from "child_process";
import { initPlugins, listPlugins, _resetForTests, setPluginEnabled, pluginSearch } from "./manager";
import { definitionOf, editCode, newPlugin, newPluginIn, newPluginsFolder, saveDefinition } from "./scaffold";
import { idProblem, newId, scaffold } from "../../../scripts/plugin-kit/create-melo-plugin/template.mjs";
import { setEnv } from "../env";
import { pluginSettings, setPluginSetting } from "./settings-store";
import { createServer } from "http";
import { createHash } from "crypto";
import { pathToFileURL } from "url";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const CLI = resolve(__dirname, "../../../scripts/plugin-kit/create-melo-plugin/index.mjs");
const KIT_BUILD = resolve(__dirname, "../../../scripts/plugin-kit/plugin-test/build.mjs");
let root: string;
beforeAll(() => {
  execSync("npm run build", { cwd: resolve(__dirname, "../..") });
  if (existsSync(CLI)) execFileSync(process.execPath, [KIT_BUILD]);
}, 120000);
const boot = (box: string | null = null) =>
  initPlugins({ pluginsDir: join(root, "config", "plugins"), pluginDataRoot: join(root, "config", "plugin-data"),
                box, hostPath: HOST, enabled: {}, grants: {}, onChanged: () => {}, appVersion: "0.6.0-preview" });
beforeEach(() => { root = tempDir("melo-new-"); boot(); });
afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p); else out[relative(dir, p)] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}
const until = (pred: () => boolean, ms = 8000) => new Promise<void>((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (pred()) { clearInterval(iv); res(); }
    else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout")); }
  }, 50);
});

const CASES = [
  { name: "Song Service", id: "song-service", roles: ["catalogue", "stream"], ui: "none", network: "api.example.com", server: "no", login: "none" },
  { name: "My Server", id: "my-server", roles: ["catalogue", "stream", "suggestions", "stations", "matcher"], ui: "none", network: "", server: "yes", login: "password" },
  { name: "Plays", id: "plays", roles: ["scrobbler"], ui: "none", network: "api.plays.example", server: "no", login: "token" },
  { name: "Box", id: "box", roles: ["catalogue", "stream", "scrobbler"], ui: "none", network: "", server: "yes", login: "password",
    address: "http://192.168.1.20:4533" },
  { name: "Home Box", id: "home-box", roles: ["catalogue", "stream"], ui: "none", network: "", server: "yes", login: "password",
    local: "yes" },
  { name: "Panel", id: "panel", roles: [], ui: "window", network: "", server: "no", login: "none" },
];

describe("New plugin…", () => {
  for (const o of CASES) it.skipIf(!existsSync(CLI))(`writes what create-melo-plugin writes: ${o.name}`, () => {
    const app = newPlugin(o, join(root, "app-made", o.id));
    expect("error" in app).toBe(false);
    const cli = join(root, "cli-made", o.id);
    execFileSync(process.execPath, [CLI, "--name", o.name, "--id", o.id, "--roles", o.roles.join(" "), "--ui", o.ui,
                                    "--network", o.network, "--server", o.server, "--login", o.login,
                                    ...("address" in o ? ["--address", String(o.address)] : []),
                                    ...("local" in o ? ["--local", String(o.local)] : []), "--dir", cli]);
    expect(tree(join(root, "app-made", o.id))).toEqual(tree(cli));
  });

  it("writes May be local as sources.mayBeLocal, for a server only", () => {
    const local = (o: Record<string, unknown>) => JSON.parse(scaffold(o as any)["plugin/manifest.json"]).sources;
    expect(local({ ...CASES[1], local: "yes" })).toEqual({ mayBeLocal: true });
    expect(local({ ...CASES[1] })).toBeUndefined();
    expect(local({ ...CASES[0], local: "yes" })).toBeUndefined();
    const r = newPlugin({ ...CASES[1], id: "home-nas", local: "yes" } as any, join(root, "dev", "home-nas"));
    expect(r).not.toHaveProperty("error");
    expect(listPlugins().find((p) => p.id === "home-nas")).toMatchObject({ error: null });
  });

  it("keeps an added plugin's values out of its folder", () => {
    setEnv({ dataDir: join(root, "config"), musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
    const dir = join(root, "dev", "my-server");
    newPlugin(CASES[1], dir);
    const schema = listPlugins().find((p) => p.id === "my-server")!.settings;
    const values = { server: "http://nas.example:4533", user: "anna-test", password: "pw-test-secret" };
    for (const [k, v] of Object.entries(values)) setPluginSetting("my-server", schema, k, v);
    expect(pluginSettings("my-server", schema)).toMatchObject(values);
    const files = JSON.stringify(tree(dir));
    for (const v of Object.values(values)) expect(files).not.toContain(v);
    expect(readFileSync(join(root, "config", "settings.v2.json"), "utf8")).not.toContain(values.password);
  });

  it("loads the new folder from where it is, turned off", () => {
    const r = newPlugin(CASES[0], join(root, "dev", "song-service"));
    expect(r).toMatchObject({ id: "song-service", pluginDir: join(root, "dev", "song-service", "plugin") });
    expect(listPlugins().find((p) => p.id === "song-service"))
      .toMatchObject({ enabled: false, devFolder: true, dir: join(root, "dev", "song-service", "plugin"), error: null });
  });

  it("its stubs answer empty once it is on", async () => {
    newPlugin(CASES[0], join(root, "dev", "song-service"));
    setPluginEnabled("song-service", true);
    await until(() => listPlugins().find((p) => p.id === "song-service")?.state === "running");
    expect((await pluginSearch("song-service", "a")).tracks).toEqual([]);
  });

  it("refuses a taken id, a folder inside melo, and a folder that holds a plugin", async () => {
    await _resetForTests();
    boot(join(root, "app", "melo-plugin-box"));
    newPlugin(CASES[0], join(root, "dev", "song-service"));
    expect(newPlugin({ ...CASES[0] }, join(root, "dev", "other"))).toEqual({ error: "song-service is taken." });
    expect(newPlugin({ ...CASES[1] }, join(root, "config", "plugins", "x"))).toEqual({ error: "Pick a folder outside melo's own." });
    expect(newPlugin({ ...CASES[1] }, join(root, "app", "x"))).toEqual({ error: "Pick a folder outside melo's own." });
    expect(newPlugin({ ...CASES[1] }, resolve(HOST, "..", "x"))).toEqual({ error: "Pick a folder outside melo's own." });
    mkdirSync(join(root, "full", "plugin"), { recursive: true });
    writeFileSync(join(root, "full", "plugin", "manifest.json"), "{}");
    expect(newPlugin({ ...CASES[1] }, join(root, "full"))).toEqual({ error: "That folder holds a plugin already." });
    expect(newPlugin({ ...CASES[1], id: "Bad.Id" }, join(root, "dev", "bad"))).toEqual({ error: "Use a–z, 0–9, - and _." });
    expect(existsSync(join(root, "dev", "bad"))).toBe(false);
  });

  it("makes the id at Create, unique for the same name and valid for any name", () => {
    const o = { name: "My Navidrome", roles: ["catalogue", "stream"], network: "api.example.com" };
    const parent = join(root, "dev");
    const a = newPluginIn(o, parent, 1000) as { id: string; dir: string };
    const b = newPluginIn(o, parent, 2000) as { id: string; dir: string };
    expect(a.id).toMatch(/^my-navidrome-[0-9a-f]{6}$/);
    expect(b.id).toMatch(/^my-navidrome-[0-9a-f]{6}$/);
    expect(a.id).not.toBe(b.id);
    expect(a.dir).toBe(join(parent, a.id));
    expect(JSON.parse(readFileSync(join(a.dir, "plugin", "manifest.json"), "utf8")).id).toBe(a.id);
    const c = newPluginIn(o, parent, 1000) as { id: string };
    expect(c.id).toMatch(new RegExp(`^${a.id}[0-9a-f]$`));
    const at = 3000, next = newId(o, { at });
    mkdirSync(join(parent, next), { recursive: true });
    expect((newPluginIn(o, parent, at) as { id: string }).id).toBe(newId(o, { at, taken: (x) => x === next }));
    const jp = newPluginIn({ ...o, name: "ナビドローム" }, parent) as { id: string };
    expect(jp.id).toMatch(/^[0-9a-f]{6}$/);
    expect(listPlugins().find((p) => p.id === jp.id)).toMatchObject({ name: "ナビドローム", error: null });
    for (const name of ["Café Radio 2.0", "a".repeat(200), "--x--", "ナビ Navi", "😀"])
      expect(idProblem(newId({ ...o, name }))).toBe("");
    expect(newId({ ...o, name: "a".repeat(200) }).length).toBeLessThanOrEqual(64);
  });

  it("keeps the id through Edit…'s Save", () => {
    const from = resolve(__dirname, "../../test-fixtures/definitions/navidrome/plugin/source.json");
    const def = JSON.parse(readFileSync(from, "utf8"));
    const made = newPluginIn({ name: "My Navidrome", definition: def }, join(root, "dev")) as { id: string; dir: string };
    const open = definitionOf(made.id) as { manifest: { id: string } };
    expect(open.manifest.id).toBe(made.id);
    const changed = { ...def, played: { request: { method: "POST", url: "https://api.listenbrainz.org/1/submit-listens", body: { t: "{song.title}" } } } };
    expect(saveDefinition(made.id, changed)).not.toHaveProperty("error");
    expect(JSON.parse(readFileSync(join(made.dir, "plugin", "manifest.json"), "utf8")).id).toBe(made.id);
    expect(listPlugins().filter((p) => p.id.startsWith("my-navidrome")).map((p) => p.id)).toEqual([made.id]);
  });

  it("writes the builder's timeouts into the manifest, and back on Save", () => {
    const from = resolve(__dirname, "../../test-fixtures/definitions/navidrome/plugin/source.json");
    const def = JSON.parse(readFileSync(from, "utf8"));
    const made = newPluginIn({ name: "Slow Navidrome", definition: def, timeouts: { search: 27000, match: 27000 } }, join(root, "dev")) as { id: string; dir: string };
    const at = join(made.dir, "plugin", "manifest.json");
    expect(JSON.parse(readFileSync(at, "utf8")).source.timeouts).toEqual({ search: 27000, match: 27000 });
    expect(listPlugins().find((p) => p.id === made.id)).toMatchObject({ error: null });
    const open = definitionOf(made.id) as { manifest: any };
    expect(open.manifest.source.timeouts).toEqual({ search: 27000, match: 27000 });
    expect(saveDefinition(made.id, def, undefined, { search: 33000, resolveStream: 45000 })).not.toHaveProperty("error");
    expect(JSON.parse(readFileSync(at, "utf8")).source.timeouts).toEqual({ search: 33000, resolveStream: 45000 });
    expect(saveDefinition(made.id, def, undefined, { search: 90000 })).toEqual({ error: "source.timeouts.search must be 1000 to 60000 ms" });
    expect(saveDefinition(made.id, def, undefined, { nap: 5000 })).toEqual({ error: 'source.timeouts: unknown call "nap"' });
    expect(JSON.parse(readFileSync(at, "utf8")).source.timeouts).toEqual({ search: 33000, resolveStream: 45000 });
    expect(saveDefinition(made.id, def, undefined, {})).not.toHaveProperty("error");
    expect(JSON.parse(readFileSync(at, "utf8")).source).not.toHaveProperty("timeouts");
    expect(() => scaffold({ name: "X", id: "x", roles: ["catalogue"], timeouts: { search: 500 } })).toThrow("timeouts.search: milliseconds from 1000 to 60000");
    expect(JSON.parse(scaffold({ name: "X", id: "x", roles: ["catalogue"] })["plugin/manifest.json"]).source).toEqual({ roles: ["catalogue"] });
  });

  it("takes --id on the command line, and makes one without it", () => {
    if (!existsSync(CLI)) return;
    const cwd = join(root, "cli");
    mkdirSync(cwd, { recursive: true });
    const run = (...args: string[]) => execFileSync(process.execPath, [CLI, "--name", "My Service", "--roles", "catalogue", "--ui", "none",
      "--network", "api.example.com", "--server", "no", "--login", "none", ...args], { cwd, encoding: "utf8" }).trim();
    const given = run("--id", "my-own-id");
    expect(given).toBe(join(cwd, "my-own-id"));
    expect(JSON.parse(readFileSync(join(given, "plugin", "manifest.json"), "utf8")).id).toBe("my-own-id");
    const made = run(), again = run();
    expect(made).toMatch(/\/my-service-[0-9a-f]{6,}$/);
    expect(again).not.toBe(made);
    const id = made.slice(made.lastIndexOf("/") + 1);
    expect(JSON.parse(readFileSync(join(made, "plugin", "manifest.json"), "utf8")).id).toBe(id);
  });

  it("offers the roles create-melo-plugin asks for", async () => {
    const js = readFileSync(resolve(__dirname, "../../../src/qml/components/newplugin.js"), "utf8");
    const roles = [...js.match(/var ROLES = \[([\s\S]*?)\]\n/)![1].matchAll(/\["(\w+)", "[^"]+"\]/g)].map((m) => m[1]);
    const { ASKED } = await import("../../../scripts/plugin-kit/create-melo-plugin/template.mjs");
    expect(roles).toEqual(ASKED);
  });

  it("writes a definition plugin as create-melo-plugin --from does, and loads it", () => {
    const from = resolve(__dirname, "../../test-fixtures/definitions/navidrome/plugin/source.json");
    const o = { name: "My Navidrome", id: "my-navidrome", definition: JSON.parse(readFileSync(from, "utf8")) };
    const app = newPlugin(o, join(root, "app-made", o.id));
    expect(app).not.toHaveProperty("error");
    expect(listPlugins().find((p) => p.id === "my-navidrome")).toMatchObject({ error: null });
    if (!existsSync(CLI)) return;
    const cli = join(root, "cli-made", o.id);
    execFileSync(process.execPath, [CLI, "--name", o.name, "--id", o.id, "--from", from, "--dir", cli]);
    expect(tree(join(root, "app-made", o.id))).toEqual(tree(cli));
    expect(Object.keys(tree(cli)).sort()).toEqual([".gitignore", "README.md", "melo-kit/melo-kit.mjs", "melo-kit/melo-plugin-definition.mjs",
                                                    "melo-kit/melo-plugin-host.mjs", "melo-kit/melo-plugin-markup.mjs", "package.json",
                                                    "plugin/manifest.json", "plugin/source.json", "test/contract.test.js"]);
  });

  it("hears the player for a definition's now-playing request", () => {
    const definition = { format: 1, played: { request: { method: "POST", url: "https://lb.example/1/submit", body: { t: "{song.title}" } } },
                         playing: { request: { method: "POST", url: "https://lb.example/1/submit", body: { now: "{song.title}" } } } };
    const m = JSON.parse(scaffold({ name: "Plays", id: "plays", roles: ["scrobbler"], definition })["plugin/manifest.json"]);
    expect(m.capabilities).toEqual(["source", "events"]);
    expect(JSON.parse(scaffold({ name: "Plays", id: "plays", roles: ["scrobbler"],
                                 definition: { ...definition, playing: undefined } })["plugin/manifest.json"]).capabilities).toEqual(["source"]);
  });

  it("opens a definition plugin's source.json and writes it back", () => {
    const from = resolve(__dirname, "../../test-fixtures/definitions/navidrome/plugin/source.json");
    const def = JSON.parse(readFileSync(from, "utf8"));
    newPlugin({ name: "My Navidrome", id: "my-navidrome", definition: def }, join(root, "made", "nd"));
    const before = tree(join(root, "made", "nd"));
    const open = definitionOf("my-navidrome") as { definition: Record<string, unknown> };
    expect(open.definition).toEqual(def);
    expect(saveDefinition("my-navidrome", open.definition)).not.toHaveProperty("error");
    expect(tree(join(root, "made", "nd"))).toEqual(before);
    const changed = { ...def, played: { request: { method: "POST", url: "https://api.listenbrainz.org/1/submit-listens", body: { t: "{song.title}" } } } };
    expect(saveDefinition("my-navidrome", changed)).not.toHaveProperty("error");
    const m = JSON.parse(readFileSync(join(root, "made", "nd", "plugin", "manifest.json"), "utf8"));
    expect(m.permissions.network).toContain("api.listenbrainz.org");
    expect(JSON.parse(readFileSync(join(root, "made", "nd", "plugin", "source.json"), "utf8")).played).toEqual(changed.played);
    const playing = { ...changed, playing: { request: { method: "POST", url: "https://api.listenbrainz.org/1/submit-listens", body: { t: "{song.title}" } } } };
    expect(saveDefinition("my-navidrome", playing)).not.toHaveProperty("error");
    expect(JSON.parse(readFileSync(join(root, "made", "nd", "plugin", "manifest.json"), "utf8")).capabilities).toEqual(["source", "events"]);
    expect(saveDefinition("my-navidrome", { ...def, search: { ...(def.search as object), request: { url: "{base}/s?q={qeury}" } } }))
      .toEqual({ error: "source.json: search.request.url: unknown placeholder {qeury}" });
    expect(definitionOf("nope")).toEqual({ error: "This plugin has no definition." });
    const dir = join(root, "made", "nd", "plugin");
    expect(definitionOf("unlisted", dir)).toEqual({ error: "This plugin has no definition." });
    const m2 = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...m2, id: "unlisted" }));
    expect((definitionOf("unlisted", dir) as { dir: string }).dir).toBe(dir);
  });

  it("writes main.js for a definition plugin, which still passes checkPlugin", async () => {
    const fix = resolve(__dirname, "../../test-fixtures/definitions/navidrome");
    newPlugin({ name: "My Navidrome", id: "my-navidrome", definition: JSON.parse(readFileSync(join(fix, "plugin/source.json"), "utf8")) },
              join(root, "made", "nd"));
    const r = editCode("my-navidrome") as { path: string };
    expect(r.path).toBe(join(root, "made", "nd", "plugin", "main.js"));
    expect(readFileSync(r.path, "utf8")).toContain("...melo.definition.handlers()");
    const m = JSON.parse(readFileSync(join(root, "made", "nd", "plugin", "manifest.json"), "utf8"));
    expect(m.entry).toEqual({ definition: "source.json", sidecar: "main.js" });
    writeFileSync(r.path, readFileSync(r.path, "utf8") + "// mine\n");
    editCode("my-navidrome");
    expect(readFileSync(r.path, "utf8")).toContain("// mine");
    const nd = (f: string) => readFileSync(join(fix, f), "utf8");
    const md5 = (x: string) => createHash("md5").update(x).digest("hex");
    const web = createServer((q, res) => {
      const u = new URL(q.url!, "http://x"), p = u.searchParams;
      res.setHeader("content-type", "application/json");
      if (p.get("t") !== md5("pw" + p.get("s"))) return res.end(nd("wrong-password.json"));
      if (u.pathname === "/rest/search3") return res.end(nd("search3.json"));
      if (u.pathname === "/rest/getSong") return res.end(nd("getSong.json"));
      if (u.pathname === "/rest/stream") { res.writeHead(206, { "content-type": "audio/flac" }); return res.end("f"); }
      if (u.pathname === "/rest/ping") return res.end(nd("ping.json"));
      res.statusCode = 404; res.end();
    });
    await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
    try {
      const { checkPlugin } = await import(pathToFileURL(join(root, "made", "nd", "melo-kit", "melo-kit.mjs")).href);
      const settings = { server: `http://127.0.0.1:${(web.address() as any).port}`, user: "melo", password: "pw", apiKey: "" };
      expect(await checkPlugin(join(root, "made", "nd", "plugin"), { settings, query: "" })).toEqual([]);
    } finally { web.close(); }
  }, 30000);

  it("starts in melo-plugins in the home folder", () => {
    expect(newPluginsFolder("/home/anna")).toBe(join("/home/anna", "melo-plugins"));
  });
});
