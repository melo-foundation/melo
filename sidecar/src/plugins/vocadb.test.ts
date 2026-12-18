import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { existsSync, readFileSync } from "fs";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { join, resolve } from "path";
import { loadPluginDir } from "./manifest";
import { normalizeIdentity } from "../songs/model";

const PLUGIN_DIR = resolve(__dirname, "../../../plugins/vocadb");
const HAS_PLUGIN = existsSync(join(PLUGIN_DIR, "manifest.json"));
const origFetch = globalThis.fetch;

type Call = { path: string; params: Record<string, string>; ua: string };
let server: Server;
let base = "";
const calls: Call[] = [];
let answer: (path: string, p: Record<string, string>) => { status?: number; body: unknown } = () => ({ body: null });
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url!, "http://x");
    const params = Object.fromEntries(u.searchParams);
    calls.push({ path: u.pathname, params, ua: String(req.headers["user-agent"] ?? "") });
    const a = answer(u.pathname, params);
    res.writeHead(a.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(a.body));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  calls.length = 0;
  answer = () => ({ body: null });
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = new URL(String(input));
    if (u.host !== "vocadb.net" || u.protocol !== "https:") throw new Error(`not VocaDB: ${u}`);
    return origFetch(base + u.pathname + u.search, init);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = origFetch; });

const artist = (id: number, name: string, categories: string, extra: Record<string, unknown> = {}) =>
  ({ id: id * 10, name, categories, isSupport: false, artist: { id, name, additionalNames: "" }, ...extra });
const MEME = {
  id: 830389, name: "memeしい", defaultName: "memeしい", defaultNameLanguage: "Japanese", songType: "Original", lengthSeconds: 159,
  publishDate: "2025-08-23T00:00:00Z", ratingScore: 227, artistString: "青栗鼠 feat. 重音テト",
  names: [{ language: "Japanese", value: "memeしい" }, { language: "English", value: "memeism" }, { language: "Romaji", value: "memeshii" },
          { language: "Unspecified", value: "cowardly" }],
  artists: [artist(80255, "青栗鼠", "Producer", { artist: { id: 80255, name: "青栗鼠", additionalNames: "Aoris, SIROA" } }),
            artist(116, "重音テト", "Vocalist"), artist(9, "絵師", "Illustrator"), artist(8, "初音ミク", "Vocalist", { isSupport: true })],
  albums: [{ id: 2, name: "Various", artistString: "Various artists", releaseDate: { isEmpty: false, year: 2024, month: 1, day: 1 } },
           { id: 49735, name: "memeしい", artistString: "青栗鼠 feat. 重音テト", releaseDate: { isEmpty: false, year: 2025, month: 7 } }],
  webLinks: [{ url: "https://musicbrainz.org/recording/0d1b2c3a-1111-4222-8333-944455556666" }, { url: "https://vocaloidlyrics.miraheze.org/x" }],
};
const MEME_ROMAJI = { ...MEME, name: "memeshii", artists: [{ id: 802550, name: "Aoris" }, { id: 1160, name: "Kasane Teto" }],
                      albums: [{ id: 49735, name: "memeshii" }] };
const COVER = { ...MEME, id: 900001, songType: "Cover", lengthSeconds: 161, ratingScore: 999, artists: [artist(80255, "青栗鼠", "Producer"), artist(5, "歌い手", "Vocalist")], albums: [], webLinks: [] };

type Source = { identify: (song: any) => Promise<any> };
async function loadVocadb(o: Record<string, unknown> = {}) {
  const mod = await import(resolve(PLUGIN_DIR, "main.js") + `?${Math.random()}`);
  let source: Source | null = null;
  const store: Record<string, unknown> = {};
  const melo = {
    registerSource(def: Source) { source = def; },
    storage: { get: (k: string) => store[k], set: (k: string, v: unknown) => { store[k] = v; } },
    settings: { get: () => undefined, all: () => ({}), on: () => {} },
  };
  await mod.default(melo, { gapMs: 0, ...o });
  return { vdb: source!, store };
}

