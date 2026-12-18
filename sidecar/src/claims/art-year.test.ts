import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { setEnv } from "../env";
import { askPublished, channelAnswerOf, publishedOfDateText } from "../channel-backfill";
import { songFacts, chooseClaim, claimCustom, unclaimCustom, lookupSong } from "./rpc";
import { tempDir } from "../test-temp";
import { ART_SOURCES_DEFAULT } from "./rank";

const V = "q_mvEsO_yiM", W = "dQw4w9WgXcQ";
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "memeしい/重音テト", channel: "Aoris", duration: 160, thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
     downloaded: false, addedAt: 1, ...extra });
const meta = (id: string) => lib.trackById(id)?.metadata;
const field = (id: string, name: string) => songFacts(id)!.fields.find((x) => x.field === name)!;
const row = (id: string) => lib.libraryForUi().tracks.find((x) => x.id === id)!;
const CAA = "https://coverartarchive.org/release-group/7945226c/front-500";
const DEEZER = "https://cdn-images.dzcdn.net/images/cover/x/500x500.jpg";
const hash8 = (u: string) => createHash("sha1").update(u).digest("hex").slice(0, 8);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("the Library's picture is the editor's art", () => {
  let dir = "", dl = "";
  const art = (f: string) => pathToFileURL(join(dl, "albumart", f)).href;
  const thumb = (f: string) => pathToFileURL(join(dl, "thumbs", f)).href;
  const open = (tracks: LibraryTrack[], files: string[] = []) => {
    writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks, playlists: [] }));
    mkdirSync(join(dl, "albumart"), { recursive: true });
    mkdirSync(join(dl, "thumbs"), { recursive: true });
    for (const f of files) writeFileSync(join(dl, f), JPEG);
    lib.initLibrary(dl);
  };
  beforeEach(() => {
    dir = tempDir("melo-artyear-");
    dl = join(dir, "dl");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as never);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => JPEG })));
  });
  afterEach(() => { lib.__setNamesSettingsForTest(null); lib.closeLibrary(); vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });
  const YT_LAST = [...ART_SOURCES_DEFAULT.filter((x) => x !== "youtube"), "youtube"];
  const coverFirst = () => lib.__setNamesSettingsForTest(() => ({ list: ["original", "app", "latin"], appLang: "en", artSources: YT_LAST }));

  it("a video with no tags shows its own thumbnail, and so does the editor", () => {
    open([t(V, { thumbnailFile: `${V}.webp` })], [`thumbs/${V}.webp`]);
    expect(row(V).art).toBe(thumb(`${V}.webp`));
    expect(field(V, "art").shown).toEqual({ value: t(V).thumbnail, origin: "youtube" });
  });

  it("AcoustID's cover under Automatic is the Library's picture, fetched once into albumart/", async () => {
    coverFirst();
    open([t(V, { thumbnailFile: `${V}.webp` })], [`thumbs/${V}.webp`]);
    await lookupSong(V, async () => ({ hits: [{ source: "acoustid", cleanTitle: "memeしい", albumArt: CAA, confidence: 0.98 }] }));
    expect(field(V, "art").auto).toEqual({ value: CAA, origin: "acoustid" });
    expect(row(V).art).toBe(CAA);
    await vi.waitFor(() => expect(meta(V)?.albumArtFile).toBe(`${V}-${hash8(CAA)}.jpg`));
    expect(row(V).art).toBe(art(`${V}-${hash8(CAA)}.jpg`));
  });

  it("a fetched copy of another picture is never shown for the art picked", () => {
    coverFirst();
    open([t(V, { thumbnailFile: `${V}.webp`, metadata: { source: "deezer", album: "LP", albumArt: DEEZER,
                                                           albumArtFile: `${V}-${hash8(DEEZER)}.jpg` } })],
         [`thumbs/${V}.webp`, `albumart/${V}-${hash8(DEEZER)}.jpg`]);
    expect(row(V).art).toBe(art(`${V}-${hash8(DEEZER)}.jpg`));
    const own = field(V, "art").sources.find((s) => s.origin === "youtube")!.values[0];
    expect(chooseClaim(V, "art", own.id)).toBe(true);
    expect(field(V, "art").shown).toEqual({ value: t(V).thumbnail, origin: "youtube" });
    expect(meta(V)?.albumArtFile).toBeUndefined();
    expect(row(V).art).toBe(t(V).thumbnail);
  });

  it("a lookup held back by a hand edit is the picture the editor and the Library both show", () => {
    coverFirst();
    open([t(V, { thumbnailFile: `${V}.webp`, metadata: { source: "manual", cleanTitle: "Mine" } })], [`thumbs/${V}.webp`]);
    lib.updateTrackMetadata(V, { source: "ytmusic", album: "LP", albumArt: DEEZER, confidence: 0.9 }, ["manual"]);
    expect(meta(V)?.albumArt).toBeUndefined();
    expect(field(V, "art").shown).toEqual({ value: DEEZER, origin: "ytmusic" });
    expect(row(V).art).toBe(DEEZER);
  });

  it("a Custom file is the art's Custom value; a pick or Automatic lets it go", () => {
    open([t(V, { metadata: { source: "manual", customArtFile: `custom-${V}.png`, albumArt: DEEZER } })],
         [`albumart/custom-${V}.png`]);
    lib.updateTrackMetadata(V, { source: "deezer", albumArt: DEEZER, confidence: 0.9 }, [], { origin: "deezer" });
    expect(row(V).art).toBe(art(`custom-${V}.png`));
    expect(field(V, "art").shown).toEqual({ value: art(`custom-${V}.png`), origin: "user" });
    expect(field(V, "art").custom).toMatchObject({ value: art(`custom-${V}.png`) });
    expect(unclaimCustom(V, "art")).toBe(true);
    expect(meta(V)?.customArtFile).toBeUndefined();
    expect(field(V, "art").custom).toBeNull();
    expect(row(V).art).toBe(field(V, "art").shown!.value);
  });

  it("a web page's picture is its songs' cover, taken again on the next read; a file's own cover beats it", () => {
    const id = "web:0123456789abcdef01234567", pic = "file:///pictures/music.png", pic2 = "file:///pictures/music2.png";
    open([t(id, { thumbnail: "", source: "web", pageUrl: "https://example.com/a.ogg" }),
          t("web:other", { thumbnail: "", source: "web", metadata: { source: "file", cleanTitle: "Other", albumArtFile: "file-web:other.jpg" } })],
         ["albumart/file-web:other.jpg"]);
    expect(row(id).art ?? "").toBe("");
    expect(lib.refreshPictures([{ id, thumbnail: pic }, { id: "web:gone", thumbnail: pic }])).toBe(1);
    expect(row(id).art).toBe(pic);
    expect(field(id, "art").auto).toMatchObject({ value: pic, origin: "web" });
    lib.refreshPictures([{ id, thumbnail: pic2 }]);
    expect(row(id).art).toBe(pic2);
    lib.refreshPictures([{ id: "web:other", thumbnail: pic }]);
    expect(row("web:other").art).toBe(art("file-web:other.jpg"));
  });

  it("an imported file's own cover shows under Automatic; a pick shows over it, Automatic brings it back", () => {
    const id = "local-abc";
    open([t(id, { thumbnail: "", metadata: { source: "file", cleanTitle: "Song", albumArtFile: `file-${id}.jpg` } })],
         [`albumart/file-${id}.jpg`]);
    lib.updateTrackMetadata(id, { source: "deezer", albumArt: DEEZER, confidence: 0.9 });
    expect(field(id, "art").auto).toEqual({ value: art(`file-${id}.jpg`), origin: "file" });
    expect(row(id).art).toBe(art(`file-${id}.jpg`));
    const dz = field(id, "art").sources.find((s) => s.origin === "deezer")!.values[0];
    expect(chooseClaim(id, "art", dz.id)).toBe(true);
    expect(field(id, "art").shown).toEqual({ value: DEEZER, origin: "deezer" });
    expect(row(id).art).toBe(DEEZER);
    expect(chooseClaim(id, "art", null)).toBe(true);
    expect(row(id).art).toBe(art(`file-${id}.jpg`));
    expect(existsSync(join(dl, "albumart", `file-${id}.jpg`))).toBe(true);
  });

  const order = (artSources?: string[]) =>
    ({ list: ["original", "app", "latin"] as Array<"original" | "app" | "latin">, appLang: "en", ...(artSources ? { artSources } : {}) });

  it("YouTube above a cover's source shows the video's thumbnail, below it the cover", async () => {
    open([t(V, { thumbnailFile: `${V}.webp` })], [`thumbs/${V}.webp`]);
    await lookupSong(V, async () => ({ hits: [{ source: "acoustid", cleanTitle: "memeしい", albumArt: CAA, confidence: 0.98 }] }));
    expect(row(V).art).toBe(thumb(`${V}.webp`));
    expect(field(V, "art").auto).toEqual({ value: t(V).thumbnail, origin: "youtube" });
    expect(field(V, "art").shown).toEqual({ value: t(V).thumbnail, origin: "youtube" });
    lib.__setNamesSettingsForTest(() => order(YT_LAST));
    expect(field(V, "art").auto).toEqual({ value: CAA, origin: "acoustid" });
    expect(row(V).art).toMatch(/^(https:\/\/coverartarchive|file:.*albumart)/);
    expect(lib.trackArtWeb(lib.trackById(V)!)).toBe(CAA);
  });

  it("a song with no video shows its cover by default", () => {
    const id = "local-abc";
    open([t(id, { thumbnail: "", metadata: { source: "file", cleanTitle: "Song", albumArtFile: `file-${id}.jpg` } })],
         [`albumart/file-${id}.jpg`]);
    expect(field(id, "art").auto).toEqual({ value: art(`file-${id}.jpg`), origin: "file" });
    expect(row(id).art).toBe(art(`file-${id}.jpg`));
  });

  it("Artwork from picks the top source with a picture, YouTube's being the video's thumbnail", () => {
    open([t(V, { thumbnailFile: `${V}.webp` })], [`thumbs/${V}.webp`]);
    lib.updateTrackMetadata(V, { source: "musicbrainz", cleanTitle: "memeしい", albumArt: CAA, confidence: 0.9 });
    lib.updateTrackMetadata(V, { source: "deezer", cleanTitle: "memeしい", albumArt: DEEZER, confidence: 0.9 });
    lib.__setNamesSettingsForTest(() => order(YT_LAST));
    expect(field(V, "art").auto).toMatchObject({ value: DEEZER, origin: "deezer" });
    lib.__setNamesSettingsForTest(() => order(["musicbrainz", "deezer", "file", "ytmusic"]));
    expect(field(V, "art").auto).toMatchObject({ value: CAA, origin: "musicbrainz" });
    lib.__setNamesSettingsForTest(() => order(["musicbrainz", "youtube", "deezer"]));
    expect(field(V, "art").auto).toMatchObject({ value: CAA, origin: "musicbrainz" });
    lib.__setNamesSettingsForTest(() => order(["youtube", "musicbrainz", "deezer"]));
    expect(field(V, "art").auto).toMatchObject({ value: t(V).thumbnail, origin: "youtube" });
    lib.__setNamesSettingsForTest(() => order(["deezer", "musicbrainz"]));
    expect(field(V, "art").auto).toMatchObject({ value: t(V).thumbnail, origin: "youtube" });
    expect(row(V).art).toBe(thumb(`${V}.webp`));
  });

  it("moving Artwork from sends each row whose picture changes again", () => {
    open([t(V, { thumbnailFile: `${V}.webp` }), t(W, { thumbnailFile: `${W}.webp`, metadata: { source: "deezer", albumArt: DEEZER } })],
         [`thumbs/${V}.webp`, `thumbs/${W}.webp`]);
    lib.updateTrackMetadata(V, { source: "musicbrainz", cleanTitle: "memeしい", albumArt: CAA, confidence: 0.9 });
    lib.updateTrackMetadata(V, { source: "deezer", cleanTitle: "memeしい", albumArt: DEEZER, confidence: 0.9 });
    lib.__setNamesSettingsForTest(() => order(YT_LAST));
    expect(row(V).art).toBe(DEEZER);
    const sent: string[][] = [];
    lib.onLibraryDelta((d) => sent.push(d.tracks.upsert.map((x: { id: string }) => x.id)));
    lib.flushDelta(); sent.length = 0;
    const before = lib.namesSettings();
    lib.__setNamesSettingsForTest(() => order(["musicbrainz", ...YT_LAST.filter((x) => x !== "musicbrainz")]));
    lib.applyNames(before);
    lib.flushDelta();
    expect(sent.flat()).toEqual([V]);
    expect(row(V).art).toMatch(/^(https:\/\/coverartarchive|file:.*albumart)/);
    expect(row(W).art).toBe(DEEZER);
    lib.onLibraryDelta(() => {});
  });

  it("a pick and a Custom file win over any order", () => {
    open([t(V, { thumbnailFile: `${V}.webp`, metadata: { source: "deezer", albumArt: DEEZER } }),
          t(W, { thumbnailFile: `${W}.webp`, metadata: { source: "deezer", albumArt: DEEZER, customArtFile: `custom-${W}.png` } })],
         [`thumbs/${V}.webp`, `thumbs/${W}.webp`, `albumart/custom-${W}.png`]);
    const dz = field(V, "art").sources.find((s) => s.origin === "deezer")!.values[0];
    expect(chooseClaim(V, "art", dz.id)).toBe(true);
    expect(row(V).art).toBe(DEEZER);
    expect(field(V, "art").shown).toEqual({ value: DEEZER, origin: "deezer" });
    expect(field(V, "art").auto).toMatchObject({ origin: "youtube" });
    for (const sources of [undefined, YT_LAST]) {
      lib.__setNamesSettingsForTest(() => order(sources));
      expect(row(W).art).toBe(art(`custom-${W}.png`));
    }
  });

  it("moving YouTube in Artwork from sends each row whose picture changes again", async () => {
    open([t(V, { thumbnailFile: `${V}.webp`, metadata: { source: "deezer", albumArt: DEEZER } }), t(W, { thumbnailFile: `${W}.webp` })],
         [`thumbs/${V}.webp`, `thumbs/${W}.webp`]);
    const sent: string[][] = [];
    lib.onLibraryDelta((d) => sent.push(d.tracks.upsert.map((x: { id: string }) => x.id)));
    lib.flushDelta(); sent.length = 0;
    const before = order();
    lib.__setNamesSettingsForTest(() => order(YT_LAST));
    lib.applyNames(before);
    lib.flushDelta();
    expect(sent.flat()).toEqual([V]);
    expect(row(V).art).toBe(DEEZER);
    expect(row(W).art).toBe(thumb(`${W}.webp`));
    lib.onLibraryDelta(() => {});
  });

  it("an upload date already stored is the year at start, with no request", () => {
    open([t(V, { published: "2025-08-25" }), t(W, { published: "2009-10-24", metadata: { source: "deezer", year: 1987 } })]);
    expect(meta(V)?.year).toBe(2025);
    expect(meta(W)?.year).toBe(1987);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an entry with no tags shows its song's release at start, and a server's entry its server's album", () => {
    open([t(V, { metadata: { source: "musicbrainz", cleanTitle: "memeしい", album: "The LP", year: 2001 } }), t(W, { songId: `song:${V}` }),
          t("jellyfin:1", { source: "jellyfin", album: "Harness" } as Partial<LibraryTrack>)]);
    expect(meta(W)).toMatchObject({ album: "The LP", year: 2001 });
    expect(row(W).shownAlbum).toBe("The LP");
    expect(field(W, "album").auto).toMatchObject({ value: "The LP" });
    expect(row("jellyfin:1").shownAlbum).toBe("Harness");
    expect(field("jellyfin:1", "album").auto).toEqual({ value: "Harness", origin: "jellyfin" });
  });
});

