import { describe, it, expect, afterEach, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { execSync } from "child_process";
import { createServer } from "http";
import { join, resolve } from "path";

import { loadPluginDir } from "./manifest";
import { initPlugins, listPlugins, sourceList, pluginSearch, pluginResolveStream, pictureServers,
         _resetForTests } from "./manager";
import { EMPTY_GRANTS } from "./permissions";
import { normalizeQuality } from "../songs/model";
import { tempDir } from "../test-temp";

const PLUGIN_DIR = resolve(__dirname, "../../../plugins/jellyfin");
const HAS_PLUGIN = existsSync(join(PLUGIN_DIR, "manifest.json"));
const origFetch = globalThis.fetch;

type SourceDef = {
  id: string; name: string; download?: boolean;
  search: (q: string, opts?: { continuation?: string }) => Promise<any>;
  resolveStream: (id: string, o?: { for?: string; transcode?: { codec: string; bitrate?: number } }) => Promise<any>;
  signUrl?: (url: string) => Promise<string>;
};

const SERVER = "http://192.168.1.5:8096";
const USER = "me";
const PASSWORD = "open sesame+/=";
const TOKEN = "4f1e2d3c4b5a69788796a5b4c3d2e1f0";
const USER_ID = "eb93feb26854448196e6673e7b13a509";
const ID = "2bd5efa76f8e08864cc9790347566f74";
const ALBUM_ID = "988f4c889661164b08506c2adc639c80";
const settings = { server: SERVER, user: USER, password: PASSWORD };

async function loadJellyfin(values: Record<string, string>, storage: Map<string, unknown> = new Map()) {
  const mod = await import(resolve(PLUGIN_DIR, "main.js"));
  let source: SourceDef | null = null;
  const logs: string[] = [];
  const changed: ((key: string, value: unknown) => void)[] = [];
  const melo = {
    registerSource(def: SourceDef) { source = def; },
    storage: {
      get: (k: string) => (storage.has(k) ? JSON.parse(JSON.stringify(storage.get(k))) : undefined),
      set: (k: string, v: unknown) => { storage.set(k, v); },
    },
    settings: { get: (k: string) => values[k], all: () => ({ ...values }), set: async () => {},
                on: (type: string, cb: (key: string, value: unknown) => void) => { if (type === "changed") changed.push(cb); } },
    log: (...a: unknown[]) => logs.push(a.map(String).join(" ")),
  };
  await mod.default(melo);
  const set = (k: string, v: string) => { values[k] = v; for (const cb of changed) cb(k, v); };
  return { source: source!, logs, storage, set };
}

type Call = { url: URL; method: string; auth: string; body: any };
const calls: Call[] = [];
const probes: Call[] = [];
let probeStatus = 200;
type Answer = { status?: number; body?: unknown; text?: string };
const isProbe = (c: Call) => c.url.pathname.endsWith("/System/Info");
function answers(answer: (c: Call) => Answer) {
  calls.length = 0;
  probes.length = 0;
  probeStatus = 200;
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const headers = new Headers(init.headers);
    const c: Call = { url: new URL(String(input)), method: init.method ?? "GET", auth: headers.get("authorization") ?? "",
                      body: init.body ? JSON.parse(init.body) : undefined };
    if (isProbe(c)) {
      probes.push(c);
      return new Response(probeStatus === 200 ? JSON.stringify({ Version: "12.4.0" }) : "", { status: probeStatus });
    }
    calls.push(c);
    const a = answer(c);
    const text = a.text ?? JSON.stringify(a.body ?? {});
    return new Response(text, { status: a.status ?? 200, headers: { "content-type": a.text ? "text/plain" : "application/json" } });
  }) as any;
}

const signIn = (token = TOKEN): Answer => ({ body: { AccessToken: token, ServerId: "s1", User: { Id: USER_ID, Name: USER } } });
const isSignIn = (c: Call) => c.method === "POST" && c.url.pathname.endsWith("/Users/AuthenticateByName");
const isLogout = (c: Call) => c.method === "POST" && c.url.pathname.endsWith("/Sessions/Logout");
const tokenOf = (auth: string) => /Token="([^"]*)"/.exec(auth)?.[1];

const AUDIO = {
  Name: "Hello", Id: ID, Type: "Audio", RunTimeTicks: 2950000000, Artists: ["Adele"], Album: "25",
  AlbumId: ALBUM_ID, AlbumPrimaryImageTag: "474eab8b2927581c68d368302c8bed40", ImageTags: {},
  ProviderIds: { MusicBrainzRecording: "0b7b9f5d-3a1e-4f1c-9c5e-1f2e3d4c5b6a", MusicBrainzTrack: "99999999-8888-7777-6666-555555555555" },
  NormalizationGain: 23.599998,
  MediaSources: [{ Container: "flac", Path: "/media/Adele/25/01 Hello.flac", MediaStreams: [
    { Type: "Video", Codec: "mjpeg" },
    { Type: "Audio", Codec: "flac", BitRate: 258620, SampleRate: 44100, Channels: 2, BitDepth: 24 },
  ] }],
};

function library(c: Call): Answer {
  if (isSignIn(c)) return signIn();
  if (tokenOf(c.auth) !== TOKEN && c.url.searchParams.get("ApiKey") !== TOKEN) return { status: 401, text: "" };
  if (c.url.pathname.endsWith("/Items") && c.url.searchParams.get("Ids") === ID) return { body: { Items: [AUDIO], TotalRecordCount: 1 } };
  if (c.url.pathname.endsWith("/Items")) return { body: { Items: [AUDIO], TotalRecordCount: 1, StartIndex: 0 } };
  return { status: 404, text: "" };
}

afterEach(() => { globalThis.fetch = origFetch; });

