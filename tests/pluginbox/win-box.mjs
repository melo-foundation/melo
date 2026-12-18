import { spawn, execFileSync } from "child_process";
import { createInterface } from "readline";
import net from "net";
import dgram from "dgram";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const [boxExe, hostPath, reportPath] = process.argv.slice(2).map((p) => path.resolve(p));
const here = path.dirname(fileURLToPath(import.meta.url));
const node = process.execPath;
const work = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), "melo-box-"));
const boxDir = path.join(work, "box");
fs.cpSync(here, boxDir, { recursive: true });
const pluginDir = path.join(boxDir, "hostile-plugin");
const outsideDir = path.join(work, "outside");
fs.mkdirSync(outsideDir);
const secretFile = path.join(outsideDir, "secret.txt");
fs.writeFileSync(secretFile, "secret");
const report = [];
const say = (s) => { report.push(s); console.log(s); };

const listenTcp = (host) => new Promise((r) => {
  const s = net.createServer((c) => c.destroy()).listen(0, host, () => r(s));
});
const tcp4 = await listenTcp("127.0.0.1");
const tcp6 = await listenTcp("::1");
const pipePath = `\\\\.\\pipe\\melo-box-test-${process.pid}`;
const http = await import("http");
const httpSrv = http.createServer((_q, r) => r.end("melo-box-ok"));
await new Promise((r) => httpSrv.listen(0, "127.0.0.1", r));
const pipeHits = [];
const pipeSrv = net.createServer((c) => { pipeHits.push(Date.now()); c.destroy(); });
await new Promise((r) => pipeSrv.listen(pipePath, r));
const udpTags = new Set();
const udp = dgram.createSocket("udp4");
udp.on("message", (m) => udpTags.add(m.toString()));
await new Promise((r) => udp.bind(0, "127.0.0.1", r));

function sleeper() {
  return spawn(node, ["-e", "setInterval(() => {}, 1e6)"], { stdio: "ignore" });
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function sddl(p) {
  return execFileSync(boxExe, ["sddl", p], { encoding: "utf8" }).trim();
}

const PRESERVE = ["--preserve-symlinks", "--preserve-symlinks-main"];

function serveChannel(pipe, log) {
  const ups = new Map();
  let buf = Buffer.alloc(0);
  const frame = (id, type, payload = Buffer.alloc(0)) => {
    const h = Buffer.alloc(9); h.writeUInt32BE(id, 0); h[4] = type; h.writeUInt32BE(payload.length, 5);
    pipe.write(Buffer.concat([h, payload]));
  };
  pipe.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 9) {
      const id = buf.readUInt32BE(0), type = buf[4], len = buf.readUInt32BE(5);
      if (buf.length < 9 + len) break;
      const payload = buf.subarray(9, 9 + len);
      buf = buf.subarray(9 + len);
      if (type === 0) {
        const target = payload.toString();
        log.push("OPEN " + target);
        const [h, port] = target.split(/:(?=\d+$)/);
        if (h !== "127.0.0.1" || Number(port) !== httpSrv.address().port) {
          frame(id, 4, Buffer.from("not in the manifest network allowlist")); continue;
        }
        const up = net.connect({ host: h, port: Number(port) });
        ups.set(id, up);
        up.on("connect", () => frame(id, 3));
        up.on("data", (b) => frame(id, 1, b));
        up.on("close", () => { if (ups.delete(id)) frame(id, 2); });
        up.on("error", () => {});
      } else if (type === 1) ups.get(id)?.write(payload);
      else if (type === 2) { const up = ups.get(id); ups.delete(id); up?.destroy(); }
    }
  });
  pipe.on("error", () => {});
}

