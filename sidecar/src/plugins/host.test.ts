import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { spawn, execSync, type ChildProcess } from "child_process";
import { writeFileSync } from "fs";
import { join, resolve } from "path";
import { createInterface } from "readline";
import { fsAllowGlob } from "./permissions";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const FIXTURE = resolve(__dirname, "../../test-fixtures/sample-source");
const BROKEN = resolve(__dirname, "../../test-fixtures/broken-source");
const BUSY = resolve(__dirname, "../../test-fixtures/busy-source");
let procs: ChildProcess[] = [];
afterEach(() => { for (const p of procs) p.kill(); procs = []; });
beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);

function startHost(dir = FIXTURE, grantsJson?: string, settings: Record<string, unknown> | null = {}) {
  const FX = dir;
  const dataDir = tempDir("melo-plugdata-");
  const dist = resolve(__dirname, "../../dist");
  const argv = ["--permission",
     `--allow-fs-read=${fsAllowGlob(FX)}`, `--allow-fs-read=${fsAllowGlob(dataDir)}`,
     `--allow-fs-read=${fsAllowGlob(dist)}`, `--allow-fs-write=${fsAllowGlob(dataDir)}`,
     HOST, FX, dataDir];
  if (grantsJson !== undefined) argv.push(grantsJson);
  const p = spawn(process.execPath, argv,
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  procs.push(p);
  const lines: any[] = [];
  const waiters: ((m: any) => void)[] = [];
  createInterface({ input: p.stdout! }).on("line", (l) => {
    const m = JSON.parse(l);
    const w = waiters.shift();
    if (w) w(m); else lines.push(m);
  });
  const next = () => new Promise<any>((res) => {
    if (lines.length) res(lines.shift()); else waiters.push(res);
  });
  const nextOf = async (method: string) => { for (;;) { const m = await next(); if (m.method === method) return m; } };
  const send = (m: object) => p.stdin!.write(JSON.stringify(m) + "\n");
  if (settings) send({ jsonrpc: "2.0", method: "settings", params: { values: settings } });
  return { p, next, nextOf, send };
}

describe("plugin host", () => {
  it("registers the fixture source and answers search + resolveStream", async () => {
    const h = startHost();
    const reg = await h.next();
    expect(reg.method).toBe("registered");
    expect(reg.params.sources).toEqual([{ id: "sample", name: "Sample Source", download: true, video: false }]);
    expect(reg.params.events).toContain("trackChanged");

    h.send({ jsonrpc: "2.0", id: 1, method: "source/search",
             params: { sourceId: "sample", query: "cats" } });
    const r1 = await h.next();
    expect(r1.id).toBe(1);
    expect(r1.result.tracks[0].title).toBe("hit for cats");

    h.send({ jsonrpc: "2.0", id: 2, method: "source/resolveStream",
             params: { sourceId: "sample", trackId: "smp:1" } });
    const r2 = await h.next();
    expect(r2.result.url).toMatch(/smp:1/);
  }, 20000);

  it("exits when the sidecar goes away, even with a timer running", async () => {
    const h = startHost(BUSY);
    expect((await h.next()).method).toBe("registered");
    const exited = new Promise<number | null>((res) => h.p.on("exit", (code) => res(code)));
    h.p.stdin!.end();
    expect(await Promise.race([exited, new Promise((r) => setTimeout(() => r("running"), 3000))])).toBe(0);
  }, 20000);

  it("delivers player events and forwards melo.log to the parent", async () => {
    const h = startHost();
    await h.next();
    h.send({ jsonrpc: "2.0", id: 3, method: "event",
             params: { type: "trackChanged", payload: { track: { id: "t1" } } } });
    const msgs = [await h.next(), await h.next()];
    const log = msgs.find((m) => m.method === "log");
    const resp = msgs.find((m) => m.id === 3);
    expect(log.params.msg).toMatch(/saw trackChanged t1/);
    expect(resp.result).toEqual({});
  }, 20000);

  function settingsPlugin(): string {
    const dir = tempDir("melo-hset-");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "hset", name: "hset", version: "1.0.0", apiVersion: 1,
      capabilities: ["events"], entry: { sidecar: "main.js" },
      settings: [{ key: "token", type: "text", label: "Token" }],
    }));
    writeFileSync(join(dir, "main.js"),
      "export default async function activate(melo) {\n"
      + "  melo.log('at activate ' + JSON.stringify(melo.settings.all()));\n"
      + "  await melo.settings.set('token', 'mine');\n"
      + "  melo.log('set returned');\n"
      + "  melo.player.on('stopped', () => {});\n"
      + "}\n");
    return dir;
  }

  it("runs activate() only after the settings line, with those values", async () => {
    const h = startHost(settingsPlugin(), undefined, null);
    const first = h.next();
    expect(await Promise.race([first, new Promise((r) => setTimeout(() => r("nothing"), 800))])).toBe("nothing");
    h.send({ jsonrpc: "2.0", method: "settings", params: { values: { token: "t0" } } });
    expect((await first).params.msg).toBe('at activate {"token":"t0"}');
  }, 20000);

  it("answers a call activate() makes of the parent while activate() runs", async () => {
    const h = startHost(settingsPlugin(), undefined, { token: "t0" });
    await h.nextOf("log");
    const req = await h.nextOf("settings/set");
    h.send({ jsonrpc: "2.0", id: req.id, result: { ok: true, values: { token: "mine" } } });
    expect((await h.nextOf("log")).params.msg).toBe("set returned");
    expect((await h.nextOf("registered")).params.events).toEqual(["stopped"]);
  }, 20000);

  function rolePlugin(roles: string[] | undefined, body: string): string {
    const dir = tempDir("melo-roles-");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "rec", name: "Rec", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      ...(roles ? { source: { roles } } : {}),
    }));
    writeFileSync(join(dir, "main.js"),
      "export default async function activate(melo) {\n"
      + `  melo.registerSource({ id: "rec", name: "Rec", ${body} });\n`
      + "}\n");
    return dir;
  }

  it("registers a recommender with only related and routes source/related to it", async () => {
    const h = startHost(rolePlugin(["recommender"],
      "related: async (song, o) => ({ songs: [{ title: 'after ' + song.title }], continuation: o.continuation })"));
    const reg = await h.nextOf("registered");
    expect(reg.params.sources.map((s: any) => s.id)).toEqual(["rec"]);

    h.send({ jsonrpc: "2.0", id: 1, method: "source/related",
             params: { sourceId: "rec", song: { title: "Blue" }, continuation: "c2" } });
    const r = await h.next();
    expect(r.id).toBe(1);
    expect(r.result).toEqual({ songs: [{ title: "after Blue" }], continuation: "c2" });
  }, 20000);

  it("answers -32601 for a role call the source does not define", async () => {
    const h = startHost(rolePlugin(["recommender"], "related: async () => ({ songs: [] })"));
    await h.nextOf("registered");
    h.send({ jsonrpc: "2.0", id: 2, method: "source/station",
             params: { sourceId: "rec", seed: { title: "Blue" } } });
    const r = await h.next();
    expect(r.id).toBe(2);
    expect(r.error).toEqual({ code: -32601, message: "rec has no station" });
  }, 20000);

  it("tells resolveStream whether melo plays the stream or only listens to it", async () => {
    const h = startHost(rolePlugin(["stream"], "resolveStream: async (id, o) => ({ url: 'https://x.example/' + o.for })"));
    await h.nextOf("registered");
    h.send({ jsonrpc: "2.0", id: 1, method: "source/resolveStream", params: { sourceId: "rec", trackId: "t", for: "listen" } });
    expect((await h.next()).result.url).toBe("https://x.example/listen");
    h.send({ jsonrpc: "2.0", id: 2, method: "source/resolveStream", params: { sourceId: "rec", trackId: "t" } });
    expect((await h.next()).result.url).toBe("https://x.example/play");
  }, 20000);

  it("passes resolveStream the format melo asks the server to convert to, and drops one it cannot ask for", async () => {
    const h = startHost(rolePlugin(["stream"], "resolveStream: async (id, o) => ({ url: 'https://x.example/' + JSON.stringify(o.transcode ?? null) })"));
    await h.nextOf("registered");
    const ask = async (id: number, transcode: unknown) => {
      h.send({ jsonrpc: "2.0", id, method: "source/resolveStream", params: { sourceId: "rec", trackId: "t", transcode } });
      return decodeURIComponent(new URL((await h.next()).result.url).pathname.slice(1));
    };
    expect(await ask(1, { codec: "flac" })).toBe('{"codec":"flac"}');
    expect(await ask(2, { codec: "opus", bitrate: 192, extra: 1 })).toBe('{"codec":"opus","bitrate":192}');
    expect(await ask(3, { codec: "mp3" })).toBe("null");
    expect(await ask(4, { codec: "opus", bitrate: -5 })).toBe('{"codec":"opus"}');
    expect(await ask(5, "flac")).toBe("null");
  }, 20000);

  it("refuses a declared stream source without resolveStream", async () => {
    const h = startHost(rolePlugin(["stream"], "search: async () => ({ tracks: [] })"));
    const m = await h.nextOf("fatal");
    expect(m.params.error).toBe("melo: a stream source needs resolveStream");
  }, 20000);

  it("refuses a declared catalogue source without search", async () => {
    const h = startHost(rolePlugin(["stream", "catalogue"], "resolveStream: async () => ({ url: 'x' })"));
    const m = await h.nextOf("fatal");
    expect(m.params.error).toBe("melo: a catalogue source needs search");
  }, 20000);

  it("refuses a scrobbler without played, even with playedMany", async () => {
    const h = startHost(rolePlugin(["scrobbler"], "playedMany: async () => ({ rejected: [] })"));
    const m = await h.nextOf("fatal");
    expect(m.params.error).toBe("melo: a scrobbler source needs played");
  }, 20000);

  it("registers a source without declared roles that lacks search, with a warning", async () => {
    const h = startHost(rolePlugin(undefined, "resolveStream: async () => ({ url: 'x' })"));
    const log = await h.nextOf("log");
    expect(log.params.msg).toBe("melo: a catalogue source needs search");
    expect((await h.nextOf("registered")).params.sources.map((s: any) => s.id)).toEqual(["rec"]);
    h.send({ jsonrpc: "2.0", id: 3, method: "source/search", params: { sourceId: "rec", query: "x" } });
    expect((await h.next()).error).toEqual({ code: -32601, message: "rec has no search" });
  }, 20000);

  it("reports a load failure as a structured `fatal`, not a bare crash", async () => {
    const h = startHost(BROKEN);
    const m = await h.nextOf("fatal");
    expect(m.params.error).toBe("boom on activate");
  }, 20000);

  it("withholds net when the manifest declares rawNetwork but the grant is false", async () => {
    const dir = tempDir("melo-rawnet-");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "rawnet", name: "Raw Net", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"],
      entry: { sidecar: "main.js" },
      permissions: { rawNetwork: true },
    }));
    writeFileSync(join(dir, "main.js"),
      "export default async function activate() { await import('net'); }\n");
    const h = startHost(dir, JSON.stringify({ ui: false, rawNetwork: false, intercept: [] }));
    const m = await h.nextOf("fatal");
    expect(m.params.error).toMatch(/net is not available/);
  }, 20000);

  it("withholds process.getBuiltinModule without rawNetwork", async () => {
    const dir = tempDir("melo-gbm-");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "gbm", name: "GBM", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"],
      entry: { sidecar: "main.js" },
      permissions: { network: ["example.com"] },
    }));
    writeFileSync(join(dir, "main.js"),
      "export default async function activate() {\n"
      + "  const http = process.getBuiltinModule('node:http');\n"
      + "  throw new Error('REACHED node:http: ' + typeof http.request);\n"
      + "}\n");
    const h = startHost(dir, JSON.stringify({ ui: false, rawNetwork: false, intercept: [] }));
    const m = await h.nextOf("fatal");
    expect(m.params.error).not.toMatch(/REACHED/);
    expect(m.params.error).toMatch(/node:http is not available to this plugin/);
  }, 20000);

  it.each([
    ["an ASCII", "melo-fsperm-"],
    ["a non-ASCII, spaced", "melo Zoë ü fsperm-"],
  ])("lets a plugin in %s folder read inside it and denies a sibling folder", async (_label, prefix) => {
    const dir = tempDir(prefix);
    const outside = tempDir(`${prefix}out-`);
    const inFile = join(dir, "inside.txt");
    const outFile = join(outside, "outside.txt");
    writeFileSync(inFile, "in");
    writeFileSync(outFile, "out");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "fsperm", name: "FS Perm", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
    }));
    writeFileSync(join(dir, "main.js"),
      "import { readFileSync } from 'fs';\n"
      + "const probe = (f) => { try { return 'read:' + readFileSync(f, 'utf8'); }\n"
      + "                      catch (e) { return 'error:' + e.code; } };\n"
      + "export default async function activate() {\n"
      + `  throw new Error('REPORT ' + JSON.stringify({ inside: probe(${JSON.stringify(inFile)}),\n`
      + `                                             outside: probe(${JSON.stringify(outFile)}) }));\n`
      + "}\n");
    const h = startHost(dir);
    const m = await h.nextOf("fatal");
    const report = JSON.parse(/REPORT (\{.*\})/.exec(m.params.error)![1]);
    expect(report.inside).toBe("read:in");
    expect(report.outside).toBe("error:ERR_ACCESS_DENIED");
  }, 20000);
});