describe.skipIf(!HAS_PLUGIN)("Jellyfin plugin manifest", () => {
  it("loads with its server row and password", async () => {
    const loaded = loadPluginDir(PLUGIN_DIR);
    expect(loaded.error).toBeNull();
    expect(loaded.warnings).toEqual([]);
    const m = loaded.manifest!;
    expect(m.id).toBe("jellyfin");
    expect(m.name).toBe("Jellyfin");
    const cd = { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 16, estimated: true };
    expect(m.source).toEqual({ download: true, listsQuality: true, roles: ["stream", "catalogue", "library"],
      quality: { typical: cd, streams: [cd, { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: true }] } });
    expect(loaded.notes ?? []).toEqual([]);
    expect(m.permissions).toEqual({ server: "server" });
    expect(m.settings.map((s: any) => [s.key, s.type])).toEqual([["server", "text"], ["user", "text"], ["password", "secret"]]);
    const { VERSION } = await import(resolve(PLUGIN_DIR, "main.js"));
    expect(VERSION).toBe(m.version);
  });
});

describe.skipIf(!HAS_PLUGIN)("Jellyfin plugin", () => {
  it("a search row names its file's quality", async () => {
    answers(library);
    const { source } = await loadJellyfin(settings, new Map());
    const r = await source.search("hello");
    expect(r.tracks[0].quality).toMatchObject({ codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 24, bitrate: 259 });
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, MediaSources: [] }], TotalRecordCount: 1 } }));
    const bare = await (await loadJellyfin(settings, new Map())).source.search("x");
    expect(bare.tracks[0]).not.toHaveProperty("quality");
  });

  it("sign-in keeps the token, not the password", async () => {
    answers(library);
    const storage = new Map<string, unknown>();
    const { source } = await loadJellyfin(settings, storage);
    await source.search("hello");
    await source.search("again");
    const [auth, ...rest] = calls;
    expect(isSignIn(auth)).toBe(true);
    expect(auth.url.href).toBe(`${SERVER}/Users/AuthenticateByName`);
    expect(auth.body).toEqual({ Username: USER, Pw: PASSWORD });
    const device = String(storage.get("deviceId"));
    expect(device).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(auth.auth).toBe(`MediaBrowser Client="melo", Device="melo", DeviceId="${device}", Version="0.1.0"`);
    expect(rest).toHaveLength(2);
    for (const c of rest) {
      expect(c.method).toBe("GET");
      expect(c.auth).toBe(`MediaBrowser Client="melo", Device="melo", DeviceId="${device}", Version="0.1.0", Token="${TOKEN}"`);
    }
    expect(probes).toHaveLength(1);
    expect(probes[0].url.href).toBe(`${SERVER}/System/Info?ApiKey=${TOKEN}`);
    expect(probes[0].auth).toBe("");
    for (const c of rest) expect(c.url.searchParams.get("UserId")).toBe(USER_ID);
    const saved = JSON.stringify([...storage]);
    expect(saved).toContain(TOKEN);
    expect(saved).toContain(USER_ID);
    for (const p of [PASSWORD, encodeURIComponent(PASSWORD), "open sesame"]) expect(saved).not.toContain(p);

    const again = await loadJellyfin(settings, storage);
    await again.source.search("x");
    expect(calls).toHaveLength(4);
    expect(tokenOf(calls[3].auth)).toBe(TOKEN);
    expect(calls[3].auth).toContain(`DeviceId="${device}"`);
  });

  it("a 401 signs in again once", async () => {
    const storage = new Map<string, unknown>();
    answers(library);
    await (await loadJellyfin(settings, storage)).source.search("warm");
    let fresh = "";
    answers((c) => {
      if (isSignIn(c)) return signIn(fresh = "ffffffffffffffffffffffffffffffff");
      return tokenOf(c.auth) === fresh ? { body: { Items: [AUDIO] } } : { status: 401, text: "" };
    });
    const { source } = await loadJellyfin(settings, storage);
    const r = await source.search("x");
    expect(r.tracks).toHaveLength(1);
    expect(calls.map((c) => (isSignIn(c) ? "auth" : tokenOf(c.auth)))).toEqual([TOKEN, "auth", fresh]);
    expect(JSON.stringify([...storage])).toContain(fresh);
    const u = new URL((await source.resolveStream(`jellyfin:${ID}`)).url);
    expect(u.searchParams.get("ApiKey")).toBe(fresh);

    answers((c) => (isSignIn(c) ? signIn() : { status: 401, text: "" }));
    const stuck = await loadJellyfin(settings);
    await expect(stuck.source.search("x")).rejects.toThrow(/^Jellyfin: /);
    expect(calls.map((c) => (isSignIn(c) ? "auth" : "get"))).toEqual(["auth", "get", "auth", "get"]);
  });

  it("calls at once sign in once", async () => {
    answers(library);
    const storage = new Map<string, unknown>();
    const { source } = await loadJellyfin(settings, storage);
    await Promise.all([source.search("a"), source.search("b"), source.resolveStream(`jellyfin:${ID}`)]);
    expect(calls.filter(isSignIn)).toHaveLength(1);
    storage.set("session", { ...(storage.get("session") as object), token: "0".repeat(32) });
    calls.length = 0;
    await Promise.all([source.search("a"), source.search("b")]);
    expect(calls.filter(isSignIn)).toHaveLength(1);
    expect(calls.filter((c) => tokenOf(c.auth) === TOKEN)).toHaveLength(2);
  });

  it("a wrong password names itself and keeps nothing", async () => {
    answers((c) => (isSignIn(c) ? { status: 401, text: "Error processing request." } : { status: 401, text: "" }));
    const values = { ...settings };
    const { source, storage, logs } = await loadJellyfin(values);
    await expect(source.search("a")).rejects.toMatchObject({ message: "Jellyfin: wrong user or password.", setting: "password" });
    expect(storage.get("session") ?? null).toBeNull();
    expect(logs.join("\n")).not.toContain(PASSWORD);
  });

  it("a refused sign-in is not sent again until the settings change", async () => {
    let good = "right one";
    answers((c) => (isSignIn(c) ? (c.body.Pw === good && c.body.Username === USER ? signIn() : { status: 401, text: "" })
                                : { body: { Items: [AUDIO] } }));
    const values = { ...settings };
    const { source } = await loadJellyfin(values);
    for (const call of [() => source.search("a"), () => source.search("b"), () => source.resolveStream(`jellyfin:${ID}`)])
      await expect(call()).rejects.toMatchObject({ message: "Jellyfin: wrong user or password.", setting: "password" });
    expect(calls).toHaveLength(1);
    expect(isSignIn(calls[0])).toBe(true);
    values.password = "still wrong";
    await expect(source.search("a")).rejects.toThrow(/wrong user or password/);
    await expect(source.search("a")).rejects.toThrow(/wrong user or password/);
    expect(calls.filter(isSignIn)).toHaveLength(2);
    values.user = "you";
    await expect(source.search("a")).rejects.toThrow(/wrong user or password/);
    values.server = "http://192.168.1.6:8096";
    await expect(source.search("a")).rejects.toThrow(/wrong user or password/);
    expect(calls.filter(isSignIn)).toHaveLength(4);
    values.user = USER;
    values.password = good;
    expect((await source.search("a")).tracks).toHaveLength(1);
    expect(calls.filter(isSignIn)).toHaveLength(5);
    good = "";
  });

  it("a changed server or user signs in again", async () => {
    const storage = new Map<string, unknown>();
    answers(library);
    await (await loadJellyfin(settings, storage)).source.search("x");
    let old = { server: SERVER, token: TOKEN };
    for (const [i, other] of [{ ...settings, server: "http://192.168.1.6:8096" }, { ...settings, server: "http://192.168.1.6:8096", user: "you" }].entries()) {
      const next = String(i + 1).repeat(32);
      answers((c) => (isLogout(c) ? (i === 0 ? { status: 500, text: "" } : { status: 204, text: "" })
                      : isSignIn(c) ? signIn(next) : { body: { Items: [] } }));
      const r = await (await loadJellyfin(other, storage)).source.search("x");
      expect(r.tracks).toEqual([]);
      expect(isLogout(calls[0])).toBe(true);
      expect(calls[0].url.href).toBe(`${old.server}/Sessions/Logout`);
      expect(tokenOf(calls[0].auth)).toBe(old.token);
      expect(isSignIn(calls[1])).toBe(true);
      for (const c of calls.slice(1)) expect(c.auth).not.toContain(old.token);
      for (const c of [...calls.slice(1), ...probes]) expect(c.url.origin).toBe(new URL(other.server).origin);
      old = { server: other.server, token: next };
    }
  });

  it("a changed password signs in again with it, and a wrong one fails the check", async () => {
    const storage = new Map<string, unknown>();
    let good = PASSWORD;
    answers((c) => (isSignIn(c) ? (c.body.Pw === good ? signIn() : { status: 401, text: "" }) : library(c)));
    const { source, set } = await loadJellyfin({ ...settings }, storage);
    const check = (source as any).check as () => Promise<any>;
    expect(await check()).toMatchObject({ ok: true });
    expect(calls.filter(isSignIn).map((c) => c.body.Pw)).toEqual([PASSWORD]);
    set("password", "wrong");
    await expect(check()).rejects.toThrow("Jellyfin: wrong user or password.");
    good = "new one ";
    set("password", good);
    expect(await check()).toMatchObject({ ok: true });
    expect(calls.filter(isSignIn).map((c) => c.body.Pw)).toEqual([PASSWORD, "wrong", "new one "]);
    set("transcode", "on");
    expect(await check()).toMatchObject({ ok: true });
    expect(calls.filter(isSignIn)).toHaveLength(3);
  });

  it("a session dropped by a change stays dropped on the next start", async () => {
    const storage = new Map<string, unknown>();
    answers(library);
    const { source, set } = await loadJellyfin({ ...settings }, storage);
    await source.search("x");
    set("password", PASSWORD);
    await (await loadJellyfin({ ...settings }, storage)).source.search("x");
    expect(calls.filter(isSignIn)).toHaveLength(2);
  });

  it("a password changed during sign-in gets no token", async () => {
    const values = { ...settings };
    answers((c) => {
      if (isSignIn(c)) { values.password = "other"; return signIn(); }
      return { body: { Items: [AUDIO] } };
    });
    const { source, storage } = await loadJellyfin(values);
    await expect(source.search("x")).rejects.toThrow(/^Jellyfin: the password changed/);
    expect(probes).toEqual([]);
    expect(storage.get("session") ?? null).toBeNull();
  });

  it("a server changed during sign-in gets no token", async () => {
    const values = { ...settings };
    answers((c) => {
      if (isSignIn(c)) { values.server = "http://192.168.1.6:8096"; return signIn(); }
      return { body: { Items: [AUDIO] } };
    });
    const { source } = await loadJellyfin(values);
    await expect(source.search("x")).rejects.toThrow(/^Jellyfin: the server changed/);
    const carries = (c: Call) => c.auth.includes(TOKEN) || [...c.url.searchParams.values()].some((v) => v.includes(TOKEN));
    expect([...calls, ...probes].filter(carries)).toEqual([]);
    expect([...calls, ...probes].map((c) => c.url.origin)).toEqual([SERVER]);
  });

  it("a user changed during sign-in gets no token", async () => {
    const values = { ...settings };
    answers((c) => {
      if (isSignIn(c)) { values.user = "you"; return signIn(); }
      return { body: { Items: [AUDIO] } };
    });
    const { source, storage } = await loadJellyfin(values);
    await expect(source.search("x")).rejects.toThrow(/^Jellyfin: the server changed/);
    expect(probes).toEqual([]);
    expect(storage.get("session") ?? null).toBeNull();
  });

  it("a server changed during a call gets no token and no rows", async () => {
    const storage = new Map<string, unknown>();
    answers(library);
    const values = { ...settings };
    const { source } = await loadJellyfin(values, storage);
    await source.search("warm");
    answers((c) => { values.server = "http://192.168.1.6:8096"; return library(c); });
    await expect(source.resolveStream(`jellyfin:${ID}`)).rejects.toThrow(/^Jellyfin: the server changed/);
    values.server = SERVER;
    answers((c) => { values.server = "http://192.168.1.6:8096"; return library(c); });
    await expect(source.search("x")).rejects.toThrow(/^Jellyfin: the server changed/);
    expect(calls.map((c) => c.url.origin)).toEqual([SERVER]);
  });

  it("search maps audio items", async () => {
    const own = { ...AUDIO, Id: "c0ffeec0ffeec0ffeec0ffeec0ffee00", ImageTags: { Primary: "abc123" } };
    const bare = { Name: "Bare", Id: "a50e5465043c3d0f9fa3483f4be00b16", Type: "Audio" };
    answers((c) => (isSignIn(c) ? signIn()
      : { body: { Items: [AUDIO, own, bare, { ...AUDIO, Id: "../Users/x" }, { ...AUDIO, Id: undefined }], TotalRecordCount: 5 } }));
    const { source } = await loadJellyfin({ ...settings, server: `${SERVER}/jellyfin/` });
    const r = await source.search("hello");
    const q = calls[1].url;
    expect(q.origin + q.pathname).toBe(`${SERVER}/jellyfin/Items`);
    expect(Object.fromEntries(q.searchParams)).toEqual({
      searchTerm: "hello", IncludeItemTypes: "Audio", Recursive: "true", Limit: "50", StartIndex: "0",
      Fields: "MediaSources,ProviderIds", UserId: USER_ID,
    });
    expect(r.continuation).toBeNull();
    expect(r.tracks).toHaveLength(3);
    expect(r.tracks[0]).toEqual({
      id: `jellyfin:${ID}`, source: "jellyfin", title: "Hello", channel: "Adele", artists: ["Adele"], album: "25",
      duration: 295, thumbnail: `${SERVER}/jellyfin/Items/${ALBUM_ID}/Images/Primary?maxWidth=600&tag=474eab8b2927581c68d368302c8bed40`,
      mbid: "0b7b9f5d-3a1e-4f1c-9c5e-1f2e3d4c5b6a",
      quality: { codec: "flac", lossless: true, bitrate: 259, sampleRate: 44100, channels: 2, bitDepth: 24, loudness: -41.6, estimated: false },
    });
    expect(r.tracks[1].thumbnail).toBe(`${SERVER}/jellyfin/Items/${own.Id}/Images/Primary?maxWidth=600&tag=abc123`);
    expect(r.tracks[2]).toEqual({ id: `jellyfin:${bare.Id}`, source: "jellyfin", title: "Bare", channel: "", artists: [] });
    for (const t of r.tracks) for (const secret of [TOKEN, PASSWORD, "ApiKey", "api_key"])
      expect(JSON.stringify(t)).not.toContain(secret);
  });

  it("search pages by start index while full pages come back", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) =>
      ({ Name: `T${from + i}`, Id: (from + i).toString(16).padStart(32, "0"), Type: "Audio" }));
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: c.url.searchParams.get("StartIndex") === "0" ? page(0, 50) : page(50, 3),
                                                         TotalRecordCount: 53 } }));
    const { source } = await loadJellyfin(settings);
    const first = await source.search("x");
    expect(first.tracks).toHaveLength(50);
    expect(first.continuation).toBe("50");
    const next = await source.search("x", { continuation: first.continuation });
    expect(calls[2].url.searchParams.get("StartIndex")).toBe("50");
    expect(next.tracks.map((t: any) => t.title)).toEqual(["T50", "T51", "T52"]);
    expect(next.continuation).toBeNull();
  });

  it("list pages every audio item, oldest first, with the server's total", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) =>
      ({ Name: `T${from + i}`, Id: (from + i).toString(16).padStart(32, "0"), Type: "Audio" }));
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: c.url.searchParams.get("StartIndex") === "0" ? page(0, 500) : page(500, 1),
                                                         TotalRecordCount: 501 } }));
    const { source } = await loadJellyfin(settings);
    const first = await (source as any).list({});
    const q = Object.fromEntries(calls[1].url.searchParams);
    expect(q).toMatchObject({ IncludeItemTypes: "Audio", Recursive: "true", Limit: "500", StartIndex: "0", SortBy: "DateCreated,SortName" });
    expect(q.searchTerm).toBeUndefined();
    expect(first.total).toBe(501);
    expect(first.tracks).toHaveLength(500);
    expect(first.continuation).toBe("500");
    const next = await (source as any).list({ continuation: "500" });
    expect(next.tracks.map((t: any) => t.title)).toEqual(["T500"]);
    expect(next.continuation).toBeNull();
  });

  it("home is Recently added albums, Most played and Random songs, each one request; an empty shelf is left out", async () => {
    const AL = "33333333333333333333333333333333";
    answers((c) => isSignIn(c) ? signIn()
      : c.url.searchParams.get("SortBy") === "PlayCount" ? { body: { Items: [], TotalRecordCount: 0 } }
      : c.url.searchParams.get("IncludeItemTypes") === "MusicAlbum"
        ? { body: { Items: [{ Id: AL, Name: "25", Type: "MusicAlbum", AlbumArtists: [{ Name: "Adele" }], ProductionYear: 2015,
                              ImageTags: { Primary: "t1" } }, { Id: "bad", Name: "x" }], TotalRecordCount: 2 } }
      : { body: { Items: [AUDIO], TotalRecordCount: 1 } });
    const { source } = await loadJellyfin(settings);
    const home = await (source as any).home({});
    expect(home.shelves.map((x: any) => [x.id, x.title])).toEqual([["recent", "Recently added"], ["random", "Random"]]);
    expect(home.shelves[0].items).toEqual([{ type: "album", id: AL, title: "25", artists: ["Adele"], year: 2015,
                                            thumbnail: `${SERVER}/Items/${AL}/Images/Primary?maxWidth=600&tag=t1` }]);
    expect(home.shelves[1].items.map((t: any) => t.title)).toEqual(["Hello"]);
    const asked = calls.slice(1).map((c) => Object.fromEntries(c.url.searchParams));
    expect(asked.map((q) => [q.IncludeItemTypes, q.SortBy, q.SortOrder, q.Limit])).toEqual([["MusicAlbum", "DateCreated", "Descending", "20"],
      ["Audio", "PlayCount", "Descending", "20"], ["Audio", "Random", undefined, "20"]]);
    expect(asked[1].Filters).toBe("IsPlayed");
  });

  it("playlists and a playlist's items", async () => {
    const PL = "11111111111111111111111111111111";
    answers((c) => isSignIn(c) ? signIn()
      : c.url.pathname.endsWith(`/Playlists/${PL}/Items`) ? { body: { Items: [AUDIO], TotalRecordCount: 1 } }
      : { body: { Items: [{ Id: PL, Name: "Road", Type: "Playlist", ChildCount: 1, ImageTags: { Primary: "t1" } }, { Id: "nope", Name: "x" }],
                  TotalRecordCount: 2 } });
    const { source } = await loadJellyfin(settings);
    const pls = await (source as any).playlists({});
    expect(calls[1].url.searchParams.get("IncludeItemTypes")).toBe("Playlist");
    expect(pls.playlists).toEqual([{ id: PL, title: "Road", count: 1, thumbnail: `${SERVER}/Items/${PL}/Images/Primary?maxWidth=600&tag=t1` }]);
    const one = await (source as any).playlist(PL, {});
    expect(one.tracks.map((t: any) => t.title)).toEqual(["Hello"]);
    expect(one.continuation).toBeNull();
    await expect((source as any).playlist("../x", {})).rejects.toThrow("no playlist id");
  });

  it("browse lists album artists, an artist's albums and an album's songs", async () => {
    const AR = "22222222222222222222222222222222", AL = "33333333333333333333333333333333";
    answers((c) => isSignIn(c) ? signIn()
      : c.url.pathname.endsWith("/Artists/AlbumArtists") ? { body: { Items: [{ Id: AR, Name: "Adele" }, { Id: "bad", Name: "x" }], TotalRecordCount: 2 } }
      : c.url.searchParams.get("IncludeItemTypes") === "MusicAlbum" ? { body: { Items: [{ Id: AL, Name: "25" }], TotalRecordCount: 1 } }
      : { body: { Items: [AUDIO], TotalRecordCount: 1 } });
    const { source } = await loadJellyfin(settings);
    const artists = await (source as any).browse({});
    expect(artists).toEqual({ artists: [{ id: AR, title: "Adele" }], total: 2, continuation: null });
    expect(Object.fromEntries(calls[1].url.searchParams)).toMatchObject({ Limit: "500", StartIndex: "0", SortBy: "SortName" });
    const albums = await (source as any).browse({ artist: AR });
    expect(albums.albums).toEqual([{ id: AL, title: "25" }]);
    expect(calls[2].url.searchParams.get("AlbumArtistIds")).toBe(AR);
    const songs = await (source as any).browse({ album: AL });
    expect(songs.tracks.map((t: any) => t.title)).toEqual(["Hello"]);
    expect(Object.fromEntries(calls[3].url.searchParams)).toMatchObject({ ParentId: AL, IncludeItemTypes: "Audio" });
    await expect((source as any).browse({ album: "../x" })).rejects.toThrow("no album id");
    await expect((source as any).browse({ artist: "../x" })).rejects.toThrow("no artist id");
  });

  it("resolveStream asks for the original with the token", async () => {
    answers(library);
    const { source } = await loadJellyfin({ ...settings, server: `${SERVER}/jellyfin` });
    const r = await source.resolveStream(`jellyfin:${ID}`);
    const look = calls[1].url;
    expect(look.pathname).toBe("/jellyfin/Items");
    expect(look.searchParams.get("Ids")).toBe(ID);
    expect(look.searchParams.get("UserId")).toBe(USER_ID);
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe(`${SERVER}/jellyfin/Audio/${ID}/stream`);
    expect(Object.fromEntries(u.searchParams)).toEqual({ static: "true", ApiKey: TOKEN });
    expect(r).toMatchObject({ duration: 295, title: "Hello", channel: "Adele", ext: "flac" });
    expect([...calls, ...probes].some((c) => c.url.pathname.includes("/Audio/"))).toBe(false);
  });

  it("resolveStream asks the universal endpoint to convert when melo names a format", async () => {
    answers(library);
    const { source } = await loadJellyfin(settings);
    const flac = await source.resolveStream(`jellyfin:${ID}`, { for: "play", transcode: { codec: "flac" } });
    const u = new URL(flac.url);
    expect(u.origin + u.pathname).toBe(`${SERVER}/Audio/${ID}/universal`);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ UserId: USER_ID, Container: "flac", TranscodingContainer: "flac",
                                                               AudioCodec: "flac", TranscodingProtocol: "http", ApiKey: TOKEN });
    expect(u.searchParams.get("DeviceId")).toBeTruthy();
    expect(flac).toMatchObject({ ext: "flac", mime: "audio/flac", duration: 295,
                                 quality: { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 24, estimated: true } });
    const opus = await source.resolveStream(`jellyfin:${ID}`, { transcode: { codec: "opus", bitrate: 192 } });
    const o = new URL(opus.url);
    expect(Object.fromEntries(o.searchParams)).toMatchObject({ Container: "opus", TranscodingContainer: "ogg", AudioCodec: "opus",
                                                               MaxStreamingBitrate: "192000" });
    expect(opus).toMatchObject({ ext: "opus", mime: "audio/ogg", quality: { codec: "opus", lossless: false, bitrate: 192, sampleRate: 48000 } });
    expect(opus.quality.bitDepth).toBeUndefined();
    expect(opus.quality.loudness).toBeCloseTo(-41.6, 1);
  });

  it("a server that refuses ApiKey gets api_key", async () => {
    const storage = new Map<string, unknown>();
    answers(library);
    probeStatus = 401;
    const { source } = await loadJellyfin(settings, storage);
    const u = new URL((await source.resolveStream(`jellyfin:${ID}`)).url);
    expect(Object.fromEntries(u.searchParams)).toEqual({ static: "true", api_key: TOKEN });
    const again = await loadJellyfin(settings, storage);
    probes.length = 0;
    expect(new URL((await again.source.resolveStream(`jellyfin:${ID}`)).url).searchParams.get("api_key")).toBe(TOKEN);
    expect(probes).toEqual([]);
  });

  it.each([
    ["wma", { Codec: "wmav2", BitRate: 192000, SampleRate: 44100, Channels: 2 }, { codec: "wmav2", bitrate: 192 }],
    ["m4a", { Codec: "aac", BitRate: 256000, SampleRate: 44100, Channels: 2 }, { codec: "aac", bitrate: 256 }],
    ["mp3", { Codec: "mp3", BitRate: 320000, SampleRate: 44100, Channels: 2 }, { codec: "mp3", bitrate: 320 }],
  ])("a lossy %s plays as stored and says lossy", async (ext, stream, want) => {
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, NormalizationGain: null,
      MediaSources: [{ Container: ext, Path: `/media/a/b.${ext}`, MediaStreams: [{ Type: "Audio", ...stream }] }] }] } }));
    const { source } = await loadJellyfin(settings);
    const r = await source.resolveStream(`jellyfin:${ID}`);
    expect(new URL(r.url).pathname).toBe(`/Audio/${ID}/stream`);
    expect(new URL(r.url).searchParams.get("static")).toBe("true");
    expect(r.ext).toBe(ext);
    expect(r.quality).toEqual({ ...want, sampleRate: 44100, channels: 2, lossless: false, estimated: false });
  });

  it("resolveStream takes an audio item only", async () => {
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: c.url.searchParams.get("Ids") === ID
      ? [{ ...AUDIO, Type: "UserRootFolder" }] : [] } }));
    const { source } = await loadJellyfin(settings);
    await expect(source.resolveStream(`jellyfin:${ID}`)).rejects.toThrow(/^Jellyfin: the server has no such track$/);
    await expect(source.resolveStream("jellyfin:a50e5465043c3d0f9fa3483f4be00b16")).rejects.toThrow(/no such track/);
    const asked = calls.length;
    for (const bad of ["jellyfin:", "jellyfin:../../Users", `jellyfin:${ID}?x=1`, "jellyfin:00000000000000000000000000000000x"])
      await expect(source.resolveStream(bad), bad).rejects.toThrow(/^Jellyfin: /);
    expect(calls).toHaveLength(asked);
  });

  it("quality comes from the audio stream", async () => {
    answers(library);
    const { source } = await loadJellyfin(settings);
    const { quality } = await source.resolveStream(`jellyfin:${ID}`);
    const want = { codec: "flac", bitrate: 259, sampleRate: 44100, channels: 2, bitDepth: 24, lossless: true,
                   loudness: -41.6, estimated: false };
    expect(quality).toEqual(want);
    expect(normalizeQuality(quality)).toEqual(want);
  });

  it.each([
    [{ Codec: "mp3", BitRate: 320000, SampleRate: 44100, Channels: 2 }, { codec: "mp3", bitrate: 320, sampleRate: 44100, channels: 2, lossless: false }],
    [{ Codec: "alac", BitRate: 900000, SampleRate: 96000, Channels: 2, BitDepth: 24 },
     { codec: "alac", bitrate: 900, sampleRate: 96000, channels: 2, bitDepth: 24, lossless: true }],
    [{ Codec: "pcm_s16le", SampleRate: 44100, Channels: 2, BitDepth: 16 },
     { codec: "pcm_s16le", sampleRate: 44100, channels: 2, bitDepth: 16, lossless: true }],
    [{ Codec: "opus", BitRate: 0, SampleRate: 48000, Channels: 2, BitDepth: 0 }, { codec: "opus", sampleRate: 48000, channels: 2, lossless: false }],
    [{ Codec: "dsd_lsbf_planar", SampleRate: 2822400, Channels: 2 }, { codec: "dsd_lsbf_planar", sampleRate: 2822400, channels: 2, lossless: true }],
  ])("quality of %j", async (stream, want) => {
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, NormalizationGain: null,
      MediaSources: [{ MediaStreams: [{ Type: "Audio", ...stream }] }] }] } }));
    const { source } = await loadJellyfin(settings);
    expect((await source.resolveStream(`jellyfin:${ID}`)).quality).toEqual({ ...want, estimated: false });
  });

  it("ext falls back to the container when the path is missing", async () => {
    let source0: any = { Container: "ape" };
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, MediaSources: [{ ...source0, MediaStreams: [] }] }] } }));
    const { source } = await loadJellyfin(settings);
    expect((await source.resolveStream(`jellyfin:${ID}`)).ext).toBe("ape");
    source0 = { Container: "mov,mp4,m4a,3gp,3g2,mj2" };
    expect((await source.resolveStream(`jellyfin:${ID}`)).ext).toBeUndefined();
    source0 = { Container: "flac", Path: "/media/a/b.WV" };
    expect((await source.resolveStream(`jellyfin:${ID}`)).ext).toBe("wv");
  });

  it("a WMA file's asf container saves as .wma", async () => {
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, MediaSources: [{ Container: "asf", MediaStreams: [] }] }] } }));
    const { source } = await loadJellyfin(settings);
    expect((await source.resolveStream(`jellyfin:${ID}`)).ext).toBe("wma");
  });

  it("AlbumNormalizationGain is the album's loudness", async () => {
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, AlbumNormalizationGain: 6.130001 }] } }));
    const { source } = await loadJellyfin(settings);
    const { quality } = await source.resolveStream(`jellyfin:${ID}`);
    expect(quality).toMatchObject({ loudness: -41.6, albumLoudness: -24.13, estimated: false });
    expect(quality.albumPeak).toBeUndefined();
    expect(normalizeQuality(quality)).toMatchObject({ albumLoudness: -24.13 });
  });

  it("an AlbumNormalizationGain of 0 or none is no album loudness", async () => {
    for (const AlbumNormalizationGain of [0, null, undefined, "3"]) {
      answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, AlbumNormalizationGain }] } }));
      const { source } = await loadJellyfin(settings);
      expect((await source.resolveStream(`jellyfin:${ID}`)).quality.albumLoudness).toBeUndefined();
    }
  });

  it("a NormalizationGain of 0 is no loudness", async () => {
    answers((c) => (isSignIn(c) ? signIn() : { body: { Items: [{ ...AUDIO, NormalizationGain: 0 }] } }));
    const { source } = await loadJellyfin(settings);
    expect((await source.resolveStream(`jellyfin:${ID}`)).quality.loudness).toBeUndefined();
  });

  it("a server error that echoes the request names no credential", async () => {
    const forms = (s: string) => [s, encodeURIComponent(s), new URLSearchParams({ k: s }).toString().slice(2)];
    answers((c) => (isSignIn(c) ? { status: 500, body: { message: `cannot sign in ${JSON.stringify(c.body)} ${forms(PASSWORD).join(" ")}` } }
                                : { status: 401, text: "" }));
    const failed = await loadJellyfin(settings);
    const e1: Error = await failed.source.search("x").catch((x: Error) => x);
    expect(e1.message).toMatch(/^Jellyfin: cannot sign in /);
    for (const leak of forms(PASSWORD)) expect(e1.message).not.toContain(leak);

    const values = { ...settings };
    answers((c) => { values.password = "new one"; return { status: 500, body: { message: `bad ${c.body?.Pw}` } }; });
    const moved = await loadJellyfin(values);
    expect((await moved.source.search("x").catch((x: Error) => x)).message).toBe("Jellyfin: bad …");

    const odd = "t0k+n/with=signs and space";
    answers((c) => (isSignIn(c) ? signIn(odd)
      : { status: 400, text: `bad ${c.url.search} ${c.auth} ${forms(odd).join(" ")} ${forms(PASSWORD).join(" ")}` }));
    const echoing = await loadJellyfin(settings);
    const e2: Error = await echoing.source.search("x").catch((x: Error) => x);
    expect(e2.message).toMatch(/^Jellyfin: bad /);
    for (const leak of [...forms(odd), ...forms(PASSWORD)]) expect(e2.message).not.toContain(leak);
    expect(e2.message).toContain("…");
  });

  it("a server that does not answer leaves its link out of the error", async () => {
    const storage = new Map<string, unknown>();
    answers(library);
    await (await loadJellyfin(settings, storage)).source.search("x");
    globalThis.fetch = vi.fn(async (input: any) => { throw new TypeError(`Failed to parse URL from ${input}`); }) as any;
    const { source } = await loadJellyfin(settings, storage);
    for (const e of [await source.search("a").catch((x: Error) => x), await source.resolveStream(`jellyfin:${ID}`).catch((x: Error) => x)]) {
      expect(e.message).toMatch(/^Jellyfin: the server did not answer/);
      expect(e.message).not.toContain(TOKEN);
    }
  });

  it("without a server, user or a read password it says so, naming the setting to fix", async () => {
    globalThis.fetch = vi.fn() as any;
    for (const [values, message, setting] of [
      [{ ...settings, server: "" }, "Jellyfin: no server set.", "server"],
      [{ ...settings, server: "jellyfin.local" }, "Jellyfin: not a server address.", "server"],
      [{ ...settings, server: "ftp://jf.example.com" }, "Jellyfin: not a server address.", "server"],
      [{ ...settings, user: " " }, "Jellyfin: no user set.", "user"],
      [{ ...settings, server: "https://u:p@jf.example.com/" }, "Jellyfin: put the user and password in their own fields.", "server"],
      [{ server: SERVER, user: USER }, "Jellyfin: the keyring has not answered yet. Unlock it, then try again.", undefined]] as const) {
      const { source } = await loadJellyfin(values as any);
      const e = await source.search("a").catch((x: any) => x);
      expect(e.message).toBe(message);
      expect(e.setting).toBe(setting);
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("a user with no password signs in once, with an empty one", async () => {
    answers(library);
    const { source } = await loadJellyfin({ ...settings, password: "" });
    await source.search("a");
    await source.search("b");
    const signIns = calls.filter(isSignIn);
    expect(signIns).toHaveLength(1);
    expect(signIns[0].body).toEqual({ Username: USER, Pw: "" });
  });

  it("signs no picture", async () => {
    const { source } = await loadJellyfin(settings);
    expect(source.signUrl).toBeUndefined();
  });
});

describe.skipIf(!HAS_PLUGIN)("Jellyfin plugin in melo", () => {
  it("signs in, searches and plays from the typed server through the real host", async () => {
    const hostPath = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
    if (!existsSync(hostPath)) execSync("npm run build", { cwd: resolve(__dirname, "../..") });
    const asked: string[] = [];
    const web = createServer((q, r) => {
      const u = new URL(q.url!, "http://x");
      asked.push(`${q.method} ${u.pathname}`);
      let body = "";
      q.on("data", (d) => { body += d; });
      q.on("end", () => {
        r.setHeader("content-type", "application/json");
        if (q.method === "POST" && u.pathname === "/Users/AuthenticateByName") {
          const b = JSON.parse(body);
          if (b.Username !== USER || b.Pw !== PASSWORD) { r.statusCode = 401; r.end(); return; }
          r.end(JSON.stringify({ AccessToken: TOKEN, User: { Id: USER_ID } }));
        } else if (u.pathname === "/System/Info" && u.searchParams.get("ApiKey") === TOKEN) r.end("{}");
        else if (tokenOf(String(q.headers.authorization)) !== TOKEN) { r.statusCode = 401; r.end(); }
        else if (u.pathname === "/Items") r.end(JSON.stringify({ Items: [AUDIO], TotalRecordCount: 1 }));
        else { r.statusCode = 404; r.end(); }
      });
    });
    await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
    const server = `http://127.0.0.1:${(web.address() as any).port}`;
    const tmp = tempDir("melo-jellyfin-");
    try {
      mkdirSync(join(tmp, "plugins"), { recursive: true });
      cpSync(PLUGIN_DIR, join(tmp, "plugins", "jellyfin"), { recursive: true });
      initPlugins({
        pluginsDir: join(tmp, "plugins"), pluginDataRoot: join(tmp, "plugin-data"), box: null, hostPath,
        enabled: { jellyfin: true }, grants: { jellyfin: { ...EMPTY_GRANTS, server: "server" } },
        onChanged: () => {},
        settingsFor: () => ({ server, user: USER, password: PASSWORD }),
      });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && listPlugins()[0]?.state !== "running") await new Promise((r) => setTimeout(r, 40));
      expect(sourceList()).toEqual([{ id: "jellyfin", name: "Jellyfin", pluginId: "jellyfin",
                                      download: true, video: false, roles: ["stream", "catalogue", "library"], home: true }]);
      const row = (await pluginSearch("jellyfin", "hello")).tracks[0];
      expect(row.id).toBe(`jellyfin:${ID}`);
      expect(row.thumbnail).toBe(`${server}/Items/${ALBUM_ID}/Images/Primary?maxWidth=600&tag=474eab8b2927581c68d368302c8bed40`);
      expect(pictureServers()).toEqual([]);
      const stream = await pluginResolveStream("jellyfin", `jellyfin:${ID}`);
      expect(stream.url).toBe(`${server}/Audio/${ID}/stream?static=true&ApiKey=${TOKEN}`);
      expect(asked).toEqual(["POST /Users/AuthenticateByName", "GET /System/Info", "GET /Items", "GET /Items"]);
      const saved = readFileSync(join(tmp, "plugin-data", "jellyfin", "storage.json"), "utf8");
      expect(saved).toContain(TOKEN);
      expect(saved).not.toContain(PASSWORD);
    } finally {
      await _resetForTests();
      web.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 20000);
});

describe.skipIf(!HAS_PLUGIN)("Jellyfin check", () => {
  const named = (name?: string) => (c: Call): Answer =>
    c.url.pathname.endsWith("/System/Info/Public") ? { body: name === undefined ? { Id: "s1" } : { ServerName: name, Id: "s1" } } : library(c);
  it("signs in and names the user and the server", async () => {
    answers(named("Living room"));
    const { source } = await loadJellyfin(settings);
    expect(await (source as any).check()).toEqual({ ok: true, account: USER, server: "Living room" });
  });
  it("passes without a server name", async () => {
    answers(named());
    const { source } = await loadJellyfin(settings);
    expect(await (source as any).check()).toEqual({ ok: true, account: USER });
  });
  it("fails on a wrong password", async () => {
    answers((c) => (isSignIn(c) ? { status: 401, text: "" } : named("x")(c)));
    const { source } = await loadJellyfin(settings);
    await expect((source as any).check()).rejects.toThrow("Jellyfin: wrong user or password");
  });
});

describe.skipIf(!HAS_PLUGIN)("Jellyfin artist pages", () => {
  const rec = HAS_PLUGIN ? JSON.parse(readFileSync(resolve(__dirname, "../../test-fixtures/jellyfin/artist-page.json"), "utf8")) : null;
  const replay = (c: Call): Answer => {
    if (isSignIn(c)) return signIn();
    const hit = rec.calls.find((r: any) => c.url.pathname.endsWith(r.path)
      && Object.entries(r.query).every(([k, v]) => c.url.searchParams.get(k) === v)
      && [...c.url.searchParams.keys()].every((k) => k === "UserId" || k in r.query));
    return hit ? { body: hit.body } : { status: 404, text: "" };
  };

  it("credits a song's artists by id", async () => {
    answers(replay);
    const { source } = await loadJellyfin(settings);
    const r = await source.search(rec.query);
    expect(r.tracks[0].artists).toEqual([{ name: "Melo Test Band", id: rec.artistId }]);
    expect(r.tracks[0].channel).toBe("Melo Test Band");
  });

  it("answers an artist's page: its most played songs and its albums", async () => {
    answers(replay);
    const { source } = await loadJellyfin(settings);
    const a = await (source as any).artist(rec.artistId);
    expect(a.name).toBe("Melo Test Band");
    expect(a.sections.map((x: any) => [x.title, x.kind])).toEqual([["Songs", "songs"], ["Albums", "albums"]]);
    expect(a.sections[0].items.length).toBeGreaterThan(3);
    expect(a.sections[0].items.every((t: any) => t.id.startsWith("jellyfin:") && t.artists.some((x: any) => x.id === rec.artistId)))
      .toBe(true);
    expect(a.sections[1].items.map((x: any) => x.title)).toEqual(["Odd Formats", "Harness"]);
    const harness = a.sections[1].items[1];
    expect(harness.thumbnail).toMatch(new RegExp(`^${SERVER}/Items/${harness.id}/Images/Primary\\?maxWidth=600&tag=`));
    expect(a.sections[1].items[0].thumbnail).toBeUndefined();
    expect(a.picture).toBeUndefined();
    expect(JSON.stringify(a)).not.toContain(TOKEN);
    await expect((source as any).artist("../x")).rejects.toThrow("no artist id");
  });

  it("answers an album's songs in order, with its title", async () => {
    answers(replay);
    const { source } = await loadJellyfin(settings);
    const al = await (source as any).album(rec.albumId, {});
    expect(al.title).toBe("Odd Formats");
    expect(al.year).toBe(2026);
    expect(al.tracks.map((t: any) => t.title)).toEqual(["Thin Air"]);
    expect(al.continuation).toBeNull();
  });
});