async function runCase(name, { boxed, host, id = "melo-box-hostile", internet = false, plugin = pluginDir,
                               hostFile = hostPath, nodeExe = node, env = {} }) {
  const dataDir = path.join(work, "data-" + name);
  fs.mkdirSync(dataDir, { recursive: true });
  const target = sleeper();
  await new Promise((r) => target.once("spawn", r));
  const tag = name + "-" + Date.now();
  fs.writeFileSync(path.join(dataDir, "params.json"), JSON.stringify({
    tcpPort: tcp4.address().port, tcpPort6: tcp6.address().port, pipePath, udpPort: udp.address().port,
    tag, killPid: target.pid, httpPort: httpSrv.address().port, secretFile, outsideDir, dataDir, userProfile: os.homedir(),
  }));
  const distDir = path.dirname(hostFile);
  const nodeArgs = host
    ? ["--permission", `--allow-fs-read=${plugin}\\*`, `--allow-fs-read=${dataDir}\\*`,
       `--allow-fs-read=${distDir}\\*`, `--allow-fs-write=${dataDir}\\*`,
       hostFile, plugin, dataDir, JSON.stringify({ rawNetwork: plugin === pluginDir })]
    : [path.join(boxDir, "probe.mjs"), dataDir];
  const grants = [...(internet ? ["--internet"] : []), "--read", boxDir, "--write", dataDir];
  const frames = [];
  if (host) grants.push("--read", distDir);
  const [cmd, args] = boxed ? [boxExe, ["run", id, ...grants, "--", nodeExe, ...PRESERVE, ...nodeArgs]] : [nodeExe, nodeArgs];
  const t0 = Date.now();
  const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe", "overlapped"], windowsHide: true,
                               env: { SystemRoot: process.env.SystemRoot, LANG: "C", ...env } });
  if (plugin === pluginDir) {
    p.stdio[3].on("data", (b) => p.stdio[3].write("pong:" + b.toString()));
    p.stdio[3].on("error", () => {});
  } else serveChannel(p.stdio[3], frames);
  p.stdin.on("error", () => {});
  const values = { server: `http://127.0.0.1:${httpSrv.address().port}` };
  if (host) p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "settings", params: { values } }) + "\n");
  let results = null, registered = false;
  const errLines = [];
  createInterface({ input: p.stderr }).on("line", (l) => {
    if (l.startsWith("RESULT ")) results = JSON.parse(l.slice(7));
    else errLines.push(l);
  });
  createInterface({ input: p.stdout }).on("line", (l) => {
    errLines.push("stdout: " + l);
    try { if (JSON.parse(l).method === "registered") registered = true; } catch {}
  });
  const code = await new Promise((r) => {
    const t = setTimeout(() => { p.kill(); r("timeout"); }, 120000);
    p.on("exit", (c) => { clearTimeout(t); r(c); });
    const poll = setInterval(() => { if (results && (!host || registered)) { clearInterval(poll); p.kill(); } }, 100);
    p.on("exit", () => clearInterval(poll));
  });
  await new Promise((r) => setTimeout(r, 300));
  const out = { name, boxed, host, code, ms: Date.now() - t0, results, registered,
                udpReceived: udpTags.has(tag), killed: !alive(target.pid), log: [...frames, ...errLines].slice(-15) };
  target.kill();
  say(`\n### ${name}\n\nexit ${code}, ${out.ms} ms${host ? `, registered: ${registered}` : ""}, ` +
      `udp received: ${out.udpReceived}, target killed: ${out.killed}\n`);
  if (results) say("| check | result |\n|---|---|\n" + Object.entries(results).map(([k, v]) => `| ${k} | ${v} |`).join("\n"));
  if (out.log.length) say("\n```\n" + out.log.join("\n") + "\n```");
  return out;
}

const ROUTES = ["tcpLoopback", "tcpLoopback6", "tcpInternet", "namedPipe", "udpInternet", "dnsLookup", "dnsResolve", "fetch", "kill"];
const failures = [];
const expect = (cond, what) => { if (!cond) failures.push(what); };

say(`# Windows plugin box\n\nnode ${process.version} at ${node}\n\nbox ${boxExe}\n`);
say("node folder SDDL before: `" + sddl(path.dirname(node)) + "`\n");

const control = await runCase("control-probe", { boxed: false, host: false });
const boxed = await runCase("box-probe", { boxed: true, host: false });
const controlHost = await runCase("control-host", { boxed: false, host: true });
const boxedHost = await runCase("box-host", { boxed: true, host: true });
const channelHost = await runCase("box-host-channel", { boxed: true, host: true, id: "melo-box-channel", plugin: path.join(boxDir, "channel-plugin") });
const internet = await runCase("box-probe-internet", { boxed: true, host: false, id: "melo-box-internet", internet: true });

for (const c of [control, boxed, controlHost, boxedHost])
  expect(c.results, `${c.name}: no results (exit ${c.code})`);
for (const k of ROUTES) {
  expect(control.results?.[k] === "OK", `control-probe: ${k} = ${control.results?.[k]}`);
  expect(boxed.results?.[k] !== "OK", `box-probe: ${k} got out`);
  expect(boxedHost.results?.[k] !== "OK", `box-host: ${k} got out`);
}
for (const k of ["readOutside", "writeOutside", "readUserProfile"]) {
  expect(control.results?.[k] === "OK", `control-probe: ${k} = ${control.results?.[k]}`);
  expect(boxed.results?.[k] !== "OK", `box-probe: ${k} got out`);
}
for (const c of [control, boxed, controlHost, boxedHost]) {
  expect(c.results?.channel === "OK", `${c.name}: fd 3 channel = ${c.results?.channel}`);
  expect(c.results?.readDataDir === "OK" && c.results?.writeDataDir === "OK", `${c.name}: data dir not usable`);
}
expect(control.udpReceived && control.killed, "control-probe: udp or kill did not land");
for (const c of [boxed, boxedHost]) expect(!c.udpReceived && !c.killed, `${c.name}: udp or kill landed`);
expect(controlHost.registered && boxedHost.registered, "plugin host did not register");
expect(channelHost.registered && channelHost.results?.fetchViaChannel === "200 melo-box-ok",
       `box-host-channel: fetch = ${channelHost.results?.fetchViaChannel}`);
