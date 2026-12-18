import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { execSync } from "child_process";
import { createHash } from "crypto";
import { createServer, type Server } from "http";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tempDir } from "../test-temp";

const methods = new Map<string, (p: any) => any>();
vi.mock("../rpc", async (orig) => ({
  ...(await orig<typeof import("../rpc")>()),
  method: (name: string, fn: (p: any) => any) => { methods.set(name, fn); },
  notify: () => {},
  log: () => {},
}));

const PLUGINS = resolve(__dirname, "../../../plugins");
const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const HAS_PLUGINS = ["jellyfin", "opensubsonic", "plex"].every((p) => existsSync(join(PLUGINS, p, "manifest.json")));
const HARD = ` melo test pw+/=&%20"'\\ é日本😀 `;
const OTHER = "second+pw /=%2B&x";
const USER = "melo";

const call = async (name: string, p: unknown = {}) => await methods.get(name)!(p);
const until = async (pred: () => boolean | Promise<boolean>, ms = 15000) => {
  const t0 = Date.now();
  while (!(await pred())) {
    if (Date.now() - t0 > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 40));
  }
};

function fakeServer(plugin: string, want: { pw: string }, got: string[]): Server {
  return createServer((q, r) => {
    const u = new URL(q.url!, "http://x");
    let body = "";
    q.on("data", (d) => { body += d; });
    q.on("end", () => {
      r.setHeader("content-type", "application/json");
      if (plugin === "jellyfin") {
        if (q.method === "POST" && u.pathname === "/Users/AuthenticateByName") {
          const b = JSON.parse(body);
          got.push(b.Pw);
          if (b.Username !== USER || b.Pw !== want.pw) { r.statusCode = 401; r.end(); return; }
          r.end(JSON.stringify({ AccessToken: "a".repeat(32), User: { Id: "b".repeat(32) } }));
        } else r.end("{}");
      } else if (plugin === "opensubsonic") {
        const s = u.searchParams.get("s") ?? "", t = u.searchParams.get("t") ?? "";
        const md5 = (x: string) => createHash("md5").update(x, "utf8").digest("hex");
        got.push(t === md5(want.pw + s) ? want.pw : `<not ${want.pw}>`);
        const ok = u.searchParams.get("u") === USER && t === md5(want.pw + s);
        r.end(JSON.stringify({ "subsonic-response": ok ? { status: "ok", version: "1.16.1" }
          : { status: "failed", error: { code: 40, message: "Wrong username or password" } } }));
      } else {
        const token = u.searchParams.get("X-Plex-Token") ?? String(q.headers["x-plex-token"] ?? "");
        got.push(token);
        if (token !== want.pw) { r.statusCode = 401; r.end(); return; }
        r.end(JSON.stringify({ MediaContainer: { friendlyName: "nas" } }));
      }
    });
  });
}

function fakeQt(keyring: "off" | "on", kept: Map<string, string>, H: typeof import("./index")) {
  const session = new Map<string, string>();
  const answer = (saved: string[] = []) => setImmediate(() =>
    H.keyringAnswerCall({ values: Object.fromEntries(keyring === "on" ? kept : session),
                          keyring: keyring === "on" ? "ok" : "none", saved }));
  return (m: string, p: any) => {
    if (m === "secrets/set") {
      const store = keyring === "on" ? kept : session;
      if (p.value) store.set(p.account, p.value); else store.delete(p.account);
    } else if (m === "secrets/load") answer();
  };
}

