import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, rmSync } from "fs";
import { join } from "path";
import { setEnv } from "../env";
import * as lib from "../library";
import { LibraryDb } from "../library-db";
import { saveSettings, type NameEntry } from "../settings";
import type { LibraryTrack } from "../library";
import type { StoredName } from "./model";
import { suggestMetadata } from "../metadata-heuristic";
import { cleanTitle, NAMES_YOUTUBE, NamesQueue, ReadingQueue, type Reader, type ReadingsLibrary } from "./queue";
import type { VideoTitle } from "./youtube-title";
import { Readings } from "../readings/readings";
import { builtHelper, fakeHelper } from "../readings/mecab-testing";
import { readItem, type ReadItem, type Reading } from "../readings/other";
import { artistLookupNames } from "./sources";
import { mbArtistOf } from "../metadata";
import { EventEmitter } from "node:events";
import { tempDir } from "../test-temp";

const BUTAI = "\u821e\u53f0\u6027\u30ca\u30cb\u30ab";
const WO_AI_NI = "\u6211\u611b\u4f60-\u4e0a\u6d77\u87f9- (Wo Ai Ni -Shanghai Crab-)";
const YORU = "\u591c\u306b\u99c6\u3051\u308b";
const DAY = 86_400_000;
const HOUR = 3_600_000;

let dir = "", clock = 0, busy = false, asked: string[] = [], askedAt: number[] = [];
let answers: Record<string, VideoTitle | null | Error | Array<VideoTitle | null | Error>> = {};
let queue: NamesQueue | null = null;
const dbFile = () => join(dir, "library.db");
const tick = () => new Promise<void>((ok) => setImmediate(ok));
const until = async (f: () => boolean, n = 200) => { for (let i = 0; i < n && !f(); i++) await tick(); return f(); };
const answered = async (f: () => boolean, ms = 10_000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await tick(); return f(); };
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const fixture = (id: string) => {
  const j = JSON.parse(readFileSync(join(__dirname, "fixtures", `oembed-${id}.json`), "utf8"));
  return { title: j.title, author: j.author_name };
};
const kikuo = (extra: Partial<LibraryTrack> = {}) => t("sDxIrvjSbFg", { title: "Kikuo - Histrionic (Vocaloid ver.)", channel: "Kikuo",
  metadata: { source: "heuristic", cleanTitle: "Histrionic (Vocaloid ver.)", artist: "Kikuo" }, ...extra });
const open = async (tracks: LibraryTrack[]) => {
  const d = new LibraryDb(dbFile());
  d.write({ tracks, dropTracks: [], playlists: [], dropPlaylists: [] });
  d.close();
  lib.initLibrary(join(dir, "dl"));
  lib.libraryAnswered();
  await tick();
  await lib.searchSettled();
};
const start = () => queue = new NamesQueue({
  library: lib.namesLibrary, names: { land: lib.landNames },
  videoTitle: async (id) => {
    asked.push(id);
    askedAt.push(clock);
    const a = Array.isArray(answers[id]) ? (answers[id] as unknown[]).shift() as VideoTitle | null | Error : answers[id];
    if (a instanceof Error) throw a;
    return a === undefined ? fixture(id) : a;
  },
  busy: () => busy, checks: lib.songStore(), now: () => clock,
  sleep: async (ms) => { clock += ms; await tick(); }, log: () => {},
});
const shown = (list: NameEntry[], id = "sDxIrvjSbFg", appLang = "en") => lib.libraryNames()!.shown(lib.trackById(id)!, { list, appLang }).title;
const titles = (id: string) => lib.songStore().namesOf(`song:${id}`).filter((n) => n.field === "title")
  .map((n) => `${n.origin} ${n.role || "-"} ${n.lang} ${n.value}`).sort();
const checkOf = (id: string) => lib.songStore().checkOf(`youtube:${id}`, NAMES_YOUTUBE);
const requests = () => lib.songStore().requestsSince(clock - DAY).filter((r) => r.source === NAMES_YOUTUBE).length;
const seedCap = () => { for (let i = 0; i < 1000; i++) lib.songStore().noteRequest(NAMES_YOUTUBE, clock - 1000 + i); };

