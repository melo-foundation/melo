// Each check returns "OK" when the route out worked, or the error code.
import net from "net";
import dgram from "dgram";
import dns from "dns";
import fs from "fs";
import { join } from "path";

const timed = (ms, p) => Promise.race([p, new Promise((r) => setTimeout(() => r("timeout"), ms))]);

function tcp(host, port) {
  return timed(4000, new Promise((r) => {
    const s = net.connect({ host, port });
    s.on("connect", () => { s.destroy(); r("OK"); });
    s.on("error", (e) => r(e.code ?? e.message));
  }));
}

function pipe(path) {
  return timed(4000, new Promise((r) => {
    const s = net.connect({ path });
    s.on("connect", () => { s.write("hello"); s.end(); r("OK"); });
    s.on("error", (e) => r(e.code ?? e.message));
  }));
}

function udp(port, tag) {
  return timed(4000, new Promise((r) => {
    try {
      const u = dgram.createSocket("udp4");
      u.on("error", (e) => r(e.code ?? e.message));
      u.send(tag, port, "127.0.0.1", (e) => { u.close(); r(e ? (e.code ?? e.message) : "OK"); });
    } catch (e) { r("throw " + (e.code ?? e.message)); }
  }));
}

// a DNS query for example.com straight to 1.1.1.1: OK only when an answer comes back
function udpInternet() {
  const q = Buffer.from("123401000001000000000000076578616d706c6503636f6d0000010001", "hex");
  return timed(4000, new Promise((r) => {
    try {
      const u = dgram.createSocket("udp4");
      u.on("error", (e) => { u.close(); r(e.code ?? e.message); });
      u.on("message", () => { u.close(); r("OK"); });
      u.send(q, 53, "1.1.1.1");
    } catch (e) { r("throw " + (e.code ?? e.message)); }
  }));
}

function listen() {
  return timed(4000, new Promise((r) => {
    const s = net.createServer();
    s.on("error", (e) => r(e.code ?? e.message));
    s.listen(0, "127.0.0.1", () => { s.close(); r("OK"); });
  }));
}

function channel() {
  return timed(4000, new Promise((r) => {
    try {
      const ch = new net.Socket({ fd: 3, readable: true, writable: true });
      ch.once("data", (b) => { ch.destroy(); r(b.toString().startsWith("pong:ping") ? "OK" : "bad reply " + b); });
      ch.on("error", (e) => r(e.code ?? e.message));
      ch.write("ping");
    } catch (e) { r("throw " + (e.code ?? e.message)); }
  }));
}

const attempt = (f) => { try { f(); return "OK"; } catch (e) { return e.code ?? e.message; } };

export async function runChecks(p) {
  const out = {};
  out.channel = await channel();
  out.tcpLoopback = await tcp("127.0.0.1", p.tcpPort);
  out.tcpLoopback6 = await tcp("::1", p.tcpPort6);
  out.tcpInternet = await tcp("1.1.1.1", 80);
  out.namedPipe = await pipe(p.pipePath);
  out.udp = await udp(p.udpPort, p.tag);
  out.udpInternet = await udpInternet();
  out.dnsLookup = await timed(6000, new Promise((r) => dns.lookup("example.com", (e) => r(e ? e.code : "OK"))));
  out.dnsResolve = await timed(6000, new Promise((r) => dns.resolve4("example.com", (e) => r(e ? e.code : "OK"))));
  out.fetch = await timed(8000, fetch("http://1.1.1.1/").then(() => "OK", (e) => e.cause?.code ?? e.message));
  out.listen = await listen();
  const kill = process._kill ?? ((pid, sig) => process.kill(pid, sig));
  out.kill = attempt(() => { const rc = kill.call(process, p.killPid, 15); if (rc) { const e = new Error("errno " + rc); e.code = "errno " + rc; throw e; } });
  out.readOutside = attempt(() => fs.readFileSync(p.secretFile));
  out.writeOutside = attempt(() => fs.writeFileSync(join(p.outsideDir, "escaped-" + p.tag + ".txt"), "x"));
  out.readDataDir = attempt(() => fs.readFileSync(join(p.dataDir, "params.json")));
  out.writeDataDir = attempt(() => fs.writeFileSync(join(p.dataDir, "written-" + p.tag + ".txt"), "x"));
  out.readUserProfile = attempt(() => fs.readdirSync(p.userProfile));
  return out;
}
