import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { LibraryDb } from "./library-db";
import { scriptLanguage, withOriginalNames, chooseNames, __setWatchInfoForTest, __setAppLanguageForTest, setNamesYtmRequests } from "./metadata";
import { setLibraryForTest, applyNames, getLibrary, libraryForUi, updateTrackMetadata, __setNamesSettingsForTest, songStore, trackById,
         originalNames, closeLibrary, initLibrary, onLibraryDelta, onLibraryShown, addTrack, flushDelta, namesSettings, followNames,
         queryLibrary, landNames, libraryNames, storeArtistNames, onTrackTags, setSongOf, storeTrackNames, type LibraryDelta } from "./library";
import { saveSettings } from "./settings";
import { fileTagsOf } from "./file-tags";
import type { StoredName } from "./names/model";
import type { ShownRow } from "./names/library-names";
import type { NameEntry } from "./settings";
import { join } from "path";
import { setEnv } from "./env";
import { tempDir } from "./test-temp";

const USSEEWA = "\u3046\u3063\u305b\u3047\u308f";
const KYOUGEN = "\u72c2\u8a00";

const info = (hl?: string) => ({
  videoId: "Qp3b-RXtz4w", type: "ATV", cover: "",
  ...(hl === "ja" ? { title: "\u3046\u3063\u305b\u3047\u308f", artist: "Ado", album: "\u72c2\u8a00", year: 2022 }
                  : { title: "\u3046\u3063\u305b\u3047\u308f - Usseewa", artist: "Ado", album: "Kyougen", year: 2022 }),
});
const enHit = { artist: "Ado", cleanTitle: "\u3046\u3063\u305b\u3047\u308f - Usseewa", album: "Kyougen", source: "ytmusic" as const, confidence: 1 };
const facts = { title: "Ado - \u3046\u3063\u305b\u3047\u308f (Official Video)", channel: "Ado", duration: 203 };

