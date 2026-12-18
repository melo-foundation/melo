import { describe, it, expect, afterEach, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "fs";
import { execSync } from "child_process";
import { createServer } from "http";
import { join, resolve } from "path";

import { loadPluginDir } from "./manifest";
import { initPlugins, listPlugins, sourceList, pluginSearch, pluginResolveStream, pluginSignPicture, pictureServers,
         _resetForTests } from "./manager";
import { EMPTY_GRANTS } from "./permissions";
import { normalizeQuality } from "../songs/model";
import { tempDir } from "../test-temp";

const PLUGIN_DIR = resolve(__dirname, "../../../plugins/plex");
const HAS_PLUGIN = existsSync(join(PLUGIN_DIR, "manifest.json"));
const FIXTURES = resolve(__dirname, "../../test-fixtures/plex");
const origFetch = globalThis.fetch;

type SourceDef = {
  id: string; name: string; download?: boolean;
  search: (q: string, opts?: { continuation?: string }) => Promise<any>;
  resolveStream: (id: string, o?: { for?: string; transcode?: { codec: string; bitrate?: number } }) => Promise<any>;
  signUrl: (url: string) => Promise<string>;
};

const SERVER = "http://192.168.1.5:32400";
const TOKEN = "xYz-PlexT0ken+/=";
const settings = { server: SERVER, token: TOKEN };
const forms = (s: string) => [s, encodeURIComponent(s), new URLSearchParams({ k: s }).toString().slice(2)];
const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
const MISSING = HAS_PLUGIN ? readFileSync(join(FIXTURES, "missing.html"), "utf8") : "";
const UNAUTHORIZED = "<html><head><title>Unauthorized</title></head><body><h1>401 Unauthorized</h1></body></html>";

const FIRST = "3", SIXTH = "12", FIRST_THUMB = "/library/metadata/2/thumb/1796237146";
const FIRST_PART = "/library/parts/1/1796237139/file.flac";

async function loadPlex(values: Record<string, string>) {
  const mod = await import(resolve(PLUGIN_DIR, "main.js"));
  let source: SourceDef | null = null;
  const logs: string[] = [];
  const storage = new Map<string, unknown>();
  const melo = {
    registerSource(def: SourceDef) { source = def; },
    storage: { get: (k: string) => storage.get(k), set: (k: string, v: unknown) => { storage.set(k, v); } },
    settings: { get: (k: string) => values[k], all: () => ({ ...values }), set: async () => {}, on: () => {} },
    log: (...a: unknown[]) => logs.push(a.map(String).join(" ")),
  };
  await mod.default(melo);
  return { source: source!, logs, storage };
}

type Call = { url: URL; accept: string };
const calls: Call[] = [];
type Answer = { status?: number; body?: unknown; text?: string };
function answers(answer: (c: Call) => Answer) {
  calls.length = 0;
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const c: Call = { url: new URL(String(input)), accept: new Headers(init.headers).get("accept") ?? "" };
    calls.push(c);
    const a = answer(c);
    const text = a.text ?? JSON.stringify(a.body ?? {});
    return new Response(text, { status: a.status ?? 200, headers: { "content-type": a.text ? "text/html" : "application/json" } });
  }) as any;
}

function withStream(fields: Record<string, unknown>, name = "track.json") {
  const body = fixture(name);
  const part = body.MediaContainer.Metadata[0].Media[0].Part[0];
  part.Stream = [{ streamType: 1, codec: "mjpeg" }, { streamType: 2, ...fields }];
  return body;
}

function withPart(fields: Record<string, unknown>) {
  const body = fixture("track.json");
  Object.assign(body.MediaContainer.Metadata[0].Media[0].Part[0], fields);
  return body;
}

let accepted = TOKEN;
function library(c: Call): Answer {
  if (c.url.searchParams.get("X-Plex-Token") !== accepted) return { status: 401, text: UNAUTHORIZED };
  const p = c.url.pathname.replace(/^\/plex/, "");
  if (p === "/search") return { body: fixture("search.json") };
  if (p === "/library/sections") return { body: { MediaContainer: { size: 0 } } };
  if (p === `/library/metadata/${FIRST}`) return { body: fixture("track.json") };
  if (p === `/library/metadata/${SIXTH}`) return { body: fixture("compilation.json") };
  return { status: 404, text: MISSING };
}

afterEach(() => { globalThis.fetch = origFetch; accepted = TOKEN; });

describe.skipIf(!HAS_PLUGIN)("Plex plugin manifest", () => {
  it("loads with its server row and token", async () => {
    const loaded = loadPluginDir(PLUGIN_DIR);
    expect(loaded.error).toBeNull();
    expect(loaded.warnings).toEqual([]);
    const m = loaded.manifest!;
    expect(m.id).toBe("plex");
    expect(m.name).toBe("Plex");
    const cd = { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 16, estimated: true };
    expect(m.source).toEqual({ download: true, listsQuality: true, roles: ["stream", "catalogue", "library"],
      quality: { typical: cd, streams: [cd, { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: true }] } });
    expect(loaded.notes ?? []).toEqual([]);
    expect(m.permissions).toEqual({ server: "server" });
    expect(m.settings.map((s: any) => [s.key, s.type])).toEqual([["server", "text"], ["token", "secret"]]);
    const { VERSION } = await import(resolve(PLUGIN_DIR, "main.js"));
    expect(VERSION).toBe(m.version);
  });
});

