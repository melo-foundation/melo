import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { validateDefinition, type ManifestFacts } from "./validate";

const FIX = join(__dirname, "../../../test-fixtures/definitions");
const json = (p: string) => JSON.parse(readFileSync(join(FIX, p), "utf8"));
const IA = json("internet-archive/plugin/source.json"), ND = json("navidrome/plugin/source.json");
const iaFacts: ManifestFacts = { file: "source.json", network: ["archive.org"], settingKeys: [], roles: ["catalogue", "stream", "matcher"], hasCode: false };
const ndFacts: ManifestFacts = { file: "source.json", network: [], serverKey: "server", settingKeys: ["server", "user", "password", "apiKey"],
                                 roles: ["catalogue", "stream", "matcher"], hasCode: false };
const edit = (d: any, f: (x: any) => void) => { const c = structuredClone(d); f(c); return c; };

describe("definition checks", () => {
  it("passes both worked examples", () => {
    expect(validateDefinition(IA, iaFacts)).toBeNull();
    expect(validateDefinition(ND, ndFacts)).toBeNull();
  });

  it("names an unknown placeholder with its path", () => {
    expect(validateDefinition(edit(ND, (d) => { d.search.request.url = "{base}/search3?q={qeury}"; }), ndFacts))
      .toBe("source.json: search.request.url: unknown placeholder {qeury}");
    expect(validateDefinition(edit(ND, (d) => { d.auth.user = "{setting.usr}"; }), ndFacts))
      .toBe("source.json: auth.user: unknown placeholder {setting.usr}");
    expect(validateDefinition(edit(IA, (d) => { d.search.request.query.q = "{id}"; }), iaFacts))
      .toBe("source.json: search.request.query.q: unknown placeholder {id}");
    expect(validateDefinition(edit(IA, (d) => { d.stream.url = "https://archive.org/download/{id}/{row.name}"; }), iaFacts))
      .toBe("source.json: stream.url: unknown placeholder {row.name}");
    expect(validateDefinition(edit(ND, (d) => { d.played = { request: { method: "POST", url: "{base}/scrobble", body: { at: "{liked.on}" } } }; }),
                              ndFacts)).toBe("source.json: played.request.body.at: unknown placeholder {liked.on}");
  });

  it("needs events for a playing block when the manifest's capabilities are given", () => {
    const d = edit(ND, (x) => { x.playing = { request: { method: "POST", url: "{base}/scrobble" } }; });
    expect(validateDefinition(d, { ...ndFacts, capabilities: ["source"] })).toBe('source.json: playing: needs "events" in the manifest\'s capabilities');
    expect(validateDefinition(d, { ...ndFacts, capabilities: ["source", "events"] })).toBeNull();
    expect(validateDefinition(d, ndFacts)).toBeNull();
  });

  it("names unknown fields", () => {
    expect(validateDefinition(edit(IA, (d) => { d.serach = d.search; }), iaFacts)).toBe("source.json: unknown field serach");
    expect(validateDefinition(edit(IA, (d) => { d.search.rows.titel = "title"; }), iaFacts)).toBe("source.json: search.rows: unknown field titel");
    expect(validateDefinition(edit(ND, (d) => { d.errors[0].when.code = 1; }), ndFacts)).toBe("source.json: errors[0].when: unknown field code");
  });

  it("refuses a literal host outside permissions.network, and {server} without a server row", () => {
    expect(validateDefinition(IA, { ...iaFacts, network: ["example.org"] }))
      .toBe("source.json: search.request.url: archive.org is not in permissions.network");
    expect(validateDefinition(IA, { ...iaFacts, network: ["*.archive.org"] })).toBeNull();
    expect(validateDefinition(edit(IA, (d) => { d.search.request.url = "https://{setting.host}/x"; }), { ...iaFacts, settingKeys: ["host"] }))
      .toBe("source.json: search.request.url: the host must be written out, or the address must start with {server}");
    expect(validateDefinition(edit(IA, (d) => { d.search.request.url = "ftp://archive.org/x"; }), iaFacts)).toMatch(/must start with http/);
    expect(validateDefinition(edit(IA, (d) => { d.search.request.url = "{query}"; }), iaFacts)).toMatch(/must start with http/);
    expect(validateDefinition(ND, { ...ndFacts, serverKey: undefined })).toBe("source.json: base: {server} needs permissions.server in the manifest");
  });

  it("refuses another format", () => {
    expect(validateDefinition({ ...IA, format: 2 }, iaFacts)).toBe("source.json: format: must be 1");
    expect(validateDefinition([], iaFacts)).toBe("source.json: must be an object");
  });

  it("needs a block for each role unless code covers it", () => {
    expect(validateDefinition(edit(IA, (d) => { delete d.stream; }), iaFacts)).toBe("source.json: a stream source needs stream");
    expect(validateDefinition(edit(IA, (d) => { delete d.stream; }), { ...iaFacts, hasCode: true })).toBeNull();
    expect(validateDefinition(IA, { ...iaFacts, roles: ["stream", "library"] })).toBe("source.json: a library source needs code: give the manifest entry.sidecar");
    expect(validateDefinition(edit(IA, (d) => { delete d.search; }), { ...iaFacts, roles: ["stream"] })).toBe("source.json: match: needs a search block");
  });

  it("checks paths in the block's own language", () => {
    expect(validateDefinition(edit(IA, (d) => { d.search.rows.each = "response.docs["; }), iaFacts)).toMatch(/^source.json: search.rows.each: .*\[ without \]/);
    expect(validateDefinition(edit(IA, (d) => { d.search.request.answer = "xml"; d.search.rows.each = "//doc/count(a)"; }), iaFacts))
      .toMatch(/^source.json: search.rows.each: .*functions are not available/);
    expect(validateDefinition(edit(IA, (d) => { d.search.request.answer = "xml"; d.search.rows = { each: "//doc", id: "@id", title: "title" }; }),
                              iaFacts)).toBeNull();
  });

  it("refuses a signed stream whose sign-in cannot travel in the address", () => {
    expect(validateDefinition(edit(ND, (d) => { d.auth = { type: "header", name: "X-Token", value: "{setting.apiKey}" }; }), ndFacts))
      .toMatch(/^source.json: stream.signed: needs a sign-in that travels in the address/);
  });

  it("allows each only in playedMany, and a body only with POST, PUT or DELETE", () => {
    const pm = { request: { method: "POST", url: "{base}/x", body: { payload: { each: "plays", as: { t: "{song.title}", at: "{play.at}" } } } } };
    expect(validateDefinition(edit(ND, (d) => { d.playedMany = pm; }), ndFacts)).toBeNull();
    expect(validateDefinition(edit(ND, (d) => { d.played = pm; }), ndFacts)).toBe("source.json: played.request.body.payload: each: plays is only for playedMany");
    expect(validateDefinition(edit(ND, (d) => { d.check.request.body = { a: 1 }; }), ndFacts)).toBe("source.json: check.request.body: needs method POST, PUT or DELETE");
  });

  it("checks sign-in blocks", () => {
    const login = { type: "login", request: { method: "POST", url: "{server}/login", body: { u: "{setting.user}", p: "{setting.password}" } },
                    token: "token", send: { type: "header", name: "Authorization", value: "Bearer {token}" } };
    expect(validateDefinition(edit(ND, (d) => { d.auth = login; delete d.stream.signed; }), ndFacts)).toBeNull();
    expect(validateDefinition(edit(ND, (d) => { d.auth = { ...login, send: { ...login.send, value: "{tokn}" } }; delete d.stream.signed; }), ndFacts))
      .toBe("source.json: auth.send.value: unknown placeholder {tokn}");
    expect(validateDefinition(edit(ND, (d) => { d.auth.type = "oauth"; }), ndFacts)).toMatch(/^source.json: auth.type: must be one of/);
    expect(validateDefinition(edit(ND, (d) => { d.auth = { type: "query", name: "k", value: "{token}" }; }), ndFacts))
      .toBe("source.json: auth.value: unknown placeholder {token}");
  });

  it("checks pages", () => {
    expect(validateDefinition(edit(ND, (d) => { d.search.pages = { type: "offset", limit: 500 }; }), ndFacts)).toBe("source.json: search.pages.limit: must be 1 to 100");
    expect(validateDefinition(edit(ND, (d) => { d.search.pages = { type: "cursor" }; }), ndFacts)).toMatch(/^source.json: search.pages.next: must be a path/);
    expect(validateDefinition(edit(ND, (d) => { d.search.pages = { type: "offset", first: 1 }; }), ndFacts)).toBe("source.json: search.pages: unknown field first");
  });
});

describe("a live stream block", () => {
  it("takes live as true or false only", () => {
    expect(validateDefinition(edit(IA, (d) => { d.stream.live = true; }), iaFacts)).toBeNull();
    expect(validateDefinition(edit(IA, (d) => { d.stream.live = "yes"; }), iaFacts)).toMatch(/stream\.live.*true or false/);
  });
});
