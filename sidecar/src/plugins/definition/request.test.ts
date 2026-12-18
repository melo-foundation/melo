import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server, type IncomingMessage } from "http";
import { buildRequest, send, redact, DefinitionError, MAX_ANSWER } from "./request";
import { judge } from "./errors";
import { jsonReader } from "./path";
import { readers, parseMarkup } from "./markup";

let server: Server, base = "";
const seen: Array<{ method: string; url: string; headers: IncomingMessage["headers"]; body: string }> = [];
beforeAll(async () => {
  server = createServer((q, r) => {
    let body = "";
    q.on("data", (c) => { body += c; });
    q.on("end", () => {
      seen.push({ method: q.method!, url: q.url!, headers: q.headers, body });
      const u = new URL(q.url!, "http://x");
      if (u.pathname === "/status") { r.writeHead(Number(u.searchParams.get("s"))); r.end("{}"); return; }
      if (u.pathname === "/fail200") { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ error: u.searchParams.get("m") })); return; }
      if (u.pathname === "/busy") { r.writeHead(429, { "retry-after": "17" }); r.end(""); return; }
      if (u.pathname === "/header") { r.writeHead(200, { "x-error": "nope" }); r.end("{}"); return; }
      if (u.pathname === "/html") { r.setHeader("content-type", "text/html"); r.end("<ul><li class=a>One</li></ul>"); return; }
      if (u.pathname === "/notjson") { r.end("<html>"); return; }
      if (u.pathname === "/huge") { r.write("["); const chunk = "1,".repeat(65536); for (let i = 0; i < (MAX_ANSWER / chunk.length) + 2; i++) r.write(chunk); r.end("1]"); return; }
      r.setHeader("content-type", "application/json");
      r.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => server.close());

const vals: Record<string, unknown> = { query: "blue moon", empty: "", limit: 50, "play.atSeconds": 1700000000, "song.title": "Hey & you" };
const look = (n: string) => (n === "base" ? base : vals[n]);

describe("requests", () => {
  it("builds the URL, query, headers and a JSON body", async () => {
    const req = buildRequest({ method: "POST", url: "{base}/x?a={query}",
      query: { q: "({query}) AND c", "fl[]": ["id", "title"], skip: "{empty}", n: "{limit}" },
      headers: { "X-Title": "{song.title}" }, body: { at: "{play.atSeconds}", t: "{song.title}" } }, look);
    const a = await send(req, { fetch, name: "Test" });
    expect(a.status).toBe(200);
    const hit = seen.at(-1)!;
    expect(hit.method).toBe("POST");
    const u = new URL(hit.url, "http://x");
    expect(u.searchParams.get("a")).toBe("blue moon");
    expect(u.searchParams.get("q")).toBe("(blue moon) AND c");
    expect(u.searchParams.getAll("fl[]")).toEqual(["id", "title"]);
    expect(u.searchParams.has("skip")).toBe(false);
    expect(u.searchParams.get("n")).toBe("50");
    expect(hit.headers["x-title"]).toBe("Hey & you");
    expect(hit.headers["content-type"]).toMatch(/application\/json/);
    expect(JSON.parse(hit.body)).toEqual({ at: 1700000000, t: "Hey & you" });
  });

  it("sends a form body", async () => {
    await send(buildRequest({ method: "POST", url: "{base}/form", body: { form: { user: "{song.title}", n: "{limit}" } } }, look),
               { fetch, name: "Test" });
    const hit = seen.at(-1)!;
    expect(hit.headers["content-type"]).toMatch(/application\/x-www-form-urlencoded/);
    expect(new URLSearchParams(hit.body).get("user")).toBe("Hey & you");
  });

  it("adds sign-in query pairs and headers", async () => {
    const req = buildRequest({ url: "{base}/x" }, look, { query: [["apiKey", "k&1"]], headers: { Authorization: "Token t" } });
    await send(req, { fetch, name: "Test" });
    const hit = seen.at(-1)!;
    expect(new URL(hit.url, "http://x").searchParams.get("apiKey")).toBe("k&1");
    expect(hit.headers.authorization).toBe("Token t");
  });

  it("reads JSON, HTML and text that is not JSON", async () => {
    expect((await send(buildRequest({ url: "{base}/ok" }, look), { fetch, name: "T" })).body).toEqual({ ok: true });
    const markup = async () => ({ parseMarkup, readers });
    const h = await send(buildRequest({ url: "{base}/html" }, look), { fetch, name: "T", markup }, "html");
    expect(readers.html.text(readers.html.read(h.body, "li.a")[0])).toBe("One");
    const bad = await send(buildRequest({ url: "{base}/notjson" }, look), { fetch, name: "T" });
    expect(bad.unreadable).toBe(true);
  });

  it("stops reading an answer past the cap", async () => {
    await expect(send(buildRequest({ url: "{base}/huge" }, look), { fetch, name: "T" })).rejects.toThrow(/over 8 MB/);
  });

  it("names a server that did not answer", async () => {
    await expect(send(buildRequest({ url: "http://127.0.0.1:1/x" }, look), { fetch, name: "T" }))
      .rejects.toThrow(/^T: the server did not answer/);
  });
});

describe("error rules", () => {
  const get = (path: string) => send(buildRequest({ url: `{base}${path}` }, look), { fetch, name: "Svc" });

  it("fails a status outside 200–299 with no rule", async () => {
    expect(judge([], await get("/status?s=500"), jsonReader, "Svc")).toMatchObject({ kind: "fail", message: "Svc: the server answered 500" });
    expect(judge([], await get("/ok"), jsonReader, "Svc")).toBeNull();
  });

  it("matches a path in a 200 answer and reads its message", async () => {
    const rules = [{ when: { path: "error" }, message: "error" }];
    expect(judge(rules, await get("/fail200?m=a%20group%20is%20empty"), jsonReader, "Svc"))
      .toEqual({ kind: "fail", message: "Svc: a group is empty", status: 200 });
    expect(judge(rules, await get("/ok"), jsonReader, "Svc")).toBeNull();
  });

  it("matches is, missing, a header and a status list; the first match decides", async () => {
    const rules = [
      { when: { path: "ok", is: false }, message: "never" },
      { when: { status: [401, 403] }, signedOut: true as const },
      { when: { status: [404] }, missing: true as const },
      { when: { header: "x-error" }, message: "never" },
      { when: { status: [429] }, retryAfter: { header: "Retry-After" } },
      { when: { path: "nothing", missing: true as const }, rejected: true as const },
    ];
    expect(judge(rules, await get("/status?s=401"), jsonReader, "Svc")).toMatchObject({ kind: "signedOut" });
    expect(judge(rules, await get("/status?s=404"), jsonReader, "Svc")).toMatchObject({ kind: "missing" });
    expect(judge(rules, await get("/header"), jsonReader, "Svc")).toMatchObject({ kind: "fail" });
    expect(judge(rules, await get("/busy"), jsonReader, "Svc")).toMatchObject({ kind: "retryAfter", seconds: 17 });
    expect(judge(rules, await get("/ok"), jsonReader, "Svc")).toMatchObject({ kind: "rejected" });
  });

  it("decides signedOut and missing by a code in the answer", () => {
    const rules = [{
      when: { path: "subsonic-response.status", is: "failed" }, message: "subsonic-response.error.message",
      signedOut: { path: "subsonic-response.error.code", in: [40, 41, 44] },
      missing: { path: "subsonic-response.error.code", in: [70] },
    }];
    const answer = (code: number, message: string) => ({ status: 200, headers: new Headers(), url: "", kind: "json" as const,
      body: { "subsonic-response": { status: "failed", error: { code, message } } } });
    expect(judge(rules, answer(40, "Wrong username or password"), jsonReader, "Subsonic"))
      .toEqual({ kind: "signedOut", message: "Subsonic: Wrong username or password", status: 200 });
    expect(judge(rules, answer(70, "data not found"), jsonReader, "Subsonic")).toMatchObject({ kind: "missing" });
    expect(judge(rules, answer(0, "boom"), jsonReader, "Subsonic")).toMatchObject({ kind: "fail", message: "Subsonic: boom" });
  });

  it("fails an answer that is not what the block reads", async () => {
    expect(judge([], await get("/notjson"), jsonReader, "Svc")).toMatchObject({ kind: "fail", message: "Svc: the answer is not JSON" });
  });
});

describe("secrets", () => {
  it("are replaced in a message as written, percent-encoded and form-encoded", () => {
    const pw = "melo test pw+/=";
    const msg = `bad ${pw} at /x?p=${encodeURIComponent(pw)}&q=${new URLSearchParams({ k: pw }).toString().slice(2)}`;
    expect(redact(msg, [pw, ""])).toBe("bad … at /x?p=…&q=…");
  });

  it("a DefinitionError carries the row to fix", () => {
    const e = new DefinitionError("Svc: no server set.", { setting: "server" });
    expect(e.setting).toBe("server");
  });
});
