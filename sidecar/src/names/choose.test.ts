import { describe, it, expect } from "vitest";
import { filedArtists, nameRank, pick, pickAt, pickReal, pickWithEntry, sortKey, usesGenerated, type NameOrder } from "./choose";
import { titleRole, type NameField, type NameOrigin, type NameRole, type StoredName } from "./model";
import type { NameEntry } from "../settings";

const BUTAI = "\u821e\u53f0\u6027\u30ca\u30cb\u30ab";
const GUNJOU = "\u7fa4\u9752";
const GUNJOU_KANA = "\u3050\u3093\u3058\u3087\u3046";
const KIMI = "\u304d\u307f";
const SAKURA = "\u3055\u304f\u3089";
const KIKUO = "\u304d\u304f\u304a";
const IU = "\uc544\uc774\uc720";
const YORU = "\u591c\u306b\u99c6\u3051\u308b";
const YORU_KANA = "\u3088\u308b\u306b\u304b\u3051\u308b";
const ZEMFIRA = "\u0417\u0435\u043c\u0444\u0438\u0440\u0430";

function name(value: string, lang: string, origin: NameOrigin, role: NameRole = "", field: NameField = "title",
              copy = ""): StoredName {
  return { field, value, lang, origin, role, copy, at: 1 };
}

const histrionic = (): StoredName[] => [
  name(BUTAI, "ja", "source", "original"),
  name("Histrionic", "en", "ytm", titleRole("ytm", "en", false)),
  name("Butaisei Nanika", "ja-Latn", "generated"),
];

const ORDERS: NameEntry[][] = [
  ["original", "app", "latin"], ["original", "latin", "app"], ["app", "original", "latin"],
  ["app", "latin", "original"], ["latin", "original", "app"], ["latin", "app", "original"],
];

describe("pick", () => {
  it("the old choices keep their names", () => {
    expect(pick(histrionic(), "title", ["original", "app", "latin"], "en")?.value).toBe(BUTAI);
    expect(pick(histrionic(), "title", ["app", "original", "latin"], "en")?.value).toBe("Histrionic");
  });

  it("Latin script above Original shows a generated name only when no real Latin one exists", () => {
    const names = histrionic();
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Butaisei Nanika");
    names.push(name("Butai-sei Nanika", "ja-Latn", "mb", "romanised"));
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Butai-sei Nanika");
  });

  it("a translation is no Latin name, whatever its role: Latin script finds the original's reading", () => {
    const names = [name(BUTAI, "ja", "mb", "original"), name("Histrionic", "en", "mb"),
                   name("Histrionic Something", "en", "youtube", "original")];
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe(BUTAI);
    expect(pick(names, "title", ["latin", "app", "original"], "en")?.value).toBe("Histrionic");
    names.push(name("Butaisei Nanika", "ja-Latn", "generated"));
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Butaisei Nanika");
    expect(pick([...names, name("Butaisei Nanika", "und-Latn", "ytm")], "title", ["latin", "original", "app"], "en")?.origin).toBe("ytm");
    expect(pick([name("Lemon", "und-Latn", "mb", "original"), name(BUTAI, "ja", "youtube", "original")], "title",
                ["latin", "original", "app"], "en")?.value).toBe("Lemon");
  });

  it("a user's edit shows under every order", () => {
    const names = [...histrionic(), name("Mine", "und-Latn", "user")];
    for (const list of ORDERS) {
      expect(pick(names, "title", list, "en")?.value).toBe("Mine");
      expect(pick(names, "title", list, "ja")?.value).toBe("Mine");
      expect(pickReal(names, "title", list, "en")?.value).toBe("Mine");
    }
  });

  it("search-only names never show", () => {
    const names = [name("butaisei", "ja-Latn", "file", "sort"), name("\u3076\u305f\u3044", "ja-Hira", "generated", "reading"),
                   name("Butai Hint", "und-Latn", "source", "hint")];
    for (const list of ORDERS) {
      expect(pick(names, "title", list, "en")).toBeUndefined();
      expect(pick(names, "title", list, "ja")).toBeUndefined();
    }
    const both = [...names, ...histrionic()];
    for (const list of ORDERS) expect(["butaisei", "\u3076\u305f\u3044", "Butai Hint"]).not.toContain(pick(both, "title", list, "en")?.value);
  });

  it("the file gets a real name", () => {
    const names = [name(BUTAI, "ja", "source", "original"), name("Butaisei Nanika", "ja-Latn", "generated")];
    expect(pickReal(names, "title", ["latin", "original", "app"], "en")?.value).toBe(BUTAI);
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Butaisei Nanika");
  });

  it("reads only the asked field", () => {
    const names = [...histrionic(), name("Some Artist", "und-Latn", "source", "original", "artist")];
    expect(pick(names, "artist", ["original", "app", "latin"], "en")?.value).toBe("Some Artist");
    expect(pick(names, "album", ["original", "app", "latin"], "en")).toBeUndefined();
  });

  it("the app language takes a name in its usual script and never a reading in another", () => {
    const names = [name(BUTAI, "ja", "source", "original"), name("Butaisei Nanika", "ja-Latn", "split"),
                   name("\u821e\u53f0", "ja", "ytm")];
    expect(pick(names, "title", ["app", "original", "latin"], "ja")?.value).toBe("\u821e\u53f0");
    const latinOnly = [name(BUTAI, "ja", "source", "original"), name("Butaisei Nanika", "ja-Latn", "split")];
    expect(pick(latinOnly, "title", ["app", "original", "latin"], "ja")?.value).toBe(BUTAI);
    expect(pick([name("Lemon", "und-Latn", "source")], "title", ["app", "original", "latin"], "en-US")?.value).toBe("Lemon");
  });

  it("a reading from a source comes before a translation under Latin script", () => {
    const names = [name(BUTAI, "ja", "source", "original"), name("Histrionic", "en", "mb"),
                   name("Butaisei Nanika", "ja-Latn", "split")];
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Butaisei Nanika");
  });

  it("several names at one entry go by Song details from", () => {
    const names = [name("From Source", "en", "source"), name("From Ytm", "en", "ytm"), name("From Mb", "en", "mb"),
                   name("From File", "en", "file"), name(BUTAI, "ja", "source", "original")];
    expect(pick(names, "title", ["app", "original", "latin"], "en")?.value).toBe("From Mb");
    const files = { rank: nameRank(["file", "musicbrainz", "ytmusic", "youtube"]) };
    expect(pick(names, "title", ["app", "original", "latin"], "en", files)?.value).toBe("From File");
  });
});

