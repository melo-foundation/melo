import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { createServer, type Server } from "http";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, listPlugins, sourceList, pluginSearch, pluginResolveStream, pluginCheck, pluginMatch, pluginSignPicture,
         _resetForTests } from "./manager";
import { md5 } from "./definition/auth";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const FIX = resolve(__dirname, "../../test-fixtures/definitions/navidrome");
const json = (p: string) => JSON.parse(readFileSync(join(FIX, p), "utf8"));
const songs = json("search3.json")["subsonic-response"].searchResult3.song;
const PASSWORD = "melo test pw+/=";
const EMPTY_GRANTS = { ui: false, rawNetwork: false, intercept: [], browserStorage: [], storageSeen: [], scrobbling: false };

let web: Server, server = "", tmp = "";
const asked: URL[] = [];
beforeAll(async () => {
  execSync("npm run build", { cwd: resolve(__dirname, "../..") });
  web = createServer((q, r) => {
    const u = new URL(q.url!, "http://x");
    asked.push(u);
    const p = u.searchParams;
    const send = (v: unknown) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(v)); };
    if (p.get("t") !== md5(PASSWORD + p.get("s"))) return send(json("wrong-password.json"));
    if (u.pathname === "/rest/search3") {
      if (p.get("query") === "zzzznothing") return send(json("search3-empty.json"));
      return send(json("search3.json"));
    }
    if (u.pathname === "/rest/getSong") return send(json(p.get("id") === songs[0].id ? "getSong.json" : "getSong-unknown.json"));
    if (u.pathname === "/rest/stream") {
      if (p.get("id") !== songs[0].id) return send(json("stream-unknown.json"));
      r.writeHead(206, { "content-type": "audio/flac" });
      return r.end("f");
    }
    if (u.pathname === "/rest/ping") return send(json("ping.json"));
    r.statusCode = 404;
    r.end();
  });
  await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
  server = `http://127.0.0.1:${(web.address() as any).port}`;
}, 120000);
afterAll(() => web.close());
afterEach(async () => { await _resetForTests(); if (tmp) rmSync(tmp, { recursive: true, force: true }); asked.length = 0; });

async function boot(id: string, edit?: (dir: string) => void) {
  tmp = tempDir("melo-defhost-");
  const dir = join(tmp, "plugins", id);
  mkdirSync(join(tmp, "plugins"), { recursive: true });
  cpSync(join(FIX, "plugin"), dir, { recursive: true });
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  m.id = id;
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
  edit?.(dir);
  initPlugins({
    pluginsDir: join(tmp, "plugins"), pluginDataRoot: join(tmp, "plugin-data"), box: null, hostPath: HOST,
    enabled: { [id]: true }, grants: { [id]: { ...EMPTY_GRANTS } }, onChanged: () => {},
    settingsFor: () => ({ server, user: "melo", password: PASSWORD, apiKey: "" }),
  });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && !["running", "error", "crashed"].includes(String(listPlugins()[0]?.state)))
    await new Promise((r) => setTimeout(r, 40));
  return listPlugins()[0];
}

describe("a definition plugin in melo", () => {
  it("registers from source.json alone: search, stream, check, match and pictures", async () => {
    const p = await boot("subsonic-def");
    expect([p.state, p.error]).toEqual(["running", null]);
    expect(sourceList()).toEqual([{ id: "subsonic-def", name: "Subsonic", pluginId: "subsonic-def", download: true, video: false,
                                    roles: ["catalogue", "stream", "matcher"] }]);
    const rows = (await pluginSearch("subsonic-def", "")).tracks;
    expect(rows.map((t: any) => t.id)).toEqual(songs.map((s: any) => s.id));
    expect(rows[0]).toMatchObject({ title: "夜明けの歌", artists: ["テスト楽団"], album: "東京の夜", duration: 40, source: "subsonic-def",
                                    thumbnail: `${server}/rest/getCoverArt?id=${songs[0].coverArt}&size=600` });
    const signed = new URL(await pluginSignPicture("subsonic-def", rows[0].thumbnail));
    expect(signed.searchParams.get("t")).toBe(md5(PASSWORD + signed.searchParams.get("s")));
    const s = await pluginResolveStream("subsonic-def", songs[0].id);
    expect(s.url.startsWith(`${server}/rest/stream?`)).toBe(true);
    expect(s).toMatchObject({ ext: "flac", mime: "audio/flac", duration: 40 });
    await expect(pluginResolveStream("subsonic-def", "nosuchid")).rejects.toThrow(/Song not found/);
    expect(await pluginCheck("subsonic-def")).toEqual({ ok: true, account: "melo", server: "navidrome" });
    const found = await pluginMatch("subsonic-def", { title: "Quiet Room", artists: ["テスト楽団"], duration: 40, keys: [] });
    expect(found.map((f) => f.copy.id)).toEqual([songs[1].id]);
  }, 30000);

  it("lets main.js take one role and call the definition's requests", async () => {
    const p = await boot("subsonic-code", (dir) => {
      const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
      m.entry.sidecar = "main.js";
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
      writeFileSync(join(dir, "main.js"), `export default function activate(melo) {
  const fromDefinition = melo.definition.handlers();
  melo.registerSource({
    ...fromDefinition,
    search: async (query, o) => {
      const answer = await melo.definition.request("search", { query, limit: 1, offset: 0 });
      const ping = await melo.definition.request("check");
      const { tracks } = await fromDefinition.search(query, o);
      return { tracks: tracks.map((t) => ({ ...t, title: t.title + " / " + answer["subsonic-response"].searchResult3.song.length + " " + ping["subsonic-response"].status })),
               continuation: null };
    },
  });
}
`);
    });
    expect([p.state, p.error]).toEqual(["running", null]);
    const rows = (await pluginSearch("subsonic-code", "")).tracks;
    expect(rows[0].title).toBe("夜明けの歌 / 3 ok");
    expect(asked.filter((u) => u.pathname === "/rest/search3").map((u) => u.searchParams.get("songCount"))).toEqual(["1", "50"]);
    expect((await pluginResolveStream("subsonic-code", songs[0].id)).url).toMatch(/\/rest\/stream\?/);
  }, 30000);

  it("shows a definition's fault as the plugin's error", async () => {
    const p = await boot("subsonic-bad", (dir) => {
      const d = JSON.parse(readFileSync(join(dir, "source.json"), "utf8"));
      d.search.request.url = "{base}/search3?q={qeury}";
      writeFileSync(join(dir, "source.json"), JSON.stringify(d));
    });
    expect(p.error).toBe("source.json: search.request.url: unknown placeholder {qeury}");
  }, 30000);

  it("a code plugin never loads the definition runtime", () => {
    expect(existsSync(join(resolve(__dirname, "../../dist"), "melo-plugin-definition.mjs"))).toBe(true);
    const host = readFileSync(HOST, "utf8");
    expect(host).toContain("./melo-plugin-definition.mjs");
    expect(host).not.toContain("subsonic-response");
    expect(host.length).toBeLessThan(40000);
  });
});