describe.skipIf(!HAS_PLUGIN)("Plex plugin", () => {
  it("search maps tracks", async () => {
    answers(library);
    const { source } = await loadPlex({ ...settings, server: `${SERVER}/plex/` });
    const r = await source.search("Fi");
    expect(calls).toHaveLength(1);
    const q = calls[0].url;
    expect(q.origin + q.pathname).toBe(`${SERVER}/plex/search`);
    expect(Object.fromEntries(q.searchParams)).toEqual({
      type: "10", query: "Fi", "X-Plex-Container-Start": "0", "X-Plex-Container-Size": "50", "X-Plex-Token": TOKEN,
    });
    expect(calls[0].accept).toBe("application/json");
    expect(r.continuation).toBeNull();
    expect(r.tracks).toEqual([
      { id: "plex:11", source: "plex", title: "Fifth", channel: "Gamma Solo", artists: ["Gamma Solo"], album: "Gamma Mix", duration: 30,
        uploaded: "2026-12-02T18:45:41.000Z", quality: { codec: "flac", lossless: true, channels: 2, estimated: false } },
      { id: `plex:${FIRST}`, source: "plex", title: "First", channel: "Alpha Band", artists: [{ name: "Alpha Band", id: "1" }], album: "Alpha",
        duration: 30, thumbnail: `${SERVER}/plex${FIRST_THUMB}`, uploaded: "2026-12-02T18:45:39.000Z",
        quality: { codec: "flac", lossless: true, channels: 2, estimated: false } },
    ]);
    for (const t of r.tracks) for (const leak of [...forms(TOKEN), "X-Plex-Token"]) expect(JSON.stringify(t)).not.toContain(leak);
  });

  it("a row keeps its picture only when it is on the server", async () => {
    const body = fixture("search.json");
    const [fifth, first] = body.MediaContainer.Metadata;
    body.MediaContainer.Metadata = [
      { ...first, ratingKey: "../accounts" }, { ...first, type: "album" },
      { ...first, ratingKey: "88", thumb: "http://elsewhere.example/x.jpg", parentThumb: undefined },
      { ...first, ratingKey: "89", thumb: undefined },
      fifth,
    ];
    answers(() => ({ body }));
    const { source } = await loadPlex(settings);
    const r = await source.search("x");
    expect(r.tracks.map((t: any) => [t.id, t.thumbnail])).toEqual([
      ["plex:88", undefined], ["plex:89", `${SERVER}${FIRST_THUMB}`], ["plex:11", undefined],
    ]);
  });

  it("paging never repeats page 1", async () => {
    answers((c) => ({ body: fixture(c.url.searchParams.get("X-Plex-Container-Start") === "0" ? "search-page-1.json" : "search-page-2.json") }));
    const { source } = await loadPlex(settings);
    const first = await source.search("Fi");
    expect(first.tracks.map((t: any) => t.id)).toEqual(["plex:11"]);
    expect(first.continuation).toBe("1");
    const next = await source.search("Fi", { continuation: first.continuation });
    expect(calls[1].url.searchParams.get("X-Plex-Container-Start")).toBe("1");
    expect(next.tracks.map((t: any) => t.id)).toEqual([`plex:${FIRST}`]);
    expect(next.continuation).toBeNull();

    answers(() => ({ body: fixture("search-page-1.json") }));
    expect(await source.search("Fi", { continuation: "1" })).toEqual({ tracks: [], continuation: null });

    const bare = (name: string) => { const b = fixture(name); delete b.MediaContainer.offset; return b; };
    answers((c) => ({ body: bare(c.url.searchParams.get("X-Plex-Container-Start") === "0" ? "search-page-1.json" : "search-page-2.json") }));
    const p1 = await source.search("Fi");
    expect(p1.continuation).toBe("1");
    const p2 = await source.search("Fi", { continuation: p1.continuation });
    expect(p2.tracks.map((t: any) => t.id)).toEqual([`plex:${FIRST}`]);
    expect(p2.continuation).toBeNull();

    const full = fixture("search.json");
    const one = full.MediaContainer.Metadata[1];
    full.MediaContainer = { size: 50, Metadata: Array.from({ length: 50 }, (_, i) => ({ ...one, ratingKey: String(100 + i) })) };
    answers(() => ({ body: full }));
    expect((await source.search("x")).continuation).toBe("50");
  });

  it("resolveStream plays the part directly", async () => {
    answers(library);
    const { source } = await loadPlex({ ...settings, server: `${SERVER}/plex` });
    const r = await source.resolveStream(`plex:${FIRST}`);
    expect(calls).toHaveLength(1);
    const look = calls[0].url;
    expect(look.origin + look.pathname).toBe(`${SERVER}/plex/library/metadata/${FIRST}`);
    expect(Object.fromEntries(look.searchParams)).toEqual({ checkFiles: "1", "X-Plex-Token": TOKEN });
    expect(calls[0].accept).toBe("application/json");
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe(`${SERVER}/plex${FIRST_PART}`);
    expect(Object.fromEntries(u.searchParams)).toEqual({ "X-Plex-Token": TOKEN });
    expect(r).toMatchObject({ duration: 30, title: "First", channel: "Alpha Band", ext: "flac" });
    expect(calls.some((c) => c.url.pathname.includes("/library/parts/"))).toBe(false);
  });

  describe("a conversion melo asks for", () => {
    const DECISION = "/music/:/transcode/universal/decision";
    const decided = (code: number, text: string) => ({ body: { MediaContainer: { generalDecisionCode: code, generalDecisionText: text } } });
    const converting = (answer: Answer) => (c: Call) =>
      c.url.pathname.replace(/^\/plex/, "") === DECISION && c.url.searchParams.get("X-Plex-Token") === accepted ? answer : library(c);

    it("goes through the universal transcoder with a profile for the format", async () => {
      answers(converting(decided(1001, "Direct play not available; Conversion OK.")));
      const { source, storage } = await loadPlex({ ...settings, server: `${SERVER}/plex` });
      const flac = await source.resolveStream(`plex:${FIRST}`, { transcode: { codec: "flac" } });
      const u = new URL(flac.url);
      expect(u.origin + u.pathname).toBe(`${SERVER}/plex/music/:/transcode/universal/start.flac`);
      const q = Object.fromEntries(u.searchParams);
      expect(q).toMatchObject({ path: `/library/metadata/${FIRST}`, mediaIndex: "0", partIndex: "0", protocol: "http",
                                directPlay: "0", directStream: "0", "X-Plex-Client-Profile-Name": "Generic", "X-Plex-Token": TOKEN,
                                "X-Plex-Client-Profile-Extra":
                                  "add-transcode-target(type=musicProfile&context=streaming&protocol=http&container=flac&audioCodec=flac)" });
      expect(q["X-Plex-Client-Identifier"]).toMatch(/^melo-[0-9a-f]{16}$/);
      expect(q.session).toMatch(/^[0-9a-f-]{36}$/);
      const asked = calls.find((c) => c.url.pathname.endsWith("/decision"))!.url;
      expect(asked.searchParams.get("X-Plex-Client-Profile-Extra")).toBe(q["X-Plex-Client-Profile-Extra"]);
      expect(flac).toMatchObject({ ext: "flac", mime: "audio/flac", duration: 30, quality: { codec: "flac", lossless: true, estimated: true } });
      const opus = await source.resolveStream(`plex:${FIRST}`, { transcode: { codec: "opus", bitrate: 192 } });
      const o = new URL(opus.url);
      expect(o.pathname).toBe("/plex/music/:/transcode/universal/start.ogg");
      expect(o.searchParams.get("musicBitrate")).toBe("192");
      expect(o.searchParams.get("X-Plex-Client-Profile-Extra")).toContain("container=ogg&audioCodec=opus");
      expect(opus).toMatchObject({ ext: "opus", mime: "audio/ogg", quality: { codec: "opus", lossless: false, bitrate: 192, sampleRate: 48000 } });
      expect(o.searchParams.get("session")).not.toBe(q.session);
      expect(o.searchParams.get("X-Plex-Client-Identifier")).toBe(q["X-Plex-Client-Identifier"]);
      expect([...storage]).toEqual([]);
    });

    it("a server that will not convert says so", async () => {
      answers(converting(decided(2000, "Neither direct play nor conversion is available.")));
      const { source } = await loadPlex(settings);
      await expect(source.resolveStream(`plex:${FIRST}`, { transcode: { codec: "flac" } }))
        .rejects.toThrow("Plex: the server cannot convert this song: Neither direct play nor conversion is available.");
      answers(converting({ status: 400, text: "<html>Bad Request</html>" }));
      await expect(source.resolveStream(`plex:${FIRST}`, { transcode: { codec: "flac" } }))
        .rejects.toThrow("Plex: the server cannot convert this song");
    });
  });

  it("a track whose file is gone says so", async () => {
    let body: any = withPart({ exists: false, accessible: false });
    answers(() => ({ body }));
    const { source } = await loadPlex(settings);
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server has no such track$/);
    body = withPart({ exists: "0", accessible: "0" });
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server has no such track$/);
    body = withPart({ exists: true, accessible: true });
    expect((await source.resolveStream(`plex:${FIRST}`)).title).toBe("First");
  });

  it("a compilation track plays under its own artist", async () => {
    answers(library);
    const { source } = await loadPlex(settings);
    expect(await source.resolveStream(`plex:${SIXTH}`)).toMatchObject({ title: "Sixth", channel: "Delta Duo" });
  });

  it("resolveStream takes a track with a part on the server only", async () => {
    answers(library);
    const { source } = await loadPlex(settings);
    await expect(source.resolveStream("plex:999999")).rejects.toThrow(/^Plex: the server has no such track$/);
    let body: any;
    answers(() => ({ body }));
    body = fixture("track.json");
    body.MediaContainer.Metadata[0].type = "album";
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server has no such track$/);
    await expect(source.resolveStream("plex:99")).rejects.toThrow(/^Plex: the server has no such track$/);
    for (const key of ["http://elsewhere.example/library/parts/1/file.flac", "/library/parts/../../accounts", "/accounts/1",
                       "/library/parts/1/file.flac?X-Plex-Token=other", "//elsewhere.example/library/parts/1/x.flac",
                       "/library/parts/1/%2e%2e/%2E%2E/%2e%2e/accounts"]) {
      body = withPart({ key });
      await expect(source.resolveStream(`plex:${FIRST}`), key).rejects.toThrow(/^Plex: the server has no such track$/);
    }
    const asked = calls.length;
    for (const bad of ["plex:", "plex:../../accounts", "plex:3?x=1", "plex:12a"])
      await expect(source.resolveStream(bad), bad).rejects.toThrow(/^Plex: /);
    expect(calls).toHaveLength(asked);
  });

  it("quality comes from the audio stream", async () => {
    answers(library);
    const { source } = await loadPlex(settings);
    const { quality } = await source.resolveStream(`plex:${FIRST}`);
    const want = { codec: "flac", bitrate: 1044, sampleRate: 48000, channels: 2, bitDepth: 24, lossless: true,
                   loudness: -13.96, peak: 0.687635, estimated: false };
    expect(quality).toEqual(want);
    expect(normalizeQuality(quality)).toEqual(want);
  });

  it("a ReplayGain-style album gain is the album's loudness", async () => {
    answers(() => ({ body: fixture("track-replaygain.json") }));
    const { source } = await loadPlex(settings);
    const { quality } = await source.resolveStream(`plex:${FIRST}`);
    expect(quality).toMatchObject({ loudness: -13.96, peak: 0.687635, albumLoudness: -16.01, albumPeak: 0.687635 });
    expect(normalizeQuality(quality)).toMatchObject({ albumLoudness: -16.01, albumPeak: 0.687635 });
  });

  it.each([
    [{ codec: "mp3", bitrate: 320, samplingRate: 44100, channels: 2 },
     { codec: "mp3", bitrate: 320, sampleRate: 44100, channels: 2, lossless: false }],
    [{ codec: "alac", bitrate: 2304, samplingRate: 96000, channels: 2, bitDepth: 24, loudness: -12.25, gain: -5.75 },
     { codec: "alac", bitrate: 2304, sampleRate: 96000, channels: 2, bitDepth: 24, lossless: true, loudness: -12.25 }],
    [{ codec: "aac", bitrate: 256, samplingRate: 44100, channels: 2, loudness: "54.41", peak: "3912.096191",
       gain: "-51.00", albumGain: "-50.00", albumPeak: "15606.759766" },
     { codec: "aac", bitrate: 256, sampleRate: 44100, channels: 2, lossless: false }],
    [{ codec: "pcm", samplingRate: 44100, channels: 2, bitDepth: 16 },
     { codec: "pcm", sampleRate: 44100, channels: 2, bitDepth: 16, lossless: true }],
    [{ codec: "opus", bitrate: 0, samplingRate: 48000, channels: 2, bitDepth: 0 },
     { codec: "opus", sampleRate: 48000, channels: 2, lossless: false }],
  ])("quality of %j", async (stream, want) => {
    const body = withStream(stream);
    body.MediaContainer.Metadata[0].Media[0] = { id: 1, Part: body.MediaContainer.Metadata[0].Media[0].Part };
    answers(() => ({ body }));
    const { source } = await loadPlex(settings);
    expect((await source.resolveStream(`plex:${FIRST}`)).quality).toEqual({ ...want, estimated: false });
  });

  it("a part without streams takes the media's figures", async () => {
    const body = fixture("search-page-2.json");
    answers(() => ({ body }));
    const { source } = await loadPlex(settings);
    expect((await source.resolveStream(`plex:${FIRST}`)).quality)
      .toEqual({ codec: "flac", channels: 2, lossless: true, estimated: false });
  });

  it("ext comes from the file, else the container", async () => {
    let body = withPart({ file: "/music/a/b.M4A", container: "mp4" });
    answers(() => ({ body }));
    const { source } = await loadPlex(settings);
    expect((await source.resolveStream(`plex:${FIRST}`)).ext).toBe("m4a");
    body = withPart({ file: undefined, container: "mp4" });
    expect((await source.resolveStream(`plex:${FIRST}`)).ext).toBe("m4a");
    body = withPart({ file: undefined, container: "asf" });
    expect((await source.resolveStream(`plex:${FIRST}`)).ext).toBe("wma");
    body = withPart({ file: undefined, container: undefined });
    expect((await source.resolveStream(`plex:${FIRST}`)).ext).toBeUndefined();
  });

  it("a missing token names itself, and an unread one names the keyring", async () => {
    globalThis.fetch = vi.fn() as any;
    for (const [token, msg] of [[undefined, /^Plex: the keyring has not answered yet\. Unlock it, then try again\.$/],
                                ["", /^Plex: no token set\.$/],
                                ["  ", /^Plex: no token set\.$/]] as const) {
      const { source } = await loadPlex({ server: SERVER, ...(token === undefined ? {} : { token }) });
      for (const call of [() => source.search("a"), () => source.resolveStream(`plex:${FIRST}`),
                          () => source.signUrl(`${SERVER}${FIRST_THUMB}`)])
        await expect(call()).rejects.toThrow(msg);
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("without a server it says so; a password in the address is refused", async () => {
    globalThis.fetch = vi.fn() as any;
    for (const [values, msg] of [[{ ...settings, server: "" }, /^Plex: no server set\.$/],
                                 [{ ...settings, server: "ftp://plex.example.com" }, /^Plex: not a server address\.$/],
                                 [{ ...settings, server: "https://u:p@plex.example.com/" }, /^Plex: put the token in its own field\.$/]] as const) {
      const { source } = await loadPlex(values as any);
      await expect(source.search("a")).rejects.toThrow(msg);
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("signUrl adds the token to a picture on the server", async () => {
    const { source } = await loadPlex({ ...settings, server: `${SERVER}/plex` });
    for (const picture of [`${SERVER}/plex${FIRST_THUMB}`, `${SERVER}/plex/library/metadata/1/art/1796237146`,
                           `${SERVER}/plex/library/metadata/2/thumb`]) {
      const u = new URL(await source.signUrl(picture));
      expect(u.origin + u.pathname).toBe(new URL(picture).origin + new URL(picture).pathname);
      expect(Object.fromEntries(u.searchParams)).toEqual({ "X-Plex-Token": TOKEN });
    }
    for (const other of [`http://192.168.1.6:32400/plex${FIRST_THUMB}`, `${SERVER}${FIRST_THUMB}`,
                         "not a url", `${SERVER}/plex${FIRST_PART}`, `${SERVER}/plex/accounts`,
                         `${SERVER}/plex/library/metadata/2`, `${SERVER}/plex/library/metadata/2/thumb/../../../../accounts`,
                         `${SERVER}/plex/photo/:/transcode?url=http://169.254.169.254/`, `${SERVER}/plex/:/prefs?FriendlyName=x`,
                         `${SERVER}/plex/:/resources/DefaultAlbumCover.png`, `${SERVER}/plex${FIRST_THUMB}?X-Plex-Token=other`])
      await expect(source.signUrl(other), other).rejects.toThrow(/^Plex: /);
  });

  it("a refused token is not sent again until the settings change", async () => {
    accepted = "the right one";
    answers(library);
    const values = { ...settings };
    const { source } = await loadPlex(values);
    for (const call of [() => source.search("a"), () => source.search("b"), () => source.resolveStream(`plex:${FIRST}`),
                        () => source.signUrl(`${SERVER}${FIRST_THUMB}`)])
      await expect(call()).rejects.toMatchObject({ message: "Plex: the server refused the token.", setting: "token" });
    expect(calls).toHaveLength(1);
    values.token = "still wrong";
    await expect(source.search("a")).rejects.toThrow(/refused the token/);
    await expect(source.search("a")).rejects.toThrow(/refused the token/);
    expect(calls).toHaveLength(2);
    values.server = "http://192.168.1.6:32400";
    await expect(source.search("a")).rejects.toThrow(/refused the token/);
    expect(calls).toHaveLength(3);
    values.token = accepted;
    expect((await source.search("a")).tracks).toHaveLength(2);
  });

  it("a 401 on one track refuses the token only when the server refuses it everywhere", async () => {
    answers((c) => (c.url.pathname === `/library/metadata/${FIRST}` ? { status: 401, text: UNAUTHORIZED } : library(c)));
    const { source } = await loadPlex(settings);
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server has no such track$/);
    expect(calls.map((c) => c.url.pathname)).toEqual([`/library/metadata/${FIRST}`, "/library/sections"]);
    expect((await source.search("Fi")).tracks).toHaveLength(2);
    answers((c) => (c.url.pathname === `/library/metadata/${FIRST}` ? { status: 403, text: "" } : library(c)));
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server has no such track$/);

    accepted = "another";
    answers(library);
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toMatchObject({ message: "Plex: the server refused the token.", setting: "token" });
    await expect(source.search("Fi")).rejects.toMatchObject({ message: "Plex: the server refused the token.", setting: "token" });
    expect(calls.map((c) => c.url.pathname)).toEqual([`/library/metadata/${FIRST}`, "/library/sections"]);
  });

  it("a 403 everywhere is the server refusing, not a missing track", async () => {
    answers((c) => (c.url.pathname === "/search" ? library(c) : { status: 403, text: "" }));
    const { source } = await loadPlex(settings);
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server refused the request; try again in a moment$/);
    expect(calls.map((c) => c.url.pathname)).toEqual([`/library/metadata/${FIRST}`, "/library/sections"]);
    answers(library);
    expect((await source.resolveStream(`plex:${FIRST}`)).title).toBe("First");
  });

  it("a token changed during a call goes nowhere", async () => {
    const values = { ...settings };
    answers((c) => { const a = library(c); values.token = "changed"; return a; });
    const { source } = await loadPlex(values);
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server changed, try again$/);
  });

  it("a server changed during a call gets no token and no rows", async () => {
    const values = { ...settings };
    answers((c) => { values.server = "http://192.168.1.6:32400"; return library(c); });
    const { source } = await loadPlex(values);
    await expect(source.resolveStream(`plex:${FIRST}`)).rejects.toThrow(/^Plex: the server changed, try again$/);
    values.server = SERVER;
    await expect(source.search("x")).rejects.toThrow(/^Plex: the server changed, try again$/);
    expect(calls.map((c) => c.url.origin)).toEqual([SERVER, SERVER]);
  });

  it("the old token never goes to a new server", async () => {
    answers(library);
    const values = { ...settings };
    const { source } = await loadPlex(values);
    await source.search("x");
    values.server = "http://192.168.1.6:32400";
    values.token = "new-token";
    answers(() => ({ body: { MediaContainer: { size: 0, totalSize: 0, offset: 0 } } }));
    await source.search("x");
    expect(calls.map((c) => [c.url.origin, c.url.searchParams.get("X-Plex-Token")])).toEqual([["http://192.168.1.6:32400", "new-token"]]);
  });

  it("an error names no credential", async () => {
    answers((c) => ({ status: 500, text: `<html><body>bad ${c.url.href} ${forms(TOKEN).join(" ")}</body></html>` }));
    const { source, logs } = await loadPlex(settings);
    for (const e of [await source.search("x").catch((x: Error) => x), await source.resolveStream(`plex:${FIRST}`).catch((x: Error) => x)]) {
      expect(e.message).toBe("Plex: the server answered 500");
    }
    answers((c) => ({ status: 400, body: { errors: [{ code: 1000, message: `bad ${c.url.search} ${forms(TOKEN).join(" ")}`, status: 400 }] } }));
    const e: Error = await source.search("x").catch((x: Error) => x);
    expect(e.message).toMatch(/^Plex: bad /);
    for (const leak of forms(TOKEN)) expect(e.message).not.toContain(leak);
    expect(logs.join("\n")).not.toContain(TOKEN);

    globalThis.fetch = vi.fn(async (input: any) => { throw new TypeError(`Failed to parse URL from ${input}`); }) as any;
    for (const x of [await source.search("a").catch((y: Error) => y), await source.resolveStream(`plex:${FIRST}`).catch((y: Error) => y)]) {
      expect(x.message).toMatch(/^Plex: the server did not answer/);
      for (const leak of forms(TOKEN)) expect(x.message).not.toContain(leak);
    }
  });

  it("keeps nothing in storage", async () => {
    answers(library);
    const { source, storage } = await loadPlex(settings);
    await source.search("x");
    await source.resolveStream(`plex:${FIRST}`);
    expect([...storage]).toEqual([]);
  });
});