describe("generated names", () => {
  it("never show unless Latin script ranks above Original", () => {
    const names = [name(KIKUO, "ja", "source", "", "artist"), name("Kikuo", "ja-Latn", "generated", "", "artist")];
    expect(pick(names, "artist", ["original", "app", "latin"], "en")?.value).toBe(KIKUO);
    expect(pick(names, "artist", ["app", "original", "latin"], "en")?.value).toBe(KIKUO);
    expect(pick(names, "artist", ["original", "latin", "app"], "en")?.value).toBe(KIKUO);
    expect(pick(names, "artist", ["latin", "original", "app"], "en")?.value).toBe("Kikuo");
  });
});

describe("translations", () => {
  it("YouTube's titles in a declared language that are not the original are translations", () => {
    expect(titleRole("ytm", "en", false)).toBe("translation");
    expect(titleRole("youtube", "en", false)).toBe("translation");
    expect(titleRole("source", "en", false)).toBe("translation");
    expect(titleRole("youtube", "ja", true)).toBe("original");
    expect(titleRole("source", "und-Latn", false)).toBe("");
    expect(titleRole("mb", "en", false)).toBe("");
  });

  it("a retagged source title is not a Latin name", () => {
    const names = [name(BUTAI, "ja", "youtube", "original"),
                   name("Kikuo - Histrionic", "en", "source", titleRole("source", "en", false)),
                   name("Butaisei Nanika", "ja-Latn", "generated")];
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Butaisei Nanika");
    expect(pickReal(names, "title", ["latin", "original", "app"], "en")?.value).toBe(BUTAI);
    expect(pick(names, "title", ["app", "original", "latin"], "en")?.value).toBe("Kikuo - Histrionic");
  });

  it("YouTube Music's artist names are real Latin names", () => {
    const names = [name(IU, "ko", "source", "original", "artist"), name("IU", "en", "ytm", "", "artist"),
                   name("Aiyu", "ko-Latn", "generated", "", "artist")];
    expect(pick(names, "artist", ["latin", "original", "app"], "en")?.value).toBe("IU");
  });
});