beforeEach(() => {
  dir = tempDir("melo-names-queue-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  saveSettings({ language: "en" });
  clock = Date.now();
  busy = false;
  asked = [];
  askedAt = [];
  answers = {};
});
afterEach(() => { lib.__setNamesSettingsForTest(null); queue?.stop(); queue = null; lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("the video's own title", () => {
  it("a translated title gains its original", async () => {
    await open([kikuo()]);
    start();
    expect(await queue!.recheck("youtube:sDxIrvjSbFg")).toBe(true);
    const names = () => titles("sDxIrvjSbFg");
    const after = [
      "source hint und-Latn Kikuo - Histrionic (Vocaloid ver.)",
      "source translation en Histrionic (Vocaloid ver.)",
      `youtube hint ja Kikuo - ${BUTAI} (Vocaloid ver.)`,
      `youtube original ja ${BUTAI} (Vocaloid ver.)`,
      "youtube translation en Histrionic (Vocaloid ver.)",
    ];
    expect(names()).toEqual(after);
    expect(shown(["original", "app", "latin"])).toBe(`${BUTAI} (Vocaloid ver.)`);
    expect(shown(["app", "original", "latin"])).toBe("Histrionic (Vocaloid ver.)");
    expect(shown(["latin", "original", "app"])).toBe(`${BUTAI} (Vocaloid ver.)`);
    expect(shown(["latin", "app", "original"])).toBe("Histrionic (Vocaloid ver.)");
    lib.storeTrackNames("sDxIrvjSbFg");
    expect(names()).toEqual(after);
    expect(await queue!.recheck("youtube:sDxIrvjSbFg")).toBe(false);
    expect(asked).toEqual(["sDxIrvjSbFg"]);
  });

  it("a re-tag after Original first keeps YouTube's translation", async () => {
    await open([kikuo()]);
    start();
    await queue!.recheck("youtube:sDxIrvjSbFg");
    lib.__setNamesSettingsForTest(() => ({ list: ["original", "app", "latin"], appLang: "en" }));
    lib.applyNames();
    lib.storeTrackNames("sDxIrvjSbFg");
    expect(shown(["original", "app", "latin"])).toBe(`${BUTAI} (Vocaloid ver.)`);
    expect(shown(["app", "original", "latin"])).toBe("Histrionic (Vocaloid ver.)");
  });

  it("App language first shows YouTube's translation though the original reads as Latin", async () => {
    const title = "I love you - Shanghai Crab - / Nachoneko (cover)", tags = suggestMetadata(title, "Nachoneko ");
    await open([t("9bQmwjT-1mw", { title, channel: "Nachoneko ", metadata: tags })]);
    start();
    expect(await queue!.recheck("youtube:9bQmwjT-1mw")).toBe(true);
    expect(shown(["original", "app", "latin"], "9bQmwjT-1mw")).toBe(WO_AI_NI);
    expect(shown(["app", "original", "latin"], "9bQmwjT-1mw")).toBe(tags.cleanTitle);
  });

  it("an uploader's title the heuristic cannot clean is for search only", async () => {
    const track = (id: string, channel: string) => t(id, { title: "YOASOBI - Racing Into The Night (Official Music Video)", channel,
      metadata: { source: "heuristic", cleanTitle: "Racing Into The Night", artist: "YOASOBI" } });
    await open([track("aaaaaaaaaaa", "Ayase / YOASOBI"), track("bbbbbbbbbbb", "YOASOBI"), track("ccccccccccc", "YOASOBI"),
                track("ddddddddddd", "Ayase / YOASOBI")]);
    answers = {
      aaaaaaaaaaa: { title: `YOASOBI\u300c${YORU}\u300d Official Music Video`, author: "Ayase / YOASOBI" },
      bbbbbbbbbbb: { title: `${YORU} (Yoru ni Kakeru) / YOASOBI`, author: "YOASOBI" },
      ccccccccccc: { title: "\u3010MV\u3011YOASOBI", author: "YOASOBI" },
      ddddddddddd: { title: "Ayase - YOASOBI", author: "YOASOBI" },
    };
    start();
    for (const id of Object.keys(answers)) expect(await queue!.recheck(`youtube:${id}`)).toBe(true);
    const youtube = (id: string) => titles(id).filter((x) => !x.startsWith("source "));
    expect(youtube("aaaaaaaaaaa")).toEqual(expect.arrayContaining([`youtube original ja ${YORU}`,
      `youtube hint ja YOASOBI\u300c${YORU}\u300d Official Music Video`]));
    expect(youtube("ccccccccccc")).toEqual(["youtube hint und-Latn \u3010MV\u3011YOASOBI"]);
    expect(youtube("ddddddddddd")).toEqual(["youtube hint und-Latn Ayase - YOASOBI"]);
    expect(youtube("bbbbbbbbbbb")).toEqual(expect.arrayContaining([`youtube original ja ${YORU} (Yoru ni Kakeru)`,
      `youtube hint ja ${YORU} (Yoru ni Kakeru) / YOASOBI`]));
    for (const id of ["ccccccccccc", "ddddddddddd"]) {
      expect(titles(id)).toContain("source original und-Latn Racing Into The Night");
      expect(shown(["original", "app", "latin"], id)).toBe("Racing Into The Night");
    }
  });

  it("a slash side that is one of the channel's credits is the credit, never the title", async () => {
    await open([t("x8VYWazR5mE", { title: "YOASOBI - Racing Into The Night", channel: "Ayase / YOASOBI",
                                   metadata: suggestMetadata("YOASOBI - Racing Into The Night", "Ayase / YOASOBI") })]);
    answers.x8VYWazR5mE = { title: `${YORU} (Yoru ni Kakeru) / YOASOBI`, author: "Ayase / YOASOBI" };
    start();
    await queue!.recheck("youtube:x8VYWazR5mE");
    expect(titles("x8VYWazR5mE").filter((x) => x.startsWith("youtube "))).toEqual(expect.arrayContaining([
      `youtube original ja ${YORU} (Yoru ni Kakeru)`, `youtube hint ja ${YORU} (Yoru ni Kakeru) / YOASOBI`]));
    expect(shown(["original", "app", "latin"], "x8VYWazR5mE")).not.toBe("YOASOBI");
    expect(shown(["original", "app", "latin"], "x8VYWazR5mE")).toBe(`${YORU} (Yoru ni Kakeru)`);
  });

  it("the channel check reads whole words and credits", () => {
    expect(cleanTitle("Kaiser - Ai", "Kaiser", "Kaiser")).toBe("Ai");
    expect(cleanTitle("Gorillaz - Go", "Gorillaz", "Gorillaz")).toBe("Go");
    expect(cleanTitle("Ayase - YOASOBI", "Ayase / YOASOBI", "Ayase / YOASOBI")).toBeUndefined();
    expect(cleanTitle("YOASOBI (Official Audio)", "YOASOBI Official", "YOASOBI Official")).toBeUndefined();
    expect(cleanTitle("Ayase - YOASOBI Official", "Ayase & YOASOBI Official", "Ayase & YOASOBI Official")).toBeUndefined();
    expect(cleanTitle("Mrs. GREEN APPLE (Official Audio)", "Mrs. GREEN APPLE Official", "Mrs. GREEN APPLE Official")).toBeUndefined();
    expect(cleanTitle("King Gnu [Official Audio]", "King Gnu Official", "King Gnu Official")).toBeUndefined();
  });

  it("YouTube's translation is one in any app language", async () => {
    lib.__setNamesSettingsForTest(() => ({ list: ["latin", "original", "app"], appLang: "ja" }));
    await open([kikuo()]);
    start();
    await queue!.recheck("youtube:sDxIrvjSbFg");
    expect(titles("sDxIrvjSbFg")).toEqual(expect.arrayContaining([
      "source translation und-Latn Histrionic (Vocaloid ver.)", "youtube translation und-Latn Histrionic (Vocaloid ver.)"]));
    for (const list of [["latin", "original", "app"], ["latin", "app", "original"]] as NameEntry[][])
      expect(shown(list, "sDxIrvjSbFg", "ja")).toBe(`${BUTAI} (Vocaloid ver.)`);
    lib.storeTrackNames("sDxIrvjSbFg");
    expect(shown(["latin", "original", "app"], "sDxIrvjSbFg", "ja")).toBe(`${BUTAI} (Vocaloid ver.)`);
  });

  it("an unchanged title adds nothing", async () => {
    await open([kikuo({ title: `Kikuo - ${BUTAI} (Vocaloid ver.)`,
                        metadata: { source: "heuristic", cleanTitle: `${BUTAI} (Vocaloid ver.)`, artist: "Kikuo" } })]);
    start();
    const before = lib.songStore().namesOf("song:sDxIrvjSbFg");
    expect(await queue!.recheck("youtube:sDxIrvjSbFg")).toBe(false);
    expect(lib.songStore().namesOf("song:sDxIrvjSbFg")).toEqual(before);
    expect(lib.songStore().checkOf("youtube:sDxIrvjSbFg", NAMES_YOUTUBE)).toMatchObject({ found: true });
  });

  it("the background waits while busy and stops at 1,000 a day", async () => {
    await open([kikuo()]);
    seedCap();
    start();
    queue!.startBackground();
    for (let i = 0; i < 5; i++) await tick();
    expect(asked).toEqual([]);
    queue!.stop();

    lib.closeLibrary();
    rmSync(dbFile());
    await open([kikuo()]);
    busy = true;
    start();
    queue!.startBackground();
    for (let i = 0; i < 20; i++) await tick();
    expect(asked).toEqual([]);
    busy = false;
    expect(await until(() => asked.length === 1)).toBe(true);
  });

  it("every request is logged", async () => {
    await open([kikuo(), t("9bQmwjT-1mw", { title: "I love you - Shanghai Crab - / Nachoneko (cover)", channel: "Nachoneko " }),
                t("cccccccccc0", { addedAt: 0 })]);
    answers.cccccccccc0 = new Error("HTTP 503");
    start();
    queue!.added("sDxIrvjSbFg");
    queue!.startBackground();
    expect(await until(() => asked.length === 3)).toBe(true);
    expect(asked).toEqual(["sDxIrvjSbFg", "cccccccccc0", "9bQmwjT-1mw"]);
    expect(await until(() => requests() === 3)).toBe(true);
    expect(lib.songStore().checkOf("youtube:cccccccccc0", NAMES_YOUTUBE)).toMatchObject({ found: false, fails: 1 });
  });

  it("an added track is asked at once even past the cap", async () => {
    await open([kikuo()]);
    seedCap();
    start();
    queue!.added("sDxIrvjSbFg");
    expect(await until(() => requests() === 1001)).toBe(true);
    expect(asked).toEqual(["sDxIrvjSbFg"]);
  });

  it("the background asks one every 2 s and from the day the cap's oldest request leaves", async () => {
    await open([kikuo(), t("9bQmwjT-1mw", { addedAt: 2 })]);
    const start0 = clock;
    for (let i = 0; i < 1000; i++) lib.songStore().noteRequest(NAMES_YOUTUBE, start0 - DAY + 5000);
    start();
    queue!.startBackground();
    expect(await until(() => asked.length === 2)).toBe(true);
    expect(askedAt[0]).toBeGreaterThanOrEqual(start0 + 5000);
    expect(askedAt[0]).toBeLessThan(start0 + 60_000);
    expect(askedAt[1] - askedAt[0]).toBeGreaterThanOrEqual(2000);
  });

  it("a failure is asked again a day later", async () => {
    await open([kikuo()]);
    answers.sDxIrvjSbFg = [new Error("HTTP 503"), fixture("sDxIrvjSbFg")];
    start();
    queue!.startBackground();
    expect(await until(() => asked.length === 2, 1000)).toBe(true);
    expect(askedAt[1] - askedAt[0]).toBeGreaterThanOrEqual(DAY);
    expect(askedAt[1] - askedAt[0]).toBeLessThan(DAY + 2 * HOUR);
    expect(checkOf("sDxIrvjSbFg")).toMatchObject({ found: true });
  });

  it("a failed copy is not asked after a restart until its day is up", async () => {
    await open([kikuo()]);
    answers.sDxIrvjSbFg = [new Error("HTTP 503"), fixture("sDxIrvjSbFg")];
    start();
    queue!.startBackground();
    expect(await until(() => asked.length === 1, 1000)).toBe(true);
    queue!.stop();
    start();
    queue!.startBackground();
    expect(await until(() => asked.length === 2, 1000)).toBe(true);
    expect(askedAt[1] - askedAt[0]).toBeGreaterThanOrEqual(DAY);
    expect(checkOf("sDxIrvjSbFg")).toMatchObject({ found: true });
  });

  it("a video with no title is asked again after 30 days", async () => {
    await open([t("aaaaaaaaaaa"), t("bbbbbbbbbbb")]);
    lib.songStore().noteCheck("youtube:aaaaaaaaaaa", NAMES_YOUTUBE, false, clock - 31 * DAY);
    lib.songStore().noteCheck("youtube:bbbbbbbbbbb", NAMES_YOUTUBE, false, clock - 29 * DAY);
    answers = { aaaaaaaaaaa: null, bbbbbbbbbbb: null };
    start();
    queue!.startBackground();
    expect(await until(() => asked.length === 1)).toBe(true);
    for (let i = 0; i < 5; i++) await tick();
    expect(asked).toEqual(["aaaaaaaaaaa"]);
  });

  it("three empty answers in a row rest the background and are noted as failures", async () => {
    const ids = ["n1", "a1", "n2", "n3", "n4", "a2"].map((x) => x.padEnd(11, "0"));
    await open(ids.map((id, i) => t(id, { addedAt: i })));
    answers = Object.fromEntries(ids.map((id) => [id, id.startsWith("n") ? null : { title: `${id} other`, author: "C" }]));
    start();
    queue!.startBackground();
    expect(await until(() => asked.length === 6)).toBe(true);
    expect(asked).toEqual(ids);
    expect(checkOf(ids[0])).toMatchObject({ found: false });
    for (const id of ids.slice(2, 5)) expect(checkOf(id)).toMatchObject({ found: false, fails: 1 });
    expect(askedAt[5] - askedAt[4]).toBeGreaterThanOrEqual(HOUR);
  });

  it("only a YouTube track is asked", async () => {
    await open([t("local-1", { title: "song" }), t("x1", { source: "plugin.example" })]);
    start();
    queue!.added("local-1");
    queue!.added("x1");
    expect(await queue!.recheck("plugin.example:x1")).toBe(false);
    await tick();
    expect(asked).toEqual([]);
  });
});

const GUNJOU = "\u7fa4\u9752";
const GUNJOU_KANA = "\u3050\u3093\u3058\u3087\u3046";
const YOASOBI_KANA = "\u30e8\u30a2\u30bd\u30d3";
const CRAB = "\u6211\u611b\u4f60";
const YONEZU = "\u7c73\u6d25\u7384\u5e2b";
const KANDEN = "\u611f\u96fb";
const HELPER = builtHelper();
const tagged = (id: string, title: string, channel: string, extra: Partial<LibraryTrack> = {}) =>
  t(id, { title, channel, metadata: { source: "heuristic", cleanTitle: title, artist: channel }, ...extra });

(HELPER ? describe : describe.skip)("readings", () => {
  const real = new Readings({ level: () => "smooth", mecab: () => HELPER, load: () => ({ readItem }), log: () => {} });
  afterAll(() => real.stop());
  let reads: ReadItem[][] = [], holds = 0, releases = 0;
  let reading: ReadingQueue | null = null;
  const reader = (): Reader => ({
    read: async (items) => {
      reads.push(items);
      await tick();
      return real.read(items);
    },
    hold: () => { holds++; }, release: () => { releases++; },
  });
  const startReading = (r: Reader = reader(), library: ReadingsLibrary = lib.readingsLibrary) => {
    reading = new ReadingQueue({
      library, reader: r, busy: () => busy, now: () => clock,
      sleep: async (ms) => { clock += ms; await tick(); }, log: () => {},
    });
    lib.onSongNamesChanged((song) => reading?.want(song));
    return reading;
  };
  const idle = () => answered(() => !reading!.running());
  const shownOf = (id: string, list: NameEntry[]) => lib.libraryNames()!.shown(lib.trackById(id)!, { list, appLang: "en" });
  const found = (needle: string) => lib.queryLibrary("title", true, needle).split("\n").filter(Boolean);
  const generated = (id: string) => lib.songStore().namesOf(`song:${id}`).filter((n) => n.origin === "generated")
    .map((n) => `${n.field} ${n.role || "-"} ${n.lang} ${n.value}`).sort();

  const name = (song: string, n: Partial<StoredName> & Pick<StoredName, "field" | "value">) =>
    lib.landNames(`song:${song}`, [{ lang: "ja", origin: "youtube", role: "original", copy: `youtube:${song}`, at: clock, ...n }]);

  beforeEach(() => { reads = []; holds = 0; releases = 0; });
  afterEach(() => { lib.onSongNamesChanged(null); lib.onLibraryShown(null); reading?.stop(); reading = null; });

  it("a new Japanese song is found by its romaji", async () => {
    await open([]);
    startReading().startBackground();
    await idle();
    const { downloaded: _d, addedAt: _a, ...add } = tagged("gunjou00001", GUNJOU, YOASOBI_KANA);
    lib.addTrack(add);
    lib.flushDelta();
    await idle();
    expect(generated("gunjou00001")).toEqual(expect.arrayContaining([`title - ja-Latn Gunjou`, `title reading ja-Hira ${GUNJOU_KANA}`]));
    expect(found("gunjo")).toEqual(["gunjou00001"]);
    expect(found("gunjou")).toEqual(["gunjou00001"]);
    expect(found(GUNJOU_KANA)).toEqual(["gunjou00001"]);
  });

  it("pinyin is found joined", async () => {
    await open([tagged("crab0000001", CRAB, "C")]);
    lib.storeRecordingNames("youtube:crab0000001", { song: [], artists: [], workLanguage: "zho" });
    startReading().startBackground();
    await idle();
    expect(generated("crab0000001")).toContain("title - zh-Latn-pinyin Wo Ai Ni");
    expect(found("woaini")).toEqual(["crab0000001"]);
  });

  it("generated names show only when Latin ranks above Original", async () => {
    await open([tagged("gunjou00001", GUNJOU, YOASOBI_KANA)]);
    const rows: string[] = [];
    lib.__setNamesSettingsForTest(() => ({ list: ["latin", "original", "app"], appLang: "en" }));
    lib.onLibraryShown((r) => rows.push(...r.map((x) => `${x.id} ${x.shownTitle}`)));
    startReading().startBackground();
    await idle();
    lib.libraryNames()!.flush();
    expect(shownOf("gunjou00001", ["original", "app", "latin"]).title).toBe(GUNJOU);
    expect(shownOf("gunjou00001", ["app", "original", "latin"]).title).toBe(GUNJOU);
    expect(shownOf("gunjou00001", ["latin", "original", "app"]).title).toBe("Gunjou");
    expect(rows).toEqual(["gunjou00001 Gunjou"]);
    expect(lib.libraryNames()!.real(lib.trackById("gunjou00001")!, { list: ["latin", "original", "app"], appLang: "en" }).title)
      .toBeUndefined();
  });

  it("a real Latin name that lands later wins and replaces nothing", async () => {
    await open([tagged("gunjou00001", GUNJOU, YOASOBI_KANA)]);
    startReading().startBackground();
    await idle();
    lib.landNames("song:gunjou00001", [{ field: "title", value: "Ultramarine", lang: "en", origin: "mb", role: "", copy: "", at: 5 }]);
    await idle();
    expect(shownOf("gunjou00001", ["latin", "original", "app"]).title).toBe("Ultramarine");
    expect(generated("gunjou00001")).toContain("title - ja-Latn Gunjou");
    expect(reads).toHaveLength(1);
  });

  it("the shown original is read: a catalogue's beside an uploader's \"producer / English title\", read again once it lands", async () => {
    const PROOF = "Proof Geometric Construction Can Solve All Love Affairs";
    const uploaded = `\u5bb6\u306e\u88cf\u3067\u30de\u30f3\u30dc\u30a6\u304c\u6b7b\u3093\u3067\u308bP / ${PROOF}`;
    const NATIVE = "\u8272\u604b\u6c99\u6c70\u306f\u5168\u3066\u4f5c\u56f3\u3067\u89e3\u6c7a\u53ef\u80fd\u3067\u3042\u308b\u3053\u3068\u306e\u8a3c\u660e";
    await open([tagged("proof000001", "\u5bb6\u306e\u88cf\u3067\u30de\u30f3\u30dc\u30a6\u304c\u6b7b\u3093\u3067\u308b", "manbo-p")]);
    name("proof000001", { field: "title", value: uploaded });
    startReading().startBackground();
    await idle();
    const latin = () => shownOf("proof000001", ["latin", "original", "app"]).title;
    expect(latin()).toMatch(/^Ie no Ura/);
    lib.landNames("song:proof000001", [
      { field: "title", value: NATIVE, lang: "ja", origin: "mb", role: "original", copy: "youtube:proof000001", at: 1 },
      { field: "title", value: PROOF, lang: "en", origin: "mb", role: "translation", copy: "youtube:proof000001", at: 1 }]);
    await idle();
    expect(shownOf("proof000001", ["original", "latin", "app"]).title).toBe(NATIVE);
    expect(latin()).toMatch(/^Irokoi.*Sakuzu.*Shoumei$/i);
    expect(shownOf("proof000001", ["latin", "app", "original"]).title).toMatch(/^Irokoi/);
    expect(shownOf("proof000001", ["app", "latin", "original"]).title).toBe(PROOF);
    expect(reads.flat().map((i) => i.text)).toEqual(expect.arrayContaining([uploaded, NATIVE]));
  });

  it("an undecided Han-only name gets no reading, and is read once YouTube hears its language", async () => {
    await open([tagged("crab0000001", CRAB, "C")]);
    startReading().startBackground();
    await idle();
    expect(reads).toEqual([]);
    expect(generated("crab0000001")).toEqual([]);
    lib.storeSpeechLanguage("crab0000001", "zh");
    await idle();
    expect(generated("crab0000001")).toContain("title - zh-Latn-pinyin Wo Ai Ni");
  });

  it("an artist whose lookup gives a romanised name is not read, and shows that name", async () => {
    const mb = mbArtistOf(JSON.parse(readFileSync(join(__dirname, "../songs/fixtures/mb-artist-09d4a85c.json"), "utf8")))!;
    const yonezu = { ...mb, aliases: mb.aliases.filter((a) => a.locale !== "en") };
    await open([tagged("kanden00001", KANDEN, YONEZU)]);
    lib.storeSpeechLanguage("kanden00001", "ja");
    startReading();
    reading!.startBackground();
    await idle();
    expect(generated("kanden00001")).toEqual(expect.arrayContaining(["artist - ja-Latn Yonetsu Genshi"]));
    const { owner, names } = artistLookupNames(yonezu, 9);
    lib.storeArtistNames([[owner, names]]);
    await idle();
    const latin = shownOf("kanden00001", ["latin", "original", "app"]);
    expect(latin.artist).toBe("Yonezu Kenshi");
    expect(latin.title).toBe("Kanden");
    expect(shownOf("kanden00001", ["original", "app", "latin"]).artist).toBe(YONEZU);
  });

  it("an artist with a romanised name is never read", async () => {
    const mb = mbArtistOf(JSON.parse(readFileSync(join(__dirname, "../songs/fixtures/mb-artist-09d4a85c.json"), "utf8")))!;
    const yonezu = { ...mb, aliases: mb.aliases.filter((a) => a.locale !== "en") };
    await open([tagged("kanden00001", KANDEN, YONEZU)]);
    lib.storeSpeechLanguage("kanden00001", "ja");
    const { owner, names } = artistLookupNames(yonezu, 9);
    lib.storeArtistNames([[owner, names]]);
    startReading().startBackground();
    await idle();
    expect(reads.flat().map((i) => i.text)).toEqual([KANDEN]);
    expect(generated("kanden00001").filter((n) => n.startsWith("artist"))).toEqual([]);
  });

  it("the background reads in batches and waits while busy", async () => {
    await open(Array.from({ length: 120 }, (_, i) => tagged(`kana${String(i).padStart(7, "0")}`, `${GUNJOU_KANA}${i}`, "C")));
    busy = true;
    startReading().startBackground();
    for (let i = 0; i < 20; i++) await tick();
    expect(reads).toEqual([]);
    busy = false;
    await idle();
    expect(reads.map((b) => b.length)).toEqual([50, 50, 20]);
    expect([holds, releases]).toEqual([1, 1]);
  });

  it("the playing song is read at once while the background waits; another song waits", async () => {
    await open([tagged("play0000001", "x", "C"), tagged("other000001", "y", "C"),
                ...Array.from({ length: 120 }, (_, i) => tagged(`kana${String(i).padStart(7, "0")}`, `${GUNJOU_KANA}${i}`, "C"))]);
    busy = true;
    startReading().startBackground();
    lib.onSongNamesChanged((song) => reading?.want(song, song === "song:play0000001"));
    for (let i = 0; i < 20; i++) await tick();
    expect(reads).toEqual([]);
    const wall = Date.now();
    name("other000001", { field: "title", value: YORU, copy: "youtube:other000001" });
    name("play0000001", { field: "title", value: YORU, copy: "youtube:play0000001" });
    expect(await answered(() => generated("play0000001").length > 0, 2000)).toBe(true);
    expect(Date.now() - wall).toBeLessThan(2000);
    expect(reads).toHaveLength(1);
    expect(reads[0].map((x) => x.text)).toEqual([YORU]);
    expect(generated("play0000001")).toContain("title - ja-Latn Yoru ni Kakeru");
    expect(generated("other000001")).toEqual([]);
    busy = false;
    await idle();
    expect(generated("other000001")).toContain("title - ja-Latn Yoru ni Kakeru");
  });

  it("one helper serves a whole run under low memory", async () => {
    await open(Array.from({ length: 120 }, (_, i) => tagged(`kana${String(i).padStart(7, "0")}`, `${GUNJOU_KANA}${i}`, "C")));
    const helper = fakeHelper();
    const readings = new Readings({ level: () => "low", mecab: () => ({ bin: "melo-mecab", dictDir: "/dic" }),
                                    spawnHelper: helper.spawn, log: () => {} });
    startReading(readings).startBackground();
    await idle();
    expect(helper.made).toHaveLength(1);
    expect(readings.warm()).toBe(false);
  });

  it("no reader loads for a library of Latin names", async () => {
    await open(Array.from({ length: 50 }, (_, i) => tagged(`latin${String(i).padStart(6, "0")}`, `Song ${i}`, "Band")));
    let loaded = 0;
    const readings = new Readings({ level: () => "smooth", mecab: () => undefined, load: () => { loaded++; throw new Error("no"); },
                                    log: () => {} });
    const counting: Reader = { read: (i) => readings.read(i), hold: () => { holds++; readings.hold(); },
                               release: () => { releases++; readings.release(); } };
    startReading(counting).startBackground();
    await idle();
    expect(loaded).toBe(0);
    expect([holds, releases]).toEqual([0, 0]);
  });

  it("the worker is let go while the app is busy between batches", async () => {
    await open(Array.from({ length: 120 }, (_, i) => tagged(`kana${String(i).padStart(7, "0")}`, `${GUNJOU_KANA}${i}`, "C")));
    const r = reader();
    startReading({ ...r, read: (items) => { busy ||= !reads.length; return r.read(items); } }).startBackground();
    expect(await answered(() => reads.length === 1 && releases === 1)).toBe(true);
    for (let i = 0; i < 20; i++) await tick();
    expect([reads.length, holds, releases]).toEqual([1, 1, 1]);
    busy = false;
    await idle();
    expect(reads.map((b) => b.length)).toEqual([50, 50, 20]);
    expect([holds, releases]).toEqual([2, 2]);
  });

  it("a new original name from another copy replaces the old reading", async () => {
    await open([tagged("gunjou00001", GUNJOU, YOASOBI_KANA)]);
    startReading().startBackground();
    await idle();
    expect(generated("gunjou00001")).toContain("title - ja-Latn Gunjou");
    name("gunjou00001", { field: "title", value: YORU, copy: "youtube:other000001" });
    await idle();
    const titles = generated("gunjou00001").filter((n) => n.startsWith("title"));
    expect(titles).toContain("title - ja-Latn Yoru ni Kakeru");
    expect(titles.filter((n) => n.includes("Gunjou") || n.includes(GUNJOU_KANA))).toEqual([]);
  });

  it("a title reading stays when only the artist reading goes stale", async () => {
    await open([tagged("kanden00001", KANDEN, YONEZU)]);
    lib.storeSpeechLanguage("kanden00001", "ja");
    startReading().startBackground();
    await idle();
    expect(generated("kanden00001")).toEqual(expect.arrayContaining(["artist - ja-Latn Yonetsu Genshi", "title - ja-Latn Kanden"]));
    name("kanden00001", { field: "artist", value: YOASOBI_KANA, copy: "youtube:other000001" });
    await idle();
    const after = generated("kanden00001");
    expect(after).toContain("title - ja-Latn Kanden");
    expect(after).toContain("artist - ja-Latn Yoasobi");
    expect(after.filter((n) => n.includes("Yonetsu"))).toEqual([]);
    expect(reads.slice(1).flat().map((i) => i.text)).toEqual([YOASOBI_KANA]);
  });

  it("a reading older than its name is made again", async () => {
    await open([tagged("gunjou00001", GUNJOU, YOASOBI_KANA)]);
    name("gunjou00001", { field: "title", value: "Old", lang: "ja-Latn", origin: "generated", role: "", at: 1 });
    startReading().startBackground();
    await idle();
    const titles = generated("gunjou00001").filter((n) => n.startsWith("title"));
    expect(titles).toContain("title - ja-Latn Gunjou");
    expect(titles).not.toContain("title - ja-Latn Old");
  });

  it("an undecided Han name keeps the readings it has", async () => {
    await open([tagged("crab0000001", CRAB, "C")]);
    name("crab0000001", { field: "title", value: "Wo Ai Ni", lang: "zh-Latn-pinyin", origin: "generated", role: "" });
    startReading().startBackground();
    await idle();
    expect(reads).toEqual([]);
    expect(generated("crab0000001")).toEqual(["title - zh-Latn-pinyin Wo Ai Ni"]);
  });

  it("a failed read is asked again after a back-off, not given up for the session", async () => {
    await open([tagged("gunjou00001", GUNJOU, YOASOBI_KANA)]);
    const r = reader(), at: number[] = [];
    let fail = true;
    startReading({ ...r, read: async (items) => {
      at.push(clock);
      if (fail) { fail = false; reads.push(items); return undefined; }
      return r.read(items);
    } }).startBackground();
    await idle();
    expect(reads).toHaveLength(2);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(600_000);
    expect(generated("gunjou00001")).toContain("title - ja-Latn Gunjou");
  });

  it("a song's names changing reads only that song, and a language heard again changes nothing", async () => {
    await open([tagged("crab0000001", CRAB, "C"), tagged("latin000001", "Song", "Band")]);
    let full = 0, changes = 0;
    const counting: ReadingsLibrary = { ...lib.readingsLibrary, tracks: () => { full++; return lib.readingsLibrary.tracks(); } };
    startReading(reader(), counting).startBackground();
    lib.onSongNamesChanged((song) => { changes++; reading?.want(song); });
    await idle();
    lib.storeSpeechLanguage("crab0000001", "zh");
    await idle();
    expect(generated("crab0000001")).toContain("title - zh-Latn-pinyin Wo Ai Ni");
    const before = changes;
    lib.storeSpeechLanguage("crab0000001", "zh");
    await idle();
    expect([full, changes - before]).toEqual([1, 0]);
  });

  it("generated names change no row when Original ranks above Latin", async () => {
    await open([tagged("gunjou00001", GUNJOU, YOASOBI_KANA)]);
    const rows: string[] = [];
    lib.__setNamesSettingsForTest(() => ({ list: ["original", "latin", "app"], appLang: "en" }));
    lib.onLibraryShown((r) => rows.push(...r.map((x) => `${x.id} ${x.shownTitle}`)));
    startReading().startBackground();
    await idle();
    lib.libraryNames()!.flush();
    expect(generated("gunjou00001")).toContain("title - ja-Latn Gunjou");
    expect(rows).toEqual([]);
  });

  it("names landing from YouTube or MusicBrainz on a Han song read it", async () => {
    await open([tagged("crab0000001", CRAB, "C"), tagged("kanden00001", KANDEN, "C")]);
    startReading().startBackground();
    await idle();
    expect(reads).toEqual([]);
    name("kanden00001", { field: "artist", value: YOASOBI_KANA, role: "hint" });
    name("crab0000001", { field: "title", value: CRAB, lang: "zh", origin: "mb", role: "", copy: "" });
    await idle();
    expect(generated("kanden00001")).toContain("title - ja-Latn Kanden");
    expect(generated("crab0000001")).toContain("title - zh-Latn-pinyin Wo Ai Ni");
  });

  const IDOL = "\u30a2\u30a4\u30c9\u30eb";
  const IDOL_KANA = "\u3042\u3044\u3069\u308b";
  const IDOL_RAW = `YOASOBI\u300c${IDOL}\u300d Official Music Video`;
  const latinOf = (id: string) => generated(id).filter((n) => n.startsWith("title - "));

  it("a song added with only its upload title reads its cleaned title, never the raw one (ZRtdQ81jPUQ)", async () => {
    await open([t("ZRtdQ81jPUQ", { title: IDOL_RAW, channel: "YOASOBI" })]);
    startReading().startBackground();
    await idle();
    expect(latinOf("ZRtdQ81jPUQ")).toEqual(["title - ja-Latn Aidoru"]);
    expect(reads.flat().map((i) => i.text)).toEqual([IDOL]);
    lib.landNames("song:ZRtdQ81jPUQ", [
      { field: "title", value: IDOL, lang: "ja", origin: "mb", role: "original", copy: "youtube:ZRtdQ81jPUQ", at: 0 },
      { field: "title", value: "Idol", lang: "en", origin: "mb", role: "translation", copy: "youtube:ZRtdQ81jPUQ", at: 0 }]);
    await idle();
    expect(latinOf("ZRtdQ81jPUQ")).toEqual(["title - ja-Latn Aidoru"]);
    expect(shownOf("ZRtdQ81jPUQ", ["latin", "original", "app"]).title).toBe("Aidoru");
  });

  it("a reading made from the raw upload title as the originals landed is made again from them (ZRtdQ81jPUQ)", async () => {
    await open([t("ZRtdQ81jPUQ", { title: IDOL_RAW, channel: "YOASOBI" })]);
    lib.landNames("song:ZRtdQ81jPUQ", [
      { field: "title", value: IDOL, lang: "ja", origin: "mb", role: "original", copy: "youtube:ZRtdQ81jPUQ", at: 0 },
      { field: "title", value: IDOL, lang: "ja", origin: "ytm", role: "original", copy: "youtube:ZRtdQ81jPUQ", at: 0 }]);
    lib.landNames("song:ZRtdQ81jPUQ", [
      { field: "title", value: `YOASOBI\u300c${IDOL_KANA}\u300d Official Music Video`, lang: "ja-Hira", origin: "generated", role: "reading",
        copy: "youtube:ZRtdQ81jPUQ", at: Date.now() + 60_000 },
      { field: "title", value: "YOASOBI \"Aidoru \"Official Music Video", lang: "ja-Latn", origin: "generated", role: "",
        copy: "youtube:ZRtdQ81jPUQ", at: Date.now() + 60_000 }]);
    startReading().startBackground();
    await idle();
    expect(generated("ZRtdQ81jPUQ")).toEqual([`title - ja-Latn Aidoru`, `title reading ja-Hira ${IDOL_KANA}`]);
  });

  it("a song whose original comes from YouTube Music reads that original (x8VYWazR5mE)", async () => {
    await open([t("x8VYWazR5mE", { title: `YOASOBI\u300c${YORU}\u300d Official Music Video`, channel: "YOASOBI" })]);
    lib.landNames("song:x8VYWazR5mE", [
      { field: "title", value: YORU, lang: "ja", origin: "ytm", role: "original", copy: "youtube:x8VYWazR5mE", at: clock },
      { field: "artist", value: "YOASOBI", lang: "und-Latn", origin: "ytm", role: "original", copy: "youtube:x8VYWazR5mE", at: clock }]);
    startReading().startBackground();
    await idle();
    expect(latinOf("x8VYWazR5mE")).toEqual(["title - ja-Latn Yoru ni Kakeru"]);
    expect(generated("x8VYWazR5mE").filter((n) => n.startsWith("artist"))).toEqual([]);
  });

  it("an upload title that is only the channel's name gives no reading", async () => {
    await open([t("chan0000001", { title: YOASOBI_KANA, channel: YOASOBI_KANA })]);
    startReading().startBackground();
    await idle();
    expect(latinOf("chan0000001")).toEqual([]);
  });
});
