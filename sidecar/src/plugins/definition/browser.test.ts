import { describe, it, expect } from "vitest";
import { Core, type CoreEnv } from "./core";
import { validateDefinition, type ManifestFacts } from "./validate";
import { API_PATHS, apiOperations, probeServer, serviceDesc, signInOf } from "./probe";
import type { Definition } from "./format";

const facts: ManifestFacts = { file: "source.json", network: ["api.music.example.com"], browserStorage: ["music.example.com"],
                               settingKeys: [], roles: ["catalogue"], hasCode: true };
const cookieAuth = { type: "browser", site: "music.example.com", key: "session", kind: "cookie", send: { type: "cookie" } } as const;
const def = (auth: unknown): Definition => ({ format: 1, auth: auth as any,
  search: { request: { url: "https://api.music.example.com/search", query: { q: "{query}" } }, rows: { each: "[]", id: "id", title: "t" } } });

function core(auth: unknown, browser: (o: { origin: string; key: string; kind: string }) => string | null) {
  const sent: { url: string; headers: Record<string, string> }[] = [];
  const reads: string[] = [];
  const env: CoreEnv = {
    id: "t", name: "Test", rows: [], settings: { get: () => undefined }, storage: { get: () => undefined, set: () => {} },
    fetch: (async (url: string, init: any) => {
      sent.push({ url: String(url), headers: init.headers });
      return new Response(JSON.stringify([]), { status: sent.length === 99 ? 401 : 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
    browser: async (o) => { reads.push(`${o.kind} ${o.origin} ${o.key}`); return browser(o); },
  };
  return { c: new Core(def(auth), env), sent, reads };
}

describe("browser sign-in", () => {
  it("validates its site, key, kind and how it is sent", () => {
    expect(validateDefinition(def(cookieAuth), facts)).toBeNull();
    expect(validateDefinition(def({ ...cookieAuth, kind: "storage", send: { type: "header", name: "Authorization", prefix: "Bearer " } }), facts)).toBeNull();
    expect(validateDefinition(def({ ...cookieAuth, site: "other.com" }), facts)).toBe("source.json: auth.site: other.com is not in permissions.browserStorage");
    expect(validateDefinition(def({ ...cookieAuth, kind: "jar" }), facts)).toBe("source.json: auth.kind: must be one of cookie, storage");
    expect(validateDefinition(def({ ...cookieAuth, key: "" }), facts)).toBe("source.json: auth.key: must be a name");
    expect(validateDefinition(def({ ...cookieAuth, send: { type: "header", name: "Bad Name" } }), facts)).toBe("source.json: auth.send.name: must be a header name");
    expect(validateDefinition(def({ ...cookieAuth, send: { type: "cookie", prefix: "x" } }), facts)).toBe("source.json: auth.send: unknown field prefix");
    expect(validateDefinition(def({ ...cookieAuth, value: "x" }), facts)).toBe("source.json: auth: unknown field value");
  });

  it("sends the cookie to the site's hosts only, read fresh on each request", async () => {
    let value = "v1";
    const { c, sent, reads } = core(cookieAuth, () => value);
    await c.call(def(cookieAuth).search!.request, { query: "a" });
    value = "v2";
    await c.call(def(cookieAuth).search!.request, { query: "b" });
    expect(sent.map((s) => s.headers.Cookie)).toEqual(["session=v1", "session=v2"]);
    expect(reads).toEqual(["cookie https://music.example.com session", "cookie https://music.example.com session"]);
    await c.call({ url: "https://elsewhere.example.org/x" }, {});
    expect(sent[2].headers.Cookie).toBeUndefined();
    expect(reads).toHaveLength(2);
  });

  it("sends a storage value in a named header after its prefix", async () => {
    const auth = { ...cookieAuth, kind: "storage", key: "access_token", send: { type: "header", name: "Authorization", prefix: "Bearer " } };
    const { c, sent, reads } = core(auth, () => "tok");
    await c.call(def(auth).search!.request, { query: "a" });
    expect(sent[0].headers.Authorization).toBe("Bearer tok");
    expect(reads).toEqual(["storage https://music.example.com access_token"]);
  });

  it("fails signed out when the browser holds nothing, and reads again on the next call", async () => {
    let value: string | null = null;
    const { c, sent } = core(cookieAuth, () => value);
    await expect(c.call(def(cookieAuth).search!.request, { query: "a" }))
      .rejects.toMatchObject({ message: "Test: not signed in to music.example.com in your browser.", kind: "signedOut" });
    expect(sent).toHaveLength(0);
    value = "now";
    await c.call(def(cookieAuth).search!.request, { query: "a" });
    expect(sent[0].headers.Cookie).toBe("session=now");
  });

  it("keeps the value out of every message", async () => {
    const { c } = core(cookieAuth, () => "SECRETVALUE");
    expect(c.redact("x SECRETVALUE y")).toBe("x SECRETVALUE y");
    await c.call(def(cookieAuth).search!.request, { query: "a" });
    expect(c.redact("x SECRETVALUE y")).toBe("x … y");
  });
});

describe("probe", () => {
  it("names the sign-in a 401 asks for", () => {
    expect(signInOf('Basic realm="Navidrome"')).toEqual({ scheme: "Basic", signIn: "password" });
    expect(signInOf("Bearer error=\"invalid_token\", Basic realm=\"x\"")).toEqual({ scheme: "Bearer", signIn: "token" });
    expect(signInOf('MediaBrowser Client="x"')).toEqual({ scheme: "MediaBrowser" });
    expect(signInOf(null)).toEqual({});
  });

  const doc = {
    openapi: "3.0.1", servers: [{ url: "/api/v1" }],
    components: { parameters: { Term: { name: "searchTerm", in: "query" } } },
    paths: {
      "/Items": { get: { parameters: [{ $ref: "#/components/parameters/Term" }, { name: "Limit", in: "query" }] } },
      "/Search/Hints": { get: { parameters: [{ name: "query", in: "query" }] } },
      "/Audio/{itemId}/stream": { get: { parameters: [{ name: "itemId", in: "path" }] } },
      "/Users/{userId}/Items/{itemId}": { get: {} },
      "/getSong": { get: { parameters: [{ name: "id", in: "query" }] } },
      "/Items/{itemId}": { delete: {} },
    },
  };

  it("offers GET operations: a search word as {query}, an id as {id}", () => {
    const ops = apiOperations(doc, "http://127.0.0.1:8096/api/v1/openapi.json", "http://127.0.0.1:8096/api/v1");
    expect(ops.gets).toBe(5);
    expect(ops.search).toEqual([{ label: "/Search/Hints", url: "{server}/Search/Hints?query={query}" },
                                { label: "/Items", url: "{server}/Items?searchTerm={query}" }]);
    expect(ops.stream).toEqual([{ label: "/Audio/{id}/stream", url: "{server}/Audio/{id}/stream" },
                                { label: "/getSong", url: "{server}/getSong?id={id}" }]);
  });

  it("reads Swagger 2's basePath, and leaves out what the address does not start", () => {
    const sw = { swagger: "2.0", basePath: "/rest", paths: { "/search3": { get: { parameters: [{ name: "query", in: "query" }] } } } };
    expect(apiOperations(sw, "http://h/swagger.json", "http://h").search[0].url).toBe("{server}/rest/search3?query={query}");
    expect(apiOperations(sw, "http://h/swagger.json", "http://h/other").search).toEqual([]);
  });

  it("asks the address unsigned and finds the description, with GETs only", async () => {
    const asked: string[] = [];
    const fake = (async (url: string, init: any) => {
      asked.push(`${init.method} ${url} ${init.headers.Authorization ?? ""}`.trim());
      if (url === "http://h:1/") return new Response("", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="x"' } });
      if (url === "http://h:1/swagger.json") return new Response(JSON.stringify(doc), { status: 200 });
      return new Response("nope", { status: 404 });
    }) as typeof fetch;
    const r = await probeServer("http://h:1", fake);
    expect(r).toMatchObject({ status: 401, scheme: "Basic", signIn: "password", api: "/swagger.json", gets: 5 });
    expect(asked.every((a) => a.startsWith("GET ") && !/Authorization/.test(a))).toBe(true);
    expect(asked).toEqual(["GET http://h:1/", "GET http://h:1/openapi.json", "GET http://h:1/swagger.json"]);
  });

  it("follows a service-desc link first, from a Link header or an HTML page", async () => {
    expect(serviceDesc('</x>; rel="next", </api/spec.json>; rel="service-desc"', "", "http://h/")).toBe("http://h/api/spec.json");
    expect(serviceDesc(null, '<head><link href="/o.json" rel="service-desc"></head>', "http://h/a/")).toBe("http://h/o.json");
    expect(serviceDesc(null, '<link rel="stylesheet" href="/s.css">', "http://h/")).toBe("");
    const asked: string[] = [];
    const fake = (async (url: string) => {
      asked.push(url);
      if (url === "http://h:1/") return new Response("<html><link rel=service-desc href=/spec/v2.json></html>", { status: 200, headers: { "content-type": "text/html" } });
      if (url === "http://h:1/spec/v2.json") return new Response(JSON.stringify(doc), { status: 200 });
      return new Response("", { status: 404 });
    }) as typeof fetch;
    const r = await probeServer("http://h:1", fake);
    expect(r.api).toBe("/spec/v2.json");
    expect(asked).toEqual(["http://h:1/", "http://h:1/spec/v2.json"]);
  });

  it("tries the usual paths in order, under the address, then its origin", async () => {
    expect(API_PATHS).toEqual(["/openapi.json", "/swagger.json", "/swagger/v1/swagger.json", "/api-docs", "/api-docs/openapi.json",
                               "/v3/api-docs", "/api/openapi.json", "/docs/openapi.json", "/.well-known/openapi.json"]);
    const asked: string[] = [];
    const fake = (async (url: string) => { asked.push(url); return new Response("", { status: 404 }); }) as typeof fetch;
    const r = await probeServer("http://h:1/music", fake);
    expect(r.api).toBeUndefined();
    expect(asked).toEqual(["http://h:1/music/", ...API_PATHS.map((p) => "http://h:1/music" + p), ...API_PATHS.map((p) => "http://h:1" + p)]);
  });

  it("says when the address does not answer, and refuses what is not an address", async () => {
    const dead = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    expect(await probeServer("http://h:1", dead)).toEqual({ search: [], stream: [], error: "No answer." });
    expect((await probeServer("ftp://h", dead)).error).toBe("Not an address.");
  });
});
