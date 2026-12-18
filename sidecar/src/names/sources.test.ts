import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { setEnv } from "../env";
import * as lib from "../library";
import { LibraryDb } from "../library-db";
import { loadSettings, saveSettings } from "../settings";
import type { LibraryTrack } from "../library";
import { aliasNames, artistLookupNames, mbHitNames, namesOfTrack } from "./sources";
import { mbArtistOf, mbRecordingOf, type MbArtist } from "../metadata";
import { pick } from "./choose";
import { kindOf } from "./model";
import type { MbAlias, Recording } from "../songs/match";
import { suggestMetadata } from "../metadata-heuristic";
import { tempDir } from "../test-temp";

const USSEEWA = "\u3046\u3063\u305b\u3047\u308f";
const KYOUGEN = "\u72c2\u8a00";
const GUNJOU = "\u7fa4\u9752";
const KIKUO = "\u304d\u304f\u304a";
const HAIYORI = "\u5f8c\u308d\u304b\u3089\u9019\u3044\u3088\u308a\u968aG";
const YORU = "\u591c\u306b\u99c6\u3051\u308b";
const ZEMFIRA = "\u0417\u0435\u043c\u0444\u0438\u0440\u0430";
const IU = "\uc544\uc774\uc720";
const YONEZU = "\u7c73\u6d25\u7384\u5e2b";

let dir = "";
const dbFile = () => join(dir, "library.db");
const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };
const tick = () => new Promise((ok) => setImmediate(ok));
const settle = async () => { lib.libraryAnswered(); await tick(); await lib.searchSettled(); };
const none = { tracks: [], dropTracks: [], playlists: [], dropPlaylists: [] };
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const raw = <T>(f: (d: DatabaseSync) => T): T => { const d = new DatabaseSync(dbFile()); try { return f(d); } finally { d.close(); } };
const older = (tracks: LibraryTrack[]) => { const d = new LibraryDb(dbFile()); d.write({ ...none, tracks }); d.close(); };
const namesOf = (owner: string) => lib.songStore().namesOf(owner);
const ado = (extra: Partial<LibraryTrack> = {}) => t("aaaaaaaaaaa", { title: `Ado - ${USSEEWA}`, channel: "Ado", metadata: {
  source: "ytmusic", artist: "Ado", cleanTitle: `${USSEEWA} - Usseewa`, album: "Kyougen",
  names: { original: { artist: "Ado", cleanTitle: USSEEWA, album: KYOUGEN }, app: { artist: "Ado", cleanTitle: `${USSEEWA} - Usseewa`, album: "Kyougen" } } },
  ...extra });

