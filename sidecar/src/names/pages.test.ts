import { describe, expect, it } from "vitest";
import type { NameEntry, NamesReach } from "../settings";
import type { ReadItem, Reading } from "../readings/other";
import { NAMES_PAGE, OpenPages, pickPair, shownIn, shownRows, type PagesDeps, type ShownChange, type TrackRow } from "./pages";

const GUNJOU = "\u7fa4\u9752";
const YOASOBI_TOPIC = "YOASOBI - \u30c8\u30d4\u30c3\u30af";
const USSEEWA = "\u3046\u3063\u305b\u3047\u308f";
const KOI = "\u604b\u306f\u6e3e\u6c8c\u306e\u96b7\u4e5f";

interface Fake extends PagesDeps { requests: string[]; reads: ReadItem[][] }
const deps = (o: { list?: NameEntry[]; reach?: NamesReach; library?: Record<string, { title: string; artist: string; album: string }>;
                   answer?: Record<string, Reading> } = {}): Fake => {
  const d: Fake = {
    requests: [], reads: [], asked: new Map(), now: () => 0,
    settings: () => ({ list: o.list ?? ["original", "app", "latin"], appLang: "en", reach: o.reach ?? "library" }),
    library: (_row, id) => o.library?.[id],
    readings: {
      read: async (items) => { d.reads.push(items); return items.map((it) => o.answer?.[it.text] ?? null); },
    },
    slot: async () => {},
    count: (what) => { d.requests.push(what); },
    log: () => {},
  };
  return d;
};
const row = (id: string, title: string, channel: string, extra: Partial<TrackRow> = {}): TrackRow =>
  ({ id, title, channel, ...extra });

