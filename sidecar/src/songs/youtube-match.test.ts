import { describe, it, expect } from "vitest";
import type { SearchResult } from "../innertube";
import { CANARY_QUERY, youtubeMatcher, youtubeVideoMatcher } from "./youtube-match";
import type { MatchSide } from "./match";

const row = (id: string, title: string, artists: string[], duration: number): SearchResult =>
  ({ id, title, channel: artists[0] ?? "", artists, duration, thumbnail: "" });

const ISRC_SIDE: MatchSide = {
  title: "Song", artists: ["A"], duration: 200,
  keys: [{ kind: "isrc", value: "USRC17607839", how: "declared", copy: "soundcloud:sc:1" }],
};

function fake(results: SearchResult[]) {
  const queries: string[] = [];
  return { queries, search: async (q: string) => { queries.push(q); return results; } };
}

describe("youtubeMatcher", () => {
  it("an ISRC search result that passes is exact", async () => {
    const s = fake([row("wrong", "Other Song", ["B"], 200), row("right", "Song", ["A"], 201)]);
    const found = await youtubeMatcher(s).match(ISRC_SIDE);
    expect(s.queries).toEqual(["USRC17607839"]);
    expect(found).toEqual([{
      source: "youtube", copy: { source: "youtube", id: "right", media: "sound" }, linkKey: true,
      side: { title: "Song", artists: ["A"], channel: "A", duration: 201, videoType: "atv", keys: [] },
    }]);
  });

  it("a Deezer ISRC is searched; what it finds is never exact by the search", async () => {
    const side: MatchSide = { ...ISRC_SIDE, keys: [{ ...ISRC_SIDE.keys[0], how: "deezer", copy: "youtube:a" }] };
    const s = fake([row("wrong", "Other Song", ["B"], 200), row("right", "Song", ["A"], 201)]);
    const found = await youtubeMatcher(s).match(side);
    expect(s.queries).toEqual(["USRC17607839"]);
    expect(found.map((f) => [f.copy.id, f.linkKey])).toEqual([["right", undefined]]);
    const t = fake([row("t", "Song", ["A"], 200)]);
    await youtubeMatcher(t).match({ ...side, keys: [{ ...side.keys[0], how: "inferred" }] });
    expect(t.queries).toEqual(["A Song"]);
  });

  it("a wrong top result is not taken", async () => {
    const wrong = [row("x", "Other Song", ["B"], 200), row("y", "Song (Live)", ["A"], 200)];
    const queries: string[] = [];
    const found = await youtubeMatcher({ search: async (q) => { queries.push(q); return q === "A Song" ? [] : wrong; } })
      .match(ISRC_SIDE);
    expect(found).toEqual([]);
    expect(queries).toEqual(["USRC17607839", "A Song"]);
  });

  it("no length refuses an ISRC result whose words agree", async () => {
    const found = await youtubeMatcher(fake([row("z", "Song", ["A"], 260)])).match(ISRC_SIDE);
    expect(found.map((f) => [f.copy.id, f.linkKey])).toEqual([["z", true]]);
  });

  it("an ISRC miss falls back to artist and title", async () => {
    const found = await youtubeMatcher({ search: async (q) =>
      q === "A Song" ? [row("t", "Song", ["A"], 200)] : [row("x", "Other Song", ["B"], 200)] }).match(ISRC_SIDE);
    expect(found.map((f) => [f.copy.id, f.linkKey])).toEqual([["t", undefined]]);
  });

  it("each search is counted as a request and carries the call's signal", async () => {
    const signals: unknown[] = [];
    const m = youtubeMatcher({ search: async (q, signal) => { signals.push(signal); return q === "A Song" ? [row("t", "Song", ["A"], 200)] : []; } });
    let requests = 0;
    const ac = new AbortController();
    await m.match(ISRC_SIDE, { signal: ac.signal, request: () => requests++ });
    expect(requests).toBe(2);
    expect(signals).toEqual([ac.signal, ac.signal]);
  });

  it("the canary searches a song every region lists, as one request", async () => {
    const queries: string[] = [];
    let requests = 0;
    const m = youtubeMatcher({ search: async (q) => { queries.push(q); return q === CANARY_QUERY ? [row("c", "Get Lucky", ["Daft Punk"], 248)] : []; } });
    expect(await m.canary!({ request: () => requests++ })).toBe(true);
    expect([queries, requests]).toEqual([[CANARY_QUERY], 1]);
    expect(await youtubeMatcher({ search: async () => [] }).canary!()).toBe(false);
  });

  it("an ISRC search keeps at most 3", async () => {
    const s = fake(Array.from({ length: 5 }, (_v, i) => row(`v${i}`, "Song", ["A"], 200)));
    expect((await youtubeMatcher(s).match(ISRC_SIDE)).map((f) => f.copy.id)).toEqual(["v0", "v1", "v2"]);
  });

  it("an edit the song does not name is no exact link", async () => {
    for (const title of ["Song - Single Version", "Song (Clean)", "Song [Explicit]", "Song (Original Mix)",
                         "Song - 2011 Remaster"]) {
      const found = await youtubeMatcher(fake([row("e", title, ["A"], 201)])).match(ISRC_SIDE);
      expect(found.map((f) => [f.copy.id, f.linkKey]), title).toEqual([["e", undefined]]);
    }
  });

  it("a neutral edit only the result names is no exact link", async () => {
    for (const title of ["Song (Deluxe Edition)", "Song (Full ver.)", "Song (Remastered)", "Song (Re-Mastered)"]) {
      const found = await youtubeMatcher(fake([row("e", title, ["A"], 201)])).match(ISRC_SIDE);
      expect(found.map((f) => [f.copy.id, f.linkKey]), title).toEqual([["e", undefined]]);
    }
  });

  it("a clean or explicit song and a plain result are no exact link", async () => {
    for (const title of ["Song (Clean)", "Song [Explicit]"]) {
      const found = await youtubeMatcher(fake([row("e", "Song", ["A"], 201)])).match({ ...ISRC_SIDE, title });
      expect(found.map((f) => [f.copy.id, f.linkKey]), title).toEqual([["e", undefined]]);
    }
    const found = await youtubeMatcher(fake([row("e", "Song (Clean)", ["A"], 201)])).match({ ...ISRC_SIDE, title: "Song - Clean" });
    expect(found.map((f) => f.linkKey)).toEqual([true]);
  });

  it("an edit the song names too is an exact link", async () => {
    const side = { ...ISRC_SIDE, title: "Song (Radio Edit)" };
    const found = await youtubeMatcher(fake([row("e", "Song (Radio Edit)", ["A"], 201)])).match(side);
    expect(found.map((f) => f.linkKey)).toEqual([true]);
  });

  it("two passing results are neither an exact link", async () => {
    const found = await youtubeMatcher(fake([row("a", "Song", ["A"], 200), row("b", "Song", ["A"], 201)])).match(ISRC_SIDE);
    expect(found.map((f) => [f.copy.id, f.linkKey])).toEqual([["a", undefined], ["b", undefined]]);
  });

  it("a heard ISRC is searched as text", async () => {
    const s = fake([]);
    await youtubeMatcher(s).match({ ...ISRC_SIDE, keys: [{ ...ISRC_SIDE.keys[0], how: "sound" }] });
    expect(s.queries).toEqual(["A Song"]);
  });

  it("without an ISRC it searches artist and title", async () => {
    const s = fake(Array.from({ length: 12 }, (_v, i) => row(`v${i}`, `T${i}`, ["Z"], 100)));
    const found = await youtubeMatcher(s).match({ title: "Song", artists: ["A", "B"], duration: 200, keys: [] });
    expect(s.queries).toEqual(["A Song"]);
    expect(found).toHaveLength(10);
    expect(found[0]).toEqual({
      source: "youtube", copy: { source: "youtube", id: "v0", media: "sound" },
      side: { title: "T0", artists: ["Z"], channel: "Z", duration: 100, videoType: "atv", keys: [] },
    });
    expect(found.some((f) => f.linkKey)).toBe(false);
  });

  it("a song with no artist searches its uploader's name and title, unless the title names it", async () => {
    const query = async (side: Partial<MatchSide>) => {
      const s = fake([]);
      await youtubeMatcher(s).match({ title: "Vacancy", artists: [], keys: [], ...side });
      return s.queries[0];
    };
    expect(await query({ channel: "koshumu" })).toBe("koshumu Vacancy");
    expect(await query({ channel: "koshumu - Topic" })).toBe("koshumu Vacancy");
    expect(await query({ channel: "koshumuVEVO" })).toBe("koshumu Vacancy");
    expect(await query({ channel: "koshumu Official" })).toBe("koshumu Vacancy");
    expect(await query({ title: "Vacancy / koshumu ft. Miku", channel: "koshumu" })).toBe("Vacancy / koshumu ft. Miku");
    expect(await query({ artists: ["A"], channel: "koshumu" })).toBe("A Vacancy");
    expect(await query({})).toBe("Vacancy");
  });

  it("an uploader search with no rows searches the title alone once, counted", async () => {
    const queries: string[] = [];
    let requests = 0;
    const m = youtubeMatcher({ search: async (q) => { queries.push(q); return q === "Vacancy" ? [row("v", "Vacancy", ["koshumu"], 160)] : []; } });
    const found = await m.match({ title: "Vacancy", artists: [], channel: "koshumu", keys: [] }, { request: () => requests++ });
    expect(queries).toEqual(["koshumu Vacancy", "Vacancy"]);
    expect(requests).toBe(2);
    expect(found.map((f) => f.copy.id)).toEqual(["v"]);
    queries.length = 0;
    await m.match({ title: "Song", artists: ["A"], channel: "koshumu", keys: [] });
    const hit = youtubeMatcher({ search: async (q) => { queries.push(q); return [row("v", "Vacancy", ["koshumu"], 160)]; } });
    await hit.match({ title: "Vacancy", artists: [], channel: "koshumu", keys: [] });
    expect(queries).toEqual(["A Song", "koshumu Vacancy"]);
  });

  it("an inferred ISRC is searched as text", async () => {
    const s = fake([]);
    await youtubeMatcher(s).match({ ...ISRC_SIDE, keys: [{ ...ISRC_SIDE.keys[0], how: "inferred" }] });
    expect(s.queries).toEqual(["A Song"]);
  });
});

