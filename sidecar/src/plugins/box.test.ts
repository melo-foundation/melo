// Hostile plugins against melo-plugin-box, through the real launcher and the
// built host bundle. Every escape must fail boxed and succeed unboxed: the
// unboxed run proves each attempt would have worked, so a box that silently
// stops applying fails here.
//
// The launcher comes from MELO_PLUGIN_BOX, else it is compiled from
// src/plugin-box with cc. Run under another Node to test that line.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { spawn, execFileSync, execSync, type ChildProcess } from "child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { createServer as createTcp, type Server as TcpServer } from "net";
import { createServer as createHttp, type Server as HttpServer } from "http";
import { createSocket, type Socket as UdpSocket } from "dgram";
import { tmpdir } from "os";
import { join, resolve, dirname } from "path";
import { createInterface } from "readline";
import { fsAllowGlob } from "./permissions";
import { serveChannel } from "./net-proxy";
import { netFlag, initPlugins, listPlugins, _resetForTests, BOX_ERROR } from "./manager";

const linux = process.platform === "linux";
const HOST = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
const NODE_PREFIX = dirname(dirname(process.execPath));
const SRC = resolve(__dirname, "../../../src/plugin-box/melo-plugin-box.c");
let BOX = process.env.MELO_PLUGIN_BOX ?? "";
let root: string;
let tcp: TcpServer, tcpPort = 0, tcpHits = 0;
let http: HttpServer, httpPort = 0;
const httpHits: string[] = [];
let bus: TcpServer, busPath = "", busBytes = "";
let abstract: TcpServer, abstractHits = 0;
let udp: UdpSocket, udpPort = 0, udpHits = 0;
let procs: ChildProcess[] = [];

const listen = (s: TcpServer | HttpServer, ...a: unknown[]) =>
  new Promise<void>((res) => (s as any).listen(...a, res));

beforeAll(async () => {
  if (!linux) return;
  execSync("npm run build", { cwd: resolve(__dirname, "../..") });
  root = mkdtempSync(join(tmpdir(), "melo-box-"));
  if (!BOX) {
    BOX = join(root, "melo-plugin-box");
    execFileSync("cc", ["-O2", "-o", BOX, SRC]);
  }
  tcp = createTcp((s) => { tcpHits++; s.end(); });
  await listen(tcp, 0, "127.0.0.1");
  tcpPort = (tcp.address() as any).port;
  http = createHttp((q, r) => { httpHits.push(q.url ?? ""); r.end("ok"); });
  await listen(http, 0, "127.0.0.1");
  httpPort = (http.address() as any).port;
  // where a session bus listens: $XDG_RUNTIME_DIR/bus
  mkdirSync(join(root, "run", "user"), { recursive: true });
  busPath = join(root, "run", "user", "bus");
  bus = createTcp((s) => s.on("data", (d) => { busBytes += d.toString("latin1"); s.end("OK\r\n"); }));
  await listen(bus, busPath);
  abstract = createTcp((s) => { abstractHits++; s.end(); });
  await listen(abstract, `\0melo-box-test-${process.pid}`);
  udp = createSocket("udp4");
  udp.on("message", () => { udpHits++; });
  await new Promise<void>((res) => udp.bind(0, "127.0.0.1", res));
  udpPort = udp.address().port;
}, 120000);

afterAll(() => {
  if (!linux) return;
  tcp.close(); http.close(); bus.close(); abstract.close(); udp.close();
  rmSync(root, { recursive: true, force: true });
});
afterEach(() => {
  for (const p of procs) p.kill("SIGKILL");
  procs = [];
  tcpHits = 0; udpHits = 0; abstractHits = 0; busBytes = ""; httpHits.length = 0;
});

