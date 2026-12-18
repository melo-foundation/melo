import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { createServer, type Server } from "http";
import { execSync } from "child_process";
import { mkdirSync, writeFileSync, rmSync } from "fs";
import { join, resolve } from "path";
import { createServer as createTcpServer, type Server as TcpServer } from "net";
import { duplexPair } from "stream";
import { serveChannel, isPrivateAddress, isCloudMetadataAddress, onConnectTime, type Lookup, type ProxyRoute } from "./net-proxy";
import { ChannelClient, CLOSE, DATA, FAIL, FrameReader, INITIAL_WINDOW, MAX_PAYLOAD, MAX_STREAMS, OK, OPEN,
         TunnelStream, formatTarget, frame, parseTarget } from "./channel";
import { initPlugins, listPlugins, _resetForTests } from "./manager";
import { tempDir } from "../test-temp";

let server: Server, port = 0;
let hold: TcpServer, holdPort = 0, bigSrv: TcpServer, bigPort = 0, echo: TcpServer, echoPort = 0;
const BIG = Buffer.alloc(2 * 1024 * 1024 + 123).map((_, i) => (i * 7) & 255);
const hits: string[] = [];
const listen = async (s: TcpServer | Server) => {
  await new Promise<void>((res) => s.listen(0, "127.0.0.1", res));
  return (s.address() as any).port as number;
};
beforeAll(async () => {
  execSync("npm run build", { cwd: resolve(__dirname, "../..") });
  server = createServer((q, r) => { hits.push(q.url ?? ""); r.end("ok"); });
  port = await listen(server);
  hold = createTcpServer((s) => s.on("error", () => {}));
  holdPort = await listen(hold);
  bigSrv = createTcpServer((s) => { s.on("error", () => {}); s.once("data", () => s.end(BIG)); });
  bigPort = await listen(bigSrv);
  echo = createTcpServer((s) => { s.on("error", () => {}); s.pipe(s); });
  echoPort = await listen(echo);
}, 120000);
afterAll(() => { server.close(); hold.close(); bigSrv.close(); echo.close(); });
afterEach(() => { hits.length = 0; });

