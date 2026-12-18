import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { readFileSync, rmSync, existsSync } from "fs";
import { createServer, type Server } from "http";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { initPlugins, _resetForTests } from "./manager";
import { TryHost, droppedFields } from "./try";
import { md5 } from "./definition/auth";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const FIX = resolve(__dirname, "../../test-fixtures/definitions/navidrome");
const json = (p: string) => JSON.parse(readFileSync(join(FIX, p), "utf8"));
const DEF = json("plugin/source.json");
const songs = json("search3.json")["subsonic-response"].searchResult3.song;
const PASSWORD = "melo test pw+/=";
const TOKEN = "sekrit-token-42";

let web: Server, server = "", other = "", tmp = "", hold: Array<() => void> = [];
const asked: { method: string; url: URL; body: string; headers: Record<string, unknown> }[] = [];
beforeAll(async () => {
  execSync("npm run build", { cwd: resolve(__dirname, "../..") });
  web = createServer((q, r) => {
    let body = "";
    q.on("data", (c) => { body += c; });
    q.on("end", () => {
      const u = new URL(q.url!, "http://x");
      asked.push({ method: q.method!, url: u, body, headers: q.headers });
      const p = u.searchParams;
      const send = (v: unknown) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(v)); };
      if (u.pathname === "/probe/") { r.writeHead(401, { "www-authenticate": 'Basic realm="melo"' }); return r.end(); }
      if (u.pathname === "/probe/openapi.json")
        return send({ openapi: "3.0.0", servers: [{ url: "/probe" }], paths: { "/rest/search3": { get: { parameters: [{ name: "query", in: "query" }] } },
                                                 "/rest/stream/{songId}": { get: {} }, "/rest/scrobble": { post: {} } } });
      if (u.pathname.startsWith("/media/")) {
        const kind = u.pathname.slice(7);
        if (kind === "song.mp3") {
          r.writeHead(206, { "content-type": "audio/mpeg", "content-range": "bytes 0-4095/3400000" });
          return r.end(Buffer.concat([Buffer.from("ID3"), Buffer.alloc(4093)]));
        }
        if (kind === "endless" || kind === "converting") {
          r.writeHead(200, { "content-type": "audio/mpeg", ...(kind === "endless" ? { "icy-name": "Endless FM" } : {}) });
          r.write(Buffer.concat([Buffer.from("ID3"), Buffer.alloc(8189)]));
          hold.push(() => r.end());
          return;
        }
        if (kind === "opaque") { r.writeHead(200, { "content-type": "application/octet-stream" }); return r.end(Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(60)])); }
        if (kind === "list.m3u8") { r.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }); return r.end("#EXTM3U\n"); }
        if (kind === "hop") { r.writeHead(302, { location: `${other}/media/song.mp3` }); return r.end(); }
        if (kind === "hop-home") { r.writeHead(302, { location: `${server}/media/song.mp3` }); return r.end(); }
        if (kind === "answer") return send([{ url: `${other}/media/song.mp3` }]);
        if (kind === "page") { r.writeHead(200, { "content-type": "text/html" }); return r.end("<!doctype html><html></html>"); }
        return send({ "subsonic-response": { status: "failed", error: { code: 70, message: "Song not found" } } });
      }
      if (u.pathname === "/big") return send({ songs: Array.from({ length: 4000 }, (_, i) => ({ id: `s${i}`, title: `Song ${i}`, pad: "x".repeat(60) })) });
      if (u.pathname === "/slow") { hold.push(() => send({})); return; }
      if (u.pathname === "/late") { setTimeout(() => send({ rows: [] }), 1300); return; }
      if (u.pathname === "/away") { r.writeHead(302, { location: `${other}/rest/ping` }); return r.end(); }
      if (u.pathname === "/token") return send({ rows: [{ id: "a", title: "A", page: "http://example.com/a" }], auth: q.headers.authorization });
      if (u.pathname === "/listens") return send({ status: "ok" });
      if (u.pathname === "/xml-error") { r.setHeader("content-type", "text/xml");
        return r.end(`<subsonic-response xmlns="http://subsonic.org/restapi" status="failed"><error code="10" message="missing parameter: &apos;u&apos;"/></subsonic-response>`); }
      if (u.pathname === "/xml-songs") { r.setHeader("content-type", "text/xml"); return r.end(`<songs><song id="1" title="A"/></songs>`); }
      if (u.pathname === "/json-404") { r.statusCode = 404; return send({ message: "No such item" }); }
      if (u.pathname === "/bare-502") { r.statusCode = 502; return r.end(""); }
      if (p.get("t") !== md5(PASSWORD + p.get("s"))) return send(json("wrong-password.json"));
      if (u.pathname === "/rest/search3") return send(json("search3.json"));
      if (u.pathname === "/rest/getSong") return send(json("getSong.json"));
      if (u.pathname === "/rest/stream") { r.writeHead(206, { "content-type": "audio/flac" }); return r.end("f"); }
      if (u.pathname === "/rest/ping") return send(json("ping.json"));
      if (u.pathname === "/rest/getSimilarSongs2")
        return send({ "subsonic-response": { status: "ok", similarSongs2: { song: p.get("id") === songs[0].id ? songs.slice(1) : [] } } });
      r.statusCode = 404;
      r.end();
    });
  });
  await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
  const port = (web.address() as any).port;
  server = `http://127.0.0.1:${port}`;
  other = `http://localhost:${port}`;
}, 120000);
afterAll(() => web.close());