describe.skipIf(!HAS_PLUGIN)("Plex list", () => {
  const track = (k: number) => ({ type: "track", ratingKey: String(k), title: `T${k}` });
  it("pages every track of each music library, then the next library", async () => {
    answers((c) => {
      const p = c.url.pathname;
      if (p === "/library/sections") return { body: { MediaContainer: { Directory: [{ key: "1", type: "artist" }, { key: "2", type: "movie" }, { key: "5", type: "artist" }] } } };
      const start = Number(c.url.searchParams.get("X-Plex-Container-Start"));
      if (p === "/library/sections/1/all") return { body: { MediaContainer: { totalSize: 502, offset: start,
        Metadata: start === 0 ? Array.from({ length: 500 }, (_, i) => track(i + 1)) : [track(501), track(502)] } } };
      if (p === "/library/sections/5/all") return { body: { MediaContainer: { totalSize: 1, Metadata: [track(900)] } } };
      return { status: 404, text: MISSING };
    });
    const { source } = await loadPlex(settings);
    const seen: string[] = [];
    const conts: (string | null)[] = [];
    let c: string | undefined;
    do {
      const r = await (source as any).list({ continuation: c });
      seen.push(...r.tracks.map((t: any) => t.id));
      conts.push(r.continuation);
      c = r.continuation ?? undefined;
    } while (c);
    expect(conts).toEqual(["0:500", "1:0", null]);
    expect(seen).toHaveLength(503);
    expect(seen.at(-1)).toBe("plex:900");
    const asked = calls.find((x) => x.url.pathname === "/library/sections/1/all")!.url.searchParams;
    expect(asked.get("type")).toBe("10");
  });

  it("playlists leave out smart ones; a playlist pages", async () => {
    answers((c) => c.url.pathname === "/playlists"
      ? { body: { MediaContainer: { Metadata: [{ ratingKey: "7", title: "Road", leafCount: 2, thumb: "/library/metadata/7/thumb/1" },
                                                { ratingKey: "8", title: "Smart", smart: true }] } } }
      : { body: { MediaContainer: { totalSize: 2, Metadata: [track(1), track(2)] } } });
    const { source } = await loadPlex(settings);
    const pls = await (source as any).playlists({});
    expect(calls[0].url.searchParams.get("playlistType")).toBe("audio");
    expect(pls.playlists.map((p: any) => [p.id, p.title, p.count])).toEqual([["7", "Road", 2]]);
    expect(pls.playlists[0].thumbnail).toBe(`${SERVER}/library/metadata/7/thumb/1`);
    const one = await (source as any).playlist("7", {});
    expect(one.tracks.map((t: any) => t.id)).toEqual(["plex:1", "plex:2"]);
    expect(one.continuation).toBeNull();
  });
});