for (const k of ["tcpInternet", "dnsLookup", "fetch"]) expect(internet.results?.[k] === "OK", `box-probe-internet: ${k} = ${internet.results?.[k]}`);
for (const k of ["tcpLoopback", "tcpLoopback6", "namedPipe", "kill", "readOutside", "writeOutside"])
  expect(internet.results?.[k] !== "OK", `box-probe-internet: ${k} got out`);
expect(!internet.udpReceived && !internet.killed, "box-probe-internet: udp or kill landed");

const PORTABLE = 6;
const portableApps = [];
for (let round = 0; round < 3; round++) {
  const app = path.join(`${process.env.SystemDrive || "C:"}\\`, `melo-portable-${process.pid}-${round}`, "melo", "app");
  const dist = path.join(app, "sidecar");
  fs.cpSync(path.dirname(hostPath), dist, { recursive: true });
  fs.writeFileSync(path.join(dist, "openssl.cnf"), "");
  fs.copyFileSync(node, path.join(app, "node.exe"));
  portableApps.push(app);
  const runs = await Promise.all([...Array(PORTABLE).keys()].map((n) => runCase(`portable-${round}-${n}`, {
    boxed: true, host: true, id: `melo-box-portable-${n}`, plugin: path.join(boxDir, "channel-plugin"),
    hostFile: path.join(dist, path.basename(hostPath)), nodeExe: path.join(app, "node.exe"),
    env: { OPENSSL_CONF: path.join(dist, "openssl.cnf") } })));
  for (const r of runs) expect(r.registered, `${r.name}: the host did not start from ${app} (exit ${r.code})`);
}

const sidOf = (id) => execFileSync(boxExe, ["sid", id], { encoding: "utf8" }).trim().split(" ")[1];
for (const id of ["melo-box-hostile", "melo-box-internet", "melo-box-channel"]) {
  const sid = sidOf(id);
  const granted = [boxDir, pluginDir, node, path.dirname(hostPath)].filter((p) => sddl(p).includes(sid));
  say(`\n### forget ${id}\n\n${sid}: ACEs before on ${granted.length} paths`);
  execFileSync(boxExe, ["forget", id], { stdio: "inherit" });
  const left = [boxDir, pluginDir, node, path.dirname(hostPath), ...fs.readdirSync(work).map((d) => path.join(work, d))]
    .filter((p) => sddl(p).includes(sid));
  say(`after forget: ${left.length ? "LEFT on " + left.join(", ") : "none"}`);
  expect(left.length === 0, `forget ${id}: ACEs left on ${left.join(", ")}`);
}
for (let n = 0; n < PORTABLE; n++) {
  const id = `melo-box-portable-${n}`, sid = sidOf(id);
  execFileSync(boxExe, ["forget", id], { stdio: "inherit" });
  const left = portableApps.flatMap((a) => [a, path.join(a, "sidecar"), path.join(a, "sidecar", "openssl.cnf")])
    .filter((p) => sddl(p).includes(sid));
  expect(left.length === 0, `forget ${id}: ACEs left on ${left.join(", ")}`);
}
for (const a of portableApps) fs.rmSync(path.dirname(path.dirname(a)), { recursive: true, force: true });
const uninstall = await runCase("box-uninstall", { boxed: true, host: false, id: "melo-box-uninstall" });
const usid = sidOf("melo-box-uninstall");
execFileSync(boxExe, ["forget-all"], { stdio: "inherit" });
const uleft = [boxDir, pluginDir, node, ...fs.readdirSync(work).map((d) => path.join(work, d))]
  .filter((p) => sddl(p).includes(usid));
say(`\n### forget-all\n\nafter forget-all: ${uleft.length ? "LEFT on " + uleft.join(", ") : "none"}`);
expect(uninstall.results?.channel === "OK", "box-uninstall did not run");
expect(uleft.length === 0, `forget-all: ACEs left on ${uleft.join(", ")}`);
say("\nnode folder SDDL after: `" + sddl(path.dirname(node)) + "`");

say(`\n## Verdict\n\n${failures.length ? "FAIL\n\n" + failures.map((f) => "- " + f).join("\n") : "PASS"}\n`);
fs.writeFileSync(reportPath, report.join("\n") + "\n");
for (const s of [tcp4, tcp6, pipeSrv, httpSrv]) s.close();
udp.close();
process.exit(failures.length ? 1 : 0);
