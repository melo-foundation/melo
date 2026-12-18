import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { aliasNames, mbHitNames } from "./names/sources";
import { join } from "path";
import { pickMbRecording, searchableTitle, lookupMetadata, lookupOrder, setIdentifiers, identifierPlugins, mbRecording, lookupFailures, deezerIsrc, deezerIsrcRecord, lookupDeezer, lookupMusicBrainz, setDeezerRequests, mbRecordingOf, mbArtist, mbWorkAliases, lookupMusicBrainzByVideo, youtubeVideoOf, mbSongTitle, __resetVideoLinksForTest, __resetMbHoldForTest, type DeezerAsk, type MbArtist } from "./metadata";
import { normalizeIdentity } from "./songs/model";

describe("searchableTitle", () => {
  it("finds nothing in titles that are not words", () => {
    expect(searchableTitle("████████████   ████   ██████")).toBe("");
    expect(searchableTitle("‪")).toBe("");
    expect(searchableTitle("!!! ??? ---")).toBe("");
    expect(searchableTitle("")).toBe("");
  });

  it("keeps real titles, including CJK", () => {
    expect(searchableTitle("ONE TRACK MIND")).toBe("one track mind");
    expect(searchableTitle("ヒバナ")).not.toBe("");
  });
});

describe("lookupMetadata", () => {
  it("does not reach the network when there is nothing to search for", async () => {
    const fetchSpy = globalThis.fetch;
    let called = false;
    globalThis.fetch = (async () => { called = true; throw new Error("no network in test"); }) as any;
    try {
      await expect(lookupMetadata("", "‪")).resolves.toBeNull();
      await expect(lookupMetadata("", "████████")).resolves.toBeNull();
      expect(called).toBe(false);
    } finally {
      globalThis.fetch = fetchSpy;
    }
  });
});