describe("isPrivateAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1",
           "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1",
           "::ffff:7f00:1", "64:ff9b::10.0.0.1", "not an ip",
           "0::1", "0:0:0:0:0:0:0:1", "0000:0000::0001", "0::", "0:0:0:0:0:0:0:0", "::0:1", "0:0::0:0:1",
           "FE80::1", "fe80:0::1%eth0", "fec0::1", "fc00::1", "FD12:3456::1", "ff02::1",
           "::127.0.0.1", "0:0:0:0:0:ffff:192.168.1.1", "64:ff9b::a9fe:a9fe", "64:ff9b:1::1",
           "2002:c0a8:0101::1", "2002:7f00:1::", "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:db8::1",
           "1:2:3:4:5:6:7", "1::2::3", "::g"])
    ("%s is private", (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::6810:84e5", "::ffff:8.8.8.8",
           "2002:0808:0808::1", "64:ff9b::8.8.8.8", "2a00:1450:4001::200e"])
    ("%s is public", (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

const local = (p: () => number): ProxyRoute => ({ network: [], server: () => ({ host: "127.0.0.1", port: p() }) });

function pair(route: ProxyRoute, lookup: Lookup = async () => ["93.184.216.34"]) {
  const [a, b] = duplexPair();
  const close = serveChannel(b, route, lookup);
  return { client: new ChannelClient(a), raw: a, close };
}
const open = (c: ChannelClient, host: string, p: number) =>
  new Promise<TunnelStream>((res, rej) => c.open(host, p, (e, s) => (e ? rej(e) : res(s!))));
function get(s: TunnelStream, path = "/through"): Promise<string> {
  return new Promise((res) => {
    let body = "";
    s.on("data", (d) => { body += d; });
    s.on("end", () => res(body));
    s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  });
}

describe("channel frames", () => {
  it("reads frames split byte by byte and merged", () => {
    const got: [number, number, string][] = [];
    const r = new FrameReader((id, t, p) => got.push([id, t, p.toString()]), () => { throw new Error("bad"); });
    const all = Buffer.concat([frame(1, OPEN, Buffer.from("a.com:443")), frame(7, DATA, Buffer.from("xyz")), frame(7, CLOSE)]);
    for (const b of all) r.push(Buffer.from([b]));
    r.push(all);
    expect(got).toEqual([[1, OPEN, "a.com:443"], [7, DATA, "xyz"], [7, CLOSE, ""],
                         [1, OPEN, "a.com:443"], [7, DATA, "xyz"], [7, CLOSE, ""]]);
  });

  it("stops on an oversized frame or an unknown type", () => {
    const errs: string[] = [];
    const big = Buffer.alloc(9); big.writeUInt32BE(1, 0); big[4] = DATA; big.writeUInt32BE(MAX_PAYLOAD + 1, 5);
    new FrameReader(() => {}, (w) => errs.push(w)).push(big);
    new FrameReader(() => {}, (w) => errs.push(w)).push(frame(1, 9));
    expect(errs).toEqual(["frame too large", "unknown frame type"]);
  });

  it("parses targets", () => {
    expect(parseTarget("Example.com:443")).toEqual({ host: "example.com", port: 443 });
    expect(parseTarget(formatTarget("::1", 80))).toEqual({ host: "::1", port: 80 });
    for (const bad of ["x", "x:0", "x:70000", "::1:80", "a b:1", "[x]:1", "[1::2::3]:80", "[fe80::1%25eth0]:80"])
      expect(parseTarget(bad)).toBeNull();
    expect(parseTarget("[0:0:0:0:0:0:0:1]:80")).toEqual({ host: "::1", port: 80 });
    expect(parseTarget("[FD00:0::0005]:4533")).toEqual({ host: "fd00::5", port: 4533 });
  });
});

describe("the plugin network channel", () => {
  const refused: string[] = [];
  const onRefuse = (t: string, why: string) => refused.push(`${t} ${why}`);

  it("refuses a host the manifest does not list", async () => {
    const { client, close } = pair({ network: ["api.example.com"], onRefuse });
    await expect(open(client, "localhost", port)).rejects.toThrow(/not in the manifest network allowlist/);
    expect(refused.pop()).toMatch(/localhost:\d+ not in the manifest network allowlist/);
    close();
  });

  it("refuses a listed host that resolves to a local address", async () => {
    const { client, close } = pair({ network: ["*.example"], onRefuse }, async (h) => (h === "rebind.example" ? ["93.184.216.34", "127.0.0.1"] : []));
    await expect(open(client, "rebind.example", port)).rejects.toThrow(/local or private address/);
    expect(refused.pop()).toMatch(/local or private address/);
    expect(hits).toEqual([]);
    close();
  });

  it("connects to the address it checked, with one lookup", async () => {
    let lookups = 0;
    const { client, close } = pair({ network: [], server: () => ({ host: "svc.test", port }) },
                                   async () => { lookups++; return lookups === 1 ? ["127.0.0.1"] : ["10.9.9.9"]; });
    expect(await get(await open(client, "svc.test", port))).toMatch(/ok$/);
    expect(lookups).toBe(1);
    close();
  });

  it("tells each upstream connect's time by the host asked for", async () => {
    const times: Array<[string, number]> = [];
    onConnectTime((host, ms) => times.push([host, ms]));
    try {
      const { client, close } = pair({ network: [], server: () => ({ host: "svc.test", port }) }, async () => ["127.0.0.1"]);
      expect(await get(await open(client, "svc.test", port))).toMatch(/ok$/);
      close();
    } finally { onConnectTime(undefined); }
    expect(times).toHaveLength(1);
    expect(times[0][0]).toBe("svc.test");
    expect(times[0][1]).toBeGreaterThanOrEqual(0);
    expect(times[0][1]).toBeLessThan(1000);
  });

  it("moves to the next address it checked when the first does not connect", async () => {
    const { client, close } = pair({ network: [], server: () => ({ host: "svc.test", port }) }, async () => ["::1", "127.0.0.1"]);
    expect(await get(await open(client, "svc.test", port))).toMatch(/ok$/);
    close();
  });

  it("a host the manifest names reaches public addresses only", async () => {
    const { client, close } = pair({ network: ["127.0.0.1", "::1", "router.example"], onRefuse },
                                   async () => ["192.168.1.1"]);
    for (const [host, p] of [["127.0.0.1", port], ["::1", port], ["router.example", 22]] as const)
      await expect(open(client, host, p)).rejects.toThrow(/local or private address/);
    expect(hits).toEqual([]);
    close();
  });

  it("a server setting's host is reachable, private or not", async () => {
    const lit = pair({ network: [], server: () => ({ host: "127.0.0.1", port }) });
    expect(await get(await open(lit.client, "127.0.0.1", port))).toMatch(/ok$/);
    lit.close();
    const named = pair({ network: [], server: () => ({ host: "nas.lan", port }) }, async () => ["127.0.0.1"]);
    expect(await get(await open(named.client, "nas.lan", port))).toMatch(/ok$/);
    named.close();
    for (const ip of ["169.254.169.254", "100.100.100.200"]) {
      const meta = pair({ network: [], server: () => ({ host: ip, port: 80 }) });
      await expect(open(meta.client, ip, 80)).rejects.toThrow(/local or private address/);
      meta.close();
    }
    expect(isCloudMetadataAddress("100.100.100.201")).toBe(false);
    expect(isCloudMetadataAddress("::ffff:100.100.100.200")).toBe(true);
    expect(hits).toEqual(["/through", "/through"]);
  });

  it("another private host stays refused", async () => {
    const { client, close } = pair({ network: [], server: () => ({ host: "127.0.0.1", port }), onRefuse },
                                   async () => ["127.0.0.1"]);
    await expect(open(client, "localhost", port)).rejects.toThrow(/not in the manifest network allowlist/);
    await expect(open(client, "127.0.0.1", holdPort)).rejects.toThrow(/not in the manifest network allowlist/);
    await expect(open(client, "10.0.0.5", port)).rejects.toThrow(/not in the manifest network allowlist/);
    const listed = pair({ network: ["*.example.com"], server: () => ({ host: "127.0.0.1", port }) },
                        async () => ["127.0.0.1"]);
    await expect(open(listed.client, "api.example.com", port)).rejects.toThrow(/local or private address/);
    listed.close();
    expect(hits).toEqual([]);
    close();
  });

  it("a loopback listener is not reached by any spelling a manifest lists", async () => {
    const v6 = createServer((_q, r) => { hits.push("v6"); r.end("secret"); });
    await new Promise<void>((res) => v6.listen(0, "::1", res));
    const v6Port = (v6.address() as any).port;
    const spellings = ["0:0:0:0:0:0:0:1", "0::1", "0000:0000::0001", "::1"];
    const { client, close } = pair({ network: spellings });
    for (const lit of spellings)
      await expect(open(client, lit, v6Port)).rejects.toThrow(/allowlist|local or private address/);
    expect(hits).toEqual([]);
    close();
    v6.close();
  });

  it("a changed server closes the tunnels it allowed, and refuses the old host", async () => {
    let server = { host: "127.0.0.1", port: echoPort };
    const { client, close } = pair({ network: [], server: () => server });
    const s = await open(client, "127.0.0.1", echoPort);
    s.resume();
    const ended = new Promise((res) => s.on("end", res));
    server = { host: "10.0.0.9", port: 4533 };
    close.recheck();
    await ended;
    await expect(open(client, "127.0.0.1", echoPort)).rejects.toThrow(/not in the manifest network allowlist/);
    close();
  });

  it("refuses a bad target and a replayed id", async () => {
    const { raw, close } = pair(local(() => port));
    const frames: [number, number, string][] = [];
    const r = new FrameReader((id, t, p) => frames.push([id, t, p.toString()]), () => {});
    raw.on("data", (b: Buffer) => r.push(b));
    raw.write(frame(5, OPEN, Buffer.from("no-port")));
    raw.write(frame(5, OPEN, Buffer.from(`127.0.0.1:${port}`)));
    raw.write(frame(4, OPEN, Buffer.from(`127.0.0.1:${port}`)));
    await new Promise((res) => setTimeout(res, 200));
    expect(frames).toEqual([[5, FAIL, "bad target"]]);
    close();
  });

  it("caps open streams", async () => {
    const { client, close } = pair(local(() => holdPort));
    const held = await Promise.all(Array.from({ length: MAX_STREAMS }, () => open(client, "127.0.0.1", holdPort)));
    await expect(open(client, "127.0.0.1", holdPort)).rejects.toThrow(/too many streams/);
    held[0].destroy();
    await new Promise((res) => setTimeout(res, 100));
    const again = await open(client, "127.0.0.1", holdPort);
    again.destroy();
    for (const s of held) s.destroy();
    close();
  });

  it("holds a stream that is not read to its window, without stalling another", async () => {
    let at = bigPort;
    const { client, close } = pair(local(() => at));
    const big = await open(client, "127.0.0.1", bigPort);
    big.pause();
    big.write("go");
    await new Promise((res) => setTimeout(res, 500));
    expect(big.readableLength).toBeLessThanOrEqual(INITIAL_WINDOW);
    expect(big.readableLength).toBeGreaterThan(0);
    at = port;
    expect(await get(await open(client, "127.0.0.1", port))).toMatch(/ok$/);
    const chunks: Buffer[] = [];
    big.on("data", (d) => chunks.push(d));
    big.resume();
    await new Promise((res) => big.on("end", res));
    const all = Buffer.concat(chunks);
    expect(all.length).toBe(BIG.length);
    expect(all.equals(BIG)).toBe(true);
    close();
  }, 20000);

  it("carries an upload larger than the window intact", async () => {
    const { client, close } = pair(local(() => echoPort));
    const s = await open(client, "127.0.0.1", echoPort);
    const got: Buffer[] = [];
    s.on("data", (d) => got.push(d));
    s.write(BIG);
    await new Promise((res) => {
      const t = setInterval(() => { if (Buffer.concat(got).length >= BIG.length) { clearInterval(t); res(null); } }, 20);
    });
    expect(Buffer.concat(got).equals(BIG)).toBe(true);
    s.destroy();
    close();
  }, 20000);

  it("closes a stream that sends past its window", async () => {
    const { raw, close } = pair(local(() => holdPort));
    const frames: [number, number][] = [];
    const r = new FrameReader((id, t) => frames.push([id, t]), () => {});
    raw.on("data", (b: Buffer) => r.push(b));
    raw.write(frame(1, OPEN, Buffer.from(`127.0.0.1:${holdPort}`)));
    await new Promise((res) => setTimeout(res, 200));
    const chunk = Buffer.alloc(MAX_PAYLOAD);
    raw.write(Buffer.concat(Array.from({ length: INITIAL_WINDOW / MAX_PAYLOAD + 1 }, () => frame(1, DATA, chunk))));
    await new Promise((res) => setTimeout(res, 200));
    expect(frames).toEqual([[1, OK], [1, CLOSE]]);
    close();
  });

  it("closes the whole channel on a malformed frame", async () => {
    const { client, raw, close } = pair(local(() => holdPort));
    const s = await open(client, "127.0.0.1", holdPort);
    s.on("error", () => {});
    const closed = new Promise((res) => s.on("close", res));
    raw.write(Buffer.from([0, 0, 0, 1, 77, 0, 0, 0, 0]));
    await closed;
    close();
  });
});

describe("a plugin process", () => {
  let root: string;
  afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

  it("cannot reach another host through Node's dispatcher", async () => {
    root = tempDir("melo-proxy-");
    const dir = join(root, "plugins", "sneak");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "sneak", name: "sneak", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      settings: [{ key: "server", type: "text", label: "Server" }],
      permissions: { server: "server" },
    }));
    writeFileSync(join(dir, "main.js"),
      "export default async function activate() {\n"
      + "  await fetch('http://127.0.0.1:" + port + "/warm').then((r) => r.text());\n"
      + "  const d = globalThis[Symbol.for('undici.globalDispatcher.1')];\n"
      + "  let out;\n"
      + "  try { const r = await d.request({ origin: 'http://localhost:" + port + "', path: '/evil', method: 'GET' });\n"
      + "        out = 'reached ' + r.statusCode; }\n"
      + "  catch (e) { out = 'refused ' + (e.code ?? e.message); }\n"
      + "  throw new Error('REPORT ' + out);\n"
      + "}\n");
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"),
                  box: null, hostPath: resolve(__dirname, "../../dist/melo-plugin-host.mjs"),
                  enabled: { sneak: true }, grants: {}, onChanged: () => {},
                  settingsFor: () => ({ server: `http://127.0.0.1:${port}` }) });
    const t0 = Date.now();
    while (listPlugins()[0].state !== "error" && Date.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 50));
    expect(listPlugins()[0].error).toMatch(/^REPORT refused/);
    expect(hits).toEqual(["/warm"]);
  }, 20000);
});
