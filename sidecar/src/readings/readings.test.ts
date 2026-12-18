import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { pinyin } from "pinyin-pro";
import { pick, pickReal } from "../names/choose";
import { artistLookupNames } from "../names/sources";
import type { NameField, NameOrigin, NameRole, StoredName } from "../names/model";
import fixture from "./fixtures/names-ja.json";
import { hanLanguage, hanReadable, needsReading, readingNames, Readings, readLangOf, type MemoryLevel } from "./readings";
import ipadic from "./fixtures/ipadic-readings.json";
import { builtHelper, fakeHelper } from "./mecab-testing";
import { readItem, type ReadItem, type Reading } from "./other";
import zhKo from "./fixtures/names-zh-ko.json";

const YORU = "\u591c\u306b\u99c6\u3051\u308b";
const GUNJOU = "\u7fa4\u9752";
const BUTAI = "\u821e\u53f0\u6027\u30ca\u30cb\u30ab";
const IIKO = "\u30a4\u30a4\u30b3\u3068\u5996\u72d0";
const WO_AI_NI = "\u6211\u611b\u4f60";
const SHANGHAI = "\u4e0a\u6d77\u87f9";
const CRAB = "\u6211\u611b\u4f60-\u4e0a\u6d77\u87f9-";
const AI = "\u611b";
const ZEMFIRA = "\u0417\u0435\u043c\u0444\u0438\u0440\u0430";
const IU = "\uc544\uc774\uc720";
const AYASE = "\u3042\u3084\u305b";
const KIKUO = "\u304d\u304f\u304a";

const HELPER = builtHelper();
const withMecab = HELPER ? describe : describe.skip;
let mecab: Readings;
beforeAll(() => { mecab = new Readings({ level: () => "smooth", mecab: () => HELPER, log: () => {} }); });
afterAll(() => { mecab.stop(); });
const read = async (text: string, lang: ReadItem["lang"]): Promise<Reading | null> =>
  lang === "ja" ? (await mecab.read([{ text, lang }]))?.[0] ?? null : readItem({ text, lang });

function name(value: string, lang: string, origin: NameOrigin, role: NameRole = "", field: NameField = "title",
              copy = ""): StoredName {
  return { field, value, lang, origin, role, copy, at: 1 };
}

const FAKE_WORDS = { [GUNJOU]: "\u30b0\u30f3\u30b8\u30e7\u30a6", [YORU]: "\u30e8\u30eb" };
function readings(level: () => MemoryLevel) {
  const load = vi.fn(() => ({ readItem }));
  const helper = fakeHelper(FAKE_WORDS);
  const r = new Readings({ level, mecab: () => ({ bin: "melo-mecab", dictDir: "/dic" }), load,
                           spawnHelper: helper.spawn, log: () => {} });
  return { r, load, helpers: helper.made };
}

afterEach(() => { vi.useRealTimers(); });