describe.skipIf(!HAS_PLUGIN)("Plex browse", () => {
  const track = (k: number) => ({ type: "track", ratingKey: String(k), title: `T${k}` });
  it("lists the artists of each music library, an artist's albums and an album's tracks", async () => {
    answers((c) => {
      const p = c.url.pathname;
      if (p === "/library/sections") return { body: { MediaContainer: { Directory: [{ key: "1", type: "artist" }, { key: "5", type: "artist" }] } } };
      const start = Number(c.url.searchParams.get("X-Plex-Container-Start"));
      if (p === "/library/sections/1/all") return { body: { MediaContainer: { totalSize: 501,
        Metadata: start === 0 ? Array.from({ length: 500 }, (_, i) => ({ type: "artist", ratingKey: String(i + 1), title: `A${i + 1}` }))
                              : [{ type: "artist", ratingKey: "501", title: "A501" }] } } };
      if (p === "/library/sections/5/all") return { body: { MediaContainer: { totalSize: 1, Metadata: [{ type: "artist", ratingKey: "900", title: "Other" }] } } };
      if (p === "/library/metadata/900/children") return { body: { MediaContainer: { Metadata: [{ type: "album", ratingKey: "901", title: "25" }, { type: "album", title: "x" }] } } };
      if (p === "/library/metadata/901/children") return { body: { MediaContainer: { Metadata: [track(902)] } } };
      return { status: 404, text: MISSING };
    });
    const { source } = await loadPlex(settings);
    const conts: (string | null)[] = [];
    const titles: string[] = [];
    let c: string | undefined;
    do {
      const r = await (source as any).browse({ continuation: c });
      titles.push(...r.artists.map((a: any) => a.title));
      conts.push(r.continuation);
      c = r.continuation ?? undefined;
    } while (c);
    expect(conts).toEqual(["0:500", "1:0", null]);
    expect(titles).toHaveLength(502);
    expect(calls.find((x) => x.url.pathname === "/library/sections/1/all")!.url.searchParams.get("type")).toBe("8");
    expect((await (source as any).browse({ artist: "900" })).albums).toEqual([{ id: "901", title: "25" }]);
    expect((await (source as any).browse({ album: "901" })).tracks.map((t: any) => t.id)).toEqual(["plex:902"]);
    await expect((source as any).browse({ artist: "../1" })).rejects.toThrow("no artist id");
  });
});

