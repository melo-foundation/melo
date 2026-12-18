import { describe, it, expect } from "vitest";
import { onlyStep, tryDefinition } from "./trial";
import { answerTree } from "./tree";
import { parseMarkup } from "./markup";
import { definitionRuntime } from "./roles";
import { validateDefinition } from "./validate";
import type { CoreEnv } from "./core";
import type { Definition } from "./format";
import { checkStreamUrl } from "../manager";
import { serverReach, type ServerReach } from "../hosts";

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
function env(answer: (u: URL) => Response, network: string[], store: Record<string, unknown> = {}): CoreEnv {
  return { id: "radio", name: "Radio", fetch: (async (i: any) => answer(new URL(String(i)))) as typeof fetch,
           settings: { get: () => undefined }, rows: [], network,
           storage: { get: (k) => store[k], set: (k, v) => { store[k] = v; } } };
}
const facts = { file: "source.json", network: ["de1.api.radio-browser.info"], settingKeys: [], roles: [], hasCode: true };

describe("Try of one step", () => {
  it("reads only that step's block, so another page's unfinished one never stops it", () => {
    const def = { format: 1, auth: { type: "header" }, search: { request: { url: "x" } }, stream: { url: "{pick.url}" },
                  played: { request: { url: "y" } } } as unknown as Definition;
    expect(Object.keys(onlyStep(def, "search"))).toEqual(["format", "auth", "search"]);
    expect(Object.keys(onlyStep(def, "stream"))).toEqual(["format", "auth", "stream"]);
    expect(Object.keys(onlyStep(def, "played"))).toEqual(["format", "auth", "played"]);
    const fromRow = { ...def, stream: { url: "{row.url_resolved}" } } as unknown as Definition;
    expect(Object.keys(onlyStep(fromRow, "stream"))).toEqual(["format", "auth", "stream", "search"]);
    expect(Object.keys(onlyStep(fromRow, "search"))).toEqual(["format", "auth", "search", "stream"]);
  });
});

describe("the answer tree", () => {
  it("shows every entry of a list up to 100", () => {
    const t = answerTree(Array.from({ length: 140 }, (_, i) => ({ id: i })), "json")!;
    expect(t.c).toHaveLength(100);
    expect(t.more).toBe(40);
  });

  it("keys XML fields by their name attribute, so each doc's field reads by name", () => {
    const doc = parseMarkup("xml", `<response><result><doc><str name="identifier">a</str><str name="title">A</str></doc>`
      + `<doc><str name="title">B</str><str name="identifier">b</str></doc></result></response>`);
    const t = answerTree(doc, "xml")!;
    const docs = t.c![0].c![0].c!;
    expect(docs.map((d) => d.p)).toEqual(["/response/result/doc[1]", "/response/result/doc[2]"]);
    expect(docs[1].c!.map((c) => [c.k, c.p, c.v])).toEqual([
      ["str title", "/response/result/doc[2]/str[@name='title']", "B"],
      ["str identifier", "/response/result/doc[2]/str[@name='identifier']", "b"]]);
  });

  it("keeps entries named by an id positional", () => {
    const t = answerTree(parseMarkup("xml", `<songs><song id="1"/><song id="2"/></songs>`), "xml")!;
    expect(t.c![0].c!.map((c) => c.p)).toEqual(["/songs/song[1]", "/songs/song[2]"]);
  });
});