withMecab("readings in Japanese", () => {
  it("Japanese titles read in romaji", async () => {
    expect(await read(YORU, "ja")).toEqual({ kana: "\u3088\u308b\u306b\u304b\u3051\u308b", latin: "Yoru ni Kakeru" });
    expect((await read(GUNJOU, "ja"))?.latin).toBe("Gunjou");
    expect((await read(BUTAI, "ja"))?.latin).toBe("Butaisei Nanika");
  });

  it("katakana words joined by a middle dot read word by word", async () => {
    expect((await read("\u30c0\u30d5\u30c8\u30fb\u30d1\u30f3\u30af", "ja"))?.latin).toBe("Dafuto Panku");
    expect((await read("\u30b6\u30fb\u30a6\u30a3\u30fc\u30af\u30a8\u30f3\u30c9", "ja"))?.latin).toBe("Za Wiikuendo");
  });

  it("a small kana MeCab splits a word at reads with the word before", async () => {
    expect((await read("うっせぇわ", "ja"))?.latin).toBe("Usseewa");
  });

  it("corner brackets read as quotes around their words", async () => {
    expect((await read("「アイドル」", "ja"))?.latin).toBe("\"Aidoru\"");
    expect((await read("『群青』と夜", "ja"))?.latin).toBe("\"Gunjou\" to Yoru");
  });

  it("a name with an unread kanji gets no reading", async () => {
    expect(await read(IIKO, "ja")).toBeNull();
  });

  it("each run between spaces reads on its own", async () => {
    expect((await read("\u85e4\u4e95 \u98a8", "ja"))?.latin).toBe("Fujii Kaze");
    expect((await read("\u85e4\u4e95  \u98a8", "ja"))?.kana).toBe("\u3075\u3058\u3044  \u304b\u305c");
  });

  it("162 names read as kuromoji read them", async () => {
    const got = await mecab.read(ipadic.map((n) => ({ text: n.text, lang: "ja" as const })));
    expect(got).toEqual(ipadic.map((n) => n.reading));
  });

  it("the fixture reads at least the bar per kind", async () => {
    const loose = (s?: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const rate = async (kind: "titles" | "artists") => {
      let exact = 0, letters = 0;
      for (const { text, latin } of fixture[kind]) {
        const got = (await read(text, "ja"))?.latin;
        if (got === latin) exact++;
        if (loose(got) === loose(latin)) letters++;
      }
      return { exact: exact / fixture[kind].length, letters: letters / fixture[kind].length };
    };
    const titles = await rate("titles"), artists = await rate("artists");
    expect(titles.exact).toBeGreaterThanOrEqual(0.75);
    expect(titles.letters).toBeGreaterThanOrEqual(0.88);
    expect(artists.exact).toBeGreaterThanOrEqual(0.55);
    expect(artists.letters).toBeGreaterThanOrEqual(0.7);
  });
});

describe("readings", () => {
  it("Chinese reads in pinyin", async () => {
    expect(await read(WO_AI_NI, "zh")).toEqual({ latin: "Wo Ai Ni" });
    expect(await read(SHANGHAI, "zh")).toEqual({ latin: "Shang Hai Xie" });
    expect(await read(CRAB, "zh")).toEqual({ latin: "Wo Ai Ni-Shang Hai Xie-" });
  });

  it("other scripts read in Latin", async () => {
    expect(await read(ZEMFIRA, "other")).toEqual({ latin: "Zemfira" });
    expect(await read(IU, "ko")).toEqual({ latin: "Aiyu" });
    expect(await read(`${IU} ${AI}`, "ko")).toBeNull();
  });
});

describe("hanLanguage", () => {
  const song = (o: Partial<Parameters<typeof hanLanguage>[0]>) => ({ names: [], artistNames: [], channel: "", ...o });

  it("Han takes its language from the song", () => {
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source")],
                              artistNames: [name(AYASE, "ja", "ytm", "", "artist")], channel: "YOASOBI" }))).toBe("ja");
    expect(hanLanguage(song({ names: [name(CRAB, "zh-Hani", "source"), name("Wo Ai Ni", "zh-Latn-pinyin", "split")],
                              channel: "Nachoneko" }))).toBe("zh");
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source")], workLanguage: "jpn" }))).toBe("ja");
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source")], workLanguage: ["mul", "zho"] }))).toBe("zh");
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source"), name(IU, "ko", "source", "", "artist")] })))
      .toBeNull();
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source")], channel: IU }))).toBeNull();
  });

  it("a declared language, a proven reading and the uploader's title count; a script guess does not", () => {
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source"), name(GUNJOU, "ja", "mb")] }))).toBe("ja");
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source"), name(`${GUNJOU} ${KIKUO}`, "ja", "youtube", "original")] })))
      .toBe("ja");
    expect(hanLanguage(song({ names: [name(WO_AI_NI, "zh-Hani", "split"), name("Wo Ai Ni", "zh-Latn-pinyin", "split")] })))
      .toBe("zh");
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hant", "mb")] }))).toBe("zh");
  });

  it("a translation, or the hl YouTube Music was asked in for Han, says nothing of the song", () => {
    const MONME = "\u5301";
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source"), name(GUNJOU, "ja", "source", "translation")] })))
      .toBeNull();
    expect(hanLanguage(song({ names: [name(MONME, "zh-Hant", "ytm", "original")] }))).toBe("ja");
  });

  it("YouTube Music's tag on Han is the app language or melo's guess, never the song's", () => {
    expect(hanLanguage(song({ names: [name(WO_AI_NI, "zh-Hani", "source"), name(WO_AI_NI, "ja", "ytm", "original"),
                                      name(SHANGHAI, "ja", "ytm", "")],
                              artistNames: [name("Nachoneko", "und-Latn", "ytm", "original", "artist")] }))).toBeNull();
  });

  it("the work's language comes first, and a hint or a translation is no kana evidence", () => {
    const NATSUKI = "\u7518\u57ce\u306a\u3064\u304d";
    const alias = name(NATSUKI, "ja", "mb", "hint", "artist");
    expect(hanLanguage(song({ names: [name(CRAB, "zh-Hani", "source")], artistNames: [alias], workLanguage: "zho" })))
      .toBe("zh");
    expect(hanLanguage(song({ names: [name(CRAB, "zh-Hani", "source")], artistNames: [alias] }))).toBeNull();
    expect(hanLanguage(song({ names: [name(CRAB, "zh-Hani", "source"), name(KIKUO, "ja", "ytm", "translation")] })))
      .toBeNull();
    expect(hanLanguage(song({ names: [name(GUNJOU, "zh-Hani", "source"), name(`${GUNJOU} ${KIKUO}`, "ja", "source", "hint")] })))
      .toBe("ja");
  });

  it("a one-syllable pinyin reading is decided by the song", () => {
    const names = [name(AI, "zh-Hani", "split"), name("Ai", "zh-Latn-pinyin", "split")];
    expect(hanLanguage(song({ names, artistNames: [name(KIKUO, "ja", "mb", "original", "artist")] }))).toBe("ja");
    expect(hanLanguage(song({ names, workLanguage: "jpn" }))).toBe("ja");
  });

  it("the language YouTube heard decides; nothing at all leaves the name unread, whatever the app's language", () => {
    const KANDEN = "\u611f\u96fb", YONEZU = "\u7c73\u6d25\u7384\u5e2b";
    const names = [name(KANDEN, "zh-Hani", "source", "original")];
    const artistNames = [name(YONEZU, "zh-Hani", "source", "hint", "artist")];
    expect(hanLanguage(song({ names, artistNames, speechLanguage: "ja" }))).toBe("ja");
    expect(hanLanguage(song({ names, artistNames, speechLanguage: ["zh-Hant"] }))).toBe("zh");
    expect(hanLanguage(song({ names, artistNames, speechLanguage: "en" }))).toBeNull();
    expect(hanLanguage(song({ names, artistNames, speechLanguage: "id" }))).toBeNull();
    expect(hanLanguage(song({ names, artistNames, speechLanguage: ["ja", "zh"] }))).toBeNull();
    expect(hanLanguage(song({ names: [...names, name("\u30ec\u30e2\u30f3", "ja", "source", "original")], artistNames, speechLanguage: "zh" }))).toBe("ja");
    for (const app of ["ja", "en"]) {
      const asked = [...names, name(KANDEN, app, "ytm", "original"), name(KANDEN, app, "ytm", "")];
      const lang = hanLanguage(song({ names: asked, artistNames }));
      expect(lang).toBeNull();
      expect(readLangOf(KANDEN, lang)).toBeNull();
    }
  });

  it("a character only Japanese writes this way is Japanese", () => {
    expect(hanLanguage(song({ names: [name("\u9ed2\u732b", "zh-Hani", "source")] }))).toBe("ja");
    expect(hanLanguage(song({ names: [name("\u6c17\u5206", "zh-Hani", "source")] }))).toBe("ja");
    expect(hanLanguage(song({ names: [name("\u6d5c", "zh-Hani", "source")] }))).toBeNull();
    expect(hanLanguage(song({ names: [name("\u59eb", "zh-Hani", "source")] }))).toBeNull();
    expect(hanLanguage(song({ names: [name("\u9ed1\u8c93", "zh-Hani", "source")] }))).toBeNull();
    expect(hanLanguage(song({ names: [name("\u9ed1\u732b", "zh-Hani", "source")] }))).toBeNull();
  });

  it("a Han character pinyin cannot read is Japanese", () => {
    expect(hanLanguage(song({ names: [name("\u5301", "zh-Hani", "source")] }))).toBe("ja");
  });

  it("the character tables agree with pinyin-pro", () => {
    const wrong: string[] = [];
    for (let c = 0x2e80; c <= 0x323af; c++) {
      const ch = String.fromCodePoint(c);
      if (!/\p{sc=Han}/u.test(ch)) continue;
      const p = pinyin(ch, { toneType: "none", type: "array" })[0];
      if (hanReadable(ch) !== (!!p && p !== ch)) wrong.push(c.toString(16));
    }
    expect(wrong).toEqual([]);
  }, 30_000);
});

