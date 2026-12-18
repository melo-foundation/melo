import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { definitionRuntime, durationOf } from "./roles";
import { md5 } from "./auth";
import { parseMarkup, readers } from "./markup";
import type { CoreEnv } from "./core";
import type { Definition } from "./format";

const FIX = join(__dirname, "../../../test-fixtures/definitions");
const text = (p: string) => readFileSync(join(FIX, p), "utf8");
const json = (p: string) => JSON.parse(text(p));

type Hit = { url: URL; init?: RequestInit };
let hits: Hit[] = [];
beforeEach(() => { hits = []; });

const reply = (body: unknown, status = 200, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

function env(o: { fetch: (u: URL, init?: RequestInit) => Response | Promise<Response>; values?: Record<string, unknown>;
                  manifest: any; store?: Record<string, unknown> }): CoreEnv {
  const store = o.store ?? {};
  return {
    id: o.manifest.id, name: o.manifest.name,
    fetch: (async (input: any, init?: RequestInit) => {
      const url = new URL(String(input));
      hits.push({ url, init });
      return o.fetch(url, init);
    }) as typeof fetch,
    settings: { get: (k) => o.values?.[k] },
    rows: o.manifest.settings, serverKey: o.manifest.permissions?.server,
    storage: { get: (k) => store[k], set: (k, v) => { store[k] = v; } },
    markup: async () => ({ parseMarkup, readers }),
  };
}

const IA = { manifest: json("internet-archive/plugin/manifest.json"), def: json("internet-archive/plugin/source.json") as Definition };
const BLUE_MOON = "78_blue-moon_johnny-long-and-his-orchestra-junie-mays-rodgers-hart_gbia0010739a";
function archive(u: URL): Response {
  if (u.hostname !== "archive.org") return reply("", 404);
  if (u.pathname === "/advancedsearch.php") {
    if ((u.searchParams.get("q") ?? "").includes("title:(")) return reply(json("internet-archive/bad-query.json"));
    return reply(json(u.searchParams.get("page") === "2" ? "internet-archive/search-page2.json" : "internet-archive/search.json"));
  }
  if (u.pathname === `/metadata/${BLUE_MOON}`) return reply(json("internet-archive/metadata.json"));
  if (u.pathname.startsWith("/metadata/")) return reply(json("internet-archive/metadata-unknown.json"));
  return reply("", 404);
}
const ia = (def: Definition = IA.def) => definitionRuntime(def, env({ fetch: archive, manifest: IA.manifest })).handlers() as any;

describe("Internet Archive 78s", () => {
  it("searches: rows by path and template, a creator string or list as artists", async () => {
    const r = await ia().search("blue moon", {});
    expect(r.tracks).toHaveLength(3);
    const bm = r.tracks.find((t: any) => t.id === BLUE_MOON);
    expect(bm).toEqual({
      id: BLUE_MOON, title: "Blue Moon", artists: ["Johnny Long and His Orchestra", "Junie Mays", "Rodgers", "Hart"],
      channel: "Johnny Long and His Orchestra, Junie Mays, Rodgers, Hart",
      thumbnail: `https://archive.org/services/img/${BLUE_MOON}`, pageUrl: `https://archive.org/details/${BLUE_MOON}`,
    });
    expect(r.tracks[1].artists).toEqual(['Brunon Kryger "King of the Polkas" and his International Orchestra']);
    const q = hits[0].url.searchParams;
    expect([q.get("q"), q.getAll("fl[]"), q.get("rows"), q.get("page")])
      .toEqual(["(blue moon) AND collection:georgeblood AND mediatype:audio", ["identifier", "title", "creator"], "50", "1"]);
    expect(r.continuation).toBeNull();
  });

  it("pages by page number until the total", async () => {
    const def = structuredClone(IA.def);
    def.search!.pages = { type: "page", limit: 3, first: 1, total: "response.numFound" };
    const h = ia(def);
    const one = await h.search("blue moon", {});
    expect(one.continuation).toBe("2");
    const two = await h.search("blue moon", { continuation: "2" });
    expect(hits[1].url.searchParams.get("page")).toBe("2");
    expect(two.tracks.map((t: any) => t.id)).not.toContain(BLUE_MOON);
    expect(two.continuation).toBe("3");
    def.search!.pages = { type: "page", limit: 3, first: 1, total: "response.numFound" };
    const end = structuredClone(json("internet-archive/search.json"));
    end.response.numFound = 6;
    const last = definitionRuntime(def, env({ fetch: () => reply(end), manifest: IA.manifest })).handlers() as any;
    expect((await last.search("x", { continuation: "2" })).continuation).toBeNull();
  });

  it("fails a bad query with the archive's own message", async () => {
    await expect(ia().search("title:(", {})).rejects.toThrow(/^Internet Archive 78s: a group is empty/);
  });

  it("streams: a request, then a pick from its answer", async () => {
    const s = await ia().resolveStream(BLUE_MOON, { for: "play" });
    expect(s).toEqual({
      url: `https://archive.org/download/${BLUE_MOON}/Blue%20Moon%20-%20Johnny%20Long%20and%20His%20Orchestra.flac`,
      duration: 176.81, pageUrl: `https://archive.org/details/${BLUE_MOON}`,
      quality: { codec: "flac", lossless: true, estimated: false },
    });
  });

  it("takes the smallest pick to listen, a clock length, and a bitrate sent as text", async () => {
    const s = await ia().resolveStream(BLUE_MOON, { for: "listen" });
    expect(s.url).toMatch(/Orchestra\.mp3$/);
    expect(s.duration).toBe(176);
    expect(s.quality).toEqual({ codec: "mp3", lossless: false, bitrate: 137, estimated: false });
  });

  it("an unknown item has no such song", async () => {
    const e = await ia().resolveStream("78_nope", {}).catch((x: any) => x);
    expect([e.message, e.kind]).toEqual(["Internet Archive 78s: the server has no such song", "missing"]);
  });

  it("matches by melo's rules: a row without a length is no match", async () => {
    const m = await ia().match({ title: "Blue Moon", artists: ["Johnny Long and His Orchestra"], duration: 177, keys: [] }, { picture: false });
    expect(m.candidates).toEqual([]);
    expect(hits.at(-1)!.url.searchParams.get("q")).toMatch(/^\(Blue Moon\)/);
  });
});

const ND = { manifest: json("navidrome/plugin/manifest.json"), def: json("navidrome/plugin/source.json") as Definition };
const SERVER = "http://music.local:4533";
const songs = json("navidrome/search3.json")["subsonic-response"].searchResult3.song;
function navidrome(u: URL, init?: RequestInit): Response {
  const p = u.searchParams;
  const signed = p.get("apiKey") === "KEY" || (p.get("u") === "melo" && p.get("t") === md5("pw" + p.get("s")));
  if (!signed) return reply(json("navidrome/wrong-password.json"));
  if (u.pathname === "/rest/search3") {
    if (p.get("query") === "zzzznothing") return reply(json("navidrome/search3-empty.json"));
    const body = json("navidrome/search3.json");
    const off = Number(p.get("songOffset")), n = Number(p.get("songCount"));
    body["subsonic-response"].searchResult3.song = songs.slice(off, off + n);
    return reply(body);
  }
  if (u.pathname === "/rest/getSong")
    return reply(json(p.get("id") === songs[0].id ? "navidrome/getSong.json" : "navidrome/getSong-unknown.json"));
  if (u.pathname === "/rest/stream") {
    expect(new Headers(init?.headers).get("range")).toBe("bytes=0-0");
    return p.get("id") === songs[0].id ? new Response("f", { status: 206, headers: { "content-type": "audio/flac" } })
      : reply(json("navidrome/stream-unknown.json"));
  }
  if (u.pathname === "/rest/ping") return reply(json("navidrome/ping.json"));
  return reply("", 404);
}
const nd = (values: Record<string, unknown> = { server: SERVER, user: "melo", password: "pw", apiKey: "" }, def = ND.def) =>
  definitionRuntime(def, env({ fetch: navidrome, manifest: ND.manifest, values })).handlers() as any;

describe("a Subsonic server", () => {
  it("searches: artists from the OpenSubsonic list, a cover only when there is one, no empty keys", async () => {
    const r = await nd().search("", {});
    expect(r.tracks[0]).toEqual({
      id: songs[0].id, title: "夜明けの歌", artists: ["テスト楽団"], channel: "テスト楽団", album: "東京の夜", duration: 40,
      thumbnail: `${SERVER}/rest/getCoverArt?id=${songs[0].coverArt}&size=600`,
    });
    expect(r.tracks[2].thumbnail).toBeUndefined();
    expect(r.continuation).toBeNull();
    const q = hits[0].url.searchParams;
    expect([q.get("songCount"), q.get("songOffset"), q.get("f"), q.has("t")]).toEqual(["50", "0", "json", true]);
  });

  it("reads an older server's single artist", async () => {
    const def = structuredClone(ND.def);
    const r = await definitionRuntime(def, env({ manifest: ND.manifest, values: { server: SERVER, apiKey: "KEY" }, fetch: (u) => {
      const body = json("navidrome/search3.json");
      for (const s of body["subsonic-response"].searchResult3.song) delete s.artists;
      return u.pathname === "/rest/search3" ? reply(body) : reply("", 404);
    } })).handlers() as any;
    expect((await r.search("x", {})).tracks[0].artists).toEqual(["テスト楽団"]);
  });

  it("pages by offset, and reads a search with no hits as empty", async () => {
    const def = structuredClone(ND.def);
    def.search!.pages = { type: "offset", limit: 2 };
    const h = nd(undefined, def);
    const one = await h.search("", {});
    expect([one.tracks.length, one.continuation]).toEqual([2, "2"]);
    const two = await h.search("", { continuation: one.continuation });
    expect([two.tracks.length, two.continuation, hits[1].url.searchParams.get("songOffset")]).toEqual([1, null, "2"]);
    expect(await nd().search("zzzznothing", {})).toEqual({ tracks: [], continuation: null });
  });

  it("streams a signed URL after the server answers byte 0 with sound", async () => {
    const s = await nd().resolveStream(songs[0].id, { for: "play" });
    const u = new URL(s.url);
    expect(u.origin + u.pathname).toBe(`${SERVER}/rest/stream`);
    expect([u.searchParams.get("id"), u.searchParams.get("format"), u.searchParams.get("maxBitRate"), u.searchParams.get("u")])
      .toEqual([songs[0].id, "raw", "0", "melo"]);
    expect(u.searchParams.get("t")).toBe(md5("pw" + u.searchParams.get("s")));
    expect(s).toMatchObject({ ext: "flac", mime: "audio/flac", duration: 40,
                              quality: { codec: "flac", lossless: true, bitrate: 2033, sampleRate: 96000, estimated: false } });
  });

  it("a song the server lost has no such song", async () => {
    const e = await nd().resolveStream("nosuchid", {}).catch((x: any) => x);
    expect([e.message, e.kind]).toEqual(["Subsonic: Song not found", "missing"]);
    const def = structuredClone(ND.def);
    delete def.stream!.request;
    const f = await nd(undefined, def).resolveStream("nosuchid", {}).catch((x: any) => x);
    expect([f.message, f.kind]).toEqual(["Subsonic: data not found", "missing"]);
  });

  it("checks: the account and the server's name", async () => {
    expect(await nd().check({})).toEqual({ ok: true, account: "melo", server: "navidrome" });
    expect(await nd().check({ account: "anna" })).toEqual({ ok: true, account: "melo", server: "navidrome" });
    const e = await nd({ server: SERVER, user: "melo", password: "wrong" }).check({}).catch((x: any) => x);
    expect([e.message, e.setting]).toEqual(["Subsonic: Wrong username or password", "password"]);
  });

  it("signs only a picture path the definition names", async () => {
    const h = nd();
    const signed = new URL(await h.signUrl(`${SERVER}/rest/getCoverArt?id=x&size=600`));
    expect([signed.searchParams.get("id"), signed.searchParams.get("u")]).toEqual(["x", "melo"]);
    await expect(h.signUrl(`${SERVER}/rest/deletePlaylist?id=1`)).rejects.toThrow(/not a picture/);
    await expect(h.signUrl(`http://elsewhere:4533/rest/getCoverArt?id=x`)).rejects.toThrow(/not a picture/);
  });

  it("registers a handler for each block, and none for a block it lacks", () => {
    expect(Object.keys(nd()).sort()).toEqual(["check", "id", "match", "name", "resolveStream", "search", "signUrl"]);
    expect(Object.keys(ia()).sort()).toEqual(["id", "match", "name", "resolveStream", "search"]);
  });

  it("matches by melo's rules: likely by words and length, less when the lengths are apart, exact on an ISRC", async () => {
    const m = await nd().match({ title: "Quiet Room", artists: ["テスト楽団"], duration: 41, keys: [] }, {});
    expect(m.candidates.map((c: any) => [c.id, c.confidence])).toEqual([[songs[1].id, 0.9]]);
    const apart = await nd().match({ title: "Quiet Room", artists: ["テスト楽団"], duration: 50, keys: [] }, {});
    expect(apart.candidates.map((c: any) => c.confidence)).toEqual([0.6]);
    expect((await nd().match({ title: "Loud Room", artists: ["Nobody"], duration: 40, keys: [] }, {})).candidates).toEqual([]);
    expect(hits.at(-1)!.url.searchParams.get("query")).toBe("Nobody Loud Room");
    const withIsrc = structuredClone(songs);
    withIsrc[1].isrc = ["USABC2600001"];
    const h = definitionRuntime(ND.def, env({ manifest: ND.manifest, values: { server: SERVER, apiKey: "KEY" }, fetch: (u) => {
      const body = json("navidrome/search3.json");
      body["subsonic-response"].searchResult3.song = withIsrc;
      return u.pathname === "/rest/search3" ? reply(body) : reply("", 404);
    } })).handlers() as any;
    const x = await h.match({ title: "Quiet Room", artists: ["Someone Else"], keys: [{ kind: "isrc", value: "USABC2600001" }] }, {});
    expect(x.candidates.map((c: any) => [c.id, c.confidence])).toEqual([[songs[1].id, 1]]);
  });
});

const PLAYS: any = { id: "plays", name: "Plays", settings: [{ key: "token", type: "secret", perProfile: true }], permissions: {} };
const SCROBBLE: Definition = {
  format: 1,
  auth: { type: "header", name: "Authorization", value: "Token {setting.token}" },
  played: {
    request: { method: "POST", url: "https://api.plays.example/1/submit",
               body: { listen_type: "single", payload: [{ listened_at: "{play.atSeconds}",
                 track_metadata: { artist_name: "{song.artist}", track_name: "{song.title}", release_name: "{song.album}" } }] } },
    errors: [{ when: { status: [400] }, rejected: true }, { when: { status: [401] }, signedOut: true },
             { when: { status: [429] }, retryAfter: { header: "Retry-After" } }],
  },
  playedMany: {
    request: { method: "POST", url: "https://api.plays.example/1/submit",
               body: { listen_type: "import", payload: { each: "plays", as: { listened_at: "{play.atSeconds}", track: "{song.title}" } } } },
  },
  liked: { request: { method: "POST", url: "https://api.plays.example/1/like", body: { title: "{song.title}", score: "{liked.on}" } } },
};
const SONG = { title: "Hello", artists: ["Adele"], album: "", duration: 295, keys: [] };

describe("scrobbles", () => {
  let status = 200;
  const plays = () => definitionRuntime(SCROBBLE, env({
    manifest: PLAYS, fetch: () => new Response("{}", { status, headers: { "retry-after": "120" } }),
    values: { token: "t-default" },
  })).handlers() as any;
  beforeEach(() => { status = 200; });

  it("sends a play's body, with the account's own token", async () => {
    const e = env({ manifest: PLAYS, fetch: () => reply({}), values: {} });
    e.settings = { get: (k, account) => (k === "token" && account === "a1" ? "t-a1" : undefined) };
    const h = definitionRuntime(SCROBBLE, e).handlers() as any;
    expect(await h.played({ song: SONG, at: 1700000000123, seconds: 200, account: "a1" })).toEqual({});
    expect(new Headers(hits[0].init!.headers).get("authorization")).toBe("Token t-a1");
    expect(JSON.parse(String(hits[0].init!.body))).toEqual({ listen_type: "single",
      payload: [{ listened_at: 1700000000, track_metadata: { artist_name: "Adele", track_name: "Hello" } }] });
  });

  it("answers rejected, signedOut and retryAfter by the rules", async () => {
    status = 400; expect(await plays().played({ song: SONG, at: 1, seconds: 1 })).toEqual({ rejected: true });
    status = 429; expect(await plays().played({ song: SONG, at: 1, seconds: 1 })).toEqual({ retryAfter: 120 });
    status = 401; expect(await plays().played({ song: SONG, at: 1, seconds: 1 })).toEqual({ signedOut: true });
    status = 500; await expect(plays().played({ song: SONG, at: 1, seconds: 1 })).rejects.toThrow("Plays: the server answered 500");
  });

  it("with no rules, a 4xx refuses the play and a refused batch goes one play a call", async () => {
    const bare: Definition = { ...SCROBBLE, played: { request: SCROBBLE.played!.request } };
    const h = (st: number) => definitionRuntime(bare, env({ manifest: PLAYS, values: { token: "t" },
      fetch: () => new Response("{}", { status: st, headers: { "retry-after": "60" } }) })).handlers() as any;
    for (const st of [400, 404, 422]) expect(await h(st).played({ song: SONG, at: 1, seconds: 1 })).toEqual({ rejected: true });
    expect(await h(401).played({ song: SONG, at: 1, seconds: 1 })).toEqual({ signedOut: true });
    expect(await h(429).played({ song: SONG, at: 1, seconds: 1 })).toEqual({ retryAfter: null });
    await expect(h(408).played({ song: SONG, at: 1, seconds: 1 })).rejects.toThrow("answered 408");
    expect(await h(400).playedMany([{ song: SONG, at: 1, seconds: 1 }])).toEqual({ retry: true });
  });

  it("sends now playing for the player's track, its channel as the artist without artists", async () => {
    const def: Definition = { ...SCROBBLE, playing: { request: { method: "POST", url: "https://api.plays.example/1/submit",
      body: { listen_type: "playing_now", payload: [{ track_metadata: { artist_name: "{song.artist}", track_name: "{song.title}" } }] } } } };
    const rt = definitionRuntime(def, env({ manifest: PLAYS, fetch: () => reply({}), values: { token: "t" } }));
    expect(await rt.playing({ title: "night drive", channel: "lofi kid", duration: 214 })).toBe(true);
    expect(JSON.parse(String(hits[0].init!.body))).toEqual({ listen_type: "playing_now",
      payload: [{ track_metadata: { artist_name: "lofi kid", track_name: "night drive" } }] });
    expect(await definitionRuntime(SCROBBLE, env({ manifest: PLAYS, fetch: () => reply({}) })).playing({ title: "x" })).toBe(false);
  });

  it("writes one entry per play, and sends a like", async () => {
    const h = plays();
    await h.playedMany([{ song: SONG, at: 1000, seconds: 1 }, { song: { ...SONG, title: "Skyfall" }, at: 2000, seconds: 1 }]);
    expect(JSON.parse(String(hits[0].init!.body))).toEqual({ listen_type: "import",
      payload: [{ listened_at: 1, track: "Hello" }, { listened_at: 2, track: "Skyfall" }] });
    await h.liked({ song: SONG, on: false });
    expect(JSON.parse(String(hits[1].init!.body))).toEqual({ title: "Hello", score: false });
  });
});

describe("related, cursor and link pages, HTML rows", () => {
  const M: any = { id: "web", name: "Web", settings: [], permissions: { network: ["api.example.com"] } };

  it("asks for related songs by the song's copy here, and none without one", async () => {
    const def: Definition = { format: 1, related: { request: { url: "https://api.example.com/related/{copy.id}" },
      rows: { each: "items[]", id: "id", title: "name" }, pages: { type: "cursor", next: "next" } } };
    const h = definitionRuntime(def, env({ manifest: M, fetch: (u) => reply(u.searchParams.get("cursor")
      ? { items: [{ id: "3", name: "C" }] } : { items: [{ id: "2", name: "B" }], next: "abc" }) })).handlers() as any;
    expect(await h.related({ ...SONG, copy: { source: "other", id: "9" } }, {})).toEqual({ songs: [], continuation: "" });
    const one = await h.related({ ...SONG, copy: { source: "web", id: "9" } }, {});
    expect(one).toEqual({ songs: [{ id: "2", title: "B", artists: [], channel: "" }], continuation: "abc" });
    expect(hits[0].url.pathname).toBe("/related/9");
    expect(h.station).toBeUndefined();
  });

  it("follows a link page as given", async () => {
    const def: Definition = { format: 1, search: { request: { url: "https://api.example.com/s", query: { q: "{query}" } },
      rows: { each: "collection[]", id: "id", title: "title" }, pages: { type: "link", next: "next_href" } } };
    const h = definitionRuntime(def, env({ manifest: M, fetch: (u) => reply(u.pathname === "/s"
      ? { collection: [{ id: 1, title: "a" }], next_href: "https://api.example.com/p2?offset=1&q=x" }
      : { collection: [{ id: 2, title: "b" }] }) })).handlers() as any;
    const one = await h.search("x", {});
    expect(one.continuation).toBe("https://api.example.com/p2?offset=1&q=x");
    const two = await h.search("x", { continuation: one.continuation });
    expect(hits[1].url.href).toBe("https://api.example.com/p2?offset=1&q=x");
    expect(two).toEqual({ tracks: [{ id: "2", title: "b", artists: [], channel: "" }], continuation: null });
  });

  it("reads HTML rows by selector, with links resolved against the page", async () => {
    const def: Definition = { format: 1, answer: "html", search: { request: { url: "https://api.example.com/search", query: { q: "{query}" } },
      rows: { each: "li.track", id: "@data-id", title: "a.title", artists: "span.artist", duration: { path: "span.length" },
              pageUrl: "a.title@href", thumbnail: "img@data-src | img@src" }, pages: { type: "link", next: "a.next@href" } } };
    const h = definitionRuntime(def, env({ manifest: M, fetch: () => reply(text("markup/results.html"), 200, { "content-type": "text/html" }) }))
      .handlers() as any;
    const r = await h.search("moon", {});
    expect(r.tracks[0]).toEqual({ id: "bm-1", title: "Blue Moon", artists: ["Billie Holiday"], channel: "Billie Holiday", duration: 185,
      pageUrl: "https://api.example.com/track/bm-1", thumbnail: "https://img.example.com/1-lazy.jpg" });
    expect(r.tracks[2].pageUrl).toBe("https://music.example.com/track/rr-3");
    expect(r.continuation).toBe("https://api.example.com/search?q=moon&page=2");
  });

  it("reads XML rows by XPath", async () => {
    const def: Definition = { format: 1, answer: "xml", search: { request: { url: "https://api.example.com/feed" },
      rows: { each: "//item", id: "guid", title: "title", duration: { path: "itunes:duration" } } } };
    const h = definitionRuntime(def, env({ manifest: M, fetch: () => reply(text("markup/feed.xml"), 200, { "content-type": "application/rss+xml" }) }))
      .handlers() as any;
    expect((await h.search("", {})).tracks).toEqual([
      { id: "ep-1", title: "Episode One", artists: [], channel: "", duration: 750 },
      { id: "ep-2", title: "Episode Two", artists: [], channel: "" }]);
  });

  it("runs a named request for code, with the sign-in", async () => {
    const def: Definition = { format: 1, auth: { type: "query", name: "key", value: "k1" },
      requests: { lyrics: { request: { url: "https://api.example.com/lyrics/{id}" } } } };
    const rt = definitionRuntime(def, env({ manifest: M, fetch: (u) => reply({ id: u.pathname, key: u.searchParams.get("key") }) }));
    expect(await rt.request("lyrics", { id: "7" })).toEqual({ id: "/lyrics/7", key: "k1" });
    await expect(rt.request("nope")).rejects.toThrow(/no request nope/);
  });
});

describe("durations", () => {
  it("reads seconds, milliseconds, ticks and clocks", () => {
    expect([durationOf("302"), durationOf("302000", "ms"), durationOf("3020000000", "ticks"), durationOf("1:02:03"), durationOf("2:56"),
            durationOf("0"), durationOf("abc")]).toEqual([302, 302, 302, 3723, 176, undefined, undefined]);
  });
});

describe("a station's definition", () => {
  const RB = { id: "rb", name: "Radio Browser", settings: [], permissions: { network: ["radio-browser.info"] } };
  const def: Definition = {
    format: 1,
    search: { request: { url: "https://de1.api.radio-browser.info/json/stations/byname/{query}" },
              rows: { each: "[]", id: "stationuuid", title: "name", duration: { path: "bitrate", unit: "s" } } },
    stream: { request: { url: "https://de1.api.radio-browser.info/json/stations/byuuid/{id}" }, pick: "[0]",
              url: "{pick.url_resolved}", duration: { path: "pick.bitrate", unit: "s" }, live: true },
  } as unknown as Definition;
  const station = { stationuuid: "u1", name: "101 Smooth Jazz", bitrate: 128, url_resolved: "http://jking.example/b22139_128mp3" };
  const h = () => definitionRuntime(def, env({ manifest: RB, fetch: () => reply([station]) })).handlers() as any;
  it("marks every row and its stream live, with no length", async () => {
    const r = await h().search("jazz", {});
    expect(r.tracks[0]).toMatchObject({ id: "u1", title: "101 Smooth Jazz", live: true });
    expect(r.tracks[0].duration).toBeUndefined();
    const s = await h().resolveStream("u1", {});
    expect(s).toEqual({ url: "http://jking.example/b22139_128mp3", live: true });
  });
});