describe("split halves", () => {
  it("show only under Latin script", () => {
    const names = [name(`${ZEMFIRA} (Zemfira)`, "und-Cyrl", "deezer", "original"), name("Zemfira", "und-Latn", "split"),
                   name(ZEMFIRA, "und-Cyrl", "split")];
    expect(pick(names, "title", ["app", "original", "latin"], "en")?.value).toBe(`${ZEMFIRA} (Zemfira)`);
    expect(pick(names, "title", ["app", "original", "latin"], "ru")?.value).toBe(`${ZEMFIRA} (Zemfira)`);
    expect(pick(names, "title", ["latin", "original", "app"], "en")?.value).toBe("Zemfira");
    const cyrillic = [name(ZEMFIRA, "und-Cyrl", "split")];
    for (const list of ORDERS) expect(pick(cyrillic, "title", list, "ru")).toBeUndefined();
  });
});

describe("fall-through and app scripts", () => {
  it("shows the best real name when no entry finds one", () => {
    const names = [name("From Source", "und-Cyrl", "source", "", "album"), name("From Ytm", "und-Cyrl", "ytm", "", "album")];
    for (const list of ORDERS) expect(pick(names, "album", list, "en")?.value).toBe("From Ytm");
  });

  it("an undetermined name counts for the app language only in its usual script", () => {
    const cyrl = [name("Zemfira Original", "und-Latn", "mb", "original"), name(ZEMFIRA, "und-Cyrl", "source")];
    expect(pick(cyrl, "title", ["app", "original", "latin"], "ru")?.value).toBe(ZEMFIRA);
    const latn = [name(BUTAI, "ja", "source", "original"), name("Lemon", "und-Latn", "source")];
    expect(pick(latn, "title", ["app", "original", "latin"], "ja")?.value).toBe(BUTAI);
  });
});

describe("sortKey", () => {
  it("takes the reading of the name it shows", () => {
    const names = [name(GUNJOU, "ja", "source", "original", "title", "yt:1"), name(YORU, "ja", "ytm", "", "title", "yt:2"),
                   name(YORU_KANA, "ja-Hira", "generated", "reading", "title", "yt:2"),
                   name(GUNJOU_KANA, "ja-Hira", "generated", "reading", "title", "yt:1")];
    expect(sortKey(names[0], names, GUNJOU)).toBe(GUNJOU_KANA);
    expect(sortKey(names[1], names, YORU)).toBe(YORU_KANA);
    const one = names.map((n) => ({ ...n, copy: "yt:1" }));
    expect(sortKey(one[1], one, YORU)).toBe(YORU_KANA);
  });

  it("sort keys read kana", () => {
    const gunjou = [name(GUNJOU, "ja", "source", "original"), name(GUNJOU_KANA, "ja-Hira", "generated", "reading")];
    const keys = [
      sortKey(name(SAKURA, "ja", "source", "original"), [], SAKURA),
      sortKey(gunjou[0], gunjou, GUNJOU),
      sortKey(name(KIMI, "ja", "source", "original"), [], KIMI),
    ].sort();
    expect(keys).toEqual([KIMI, GUNJOU_KANA, SAKURA]);
  });

  it("folds the shown name, else the fallback", () => {
    expect(sortKey(name("\uff2c\u00e9mon", "und-Latn", "source"), [], "x")).toBe("lemon");
    expect(sortKey(undefined, [], "Fall Back")).toBe("fall back");
  });

  it("takes another copy's reading when the name's own copy has none", () => {
    const names = [name(GUNJOU, "ja", "ytm", "", "title", "yt:2"),
                   name(GUNJOU_KANA, "ja-Hira", "generated", "reading", "title", "yt:1")];
    expect(sortKey(names[0], names, GUNJOU)).toBe(GUNJOU_KANA);
    const both = [name(GUNJOU, "ja", "ytm", "", "title", "yt:2"), name(YORU_KANA, "ja-Hira", "generated", "reading", "title", "yt:1"),
                  name(GUNJOU_KANA, "ja-Hira", "generated", "reading", "title", "yt:2")];
    expect(sortKey(both[0], both, GUNJOU)).toBe(GUNJOU_KANA);
  });

  it("reads only the shown field's reading", () => {
    const names = [name(GUNJOU, "ja", "source", "original"), name(GUNJOU_KANA, "ja-Hira", "generated", "reading", "artist")];
    expect(sortKey(names[0], names, GUNJOU)).toBe(GUNJOU);
  });
});