const ASK = { title: "memeしくてごめん", artists: ["青栗鼠/Aoris"], duration: 160, keys: [], copy: { source: "youtube", id: "q_mvEsO_yiM", media: "both" } };

describe.skipIf(!HAS_PLUGIN)("the VocaDB plugin", () => {
  it("is an identifier reaching vocadb.net only, with nothing to set up", () => {
    const p = loadPluginDir(PLUGIN_DIR);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.roles).toEqual(["identifier"]);
    expect(p.manifest!.permissions).toEqual({ network: ["vocadb.net"] });
    expect(p.manifest!.settings).toEqual([]);
    expect(p.manifest!.source!.timeouts).toEqual({ identify: 20000 });
  });

  it("finds the song by the copy's video id, and answers its names, credits, album, year and recording", async () => {
    answer = (path) => path === "/api/songs/byPv" ? { body: MEME } : path === "/api/songs/830389" ? { body: MEME_ROMAJI } : { body: null };
    const { vdb } = await loadVocadb();
    const a = await vdb.identify(ASK);
    expect(calls.map((c) => [c.path, c.params.pvService, c.params.pvId, c.params.lang])).toEqual([
      ["/api/songs/byPv", "Youtube", "q_mvEsO_yiM", "Default"], ["/api/songs/830389", undefined, undefined, "Romaji"]]);
    expect(calls.every((c) => c.ua.startsWith("melo-vocadb/"))).toBe(true);
    expect(a).toEqual({
      title: "memeしい", album: "memeしい", year: 2025, duration: 159, byCopy: true, url: "https://vocadb.net/S/830389",
      mbid: "0d1b2c3a-1111-4222-8333-944455556666",
      artists: [{ name: "青栗鼠", id: "80255", names: [{ value: "Aoris", kind: "romanization" }] },
                { name: "重音テト", id: "116", featured: true, names: [{ value: "Kasane Teto", kind: "romanization" }] }],
      names: [{ field: "title", value: "memeしい", lang: "ja", kind: "original" }, { field: "title", value: "memeism", lang: "en", kind: "translation" },
              { field: "title", value: "memeshii", lang: "ja-Latn", kind: "romanization" }, { field: "title", value: "cowardly", kind: "alias" },
              { field: "album", value: "memeしい", kind: "original" }, { field: "album", value: "memeshii" }],
    });
    expect(normalizeIdentity(a, "vocadb")).toMatchObject({ credit: "青栗鼠 feat. 重音テト", byCopy: true,
                                                          keys: [{ kind: "mbid", value: "0d1b2c3a-1111-4222-8333-944455556666" }] });
  });

  const LEMON = JSON.parse(readFileSync(join(__dirname, "fixtures/vocadb-lemon-bypv.json"), "utf8"));
  const LEMON_ROMAJI = { id: 212421, name: "Lemon", albums: [], artists: [{ id: 1836565, name: "HACHI" }] };
  const LEMON_ASK = { title: "米津玄師 MV「Lemon」", artists: ["米津玄師"], duration: 276, keys: [], copy: { source: "youtube", id: "SX_ViT4Ra7k", media: "both" } };

  it("an out-of-scope entry answers its names, year and length, with no artist or album, found by the copy or by name", async () => {
    answer = (path) => path === "/api/songs/byPv" ? { body: LEMON } : path === "/api/songs" ? { body: { items: [LEMON] } } : { body: LEMON_ROMAJI };
    const { vdb } = await loadVocadb();
    const lemon = { title: "Lemon", year: 2018, duration: 275, names: [{ field: "title", value: "Lemon", lang: "en", kind: "original" }],
                    url: "https://vocadb.net/S/212421" };
    const a = await vdb.identify(LEMON_ASK);
    expect(a).toEqual({ ...lemon, byCopy: true });
    expect(await vdb.identify({ title: "Lemon", artists: ["ハチ"], keys: [] })).toEqual(lemon);
    expect(calls.map((c) => c.path)).toEqual(["/api/songs/byPv", "/api/songs"]);
    const n = normalizeIdentity(a, "vocadb")!;
    expect([n.title, n.artists, n.credit, n.credits, n.album, n.year, n.duration, n.byCopy]).toEqual(["Lemon", undefined, undefined, undefined, undefined, 2018, 275, true]);
  });

  it("by name, an in-scope entry goes before an out-of-scope one", async () => {
    const tag = { count: 1, tag: { id: 6751, name: "t" } };
    answer = (path) => path === "/api/songs" ? { body: { items: [{ ...MEME, id: 5, ratingScore: 9999, tags: [tag] }, MEME] } }
      : path === "/api/songs/830389" ? { body: MEME_ROMAJI } : { body: null };
    const { vdb } = await loadVocadb();
    expect(await vdb.identify({ title: "memeしい", artists: ["青栗鼠"], keys: [] })).toMatchObject({ url: "https://vocadb.net/S/830389", album: "memeしい" });
  });

  it("only the out-of-scope tags drop an entry's credits and album, and the temporary artist is never credited", async () => {
    const tag = (id: number) => ({ count: 1, tag: { id, name: "t" } });
    for (const [id, dropped] of [[6751, true], [10601, true], [10663, true], [3282, false]] as const) {
      answer = (path) => path === "/api/songs/byPv" ? { body: { ...MEME, tags: [tag(id)] } } : { body: MEME_ROMAJI };
      const { vdb } = await loadVocadb();
      const a = await vdb.identify(ASK);
      expect([a.artists === undefined, a.album === undefined, a.names.some((n: { field: string }) => n.field === "album")]).toEqual([dropped, dropped, !dropped]);
      expect(a).toMatchObject({ title: "memeしい", duration: 159, byCopy: true });
    }
    answer = (path) => path === "/api/songs/byPv" ? { body: { ...MEME, artists: [...MEME.artists, artist(139625, "Temporary artist", "Producer")] } } : { body: MEME_ROMAJI };
    const { vdb } = await loadVocadb();
    expect((await vdb.identify(ASK)).artists.map((a: { name: string }) => a.name)).toEqual(["青栗鼠", "重音テト"]);
  });

  it("credits a producer who also sings once, never as their own feature", async () => {
    const sung = { ...LEMON, tags: [] };
    answer = (path) => path === "/api/songs/byPv" ? { body: sung } : path === "/api/songs/212421" ? { body: LEMON_ROMAJI } : { body: null };
    const { vdb } = await loadVocadb();
    const a = await vdb.identify(LEMON_ASK);
    expect(a.artists).toEqual([{ name: "ハチ", id: "49", names: [{ value: "HACHI", kind: "romanization" }] }]);
    const n = normalizeIdentity(a, "vocadb")!;
    expect(n.credit).toBeUndefined();
    expect(n.artists).toEqual(["ハチ"]);
  });

  it("finds a NicoNico copy by its id", async () => {
    const { vdb } = await loadVocadb();
    await vdb.identify({ ...ASK, copy: { source: "niconico", id: "sm45328327", media: "both" } });
    expect(calls[0].params).toMatchObject({ pvService: "NicoNicoDouga", pvId: "sm45328327" });
  });

  it("without the copy listed, searches by name and takes the original over a cover", async () => {
    answer = (path) => path === "/api/songs" ? { body: { items: [COVER, MEME] } } : path === "/api/songs/830389" ? { body: MEME_ROMAJI } : { body: null };
    const { vdb } = await loadVocadb();
    const a = await vdb.identify({ ...ASK, title: "memeism", artists: ["Aoris"] });
    expect(calls.map((c) => c.path)).toEqual(["/api/songs/byPv", "/api/songs", "/api/songs/830389"]);
    expect(calls[1].params).toMatchObject({ query: "memeism", fields: "Names,Artists,Albums,WebLinks,Tags" });
    expect(a).toMatchObject({ title: "memeしい", url: "https://vocadb.net/S/830389" });
    expect(a.byCopy).toBeUndefined();
  });

  it("a cover's copy takes the cover", async () => {
    answer = (path) => path === "/api/songs" ? { body: { items: [MEME, COVER] } } : { body: { ...MEME_ROMAJI, id: 900001 } };
    const { vdb } = await loadVocadb();
    expect(await vdb.identify({ title: "memeしい (cover)", artists: ["青栗鼠"], keys: [] })).toMatchObject({ url: "https://vocadb.net/S/900001" });
  });

  it("a song of the same name by other artists is no answer", async () => {
    answer = (path) => path === "/api/songs" ? { body: { items: [{ ...MEME, name: "人生マタタビ", defaultName: "人生マタタビ", names: [{ language: "Japanese", value: "人生マタタビ" }] }] } } : { body: null };
    const { vdb } = await loadVocadb();
    expect(await vdb.identify({ title: "人生マタタビ", artists: ["Some VTuber"], keys: [], copy: { source: "youtube", id: "F5V5fxKVLXo", media: "both" } })).toBeNull();
  });

  it("a song of the same name sharing only a singer is no answer", async () => {
    const other = { ...MEME, id: 5, artists: [artist(7, "Tomoku", "Producer"), artist(116, "重音テト", "Vocalist", { artist: { id: 116, name: "重音テト", additionalNames: "Kasane Teto" } })] };
    answer = (path) => path === "/api/songs" ? { body: { items: [other] } } : { body: null };
    const { vdb } = await loadVocadb();
    expect(await vdb.identify({ title: "memeしい", artists: ["Aoris, Kasane Teto"], keys: [] })).toBeNull();
  });

  it("asks VocaDB once for the same question", async () => {
    const { vdb } = await loadVocadb();
    await vdb.identify(ASK);
    await vdb.identify(ASK);
    expect(calls.map((c) => c.path)).toEqual(["/api/songs/byPv", "/api/songs"]);
  });

  it("spaces requests a second apart and refuses one that would wait over 5 s", async () => {
    let t = 0;
    const { vdb } = await loadVocadb({ gapMs: 1000, now: () => t });
    const asks = Array.from({ length: 8 }, (_, i) => vdb.identify({ title: `t${i}`, artists: ["a"], keys: [] }).then(() => "ok", (e) => e.message));
    t = 0;
    const said = await Promise.all(asks);
    expect(said.filter((x) => x === "ok")).toHaveLength(6);
    expect(said.filter((x) => x === "VocaDB: busy")).toHaveLength(2);
  }, 10000);

  it("stops at 1000 requests a day", async () => {
    const { vdb, store } = await loadVocadb({ now: () => Date.UTC(2026, 11, 11, 12) });
    store.requests = { day: "2026-12-11", count: 1000 };
    await expect(vdb.identify(ASK)).rejects.toThrow("VocaDB: today's 1000 requests are used");
    expect(calls).toEqual([]);
    store.requests = { day: "2026-12-10", count: 1000 };
    await vdb.identify(ASK);
    expect(store.requests).toEqual({ day: "2026-12-11", count: 2 });
  });

  it("a refusal holds every request for a minute", async () => {
    answer = () => ({ status: 429, body: {} });
    let t = 1000;
    const { vdb } = await loadVocadb({ now: () => t });
    await expect(vdb.identify(ASK)).rejects.toThrow("VocaDB: rate limited");
    await expect(vdb.identify({ ...ASK, copy: undefined })).rejects.toThrow("VocaDB: busy");
    t += 61000;
    await expect(vdb.identify(ASK)).rejects.toThrow("VocaDB: rate limited");
    expect(calls).toHaveLength(2);
  });
});