describe("title-only fallback", () => {
  function stubDeezerCover() {
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      if (u.includes("deezer.com/search")) {
        return new Response(JSON.stringify({ data: [{
          title: "いますぐ輪廻 / Retry Now (8-Bit Cover)",
          artist: { name: "Pixel League Music" },
          album: { title: "いますぐ輪廻 / Retry Now (8-Bit Cover)" },
        }]}), { status: 200 });
      }
      return new Response(JSON.stringify({ recordings: [], artists: [], data: [] }),
                          { status: 200 });
    }) as any;
  }

  it("refuses a rendition of the track it was asked about", async () => {
    const real = globalThis.fetch;
    stubDeezerCover();
    try {
      await expect(lookupMetadata("NAKISO", "いますぐ輪廻")).resolves.toBeNull();
    } finally {
      globalThis.fetch = real;
    }
  });

  it("takes a result that is the same track by an artist asked about", { timeout: 20000 }, async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: any) => {
      if (String(url).includes("deezer.com/search")) {
        return new Response(JSON.stringify({ data: [{
          title: "いますぐ輪廻",
          artist: { name: "なきそ" },
          album: { title: "いますぐ輪廻" },
        }]}), { status: 200 });
      }
      return new Response(JSON.stringify({ recordings: [], artists: [], data: [] }),
                          { status: 200 });
    }) as any;
    try {
      const r = await lookupMetadata("NAKISO", "いますぐ輪廻", "なきそ");
      expect(r?.cleanTitle).toBe("いますぐ輪廻");
      expect(r?.artist).toBe("なきそ");
      await expect(lookupMetadata("NAKISO", "いますぐ輪廻")).resolves.toBeNull();
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("lookupOrder", () => {
  const all = { ytmusic: true, musicbrainz: true, deezer: true };

  it("asks every service, in the chain's order, when all are on", () => {
    expect(lookupOrder(all)).toEqual(["musicbrainz", "deezer"]);
  });

  it("asks YouTube Music first, and only with a video id", () => {
    expect(lookupOrder(all, "uSFXOBaqiR8")).toEqual(["ytmusic", "musicbrainz", "deezer"]);
    expect(lookupOrder({ ...all, ytmusic: false }, "uSFXOBaqiR8")).toEqual(["musicbrainz", "deezer"]);
  });

  it("leaves out what is switched off", () => {
    expect(lookupOrder({ ...all, musicbrainz: false })).toEqual(["deezer"]);
    expect(lookupOrder({ ...all, deezer: false })).toEqual(["musicbrainz"]);
  });

  it("asks the identifier plugins that are on after YouTube Music, before MusicBrainz", () => {
    setIdentifiers({ list: () => ["lastfm", "musicbrainz"], identify: async () => null });
    try {
      expect(identifierPlugins()).toEqual(["lastfm"]);
      expect(lookupOrder(all, "uSFXOBaqiR8")).toEqual(["ytmusic", "lastfm", "musicbrainz", "deezer"]);
      expect(lookupOrder({ ...all, musicbrainz: false, deezer: false })).toEqual(["lastfm"]);
    } finally { setIdentifiers(null); }
    expect(lookupOrder(all)).toEqual(["musicbrainz", "deezer"]);
  });
});

describe("an identifier plugin in the lookup chain", () => {
  const none = { ytmusic: false, musicbrainz: false, deezer: false };
  afterEach(() => setIdentifiers(null));

  it("answers a lookup as its own source, with its keys, scored as any service", async () => {
    const asked: Array<[string, unknown]> = [];
    setIdentifiers({ list: () => ["lastfm"], identify: async (id, song) => {
      asked.push([id, song]);
      return { title: "Hello", artists: ["Adele"], album: "25", keys: [{ kind: "mbid", value: "rec-1" }] };
    } });
    const r = await lookupMetadata("Adele", "Hello", undefined, none);
    expect(asked).toEqual([["lastfm", { title: "Hello", artists: ["Adele"], keys: [] }]]);
    expect(r).toMatchObject({ artist: "Adele", cleanTitle: "Hello", album: "25", source: "lastfm",
                              keys: [{ kind: "mbid", value: "rec-1" }] });
    expect(r!.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it("a plugin that names another song is not taken", async () => {
    setIdentifiers({ list: () => ["lastfm"], identify: async () => ({ title: "Someone Like You", artists: ["Adele"], keys: [] }) });
    expect(await lookupMetadata("Adele", "Hello", undefined, none)).toBeNull();
  });

  it("a plugin that fails is a failed lookup, and the chain goes on", async () => {
    setIdentifiers({ list: () => ["lastfm"], identify: async () => { throw new Error("Last.fm: Invalid API key"); } });
    const before = lookupFailures();
    expect(await lookupMetadata("Adele", "Hello", undefined, none)).toBeNull();
    expect(lookupFailures()).toBe(before + 1);
  });

  it("asks nothing when every service is off", () => {
    expect(lookupOrder({ ytmusic: false, musicbrainz: false, deezer: false }, "uSFXOBaqiR8")).toEqual([]);
  });

  const MEME = normalizeIdentity({
    title: "memeしい", album: "memeしい", year: 2025, duration: 159, byCopy: true,
    artists: [{ name: "青栗鼠", id: "80255", names: [{ value: "Aoris", kind: "romanization" }] },
              { name: "重音テト", id: "116", featured: true, names: [{ value: "Kasane Teto", kind: "romanization" }] }],
    names: [{ field: "title", value: "memeしい", lang: "ja", kind: "original" }, { field: "title", value: "memeism", lang: "en", kind: "translation" },
            { field: "title", value: "memeshii", lang: "ja-Latn", kind: "romanization" }, { field: "title", value: "cowardly" }],
    url: "https://vocadb.net/S/812345",
  }, "vocadb")!;

  it("an identifier's artist is credited once, never featured on their own song", () => {
    const twice = (b: Record<string, unknown>) => normalizeIdentity({ title: "Lemon", artists: [{ name: "ハチ", id: "49" }, b] }, "vocadb")!;
    for (const b of [{ name: "Hachi", id: "49", featured: true }, { name: "ハチ", featured: true }, { name: "ハチ" }]) {
      expect(twice(b).credit).toBeUndefined();
      expect(twice(b).credits ?? [{ name: "ハチ" }]).toHaveLength(1);
    }
    const miku = normalizeIdentity({ title: "t", artists: [{ name: "Miku", featured: true }, { name: "Miku" }] })!;
    expect([miku.artists, miku.credit, miku.credits]).toEqual([["Miku"], undefined, undefined]);
    expect(MEME.credit).toBe("青栗鼠 feat. 重音テト");
  });

  it("an identifier's page link is kept when it is a web link", () => {
    expect(MEME.url).toBe("https://vocadb.net/S/812345");
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://", "vocadb.net/S/1", `https://a.b/${"x".repeat(600)}`])
      expect(normalizeIdentity({ title: "t", url })!.url).toBeUndefined();
  });

  it("a plugin that found the song by the copy sent is exact, with its names, credit and year", async () => {
    const asked: unknown[] = [];
    setIdentifiers({ list: () => ["vocadb"], identify: async (_id, song) => { asked.push(song); return MEME; } });
    const r = await lookupMetadata("青栗鼠/Aoris", "memeしくてごめん", undefined, none, undefined,
                                   { title: "memeしくてごめん", channel: "青栗鼠/Aoris", duration: 160, copy: { source: "youtube", id: "q_mvEsO_yiM" } });
    expect(asked[0]).toMatchObject({ copy: { source: "youtube", id: "q_mvEsO_yiM", media: "both" }, duration: 160 });
    expect(r).toMatchObject({ artist: "青栗鼠 feat. 重音テト", cleanTitle: "memeしい", album: "memeしい", year: 2025, source: "vocadb", confidence: 1,
                              page: "https://vocadb.net/S/812345" });
    const song = r!.learned!.song.map((n) => [n.field, n.value, n.lang, n.role, n.origin]);
    expect(song).toEqual(expect.arrayContaining([
      ["title", "memeしい", "ja", "original", "vocadb"], ["title", "memeism", "en", "translation", "vocadb"],
      ["title", "memeshii", "ja-Latn", "romanised", "vocadb"], ["title", "cowardly", "und-Latn", "", "vocadb"],
      ["artist", "青栗鼠 feat. 重音テト", "ja", "original", "vocadb"], ["artist", "Aoris feat. Kasane Teto", "ja-Latn", "romanised", "vocadb"]]));
    expect(r!.learned!.artists.map((a) => [a.owner, a.names.map((n) => [n.value, n.role])])).toEqual([
      ["artist:vocadb:80255", [["青栗鼠", "original"], ["Aoris", "romanised"]]],
      ["artist:vocadb:116", [["重音テト", "original"], ["Kasane Teto", "romanised"]]]]);
  });

  it("a plugin's answer by name scores by the best of its names, with its length", async () => {
    setIdentifiers({ list: () => ["vocadb"], identify: async () => ({ ...MEME, byCopy: undefined }) });
    const r = await lookupMetadata("Aoris", "memeism", undefined, none, undefined, { title: "memeism", channel: "Aoris", duration: 159 });
    expect(r).toMatchObject({ cleanTitle: "memeしい", source: "vocadb" });
    expect(r!.confidence).toBe(1);
    expect(await lookupMetadata("Aoris", "memeism", undefined, none, undefined, { title: "memeism", channel: "Aoris", duration: 240 })).toBeNull();
  });

  const LEMON = normalizeIdentity({ title: "Lemon", year: 2018, duration: 275, byCopy: true, url: "https://vocadb.net/S/212421",
                                    names: [{ field: "title", value: "Lemon", lang: "en", kind: "original" }] }, "vocadb")!;
  const LEMON_FACTS = { title: "米津玄師 MV「Lemon」", channel: "米津玄師", duration: 276, copy: { source: "youtube", id: "SX_ViT4Ra7k" } };

  it("an answer crediting no one claims no artist, and counts by its copy", async () => {
    setIdentifiers({ list: () => ["vocadb"], identify: async () => LEMON });
    const r = await lookupMetadata("米津玄師", "Lemon", undefined, none, undefined, LEMON_FACTS);
    expect(r).toMatchObject({ cleanTitle: "Lemon", year: 2018, source: "vocadb", confidence: 1 });
    expect(r!.artist).toBeUndefined();
    expect(r!.album).toBeUndefined();
    expect(r!.learned!.song.filter((n) => n.field === "artist")).toEqual([]);
  });

  it("by name, an answer crediting no one needs the same title within 2 s of the same length", async () => {
    setIdentifiers({ list: () => ["vocadb"], identify: async () => ({ ...LEMON, byCopy: undefined }) });
    const ask = (title: string, duration?: number) =>
      lookupMetadata("米津玄師", title, undefined, none, undefined, { title, channel: "米津玄師", ...(duration ? { duration } : {}) });
    const r = await ask("Lemon", 276);
    expect(r).toMatchObject({ cleanTitle: "Lemon", source: "vocadb" });
    expect(r!.artist).toBeUndefined();
    expect(r!.confidence).toBeGreaterThanOrEqual(0.9);
    for (const [title, duration] of [["Lemon", 280], ["Lemon", undefined], ["Lemon Tea", 275]] as const)
      expect(await ask(title, duration), `${title} ${duration}`).toBeNull();
  });

  it("an answer by copy needs the copy to have been sent", async () => {
    setIdentifiers({ list: () => ["vocadb"], identify: async () => MEME });
    expect(await lookupMetadata("Someone", "Other", undefined, none)).toBeNull();
  });
});

describe("mbRecording", () => {
  it("mbRecording reads title, artists, length, ISRCs, the recording's aliases and each artist's primary Latin names", { timeout: 30000 }, async () => {
    const real = globalThis.fetch;
    const asked: string[] = [];
    const body = readFileSync(join(__dirname, "songs/fixtures/mb-recording.json"), "utf8");
    globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response(body, { status: 200 }); }) as any;
    try {
      const rec = await mbRecording("833F00E1-781F-4EDD-90E4-E52712618862");
      expect(rec).toMatchObject({
        title: "Get Lucky", artists: ["Daft Punk", "Pharrell Williams", "Nile Rodgers"], duration: 369,
        aliases: [{ name: "Get Lucky (feat. Pharrell Williams & Nile Rodgers)", primary: false, ended: false },
                  { name: "Get Lucky (feat. Pharrell Williams and Nile Rodgers)", primary: false, ended: false }],
        keys: [{ kind: "isrc", value: "USQX91300108", how: "inferred", copy: "" }],
      });
      expect(rec?.artistAliases).toBeUndefined();
      expect(asked).toHaveLength(1);
      expect(await mbRecording("../x")).toBeNull();
      expect(asked).toHaveLength(1);
      const failures = lookupFailures();
      globalThis.fetch = (async () => new Response("{}", { status: 503 })) as any;
      await expect(mbRecording("833f00e1-781f-4edd-90e4-e52712618862")).rejects.toThrow("503");
      globalThis.fetch = (async () => { throw new Error("offline"); }) as any;
      await expect(mbRecording("833f00e1-781f-4edd-90e4-e52712618862")).rejects.toThrow("offline");
      expect(lookupFailures()).toBe(failures);
      globalThis.fetch = (async () => new Response("{}", { status: 404 })) as any;
      expect(await mbRecording("833f00e1-781f-4edd-90e4-e52712618862")).toBeNull();
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("mbWorkAliases", () => {
  it("reads a work's aliases once a session; a refusal is none, a busy MusicBrainz a throw", { timeout: 30000 }, async () => {
    const real = globalThis.fetch;
    const asked: string[] = [];
    const work = { id: "09edcacd-80c1-407a-9779-d6c34cd77ea0", title: "x", aliases: [
      { name: "Memeism", locale: "en", primary: true, type: "Work name" }, { name: "meme", type: "Search hint", ended: true }] };
    globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response(JSON.stringify(work), { status: 200 }); }) as any;
    try {
      const want = [{ name: "Memeism", locale: "en", primary: true, type: "Work name", ended: false },
                    { name: "meme", primary: false, type: "Search hint", ended: true }];
      expect(await mbWorkAliases(work.id.toUpperCase())).toEqual(want);
      expect(await mbWorkAliases(work.id)).toEqual(want);
      expect(asked).toEqual([`https://musicbrainz.org/ws/2/work/${work.id}?inc=aliases&fmt=json`]);
      expect(await mbWorkAliases("../x")).toEqual([]);
      globalThis.fetch = (async () => new Response("{}", { status: 503 })) as any;
      await expect(mbWorkAliases("19edcacd-80c1-407a-9779-d6c34cd77ea0")).rejects.toThrow("503");
      globalThis.fetch = (async () => new Response("{}", { status: 404 })) as any;
      expect(await mbWorkAliases("19edcacd-80c1-407a-9779-d6c34cd77ea0")).toEqual([]);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("MusicBrainz names", () => {
  const KIKUO = "\u304d\u304f\u304a";
  let real: typeof fetch;
  const asked: string[] = [];
  const serve = (fixture: string) => {
    const body = readFileSync(join(__dirname, `songs/fixtures/${fixture}`), "utf8");
    globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response(body, { status: 200 }); }) as any;
  };
  beforeEach(() => { real = globalThis.fetch; asked.length = 0; });
  afterEach(() => { globalThis.fetch = real; });

  it("a recording brings its aliases", { timeout: 20000 }, async () => {
    serve("mb-recording-27fe9c66.json");
    const rec = await mbRecording("27fe9c66-ac54-4f04-b348-0889ec6ab0d3");
    expect(rec?.aliases).toContainEqual({ name: "Histrionic", locale: "en", primary: true, type: "Recording name", ended: false });
    expect(rec?.credits[0]).toMatchObject({ mbid: "23987750-a64d-4241-a147-2213890464a2", name: KIKUO });
    expect(rec?.credits[0].aliases).toContainEqual({ name: "Kikuo", locale: "en", primary: true, type: "Artist name", ended: false });
    expect(rec?.credits[0].aliases).toContainEqual({ name: "Kikou", primary: false, type: "Search hint", ended: false });
    expect(rec?.credits[0].aliases.filter((a) => a.ended).map((a) => a.name)).toHaveLength(3);
    expect(rec?.workLanguage).toBe("jpn");
  });

  it("a recording without aliases has none", { timeout: 20000 }, async () => {
    serve("mb-recording-dc7a233c.json");
    const rec = await mbRecording("dc7a233c-c386-4b50-bd9d-57bb260e3394");
    expect(rec?.aliases).toEqual([]);
    expect(rec?.disambiguation).toBe("music video");
    expect(rec?.credits).toEqual([{ mbid: "b37cf6ba-11e6-4f15-ae35-561d89816b35", name: "Nachoneko", type: "Character", country: "JP", aliases: [] }]);
  });

  it("a recording's artists are stored as a tagging hit's are", () => {
    const raw = JSON.parse(readFileSync(join(__dirname, "songs/fixtures/mb-recording-27fe9c66.json"), "utf8"));
    raw["artist-credit"][0].name = "Kikuo P";
    const rec = mbRecordingOf(raw)!;
    expect(rec.credits[0]).toMatchObject({ name: KIKUO, credited: "Kikuo P" });
    expect(aliasNames(rec, "c").artists).toEqual(mbHitNames(raw).artists);
  });

  it("a credit keeps its artist's sort name when it differs from the name", () => {
    const raw = JSON.parse(readFileSync(join(__dirname, "songs/fixtures/mb-recording-27fe9c66.json"), "utf8"));
    expect(mbRecordingOf(raw)!.credits[0]).toMatchObject({ name: KIKUO, sortName: "Kikuo", type: "Person", country: "JP" });
  });

  it("an artist is looked up once, for good; a refusal is noted and not asked again", { timeout: 20000 }, async () => {
    const kept = new Map<string, MbArtist | null>();
    const cache = { get: (id: string) => kept.get(id), put: (id: string, a: MbArtist | null) => { kept.set(id, a); } };
    serve("mb-artist-09d4a85c.json");
    const a = await mbArtist("09d4a85c-4916-4b4e-bc96-c4cfcf371046", cache);
    expect(a).toMatchObject({ sortName: "Yonezu, Kenshi", type: "Person", country: "JP" });
    expect(await mbArtist("09d4a85c-4916-4b4e-bc96-c4cfcf371046", cache)).toEqual(a);
    expect(asked).toEqual(["https://musicbrainz.org/ws/2/artist/09d4a85c-4916-4b4e-bc96-c4cfcf371046?inc=aliases+url-rels&fmt=json"]);
    globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response("{}", { status: 404 }); }) as any;
    expect(await mbArtist("23987750-a64d-4241-a147-2213890464a2", cache)).toBeNull();
    expect(await mbArtist("23987750-a64d-4241-a147-2213890464a2", cache)).toBeNull();
    expect(asked).toHaveLength(2);
    expect(kept.get("23987750-a64d-4241-a147-2213890464a2")).toBeNull();
    globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response("{}", { status: 503, headers: { "Retry-After": "0" } }); }) as any;
    await expect(mbArtist("b37cf6ba-11e6-4f15-ae35-561d89816b35", cache)).rejects.toThrow(/503/);
    expect(kept.has("b37cf6ba-11e6-4f15-ae35-561d89816b35")).toBe(false);
  });

  it("two lookups of one artist at once make one request", { timeout: 20000 }, async () => {
    const kept = new Map<string, MbArtist | null>();
    const cache = { get: (id: string) => kept.get(id), put: (id: string, a: MbArtist | null) => { kept.set(id, a); } };
    serve("mb-artist-09d4a85c.json");
    const [a, b] = await Promise.all([mbArtist("09d4a85c-4916-4b4e-bc96-c4cfcf371046", cache),
                                      mbArtist("09d4a85c-4916-4b4e-bc96-c4cfcf371046", cache)]);
    expect(a).toMatchObject({ type: "Person" });
    expect(b).toEqual(a);
    expect(asked).toHaveLength(1);
  });

  it("only a 404 or 400 is a refusal; another 4xx is asked again", { timeout: 20000 }, async () => {
    const kept = new Map<string, MbArtist | null>();
    const cache = { get: (id: string) => kept.get(id), put: (id: string, a: MbArtist | null) => { kept.set(id, a); } };
    globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response("{}", { status: 403 }); }) as any;
    await expect(mbArtist("b37cf6ba-11e6-4f15-ae35-561d89816b35", cache)).rejects.toThrow(/403/);
    expect(kept.has("b37cf6ba-11e6-4f15-ae35-561d89816b35")).toBe(false);
    globalThis.fetch = (async (url: any) => { asked.push(String(url)); return new Response("{}", { status: 400 }); }) as any;
    expect(await mbArtist("b37cf6ba-11e6-4f15-ae35-561d89816b35", cache)).toBeNull();
    expect(kept.get("b37cf6ba-11e6-4f15-ae35-561d89816b35")).toBeNull();
  });

  it("the lookup asks for aliases", { timeout: 20000 }, async () => {
    serve("mb-recording-dc7a233c.json");
    await mbRecording("dc7a233c-c386-4b50-bd9d-57bb260e3394");
    expect(asked).toEqual(["https://musicbrainz.org/ws/2/recording/dc7a233c-c386-4b50-bd9d-57bb260e3394?inc=isrcs+artist-credits+aliases+work-rels+url-rels&fmt=json"]);
  });
});

describe("deezerIsrc", () => {
  const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "deezer", name), "utf8"));
  const serve = (search: unknown) => {
    const urls: string[] = [];
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      urls.push(u);
      if (u.includes("deezer.com/search")) return new Response(JSON.stringify(search), { status: 200 });
      if (u.endsWith("deezer.com/track/67238735")) return new Response(JSON.stringify(fixture("track-67238735.json")), { status: 200 });
      return new Response("{}", { status: 404 });
    }) as any;
    return urls;
  };
  const side = (duration: number) => ({ title: "Get Lucky", artists: ["Daft Punk"], duration });
  let real: typeof fetch;
  beforeEach(() => { real = globalThis.fetch; });
  afterEach(() => { globalThis.fetch = real; setDeezerRequests(undefined); });

  it("a confirmed track within 3 s gives its ISRC, each request counted", async () => {
    const urls = serve(fixture("search-get-lucky.json"));
    let requests = 0;
    await expect(deezerIsrc(side(369), () => requests++)).resolves.toBe("USQX91300108");
    expect([urls.length, requests]).toEqual([1, 1]);
  });

  it("a search row without its ISRC reads the track once", async () => {
    const search = fixture("search-get-lucky.json");
    delete search.data.find((t: any) => t.id === 67238735).isrc;
    const urls = serve(search);
    let requests = 0;
    await expect(deezerIsrc(side(367), () => requests++)).resolves.toBe("USQX91300108");
    expect(urls.filter((u) => u.includes("/track/"))).toEqual(["https://api.deezer.com/track/67238735"]);
    expect(requests).toBe(2);
  });

  it("a length more than 3 s off, or no length, gives nothing", async () => {
    serve(fixture("search-get-lucky.json"));
    await expect(deezerIsrc(side(300))).resolves.toBeNull();
    await expect(deezerIsrc({ title: "Get Lucky", artists: ["Daft Punk"] })).resolves.toBeNull();
  });

  it("Deezer not answering throws", async () => {
    globalThis.fetch = (async () => new Response("", { status: 503 })) as any;
    await expect(deezerIsrc(side(367))).rejects.toThrow();
  });

  it("an ISRC is looked up as Deezer's track: its words and length, null when Deezer knows none, a throw when it cannot answer", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      urls.push(u);
      if (u.endsWith("/track/isrc:USQX91300108")) return new Response(JSON.stringify(fixture("track-67238735.json")), { status: 200 });
      return new Response(JSON.stringify({ error: { type: "DataException", message: "no data", code: 800 } }), { status: 200 });
    }) as any;
    let requests = 0;
    await expect(deezerIsrcRecord("USQX91300108", () => requests++))
      .resolves.toEqual({ title: "Get Lucky (feat. Pharrell Williams and Nile Rodgers)", artists: ["Daft Punk"], duration: 367 });
    expect([urls, requests]).toEqual([["https://api.deezer.com/track/isrc:USQX91300108"], 1]);
    await expect(deezerIsrcRecord("GBAAA0000001")).resolves.toBeNull();
    await expect(deezerIsrcRecord("not an isrc")).resolves.toBeNull();
    expect(urls).toHaveLength(2);
    globalThis.fetch = (async () => new Response("", { status: 503 })) as any;
    await expect(deezerIsrcRecord("USQX91300108")).rejects.toThrow();
  });

  it("tagging's Deezer requests are counted too, and its confirmed hit keeps the ISRC", async () => {
    const urls = serve(fixture("search-get-lucky.json"));
    let requests = 0;
    setDeezerRequests(() => requests++);
    expect(await lookupDeezer("Daft Punk", "Get Lucky", 367)).toMatchObject({ source: "deezer", isrc: "USQX91300108" });
    expect([urls.length, requests]).toEqual([1, 1]);
    expect((await lookupDeezer("Daft Punk", "Get Lucky", 300))?.isrc).toBeUndefined();
  });

  it("never waits behind MusicBrainz's pace", { timeout: 20000 }, async () => {
    serve(fixture("search-get-lucky.json"));
    const mb = Promise.all(["a", "b", "c"].map((x) => lookupMusicBrainz("Daft Punk", x)));
    await new Promise((ok) => setTimeout(ok, 10));
    const t0 = Date.now();
    await deezerIsrc(side(367));
    expect(Date.now() - t0).toBeLessThan(1000);
    await mb;
  });

  const row = (id: number, title: string, duration: number, isrc: string, artist = "Artist") =>
    ({ id, title, duration, isrc, artist: { name: artist }, album: { title: "x" } });
  const asked = (title: string, artists: string[], duration: number) => ({ title, artists, duration });
  const table: Array<[string, DeezerAsk, unknown[], string | null]> = [
    ["a live take within 3 s", asked("Song", ["Artist"], 200), [row(1, "Song (Live)", 200, "LIVE00000001")], null],
    ["a live take, the studio 30 s off", asked("Song", ["Artist"], 200),
     [row(1, "Song (Live)", 200, "LIVE00000001"), row(2, "Song", 230, "STUD00000001")], null],
    ["a remaster beside the original", asked("Song", ["Artist"], 200),
     [row(1, "Song - 2011 Remaster", 200, "REMA00000001"), row(2, "Song", 200, "ORIG00000001")], null],
    ["a remaster nearer than the original", asked("Song", ["Artist"], 200),
     [row(2, "Song", 202, "ORIG00000001"), row(1, "Song (Remastered 2009)", 200, "REMA00000001")], null],
    ["the title by someone else", asked("Song", ["Artist"], 200), [row(1, "Song", 200, "OTHR00000001", "Someone Else")], null],
    ["Taylor's Version first", asked("Love Story", ["Taylor Swift"], 235),
     [row(1, "Love Story (Taylor's Version)", 235, "TAYV00000001", "Taylor Swift"), row(2, "Love Story", 235, "ORIG00000002", "Taylor Swift")],
     "ORIG00000002"],
    ["a demo", asked("Song", ["Artist"], 200), [row(1, "Song (Demo)", 199, "DEMO00000001")], null],
    ["a reprise", asked("Song", ["Artist"], 200), [row(1, "Song (Reprise)", 201, "REPR00000001")], null],
    ["a sequel", asked("Closer", ["Artist"], 200), [row(1, "Closer 2", 200, "SEQU00000001")], null],
    ["a radio edit", asked("Song", ["Artist"], 200), [row(1, "Song (Radio Edit)", 198, "EDIT00000001")], null],
    ["the studio song for a live take", asked("Song (Live)", ["Artist"], 200), [row(1, "Song", 200, "STUD00000001")], null],
    ["a remix", asked("Song", ["Artist"], 200), [row(1, "Song (Remix)", 200, "RMIX00000001")], null],
    ["a video on the artist's channel", { title: "Artist - Song (Official Video)", channel: "ArtistVEVO", duration: 200 },
     [row(1, "Song", 200, "STUD00000001")], "STUD00000001"],
    ["the one song", asked("Song", ["Artist"], 200), [row(1, "Song (Live)", 200, "LIVE00000001"), row(2, "Song", 201, "STUD00000001")],
     "STUD00000001"],
  ];
  for (const [name, side, data, want] of table) {
    it(`${name}: ${want ?? "nothing"}`, async () => {
      globalThis.fetch = (async () => new Response(JSON.stringify({ data }), { status: 200 })) as any;
      expect(await deezerIsrc(side)).toBe(want);
    });
  }
});