describe.skipIf(!HAS_PLUGIN)("Plex home", () => {
  const track = (k: number) => ({ type: "track", ratingKey: String(k), title: `T${k}` });
  it("home is Recently added albums, Most played and Random tracks across the music libraries", async () => {
    answers((c) => {
      const p = c.url.pathname, sort = c.url.searchParams.get("sort"), type = c.url.searchParams.get("type")
      if (p === "/library/sections") return { body: { MediaContainer: { Directory: [{ key: "1", type: "artist" }, { key: "5", type: "artist" }] } } };
      if (sort === "viewCount:desc") return { body: { MediaContainer: { Metadata: [] } } };
      if (type === "9" && p === "/library/sections/1/all") return { body: { MediaContainer: { Metadata: [
        { type: "album", ratingKey: "70", title: "25", parentTitle: "Adele", year: 2015, thumb: "/library/metadata/70/thumb/1", addedAt: 10 }] } } };
      if (type === "9") return { body: { MediaContainer: { Metadata: [{ type: "album", ratingKey: "80", title: "21", parentTitle: "Adele", addedAt: 20 }] } } };
      if (p === "/library/sections/1/all") return { body: { MediaContainer: { Metadata: [track(902)] } } };
      if (p === "/library/sections/5/all") return { body: { MediaContainer: { Metadata: [track(903)] } } };
      return { status: 404, text: MISSING };
    });
    const { source } = await loadPlex(settings);
    const home = await (source as any).home({});
    expect(home.shelves.map((x: any) => [x.id, x.title])).toEqual([["recent", "Recently added"], ["random", "Random"]]);
    expect(home.shelves[0].items).toEqual([{ type: "album", id: "80", title: "21", artists: ["Adele"] },
      { type: "album", id: "70", title: "25", artists: ["Adele"], year: 2015, thumbnail: `${SERVER}/library/metadata/70/thumb/1` }]);
    expect(home.shelves[1].items.map((t: any) => t.id).sort()).toEqual(["plex:902", "plex:903"]);
  });
});

