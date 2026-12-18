import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: {}, cookieSource: "guest", browser: "", cookieProfile: "t" }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));
const stored = new Map<string, any>();
const names = new Map<string, any[]>();
vi.mock("./library", async () => {
  const { patchMetadata, suggestMetadata } = await import("./metadata-heuristic");
  return {
    updateTrackMetadata: (id: string, m: any) => { stored.set(id, patchMetadata(stored.get(id), m)); return true; },
    cacheAlbumArt: async () => null,
    localFileOf: () => undefined,
    getTrackMetadata: () => undefined,
    setTrackReview: () => true,
    storeTrackNames: () => {},
    storeArtistNames: () => 0,
    storeRecordingNames: () => {},
    claimsStore: () => null,
    artistCache: { get: () => null, put: () => {} },
    ownWords: (t: any) => suggestMetadata(t.title, t.channel),
    lookupNamesOf: (t: any) => names.get(t.id) ?? [],
    uploaderTitleOf: () => undefined,
  };
});

import { lookupAll } from "./tagging";
import { __resetMbHoldForTest, setIdentifiers } from "./metadata";

const realFetch = globalThis.fetch;
let urls: string[];
function serve(...routes: Array<[string, (u: string) => any]>) {
  globalThis.fetch = (async (input: any) => {
    const u = decodeURIComponent(String(input));
    urls.push(u);
    for (const [part, body] of routes) if (u.includes(part)) return new Response(JSON.stringify(body(u)), { status: 200 });
    return new Response(JSON.stringify({ recordings: [], artists: [], data: [] }), { status: 200 });
  }) as any;
}
let logs: string[];
beforeEach(() => {
  urls = []; logs = []; stored.clear(); names.clear(); __resetMbHoldForTest();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

const MBID = "d5e41e79-e2d1-4330-9d3d-e37fa38196a4";
const release = { id: "rel", title: "クローンクローン", date: "2024-05-01", status: "Official", "release-group": { id: "rg", "primary-type": "Single" } };
const recording = (title: string) => ({ id: MBID, score: 100, title, length: 150000, "artist-credit": [{ name: "Atena" }], releases: [release] });
const mb = (title = "クローンクローン"): [string, (u: string) => any] =>
  ["musicbrainz.org/ws/2/recording", (u) => ({ recordings: u.includes(`recording:"クローンクローン"`) ? [recording(title)] : [] })];
const deezer: [string, (u: string) => any] = ["deezer.com/search", (u) => ({ data: u.includes("Clone Clone") ? [
  { id: 1, title: "Clone Clone (feat. GUMI & KAGAMINE RIN)", artist: { name: "Atena" }, duration: 150, album: { title: "Clone Clone" } }] : [] })];
const track = { id: "bmbAm-fKnbQ", title: "Clone Clone / GUMI, Kagamine Rin", channel: "Atena", duration: 150, thumbnail: "",
                downloaded: false, addedAt: 1, source: "youtube" } as any;
const ONLY = { tagYoutubeMusic: false, tagMusicBrainz: true, tagDeezer: true, ui: { tagAcoustid: false } };

describe("Look up asks a service that missed by the names the others gave", () => {
  it("MusicBrainz, missed by the parsed title, is asked by the song's original and found; the log names it", async () => {
    serve(mb(), deezer);
    names.set(track.id, [{ from: "youtube original", titles: ["クローンクローン"] }]);
    const r = await lookupAll(track, ONLY, { log: (m) => logs.push(m) });
    expect(urls.filter((u) => u.includes("ws/2/recording?"))).toHaveLength(2);
    expect(urls.filter((u) => u.includes(`ws/2/recording/${MBID}?inc=`))).toHaveLength(1);
    expect(r.hits.map((h) => [h.source, h.cleanTitle])).toEqual([["musicbrainz", "クローンクローン"],
                                                                 ["deezer", "Clone Clone (feat. GUMI & KAGAMINE RIN)"]]);
    expect(r.hits[0].learned).toBeUndefined();
    expect(logs).toContain("[lookup] bmbAm-fKnbQ round 1: musicbrainz miss, deezer hit");
    expect(logs.some((m) => m.startsWith(`[lookup] bmbAm-fKnbQ: musicbrainz by "Atena" - "クローンクローン" (from youtube original)`)
                            && m.includes(`mbid ${MBID}`))).toBe(true);
    expect(logs.some((m) => m.startsWith(`[lookup] bmbAm-fKnbQ: deezer as asked`))).toBe(true);
  });

  it("a name that finds another version is no hit", async () => {
    serve(mb("クローンクローン (Remix)"), deezer);
    names.set(track.id, [{ from: "youtube original", titles: ["クローンクローン"] }]);
    const r = await lookupAll(track, ONLY, { log: (m) => logs.push(m) });
    expect(r.hits.map((h) => h.source)).toEqual(["deezer"]);
    expect(logs).toContain("[lookup] bmbAm-fKnbQ musicbrainz: no hit by 1 other names");
  });

  it("an identifier plugin is its own source: asked in round one, asked again by another name, its hit applied", async () => {
    serve(mb(), deezer);
    const asked: any[] = [];
    names.set(track.id, [{ from: "youtube original", titles: ["クローンクローン"] }]);
    setIdentifiers({ list: () => ["idplug"], identify: async (_id, song) => {
      asked.push({ title: song.title, artists: song.artists });
      return song.title === "クローンクローン" ? { title: "クローンクローン", artists: ["Atena"], keys: [],
                                                names: [{ field: "title", value: "Clone Clone", kind: "translation" }] } : null;
    } });
    try {
      const r = await lookupAll(track, { ...ONLY, tagMusicBrainz: false }, { log: (m) => logs.push(m) });
      expect(asked.filter((a) => a.title === "Clone Clone")).toEqual([{ title: "Clone Clone", artists: ["Atena"] }]);
      expect(asked.at(-1)).toEqual({ title: "クローンクローン", artists: ["Atena"] });
      expect(logs).toContain("[lookup] bmbAm-fKnbQ round 1: idplug miss, deezer hit");
      expect(logs).toContain(`[lookup] bmbAm-fKnbQ idplug hit by "Atena" - "クローンクローン" (from youtube original)`);
      expect(r.hits.map((h) => h.source)).toEqual(["idplug", "deezer"]);
      expect(r.hits[0].learned?.song.map((n) => [n.value, n.origin])).toContainEqual(["Clone Clone", "idplug"]);
    } finally { setIdentifiers(null); }
  });
});

describe("MusicBrainz refusing a request for its rate", () => {
  it("is asked once more after the hold, and its answer counts", async () => {
    let refused = 0;
    globalThis.fetch = (async (input: any) => {
      const u = decodeURIComponent(String(input));
      urls.push(u);
      if (u.includes("musicbrainz") && !refused++) return new Response("busy", { status: 503 });
      return new Response(JSON.stringify({ recordings: [recording("クローンクローン")] }), { status: 200 });
    }) as any;
    const r = await lookupAll({ ...track, title: "クローンクローン / GUMI, 鏡音リン" }, { ...ONLY, tagDeezer: false }, { log: (m) => logs.push(m) });
    expect(r.hits.map((h) => h.source)).toEqual(["musicbrainz"]);
    expect(r.error).toBeUndefined();
    expect(urls.filter((u) => u.includes("ws/2/recording?"))).toHaveLength(2);
  }, 20_000);
});

describe("MusicBrainz refusing round one again and again", () => {
  it("is asked by the same words in round two; nothing found while it refuses says it did not answer", async () => {
    let calls = 0, refuse = 2;
    globalThis.fetch = (async (input: any) => {
      const u = decodeURIComponent(String(input));
      urls.push(u);
      if (u.includes("musicbrainz")) { calls++; if (refuse-- > 0) return new Response("busy", { status: 503 }); }
      return new Response(JSON.stringify({ recordings: [recording("クローンクローン")], data: [] }), { status: 200 });
    }) as any;
    const t = { ...track, title: "クローンクローン / GUMI, 鏡音リン" };
    const r = await lookupAll(t, { ...ONLY, tagDeezer: false }, { log: (m) => logs.push(m) });
    expect(r.hits.map((h) => h.source)).toEqual(["musicbrainz"]);
    expect(logs.some((m) => m.includes("(from asked again)"))).toBe(true);
    globalThis.fetch = (async () => new Response("busy", { status: 503 })) as any;
    expect(await lookupAll(t, { ...ONLY, tagDeezer: false }, { log: () => {} })).toEqual({ hits: [], error: "unanswered: MusicBrainz" });
    expect(calls).toBeGreaterThan(2);
  }, 60_000);
});

describe("MusicBrainz refusing round one, then answering round two with nothing", () => {
  it("is a miss, not an unanswered lookup: Backyard | バックヤード / Wisteria", async () => {
    let refuse = 2;
    globalThis.fetch = (async (input: any) => {
      const u = decodeURIComponent(String(input));
      urls.push(u);
      if (u.includes("musicbrainz") && refuse-- > 0) return new Response("busy", { status: 503 });
      return new Response(JSON.stringify({ recordings: [], data: [] }), { status: 200 });
    }) as any;
    const t = { ...track, title: "Backyard | バックヤード / Wisteria [Original Video]", channel: "wisteriairoha" };
    const r = await lookupAll(t, { ...ONLY, tagDeezer: false }, { log: (m) => logs.push(m) });
    expect(logs.some((m) => m.includes("asked again"))).toBe(true);
    expect(r).toEqual({ hits: [] });
  }, 60_000);
});

describe("Look up finds what melo already knows", () => {
  const MB_ONLY = { tagYoutubeMusic: false, tagMusicBrainz: true, tagDeezer: false, ui: { tagAcoustid: false } };
  const held = { ...recording("クローンクローン"), releases: [] };

  it("names the recording the song holds by its sound when MusicBrainz's searches find none", async () => {
    serve([`ws/2/recording/${MBID}`, () => held]);
    const asked: string[] = [];
    const r = await lookupAll(track, MB_ONLY, { log: (m) => logs.push(m), recording: (t) => { asked.push(t.id); return MBID; } });
    expect(asked).toEqual([track.id]);
    expect(r.hits.map((h) => [h.source, h.cleanTitle, h.artist, h.album])).toEqual([["musicbrainz", "クローンクローン", "Atena", undefined]]);
    expect(logs).toContain("[lookup] bmbAm-fKnbQ round 1: musicbrainz hit");
  });

  it("is read though MusicBrainz refused the searches", { timeout: 30000 }, async () => {
    globalThis.fetch = (async (input: any) => {
      const u = decodeURIComponent(String(input));
      urls.push(u);
      if (u.includes(`ws/2/recording/${MBID}`)) return new Response(JSON.stringify(held), { status: 200 });
      return new Response("busy", { status: 503, headers: { "Retry-After": "0" } });
    }) as any;
    const r = await lookupAll(track, MB_ONLY, { log: (m) => logs.push(m), recording: () => MBID });
    expect(r.hits.map((h) => [h.source, h.cleanTitle])).toEqual([["musicbrainz", "クローンクローン"]]);
    expect(r.error).toBeUndefined();
  });

  it("is not read when a search found the song, nor without a recording", async () => {
    serve(mb());
    names.set(track.id, [{ from: "youtube original", titles: ["クローンクローン"] }]);
    let asked = 0;
    await lookupAll({ ...track, title: "クローンクローン" }, MB_ONLY, { log: (m) => logs.push(m), recording: () => { asked++; return MBID; } });
    expect(asked).toBe(0);
    serve();
    expect((await lookupAll(track, MB_ONLY, { log: (m) => logs.push(m), recording: () => undefined })).hits).toEqual([]);
    expect(urls.some((u) => u.includes(`ws/2/recording/${MBID}`))).toBe(false);
  });

  it("takes a recording on no release by name, with no album, after one on a release", async () => {
    const bare = { ...recording("クローンクローン"), id: "b1a9c0e9-d987-4042-ae91-78d6a3267d69", releases: [] };
    serve(["musicbrainz.org/ws/2/recording?", () => ({ recordings: [bare] })]);
    const r = await lookupAll({ ...track, title: "クローンクローン" }, MB_ONLY, { log: (m) => logs.push(m) });
    expect(r.hits.map((h) => [h.cleanTitle, h.album])).toEqual([["クローンクローン", undefined]]);
    serve(["musicbrainz.org/ws/2/recording?", () => ({ recordings: [bare, recording("クローンクローン")] })]);
    const both = await lookupAll({ ...track, title: "クローンクローン" }, MB_ONLY, { log: (m) => logs.push(m) });
    expect(both.hits.map((h) => [h.cleanTitle, h.album])).toEqual([["クローンクローン", "クローンクローン"]]);
  });
});