let tryHost: TryHost;
const boot = () => {
  tmp = tempDir("melo-try-");
  initPlugins({ pluginsDir: join(tmp, "plugins"), pluginDataRoot: join(tmp, "plugin-data"), box: null, hostPath: HOST,
                enabled: {}, grants: {}, onChanged: () => {} });
  tryHost = new TryHost();
};
afterEach(async () => {
  tryHost?.stop();
  for (const h of hold.splice(0)) h();
  await _resetForTests();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  asked.length = 0;
});

const subsonic = (def: Record<string, unknown> = DEF) => ({ name: "Subsonic", id: "my-subsonic", roles: ["catalogue", "stream"], server: "yes", definition: def });
const signedIn = { server: "", user: "melo", password: PASSWORD };
const settings = () => ({ ...signedIn, server });

describe("Try", () => {
  it("runs a draft's search as the plugin will, its answer as a tree and its rows as melo shows them", async () => {
    boot();
    const r = await tryHost.run(subsonic(), settings(), { step: "search", query: "love" });
    expect(r.error).toBeUndefined();
    expect(r.status).toBe(200);
    expect(r.bytes).toBeGreaterThan(100);
    expect(r.ms).toBeGreaterThanOrEqual(0);
    expect(r.tree!.c![0]).toMatchObject({ k: "subsonic-response", t: "object", p: "subsonic-response" });
    const list = r.tree!.c![0].c!.find((n) => n.k === "searchResult3")!.c![0];
    expect(list).toMatchObject({ k: "song", t: "list", p: "subsonic-response.searchResult3.song", n: songs.length });
    expect(list.c![0].c!.find((n) => n.k === "title")).toMatchObject({ v: songs[0].title, p: "subsonic-response.searchResult3.song[0].title" });
    expect(r.rows!.map((x) => x.id)).toEqual(songs.map((s: any) => s.id));
    expect(r.shown).toHaveLength(3);
    expect(r.shown![0].row).toMatchObject({ id: songs[0].id, source: "my-subsonic", duration: 40 });
    expect(r.shown![0].dropped).toEqual([]);
    expect(r.request!.url).not.toContain(md5(PASSWORD + new URL(asked[0].url, server).searchParams.get("s")));
    expect(r.request!.url).toMatch(/t=…/);
    expect(JSON.stringify(r)).not.toContain(PASSWORD);
  }, 30000);

  it("reads the last answer again under new mappings, sending nothing", async () => {
    boot();
    const { rows: _r, ...search } = DEF.search;
    const first = await tryHost.run(subsonic({ ...DEF, search }), settings(), { step: "search", query: "love" });
    expect(first.rows).toBeUndefined();
    const sent = asked.length;
    const again = await tryHost.run(subsonic(), settings(), { step: "search", query: "love", reread: true });
    expect(asked.length).toBe(sent);
    expect(again.shown!.map((x) => x.row.id)).toEqual(songs.slice(0, 3).map((s: any) => s.id));
    expect(again.tree!.c![0].k).toBe("subsonic-response");
    expect(await tryHost.run(subsonic(), settings(), { step: "check", reread: true })).toEqual({ error: "Try first." });
  }, 30000);

  it("runs a search whose rows are not mapped yet as its request alone", async () => {
    boot();
    const { rows: _r, ...search } = DEF.search;
    const r = await tryHost.run(subsonic({ ...DEF, search }), settings(), { step: "search", query: "love" });
    expect(r.error).toBeUndefined();
    expect(r.rows).toBeUndefined();
    expect(r.tree!.c![0].k).toBe("subsonic-response");
  }, 30000);

  it("fails a host the draft does not list with the channel's reason, and names it", async () => {
    boot();
    const def = { format: 1, search: { request: { url: "{server}/away" } } };
    const r = await tryHost.run({ name: "Away", id: "away", roles: ["catalogue"], server: "yes", definition: def }, settings(),
                                { step: "search", query: "x" });
    expect(r.error).toBe("Away: localhost is not in this plugin's manifest network allowlist");
    expect(r.host).toBe("localhost");
    const listed = await tryHost.run({ name: "Away", id: "away", roles: ["catalogue"], server: "yes", network: "localhost", definition: def },
                                     settings(), { step: "search", query: "x" });
    expect(listed.host).toBeUndefined();
    expect(listed.error).not.toMatch(/allowlist/);
  }, 30000);

  it("names the answer's own format and the server's own words when the answer is not what was asked", async () => {
    boot();
    const run = (url: string, answer?: string) => tryHost.run({ name: "Odd", id: "odd", roles: ["catalogue"], server: "yes", network: "127.0.0.1",
      definition: { format: 1, search: { request: { url, ...(answer ? { answer } : {}) } } } }, settings(), { step: "search", query: "x" });
    expect(await run("{server}/xml-error")).toMatchObject({ error: "Server: missing parameter: 'u'", answerIs: "xml" });
    expect(await run("{server}/xml-songs")).toMatchObject({ error: "The answer is XML.", answerIs: "xml" });
    const asXml = await run("{server}/xml-songs", "xml");
    expect(asXml.error).toBeUndefined();
    expect(asXml.answerIs).toBeUndefined();
    expect(await run("{server}/token", "xml")).toMatchObject({ error: "The answer is JSON.", answerIs: "json" });
    expect(await run("{server}/json-404")).toMatchObject({ error: "Server: No such item" });
    expect(await run("{server}/bare-502")).toMatchObject({ error: "Server: 502 Bad Gateway" });
  }, 30000);

  it("keeps the server rule: no server set fails at its row", async () => {
    boot();
    const r = await tryHost.run(subsonic(), { ...signedIn }, { step: "search", query: "love" });
    expect(r).toMatchObject({ error: "Subsonic: no server set.", setting: "server" });
    expect(asked).toHaveLength(0);
  }, 30000);

  it("shows the first 256 KB of an answer with no paging, cut, rather than failing", async () => {
    boot();
    const def = { format: 1, search: { request: { url: "{server}/big" } } };
    const r = await tryHost.run({ name: "Big", id: "big", roles: ["catalogue"], server: "yes", definition: def }, settings(),
                                { step: "search", query: "x" });
    expect(r.error).toBeUndefined();
    expect(r.cut).toBe(true);
    expect(r.bytes).toBe(256 * 1024);
    const songs = r.tree!.c!.find((n) => n.k === "songs")!;
    expect(songs).toMatchObject({ t: "list" });
    expect(songs.c![0].c!.find((n) => n.k === "title")).toMatchObject({ v: "Song 0" });
  }, 30000);

  it("asks a step with paging for a small page", async () => {
    boot();
    const r = await tryHost.run(subsonic(), settings(), { step: "search", query: "love" });
    expect(r.error).toBeUndefined();
    const asked3 = asked.filter((a) => a.url.pathname === "/rest/search3");
    expect(asked3.map((a) => a.url.searchParams.get("songCount"))).toEqual(["5"]);
    const { rows: _r, ...search } = DEF.search;
    await tryHost.run(subsonic({ ...DEF, search }), settings(), { step: "search", query: "love" });
    expect(asked.filter((a) => a.url.pathname === "/rest/search3").map((a) => a.url.searchParams.get("songCount"))).toEqual(["5", "5"]);
  }, 30000);

  it("stops waiting at its wait, and says so", async () => {
    boot();
    const def = { format: 1, search: { request: { url: "{server}/slow" } } };
    const t0 = Date.now();
    const r = await tryHost.run({ name: "Slow", id: "slow", roles: ["catalogue"], server: "yes", definition: def }, settings(),
                                { step: "search", query: "x", wait: 1000 });
    expect(r.error).toBe("No answer within 1 s.");
    expect(r.late).toBe(1000);
    expect(r.took).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(5000);
  }, 30000);

  it("times the step's call", async () => {
    boot();
    const def = { format: 1, search: { request: { url: "{server}/late" } } };
    const r = await tryHost.run({ name: "Late", id: "late", roles: ["catalogue"], server: "yes", definition: def }, settings(),
                                { step: "search", query: "x" });
    expect(r.error).toBeUndefined();
    expect(r.took).toBeGreaterThanOrEqual(1200);
    expect(r.took).toBeLessThan(5000);
  }, 30000);

  it("redacts a header's secret and names a dropped field", async () => {
    boot();
    const def = { format: 1, auth: { type: "header", name: "Authorization", value: "Token {setting.token}" },
                  search: { request: { url: "{server}/token" }, rows: { each: "rows[]", id: "id", title: "title", pageUrl: "page" } } };
    const r = await tryHost.run({ name: "Tok", id: "tok", roles: ["catalogue"], server: "yes", definition: def },
                                { server, token: TOKEN }, { step: "search", query: "x" });
    expect(asked[0].headers.authorization).toBe(`Token ${TOKEN}`);
    expect(r.request!.headers.Authorization).toBe("…");
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(r.shown![0].dropped).toEqual(["pageUrl: not a public https page"]);
  }, 30000);

  it("resolves a stream, asks for its first byte, and plays it once as the draft's", async () => {
    boot();
    const r = await tryHost.run(subsonic(), settings(), { step: "stream", id: songs[0].id });
    expect(r.error).toBeUndefined();
    expect(r.stream).toMatchObject({ ext: "flac", duration: 40 });
    expect(r.probe).toEqual({ status: 206, type: "audio/flac" });
    expect(tryHost.playable(songs[0].id)).toMatchObject({ ok: true, copy: { key: `_try:${songs[0].id}`, source: "_try" } });
    expect(tryHost.playable("another")).toBeNull();
  }, 30000);

  it("plays only media: audio, a manifest or media bytes; else names what the answer is", async () => {
    boot();
    const o = { name: "Media", id: "media", roles: ["stream"], server: "yes", definition: { format: 1, stream: { url: "{server}/media/{id}" } } };
    const run = (id: string) => tryHost.run(o, { server }, { step: "stream", id });
    let r = await run("song.mp3");
    expect(r.error).toBeUndefined();
    expect(r.probe).toEqual({ status: 206, type: "audio/mpeg", bytes: 3400000 });
    expect(tryHost.playable("song.mp3")).not.toBeNull();
    expect((await run("opaque")).probe).toMatchObject({ status: 200, type: "application/octet-stream" });
    expect((await run("opaque")).error).toBeUndefined();
    expect((await run("list.m3u8")).error).toBeUndefined();
    r = await run("search");
    expect(r.error).toBe("The answer is JSON, not audio. Server: Song not found");
    expect(r.probe).toMatchObject({ status: 200, type: "application/json" });
    expect(tryHost.playable("search")).toBeNull();
    expect((await run("page")).error).toBe("The answer is HTML, not audio.");
    const t0 = Date.now();
    r = await run("endless");
    expect(r.error).toBeUndefined();
    expect(r.probe).toEqual({ status: 200, type: "audio/mpeg", live: true });
    expect(r.stream?.live).toBe(true);
    expect(tryHost.playable("endless")?.live).toBe(true);
    expect(Date.now() - t0).toBeLessThan(3000);
    r = await run("converting");
    expect(r.probe).toEqual({ status: 200, type: "audio/mpeg" });
    expect(r.stream?.live).toBeUndefined();
  }, 30000);

  it("re-checks each redirect of the stream: the server or a public host only", async () => {
    boot();
    const o = { name: "Media", id: "media", roles: ["stream"], server: "yes", definition: { format: 1, stream: { url: "{server}/media/{id}" } } };
    const run = (id: string) => tryHost.run(o, { server }, { step: "stream", id });
    expect((await run("hop-home")).probe).toEqual({ status: 206, type: "audio/mpeg", bytes: 3400000 });
    const r = await run("hop");
    expect(r.error).toBe("localhost is a local or private address.");
    expect(tryHost.playable("hop")).toBeNull();
    expect(asked.filter((a) => a.url.pathname === "/media/song.mp3")).toHaveLength(1);
  }, 30000);

  it("refuses an answer's address at a local address off the server, and offers no host for it", async () => {
    boot();
    const o = { name: "Media", id: "media", roles: ["stream"], server: "yes", network: "localhost",
                definition: { format: 1, stream: { request: { url: "{server}/media/answer" }, pick: "[0]", url: "{pick.url}" } } };
    const r = await tryHost.run(o, { server }, { step: "stream", id: "x" });
    expect(r.error).toBe("localhost is a local or private address.");
    expect(r.host).toBeUndefined();
  }, 30000);

  it("runs Suggestions for the first row's own copy", async () => {
    boot();
    const related = { request: { url: "{base}/getSimilarSongs2", query: { id: "{copy.id}", count: "{limit}" } },
                      rows: { each: "subsonic-response.similarSongs2.song[]", id: "id", title: "title" }, pages: { type: "offset", limit: 50 } };
    const o = { ...subsonic({ ...DEF, related }), roles: ["catalogue", "stream", "suggestions"] };
    const r = await tryHost.run(o, settings(), { step: "related", song: { title: songs[0].title, copy: { source: "my-subsonic", id: songs[0].id } } });
    expect(r.error).toBeUndefined();
    expect(r.rows!.map((x) => x.id)).toEqual(songs.slice(1).map((x: any) => x.id));
    const ask = asked.find((a) => a.url.pathname === "/rest/getSimilarSongs2")!;
    expect([ask.url.searchParams.get("id"), ask.url.searchParams.get("count")]).toEqual([songs[0].id, "5"]);
    const { rows: _r, ...bare } = related;
    await tryHost.run({ ...subsonic({ ...DEF, related: bare }), roles: ["catalogue", "stream", "suggestions"] }, settings(),
                      { step: "related", song: { title: songs[0].title, copy: { source: "my-subsonic", id: songs[0].id } } });
    expect(asked.filter((a) => a.url.pathname === "/rest/getSimilarSongs2").map((a) => a.url.searchParams.get("id"))).toEqual([songs[0].id, songs[0].id]);
    asked.length = 0;
    const named = await tryHost.run(o, settings(), { step: "related", song: { title: "", artists: [], copy: { source: "another-id", id: songs[0].id } } });
    expect(named.error).toBeUndefined();
    expect(asked.find((a) => a.url.pathname === "/rest/getSimilarSongs2")!.url.searchParams.get("id")).toBe(songs[0].id);
  }, 30000);

  it("runs check as Add source will", async () => {
    boot();
    const r = await tryHost.run(subsonic(), settings(), { step: "check" });
    expect(r).toMatchObject({ account: "melo", status: 200 });
  }, 30000);

  it("shows a scrobble's request without sending it, and Send sends one", async () => {
    boot();
    const def = { format: 1, auth: { type: "header", name: "Authorization", value: "Token {setting.token}" },
                  played: { request: { method: "POST", url: "{server}/listens",
                                       body: { listened_at: "{play.atSeconds}", track: "{song.title}", artist: "{song.artist}" } } } };
    const o = { name: "Plays", id: "plays", roles: ["scrobbler"], server: "yes", definition: def };
    const song = { title: "Blue Moon", artists: ["Chiemi Eri"], duration: 176 };
    const r = await tryHost.run(o, { server, token: TOKEN }, { step: "played", song });
    expect(asked).toHaveLength(0);
    expect(r.prepared).toBe(true);
    expect(r.request).toMatchObject({ method: "POST", url: `${server}/listens`, headers: { Authorization: "…" } });
    expect(JSON.parse(r.request!.body!)).toMatchObject({ track: "Blue Moon", artist: "Chiemi Eri" });
    const sent = await tryHost.run(o, { server, token: TOKEN }, { step: "played", song, send: true });
    expect(sent.result).toEqual({});
    expect(asked.map((a) => a.method + " " + a.url.pathname)).toEqual(["POST /listens"]);
  }, 30000);

  it("takes one Try at a time, and leaves nothing behind", async () => {
    boot();
    const def = { format: 1, search: { request: { url: "{server}/slow" } } };
    const o = { name: "Slow", id: "slow", roles: ["catalogue"], server: "yes", definition: def };
    const first = tryHost.run(o, settings(), { step: "search", query: "x" });
    expect(await tryHost.run(o, settings(), { step: "search", query: "x" })).toEqual({ error: "A Try is running." });
    for (let i = 0; i < 100 && !hold.length; i++) await new Promise((r) => setTimeout(r, 50));
    hold.shift()!();
    await first;
    expect(existsSync(join(tmp, "plugin-data", ".try"))).toBe(true);
    tryHost.stop();
    expect(existsSync(join(tmp, "plugin-data", ".try"))).toBe(false);
  }, 30000);
});