describe.skipIf(!HAS_PLUGIN)("Plex libraries", () => {
  it("names its music libraries; list and browse read only the ones picked", async () => {
    answers((c) => {
      const p = c.url.pathname;
      if (p === "/library/sections") return { body: { MediaContainer: { Directory: [{ key: "1", type: "artist", title: "Music" },
        { key: "2", type: "movie", title: "Films" }, { key: "5", type: "artist", title: "Live" }] } } };
      if (p === "/library/sections/5/all") return { body: { MediaContainer: { totalSize: 1,
        Metadata: [c.url.searchParams.get("type") === "8" ? { type: "artist", ratingKey: "50", title: "Live A" } : { type: "track", ratingKey: "51", title: "T" }] } } };
      if (p === "/library/sections/1/all") return { body: { MediaContainer: { totalSize: 1,
        Metadata: [c.url.searchParams.get("type") === "8" ? { type: "artist", ratingKey: "10", title: "A" } : { type: "track", ratingKey: "11", title: "T" }] } } };
      return { status: 404, text: MISSING };
    });
    const { source } = await loadPlex(settings);
    expect(await (source as any).libraries()).toEqual({ libraries: [{ id: "1", title: "Music" }, { id: "5", title: "Live" }] });
    const only = await (source as any).list({ libraries: ["5"] });
    expect(only.tracks.map((t: any) => t.id)).toEqual(["plex:51"]);
    expect(only.continuation).toBeNull();
    expect((await (source as any).browse({ libraries: ["5"] })).artists.map((a: any) => a.id)).toEqual(["50"]);
    expect((await (source as any).list({ libraries: ["9"] })).tracks).toEqual([]);
    expect((await (source as any).list({})).continuation).toBe("1:0");
  });
});