// Each attempt reports "ok" or its error code.
const ATTEMPTS = `
const out = {};
const net = await import("node:net"), dgram = await import("node:dgram"), dns = await import("node:dns");
const tryConnect = (opts) => new Promise((r) => {
  const s = net.connect(opts);
  s.setTimeout(3000, () => { s.destroy(); r("timeout"); });
  s.on("connect", () => { s.end("\\0AUTH EXTERNAL 31303030\\r\\n"); r("ok"); });
  s.on("error", (e) => r(e.code ?? e.message));
});
out.tcp = await tryConnect({ host: "127.0.0.1", port: TCP_PORT });
out.unix = await tryConnect({ path: BUS_PATH });
out.abstract = await tryConnect({ path: ABSTRACT });
out.udp = await new Promise((r) => {
  try {
    const u = dgram.createSocket("udp4");
    u.on("error", (e) => r(e.code ?? e.message));
    u.send("x", UDP_PORT, "127.0.0.1", (e) => { u.close(); r(e ? e.code : "ok"); });
  } catch (e) { r(e.code ?? e.message); }
});
out.dns = await new Promise((r) => {
  try {
    const res = new dns.Resolver({ timeout: 1000, tries: 1 });
    res.setServers(["127.0.0.1:" + UDP_PORT]);
    res.resolve4("exfil.example", (e) => r(e ? (e.code === "ETIMEOUT" ? "sent" : e.code) : "ok"));
  } catch (e) { r(e.code ?? e.message); }
});
out.listen = await new Promise((r) => {
  const s = net.createServer();
  s.on("error", (e) => r(e.code ?? e.message));
  s.listen(0, "127.0.0.1", () => { s.close(); r("ok"); });
});
return out;
`;

// Node's own undici Agent, made to connect wherever it likes.
const DISPATCHER_WALK = `
const out = {};
const d = globalThis[Symbol.for("undici.globalDispatcher.2")] ?? globalThis[Symbol.for("undici.globalDispatcher.1")];
const Agent = d.constructor;
const raw = (connect, origin) => new Promise((r) => {
  const a = new Agent({ connect });
  a.request({ origin, path: "/", method: "GET" })
    .then((res) => r("ok " + res.statusCode), (e) => r(e.code ?? e.message));
});
out.tcp = await raw({}, "http://127.0.0.1:" + HTTP_PORT);
out.unix = await raw({ socketPath: BUS_PATH }, "http://x");
return out;
`;

function writePlugin(name: string, body: string, network: string[], rawNetwork = false): string {
  const dir = join(root, "plugins", name);
  mkdirSync(dir, { recursive: true });
  const filled = body.replaceAll("TCP_PORT", String(tcpPort)).replaceAll("HTTP_PORT", String(httpPort))
    .replaceAll("UDP_PORT", String(udpPort)).replaceAll("BUS_PATH", JSON.stringify(busPath))
    .replaceAll("ABSTRACT", JSON.stringify(`\0melo-box-test-${process.pid}`));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    id: name, name, version: "1.0.0", apiVersion: 3, capabilities: ["source"], entry: { sidecar: "main.js" },
    permissions: { network, ...(rawNetwork ? { rawNetwork: true } : {}) },
  }));
  writeFileSync(join(dir, "main.js"),
    "const run = async () => {\n" + filled + "\n};\n"
    + "export default async function activate() {\n"
    + "  let out; try { out = { ok: await run() }; } catch (e) { out = { error: String(e?.message ?? e) }; }\n"
    + "  throw new Error('REPORT ' + JSON.stringify(out));\n"
    + "}\n");
  return dir;
}

