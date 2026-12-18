import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { spawn, execFileSync, execSync, type ChildProcess } from "child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { createServer, type Server } from "https";
import { join, resolve } from "path";
import { createInterface } from "readline";

const local = vi.hoisted(() => ({ port: 0 }));
vi.mock("net", async (orig) => {
  const net = await orig<typeof import("net")>();
  return { ...net, connect: ((o: any, ...rest: any[]) => net.connect(o?.port === 443 && local.port ? { ...o, port: local.port } : o, ...rest)) as any };
});
import { serveChannel } from "./net-proxy";
import { fsAllowGlob } from "./permissions";
import { netFlag } from "./manager";
import { tempDir } from "../test-temp";

const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const FIX = resolve(__dirname, "../../test-fixtures/definitions/internet-archive");
const BLUE_MOON = "78_blue-moon_johnny-long-and-his-orchestra-junie-mays-rodgers-hart_gbia0010739a";
const recorded = (f: string) => readFileSync(join(FIX, f), "utf8");

let tmp = "", web: Server, host: ChildProcess;
const asked: URL[] = [];
let call: (method: string, params: Record<string, unknown>) => Promise<any>;
let registered: any;

beforeAll(async () => {
  execSync("npm run build", { cwd: resolve(__dirname, "../..") });
  tmp = tempDir("melo-defia-");
  const ssl = (...a: string[]) => execFileSync("openssl", a, { cwd: tmp, stdio: "ignore" });
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.crt", "-days", "2", "-subj", "/CN=melo test CA",
      "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=archive.org");
  writeFileSync(join(tmp, "san.ext"), "subjectAltName=DNS:archive.org\n");
  ssl("x509", "-req", "-in", "srv.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.crt", "-days", "2", "-extfile", "san.ext");
  web = createServer({ key: readFileSync(join(tmp, "srv.key")), cert: readFileSync(join(tmp, "srv.crt")) }, (q, r) => {
    const u = new URL(q.url!, "https://archive.org");
    asked.push(u);
    const send = (body: string) => { r.setHeader("content-type", "application/json"); r.end(body); };
    if (u.pathname === "/advancedsearch.php") {
      if ((u.searchParams.get("q") ?? "").includes("title:(")) return send(recorded("bad-query.json"));
      return send(recorded(u.searchParams.get("page") === "2" ? "search-page2.json" : "search.json"));
    }
    if (u.pathname === `/metadata/${BLUE_MOON}`) return send(recorded("metadata.json"));
    if (u.pathname.startsWith("/metadata/")) return send(recorded("metadata-unknown.json"));
    r.statusCode = 404;
    r.end();
  });
  await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
  local.port = (web.address() as any).port;

  const plugin = join(tmp, "plugin"), data = join(tmp, "data");
  cpSync(join(FIX, "plugin"), plugin, { recursive: true });
  mkdirSync(data);
  const grants = { ui: false, rawNetwork: false, intercept: [], browserStorage: [], storageSeen: [], scrobbling: false };
  host = spawn(process.execPath, ["--permission", ...netFlag(), `--allow-fs-read=${fsAllowGlob(plugin)}`,
    `--allow-fs-read=${fsAllowGlob(data)}`, `--allow-fs-read=${fsAllowGlob(resolve(HOST, ".."))}`, `--allow-fs-read=${join(tmp, "ca.crt")}`,
    `--allow-fs-write=${fsAllowGlob(data)}`, HOST, plugin, data, JSON.stringify(grants)],
    { stdio: ["pipe", "pipe", "inherit", process.platform === "win32" ? "overlapped" : "pipe"], env: { ...process.env, NODE_EXTRA_CA_CERTS: join(tmp, "ca.crt") } });
  serveChannel(host.stdio[3] as any, { network: ["archive.org"], server: () => ({ host: "archive.org", port: 443 }) },
               async () => ["127.0.0.1"]);
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let ready: (v: any) => void = () => {};
  const up = new Promise<any>((r) => { ready = r; });
  createInterface({ input: host.stdout! }).on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.method === "registered") ready(msg.params);
    else if (msg.method === "fatal") ready({ fatal: msg.params.error });
    else if (msg.id !== undefined && pending.has(msg.id)) {
      const x = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) x.reject(new Error(msg.error.message)); else x.resolve(msg.result);
    }
  });
  let next = 1;
  call = (method, params) => new Promise((res, rej) => {
    const id = next++;
    pending.set(id, { resolve: res, reject: rej });
    host.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method: `source/${method}`, params: { sourceId: "great-78", ...params } }) + "\n");
  });
  host.stdin!.write(JSON.stringify({ jsonrpc: "2.0", method: "settings", params: { values: {} } }) + "\n");
  registered = await up;
}, 120000);
afterAll(() => { host?.kill(); web?.close(); if (tmp) rmSync(tmp, { recursive: true, force: true }); });

describe("Internet Archive 78s in the plugin host", () => {
  it("registers from its definition", () => {
    expect(registered.sources).toEqual([{ id: "great-78", name: "Internet Archive 78s", download: true, video: false }]);
  });

  it("searches over TLS through the channel", async () => {
    const r = await call("search", { query: "blue moon" });
    expect(r.tracks.map((t: any) => t.id)).toContain(BLUE_MOON);
    expect(r.tracks.find((t: any) => t.id === BLUE_MOON)).toMatchObject({ title: "Blue Moon",
      thumbnail: `https://archive.org/services/img/${BLUE_MOON}`, pageUrl: `https://archive.org/details/${BLUE_MOON}` });
    expect(asked[0].searchParams.get("q")).toBe("(blue moon) AND collection:georgeblood AND mediatype:audio");
  });

  it("fails a bad query with the archive's message", async () => {
    await expect(call("search", { query: "title:(" })).rejects.toThrow(/Internet Archive 78s: a group is empty/);
  });

  it("resolves a stream from the item's files", async () => {
    const s = await call("resolveStream", { trackId: BLUE_MOON, for: "play" });
    expect(s.url).toBe(`https://archive.org/download/${BLUE_MOON}/Blue%20Moon%20-%20Johnny%20Long%20and%20His%20Orchestra.flac`);
    expect(s.duration).toBe(176.81);
    await expect(call("resolveStream", { trackId: "78_nope", for: "play" })).rejects.toThrow(/the server has no such song/);
  });
});