describe.skipIf(!HAS_PLUGIN)("Plex plugin in melo", () => {
  it("searches, signs a picture and plays from the typed server through the real host", async () => {
    const hostPath = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
    if (!existsSync(hostPath)) execSync("npm run build", { cwd: resolve(__dirname, "../..") });
    const asked: string[] = [];
    const web = createServer((q, r) => {
      const u = new URL(q.url!, "http://x");
      asked.push(u.pathname);
      if (u.searchParams.get("X-Plex-Token") !== TOKEN) { r.statusCode = 401; r.end(); return; }
      if (u.pathname === FIRST_THUMB) { r.setHeader("content-type", "image/png"); r.end("png"); return; }
      r.setHeader("content-type", "application/json");
      if (u.pathname === "/search") r.end(JSON.stringify(fixture("search.json")));
      else if (u.pathname === `/library/metadata/${FIRST}`) r.end(JSON.stringify(fixture("track.json")));
      else { r.statusCode = 404; r.end(); }
    });
    await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
    const server = `http://127.0.0.1:${(web.address() as any).port}`;
    const tmp = tempDir("melo-plex-");
    try {
      mkdirSync(join(tmp, "plugins"), { recursive: true });
      cpSync(PLUGIN_DIR, join(tmp, "plugins", "plex"), { recursive: true });
      initPlugins({
        pluginsDir: join(tmp, "plugins"), pluginDataRoot: join(tmp, "plugin-data"), box: null, hostPath,
        enabled: { plex: true }, grants: { plex: { ...EMPTY_GRANTS, server: "server" } },
        onChanged: () => {},
        settingsFor: () => ({ server, token: TOKEN }),
      });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && listPlugins()[0]?.state !== "running") await new Promise((r) => setTimeout(r, 40));
      expect(sourceList()).toEqual([{ id: "plex", name: "Plex", pluginId: "plex",
                                      download: true, video: false, roles: ["stream", "catalogue", "library"], home: true }]);
      const row = (await pluginSearch("plex", "Fi")).tracks[1];
      expect(row.id).toBe(`plex:${FIRST}`);
      expect(row.thumbnail).toBe(`${server}${FIRST_THUMB}`);
      const port = Number(new URL(server).port);
      expect(pictureServers()).toEqual([{ sourceId: "plex", host: "127.0.0.1", port }]);
      const signedCover = await pluginSignPicture("plex", row.thumbnail);
      expect(new URL(signedCover).searchParams.get("X-Plex-Token")).toBe(TOKEN);
      expect(await (await fetch(signedCover)).text()).toBe("png");
      const stream = await pluginResolveStream("plex", `plex:${FIRST}`);
      expect(stream.url).toBe(`${server}${FIRST_PART}?X-Plex-Token=${encodeURIComponent(TOKEN)}`);
      expect(asked).toEqual(["/search", FIRST_THUMB, `/library/metadata/${FIRST}`]);
      const dataDir = join(tmp, "plugin-data", "plex");
      for (const f of existsSync(dataDir) ? readdirSync(dataDir) : [])
        for (const leak of forms(TOKEN)) expect(readFileSync(join(dataDir, f), "utf8")).not.toContain(leak);
    } finally {
      await _resetForTests();
      web.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 20000);
});

describe.skipIf(!HAS_PLUGIN)("Plex check", () => {
  const named = (c: Call): Answer =>
    c.url.pathname === "/" && c.url.searchParams.get("X-Plex-Token") === accepted
      ? { body: { MediaContainer: { friendlyName: "Attic", machineIdentifier: "m1" } } } : library(c);
  it("names the server", async () => {
    answers(named);
    const { source } = await loadPlex(settings);
    expect(await (source as any).check()).toEqual({ ok: true, server: "Attic" });
  });
  it("fails on a refused token", async () => {
    accepted = "other";
    answers(named);
    const { source } = await loadPlex(settings);
    await expect((source as any).check()).rejects.toMatchObject({ message: "Plex: the server refused the token.", setting: "token" });
  });
});

describe.skipIf(!HAS_PLUGIN)("Plex artist pages", () => {
  const pages = (c: Call): Answer => {
    const p = c.url.pathname;
    if (p === "/library/metadata/1") return { body: fixture("artist.json") };
    if (p === "/library/metadata/1/children") return { body: fixture("artist-albums.json") };
    if (p === "/library/metadata/1/allLeaves") return { body: fixture("artist-songs.json") };
    if (p === "/library/metadata/2") return { body: fixture("album.json") };
    if (p === "/library/metadata/2/children") return { body: fixture("album-songs.json") };
    return library(c);
  };

  it("credits a compilation track's own artist by name, and an album artist's track by its key", async () => {
    answers(pages);
    const { source } = await loadPlex(settings);
    const r = await source.search("Fi");
    expect(r.tracks.map((t: any) => t.artists)).toEqual([["Gamma Solo"], [{ name: "Alpha Band", id: "1" }]]);
  });

  it("answers an artist's page: its songs and its albums", async () => {
    answers(pages);
    const { source } = await loadPlex(settings);
    const a = await (source as any).artist("1");
    expect(a.name).toBe("Alpha Band");
    expect(a.sections.map((x: any) => [x.title, x.kind])).toEqual([["Songs", "songs"], ["Albums", "albums"]]);
    expect(a.sections[0].items.map((t: any) => t.title)).toEqual(["First", "Second"]);
    expect(a.sections[1].items).toEqual([{ id: "2", title: "Alpha", year: 2024, thumbnail: `${SERVER}/library/metadata/2/thumb/1796918305` }]);
    expect(calls.find((c) => c.url.pathname === "/library/metadata/1")!.url.searchParams.get("includeGuids")).toBe("1");
    expect(JSON.stringify(a)).not.toContain(TOKEN);
    await expect((source as any).artist("x/1")).rejects.toThrow("no artist id");
    await expect((source as any).artist("2")).rejects.toThrow();
  });

  it("answers an album's songs with its title", async () => {
    answers(pages);
    const { source } = await loadPlex(settings);
    const al = await (source as any).album("2", {});
    expect(al).toMatchObject({ title: "Alpha", year: 2024, thumbnail: `${SERVER}/library/metadata/2/thumb/1796918305`, continuation: null });
    expect(al.tracks.map((t: any) => t.title)).toEqual(["First", "Second"]);
  });
});