describe("edits", () => {
  it("the latest of several copies' edits shows", () => {
    const names = [{ ...name("First", "und-Latn", "user"), at: 1 }, { ...name("Second", "und-Latn", "user"), at: 2 }];
    expect(pick(names, "title", ["original", "app", "latin"], "en")?.value).toBe("Second");
    expect(pickAt(names, "title", "original", ["original", "app", "latin"], "en")?.value).toBe("Second");
  });
});

describe("pickAt", () => {
  it("answers for one entry only, a user's edit first", () => {
    const names = histrionic();
    expect(pickAt(names, "title", "original", ["latin", "original", "app"], "en")?.value).toBe(BUTAI);
    expect(pickAt(names, "title", "latin", ["latin", "original", "app"], "en")?.value).toBe("Butaisei Nanika");
    expect(pickAt(names, "title", "latin", ["original", "latin", "app"], "en")).toBeUndefined();
    expect(pickAt(names, "album", "original", ["original", "app", "latin"], "en")).toBeUndefined();
    expect(pickAt([...names, name("Mine", "und-Latn", "user")], "title", "original", ["original", "app", "latin"], "en")?.value)
      .toBe("Mine");
  });
});

describe("usesGenerated", () => {
  it("is true when Latin script ranks above Original", () => {
    expect(usesGenerated(["latin", "original", "app"])).toBe(true);
    expect(usesGenerated(["app", "latin", "original"])).toBe(true);
    expect(usesGenerated(["original", "latin", "app"])).toBe(false);
    expect(usesGenerated(["app", "original", "latin"])).toBe(false);
  });
});

