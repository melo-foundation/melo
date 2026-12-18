import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseNextResponse, type NextResult, type SearchResult } from "./innertube";
import { nextOrStandIn, standInQuery, type StandInDeps } from "./next-standin";

const empty = parseNextResponse(JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "age", "next-web.json"), "utf-8")));
const row = (id: string, title = id, channel = "YOASOBI"): SearchResult => ({ id, title, channel, duration: 200, thumbnail: "" } as SearchResult);
const listed = (autoplay: SearchResult | null, suggestions: SearchResult[]): NextResult =>
  ({ autoplay, suggestions, continuation: "c", info: null, chips: [] });

function deps(o: Partial<StandInDeps> & { lists?: Record<string, NextResult> } = {}) {
  const calls: string[] = [];
  const lines: string[] = [];
  const d: StandInDeps = {
    next: async (id, account) => { calls.push(`${id}${account ? " account" : ""}`); return o.lists?.[`${id}${account ? " account" : ""}`] ?? empty; },
    account: () => false,
    words: async () => ({ title: "夜に駆ける", artist: "YOASOBI" }),
    songSearch: async () => [],
    log: (m) => lines.push(m),
    ...o,
  };
  return { d, calls, lines };
}

describe("nextOrStandIn", () => {
  it("the recorded /next of an age-restricted video signed out has no row", () => {
    expect(empty.autoplay).toBeNull();
    expect(empty.suggestions).toEqual([]);
  });

  it("keeps a /next with rows as it is", async () => {
    const own = listed(row("a"), [row("b")]);
    const { d, calls } = deps({ lists: { x8VYWazR5mE: own } });
    expect(await nextOrStandIn("x8VYWazR5mE", d)).toBe(own);
    expect(calls).toEqual(["x8VYWazR5mE"]);
  });

  it("asks with the account when signed out gave no row", async () => {
    const { d } = deps({ account: () => true, lists: { "x8VYWazR5mE account": listed(row("a"), [row("b")]) } });
    const r = await nextOrStandIn("x8VYWazR5mE", d);
    expect(r.autoplay?.id).toBe("a");
    expect(r.suggestions.map((s) => s.id)).toEqual(["b"]);
  });

  it("with no row anywhere, takes the list of YouTube Music's song for the video's words, the song itself left out", async () => {
    const queries: string[] = [];
    const { d, lines } = deps({
      account: () => true,
      songSearch: async (q) => { queries.push(q); return [row("other1", "夜に駆ける", "Someone Else"), row("song1", "夜に駆ける")]; },
      lists: { song1: listed(row("song1"), [row("x8VYWazR5mE"), row("upload2", "夜に駆ける"), row("c"), row("d")]) },
    });
    const r = await nextOrStandIn("x8VYWazR5mE", d);
    expect(queries).toEqual(["YOASOBI 夜に駆ける"]);
    expect(r.autoplay?.id).toBe("c");
    expect(r.suggestions.map((s) => s.id)).toEqual(["d"]);
    expect(lines.some((l) => l.includes("seeded by song1"))).toBe(true);
  });

  it("searches an upload's title cleaned when it has no artist", () => {
    expect(standInQuery({ title: "YOASOBI「夜に駆ける」 Official Music Video", channel: "YOASOBI" })).toBe("YOASOBI 夜に駆ける");
  });

  it("answers the empty list when nothing stands in", async () => {
    const { d } = deps({ songSearch: async () => [row("z", "Other", "Nobody")] });
    expect(await nextOrStandIn("x8VYWazR5mE", d)).toEqual(empty);
    const none = deps({ words: async () => null });
    expect(await nextOrStandIn("x8VYWazR5mE", none.d)).toEqual(empty);
  });
});
