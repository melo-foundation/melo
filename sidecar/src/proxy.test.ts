import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { createServer, request, type Server } from "http";
import { createServer as createTcpServer, connect, type Server as TcpServer, type Socket } from "net";
import { createRequire } from "module";
import { applyPlan, bypassed, planFor, proxyFor, proxyUrl, setUpFetch, undiciVersion, ytdlpProxyEnv, type ProxyPlan } from "./proxy";
import { failureDetail, netCause } from "./net-error";

const listen = (s: Server | TcpServer) => new Promise<number>((ok) => s.listen(0, "127.0.0.1", () => ok((s.address() as any).port)));
const DIRECT: ProxyPlan = { from: "direct", bypass: [] };
afterEach(() => applyPlan(DIRECT));

describe("the plan", () => {
  it("takes the environment's proxies under System", () => {
    const p = planFor("system", "", { HTTP_PROXY: "127.0.0.1:3128", NO_PROXY: "example.com,.corp" });
    expect(p).toMatchObject({ from: "env", http: "http://127.0.0.1:3128", https: "http://127.0.0.1:3128", bypass: ["example.com", ".corp"] });
  });

  it("takes a SOCKS ALL_PROXY for every scheme", () => {
    const p = planFor("system", "", { ALL_PROXY: "socks5h://127.0.0.1:10808" });
    expect(p.socks).toBe("socks5://127.0.0.1:10808");
    expect(proxyFor("https://www.youtube.com/", p)).toBe("socks5://127.0.0.1:10808");
  });

  it("takes the system proxy melo read when the environment has none", () => {
    const p = planFor("system", "", { MELO_PROXY_HTTP: "http://127.0.0.1:10809", MELO_PROXY_HTTPS: "http://127.0.0.1:10809",
                                      MELO_PROXY_SOCKS: "socks5://127.0.0.1:10808", MELO_PROXY_BYPASS: "localhost;127.*;<local>",
                                      MELO_PROXY_FROM: "windows" });
    expect(p.from).toBe("windows");
    expect(proxyFor("https://music.youtube.com/", p)).toBe("http://127.0.0.1:10809");
  });

  it("is direct under None, whatever the environment says", () => {
    const p = planFor("none", "", { HTTPS_PROXY: "http://127.0.0.1:9", MELO_PROXY_HTTPS: "http://127.0.0.1:9" });
    expect(proxyFor("https://www.youtube.com/", p)).toBeNull();
  });

  it("is the URL given under Custom", () => {
    expect(proxyFor("https://www.youtube.com/", planFor("custom", "socks5://127.0.0.1:1080", {}))).toBe("socks5://127.0.0.1:1080");
    expect(proxyFor("https://www.youtube.com/", planFor("custom", "10.0.0.2:8080", {}))).toBe("http://10.0.0.2:8080");
    expect(proxyFor("https://www.youtube.com/", planFor("custom", "ftp://x", {}))).toBeNull();
  });

  it("reads a proxy setting as a URL undici takes", () => {
    expect(proxyUrl("127.0.0.1:10809")).toBe("http://127.0.0.1:10809");
    expect(proxyUrl("socks://h:1")).toBe("socks5://h:1");
    expect(proxyUrl("")).toBe("");
    expect(proxyUrl("gopher://h:1")).toBe("");
  });
});

describe("hosts that go direct", () => {
  const plan: ProxyPlan = { from: "t", https: "http://127.0.0.1:9", bypass: ["*.corp.example", ".lan.example", "10.20.0.0/16", "intranet.example:8080"] };
  it("are loopback and the local network, always", () => {
    for (const h of ["127.0.0.1", "localhost", "[::1]", "::1", "192.168.1.5", "10.1.2.3", "172.16.0.1", "fe80::1", "nas", "printer.local"])
      expect(bypassed(h, { bypass: [] }), h).toBe(true);
    expect(proxyFor("http://127.0.0.1:45000/stream/x", plan)).toBeNull();
  });
  it("are the hosts the list names", () => {
    expect(bypassed("a.corp.example", plan)).toBe(true);
    expect(bypassed("x.lan.example", plan)).toBe(true);
    expect(bypassed("intranet.example", plan)).toBe(true);
    expect(bypassed("www.youtube.com", plan)).toBe(false);
    expect(bypassed("8.8.8.8", plan)).toBe(false);
  });
  it("take WinINET's <local> as a dotless name", () => {
    expect(bypassed("server", { bypass: ["<local>"] })).toBe(true);
  });
});