describe("Song details from and the precedence", () => {
  const CLONE = "クローンクローン";
  const names = (): StoredName[] => [
    name(CLONE, "ja", "youtube", "original", "title", "youtube:v"),
    name(CLONE, "ja", "mb", "original"),
    name("Kuroon Kuroon", "ja-Latn", "mb", "romanised"),
    name("Clone Clone", "en", "ytm", "translation"),
  ];
  const order = (sources = ["musicbrainz", "vocadb", "ytmusic", "deezer", "youtube"]): NameOrder => ({ rank: nameRank(sources) });

  it("the first kind any source has, from the top source with it", () => {
    expect(pickWithEntry(names(), "title", ["original", "app", "latin"], "en", order())).toMatchObject({ name: { value: CLONE, origin: "mb" }, entry: "original" });
    expect(pickWithEntry(names(), "title", ["app", "original", "latin"], "en", order())).toMatchObject({ name: { value: "Clone Clone" }, entry: "app" });
    expect(pickWithEntry(names(), "title", ["latin", "original", "app"], "en", order())).toMatchObject({ name: { value: "Kuroon Kuroon" }, entry: "latin" });
  });

  it("a source moved up gives no other kind: the list's kinds come first", () => {
    const ytmFirst = order(["ytmusic", "musicbrainz", "youtube"]);
    expect(pickWithEntry(names(), "title", ["original", "app", "latin"], "en", ytmFirst)).toMatchObject({ name: { value: CLONE, origin: "mb" }, entry: "original" });
    expect(pickWithEntry(names(), "title", ["app", "original", "latin"], "en", order())).toMatchObject({ name: { value: "Clone Clone" }, entry: "app" });
  });

  it("a source moved down gives way at every kind", () => {
    const ytFirst = order(["youtube", "musicbrainz", "ytmusic"]);
    expect(pick(names(), "title", ["original", "app", "latin"], "en", ytFirst)?.origin).toBe("youtube");
    expect(pick(names(), "title", ["original", "app", "latin"], "en", order())?.origin).toBe("mb");
  });

  it("a user's edit shows over every kind", () => {
    const mine = [...names(), name("Mine", "en", "user")];
    expect(pickWithEntry(mine, "title", ["original", "app", "latin"], "en", order())).toEqual({ name: mine[4] });
  });

  it("an identifier plugin's names rank where Song details from puts it", () => {
    const voca = [...names(), name("Kuron Kuron", "ja-Latn", "vocadb" as NameOrigin, "romanised")];
    expect(pick(voca, "title", ["latin", "original", "app"], "en", order())?.value).toBe("Kuroon Kuroon");
    expect(pick(voca, "title", ["latin", "original", "app"], "en", order(["vocadb", "musicbrainz"]))?.value).toBe("Kuron Kuron");
  });

  it("a romanisation shows under Latin before Latin text of no language", () => {
    const meme = [name("meme\u3057\u3044", "ja", "vocadb" as NameOrigin, "original"), name("memeism", "en", "vocadb" as NameOrigin, "translation"),
                  name("memeshii", "ja-Latn", "vocadb" as NameOrigin, "romanised"), name("cowardly", "und-Latn", "vocadb" as NameOrigin, ""),
                  name("memesii", "und-Latn", "vocadb" as NameOrigin, "")];
    const at = (list: NameEntry[]) => pick(meme, "title", list, "en", order())?.value;
    expect(at(["latin", "app", "original"])).toBe("memeshii");
    expect(at(["app", "latin", "original"])).toBe("memeism");
    expect(at(["original", "app", "latin"])).toBe("meme\u3057\u3044");
  });

  it("an artist's own Latin name shows under Latin before its romanisation; titles and albums keep theirs first", () => {
    const latinFirst: NameEntry[] = ["latin", "original", "app"];
    const artist = (...ns: StoredName[]) => pick(ns, "artist", latinFirst, "en", order())?.value;
    const YONEZU = "\u7c73\u6d25\u7384\u5e2b";
    const ZUTOMAYO = "\u305a\u3063\u3068\u771f\u591c\u4e2d\u3067\u3044\u3044\u306e\u306b\u3002";
    expect(artist(name(YONEZU, "ja", "mb", "original", "artist"), name("Kenshi Yonezu", "ja-Latn", "mb", "romanised", "artist"),
                  name("Kenshi Yonezu.", "en", "ytm", "", "artist"))).toBe("Kenshi Yonezu.");
    expect(artist(name("\u308a\u3080\u308b", "ja", "mb", "original", "artist"), name("Rimuru", "ja-Latn", "mb", "romanised", "artist"),
                  name("REML", "en", "mb", "", "artist"))).toBe("REML");
    for (const own of ["LiSA", "YOASOBI", "Ado"])
      expect(artist(name(own, "und-Latn", "ytm", "original", "artist"), name(`${own} Romaji`, "ja-Latn", "mb", "romanised", "artist"))).toBe(own);
    expect(artist(name(ZUTOMAYO, "ja", "source", "original", "artist"), name("ZUTOMAYO", "ja-Latn", "split", "", "artist"),
                  name("Zutto Mayonaka de Ii no ni.", "ja-Latn", "mb", "romanised", "artist"))).toBe("ZUTOMAYO");
    expect(artist(name("\u30e2\u845b", "ja", "mb", "original", "artist"), name("mokuz", "ja-Latn", "mb", "romanised", "artist"),
                  name("Mokuzu", "ja-Latn", "generated", "", "artist"))).toBe("mokuz");
    const album = [name(CLONE, "ja", "ytm", "original", "album"), name("Clone Clone", "en", "ytm", "", "album"),
                   name("Kuroon Kuroon", "ja-Latn", "vocadb" as NameOrigin, "romanised", "album")];
    expect(pick(album, "album", latinFirst, "en", order())?.value).toBe("Kuroon Kuroon");
  });
});

