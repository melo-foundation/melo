import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createServer, type Server } from "http";
import { join } from "path";
import { pathToFileURL } from "url";
import { Core, type CoreEnv } from "./core";
import { md5 } from "./auth";
import type { Definition } from "./format";

const PW = "melo test pw+/=";
let server: Server, other: Server, base = "", otherBase = "";
let hits: Array<{ path: string; q: URLSearchParams; auth?: string; body: string }> = [];
let validToken = "tok-1", logins = 0, loginDelay = 0;

beforeAll(async () => {
  server = createServer((q, r) => {
    let body = "";
    q.on("data", (c) => { body += c; });
    q.on("end", async () => {
      const u = new URL(q.url!, "http://x");
      hits.push({ path: u.pathname, q: u.searchParams, auth: q.headers.authorization, body });
      const json = (code: number, v: unknown) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(v)); };
      if (u.pathname === "/rest/ping") {
        const p = u.searchParams;
        const ok = p.get("apiKey") === "KEY" || (p.get("u") === "melo" && p.get("t") === md5(PW + p.get("s")));
        return json(200, { "subsonic-response": ok ? { status: "ok" }
          : { status: "failed", error: { code: 40, message: `Wrong username or password ${p.get("t")}` } } });
      }
      if (u.pathname === "/login") {
        logins++;
        if (loginDelay) await new Promise((res) => setTimeout(res, loginDelay));
        const b = JSON.parse(body || "{}");
        return b.user === "melo" && b.password === PW ? json(200, { auth: { token: validToken } }) : json(401, { error: "no" });
      }
      if (u.pathname === "/api") return q.headers.authorization === `Bearer ${validToken}` ? json(200, { ok: 1 }) : json(401, {});
      if (u.pathname === "/key") return json(200, { key: u.searchParams.get("key"), h: q.headers["x-api-key"] ?? null });
      if (u.pathname === "/basic") return json(200, { auth: q.headers.authorization });
      json(404, {});
    });
  });
  other = createServer((q, r) => { hits.push({ path: "other" + q.url, q: new URLSearchParams(), auth: q.headers.authorization, body: "" }); r.end("{}"); });
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  await new Promise<void>((res) => other.listen(0, "127.0.0.1", res));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  otherBase = `http://127.0.0.1:${(other.address() as any).port}`;
});
afterAll(() => { server.close(); other.close(); });
beforeEach(() => { hits = []; logins = 0; validToken = "tok-1"; loginDelay = 0; });

function env(values: Record<string, unknown>, rows: CoreEnv["rows"] = [], store: Record<string, unknown> = {}): CoreEnv {
  return {
    id: "t", name: "Test", fetch, serverKey: "server",
    settings: { get: (k) => values[k] },
    rows: [{ key: "server", type: "text", required: true }, { key: "user", type: "text" },
           { key: "password", type: "secret" }, { key: "apiKey", type: "secret" }, { key: "token", type: "secret" }, ...rows],
    storage: { get: (k) => store[k], set: (k, v) => { store[k] = v; } },
  };
}
const SUBSONIC: Definition = {
  format: 1, base: "{server}/rest",
  auth: { type: "subsonic", user: "{setting.user}", password: "{setting.password}", apiKey: "{setting.apiKey}" },
  errors: [{ when: { path: "subsonic-response.status", is: "failed" }, message: "subsonic-response.error.message",
             signedOut: { path: "subsonic-response.error.code", in: [40, 41, 44] } }],
};
const ping = { url: "{base}/ping" };