describe("yt-dlp's proxy", () => {
  it("is the plan's, with the name looked up by the proxy", () => {
    applyPlan(planFor("custom", "socks5://127.0.0.1:10808", {}));
    const env = ytdlpProxyEnv(["-J", "https://www.youtube.com/watch?v=x"], { ALL_PROXY: "http://old:1", PATH: "/bin" });
    expect(env).toMatchObject({ https_proxy: "socks5h://127.0.0.1:10808", HTTPS_PROXY: "socks5h://127.0.0.1:10808", PATH: "/bin" });
    expect(env.ALL_PROXY).toBeUndefined();
  });
  it("is direct when the plan is, so yt-dlp takes no registry proxy", () => {
    applyPlan(planFor("none", "", {}));
    const env = ytdlpProxyEnv(["-J", "https://www.youtube.com/watch?v=x"], { HTTPS_PROXY: "http://old:1" });
    expect(env).toMatchObject({ no_proxy: "*" });
    expect(env.HTTPS_PROXY).toBeUndefined();
  });
});

function httpProxy(targetPort: () => number) {
  const asked: string[] = [];
  const server = createServer((q, r) => {
    const u = new URL(String(q.url));
    asked.push(`${u.hostname}:${u.port || 80}`);
    const up = request({ host: "127.0.0.1", port: targetPort(), path: u.pathname, method: q.method, headers: q.headers },
                       (a) => { r.writeHead(a.statusCode ?? 502, a.headers); a.pipe(r); });
    up.on("error", () => r.destroy());
    q.pipe(up);
  });
  server.on("connect", (req, client: Socket, head) => {
    asked.push(String(req.url));
    const up = connect(targetPort(), "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      up.write(head);
      up.pipe(client); client.pipe(up);
    });
    up.on("error", () => client.destroy());
    client.on("error", () => up.destroy());
  });
  return { server, asked };
}

function socksProxy(targetPort: () => number) {
  const asked: string[] = [];
  const server = createTcpServer((c) => {
    let buf = Buffer.alloc(0), stage = 0;
    c.on("error", () => { });
    c.on("data", function onData(d) {
      buf = Buffer.concat([buf, d]);
      if (stage === 0 && buf.length >= 2 && buf.length >= 2 + buf[1]) {
        buf = buf.subarray(2 + buf[1]); stage = 1; c.write(Buffer.from([5, 0]));
      }
      if (stage === 1 && buf.length >= 5) {
        const atyp = buf[3];
        const len = atyp === 1 ? 4 : atyp === 4 ? 16 : 1 + buf[4];
        if (buf.length < 4 + len + 2) return;
        const host = atyp === 3 ? buf.subarray(5, 5 + buf[4]).toString() : atyp === 1 ? [...buf.subarray(4, 8)].join(".") : "v6";
        asked.push(`${host}:${buf.readUInt16BE(4 + len)}`);
        const rest = buf.subarray(4 + len + 2);
        stage = 2; c.off("data", onData);
        const up = connect(targetPort(), "127.0.0.1", () => {
          c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          if (rest.length) up.write(rest);
          up.pipe(c); c.pipe(up);
        });
        up.on("error", () => c.destroy());
      }
    });
  });
  return { server, asked };
}