let root = "";
beforeAll(() => { if (!existsSync(HOST)) execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
beforeEach(() => {
  methods.clear();
  vi.resetModules();
  root = tempDir("melo-pw-");
});
afterEach(async () => {
  const plug = await import("../plugins/manager");
  await plug._resetForTests();
  rmSync(root, { recursive: true, force: true });
});

async function start(plugin: string, keyring: "off" | "on", kept = new Map<string, string>()) {
  const data = join(root, "data");
  mkdirSync(join(data, "plugins"), { recursive: true });
  cpSync(join(PLUGINS, plugin), join(data, "plugins", plugin), { recursive: true });
  const grants = { [plugin]: { intercept: [], server: "server" } };
  writeFileSync(join(data, "settings.v2.json"), JSON.stringify({ version: 2, cookieSource: "guest",
    plugins: { enabled: { [plugin]: true }, grants, settings: {} } }));
  const { setEnv } = await import("../env");
  setEnv({ dataDir: data, musicDir: join(root, "music"), ytdlpPath: "", osPrefersDark: true, appVersion: "test" });
  const H = await import("./index");
  H.registerHandlers();
  const plug = await import("../plugins/manager");
  const store = await import("../plugins/settings-store");
  const S = await import("../plugins/secrets");
  const { hasSecret } = await import("../plugins/ui-manifest");
  S.connectKeyring(fakeQt(keyring, kept, H));
  S.onKeyringSettled(() => plug.releaseHeldPlugins());
  plug.initPlugins({ pluginsDir: join(data, "plugins"), pluginDataRoot: join(data, "plugin-data"), box: null, hostPath: HOST,
                     enabled: { [plugin]: true }, grants: grants as any,
                     onChanged: () => store.offerSecrets(plug.listPlugins()),
                     settingsFor: (id, schema) => store.pluginSettings(id, schema), profileSettingsFor: store.profileSettings,
                     setSettingFor: store.setPluginSetting, clearSettingFor: store.clearPluginSetting,
                     secretsPending: (rows) => S.keyringState() === "waiting" && hasSecret(rows) });
  store.offerSecrets(plug.listPlugins());
  await until(() => plug.listPlugins().find((p) => p.id === plugin)?.state === "running");
}

const secretKey = (plugin: string) => plugin === "plex" ? "token" : "password";

describe.skipIf(!HAS_PLUGINS).each([
  ["jellyfin", "off"], ["jellyfin", "on"], ["opensubsonic", "off"], ["opensubsonic", "on"], ["plex", "off"], ["plex", "on"],
] as const)("%s with the keyring %s", (plugin, keyring) => {
  it("sends the password as typed, and a check sees each one written before it", async () => {
    const first = plugin === "plex" ? HARD.trim() : HARD;
    const want = { pw: first };
    const got: string[] = [];
    const web = fakeServer(plugin, want, got);
    await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
    try {
      await start(plugin, keyring);
      const key = secretKey(plugin);
      await call("plugins/setSetting", { id: plugin, key: "server", value: `http://127.0.0.1:${(web.address() as any).port}` });
      if (plugin !== "plex") await call("plugins/setSetting", { id: plugin, key: "user", value: USER });
      await call("plugins/setSetting", { id: plugin, key, value: "wrong" });
      expect(await call("plugins/check", { id: plugin })).toMatchObject({ ok: false, setting: key });
      await call("plugins/setSetting", { id: plugin, key, value: first });
      expect((await call("plugins/getSettings", { id: plugin })).values[key]).toBe(first);
      expect(await call("plugins/check", { id: plugin })).toMatchObject({ ok: true });
      expect(got.at(-1)).toBe(first);
      await call("plugins/setSetting", { id: plugin, key, value: "wrong again" });
      expect(await call("plugins/check", { id: plugin })).toMatchObject({ ok: false, setting: key });
      want.pw = OTHER;
      await call("plugins/setSetting", { id: plugin, key, value: OTHER });
      expect(await call("plugins/check", { id: plugin })).toMatchObject({ ok: true });
      expect(got.at(-1)).toBe(OTHER);
      if (plugin === "plex") return;
      await call("plugins/setSetting", { id: plugin, key: "user", value: "someone" });
      expect(await call("plugins/check", { id: plugin })).toMatchObject({ ok: false });
      await call("plugins/setSetting", { id: plugin, key: "user", value: USER });
      expect(await call("plugins/check", { id: plugin })).toMatchObject({ ok: true });
    } finally {
      web.close();
    }
  }, 30000);
});

describe.skipIf(!HAS_PLUGINS)("a keyring's password", () => {
  it("reaches the plugin on the next start, as typed", async () => {
    const want = { pw: HARD };
    const got: string[] = [];
    const web = fakeServer("jellyfin", want, got);
    await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
    const server = `http://127.0.0.1:${(web.address() as any).port}`;
    try {
      const kept = new Map([["jellyfin/password", HARD]]);
      await start("jellyfin", "on", kept);
      await call("plugins/setSetting", { id: "jellyfin", key: "server", value: server });
      await call("plugins/setSetting", { id: "jellyfin", key: "user", value: USER });
      expect(await call("plugins/check", { id: "jellyfin" })).toMatchObject({ ok: true });
      expect(got).toEqual([HARD]);
    } finally {
      web.close();
    }
  }, 30000);
});