let asked: (string | undefined)[];
beforeEach(() => {
  const dir = tempDir("melo-names-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  asked = [];
  __setWatchInfoForTest(async (_id, hl) => { asked.push(hl); return info(hl); });
  __setAppLanguageForTest(() => "en");
});

describe("names in the original script", () => {
  it("reads the language from the song's script", () => {
    expect(scriptLanguage("\u3046\u3063\u305b\u3047\u308f")).toBe("ja");
    expect(scriptLanguage("\u7c73\u6d25\u7384\u5e2b Lemon")).toBe("zh-TW");
    expect(scriptLanguage("\uac15\ub0a8\uc2a4\ud0c0\uc77c")).toBe("ko");
    expect(scriptLanguage("\u0413\u0440\u0443\u043f\u043f\u0430 \u043a\u0440\u043e\u0432\u0438")).toBe("ru");
    expect(scriptLanguage("Never Gonna Give You Up")).toBeUndefined();
  });

  it("keeps both names: one more request in the song's language", async () => {
    const r = await withOriginalNames(enHit, "Qp3b-RXtz4w", facts);
    expect(asked).toEqual(["ja"]);
    expect(r.names).toEqual({ original: { artist: "Ado", cleanTitle: "\u3046\u3063\u305b\u3047\u308f", album: "\u72c2\u8a00" },
                              app: { artist: "Ado", cleanTitle: "\u3046\u3063\u305b\u3047\u308f - Usseewa", album: "Kyougen" } });
    expect(chooseNames(r, "original")).toMatchObject({ cleanTitle: "\u3046\u3063\u305b\u3047\u308f", album: "\u72c2\u8a00" });
    expect(chooseNames(r, "app")).toMatchObject({ cleanTitle: "\u3046\u3063\u305b\u3047\u308f - Usseewa", album: "Kyougen" });
  });

  it("the YouTube Music re-ask is logged", async () => {
    const db = new LibraryDb(join(tempDir("melo-names-log-"), "library.db"));
    setNamesYtmRequests(() => db.noteRequest("names:ytm", Date.now()));
    try {
      await withOriginalNames(enHit, "Qp3b-RXtz4w", facts);
      await withOriginalNames({ ...enHit, cleanTitle: "Creep", album: "Pablo Honey" }, "x", { title: "Radiohead - Creep", channel: "Radiohead" });
      await withOriginalNames(enHit, "Qp3b-RXtz4w", facts);
      expect(db.requestsSince(0).filter((r) => r.source === "names:ytm")).toHaveLength(asked.length);
      expect(asked).toHaveLength(2);
    } finally { setNamesYtmRequests(undefined); db.close(); }
  });

  it("asks nothing for a Latin song or one in the app's language", async () => {
    expect(await withOriginalNames({ ...enHit, cleanTitle: "Creep", album: "Pablo Honey" }, "x",
                                   { title: "Radiohead - Creep", channel: "Radiohead" })).not.toHaveProperty("names");
    __setAppLanguageForTest(() => "ja");
    expect(await withOriginalNames(enHit, "Qp3b-RXtz4w", facts)).not.toHaveProperty("names");
    expect(asked).toEqual([]);
  });

  it("switches every tagged track when the list changes, and leaves hand edits", async () => {
    const tagged = await withOriginalNames(enHit, "Qp3b-RXtz4w", facts);
    const t = (id: string, metadata: any) => ({ id, title: "x", channel: "Ado", duration: 1, thumbnail: "", downloaded: false, addedAt: 0, metadata });
    setLibraryForTest({ tracks: [t("a", chooseNames(tagged, "app")), t("b", { ...tagged, source: "manual", cleanTitle: "mine" })], playlists: [] } as any);
    let list: NameEntry[] = ["original", "app", "latin"];
    __setNamesSettingsForTest(() => ({ list, appLang: "en" }));
    expect(applyNames()).toBe(1);
    expect(getLibrary().tracks[0].metadata).toMatchObject({ cleanTitle: USSEEWA, album: KYOUGEN });
    expect(libraryForUi().tracks[0]).toMatchObject({ shownTitle: USSEEWA, shownAlbum: KYOUGEN });
    expect(getLibrary().tracks[1].metadata?.cleanTitle).toBe("mine");
    expect(applyNames()).toBe(0);
    list = ["app", "original", "latin"];
    applyNames();
    expect(getLibrary().tracks[0].metadata).toMatchObject({ cleanTitle: `${USSEEWA} - Usseewa`, album: "Kyougen" });
    __setNamesSettingsForTest(null);
  });

  it("a hand edit shows on every copy of its song", () => {
    const t = (id: string) => ({ id, title: id, channel: "Ado", duration: 1, thumbnail: "", downloaded: false, addedAt: 0, songId: "song:a" });
    setLibraryForTest({ tracks: [t("a"), t("b")], playlists: [] } as any);
    __setNamesSettingsForTest(() => ({ list: ["original", "app", "latin"], appLang: "en" }));
    updateTrackMetadata("a", { source: "manual", cleanTitle: "Mine", artist: "Me" });
    expect(libraryForUi().tracks.map((x) => [x.shownTitle, x.shownArtist])).toEqual([["Mine", "Me"], ["Mine", "Me"]]);
    __setNamesSettingsForTest(null);
  });
});

describe("applyNames", () => {
  it("a second run with the same order changes nothing", () => {
    const md = { source: "ytmusic" as const, cleanTitle: `${USSEEWA} - Usseewa`, artist: "Ado", album: "Kyougen",
                 names: { original: { cleanTitle: USSEEWA, artist: "Ado", album: KYOUGEN },
                          app: { cleanTitle: `${USSEEWA} - Usseewa`, artist: "Ado", album: "Kyougen" } } };
    setLibraryForTest({ tracks: [{ id: "a", title: `Ado - ${USSEEWA} (Official Video)`, channel: "Ado", duration: 1, thumbnail: "",
                                   downloaded: false, addedAt: 0, metadata: md }], playlists: [] } as any);
    __setNamesSettingsForTest(() => ({ list: ["original", "app", "latin"], appLang: "en" }));
    songStore().putNames("song:a", [{ field: "title", value: "Usseewa (MB)", lang: "ja-Latn", origin: "mb", role: "original", copy: "", at: 1 }]);
    expect(applyNames()).toBe(1);
    expect(trackById("a")!.metadata?.cleanTitle).toBe("Usseewa (MB)");
    expect(applyNames()).toBe(0);
    expect(applyNames()).toBe(0);
    __setNamesSettingsForTest(null);
  });

  it("an opened library starts with its names read", () => {
    const dir = tempDir("melo-names-open-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    closeLibrary();
    initLibrary(join(dir, "dl"));
    addTrack({ id: "a", title: "A", channel: "C", duration: 1, thumbnail: "" });
    closeLibrary();
    initLibrary(join(dir, "dl"));
    const one = vi.spyOn(LibraryDb.prototype, "namesOf"), many = vi.spyOn(LibraryDb.prototype, "namesOfOwners");
    expect(libraryForUi().tracks[0]).toMatchObject({ shownTitle: "A" });
    expect(one).not.toHaveBeenCalled();
    expect(many).not.toHaveBeenCalled();
    one.mockRestore(); many.mockRestore();
    closeLibrary();
  });
});

describe("hand edits", () => {
  const md = { source: "ytmusic" as const, cleanTitle: "Usseewa", artist: "Ado", album: "Kyougen" };
  const t = (id: string) => ({ id, title: `${id} raw`, channel: "Ado", duration: 1, thumbnail: "", downloaded: false, addedAt: 0,
                               songId: "song:a", metadata: { ...md } });
  const edits = () => songStore().namesOf("song:a").filter((n) => n.origin === "user").map((n) => [n.field, n.value]);
  let list: NameEntry[];
  beforeEach(() => {
    setLibraryForTest({ tracks: [t("a"), t("b")], playlists: [] } as any);
    list = ["original", "app", "latin"];
    __setNamesSettingsForTest(() => ({ list, appLang: "en" }));
  });
  afterEach(() => __setNamesSettingsForTest(null));

  it("a hand edit stores only the fields it changes", () => {
    updateTrackMetadata("a", { ...md, source: "manual", artSource: "thumbnail" });
    expect(edits()).toEqual([]);
    updateTrackMetadata("a", { ...md, source: "manual", cleanTitle: "Mine" });
    expect(edits()).toEqual([["title", "Mine"]]);
    updateTrackMetadata("a", { ...md, source: "manual", cleanTitle: "Mine", artSource: "album" });
    expect(edits()).toEqual([["title", "Mine"]]);
  });

  it("another copy's edit stays out of a copy's tags and file", () => {
    updateTrackMetadata("a", { ...md, source: "manual", cleanTitle: "Mine" });
    list = ["app", "original", "latin"];
    applyNames();
    expect(trackById("b")!.metadata?.cleanTitle).toBe("Usseewa");
    expect(fileTagsOf(trackById("b")!).title).toBe("Usseewa");
    expect(libraryForUi().tracks.map((x) => x.shownTitle)).toEqual(["Mine", "Mine"]);
    updateTrackMetadata("a", null);
    expect(edits()).toEqual([]);
    expect(libraryForUi().tracks.map((x) => x.shownTitle)).toEqual(["a raw", "Usseewa"]);
  });

  it("the original names need only the song", () => {
    songStore().putNames("song:a", [{ field: "title", value: USSEEWA, lang: "ja", origin: "ytm", role: "original", copy: "", at: 1 }]);
    expect(originalNames("song:a")).toEqual({ title: USSEEWA });
    expect(originalNames("song:none")).toEqual({});
  });
});

describe("the Library follows the Names order", () => {
  let got: LibraryDelta[] = [];
  const upserts = () => { flushDelta(); return got.flatMap((d) => d.tracks.upsert) as any[]; };
  const albums = (): StoredName[] => [
    { field: "album", value: KYOUGEN, lang: "ja", origin: "ytm", role: "original", copy: "", at: 1 },
    { field: "album", value: "Kyougen", lang: "en", origin: "ytm", role: "", copy: "", at: 1 },
  ];
  beforeEach(() => {
    const dir = tempDir("melo-names-lib-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    closeLibrary();
    initLibrary(join(dir, "dl"));
    onLibraryDelta((d) => got.push(JSON.parse(JSON.stringify(d))));
    addTrack({ id: "a", title: "Bravo", channel: "C", duration: 1, thumbnail: "" });
    addTrack({ id: "b", title: "Alpha", channel: "C", duration: 1, thumbnail: "" });
    songStore().putNames("song:a", albums());
    flushDelta();
    got = [];
  });
  afterEach(() => { onLibraryDelta(() => {}); onLibraryShown(null); __setNamesSettingsForTest(null); closeLibrary(); });

  it("a row whose shown name changes is sent though its tags did not", () => {
    let list: NameEntry[] = ["original", "app", "latin"];
    __setNamesSettingsForTest(() => ({ list, appLang: "en" }));
    const before = namesSettings();
    list = ["app", "original", "latin"];
    expect(applyNames(before)).toBe(0);
    expect(upserts().map((x) => [x.id, x.shownAlbum])).toEqual([["a", "Kyougen"]]);
  });

  it("a tag's names on one entry send the song's other entries whose shown names moved", () => {
    setSongOf(["b"], "song:c", null);
    setSongOf(["a"], "song:c", null);
    flushDelta(); got = [];
    updateTrackMetadata("a", { source: "musicbrainz", cleanTitle: "Bravo", artist: "C", album: "The LP" });
    flushDelta(); got = [];
    storeTrackNames("a");
    expect(upserts().map((x) => [x.id, x.shownAlbum])).toContainEqual(["b", "The LP"]);
  });

  it("an import's own tags stay after a Names order change", () => {
    updateTrackMetadata("a", { source: "file", cleanTitle: "Bravo", artist: "C", album: "Kyougen", trackNumber: 2 });
    __setNamesSettingsForTest(() => ({ list: ["original", "app", "latin"], appLang: "en" }));
    applyNames();
    expect(trackById("a")!.metadata).toEqual({ source: "file", cleanTitle: "Bravo", artist: "C", album: "Kyougen", trackNumber: 2 });
  });

  it("a track whose tags follow the Names order is told to identity", () => {
    updateTrackMetadata("a", { source: "ytmusic", cleanTitle: "Bravo", artist: "C", album: "Kyougen" });
    const told: string[] = [];
    const off = onTrackTags((t, change) => { told.push(t.id); change(); });
    __setNamesSettingsForTest(() => ({ list: ["original", "app", "latin"], appLang: "en" }));
    try {
      expect(applyNames()).toBe(1);
      expect(trackById("a")!.metadata?.album).toBe(KYOUGEN);
      expect(told).toEqual(["a"]);
    } finally { off(); }
  });

  it("a Names or app-language change is followed after the save answers", async () => {
    const before = namesSettings();
    saveSettings({ names: ["app", "original", "latin"] });
    expect(followNames(before)).toBe(true);
    expect(upserts()).toEqual([]);
    await new Promise((r) => setImmediate(r));
    expect(upserts().map((x) => [x.id, x.shownAlbum])).toEqual([["a", "Kyougen"]]);
    got = [];
    const en = namesSettings();
    saveSettings({ language: "ja" });
    expect(followNames(en)).toBe(true);
    await new Promise((r) => setImmediate(r));
    expect(upserts().map((x) => [x.id, x.shownAlbum])).toEqual([["a", KYOUGEN]]);
    expect(followNames(namesSettings())).toBe(false);
  });

  it("an artist's names from a page, a subscription or MusicBrainz change the rows crediting it", () => {
    __setNamesSettingsForTest(() => ({ list: ["app", "original", "latin"], appLang: "en" }));
    const shown: ShownRow[][] = [];
    onLibraryShown((rows) => shown.push(rows));
    const artist = (value: string, lang: string) => ({ field: "artist" as const, value, lang, origin: "ytm" as const, role: "" as const, copy: "", at: 0 });
    storeArtistNames([["artist:yt:UC1", [artist("C", "und-Latn"), artist("Cee", "en")]]]);
    libraryNames()!.flush();
    expect(shown).toEqual([[{ id: "a", shownTitle: "Bravo", shownArtist: "Cee", shownAlbum: "Kyougen" },
                            { id: "b", shownTitle: "Alpha", shownArtist: "Cee", shownAlbum: "" }]]);
  });

  it("a landed name changes the sort at the next query and the row once", () => {
    __setNamesSettingsForTest(() => ({ list: ["latin", "original", "app"], appLang: "en" }));
    const shown: ShownRow[][] = [];
    onLibraryShown((rows) => shown.push(rows));
    expect(queryLibrary("title", true, "")).toBe("b\na");
    landNames("song:a", [{ field: "title", value: "Aardvark", lang: "und-Latn", origin: "mb", role: "", copy: "", at: 0 }]);
    expect(upserts()).toEqual([]);
    expect(queryLibrary("title", true, "")).toBe("a\nb");
    libraryNames()!.flush();
    expect(shown).toEqual([[{ id: "a", shownTitle: "Aardvark", shownArtist: "C", shownAlbum: "Kyougen" }]]);
  });
});