describe("an artist's Latin name beside their native one", () => {
  const YONEZU = "\u7c73\u6d25\u7384\u5e2b";
  const TAYLOR = "\u30c6\u30a4\u30e9\u30fc\u30fb\u30b9\u30a6\u30a3\u30d5\u30c8";
  const IDOL = "\u30a2\u30a4\u30c9\u30eb";
  const SUKI = "\u597d\u304d\u3059\u304e\u3066\u6ec5\uff01";
  const ORIGINAL_FIRST: NameEntry[] = ["original", "latin", "app"];
  const at = (ns: StoredName[], list: NameEntry[] = ORIGINAL_FIRST) => pick(ns, "artist", list, "ja")?.value;
  const artist = (value: string, lang: string, origin: NameOrigin, role: NameRole, copy: string) =>
    name(value, lang, origin, role, "artist", copy);
  const lemonCopy = "youtube:SX_ViT4Ra7k";
  const lemon = (): StoredName[] => [
    artist("Kenshi Yonezu  " + YONEZU, "und-Latn", "source", "hint", lemonCopy),
    name(YONEZU + "  Kenshi Yonezu  - Lemon", "und-Latn", "source", "hint", "title", lemonCopy),
    artist(YONEZU, "ja", "youtube", "original", lemonCopy),
    artist("Kenshi Yonezu", "und-Latn", "ytm", "original", lemonCopy),
    artist(YONEZU, "ja", "ytm", "original", lemonCopy),
  ];

  it("Lemon shows 米津玄師 first and Kenshi Yonezu as its Latin name (SX_ViT4Ra7k)", () => {
    expect(at(lemon())).toBe(YONEZU);
    expect(at(lemon(), ["latin", "original", "app"])).toBe("Kenshi Yonezu");
    expect(filedArtists(lemon()).find((n) => n.value === "Kenshi Yonezu")?.role).toBe("");
    const withMb = [...lemon().filter((n) => n.origin !== "source"), artist(YONEZU, "zh-Hani", "mb", "original", lemonCopy)];
    expect(at(withMb)).toBe(YONEZU);
    expect(at(withMb, ["latin", "original", "app"])).toBe("Kenshi Yonezu");
  });

  it("a Latin original stays one: YOASOBI, M!LK, and an artist MusicBrainz credits in Latin (ZRtdQ81jPUQ, 14cxcH1eiPc)", () => {
    const idol = [name(IDOL, "ja", "mb", "original", "title", "youtube:ZRtdQ81jPUQ"),
                  artist("YOASOBI", "und-Latn", "mb", "original", "youtube:ZRtdQ81jPUQ"),
                  artist("YOASOBI", "und-Latn", "ytm", "original", "youtube:ZRtdQ81jPUQ"),
                  artist("YOASOBI", "und-Latn", "source", "hint", "youtube:ZRtdQ81jPUQ")];
    expect(filedArtists(idol)).toBe(idol);
    expect(at(idol)).toBe("YOASOBI");
    const milk = [name(SUKI, "ja", "mb", "original", "title", "youtube:14cxcH1eiPc"),
                  artist("M!LK", "und-Latn", "mb", "original", "youtube:14cxcH1eiPc"),
                  artist("M!LK", "und-Latn", "youtube", "original", "youtube:14cxcH1eiPc"),
                  artist("M!LK", "und-Latn", "ytm", "original", "youtube:14cxcH1eiPc"),
                  artist("M!LK - Topic", "und-Latn", "source", "hint", "youtube:14cxcH1eiPc")];
    expect(filedArtists(milk)).toBe(milk);
    expect(at(milk)).toBe("M!LK");
    const credited = [...lemon(), artist("Kenshi Yonezu", "und-Latn", "mb", "original", lemonCopy)];
    expect(filedArtists(credited)).toBe(credited);
  });

  it("an English song's artist keeps their Latin name though YouTube Music names them in Japanese", () => {
    const copy = "youtube:nfWlot6h_JM";
    const shake = [artist("Taylor Swift", "und-Latn", "source", "hint", copy),
                   name("Taylor Swift - Shake It Off", "und-Latn", "source", "hint", "title", copy),
                   name("Shake It Off", "und-Latn", "ytm", "original", "title", copy),
                   artist("Taylor Swift", "und-Latn", "ytm", "original", copy),
                   artist(TAYLOR, "ja", "ytm", "original", copy),
                   artist(TAYLOR, "ja", "youtube", "original", copy)];
    expect(filedArtists(shake)).toBe(shake);
    const fan = [artist("\u6d0b\u697d\u548c\u8a33", "ja", "source", "hint", copy),
                 name(`${TAYLOR} - Shake It Off \u548c\u8a33`, "ja", "source", "hint", "title", copy),
                 artist("Taylor Swift", "und-Latn", "ytm", "original", copy), artist(TAYLOR, "ja", "youtube", "original", copy)];
    expect(filedArtists(fan)).toBe(fan);
  });
});