describe("sign-in", () => {
  it("none sends nothing; query and header send their value", async () => {
    await new Core({ format: 1 }, env({ server: base })).call({ url: "{server}/key" }, {});
    expect(hits[0].q.has("key")).toBe(false);
    const q = await new Core({ format: 1, auth: { type: "query", name: "key", value: "{setting.token}" } }, env({ server: base, token: "abc" }))
      .call({ url: "{server}/key" }, {});
    expect(q.answer.body).toEqual({ key: "abc", h: null });
    const h = await new Core({ format: 1, auth: { type: "header", name: "X-Api-Key", value: "{setting.token}" } }, env({ server: base, token: "abc" }))
      .call({ url: "{server}/key" }, {});
    expect(h.answer.body).toEqual({ key: null, h: "abc" });
  });

  it("basic sends user:password in base64", async () => {
    const r = await new Core({ format: 1, auth: { type: "basic", user: "{setting.user}", password: "{setting.password}" } },
                             env({ server: base, user: "melo", password: PW })).call({ url: "{server}/basic" }, {});
    expect(r.answer.body).toEqual({ auth: `Basic ${Buffer.from(`melo:${PW}`).toString("base64")}` });
  });

  it("subsonic: md5 of the password and a salt fresh on each request, as the bundled plugin computes it", async () => {
    const { md5: pluginMd5 } = await import(pathToFileURL(join(__dirname, "../../../../plugins/opensubsonic/md5.js")).href);
    expect(md5("sesame" + "c19b2d")).toBe("26719a1196d2a940705a59634eb18eab");
    expect(md5("ünïcødé" + "abc")).toBe(pluginMd5("ünïcødé" + "abc"));
    const core = new Core(SUBSONIC, env({ server: base, user: "melo", password: PW, apiKey: "" }));
    await core.call(ping, {});
    await core.call(ping, {});
    const [a, b] = hits.map((h) => h.q);
    expect(a.get("s")).not.toBe(b.get("s"));
    expect(a.get("s")).toMatch(/^[0-9a-f]{12}$/);
    expect(a.get("t")).toBe(md5(PW + a.get("s")));
    expect([a.get("v"), a.get("c"), a.get("f"), a.get("u")]).toEqual(["1.16.1", "melo", "json", "melo"]);
    expect(a.has("apiKey")).toBe(false);
  });

  it("subsonic: an API key goes alone, without waiting for the password", async () => {
    const core = new Core(SUBSONIC, env({ server: base, user: "", password: undefined, apiKey: "KEY" }));
    await core.call(ping, {});
    expect(hits[0].q.get("apiKey")).toBe("KEY");
    expect(hits[0].q.has("u") || hits[0].q.has("t")).toBe(false);
  });

  it("a secret the keyring has not answered fails the call", async () => {
    await expect(new Core(SUBSONIC, env({ server: base, user: "melo", password: undefined, apiKey: undefined })).call(ping, {}))
      .rejects.toThrow("Test: the keyring has not answered yet. Unlock it, then try again.");
    await expect(new Core({ format: 1, auth: { type: "header", name: "X", value: "{setting.token}" } }, env({ server: base, token: undefined }))
      .call({ url: "{server}/key" }, {})).rejects.toThrow(/keyring/);
    expect(hits).toEqual([]);
  });

  it("a refused sign-in is not sent again until a setting changes, and names the row", async () => {
    const values: Record<string, unknown> = { server: base, user: "melo", password: "wrong", apiKey: "" };
    const core = new Core(SUBSONIC, env(values));
    const e1 = await core.call(ping, {}).catch((e) => e);
    expect(e1.message).toBe("Test: Wrong username or password …");
    expect(e1.setting).toBe("password");
    expect(e1.kind).toBe("signedOut");
    const e2 = await core.call(ping, {}).catch((e) => e);
    expect(e2.message).toBe(e1.message);
    expect(hits).toHaveLength(1);
    values.password = PW;
    await core.call(ping, {});
    expect(hits).toHaveLength(2);
  });

  it("a refused API key names the API key row", async () => {
    const e = await new Core(SUBSONIC, env({ server: base, apiKey: "WRONG" })).call(ping, {}).catch((x) => x);
    expect(e.setting).toBe("apiKey");
  });

  it("no server names the server row", async () => {
    const e = await new Core(SUBSONIC, env({ server: "", user: "melo", password: PW })).call(ping, {}).catch((x) => x);
    expect([e.message, e.setting]).toEqual(["Test: no server set.", "server"]);
    const f = await new Core(SUBSONIC, env({ server: `http://melo:pw@127.0.0.1:1`, user: "melo", password: PW })).call(ping, {}).catch((x) => x);
    expect(f.message).toMatch(/own fields/);
  });
});

describe("sign-in request", () => {
  const LOGIN: Definition = {
    format: 1,
    auth: { type: "login", request: { method: "POST", url: "{server}/login", body: { user: "{setting.user}", password: "{setting.password}" } },
            token: "auth.token", send: { type: "header", name: "Authorization", value: "Bearer {token}" } },
  };

  it("signs in once for calls at the same time, and keeps the token", async () => {
    loginDelay = 100;
    const store: Record<string, unknown> = {};
    const core = new Core(LOGIN, env({ server: base, user: "melo", password: PW }, [], store));
    await Promise.all([core.call({ url: "{server}/api" }, {}), core.call({ url: "{server}/api" }, {}), core.call({ url: "{server}/api" }, {})]);
    expect(logins).toBe(1);
    expect(JSON.stringify(store)).toContain("tok-1");
    expect(JSON.stringify(store)).not.toContain(PW);
    await new Core(LOGIN, env({ server: base, user: "melo", password: PW }, [], store)).call({ url: "{server}/api" }, {});
    expect(logins).toBe(1);
    await new Core(LOGIN, env({ server: base, user: "melo2", password: PW }, [], store)).call({ url: "{server}/api" }, {}).catch(() => {});
    expect(logins).toBe(2);
  });

  it("signs in again once on a 401", async () => {
    const core = new Core(LOGIN, env({ server: base, user: "melo", password: PW }));
    await core.call({ url: "{server}/api" }, {});
    validToken = "tok-2";
    await core.call({ url: "{server}/api" }, {});
    expect(logins).toBe(2);
    expect(hits.filter((h) => h.path === "/api").map((h) => h.auth)).toEqual(["Bearer tok-1", "Bearer tok-1", "Bearer tok-2"]);
  });

  it("never sends the token to another server", async () => {
    const core = new Core(LOGIN, env({ server: base, user: "melo", password: PW }));
    await core.call({ url: `${otherBase}/x` }, {});
    expect(hits.find((h) => h.path.startsWith("other"))?.auth).toBeUndefined();
  });

  it("a refused sign-in request is not sent again until a setting changes", async () => {
    const values: Record<string, unknown> = { server: base, user: "melo", password: "nope" };
    const core = new Core(LOGIN, env(values));
    const e = await core.call({ url: "{server}/api" }, {}).catch((x) => x);
    expect([e.message, e.setting]).toEqual(["Test: the sign-in was refused", "password"]);
    await core.call({ url: "{server}/api" }, {}).catch(() => {});
    expect(logins).toBe(1);
    values.password = PW;
    await core.call({ url: "{server}/api" }, {});
    expect(logins).toBe(2);
  });
});