describe("Connect's probe", () => {
  it("asks the Default address unsigned through the draft's host, and reads its 401 and its API description", async () => {
    boot();
    const o = { name: "Probe", id: "probe", roles: ["catalogue", "stream"], server: "yes", definition: { format: 1 } };
    const r = await tryHost.probe(o, { server: "http://192.0.2.1:9" }, `${server}/probe`);
    expect(r).toMatchObject({ status: 401, scheme: "Basic", signIn: "password", api: "/probe/openapi.json", gets: 2 });
    expect(r.search).toEqual([{ label: "/rest/search3", url: "{server}/rest/search3?query={query}" }]);
    expect(r.stream).toEqual([{ label: "/rest/stream/{id}", url: "{server}/rest/stream/{id}" }]);
    const probed = asked.filter((a) => a.url.pathname.startsWith("/probe") || /openapi|swagger/.test(a.url.pathname));
    expect(probed.every((a) => a.method === "GET" && a.headers.authorization === undefined)).toBe(true);
    const t = await tryHost.run(subsonic(), settings(), { step: "search", query: "love" });
    expect(t.error).toBeUndefined();
  }, 30000);

  it("reaches only what the draft lists", async () => {
    boot();
    const o = { name: "Probe", id: "probe", roles: ["catalogue"], network: "api.example.com", server: "no", definition: { format: 1 } };
    expect((await tryHost.probe(o, {}, `${server}/probe`)).error).toBe("No server.");
  }, 30000);
});