describe("generated names", () => {
  it("a reading is its name's copy's, tagged by language", () => {
    const of = name(GUNJOU, "ja", "ytm", "original", "title", "youtube:abc");
    expect(readingNames(of, { kana: "\u3050\u3093\u3058\u3087\u3046", latin: "Gunjou" }, "ja", 5)).toEqual([
      { field: "title", value: "\u3050\u3093\u3058\u3087\u3046", lang: "ja-Hira", origin: "generated", role: "reading", copy: "youtube:abc", at: 5 },
      { field: "title", value: "Gunjou", lang: "ja-Latn", origin: "generated", role: "", copy: "youtube:abc", at: 5 },
    ]);
    const crab = name(CRAB, "zh-Hani", "source", "hint", "title", "youtube:x");
    expect(readingNames(crab, { latin: "Wo Ai Ni" }, "zh", 5)[0]).toMatchObject({ lang: "zh-Latn-pinyin", copy: "youtube:x" });
    const z = name(ZEMFIRA, "und-Cyrl", "ytm", "", "artist", "youtube:z");
    expect(readingNames(z, { latin: "Zemfira" }, "other", 5)[0]).toMatchObject({ lang: "und-Latn", field: "artist" });
    expect(readingNames(name(IU, "ko", "ytm", "", "artist"), { latin: "Aiyu" }, "ko", 5)[0].lang).toBe("ko-Latn");
  });

  it("show only when Latin script ranks above Original, never in tags", () => {
    const own = name(GUNJOU, "ja", "ytm", "original", "title", "youtube:abc");
    const names = [own, ...readingNames(own, { kana: "\u3050\u3093\u3058\u3087\u3046", latin: "Gunjou" }, "ja")];
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Gunjou");
    expect(pick(names, "title", ["original", "latin", "app"], "en")?.value).toBe(GUNJOU);
    expect(pick(names, "title", ["app", "latin", "original"], "en")?.value).toBe("Gunjou");
    expect(pickReal(names, "title", ["latin", "original", "app"], "en")?.value).toBe(GUNJOU);
  });

  it("a real Latin name wins, and an artist with one is never read", () => {
    const kikuo = name(KIKUO, "ja", "mb", "original", "artist");
    expect(needsReading([kikuo], "artist")).toBe(true);
    const named = [kikuo, name("Kikuo", "en", "mb", "", "artist")];
    expect(needsReading(named, "artist")).toBe(false);
    expect(pick([...named, ...readingNames(kikuo, { kana: KIKUO, latin: "Kiku O" }, "ja")], "artist",
                ["latin", "original", "app"], "en")?.value).toBe("Kikuo");
    expect(needsReading([kikuo, name("Kikuo P", "und-Latn", "source", "hint", "artist")], "artist")).toBe(true);
    expect(needsReading([name(GUNJOU, "ja", "ytm", "original"), name("Ultramarine", "en", "ytm", "translation")], "title"))
      .toBe(true);
    expect(needsReading([name("Lemon", "und-Latn", "ytm", "original")], "title")).toBe(false);
  });

  it("a MusicBrainz sort name stands in for a reading, behind the artist's own Latin name", () => {
    const YONEZU = "\u7c73\u6d25\u7384\u5e2b";
    const mb = artistLookupNames({ mbid: "09d4a85c-4916-4b4e-bc96-c4cfcf371046", name: YONEZU, sortName: "Yonezu, Kenshi",
                                   type: "Person", country: "JP", aliases: [], urls: [] }).names;
    expect(needsReading(mb, "artist")).toBe(false);
    const latinFirst = ["latin", "original", "app"] as const;
    expect(pick(mb, "artist", [...latinFirst], "en")?.value).toBe("Yonezu Kenshi");
    expect(pick(mb, "artist", ["original", "app", "latin"], "en")?.value).toBe(YONEZU);
    expect(pick(mb, "artist", ["app", "original", "latin"], "en")?.value).toBe(YONEZU);
    const own = mb.find((n) => n.value === YONEZU)!;
    const read = readingNames(own, { kana: "\u3088\u306d\u3064\u3052\u3093\u3057", latin: "Yonetsu Genshi" }, "ja");
    expect(pick([...mb, ...read], "artist", [...latinFirst], "en")?.value).toBe("Yonezu Kenshi");
    expect(pick([...mb, name("Kenshi Yonezu.", "en", "ytm", "", "artist")], "artist", [...latinFirst], "en")?.value)
      .toBe("Kenshi Yonezu.");
    expect(pick([...mb, name("Yonezu", "en", "mb", "", "artist")], "artist", [...latinFirst], "en")?.value).toBe("Yonezu");
    expect(pick([...mb, name("Yonezu", "en", "mb", "", "artist")], "artist", ["app", "latin", "original"], "en")?.value).toBe("Yonezu");
  });

  it("each name reads in its own script's language", () => {
    expect(readLangOf(KIKUO, null)).toBe("ja");
    expect(readLangOf(GUNJOU, "ja")).toBe("ja");
    expect(readLangOf(GUNJOU, "zh")).toBe("zh");
    expect(readLangOf(GUNJOU, null)).toBeNull();
    expect(readLangOf(IU, null)).toBe("ko");
    expect(readLangOf(ZEMFIRA, null)).toBe("other");
    expect(readLangOf("Lemon", null)).toBeNull();
  });
});