describe("a stream address taken from the answer", () => {
  const SEARCH = { request: { url: "https://de1.api.radio-browser.info/json/stations/byname/{query}" },
                   rows: { each: "[]", id: "stationuuid", title: "name" } };
  const stations = [{ stationuuid: "u1", name: "Jazz", url_resolved: "https://stream.jazz.example/live" },
                    { stationuuid: "u2", name: "Away", url_resolved: "https://elsewhere.example/live" }];
  const api = () => reply(stations);

  it("is a row's field: remembered at search, played from any public host", async () => {
    const def = { format: 1, search: SEARCH, stream: { url: "{row.url_resolved}" } } as Definition;
    expect(validateDefinition(def, facts)).toBeNull();
    const store: Record<string, unknown> = {};
    const h = definitionRuntime(def, env(api, ["de1.api.radio-browser.info", "*.jazz.example"], store)).handlers() as any;
    await h.search("jazz", {});
    expect((await h.resolveStream("u1", {})).url).toBe("https://stream.jazz.example/live");
    expect((await h.resolveStream("u2", {})).url).toBe("https://elsewhere.example/live");
    await expect(h.resolveStream("u9", {})).rejects.toThrow("search for this song again");
    const again = definitionRuntime(def, env(api, ["*.jazz.example"], store)).handlers() as any;
    expect((await again.resolveStream("u1", {})).url).toBe("https://stream.jazz.example/live");
  });

  it("is the pick's field, written whole", async () => {
    const def = { format: 1, stream: { request: { url: "https://de1.api.radio-browser.info/json/stations/byuuid/{id}" },
                                        pick: "[0]", url: "{pick.url_resolved}" } } as Definition;
    expect(validateDefinition(def, facts)).toBeNull();
    const h = definitionRuntime(def, env(api, ["de1.api.radio-browser.info", "stream.jazz.example"])).handlers() as any;
    expect((await h.resolveStream("u1", {})).url).toBe("https://stream.jazz.example/live");
  });

  it("tries a row's address the Try has not searched for through the Test query", async () => {
    const def = { format: 1, search: SEARCH, stream: { url: "{row.url_resolved}" } } as Definition;
    const e = { ...env(api, ["de1.api.radio-browser.info", "*.jazz.example"]), manifest: { permissions: { network: ["de1.api.radio-browser.info", "*.jazz.example"] } } };
    const r = await tryDefinition(def, { step: "stream", id: "u1", query: "jazz" }, e);
    expect([r.error, r.stream?.url, r.tree]).toEqual([undefined, "https://stream.jazz.example/live", undefined]);
  });

  it("plays as melo plays any source's stream: a local or private address only on the server", async () => {
    const at = (url: string) => () => reply([{ stationuuid: "u1", name: "Jazz", url_resolved: url }]);
    const def = { format: 1, search: SEARCH, stream: { url: "{row.url_resolved}" } } as Definition;
    const played = async (e: CoreEnv, server: ServerReach | null = null) => {
      const h = definitionRuntime(def, e).handlers() as any;
      await h.search("jazz", {});
      return checkStreamUrl((await h.resolveStream("u1", {})).url, [], server);
    };
    for (const url of ["http://127.0.0.1:8000/live", "http://10.0.0.5/live", "http://[::1]/live", "http://localhost/live",
                       "http://radio.localhost/live", "http://169.254.169.254/latest", "http://[fd00::1]/live"])
      await expect(played(env(at(url), ["de1.api.radio-browser.info"])), url).rejects.toThrow(/local or private address/);
    await expect(played(env(at("http://10.0.0.5/live"), ["de1.api.radio-browser.info", "10.0.0.5"]))).rejects.toThrow(/local or private/);
    expect(await played(env(at("http://203.0.113.7/live"), ["de1.api.radio-browser.info"]))).toBe("http://203.0.113.7/live");
    const onServer = { ...env(at("http://192.168.1.9:4533/rest/stream"), ["de1.api.radio-browser.info"]), serverKey: "server",
                       settings: { get: (k: string) => (k === "server" ? "http://192.168.1.9:4533" : undefined) } } as unknown as CoreEnv;
    expect(await played(onServer, serverReach("http://192.168.1.9:4533"))).toBe("http://192.168.1.9:4533/rest/stream");
  });

  it("is signed and asked for byte 0 only on a listed host", async () => {
    const asked: string[] = [];
    const answer = (u: URL) => { asked.push(u.hostname); return u.hostname === "de1.api.radio-browser.info" ? reply(stations) : new Response("x", { status: 206, headers: { "content-type": "audio/mpeg" } }); };
    const def = { format: 1, search: SEARCH, stream: { url: "{row.url_resolved}", check: "range" } } as Definition;
    const h = definitionRuntime(def, env(answer, ["de1.api.radio-browser.info", "*.jazz.example"])).handlers() as any;
    await h.search("jazz", {});
    expect((await h.resolveStream("u1", {})).url).toBe("https://stream.jazz.example/live");
    expect((await h.resolveStream("u2", {})).url).toBe("https://elsewhere.example/live");
    expect(asked).toEqual(["de1.api.radio-browser.info", "stream.jazz.example"]);
    const signed = definitionRuntime({ ...def, stream: { url: "{row.url_resolved}", signed: true } } as Definition,
                                     env(api, ["de1.api.radio-browser.info"])).handlers() as any;
    await signed.search("jazz", {});
    await expect(signed.resolveStream("u2", {})).rejects.toThrow("Radio: elsewhere.example is not in this plugin's manifest network allowlist");
  });

  it("written out, keeps its host in the hosts", () => {
    expect(validateDefinition({ format: 1, stream: { url: "https://elsewhere.example/{id}" } }, facts))
      .toMatch(/elsewhere\.example is not in permissions\.network/);
  });

  it("needs its pick or a list", () => {
    expect(validateDefinition({ format: 1, stream: { url: "{row.url}" } }, facts)).toMatch(/\{row\.…\} needs search or related/);
    expect(validateDefinition({ format: 1, stream: { url: "{pick.url}" } }, facts)).toMatch(/\{pick\.…\} needs stream.pick/);
  });
});