describe("Try's browser sign-in", () => {
  const auth = { type: "browser", site: "music.example.com", key: "session", kind: "cookie", send: { type: "cookie" } };
  const o = { name: "Web", id: "web", roles: ["catalogue"], network: "music.example.com", server: "no",
              definition: { format: 1, auth, search: { request: { url: "https://music.example.com/search", query: { q: "{query}" } } } } };
  it("reads the browser only for a site the user listed, and never a refused one", async () => {
    const reads: string[] = [];
    tmp = tempDir("melo-try-");
    initPlugins({ pluginsDir: join(tmp, "plugins"), pluginDataRoot: join(tmp, "plugin-data"), box: null, hostPath: HOST,
                  enabled: {}, grants: {}, onChanged: () => {} });
    tryHost = new TryHost(() => {}, {
      cookie: async (origin, name) => { reads.push(`cookie ${origin} ${name}`); return null; },
      storage: async () => null, storageAll: async () => [],
    });
    const before = await tryHost.run(o, {}, { step: "search", query: "x" });
    expect(before.error).toBe("Web: browser storage for music.example.com is not granted");
    expect(reads).toEqual([]);
    tryHost.allowSite("music.example.com");
    const after = await tryHost.run(o, {}, { step: "search", query: "x" });
    expect(after.error).toBe("Web: not signed in to music.example.com in your browser.");
    expect(reads).toEqual(["cookie https://music.example.com session"]);
    const www = { ...o, definition: { ...o.definition, auth: { ...auth, site: "www.music.example.com" },
                                      search: { request: { url: "https://www.music.example.com/search", query: { q: "{query}" } } } } };
    tryHost.allowSite("www.music.example.com");
    expect((await tryHost.run(www, {}, { step: "search", query: "x" })).error).toBe("Web: not signed in to www.music.example.com in your browser.");
    expect(reads.at(-1)).toBe("cookie https://www.music.example.com session");
    const refused = { ...o, network: "accounts.google.com", definition: { ...o.definition, auth: { ...auth, site: "accounts.google.com" } } };
    tryHost.allowSite("accounts.google.com");
    expect((await tryHost.run(refused, {}, { step: "search", query: "x" })).error)
      .toBe("permissions.browserStorage: accounts.google.com can never be granted");
    tryHost.end();
    const ended = await tryHost.run(o, {}, { step: "search", query: "x" });
    expect(ended.error).toBe("Web: browser storage for music.example.com is not granted");
  }, 30000);
});

describe("droppedFields", () => {
  it("names what went in set and came out unset", () => {
    expect(droppedFields({ thumbnail: "http://x/a.jpg", pageUrl: "https://x/a" }, { thumbnail: "", pageUrl: "https://x/a" }))
      .toEqual(["thumbnail: not https or on the server"]);
  });
});