describe("youtubeVideoMatcher", () => {
  it("searches the song's official video; every row keeps its type, an unknown one as an upload, its request counted", async () => {
    const queries: string[] = [], signals: unknown[] = [];
    const signal = new AbortController().signal;
    let requests = 0;
    const m = youtubeVideoMatcher({ searchVideos: async (q, s) => {
      queries.push(q); signals.push(s);
      return [{ ...row("ugc1", "Song (Lyric Video)", ["A"], 201), videoType: "UGC" },
              { ...row("omv1", "Song (Official Video)", ["A"], 230), videoType: "OMV" },
              { ...row("atv1", "Song", ["A"], 200), videoType: "ATV" },
              { ...row("x", "Song (sped up)", ["A"], 170) }];
    } });
    const found = await m.match({ title: "Song", artists: ["A"], duration: 200, keys: [] }, { picture: true, signal, request: () => requests++ });
    expect(m.source).toBe("youtube");
    expect([queries, signals, requests]).toEqual([["A Song official video"], [signal], 1]);
    expect(found.map((f) => [f.copy.id, f.side.videoType, f.copy.media])).toEqual([
      ["omv1", "omv", "both"], ["atv1", "atv", "both"], ["ugc1", "ugc", "both"], ["x", "ugc", "both"]]);
    expect(found[0].side).toEqual({ title: "Song (Official Video)", artists: ["A"], channel: "A", duration: 230, videoType: "omv", keys: [] });
  });

  const VIETSUB = { ...row("cE1x", "【Vietsub】Aoris feat. Kasane Teto - memeism", ["Kasane Teto VietSub"], 160), videoType: "UGC" };
  const OFFICIAL = { ...row("q_mvEsO_yiM", "memeしい/重音テト", ["Aoris"], 160), videoType: "OMV" };
  const TIDAL: MatchSide = { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158, keys: [] };

  it("a title that finds only uploads is searched again as melo normalises it, then by each other reading, until an official video shows", async () => {
    const queries: string[] = [];
    let requests = 0;
    const m = youtubeVideoMatcher({ searchVideos: async (q) => {
      queries.push(q);
      if (q === "Aoris memeism [Hi-Res] official video") return [VIETSUB];
      if (q === "aoris memeism official video") return [OFFICIAL, { ...row("tP6f", "memeしい / ゲシュタルト【歌ってみた】", ["게슈탈트"], 160), videoType: "UGC" }];
      return [];
    } });
    const found = await m.match(TIDAL, { picture: true, request: () => requests++ });
    expect(queries).toEqual(["Aoris memeism [Hi-Res] official video", "aoris memeism official video"]);
    expect(requests).toBe(2);
    expect(found.map((f) => [f.copy.id, f.side.videoType])).toEqual([["q_mvEsO_yiM", "omv"], ["cE1x", "ugc"], ["tP6f", "ugc"]]);
  });

  it("each other reading is searched in turn until an official video shows; a song with one search is asked once", async () => {
    const queries: string[] = [];
    const m = youtubeVideoMatcher({ searchVideos: async (q) => {
      queries.push(q);
      return q === "inabakumori 超深淵帯 official video" ? [{ ...row("IJN0piNZhBE", "稲葉曇『超深淵帯』Vo. 歌愛ユキ", ["inabakumori"], 162), videoType: "OMV" }] : [];
    } });
    const side: MatchSide = { ...TIDAL, title: "inabakumori - Hadal Abyss Zone (超深淵帯)", artists: ["inabakumori"], duration: 161,
      aka: [{ title: "超深淵帯", artists: ["inabakumori"] }, { title: "超深淵帯 - Hadal Abyss Zone", artists: ["inabakumori"] }] };
    const found = await m.match(side, { picture: true });
    expect(queries).toEqual(["inabakumori inabakumori - Hadal Abyss Zone (超深淵帯) official video",
                             "inabakumori hadal abyss zone 超深淵帯 official video", "inabakumori 超深淵帯 official video"]);
    expect(found.map((f) => f.copy.id)).toEqual(["IJN0piNZhBE"]);
    queries.length = 0;
    await m.match({ title: "Song", artists: ["A"], duration: 200, keys: [] }, { picture: true });
    expect(queries).toEqual(["A Song official video"]);
  });
});