describe("names on other pages", () => {
  it("a library song shows its names on every page", () => {
    const d = deps({ library: { v1: { title: "Histrionic", artist: "Kikuo", album: "" } } });
    const { rows } = shownRows([row("v1", "Kikuo - Histrionic (Vocaloid ver.)", "Kikuo"), row("v2", "Other", "C")],
                               { kind: "search" }, d);
    expect(rows[0]).toMatchObject({ title: "Kikuo - Histrionic (Vocaloid ver.)", shownTitle: "Histrionic", shownArtist: "Kikuo" });
    expect(rows[1].shownTitle).toBeUndefined();
  });

  it("Library only leaves YouTube's names", async () => {
    const d = deps({ list: ["latin", "original", "app"], answer: { [GUNJOU]: { latin: "Gunjou" } } });
    const { rows, later } = shownRows([row("v1", GUNJOU, YOASOBI_TOPIC)], { kind: "search" }, d);
    expect(rows[0].shownTitle).toBeUndefined();
    expect(later).toBeUndefined();
    expect(d.reads).toEqual([]);
  });

  it("Generated waits for a cold reader: the first page after an unload, and every page on Low", async () => {
    const d = deps({ list: ["latin", "original", "app"], reach: "generated", answer: { [GUNJOU]: { latin: "Gunjou" } } });
    for (let page = 0; page < 2; page++) {
      const cold = shownRows([row("v1", GUNJOU, YOASOBI_TOPIC)], { kind: "search" }, d);
      expect(cold.rows[0].shownTitle).toBeUndefined();
      expect(await cold.later).toEqual([{ id: "v1", shownTitle: "Gunjou", shownArtist: YOASOBI_TOPIC }]);
    }
    expect(d.reads.length).toBe(2);
  });

  it("Generated waits for Latin above Original", () => {
    const d = deps({ reach: "generated", answer: { [GUNJOU]: { latin: "Gunjou" } } });
    const { rows, later } = shownRows([row("v1", GUNJOU, YOASOBI_TOPIC)], { kind: "search" }, d);
    expect(rows[0].shownTitle).toBeUndefined();
    expect(later).toBeUndefined();
    expect(d.reads).toEqual([]);
  });

  it("Original, Latin, App: an original title shows, unread", () => {
    const d = deps({ list: ["original", "latin", "app"], reach: "generated", answer: { [USSEEWA]: { latin: "Usseewa" } } });
    const { rows, later } = shownRows([row("v1", `【Ado】${USSEEWA}`, "Ado")], { kind: "search" }, d);
    expect(rows[0].shownTitle).toBeUndefined();
    expect(later).toBeUndefined();
  });

  it("a reading reads the title without the uploader's tags or name", async () => {
    const d = deps({ list: ["latin", "original", "app"], reach: "generated", answer: { [USSEEWA]: { latin: "Usseewa" } } });
    for (const title of [`【Ado】${USSEEWA}`, `[Ado] ${USSEEWA}`, `【MV】${USSEEWA} / Ado`, `Ado - ${USSEEWA}`,
                         `Ado「${USSEEWA}」`]) {
      const { later } = shownRows([row("v1", title, "Ado")], { kind: "search" }, d);
      expect(await later).toEqual([{ id: "v1", shownTitle: "Usseewa", shownArtist: "Ado" }]);
    }
    await shownRows([row("v2", `ハチ - ${USSEEWA}`, "Ado")], { kind: "search" }, d).later;
    expect(d.reads.at(-1)).toEqual([{ text: `ハチ - ${USSEEWA}`, lang: "ja" }]);
  });

  it("Fetched asks the page again once and counts it", async () => {
    const d = deps({ reach: "fetched" });
    const asked: string[] = [];
    const page = {
      kind: "search" as const, lang: "en", key: "search:koi",
      again: async (hl: string) => { asked.push(hl); return [row("v1", KOI, "\u5f8c\u308d\u304b\u3089\u9019\u3044\u3088\u308a\u968aG")]; },
    };
    const rows = [row("v1", `${KOI} - Koihakaosunoshimobenari`, "Ushirokarahaiyoritaig"), row("v2", "Oasis", "Oasis")];
    const first = shownRows(rows, page, d);
    expect(first.rows[0].shownTitle).toBeUndefined();
    expect(await first.later).toEqual([{ id: "v1", shownTitle: KOI, shownArtist: "\u5f8c\u308d\u304b\u3089\u9019\u3044\u3088\u308a\u968aG" }]);
    expect(asked).toEqual(["ja"]);
    expect(d.requests).toEqual([NAMES_PAGE]);
    const second = shownRows(rows, page, d);
    expect((await second.later)?.map((c) => c.id)).toEqual(["v1"]);
    expect(asked).toEqual(["ja"]);
    expect(d.requests).toEqual([NAMES_PAGE]);
  });

  it("Fetched asks only for a page mostly in another language", async () => {
    const d = deps({ reach: "fetched" });
    const asked: string[] = [];
    const page = {
      kind: "search" as const, lang: "en", key: "search:mix",
      again: async (hl: string) => { asked.push(hl); return []; },
    };
    const mixed = [row("v1", KOI, "\u5f8c\u308d\u304b\u3089\u9019\u3044\u3088\u308a\u968aG"), row("v2", "Wonderwall", "Oasis"),
                   row("v3", "Live Forever", "Oasis")];
    expect(await shownRows(mixed, page, d).later ?? []).toEqual([]);
    expect(asked).toEqual([]);
    const jp = [row("v1", KOI, "\u5f8c\u308d\u304b\u3089\u9019\u3044\u3088\u308a\u968aG"), row("v2", GUNJOU, YOASOBI_TOPIC),
                row("v3", "\u30ec\u30e2\u30f3", "\u7c73\u6d25\u7384\u5e2b")];
    await shownRows(jp, page, d).later;
    expect(asked).toEqual(["ja"]);
  });

  it("Fetched asks nothing when App language ranks above Original", async () => {
    const d = deps({ reach: "fetched", list: ["app", "original", "latin"] });
    const asked: string[] = [];
    const page = { kind: "search" as const, lang: "en", key: "search:koi2", again: async (hl: string) => { asked.push(hl); return []; } };
    const { later } = shownRows([row("v1", `${KOI} - Koihakaosunoshimobenari`, "Ushirokarahaiyoritaig")], page, d);
    expect(await later ?? []).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("finds the track rows of an answer, a Home shelf's songs included", () => {
    const d = deps({ library: { v1: { title: "Shown", artist: "A", album: "" } } });
    const answer = { sections: [{ title: "Quick picks", items: [
      { kind: "song", videoId: "v1", title: "Own", channel: "A", playlistId: "" },
      { kind: "album", videoId: "", playlistId: "PL", title: "An album", channel: "A" },
    ] }], continuation: "" };
    const out = shownIn(answer, { kind: "home" }, d).answer;
    expect(out.sections[0].items[0]).toMatchObject({ title: "Own", shownTitle: "Shown" });
    expect((out.sections[0].items[1] as Record<string, unknown>).shownTitle).toBeUndefined();
  });

  it("two answers are picked by the list", () => {
    const s = (list: NameEntry[]) => ({ list, appLang: "en" });
    expect(pickPair(KOI, "Koihakaosunoshimobenari", "title", s(["original", "app", "latin"]))).toBe(KOI);
    expect(pickPair(KOI, "Koihakaosunoshimobenari", "title", s(["app", "original", "latin"]))).toBe("Koihakaosunoshimobenari");
    expect(pickPair(KOI, "Koihakaosunoshimobenari", "title", s(["latin", "original", "app"]))).toBe("Koihakaosunoshimobenari");
  });

  it("a translated app answer never shows under Latin script; a reading of the original's sound does", () => {
    const s = (list: NameEntry[]) => ({ list, appLang: "en" });
    expect(pickPair(GUNJOU, "Ultramarine", "title", s(["latin", "original", "app"]))).toBe(GUNJOU);
    expect(pickPair(GUNJOU, "Ultramarine", "title", s(["app", "original", "latin"]))).toBe("Ultramarine");
    expect(pickPair(GUNJOU, "Ultramarine", "title", s(["original", "app", "latin"]))).toBe(GUNJOU);
  });
});

describe("each Names order on other pages", () => {
  const ULTRA = "Ultramarine";
  const page = (answer: TrackRow[]) => ({ kind: "search" as const, lang: "en", key: `search:${answer[0].title}`, again: async () => answer });
  const sent = () => [row("v1", ULTRA, "YOASOBI"), row("v2", ULTRA, "YOASOBI"), row("v3", "Lemon", "Kenshi Yonezu")];
  const original = [row("v1", GUNJOU, YOASOBI_TOPIC), row("v2", GUNJOU, YOASOBI_TOPIC), row("v3", "\u30ec\u30e2\u30f3", "\u7c73\u6d25\u7384\u5e2b")];
  const shown = async (list: NameEntry[], reach: NamesReach, rows = sent(), again = original) => {
    const d = deps({ list, reach, answer: { [GUNJOU]: { latin: "Gunjou" }, "\u30ec\u30e2\u30f3": { latin: "Remon" } } });
    const { rows: now, later } = shownRows(rows, page(again), d);
    const by = new Map<string, ShownChange>((await later ?? []).map((c) => [c.id, c]));
    return now.map((r) => by.get(r.id!)?.shownTitle ?? r.shownTitle ?? r.title);
  };

  it("Native first: the original script, asked again for it under Fetched", async () => {
    expect(await shown(["original", "app", "latin"], "generated", original)).toEqual([GUNJOU, GUNJOU, "\u30ec\u30e2\u30f3"]);
    const jp = [row("v1", GUNJOU, YOASOBI_TOPIC), row("v2", GUNJOU, YOASOBI_TOPIC), row("v3", "Lemon", "Kenshi Yonezu")];
    expect(await shown(["original", "app", "latin"], "fetched", jp)).toEqual([GUNJOU, GUNJOU, "\u30ec\u30e2\u30f3"]);
  });

  it("Latin first: a generated reading, never the translation", async () => {
    const jp = [row("v1", GUNJOU, YOASOBI_TOPIC), row("v2", GUNJOU, YOASOBI_TOPIC), row("v3", "Lemon", "Kenshi Yonezu")];
    expect(await shown(["latin", "original", "app"], "generated", jp)).toEqual(["Gunjou", "Gunjou", "Lemon"]);
    expect(await shown(["latin", "original", "app"], "fetched", jp)).toEqual(["Gunjou", "Gunjou", "Lemon"]);
  });

  it("Translated first: the app language's answer", async () => {
    expect(await shown(["app", "original", "latin"], "fetched")).toEqual([ULTRA, ULTRA, "Lemon"]);
    const jp = [row("v1", GUNJOU, YOASOBI_TOPIC), row("v2", GUNJOU, YOASOBI_TOPIC), row("v3", "Lemon", "Kenshi Yonezu")];
    expect(await shown(["app", "original", "latin"], "generated", jp)).toEqual([GUNJOU, GUNJOU, "Lemon"]);
    expect(await shown(["app", "latin", "original"], "generated", jp)).toEqual(["Gunjou", "Gunjou", "Lemon"]);
  });

  it("an open page's rows go again under the order now, a library song's included", async () => {
    let list: NameEntry[] = ["latin", "original", "app"];
    const d = deps({ reach: "generated", answer: { [GUNJOU]: { latin: "Gunjou" } }, library: { v2: { title: "Mine", artist: "Me", album: "" } } });
    d.settings = () => ({ list, appLang: "en", reach: "generated" });
    d.open = new OpenPages();
    const { later } = shownIn({ results: [row("v1", GUNJOU, YOASOBI_TOPIC), row("v2", "Other", "C")] }, { kind: "search" }, d);
    expect((await later)?.[0]).toMatchObject({ id: "v1", shownTitle: "Gunjou" });
    const sentAgain: Array<[string, ShownChange[]]> = [];
    list = ["original", "app", "latin"];
    await d.open.redo(d, (kind, rows) => sentAgain.push([kind, rows]));
    expect(sentAgain).toEqual([["search", [{ id: "v1", shownTitle: "", shownArtist: "" },
                                           { id: "v2", shownTitle: "Mine", shownArtist: "Me" }]]]);
    list = ["latin", "original", "app"];
    sentAgain.length = 0;
    await d.open.redo(d, (kind, rows) => sentAgain.push([kind, rows]));
    expect(sentAgain[0][1][0]).toEqual({ id: "v1", shownTitle: "Gunjou", shownArtist: YOASOBI_TOPIC });
  });
});