beforeEach(() => {
  dir = tempDir("melo-names-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  saveSettings({ language: "en", names: undefined, ui: { nameScript: "original" } }, ["nameScriptSeen"]);
});
afterEach(() => { lib.closeLibrary(); lib.__setSettleSliceForTest(50); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

describe("names of a track", () => {
  it("keeps one original name where both YouTube Music answers agree", () => {
    const song = t("g", { title: GUNJOU, channel: "YOASOBI", metadata: { source: "ytmusic", cleanTitle: GUNJOU, artist: "YOASOBI",
      names: { original: { cleanTitle: GUNJOU, artist: "YOASOBI" }, app: { cleanTitle: GUNJOU, artist: "YOASOBI" } } } });
    const ytm = namesOfTrack(song, "ja").filter((n) => n.origin === "ytm");
    expect(ytm.filter((n) => n.field === "title")).toEqual([expect.objectContaining({ value: GUNJOU, lang: "ja", role: "original" })]);
    expect(ytm.filter((n) => n.field === "artist")).toEqual([expect.objectContaining({ value: "YOASOBI", role: "original" })]);
  });

  it("the copy's own text is for search; the tags' title is an original; the app's answer a translation", () => {
    const names = namesOfTrack(ado(), "en");
    expect(names).toContainEqual(expect.objectContaining({ field: "title", value: `Ado - ${USSEEWA}`, origin: "source", role: "hint",
                                                           copy: "youtube:aaaaaaaaaaa" }));
    expect(names).toContainEqual(expect.objectContaining({ field: "title", value: `${USSEEWA} - Usseewa`, origin: "ytm", lang: "en",
                                                           role: "translation" }));
    expect(names).toContainEqual(expect.objectContaining({ field: "artist", value: "Ado", origin: "source", role: "hint" }));
    for (const source of ["heuristic", "deezer", "musicbrainz"] as const)
      expect(namesOfTrack(t("z", { title: `Z - ${ZEMFIRA} (Zemfira) [MV]`, metadata: { source, cleanTitle: `${ZEMFIRA} (Zemfira)` } }), "en"))
        .toContainEqual(expect.objectContaining({ field: "title", value: `${ZEMFIRA} (Zemfira)`, role: "original" }));
    expect(namesOfTrack(t("y", { title: "Y - Song", metadata: { source: "lastfm", cleanTitle: "Song", artist: "Y" } }), "en"))
      .toContainEqual(expect.objectContaining({ field: "title", value: "Song", origin: "lastfm" }));
    expect(namesOfTrack(t("local-1", { title: "song", channel: "Local file" }), "en").map((n) => n.field)).toEqual(["title"]);
  });
});

describe("YouTube Music's original answer", () => {
  it("takes the language it was asked in", () => {
    const song = t("g", { title: `YOASOBI\u300c${GUNJOU}\u300d\u30df\u30e5\u30fc\u30b8\u30c3\u30af\u30d3\u30c7\u30aa`, channel: "Ayase / YOASOBI",
      metadata: { source: "ytmusic", cleanTitle: "Gunjou", artist: "YOASOBI",
                  names: { original: { cleanTitle: GUNJOU, artist: "YOASOBI" }, app: { cleanTitle: "Gunjou", artist: "YOASOBI" } } } });
    expect(namesOfTrack(song, "en")).toContainEqual(expect.objectContaining({ value: GUNJOU, origin: "ytm", lang: "ja", role: "original" }));
  });
});

describe("romanised artist names", () => {
  const fixture = (id: string) => mbArtistOf(JSON.parse(readFileSync(join(__dirname, "../songs/fixtures", `mb-artist-${id}.json`), "utf-8")))!;
  const artist = (name: string, sortName: string, type?: string, country?: string, aliases: MbAlias[] = []): MbArtist =>
    ({ mbid: "e94e2b5c-6e7e-4b1d-8f5c-0f0f0f0f0f0f", name, sortName, ...(type ? { type } : {}), ...(country ? { country } : {}),
       aliases, urls: [] });
  const romanised = (a: MbArtist) => artistLookupNames(a).names.filter((n) => n.role === "romanised").map((n) => n.value);
  const searchHit = () => JSON.parse(readFileSync(join(__dirname, "fixtures", "mb-search-27fe9c66.json"), "utf-8")).recordings[0];

  it("a recording search names no artist's kind or country, so its comma sort names give nothing", () => {
    const hit = searchHit();
    expect(hit["artist-credit"][0].artist.type).toBeUndefined();
    expect(hit["artist-credit"][0].artist.country).toBeUndefined();
    hit["artist-credit"][0].artist["sort-name"] = "Kiku, O";
    expect(mbHitNames(hit).artists[0].names.filter((n) => n.role === "romanised")).toEqual([]);
  });

  it("the artist's own lookup gives its kind, country, sort name and links", () => {
    const yonezu = fixture("09d4a85c");
    expect(yonezu).toMatchObject({ mbid: "09d4a85c-4916-4b4e-bc96-c4cfcf371046", name: YONEZU, sortName: "Yonezu, Kenshi",
                                   type: "Person", country: "JP" });
    expect(yonezu.urls).toContainEqual(expect.objectContaining({ type: "youtube" }));
    expect(romanised(yonezu)).toEqual([]);
    expect(artistLookupNames(yonezu).names).toContainEqual(expect.objectContaining({ value: "Kenshi Yonezu", role: "" }));
    expect(romanised({ ...yonezu, aliases: yonezu.aliases.filter((a) => a.locale !== "en") })).toEqual(["Yonezu Kenshi"]);
    expect(artistLookupNames(yonezu).owner).toBe("artist:mb:09d4a85c-4916-4b4e-bc96-c4cfcf371046");
  });

  it("a sort name reads in the order the artist's kind and country write it", () => {
    const IU = "\uc544\uc774\uc720", FAYE = "\u738b\u83f2", MIKU = "\u521d\u97f3\u30df\u30af";
    const BLUE_HEARTS = "\u30b6\u30fb\u30d6\u30eb\u30fc\u30cf\u30fc\u30c4";
    const AKANE = "\u8aad\u8c37\u3042\u304b\u306d", TSOI = "\u0412\u0438\u043a\u0442\u043e\u0440 \u0426\u043e\u0439";
    expect(romanised(artist(YONEZU, "Yonezu, Kenshi", "Person", "JP"))).toEqual(["Yonezu Kenshi"]);
    expect(romanised(artist(AKANE, "Yomitan, Akane", "Person"))).toEqual(["Yomitan Akane"]);
    expect(romanised(artist(YONEZU, "Yonezu, Kenshi", "Person"))).toEqual(["Yonezu Kenshi"]);
    expect(romanised(artist(IU, "Lee, Ji-eun", "Person", "KR"))).toEqual(["Lee Ji-eun"]);
    expect(romanised(artist(IU, "Lee, Ji-eun", "Person"))).toEqual(["Lee Ji-eun"]);
    expect(romanised(artist(FAYE, "Wang, Fei", "Person", "CN"))).toEqual(["Wang Fei"]);
    expect(romanised(artist(MIKU, "Hatsune, Miku", "Character"))).toEqual(["Hatsune Miku"]);
    expect(romanised(artist(TSOI, "Tsoi, Viktor", "Person", "RU"))).toEqual(["Viktor Tsoi"]);
    expect(romanised(artist(BLUE_HEARTS, "Blue Hearts, The", "Group", "JP"))).toEqual(["The Blue Hearts"]);
    expect(romanised(artist(BLUE_HEARTS, "Blue Hearts", "Group", "JP"))).toEqual(["Blue Hearts"]);
    expect(romanised(artist(BLUE_HEARTS, "Hearts, Blue", "Group", "JP"))).toEqual([]);
    expect(romanised(artist(YONEZU, "Yonezu, Kenshi", undefined, "JP"))).toEqual([]);
    expect(romanised(artist("Kikuo", "Kikuo", "Person", "JP"))).toEqual([]);
  });

  it("a recording's credits carry their sort names", () => {
    const rec: Recording = { title: GUNJOU, artists: [YONEZU], keys: [], aliases: [],
      credits: [{ mbid: "e94e2b5c-6e7e-4b1d-8f5c-0f0f0f0f0f0f", name: YONEZU, sortName: "Yonezu, Kenshi", type: "Person",
                  country: "JP", aliases: [] }] };
    expect(aliasNames(rec, "youtube:a").artists[0].names)
      .toContainEqual(expect.objectContaining({ value: "Yonezu Kenshi", role: "romanised" }));
  });

  it("a Latin alias in a Japanese or Chinese locale is a romanised name, not a hint", () => {
    const names = artistLookupNames(artist(YONEZU, "Yonezu, Kenshi", "Person", "JP", [
      { name: "Yonezu Kenshi", locale: "ja", primary: false, type: "Artist name", ended: false },
      { name: "Hachi", locale: "ja", primary: false, type: "Search hint", ended: false },
    ])).names;
    expect(names).toContainEqual(expect.objectContaining({ value: "Yonezu Kenshi", role: "romanised", lang: "ja-Latn" }));
    expect(names).toContainEqual(expect.objectContaining({ value: "Hachi", role: "hint" }));
  });
});

describe("MusicBrainz aliases from a tagging hit", () => {
  it("each credit's aliases go to its artist, ended ones left out", () => {
    const hit = JSON.parse(readFileSync(join(__dirname, "fixtures", "mb-search-27fe9c66.json"), "utf-8")).recordings[0];
    const { artists } = mbHitNames(hit);
    expect(artists.map((a) => a.owner)).toEqual(["artist:mb:23987750-a64d-4241-a147-2213890464a2"]);
    const names = artists[0].names;
    const of = (value: string) => names.find((n) => n.value === value);
    expect(of(KIKUO)).toMatchObject({ field: "artist", origin: "mb", lang: "ja" });
    expect(of("Kikuo")).toMatchObject({ lang: "en", role: "" });
    expect(of("Kikou")).toMatchObject({ role: "hint" });
    expect(of("Kikuchi Keisuke")).toMatchObject({ lang: "en", role: "hint" });
    expect(of("kikk")).toMatchObject({ role: "hint" });
    expect(of("\u304d\u3063\u304f")).toMatchObject({ role: "hint" });
    expect(of("\u5730\u7344\u5e95\u8fba")).toBeUndefined();
  });
});

describe("MusicBrainz aliases from a recording", () => {
  const KIKUO_ID = "23987750-a64d-4241-a147-2213890464a2";
  const BUTAI = "\u821e\u53f0\u6027\u30ca\u30cb\u30ab (Vocaloid ver.)";
  const rec = (extra: Partial<Recording> = {}): Recording => ({
    title: BUTAI, artists: [KIKUO], duration: 301.139, keys: [], workLanguage: "jpn",
    aliases: [{ name: "Histrionic", locale: "en", primary: true, type: "Recording name", ended: false },
              { name: BUTAI, primary: false, ended: false },
              { name: "Butaisei", primary: false, type: "Search hint", ended: false }],
    credits: [{ mbid: KIKUO_ID, name: KIKUO, aliases: [
      { name: "Kikou", primary: false, type: "Search hint", ended: false },
      { name: "Kikuchi Keisuke", locale: "en", primary: false, type: "Legal name", ended: false },
      { name: "Kikuo", locale: "en", primary: true, type: "Artist name", ended: false },
      { name: "kikk", primary: false, type: "Artist name", ended: true },
      { name: KIKUO, locale: "ja", primary: true, type: "Artist name", ended: false },
      { name: "\u304d\u3063\u304f", primary: false, type: "Artist name", ended: false }] }],
    ...extra,
  });

  it("the recording's aliases are its song's, each credit's its artist's", () => {
    const { song, artists } = aliasNames(rec(), "youtube:sDxIrvjSbFg");
    const title = (value: string) => song.find((n) => n.value === value);
    expect(title("Histrionic")).toMatchObject({ field: "title", lang: "en", origin: "mb", role: "translation", copy: "youtube:sDxIrvjSbFg" });
    expect(song.filter((n) => n.value === BUTAI)).toEqual([expect.objectContaining({ lang: "ja", role: "original" })]);
    expect(title("Butaisei")).toMatchObject({ role: "hint" });
    expect(artists.map((a) => a.owner)).toEqual([`artist:mb:${KIKUO_ID}`]);
    const artist = (value: string) => artists[0].names.find((n) => n.value === value);
    expect(artist(KIKUO)).toMatchObject({ field: "artist", origin: "mb", lang: "ja", role: "original" });
    expect(artist("Kikuo")).toMatchObject({ lang: "en", role: "" });
    expect(artist("Kikou")).toMatchObject({ role: "hint" });
    expect(artist("Kikuchi Keisuke")).toMatchObject({ role: "hint" });
    expect(artist("\u304d\u3063\u304f")).toMatchObject({ role: "hint" });
    expect(artist("kikk")).toBeUndefined();
  });

  it("a Japanese work's Han-only alias is Japanese", () => {
    const han = { name: GUNJOU, primary: false, type: "Recording name", ended: false };
    expect(aliasNames(rec({ aliases: [han] }), "c").song[0]).toMatchObject({ value: GUNJOU, lang: "ja" });
    expect(aliasNames(rec({ aliases: [han], workLanguage: "zho" }), "c").song[0]).toMatchObject({ lang: "zh-Hani" });
  });

  it("a locale-less Latin alias of a Japanese title is its English title unless it reads as the title", () => {
    const answer = JSON.parse(readFileSync(join(__dirname, "fixtures", "mb-recording-37fb25ca.json"), "utf8"));
    const memeshii = mbRecordingOf(answer)!;
    expect(memeshii.work).toBe("09edcacd-80c1-407a-9779-d6c34cd77ea0");
    const { song } = aliasNames(memeshii, "youtube:q_mvEsO_yiM");
    expect(song.find((n) => n.value === "memeism")).toMatchObject({ lang: "en", origin: "mb", role: "translation" });
    expect(kindOf(song.find((n) => n.value === "memeism")!, song)).toBe("translation");
    expect(pick(song, "title", ["app", "original"], "en")?.value).toBe("memeism");
    const original = { field: "title" as const, value: memeshii.title, lang: "ja", origin: "ytm" as const, role: "original" as const, copy: "c", at: 0 };
    expect(pick([...song, original], "title", ["original", "app"], "en")?.value).toBe(memeshii.title);
    expect(pick([...song, original], "title", ["latin", "original"], "en")?.value).toBe(memeshii.title);
    const read = aliasNames({ ...memeshii, aliases: [{ name: "memeshii", primary: false, ended: false }] }, "c").song;
    expect(read.find((n) => n.value === "memeshii")).toMatchObject({ lang: "ja-Latn", role: "romanised" });
  });

  it("each locale shows its primary alias; the others and search hints are search names", () => {
    const alias = (name: string, locale?: string, primary = false, type?: string): MbAlias =>
      ({ name, ...(locale ? { locale } : {}), primary, ...(type ? { type } : {}), ended: false });
    const song = aliasNames(rec({ title: GUNJOU, aliases: [
      alias("Ultramarine", "en", true), alias("Ultramarine Blue", "en"), alias("Bleu outremer", "fr"),
      alias("Gunjou", "en"), alias("Gunjo", undefined, false, "Search hint"), alias("Deep Blue"),
      alias("ぐんじょう", "ja"), alias("Gunjou", "ja", true) ] }), "c").song;
    const of = (value: string) => song.find((n) => n.value === value);
    expect(of("Ultramarine")).toMatchObject({ lang: "en", role: "translation" });
    expect(of("Ultramarine Blue")).toMatchObject({ role: "hint" });
    expect(of("Bleu outremer")).toMatchObject({ lang: "fr", role: "translation" });
    expect(of("Gunjou")).toMatchObject({ lang: "ja-Latn", role: "romanised" });
    expect(of("Gunjo")).toMatchObject({ role: "hint" });
    expect(of("Deep Blue")).toMatchObject({ role: "hint" });
    expect(of("ぐんじょう")).toMatchObject({ lang: "ja", role: "hint" });
  });

  it("an English alias a katakana title spells is the English word, not a reading", () => {
    const title = "\u30de\u30f3\u30c0\u30ea\u30f3";
    const song = aliasNames(rec({ title, aliases: [{ name: "Mandarin", locale: "en", primary: false, type: "Work name", ended: false }] }), "c").song;
    expect(song.find((n) => n.value === "Mandarin")).toMatchObject({ lang: "en", role: "translation" });
  });

  it("the work's aliases are the song's too, after the recording's", () => {
    const song = aliasNames(rec({ aliases: [{ name: "Histrionic", locale: "en", primary: true, ended: false }] }), "c", 0, [
      { name: "histrionic", locale: "en", primary: true, type: "Work name", ended: false },
      { name: "Teatral", locale: "es", primary: true, type: "Work name", ended: false },
      { name: "Butai", primary: false, type: "Search hint", ended: false }]).song;
    expect(song.filter((n) => n.value.toLowerCase() === "histrionic").map((n) => n.value)).toEqual(["Histrionic"]);
    expect(song.find((n) => n.value === "Teatral")).toMatchObject({ lang: "es", role: "translation", copy: "c" });
    expect(song.find((n) => n.value === "Butai")).toMatchObject({ role: "hint" });
  });

  describe("which title is the original", () => {
    const TENGOKU = "天天天国地獄国";
    const ORIGINAL_FIRST = ["original", "latin", "app"] as const;
    const alias = (name: string, locale?: string, primary = false, type?: string): MbAlias =>
      ({ name, ...(locale ? { locale } : {}), primary, ...(type ? { type } : {}), ended: false });

    it("a Japanese work's title shows under Original; its English-locale romaji is its romanisation", () => {
      const song = aliasNames(rec({ title: TENGOKU, aliases: [alias("ten ten tengoku jigokukoku", "en", true)] }), "c", 0,
                              [alias("Tententengokujigokugoku", undefined, false, "Search hint")]).song;
      expect(song.find((n) => n.value === TENGOKU)).toMatchObject({ lang: "ja", role: "original" });
      expect(song.find((n) => n.value === "ten ten tengoku jigokukoku")).toMatchObject({ lang: "ja-Latn", role: "romanised" });
      expect(pick(song, "title", [...ORIGINAL_FIRST], "en")?.value).toBe(TENGOKU);
      expect(pick(song, "title", ["latin", "original", "app"], "en")?.value).toBe("ten ten tengoku jigokukoku");
    });

    it("a Japanese work's English alias stays its translation", () => {
      const title = "てんしさまのいうとおり";
      const song = aliasNames(rec({ title, aliases: [alias("As Tenshi-sama says", "en", true)] }), "c").song;
      expect(song.find((n) => n.value === "As Tenshi-sama says")).toMatchObject({ lang: "en", role: "translation" });
      expect(pick(song, "title", [...ORIGINAL_FIRST], "en")?.value).toBe(title);
      expect(pick(song, "title", ["app", "original", "latin"], "en")?.value).toBe("As Tenshi-sama says");
    });

    it("an English work's title stays the original beside its Japanese aliases", () => {
      const KATAKANA = "モンスター";
      const song = aliasNames(rec({ title: "Monster", workLanguage: "eng",
                                    aliases: [alias(KATAKANA, "ja", true), alias("怪物", undefined, false)] }), "c").song;
      expect(song.find((n) => n.value === "Monster")).toMatchObject({ lang: "en", role: "original" });
      expect(song.find((n) => n.value === KATAKANA)).toMatchObject({ lang: "ja", role: "translation" });
      expect(pick(song, "title", [...ORIGINAL_FIRST], "en")?.value).toBe("Monster");
      expect(pick(song, "title", [...ORIGINAL_FIRST], "ja")?.value).toBe("Monster");
    });

    it("an English work released under a Japanese title keeps its English primary alias as the original", () => {
      const KATAKANA = "モンスター";
      const song = aliasNames(rec({ title: KATAKANA, workLanguage: "eng", aliases: [alias("Monster", "en", true)] }), "c").song;
      expect(song.find((n) => n.value === "Monster")).toMatchObject({ role: "original" });
      expect(song.find((n) => n.value === KATAKANA)).toMatchObject({ lang: "ja", role: "translation" });
      expect(pick(song, "title", [...ORIGINAL_FIRST], "en")?.value).toBe("Monster");
    });

    it("a Japanese work's Latin title is its original when no Japanese alias names it, its romaji when one does", () => {
      expect(aliasNames(rec({ title: "Weenywalker", aliases: [] }), "c").song)
        .toEqual([expect.objectContaining({ value: "Weenywalker", role: "original" })]);
      const song = aliasNames(rec({ title: "Tengoku Jigoku", aliases: [alias(TENGOKU, "ja", true)] }), "c").song;
      expect(song.find((n) => n.value === TENGOKU)).toMatchObject({ role: "original" });
      expect(song.find((n) => n.value === "Tengoku Jigoku")).toMatchObject({ lang: "ja-Latn", role: "romanised" });
    });
  });

  it("a Latin title's locale-less Latin alias is a search name", () => {
    const song = aliasNames(rec({ title: "Monster", workLanguage: "eng", aliases: [{ name: "Monstr", primary: false, ended: false }] }), "c").song;
    expect(song[0]).toMatchObject({ role: "hint" });
  });

  it("the language YouTube heard in a library track is kept beside its song's names", async () => {
    older([t("aaaaaaaaaaa", { title: "YOASOBI - Gunjou", channel: "YOASOBI" })]);
    open();
    await settle();
    lib.storeSpeechLanguage("aaaaaaaaaaa", "ja");
    lib.storeSpeechLanguage("notInTheLibrary", "ja");
    expect(lib.speechLanguagesOf("song:aaaaaaaaaaa")).toEqual(["ja"]);
  });

  it("a Japanese work stores the song as Japanese, beside its names", async () => {
    older([t("aaaaaaaaaaa", { title: "YOASOBI - Gunjou", channel: "YOASOBI" })]);
    open();
    await settle();
    lib.storeRecordingNames("youtube:aaaaaaaaaaa", aliasNames(rec({ title: GUNJOU, aliases: [] }), "youtube:aaaaaaaaaaa", 5));
    expect(namesOf("song:aaaaaaaaaaa")).toContainEqual(expect.objectContaining({ field: "title", value: GUNJOU, lang: "ja", origin: "mb",
                                                                                copy: "youtube:aaaaaaaaaaa" }));
    expect(lib.workLanguagesOf("song:aaaaaaaaaaa")).toEqual(["jpn"]);
    expect(aliasNames(rec({ title: GUNJOU, aliases: [], workLanguage: "zho" }), "c"))
      .toMatchObject({ song: [{ value: GUNJOU, lang: "zh", role: "original" }], workLanguage: "zho" });
  });

  it("a locale-less artist name is shown when no primary alias is in its script", () => {
    const names = aliasNames(rec({ credits: [{ mbid: KIKUO_ID, name: KIKUO, aliases: [
      { name: KIKUO, locale: "ja", primary: true, type: "Artist name", ended: false },
      { name: "Kikuo", primary: false, type: "Artist name", ended: false }] }] }), "c").artists[0].names;
    expect(names.find((n) => n.value === "Kikuo")).toMatchObject({ role: "" });
  });
});

describe("the migration", () => {
  it("a library from before this build keeps every name it had", async () => {
    saveSettings({ language: "en", names: undefined, ui: { nameScript: "app" } }, ["nameScriptSeen"]);
    older([ado()]);
    open();
    expect(raw((d) => d.prepare("SELECT COUNT(*) AS n FROM names").get() as { n: number }).n).toBe(0);
    await settle();
    const names = namesOf("song:aaaaaaaaaaa");
    const ytm = names.filter((n) => n.origin === "ytm");
    expect(ytm).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "title", value: USSEEWA, lang: "ja", role: "original" }),
      expect.objectContaining({ field: "title", value: `${USSEEWA} - Usseewa`, lang: "en" }),
      expect.objectContaining({ field: "album", value: KYOUGEN, lang: "ja", role: "original" }),
      expect.objectContaining({ field: "album", value: "Kyougen", lang: "en" }),
    ]));
    expect(names).toContainEqual(expect.objectContaining({ field: "title", value: "Usseewa", lang: "ja-Latn", origin: "split" }));
    expect(loadSettings().names).toEqual(["app", "original", "latin"]);
    expect(lib.libraryForUi().tracks[0].shownTitle).toBe(`${USSEEWA} - Usseewa`);
    expect(lib.queryLibrary("addedAt", true, "kyougen")).toBe("aaaaaaaaaaa");
    expect(lib.queryLibrary("addedAt", true, KYOUGEN)).toBe("aaaaaaaaaaa");
    expect(raw((d) => d.prepare("SELECT value FROM meta WHERE key = 'names.v1'").get() as { value: string } | undefined)?.value).toBe("1");
  });

  it("a track an older build added gets names at the next open", async () => {
    older([t("aaaaaaaaaaa", { title: "First" })]);
    open();
    await settle();
    lib.closeLibrary();
    const d = new LibraryDb(dbFile());
    d.write({ ...none, tracks: [t("bbbbbbbbbbb", { title: "Second Song" })] });
    d.close();
    expect(raw((x) => x.prepare("SELECT COUNT(*) AS n FROM names WHERE owner = 'song:bbbbbbbbbbb'").get() as { n: number }).n).toBe(0);
    open();
    await settle();
    expect(namesOf("song:bbbbbbbbbbb")).toContainEqual(expect.objectContaining({ field: "title", value: "Second Song", origin: "source" }));
  });

  it("a track added again after its song lost its names gets them again", async () => {
    older([t("aaaaaaaaaaa", { title: "Comeback" })]);
    open();
    await settle();
    expect(namesOf("song:aaaaaaaaaaa").length).toBeGreaterThan(0);
    await lib.removeTrack("aaaaaaaaaaa", false);
    open();
    await settle();
    expect(namesOf("song:aaaaaaaaaaa")).toEqual([]);
    lib.addTrack({ id: "aaaaaaaaaaa", title: "Comeback", channel: "C", duration: 60, thumbnail: "" });
    open();
    await settle();
    expect(namesOf("song:aaaaaaaaaaa")).toContainEqual(expect.objectContaining({ field: "title", value: "Comeback", origin: "source" }));
  });

  it("every sort key is rewritten once the page has read", async () => {
    older([t("aaaaaaaaaaa", { title: "\u00c9t\u00e9 \u00bfQu\u00e9?" })]);
    raw((d) => d.exec("UPDATE tracks SET title_key = lower(title_key) || '!'"));
    const key = () => raw((d) => (d.prepare("SELECT title_key FROM tracks").get() as { title_key: string }).title_key);
    open();
    const before = key();
    await tick();
    expect(key()).toBe(before);
    await settle();
    expect(key()).toBe("ete que");
  });

  it.each(["original", "app"])("the migration changes no name on screen (%s first)", async (nameScript) => {
    saveSettings({ language: "en", names: undefined, ui: { nameScript } }, ["nameScriptSeen"]);
    older([
      t("aaaaaaaaaaa", { title: `YOASOBI - ${YORU} (Racing Into The Night) Official Video`, channel: "Ayase / YOASOBI",
                         metadata: { source: "heuristic", cleanTitle: `${YORU} (Racing Into The Night)`, artist: "YOASOBI" } }),
      t("bbbbbbbbbbb", { title: `Zemfira - ${ZEMFIRA} (official)`, channel: "Zemfira",
                         metadata: { source: "deezer", cleanTitle: `${ZEMFIRA} (Zemfira)`, artist: ZEMFIRA, album: ZEMFIRA } }),
      t("ccccccccccc", { title: `IU ${IU} [MV]`, channel: "1theK",
                         metadata: { source: "musicbrainz", cleanTitle: `${IU} (IU)`, artist: `${IU} (IU)` } }),
    ]);
    open();
    const shown = () => lib.libraryForUi().tracks.map((x) => [x.shownTitle, x.shownArtist, x.shownAlbum]);
    const before = shown();
    await settle();
    expect(namesOf("song:aaaaaaaaaaa").length).toBeGreaterThan(2);
    expect(shown()).toEqual(before);
    expect(lib.applyNames()).toBe(0);
  });

  it("a raw video title neither shows nor reaches the tags", async () => {
    older([t("aaaaaaaaaaa", { title: `Ado - ${USSEEWA} (Official Video)`, channel: "Ado",
                              metadata: { source: "heuristic", cleanTitle: USSEEWA, artist: "Ado" } })]);
    open();
    await settle();
    expect(namesOf("song:aaaaaaaaaaa")).toContainEqual(expect.objectContaining({ value: `Ado - ${USSEEWA} (Official Video)`, role: "hint" }));
    expect(lib.libraryForUi().tracks[0].shownTitle).toBe(USSEEWA);
    expect(lib.applyNames()).toBe(0);
    expect(lib.getLibrary().tracks[0].metadata?.cleanTitle).toBe(USSEEWA);
  });

  it("a song an older build re-tagged gets its new names, and only its sort keys follow", async () => {
    older([t("aaaaaaaaaaa", { title: "a", metadata: { source: "deezer", cleanTitle: "Old Title", artist: "A" } }),
           t("bbbbbbbbbbb", { title: "b", metadata: { source: "deezer", cleanTitle: "Other", artist: "B" } })]);
    open();
    await settle();
    lib.closeLibrary();
    raw((d) => d.exec(`UPDATE tracks SET data = json_set(data, '$.metadata.cleanTitle', 'New Title') WHERE id = 'aaaaaaaaaaa';
                       UPDATE tracks SET title_key = 'zzz'`));
    const keys = () => raw((d) => (d.prepare("SELECT title_key FROM tracks ORDER BY id").all() as Array<{ title_key: string }>)
      .map((r) => r.title_key));
    open();
    await settle();
    const titles = namesOf("song:aaaaaaaaaaa").filter((n) => n.origin === "deezer" && n.field === "title").map((n) => n.value);
    expect(titles).toEqual(["New Title"]);
    expect(keys()).toEqual(["new title", "zzz"]);
    saveSettings({ language: "ja" });
    open();
    await settle();
    expect(keys()).toEqual(["new title", "other"]);
  });

  it("an older build's hand edits and re-tags are followed at open", async () => {
    const mk = (id: string, title: string, metadata: LibraryTrack["metadata"]) => t(id, { title, channel: "Chan", metadata });
    older([mk("aaaaaaaaaaa", "Chan - Old Raw (MV)", { source: "deezer", cleanTitle: "Deezer Title", artist: "Deezer Artist" }),
           mk("bbbbbbbbbbb", "Chan - B Raw (MV)", { source: "heuristic", cleanTitle: "B Heuristic", artist: "Chan" }),
           mk("ccccccccccc", "Chan - C Raw", { source: "deezer", cleanTitle: "C Deezer", artist: "C" })]);
    open();
    await settle();
    lib.updateTrackMetadata("ccccccccccc", { source: "manual", cleanTitle: "C My Edit", artist: "C" });
    lib.closeLibrary();
    raw((d) => d.exec(`
      UPDATE tracks SET data = json_set(data, '$.metadata', json('{"source":"manual","cleanTitle":"A My Edit","artist":"A Me"}')) WHERE id = 'aaaaaaaaaaa';
      UPDATE tracks SET data = json_set(data, '$.metadata', json('{"source":"manual","cleanTitle":"B My Edit","artist":"Chan"}')) WHERE id = 'bbbbbbbbbbb';
      UPDATE tracks SET data = json_set(data, '$.metadata', json('{"source":"deezer","cleanTitle":"C Retagged","artist":"C"}')) WHERE id = 'ccccccccccc';`));
    open();
    await settle();
    expect(lib.libraryForUi().tracks.map((x) => [x.shownTitle, x.shownArtist])).toEqual(
      [["A My Edit", "A Me"], ["B My Edit", "Chan"], ["C Retagged", "C"]]);
    const user = (id: string) => namesOf(`song:${id}`).filter((n) => n.origin === "user").map((n) => `${n.field} ${n.value}`).sort();
    expect(user("aaaaaaaaaaa")).toEqual(["artist A Me", "title A My Edit"]);
    expect(user("bbbbbbbbbbb")).toEqual(["title B My Edit"]);
    expect(user("ccccccccccc")).toEqual([]);
    expect(namesOf("song:bbbbbbbbbbb").filter((n) => n.origin === "source").map((n) => `${n.value} ${n.role}`).sort())
      .toEqual(["Chan - B Raw (MV) hint", "Chan hint"]);
    expect(namesOf("song:aaaaaaaaaaa").some((n) => n.origin === "deezer")).toBe(false);
  });

  it("an older build's artist-only edit stores only the artist", async () => {
    const mk = (id: string, title: string, metadata: LibraryTrack["metadata"]) => t(id, { title, channel: "Chan", metadata });
    const heuristic = suggestMetadata("Chan - D Raw (MV)", "Chan").cleanTitle!;
    older([mk("ddddddddddd", "Chan - D Raw (MV)", { source: "manual", cleanTitle: heuristic, artist: "D Me" }),
           mk("eeeeeeeeeee", "Chan - E Raw (MV)", { source: "deezer", cleanTitle: "E Deezer", artist: "E" })]);
    open();
    await settle();
    lib.closeLibrary();
    raw((d) => d.exec(`UPDATE tracks SET data = json_set(data, '$.metadata', json('{"source":"manual","cleanTitle":"E Deezer","artist":"E Me"}')) WHERE id = 'eeeeeeeeeee';`));
    open();
    await settle();
    const user = (id: string) => namesOf(`song:${id}`).filter((n) => n.origin === "user").map((n) => `${n.field} ${n.value}`);
    expect(user("ddddddddddd")).toEqual(["artist D Me"]);
    expect(user("eeeeeeeeeee")).toEqual(["artist E Me"]);
    expect(lib.libraryForUi().tracks.map((x) => [x.shownTitle, x.shownArtist])).toEqual([[heuristic, "D Me"], ["E Deezer", "E Me"]]);
  });

  it("creators named before this build are artists once", async () => {
    const id = (k: number) => `UC${String(k).padStart(22, "0")}`;
    const names = (entries: Record<string, string>) => {
      mkdirSync(join(dir, "subscriptions"), { recursive: true });
      writeFileSync(join(dir, "subscriptions", "names.json"), JSON.stringify({ version: 1, hl: "en", names: entries }));
    };
    names({ [id(1)]: "Kikuo", [id(2)]: "Kikuo", [id(3)]: HAIYORI, [id(5)]: "Kikuo", [id(6)]: "Yuki", [id(7)]: "Yuki" });
    writeFileSync(join(dir, "subscriptions", "none.json"), JSON.stringify({ version: 1, hidden: [], channels: [
      { id: id(1), name: "Kikuo", addedAt: 1, ids: { topic: id(2) } }, { id: id(5), name: "Kikuo", addedAt: 1 }] }));
    writeFileSync(join(dir, "subscriptions", "links.json"), JSON.stringify({ version: 1, links: { [id(7)]: { oac: id(6) } } }));
    older([t("aaaaaaaaaaa")]);
    open();
    await settle();
    expect(namesOf(`artist:yt:${id(1)}`)).toEqual([expect.objectContaining({ field: "artist", value: "Kikuo", lang: "en", origin: "ytm", role: "" })]);
    expect(namesOf(`artist:yt:${id(2)}`)).toEqual([]);
    expect(namesOf(`artist:yt:${id(5)}`)).toEqual([expect.objectContaining({ value: "Kikuo" })]);
    expect(namesOf(`artist:yt:${id(6)}`)).toEqual([expect.objectContaining({ value: "Yuki" })]);
    expect(namesOf(`artist:yt:${id(7)}`)).toEqual([]);
    expect(namesOf(`artist:yt:${id(3)}`)).toEqual([expect.objectContaining({ value: HAIYORI, lang: "ja" })]);
    names({ [id(4)]: "Later" });
    open();
    await settle();
    expect(namesOf(`artist:yt:${id(4)}`)).toEqual([]);
  });

  it("a request is answered between batches", async () => {
    older(Array.from({ length: 1500 }, (_, i) => t(`t${String(i).padStart(10, "0")}`, { title: `Song ${i}` })));
    open();
    lib.__setSettleSliceForTest(0);
    const log: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    vi.spyOn(process.stderr, "write").mockImplementation((s: any, ...rest: any[]) => { log.push(String(s)); return write(s, ...rest); });
    lib.libraryAnswered();
    await tick();
    expect(namesOf("song:t0000000000").length).toBeGreaterThan(0);
    expect(namesOf("song:t0000001499")).toEqual([]);
    expect(lib.queryLibrary("addedAt", true, "song 1499")).toBe("t0000001499");
    expect(log.some((l) => /names stored/.test(l))).toBe(false);
    await lib.searchSettled();
    expect(namesOf("song:t0000001499").length).toBeGreaterThan(0);
    expect(raw((d) => d.prepare("SELECT value FROM meta WHERE key = 'names.v1'").get() as { value: string } | undefined)?.value).toBe("1");
  });

  it("a request is answered while the tags and the search rows catch up", async () => {
    older(Array.from({ length: 400 }, (_, i) => {
      const id = `t${String(i).padStart(10, "0")}`, own = `${USSEEWA} ${i}`;
      return i % 2 ? ado({ id, title: `Ado - ${own}`, metadata: { source: "ytmusic", artist: "Ado", cleanTitle: `${own} - Usseewa`,
        album: "Kyougen", names: { original: { artist: "Ado", cleanTitle: own, album: KYOUGEN },
                                   app: { artist: "Ado", cleanTitle: `${own} - Usseewa`, album: "Kyougen" } } } })
        : t(id, { title: `Song ${i}` });
    }));
    open();
    lib.__setSettleSliceForTest(0);
    const log: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    vi.spyOn(process.stderr, "write").mockImplementation((s: any, ...rest: any[]) => { log.push(String(s)); return write(s, ...rest); });
    const seen = (re: RegExp) => log.some((l) => re.test(l));
    const retagged = () => Array.from({ length: 200 }, (_, k) => lib.trackById(`t${String(2 * k + 1).padStart(10, "0")}`)!)
      .filter((tr) => tr.metadata?.cleanTitle !== `${USSEEWA} ${tr.id.slice(1).replace(/^0+/, "") || 0} - Usseewa`).length;
    let done = false;
    lib.libraryAnswered();
    void lib.searchSettled().then(() => { done = true; });
    const turns: Array<{ stored: boolean; refiled: boolean; ready: boolean; retagged: number; answered: boolean }> = [];
    while (!done) {
      await tick();
      turns.push({ stored: seen(/names stored/), refiled: seen(/names re-filed/), ready: seen(/search rows ready/), retagged: retagged(),
                   answered: lib.queryLibrary("addedAt", true, "song 0") !== "" });
    }
    expect(turns.at(-1)).toMatchObject({ refiled: true, ready: true, retagged: 200 });
    expect(turns.some((x) => x.stored && x.retagged > 0 && x.retagged < 200 && x.answered)).toBe(true);
    expect(turns.some((x) => x.refiled && !x.ready && x.answered)).toBe(true);
  });

  it("10,000 tracks take their names in one go", async () => {
    older(Array.from({ length: 10_000 }, (_, i) => {
      const id = `t${String(i).padStart(10, "0")}`;
      const own = `${USSEEWA} ${i}`;
      return i % 2 ? ado({ id, title: `Ado - ${own}`, metadata: { source: "ytmusic", artist: "Ado", cleanTitle: `${own} - Usseewa`,
        album: "Kyougen", names: { original: { artist: "Ado", cleanTitle: own, album: KYOUGEN },
                                   app: { artist: "Ado", cleanTitle: `${own} - Usseewa`, album: "Kyougen" } } } })
        : t(id, { title: `${GUNJOU} ${i} (Gunjou)`, channel: `Artist ${i % 500}`,
                                         metadata: { source: "deezer", cleanTitle: `${GUNJOU} ${i}`, artist: "YOASOBI", album: "THE BOOK" } });
    }));
    open();
    const log: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    vi.spyOn(process.stderr, "write").mockImplementation((s: any, ...rest: any[]) => { log.push(String(s)); return write(s, ...rest); });
    await settle();
    const line = log.find((l) => /names stored/.test(l));
    expect(line).toMatch(/for 10000 tracks in \d+ ms/);
    expect(lib.queryLibrary("addedAt", true, "gunjou").split("\n")).toHaveLength(5000);
  }, 120_000);
});