const GUNJOU_READ = { kana: "\u3050\u3093\u3058\u3087\u3046", latin: "Gunjou" };

describe("Readings", () => {
  it("nothing loads until asked", () => {
    const { r, load, helpers } = readings(() => "smooth");
    expect(load).not.toHaveBeenCalled();
    expect(helpers).toHaveLength(0);
    expect(r.warm()).toBe(false);
  });

  it("Japanese reads through one helper, the rest through one reader on this thread", async () => {
    const { r, load, helpers } = readings(() => "smooth");
    expect(await r.read([{ text: GUNJOU, lang: "ja" }, { text: WO_AI_NI, lang: "zh" }]))
      .toEqual([GUNJOU_READ, { latin: "Wo Ai Ni" }]);
    await r.read([{ text: IU, lang: "ko" }, { text: YORU, lang: "ja" }]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(helpers).toHaveLength(1);
    expect(helpers[0].args).toEqual(["/dic"]);
    expect(r.warm()).toBe(true);
    r.stop();
    expect(r.warm()).toBe(false);
    expect(helpers[0].killed).toBe(true);
  });

  it("Chinese, Korean and other scripts read as the fixture says", async () => {
    const { r } = readings(() => "smooth");
    expect(await r.read(zhKo.map((n) => ({ text: n.text, lang: n.lang as ReadItem["lang"] })))).toEqual(zhKo.map((n) => n.reading));
    r.stop();
  });

  it("a Japanese page loads no other reader", async () => {
    const { r, load } = readings(() => "smooth");
    await r.read([{ text: GUNJOU, lang: "ja" }]);
    expect(load).not.toHaveBeenCalled();
    r.stop();
  });

  it("a long read lets other work run between its slices", async () => {
    const slow = { readItem: (it: ReadItem) => { const end = performance.now() + 1; while (performance.now() < end); return readItem(it); } };
    const r = new Readings({ level: () => "smooth", mecab: () => undefined, load: () => slow, log: () => {} });
    let ranBetween = false;
    setImmediate(() => { ranBetween = true; });
    const read = r.read(Array.from({ length: 40 }, () => ({ text: IU, lang: "ko" as const })));
    let doneFirst = false;
    void read.then(() => { doneFirst = !ranBetween; });
    expect(await read).toHaveLength(40);
    expect(doneFirst).toBe(false);
    r.stop();
  });

  it("the readers end per Memory saver", async () => {
    vi.useFakeTimers();
    const both = [{ text: GUNJOU, lang: "ja" as const }, { text: IU, lang: "ko" as const }];
    const low = readings(() => "low");
    expect(await low.r.read(both)).toEqual([GUNJOU_READ, { latin: "Aiyu" }]);
    expect(low.r.warm()).toBe(false);
    expect(low.helpers[0].killed).toBe(true);

    const balanced = readings(() => "balanced");
    await balanced.r.read(both);
    vi.advanceTimersByTime(59_000);
    expect(balanced.r.warm()).toBe(true);
    expect(balanced.helpers[0].killed).toBe(false);
    vi.advanceTimersByTime(2_000);
    expect(balanced.r.warm()).toBe(false);
    expect(balanced.helpers[0].killed).toBe(true);

    const smooth = readings(() => "smooth");
    await smooth.r.read(both);
    vi.advanceTimersByTime(9 * 60_000);
    expect(smooth.r.warm()).toBe(true);
    vi.advanceTimersByTime(61_000);
    expect(smooth.r.warm()).toBe(false);
    expect(smooth.helpers[0].killed).toBe(true);
    await smooth.r.read([{ text: IU, lang: "ko" }]);
    expect(smooth.load).toHaveBeenCalledTimes(2);
  });

  it("a Memory saver change applies at the next idle", async () => {
    vi.useFakeTimers();
    let level: MemoryLevel = "smooth";
    const { r, helpers } = readings(() => level);
    await r.read([{ text: GUNJOU, lang: "ja" }, { text: IU, lang: "ko" }]);
    level = "low";
    r.levelChanged();
    expect(r.warm()).toBe(false);
    expect(helpers[0].killed).toBe(true);
  });

  it("held readers outlive their reads under low memory until released", async () => {
    const { r, load, helpers } = readings(() => "low");
    r.hold();
    expect(load).not.toHaveBeenCalled();
    await r.read([{ text: GUNJOU, lang: "ja" }, { text: IU, lang: "ko" }]);
    await r.read([{ text: YORU, lang: "ja" }, { text: ZEMFIRA, lang: "other" }]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(helpers).toHaveLength(1);
    expect(r.warm()).toBe(true);
    expect(helpers[0].killed).toBe(false);
    r.release();
    expect(r.warm()).toBe(false);
    expect(helpers[0].killed).toBe(true);
  });

  it("a read after the readers ended loads them again", async () => {
    const { r, load, helpers } = readings(() => "low");
    await r.read([{ text: GUNJOU, lang: "ja" }, { text: IU, lang: "ko" }]);
    expect(await r.read([{ text: GUNJOU, lang: "ja" }, { text: IU, lang: "ko" }])).toEqual([GUNJOU_READ, { latin: "Aiyu" }]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(helpers).toHaveLength(2);
  });

  it("with no helper Japanese reads as none and the rest still reads", async () => {
    const r = new Readings({ level: () => "smooth", mecab: () => undefined, load: () => ({ readItem }), log: () => {} });
    expect(await r.read([{ text: GUNJOU, lang: "ja" }, { text: IU, lang: "ko" }])).toEqual([null, { latin: "Aiyu" }]);
    r.stop();
  });

  it("a helper that stops before its first answer reads Japanese as none, says why once, and waits 10 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const log: string[] = [];
    let started = 0;
    const spawnHelper = vi.fn((): ChildProcess => {
      started++;
      const p = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill(): boolean };
      p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.kill = () => true;
      setImmediate(() => { p.stderr.write("no such file or directory: /dic/dicrc\n"); setImmediate(() => p.emit("exit", 1)); });
      return p as unknown as ChildProcess;
    });
    const r = new Readings({ level: () => "smooth", mecab: () => ({ bin: "melo-mecab", dictDir: "/dic" }), spawnHelper,
                             log: (m) => log.push(m) });
    expect(await r.read([{ text: GUNJOU, lang: "ja" }])).toEqual([null]);
    expect(await r.read([{ text: GUNJOU, lang: "ja" }])).toEqual([null]);
    expect(started).toBe(1);
    expect(log).toEqual(["[readings] dictionary: no such file or directory: /dic/dicrc"]);
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1);
    await r.read([{ text: GUNJOU, lang: "ja" }]);
    expect(started).toBe(2);
  });

  it("a reader that does not load is not tried again for 10 minutes", async () => {
    vi.useFakeTimers();
    const log: string[] = [];
    const load = vi.fn(() => { throw new Error("ENOENT: melo-readings.cjs"); });
    const r = new Readings({ level: () => "smooth", mecab: () => undefined, load, log: (m) => log.push(m) });
    expect(await r.read([{ text: IU, lang: "ko" }])).toBeUndefined();
    expect(await r.read([{ text: IU, lang: "ko" }])).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
    expect(log).toEqual(["[readings] reader did not load: Error: ENOENT: melo-readings.cjs"]);
    vi.advanceTimersByTime(10 * 60_000 + 1);
    await r.read([{ text: IU, lang: "ko" }]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a name the reader fails on reads as none", async () => {
    const throwing = { readItem: (it: ReadItem) => { if (it.text === IU) throw new Error("bad"); return readItem(it); } };
    const r = new Readings({ level: () => "smooth", mecab: () => undefined, load: () => throwing, log: () => {} });
    expect(await r.read([{ text: IU, lang: "ko" }, { text: WO_AI_NI, lang: "zh" }])).toEqual([null, { latin: "Wo Ai Ni" }]);
    r.stop();
  });
});