describe("a video's upload year", () => {
  afterEach(() => lib.closeLibrary());

  it("is YouTube's year when no source gives one, and shows in the tags", () => {
    lib.setLibraryForTest({ tracks: [t(V)], playlists: [] });
    expect(lib.wantsPublished(lib.trackById(V)!)).toBe(true);
    lib.storePublished(V, "2025-08-25");
    expect(lib.wantsPublished(lib.trackById(V)!)).toBe(false);
    expect(meta(V)?.year).toBe(2025);
    const y = field(V, "year");
    expect(y.shown).toEqual({ value: "2025", origin: "youtube" });
    expect(y.auto).toEqual({ value: "2025", origin: "youtube" });
    expect(y.sources).toEqual([{ origin: "youtube", values: [expect.objectContaining({ value: "2025" })] }]);
  });

  it("comes after every release source, whichever came first", async () => {
    lib.setLibraryForTest({ tracks: [t(V), t(W)], playlists: [] });
    lib.storePublished(V, "2025-08-25");
    await lookupSong(V, async () => ({ hits: [{ source: "musicbrainz", cleanTitle: "memeしい", year: 2024, confidence: 0.95 }] }));
    expect(meta(V)?.year).toBe(2024);
    expect(field(V, "year").auto).toEqual({ value: "2024", origin: "musicbrainz" });
    await lookupSong(W, async () => ({ hits: [{ source: "deezer", cleanTitle: "Song", year: 1987, confidence: 0.95 }] }));
    lib.storePublished(W, "2009-10-24");
    expect(meta(W)?.year).toBe(1987);
    expect(field(W, "year").sources.map((s) => s.origin).sort()).toEqual(["deezer", "youtube"]);
  });

  it("another entry's release year comes before the video's own upload year", async () => {
    lib.setLibraryForTest({ tracks: [t("nb:1", { source: "nullbeat", thumbnail: "" }), t(V, { songId: "song:nb:1" })], playlists: [] });
    lib.storePublished(V, "2025-08-25");
    expect(meta(V)?.year).toBe(2025);
    await lookupSong("nb:1", async () => ({ hits: [{ source: "musicbrainz", cleanTitle: "Song", year: 2023, confidence: 0.95 }] }));
    expect(meta(V)?.year).toBe(2023);
  });

  it("never overrides a Custom value or a pick", () => {
    lib.setLibraryForTest({ tracks: [t(V), t(W)], playlists: [] });
    expect(claimCustom(V, "year", "1999")).toBe(true);
    lib.storePublished(V, "2025-08-25");
    expect(meta(V)?.year).toBe(1999);
    expect(field(V, "year").custom).toMatchObject({ value: "1999" });
    lib.updateTrackMetadata(W, { source: "deezer", year: 1987, confidence: 0.9 });
    const dz = field(W, "year").sources.find((s) => s.origin === "deezer")!.values[0];
    expect(chooseClaim(W, "year", dz.id)).toBe(true);
    lib.storePublished(W, "2009-10-24");
    expect(meta(W)?.year).toBe(1987);
  });

  it("is only a YouTube video's; an answer with no date is kept as asked", () => {
    lib.setLibraryForTest({ tracks: [t(V), t("nb:1", { source: "nullbeat" }), t("local-x")], playlists: [] });
    expect(lib.wantsPublished(lib.trackById("nb:1")!)).toBe(false);
    expect(lib.wantsPublished(lib.trackById("local-x")!)).toBe(false);
    lib.storePublished(V, "");
    expect(lib.trackById(V)?.published).toBe("");
    expect(lib.wantsPublished(lib.trackById(V)!)).toBe(false);
    expect(meta(V)?.year).toBeUndefined();
  });

  it("is read from a watch page's date line, in any language, never a relative or future one", () => {
    const now = new Date("2026-12-14T00:00:00Z");
    const read = (s: string) => publishedOfDateText(s, now);
    expect(read("Oct 30, 2022")).toBe("2022-10-30");
    expect(read("Premiered Oct 30, 2022")).toBe("2022-10-30");
    expect(read("Streamed live on Mar 3, 2021")).toBe("2021-03-03");
    expect(read("2022/10/30")).toBe("2022-10-30");
    expect(read("2022/10/30 にライブ配信")).toBe("2022-10-30");
    expect(read("2022. 10. 30.")).toBe("2022-10-30");
    expect(read("30.10.2022")).toBe("2022");
    expect(read("30 oct. 2022")).toBe("2022");
    expect(read("3 hours ago")).toBe("");
    expect(read("Premieres Dec 20, 2026")).toBe("");
    expect(read("Scheduled for Mar 1, 2027")).toBe("");
    expect(read("")).toBe("");
  });

  it("a page's date shows for a held video, and for one added after it played", () => {
    lib.setLibraryForTest({ tracks: [t(V)], playlists: [] });
    lib.notePublished(V, "2022-10-30");
    expect(lib.trackById(V)?.published).toBe("2022-10-30");
    expect(meta(V)?.year).toBe(2022);
    lib.notePublished(V, "2023");
    expect(lib.trackById(V)?.published).toBe("2022-10-30");
    lib.notePublished(W, "2009");
    lib.addTrack({ id: W, title: "Song", channel: "Channel", duration: 200, thumbnail: "" });
    expect(lib.trackById(W)?.published).toBe("2009");
    expect(meta(W)?.year).toBe(2009);
    expect(lib.wantsPublished(lib.trackById(W)!)).toBe(false);
  });

  it("a video asked with no date takes a page's date later", () => {
    lib.setLibraryForTest({ tracks: [t(V, { published: "" })], playlists: [] });
    lib.notePublished(V, "");
    expect(lib.trackById(V)?.published).toBe("");
    lib.notePublished(V, "2025-08-25");
    expect(meta(V)?.year).toBe(2025);
  });

  it("Look up takes the watch page's date when the player gives none", async () => {
    const page = vi.fn(async () => "Premiered Oct 30, 2022");
    const ch = "UCcpP9cOnqPIbO5JljwID0tg";
    expect(await askPublished(async () => ({ kind: "found", channelId: ch, published: "2025-08-25" }), page)).toBe("2025-08-25");
    expect(page).not.toHaveBeenCalled();
    expect(await askPublished(async () => ({ kind: "later" }), page)).toBe("2022-10-30");
    expect(await askPublished(async () => ({ kind: "found", channelId: ch }), page)).toBe("2022-10-30");
    expect(await askPublished(async () => { throw new Error("net"); }, page)).toBe("2022-10-30");
    expect(await askPublished(async () => ({ kind: "later" }), async () => { throw new Error("net"); })).toBeNull();
    expect(await askPublished(async () => ({ kind: "later" }), async () => "3 hours ago")).toBeNull();
    expect(await askPublished(async () => ({ kind: "gone" }), async () => "")).toBe("");
  });

  it("is read from the player answer's microformat", () => {
    const data = (mf: object) => ({ videoDetails: { channelId: "UCcpP9cOnqPIbO5JljwID0tg" }, microformat: mf });
    expect(channelAnswerOf(200, data({ playerMicroformatRenderer: { publishDate: "2025-08-25T03:30:06-07:00" } })))
      .toEqual({ kind: "found", channelId: "UCcpP9cOnqPIbO5JljwID0tg", published: "2025-08-25" });
    expect(channelAnswerOf(200, data({ microformatDataRenderer: { uploadDate: "2009-10-24T23:57:33-07:00" } })))
      .toMatchObject({ published: "2009-10-24" });
    expect(channelAnswerOf(200, data({}))).toEqual({ kind: "found", channelId: "UCcpP9cOnqPIbO5JljwID0tg" });
  });
});