describe("names stored as melo learns them", () => {
  it("an added track's own title is stored once; later stores leave it", () => {
    older([]);
    open();
    lib.addTrack({ id: "aaaaaaaaaaa", title: "Raw Upload Title", channel: "Uploader", duration: 60, thumbnail: "" });
    const raw0 = () => namesOf("song:aaaaaaaaaaa").find((n) => n.origin === "source" && n.field === "title");
    expect(raw0()).toMatchObject({ value: "Raw Upload Title", role: "hint" });
    lib.songStore().putNames("song:aaaaaaaaaaa", [{ field: "title", value: "Raw Upload Title", lang: "en", origin: "source", role: "original",
                                                    copy: "youtube:aaaaaaaaaaa", at: 9 }]);
    expect(raw0()).toMatchObject({ role: "hint", lang: "und-Latn" });
  });

  it("a re-tag drops what the copy's last tags gave, its edit included, and keeps aliases and other copies' names", () => {
    older([]);
    open();
    lib.addTrack({ id: "aaaaaaaaaaa", title: "a", channel: "A", duration: 60, thumbnail: "" });
    lib.updateTrackMetadata("aaaaaaaaaaa", { source: "ytmusic", cleanTitle: "Gunjou", artist: "YOASOBI",
      names: { original: { cleanTitle: GUNJOU, artist: "YOASOBI" }, app: { cleanTitle: "Gunjou", artist: "YOASOBI" } } });
    lib.storeTrackNames("aaaaaaaaaaa", { song: [{ field: "title", value: "Blue", lang: "en", origin: "mb", role: "", copy: "", at: 0 }], artists: [] });
    const song = "song:aaaaaaaaaaa";
    lib.songStore().putNames(song, [
      { field: "title", value: "Their Gunjou", lang: "en", origin: "ytm", role: "", copy: "youtube:bbbbbbbbbbb", at: 1 },
      { field: "title", value: "My Edit", lang: "en", origin: "user", role: "", copy: "youtube:aaaaaaaaaaa", at: 1 },
      { field: "title", value: "Their Edit", lang: "en", origin: "user", role: "", copy: "youtube:bbbbbbbbbbb", at: 1 }]);
    expect(namesOf(song).map((n) => n.value)).toContain(GUNJOU);
    lib.updateTrackMetadata("aaaaaaaaaaa", { source: "deezer", cleanTitle: "Gunjou (Deezer)", artist: "YOASOBI", names: null });
    lib.storeTrackNames("aaaaaaaaaaa");
    const left = namesOf(song);
    expect(left.filter((n) => n.origin === "ytm").map((n) => n.value)).toEqual(["Their Gunjou"]);
    expect(left.filter((n) => n.origin === "user").map((n) => n.value)).toEqual(["Their Edit"]);
    expect(left).toContainEqual(expect.objectContaining({ value: "Blue", origin: "mb" }));
    expect(left).toContainEqual(expect.objectContaining({ value: "Gunjou (Deezer)", origin: "deezer", role: "original" }));
  });
});

describe("creator pages", () => {
  it("an artist's names from a page are stored under its channel", async () => {
    older([]);
    open();
    lib.storeArtistPairs([{ channelId: "UC9j5Kb44k2uRO-0oAvxSn4Q", app: "Ushirokarahaiyoritaig", original: HAIYORI, lang: "ja" }]);
    expect(namesOf("artist:yt:UC9j5Kb44k2uRO-0oAvxSn4Q")).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "artist", value: HAIYORI, lang: "ja", origin: "ytm", role: "original" }),
      expect.objectContaining({ field: "artist", value: "Ushirokarahaiyoritaig", lang: "en", origin: "ytm", role: "" }),
    ]));
  });
});