describe("the MusicBrainz recording that links the video", () => {
  const fixture = (name: string) => readFileSync(join(__dirname, "songs", "fixtures", name), "utf8");
  const VIDEO = "F5V5fxKVLXo", MBID = "6914d6c5-0231-4ebe-9e08-e2f07196b720";
  const facts = { title: "【ちくわ】人生マタタビ【オリジナル曲】", channel: "ちくわちゃんねる", duration: 207, video: VIDEO };
  const ON = { ytmusic: false, musicbrainz: true, deezer: false };
  const was = globalThis.fetch;
  let asked: string[] = [];
  const serve = (url: (u: string) => Response) => {
    globalThis.fetch = (async (input: any) => {
      const u = String(input);
      asked.push(u);
      if (u.includes("/ws/2/url?")) return url(u);
      if (u.includes(`/ws/2/recording/${MBID}`)) return new Response(fixture("mb-recording-matatabi.json"), { status: 200 });
      return new Response(JSON.stringify({ recordings: [], artists: [] }), { status: 200 });
    }) as any;
  };
  beforeEach(() => { asked = []; __resetVideoLinksForTest(); __resetMbHoldForTest(); });
  afterEach(() => { globalThis.fetch = was; });

  it("is the song's, with no title or artist check, when no recording matches by name", { timeout: 30000 }, async () => {
    serve(() => new Response(fixture("mb-url-matatabi.json"), { status: 200 }));
    const r = await lookupMetadata("ちくわ", "人生マタタビ", "ちくわちゃんねる", ON, undefined, facts);
    expect(r).toMatchObject({ source: "musicbrainz", artist: "ちくわちゃん", cleanTitle: "人生マタタビ", confidence: 1,
                              keys: [{ kind: "mbid", value: MBID }] });
    expect(r!.album).toBeUndefined();
    expect(asked.filter((u) => u.includes("/ws/2/url?"))).toEqual(
      [`https://musicbrainz.org/ws/2/url?resource=${encodeURIComponent(`https://www.youtube.com/watch?v=${VIDEO}`)}&inc=recording-rels&fmt=json`]);
  });

  it("a music video recording's title is the song's, without its video mark", { timeout: 30000 }, async () => {
    const mv = JSON.parse(fixture("mb-recording-matatabi.json"));
    mv.title = "人生マタタビ (Official Music Video)";
    globalThis.fetch = (async (input: any) => {
      const u = String(input);
      if (u.includes("/ws/2/url?")) return new Response(fixture("mb-url-matatabi.json"), { status: 200 });
      return new Response(JSON.stringify(mv), { status: 200 });
    }) as any;
    expect(await lookupMusicBrainzByVideo(VIDEO)).toMatchObject({ cleanTitle: "人生マタタビ" });
    expect(mbRecordingOf(mv)!.title).toBe("人生マタタビ");
    expect(["アイドル (Official Music Video)", "Idol [MV]", "Song (Official Video) [PV]", "Song (Lyric Video)"].map(mbSongTitle))
      .toEqual(["アイドル", "Idol", "Song", "Song"]);
    expect(["Song (Live Video Edit)", "Song (Acoustic)", "(Official Video)"].map(mbSongTitle))
      .toEqual(["Song (Live Video Edit)", "Song (Acoustic)", "(Official Video)"]);
  });

  it("on no release, dates from its link to the video", { timeout: 30000 }, async () => {
    const dated = JSON.parse(fixture("mb-recording-matatabi.json"));
    for (const r of dated.relations ?? []) if (r["target-type"] === "url") r.begin = "2021-03-14";
    globalThis.fetch = (async (input: any) => {
      const u = String(input);
      asked.push(u);
      if (u.includes("/ws/2/url?")) return new Response(fixture("mb-url-matatabi.json"), { status: 200 });
      return new Response(JSON.stringify(dated), { status: 200 });
    }) as any;
    expect(await lookupMusicBrainzByVideo(VIDEO)).toMatchObject({ year: 2021 });
    expect(asked.find((u) => u.includes(`/ws/2/recording/${MBID}`))).toContain("url-rels");
    __resetVideoLinksForTest();
    serve(() => new Response(fixture("mb-url-matatabi.json"), { status: 200 }));
    expect((await lookupMusicBrainzByVideo(VIDEO))!.year).toBeUndefined();
  });

  it("is not asked without the copy's video", { timeout: 30000 }, async () => {
    serve(() => new Response(fixture("mb-url-matatabi.json"), { status: 200 }));
    expect(await lookupMetadata("ちくわ", "人生マタタビ", undefined, ON, undefined, { ...facts, video: undefined })).toBeNull();
    expect(asked.some((u) => u.includes("/ws/2/url?"))).toBe(false);
  });

  it("is none when no recording or more than one links the video", { timeout: 30000 }, async () => {
    serve(() => new Response("{}", { status: 404 }));
    expect(await lookupMusicBrainzByVideo(VIDEO)).toBeNull();
    __resetVideoLinksForTest();
    const two = JSON.parse(fixture("mb-url-matatabi.json"));
    two.relations.push({ ...two.relations[0], recording: { ...two.relations[0].recording, id: "b1a9c0e9-d987-4042-ae91-78d6a3267d69" } });
    serve(() => new Response(JSON.stringify(two), { status: 200 }));
    expect(await lookupMusicBrainzByVideo(VIDEO)).toBeNull();
    expect(asked.some((u) => u.includes("/ws/2/recording/"))).toBe(false);
  });

  it("names the videos a recording links", () => {
    expect(mbRecordingOf(JSON.parse(fixture("mb-recording-matatabi.json")))!.videos).toEqual([VIDEO]);
    for (const link of [`https://www.youtube.com/watch?v=${VIDEO}`, `https://youtu.be/${VIDEO}`, `https://music.youtube.com/watch?v=${VIDEO}&list=x`,
                        `https://m.youtube.com/watch?v=${VIDEO}`, `https://www.youtube.com/shorts/${VIDEO}`, `https://www.youtube.com/embed/${VIDEO}`])
      expect(youtubeVideoOf(link)).toBe(VIDEO);
    expect(youtubeVideoOf("https://www.youtube.com/channel/UC1234567890")).toBeUndefined();
    expect(youtubeVideoOf("https://vimeo.com/watch?v=F5V5fxKVLXo")).toBeUndefined();
  });
});

describe("pickMbRecording", () => {
  const credit = [{ name: "YOASOBI", joinphrase: "" }];
  const rec = (id: string, title: string, length: number, release: { title: string; type: string; date: string }) => ({
    id, title, length, "artist-credit": credit, isrcs: [],
    releases: [{ id: id + "r", title: release.title, status: "Official", date: release.date, "artist-credit": credit,
                 "release-group": { id: id + "g", "primary-type": release.type, "secondary-types": [] } }],
  });
  const live = rec("00000000-0000-4000-8000-000000000001", "夜に駆ける (2022.8.28 SPACE SHOWER SWEET LOVE SHOWER 2022)", 262000,
                   { title: "はじめての - EP", type: "EP", date: "2023-05-10" });
  const studio = rec("00000000-0000-4000-8000-000000000002", "夜に駆ける", 261000, { title: "夜に駆ける", type: "Single", date: "2019-12-15" });
  const other = rec("00000000-0000-4000-8000-000000000003", "夜に駆ける (English ver.)", 261000, { title: "E-SIDE", type: "Album", date: "2021-11-12" });
  const ask = { artist: "YOASOBI", title: "夜に駆ける", duration: 275, renditionOf: "YOASOBI「夜に駆ける」 Official Music Video" };

  it("takes the studio recording over a dated performance on an EP and another version on an album", () => {
    const hit = pickMbRecording([live, other, studio], ask);
    expect(hit?.cleanTitle).toBe("夜に駆ける");
    expect(hit?.keys?.[0]?.value).toBe(studio.id);
  });

  it("never takes a dated performance for a studio video", () => {
    expect(pickMbRecording([live], ask)).toBeNull();
  });
});