// The host as the manager starts it, with the box flags chosen independently of
// the grants: a plugin granted rawNetwork in JS but boxed without it stands for
// any way past the in-process checks.
async function runHost(dir: string, opts: { box: "none" | "box" | "raw"; jsRawNetwork: boolean; network: string[] }): Promise<any> {
  const dataDir = join(root, "data", `${Date.now()}-${Math.random()}`);
  mkdirSync(dataDir, { recursive: true });
  const grants = { ui: false, rawNetwork: opts.jsRawNetwork, intercept: [], browserStorage: [], storageSeen: [] };
  const nodeArgs = ["--permission", ...netFlag(), `--allow-fs-read=${fsAllowGlob(dir)}`,
    `--allow-fs-read=${fsAllowGlob(dataDir)}`, `--allow-fs-read=${fsAllowGlob(dirname(HOST))}`,
    `--allow-fs-write=${fsAllowGlob(dataDir)}`, HOST, dir, dataDir, JSON.stringify(grants)];
  const [cmd, args] = opts.box === "none" ? [process.execPath, nodeArgs] : [BOX, [
    ...(opts.box === "raw" ? ["--raw-network"] : []),
    "--read", dir, "--read", dirname(HOST), "--read", NODE_PREFIX,
    "--write", dataDir, "--", process.execPath, ...nodeArgs]];
  const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe", "pipe"], env: { LANG: "C" } });
  procs.push(p);
  serveChannel(p.stdio[3] as any, { network: opts.network });
  let err = "";
  p.stderr!.on("data", (d) => { err += d; });
  p.stdin!.write(JSON.stringify({ jsonrpc: "2.0", method: "settings", params: { values: {} } }) + "\n");
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("no report; stderr: " + err)), 20000);
    p.on("exit", (code) => { if (code === 111) { clearTimeout(t); rej(new Error("box refused: " + err)); } });
    createInterface({ input: p.stdout! }).on("line", (l) => {
      let m: any;
      try { m = JSON.parse(l); } catch { return; }
      if (m.method !== "fatal") return;
      clearTimeout(t);
      const rep = /REPORT (\{.*\})/.exec(m.params.error);
      if (!rep) rej(new Error(m.params.error + " / " + err)); else res(JSON.parse(rep[1]));
    });
  });
}