describe("a fetch through a proxy", () => {
  let target: Server, targetPort = 0;
  const hp = httpProxy(() => targetPort), sp = socksProxy(() => targetPort);
  let hpPort = 0, spPort = 0;
  beforeAll(async () => {
    target = createServer((q, r) => r.end(`answered ${q.headers.host}`));
    targetPort = await listen(target);
    hpPort = await listen(hp.server);
    spPort = await listen(sp.server);
  });
  afterAll(() => { target.close(); hp.server.close(); sp.server.close(); });

  it("goes through an HTTP proxy, which looks the name up", async () => {
    setUpFetch({}, planFor("custom", `http://127.0.0.1:${hpPort}`, {}));
    const r = await fetch("http://music.melo.invalid/x");
    expect(await r.text()).toBe("answered music.melo.invalid");
    expect(hp.asked).toContain("music.melo.invalid:80");
  });

  it("goes through a SOCKS5 proxy, which looks the name up", async () => {
    setUpFetch({}, planFor("custom", `socks5://127.0.0.1:${spPort}`, {}));
    const r = await fetch("http://www.melo.invalid/y");
    expect(await r.text()).toBe("answered www.melo.invalid");
    expect(sp.asked).toContain("www.melo.invalid:80");
  });

  it("goes direct to loopback, the relay's address", async () => {
    const before = hp.asked.length;
    setUpFetch({}, planFor("custom", `http://127.0.0.1:${hpPort}`, {}));
    expect(await (await fetch(`http://127.0.0.1:${targetPort}/`)).text()).toBe(`answered 127.0.0.1:${targetPort}`);
    expect(hp.asked.length).toBe(before);
  });

  it("follows a changed plan at once", async () => {
    setUpFetch({}, planFor("custom", "http://127.0.0.1:9", {}));
    await expect(fetch("http://www.melo.invalid/")).rejects.toThrow();
    applyPlan(planFor("custom", `http://127.0.0.1:${hpPort}`, {}));
    expect(await (await fetch("http://www.melo.invalid/z")).text()).toBe("answered www.melo.invalid");
  });

  it("names a refused proxy in the failure", async () => {
    setUpFetch({}, planFor("custom", "http://127.0.0.1:9", {}));
    const e = await fetch("https://www.melo.invalid/").catch((x) => x);
    expect(netCause(e)).toMatch(/refused|proxy/);
    expect(failureDetail(e)).toMatch(/^fetch failed: proxy: .*\[custom: http http:\/\/127\.0\.0\.1:9/);
  });
});

describe("a proxy in the environment", () => {
  it("comes from an undici with the paused-parser fix", () => {
    const [major, minor] = undiciVersion().split(".").map(Number);
    expect(major > 8 || (major === 8 && minor >= 6)).toBe(true);
  });

  it("is not used when none is set", () => {
    expect(setUpFetch({})).toBe(false);
  });

  it("carries every fetch, before and after jsdom loads", async () => {
    expect(setUpFetch({ HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9" })).toBe(true);
    await expect(fetch("http://www.melo.invalid/")).rejects.toThrow();
    createRequire(import.meta.url)("jsdom");
    await expect(fetch("http://www.melo.invalid/")).rejects.toThrow();
  });
});

describe("large response headers", () => {
  let server: Server, url = "";
  beforeAll(async () => {
    server = createServer((_q, r) => { r.setHeader("x-big", "a".repeat(20 * 1024)); r.end("ok"); });
    url = `http://127.0.0.1:${await listen(server)}/`;
  });
  afterAll(() => server.close());

  it("are read, before and after jsdom loads", async () => {
    setUpFetch({});
    expect(await (await fetch(url)).text()).toBe("ok");
    createRequire(import.meta.url)("jsdom");
    expect(await (await fetch(url)).text()).toBe("ok");
  });
});

describe("a failure's cause", () => {
  it("names DNS, refusal, timeout, TLS and a status", () => {
    const wrap = (cause: object) => Object.assign(new TypeError("fetch failed"), { cause });
    expect(netCause(wrap({ code: "ENOTFOUND", hostname: "www.youtube.com" }))).toBe("DNS: no address for www.youtube.com (ENOTFOUND)");
    expect(netCause(wrap({ code: "ECONNREFUSED", address: "127.0.0.1", port: 10809 }))).toBe("connection refused by 127.0.0.1:10809");
    expect(netCause(wrap({ code: "UND_ERR_CONNECT_TIMEOUT", message: "Connect Timeout Error" }))).toMatch(/^timed out/);
    expect(netCause(wrap({ code: "CERT_HAS_EXPIRED", message: "certificate has expired" }))).toMatch(/^TLS: /);
    expect(netCause(new Error("Request to https://www.youtube.com/youtubei/v1/browse failed with status code 429"))).toBe("HTTP 429");
    expect(netCause(new Error("Cannot read properties of undefined"))).toBe("");
  });
});
