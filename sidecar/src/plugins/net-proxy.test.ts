import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { createServer, type Server } from "http";
import { execSync } from "child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { createServer as createTcpServer, type Server as TcpServer } from "net";
import { duplexPair } from "stream";
import { serveChannel, isPrivateAddress, type Lookup, type ProxyRoute } from "./net-proxy";
import { ChannelClient, CLOSE, DATA, FAIL, FrameReader, INITIAL_WINDOW, MAX_PAYLOAD, MAX_STREAMS, OK, OPEN,
         TunnelStream, formatTarget, frame, parseTarget } from "./channel";
import { initPlugins, listPlugins, _resetForTests } from "./manager";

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
           "::ffff:7f00:1", "64:ff9b::10.0.0.1", "not an ip"])
    ("%s is private", (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::6810:84e5", "::ffff:8.8.8.8"])
    ("%s is public", (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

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
    for (const bad of ["x", "x:0", "x:70000", "::1:80", "a b:1", "[x]:1"]) expect(parseTarget(bad)).toBeNull();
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
    const { client, close } = pair({ network: ["svc.test"] }, async () => { lookups++; return lookups === 1 ? ["127.0.0.1"] : ["10.9.9.9"]; });
    // svc.test is named exactly, so its local address is allowed
    expect(await get(await open(client, "svc.test", port))).toMatch(/ok$/);
    expect(lookups).toBe(1);
    close();
  });

  it("tunnels to a local address the manifest names exactly, IPv4 and IPv6", async () => {
    const { client, close } = pair({ network: ["127.0.0.1"] });
    expect(await get(await open(client, "127.0.0.1", port))).toMatch(/ok$/);
    expect(hits).toEqual(["/through"]);
    close();
  });

  it("refuses a bad target and a replayed id", async () => {
    const { raw, close } = pair({ network: ["127.0.0.1"] });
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
    const { client, close } = pair({ network: ["127.0.0.1"] });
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
    const { client, close } = pair({ network: ["127.0.0.1"] });
    const big = await open(client, "127.0.0.1", bigPort);
    big.pause();
    big.write("go");
    await new Promise((res) => setTimeout(res, 500));
    expect(big.readableLength).toBeLessThanOrEqual(INITIAL_WINDOW);
    expect(big.readableLength).toBeGreaterThan(0);
    // a second stream still completes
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
    const { client, close } = pair({ network: ["127.0.0.1"] });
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
    const { raw, close } = pair({ network: ["127.0.0.1"] });
    const frames: [number, number][] = [];
    const r = new FrameReader((id, t) => frames.push([id, t]), () => {});
    raw.on("data", (b: Buffer) => r.push(b));
    raw.write(frame(1, OPEN, Buffer.from(`127.0.0.1:${holdPort}`)));
    await new Promise((res) => setTimeout(res, 200));
    const chunk = Buffer.alloc(MAX_PAYLOAD);
    // one write, so no credit can come back between the frames
    raw.write(Buffer.concat(Array.from({ length: INITIAL_WINDOW / MAX_PAYLOAD + 1 }, () => frame(1, DATA, chunk))));
    await new Promise((res) => setTimeout(res, 200));
    expect(frames).toEqual([[1, OK], [1, CLOSE]]);
    close();
  });

  it("closes the whole channel on a malformed frame", async () => {
    const { client, raw, close } = pair({ network: ["127.0.0.1"] });
    const s = await open(client, "127.0.0.1", holdPort);
    s.on("error", () => {});
    const closed = new Promise((res) => s.on("close", res));
    raw.write(Buffer.from([0, 0, 0, 1, 77, 0, 0, 0, 0]));
    await closed;
    close();
  });
});

// A plugin that skips the fetch wrapper and drives Node's own HTTP dispatcher
// still reaches the network only through the channel.
describe("a plugin process", () => {
  let root: string;
  afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

  it("cannot reach an unlisted host through Node's dispatcher", async () => {
    root = mkdtempSync(join(tmpdir(), "melo-proxy-"));
    const dir = join(root, "plugins", "sneak");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({
      id: "sneak", name: "sneak", version: "1.0.0", apiVersion: 3,
      capabilities: ["source"], entry: { sidecar: "main.js" },
      permissions: { network: ["127.0.0.1"] },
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
                  enabled: { sneak: true }, grants: {}, onChanged: () => {} });
    const t0 = Date.now();
    while (listPlugins()[0].state !== "error" && Date.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 50));
    expect(listPlugins()[0].error).toMatch(/^REPORT refused/);
    expect(hits).toEqual(["/warm"]);
  }, 20000);
});