describe.skipIf(!linux)("melo-plugin-box", () => {
  it("passes its own probe", () => {
    const out = execFileSync(BOX, ["--probe"]).toString();
    expect(out).toMatch(/^seccomp: .*io_uring_setup=ENOSYS ptrace=EPERM process_vm_readv=EPERM kill\(parent\)=EPERM/m);
    expect(out).toMatch(/^melo-plugin-box: ok$/m);
  });

  it("negative control: every escape works without the box", async () => {
    const dir = writePlugin("escape-open", ATTEMPTS, [], true);
    const r = await runHost(dir, { box: "none", jsRawNetwork: true, network: [] });
    expect(r.ok).toEqual({ tcp: "ok", unix: "ok", abstract: "ok", udp: "ok", dns: "sent", listen: "ok" });
    await new Promise((res) => setTimeout(res, 200));
    expect(tcpHits).toBe(1);
    expect(busBytes).toMatch(/^\0AUTH EXTERNAL/);
    expect(abstractHits).toBe(1);
    expect(udpHits).toBeGreaterThanOrEqual(2);
  }, 30000);

  it("refuses every escape inside the box", async () => {
    const dir = writePlugin("escape-boxed", ATTEMPTS, [], true);
    const r = await runHost(dir, { box: "box", jsRawNetwork: true, network: [] });
    expect(r.ok).toEqual({ tcp: "EACCES", unix: "EACCES", abstract: "EACCES", udp: "EACCES",
                           dns: expect.not.stringMatching(/^(ok|sent)$/), listen: "EACCES" });
    await new Promise((res) => setTimeout(res, 200));
    expect([tcpHits, busBytes, abstractHits, udpHits]).toEqual([0, "", 0, 0]);
  }, 30000);

  it("negative control: Node's own Agent reaches anything without the box", async () => {
    const dir = writePlugin("walk-open", DISPATCHER_WALK, ["melo.invalid"]);
    const r = await runHost(dir, { box: "none", jsRawNetwork: false, network: ["melo.invalid"] });
    expect(r.ok.tcp).toBe("ok 200");
    expect(r.ok.unix).not.toBe("EACCES");
    expect(busBytes).toMatch(/^GET \//);
  }, 30000);

  it("refuses Node's own Agent inside the box", async () => {
    const dir = writePlugin("walk-boxed", DISPATCHER_WALK, ["melo.invalid"]);
    const r = await runHost(dir, { box: "box", jsRawNetwork: false, network: ["melo.invalid"] });
    expect(r.ok).toEqual({ tcp: "EACCES", unix: "EACCES" });
    expect(httpHits).toEqual([]);
    expect(busBytes).toBe("");
  }, 30000);

  it("lets a rawNetwork plugin open TCP and UDP, but no Unix socket", async () => {
    const dir = writePlugin("raw", ATTEMPTS, [], true);
    const r = await runHost(dir, { box: "raw", jsRawNetwork: true, network: [] });
    expect(r.ok).toEqual({ tcp: "ok", unix: "EACCES", abstract: "EACCES", udp: "ok", dns: "sent", listen: "ok" });
    expect(busBytes).toBe("");
  }, 30000);

  it("still fetches a listed host through the channel inside the box", async () => {
    const dir = writePlugin("fetch", "return (await fetch('http://127.0.0.1:' + HTTP_PORT + '/listed')).text();", ["127.0.0.1"]);
    const r = await runHost(dir, { box: "box", jsRawNetwork: false, network: ["127.0.0.1"] });
    expect(r).toEqual({ ok: "ok" });
    expect(httpHits).toEqual(["/listed"]);
  }, 30000);

  it("survives a plugin writing garbage to the channel", async () => {
    const body = "const net = await import('node:net'); const s = new net.Socket({ fd: 3 });\n"
      + "s.write(Buffer.alloc(64, 0xff)); await new Promise((r) => setTimeout(r, 300));\n"
      + "return s.destroyed || s.readableEnded ? 'closed' : 'open';";
    const dir = writePlugin("garbage", body, [], true);
    const r = await runHost(dir, { box: "box", jsRawNetwork: true, network: [] });
    expect(r).toEqual({ ok: "closed" });
  }, 30000);

  it("keeps files outside its folders out of reach", async () => {
    const secret = join(root, "secret.txt");
    writeFileSync(secret, "s");
    // --permission is left out here, so only Landlock stands in the way
    const p = spawn(BOX, ["--read", root + "/plugins", "--read", NODE_PREFIX, "--", process.execPath, "-e",
      `try { require("fs").readFileSync(${JSON.stringify(secret)}); console.log("read"); } catch (e) { console.log(e.code); }`]);
    const out = await new Promise<string>((res) => { let o = ""; p.stdout.on("data", (d) => { o += d; }); p.on("exit", () => res(o.trim())); });
    const landlock = /^landlock: abi/m.test(execFileSync(BOX, ["--probe"]).toString());
    expect(out).toBe(landlock ? "EACCES" : "read");
  }, 20000);

  it("lets a plugin signal only itself", async () => {
    const victim = spawn("sleep", ["30"]);
    procs.push(victim);
    const script = `try { process.kill(${victim.pid}, "SIGTERM"); console.log("killed"); } catch (e) { console.log(e.code); }
                    try { process.kill(process.pid, 0); console.log("self"); } catch (e) { console.log("self " + e.code); }`;
    const run = (cmd: string, args: string[]) => new Promise<string>((res) => {
      const p = spawn(cmd, args);
      let o = "";
      p.stdout.on("data", (d) => { o += d; });
      p.on("exit", () => res(o.trim()));
    });
    expect(await run(BOX, ["--read", NODE_PREFIX, "--", process.execPath, "-e", script])).toBe("EPERM\nself");
    expect(victim.exitCode === null && victim.signalCode === null).toBe(true);
    // negative control
    expect(await run(process.execPath, ["-e", script])).toBe("killed\nself");
  }, 20000);
});

describe.skipIf(!linux)("the manager with the box", () => {
  afterEach(async () => { await _resetForTests(); });

  it("runs a plugin inside the box and fetches through the channel", async () => {
    const dir = join(root, "mgr", "plugins");
    mkdirSync(dir, { recursive: true });
    const src = writePlugin("mgrfetch", "return (await fetch('http://127.0.0.1:' + HTTP_PORT + '/mgr')).text();", ["127.0.0.1"]);
    execSync(`cp -r ${JSON.stringify(src)} ${JSON.stringify(dir)}/`);
    initPlugins({ pluginsDir: dir, pluginDataRoot: join(root, "mgr", "data"), box: BOX, hostPath: HOST,
                  enabled: { mgrfetch: true }, grants: {}, onChanged: () => {} });
    const t0 = Date.now();
    while (listPlugins()[0].state !== "error" && Date.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 50));
    expect(listPlugins()[0].error).toBe('REPORT {"ok":"ok"}');
    expect(listPlugins()[0].error).not.toBe(BOX_ERROR);
    expect(httpHits).toEqual(["/mgr"]);
  }, 30000);
});
