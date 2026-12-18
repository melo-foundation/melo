import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { createHash } from "crypto";
import { prefetchRelated, relatedFor, rowOf, suggestionSources, youtubeGivesWay, type RelatedDeps, type RelatedRow } from "./related";
import { SuggestMemory } from "./suggest";
import type { SongDescription } from "./model";
import type { SongPage } from "../plugins/manager";
import * as lib from "../library";
import { Identity, type Found, type IdentitySettings, type Matcher } from "./identity";
import type { MatchSide } from "./match";
import { MatchQueue, resolveDescriptions } from "./matching";

const song = (source: string, id: string, extra: Partial<SongDescription> = {}): SongDescription => ({
  title: `t-${id}`, artists: [`a-${id}`], duration: 200, keys: [],
  copy: { source, id, media: "sound" }, ...extra,
});
const ytRow = (id: string): RelatedRow => ({ id, title: `y-${id}`, channel: `c-${id}`, duration: 100, thumbnail: "" });

function deps(over: Partial<RelatedDeps> = {}): RelatedDeps {
  return {
    sources: () => ["youtube"],
    youtube: vi.fn(async () => ({ autoplay: null, suggestions: [], continuation: "" })),
    youtubeMore: vi.fn(async () => ({ suggestions: [], continuation: "" })),
    plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [] })),
    log: () => {},
    hideUnplayable: () => true,
    streams: () => new Set(["soundcloud", "fast", "slow"]),
    ...over,
  };
}

const decode = (c: string) => JSON.parse(Buffer.from(c, "base64").toString("utf8"));

afterEach(() => { vi.useRealTimers(); });

const rows = (r: { autoplay: RelatedRow | null; suggestions: RelatedRow[] }) =>
  [...(r.autoplay ? [r.autoplay] : []), ...r.suggestions].map((x) => `${x.source ?? "youtube"}:${x.id}`);
const many = (source: string, prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => song(source, `${prefix}${i + 1}`));
const later = <T>(ms: number, v: T) => new Promise<T>((res) => setTimeout(() => res(v), ms));

describe("Follow source", () => {
  it("a SoundCloud track gets SoundCloud rows", async () => {
    const plugin = vi.fn(async (): Promise<SongPage> => ({
      songs: [song("soundcloud", "s1", { thumbnail: "https://i1.sndcdn.com/a.jpg", copy: { source: "soundcloud", id: "s1", pageUrl: "https://soundcloud.com/x/s1", media: "sound" } }),
              song("soundcloud", "s2")],
    }));
    const d = deps({ sources: () => ["youtube", "soundcloud"], plugin, copyOn: () => ({ source: "youtube", id: "v7" }) });
    const r = await relatedFor({ id: "s0", source: "soundcloud", title: "Seed", artists: ["Someone"], duration: 180 }, undefined, [], d);
    expect(d.youtube).not.toHaveBeenCalled();
    expect(plugin).toHaveBeenCalledWith("soundcloud", expect.objectContaining({
      title: "Seed", artists: ["Someone"], copy: { source: "soundcloud", id: "s0", media: "sound" } }), undefined);
    expect(r.autoplay).toEqual({ id: "s1", title: "t-s1", channel: "a-s1", duration: 200,
                                 thumbnail: "https://i1.sndcdn.com/a.jpg", source: "soundcloud", pageUrl: "https://soundcloud.com/x/s1" });
    expect(r.suggestions.map((x) => [x.source, x.id])).toEqual([["soundcloud", "s2"]]);
    expect(decode(r.continuation)).toMatchObject({ m: "o", at: "soundcloud", rest: ["youtube"] });
  });

  it("once its own source runs out, the list goes on with the other sources in order", async () => {
    const plugin = vi.fn(async (_id: string, _s: SongDescription, c?: string): Promise<SongPage> =>
      c === undefined ? { songs: [song("soundcloud", "s1")], continuation: "sc-2" } : { songs: [song("soundcloud", "s2")] });
    const d = deps({ sources: () => ["youtube", "soundcloud"], plugin, copyOn: () => ({ source: "youtube", id: "v7" }),
                     youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
                     memory: new SuggestMemory() });
    const track = { id: "s0", source: "soundcloud", title: "Seed" };
    const p1 = await relatedFor(track, undefined, [], d);
    expect(rows(p1)).toEqual(["soundcloud:s1"]);
    const p2 = await relatedFor(track, p1.continuation, [], d);
    expect(rows(p2)).toEqual(["soundcloud:s2"]);
    const p3 = await relatedFor(track, p2.continuation, [], d);
    expect(rows(p3)).toEqual(["youtube:y1", "youtube:y2"]);
    expect(p3.continuation).toBe("");
  });

  it("a YouTube track's list is YouTube's alone", async () => {
    const d = deps({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }),
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1")] })),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(rows(r)).toEqual(["youtube:y1", "youtube:y2"]);
    expect(d.plugin).not.toHaveBeenCalled();
  });

  it("a YouTube track whose YouTube list has no row goes on to the next source in order", async () => {
    const d = deps({
      sources: () => ["youtube", "soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }),
      youtube: vi.fn(async () => ({ autoplay: null, suggestions: [], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1"), song("soundcloud", "s2")] })),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(d.youtube).toHaveBeenCalledWith("v0");
    expect(rows(r)).toEqual(["soundcloud:s1", "soundcloud:s2"]);
  });

  it("yt/getNext hands YouTube's empty answer on only when another source is ticked", () => {
    const empty = { autoplay: null, suggestions: [] };
    expect(youtubeGivesWay(empty, ["youtube", "soundcloud"])).toBe(true);
    expect(youtubeGivesWay(empty, ["youtube"])).toBe(false);
    expect(youtubeGivesWay({ autoplay: null, suggestions: [ytRow("y1")] }, ["youtube", "soundcloud"])).toBe(false);
    expect(youtubeGivesWay({ autoplay: ytRow("y1"), suggestions: [] }, ["youtube", "soundcloud"])).toBe(false);
  });

  it("its own source failing, or not ticked, goes on in order", async () => {
    const log = vi.fn();
    const d = deps({
      sources: () => ["youtube", "soundcloud"], log,
      copyOn: (target) => (target === "youtube" ? { source: "youtube", id: "v7" } : undefined),
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
      plugin: vi.fn(async () => { throw new Error("down"); }),
    });
    const r = await relatedFor({ id: "s0", source: "soundcloud", title: "Seed" }, undefined, [], d);
    expect(rows(r)).toEqual(["youtube:y1", "youtube:y2"]);
    expect(d.youtube).toHaveBeenCalledWith("v7");
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[suggest\] follow source "Seed" .*soundcloud failed.*; in order$/));

    const d2 = deps({ sources: () => ["youtube"], copyOn: () => ({ source: "youtube", id: "v8" }),
                      youtube: vi.fn(async () => ({ autoplay: ytRow("y3"), suggestions: [], continuation: "" })) });
    const r2 = await relatedFor({ id: "jf:1", source: "jellyfin", title: "Seed" }, undefined, [], d2);
    expect(rows(r2)).toEqual(["youtube:y3"]);
    expect(d2.plugin).not.toHaveBeenCalled();
  });
});

describe("In order", () => {
  const order = (over: Partial<RelatedDeps>) => deps({ mode: () => "order", ...over });

  it("the first source in order wins even when a lower one answers first", async () => {
    vi.useFakeTimers();
    const d = order({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }),
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
      plugin: vi.fn(() => later(3_000, { songs: [song("soundcloud", "s1"), song("soundcloud", "s2")] })),
    });
    const p = relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    await vi.advanceTimersByTimeAsync(3_000);
    const r = await p;
    expect(rows(r)).toEqual(["soundcloud:s1", "soundcloud:s2"]);
    expect(d.plugin).toHaveBeenCalledWith("soundcloud", expect.objectContaining({ copy: { source: "soundcloud", id: "sc0", media: "sound" } }), undefined);
  });

  it("a higher source still out after 4 s gives way; its late answer is left out", async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    const d = order({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), log,
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
      plugin: vi.fn(() => later(6_000, { songs: [song("soundcloud", "s1")] })),
    });
    let done = false;
    const p = relatedFor({ id: "v0", title: "Seed" }, undefined, [], d).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(3_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(rows(r)).toEqual(["youtube:y1", "youtube:y2"]);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[suggest\] in order "Seed" \(youtube:v0\): soundcloud out, youtube 0 ms 2 rows; chosen youtube; autoplay youtube:y1$/));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(log).toHaveBeenCalledWith("[suggest] soundcloud answered after youtube was chosen; left out");
  });

  it("a higher source with no row that plays gives way at once", async () => {
    vi.useFakeTimers();
    const d = order({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }),
      youtube: vi.fn(() => later(500, { autoplay: ytRow("y1"), suggestions: [], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "v0")] })),
    });
    let done = false;
    const p = relatedFor({ id: "v0", title: "Seed" }, undefined, [], d).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(500);
    expect(done).toBe(true);
    expect(rows(await p)).toEqual(["youtube:y1"]);
  });

  it("a source answering no row gives way to the next; YouTube's null autoplay stays null", async () => {
    const d = order({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }),
      youtube: vi.fn(async () => ({ autoplay: null, suggestions: [ytRow("y1"), ytRow("y2")], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [] })),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(r.autoplay).toBeNull();
    expect(r.suggestions.map((x) => x.id)).toEqual(["y1", "y2"]);
  });

  it("pages go on with the chosen source, then the next one below it", async () => {
    const plugin = vi.fn(async (_id: string, _s: SongDescription, c?: string): Promise<SongPage> =>
      c === undefined ? { songs: [song("soundcloud", "s1")], continuation: "sc-2" } : { songs: [song("soundcloud", "s2")] });
    const youtubeMore = vi.fn(async () => ({ suggestions: [ytRow("y3")], continuation: "" }));
    const d = order({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), plugin, youtubeMore,
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "yt-2" })),
      memory: new SuggestMemory(),
    });
    const track = { id: "v0", title: "Seed" };
    const p1 = await relatedFor(track, undefined, [], d);
    expect(rows(p1)).toEqual(["soundcloud:s1"]);
    const p2 = await relatedFor(track, p1.continuation, [], d);
    expect(p2.autoplay).toBeNull();
    expect(rows(p2)).toEqual(["soundcloud:s2"]);
    expect(plugin).toHaveBeenLastCalledWith("soundcloud", expect.anything(), "sc-2");
    const p3 = await relatedFor(track, p2.continuation, [], d);
    expect(rows(p3)).toEqual(["youtube:y1", "youtube:y2"]);
    expect(d.youtube).toHaveBeenCalledTimes(1);
    const p4 = await relatedFor(track, p3.continuation, [], d);
    expect(rows(p4)).toEqual(["youtube:y3"]);
    expect(p4.continuation).toBe("");
  });

  it("three failures in 5 min rest a source for 60 s", async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    const d = order({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), log,
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [], continuation: "" })),
      plugin: vi.fn(async () => { throw new Error("down"); }),
      memory: new SuggestMemory(),
    });
    for (let i = 0; i < 3; i++) {
      await relatedFor({ id: `v${i}`, title: "Seed" }, undefined, [], d);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(log).toHaveBeenCalledWith("[suggest] soundcloud: resting 60 s");
    await relatedFor({ id: "v9", title: "Seed" }, undefined, [], d);
    expect(d.plugin).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    await relatedFor({ id: "v10", title: "Seed" }, undefined, [], d);
    expect(d.plugin).toHaveBeenCalledTimes(4);
  });
});

describe("Unified", () => {
  const unified = (over: Partial<RelatedDeps>) => deps({ mode: () => "unified", ...over });

  it("two sources take turns; a song both list shows once, at its earliest turn", async () => {
    const d = unified({
      sources: () => ["youtube", "soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }),
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2"), ytRow("yS")], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1"), song("soundcloud", "scS"), song("soundcloud", "s3")] })),
      copyIdsOf: (_source, id) => (id === "yS" || id === "scS" ? ["yS", "scS"] : [id]),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(rows(r)).toEqual(["youtube:y1", "soundcloud:s1", "youtube:y2", "soundcloud:scS", "soundcloud:s3"]);
    expect(r.autoplay?.id).toBe("y1");
  });

  it("a song both list shows the copy Play from would play", async () => {
    const d = unified({
      sources: () => ["youtube", "soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }),
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("yS")], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s2"), song("soundcloud", "scS")] })),
      copyIdsOf: (_source, id) => (id === "yS" || id === "scS" ? ["yS", "scS"] : [id]),
      playRow: (rows) => rows.find((r) => r.source === "soundcloud") ?? rows[0],
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(rows(r)).toEqual(["youtube:y1", "soundcloud:s2", "soundcloud:scS"]);
  });

  const alternate = (a: string[], b: string[]) =>
    Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter((x) => x !== undefined);

  it("20 rows and 18 alternate strictly across pages; each source is asked again only when its rows run out", async () => {
    const plugin = vi.fn(async (_id: string, _s: SongDescription, c?: string): Promise<SongPage> =>
      (c === undefined ? { songs: many("soundcloud", "s", 18), continuation: "sc-2" } : { songs: many("soundcloud", "t", 5) }));
    const youtubeMore = vi.fn(async () => ({ suggestions: ["z1", "z2", "z3"].map(ytRow), continuation: "" }));
    const d = unified({
      sources: () => ["youtube", "soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), plugin, youtubeMore,
      youtube: vi.fn(async () => ({ autoplay: null, suggestions: many("youtube", "y", 20).map((x) => ytRow(x.copy!.id)),
                                    continuation: "yt-2" })),
      memory: new SuggestMemory(),
    });
    const track = { id: "v0", title: "Seed" };
    const p1 = await relatedFor(track, undefined, [], d);
    expect(p1.autoplay?.id).toBe("y1");
    expect(plugin).toHaveBeenCalledTimes(1);
    const p2 = await relatedFor(track, p1.continuation, [], d);
    expect(plugin).toHaveBeenCalledTimes(2);
    expect(youtubeMore).not.toHaveBeenCalled();
    const p3 = await relatedFor(track, p2.continuation, [], d);
    expect(youtubeMore).toHaveBeenCalledWith("yt-2");
    expect([rows(p1).length, rows(p2).length, rows(p3).length]).toEqual([20, 20, 6]);
    const yt = [...many("youtube", "y", 20), ...many("youtube", "z", 3)].map((x) => `youtube:${x.copy!.id}`);
    const sc = [...many("soundcloud", "s", 18), ...many("soundcloud", "t", 5)].map((x) => `soundcloud:${x.copy!.id}`);
    expect([...rows(p1), ...rows(p2), ...rows(p3)]).toEqual(alternate(yt, sc));
    expect(p3.continuation).toBe("");
  });

  it("a source that runs out leaves the rest to go on alone", async () => {
    const d = unified({
      sources: () => ["youtube", "soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), memory: new SuggestMemory(),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: many("soundcloud", "s", 5) })),
      youtube: vi.fn(async () => ({ autoplay: null, suggestions: many("youtube", "y", 20).map((x) => ytRow(x.copy!.id)), continuation: "" })),
    });
    const track = { id: "v0", title: "Seed" };
    const p1 = await relatedFor(track, undefined, [], d);
    const p2 = await relatedFor(track, p1.continuation, [], d);
    const ys = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `youtube:y${from + i}`);
    expect(rows(p1)).toEqual([...alternate(ys(1, 5), many("soundcloud", "s", 5).map((x) => `soundcloud:${x.copy!.id}`)), ...ys(6, 15)]);
    expect(rows(p2)).toEqual(ys(16, 20));
    expect(p2.continuation).toBe("");
  });

  it("a source whose next page is empty is spent; one that keeps answering nothing sits the page out", async () => {
    const empty = vi.fn(async (_id: string, _s: SongDescription, c?: string): Promise<SongPage> =>
      (c === undefined ? { songs: many("soundcloud", "s", 2), continuation: "sc-2" } : { songs: [] }));
    const youtube = vi.fn(async () => ({ autoplay: null, suggestions: ["y1", "y2", "y3", "y4"].map(ytRow), continuation: "" }));
    const base = { sources: () => ["youtube", "soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), youtube };
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], unified({ ...base, plugin: empty }));
    expect(rows(r)).toEqual(["youtube:y1", "soundcloud:s1", "youtube:y2", "soundcloud:s2", "youtube:y3", "youtube:y4"]);
    expect(empty).toHaveBeenCalledTimes(2);
    expect(r.continuation).toBe("");

    const again = vi.fn(async (_id: string, _s: SongDescription, c?: string): Promise<SongPage> =>
      (c === undefined ? { songs: many("soundcloud", "s", 1), continuation: "sc-2" } : { songs: [], continuation: "sc-2" }));
    const r2 = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], unified({ ...base, plugin: again }));
    expect(rows(r2)).toEqual(["youtube:y1", "soundcloud:s1", "youtube:y2", "youtube:y3", "youtube:y4"]);
    expect(again.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("with no row of the first source playing, the autoplay is the first row that plays", async () => {
    const d = unified({
      sources: () => ["soundcloud", "youtube"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), hideUnplayable: () => false,
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("off", "o1"), song("soundcloud", "s2")] })),
      youtube: vi.fn(async () => ({ autoplay: null, suggestions: [ytRow("y1"), ytRow("y2")], continuation: "" })),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(r.autoplay?.id).toBe("y1");
    expect(r.suggestions.map((x) => `${x.source ?? "youtube"}:${x.id}`)).toEqual(["off:o1", "soundcloud:s2", "youtube:y2"]);
  });

  it("a source later than 3 s after the first answer joins the next page", async () => {
    vi.useFakeTimers();
    const d = unified({
      sources: () => ["youtube", "soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }), memory: new SuggestMemory(),
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
      plugin: vi.fn(() => later(5_000, { songs: [song("soundcloud", "s1")] })),
    });
    let done = false;
    const p = relatedFor({ id: "v0", title: "Seed" }, undefined, [], d).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(rows(r)).toEqual(["youtube:y1", "youtube:y2"]);
    await vi.advanceTimersByTimeAsync(2_000);
    const r2 = await relatedFor({ id: "v0", title: "Seed" }, r.continuation, [], d);
    expect(rows(r2)).toEqual(["soundcloud:s1"]);
    expect(d.plugin).toHaveBeenCalledTimes(1);
    expect(r2.continuation).toBe("");
  });

  it("a page loads 20 rows; the next goes on where it ended and never repeats a song", async () => {
    const d = unified({
      sources: () => ["soundcloud"],
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: many("soundcloud", "s", 25) })),
    });
    const r = await relatedFor({ id: "s0", source: "soundcloud", title: "Seed" }, undefined, [], d);
    expect(rows(r)).toHaveLength(20);
    const r2 = await relatedFor({ id: "s0", source: "soundcloud", title: "Seed" }, r.continuation, [], d);
    expect(rows(r2)).toEqual(["s21", "s22", "s23", "s24", "s25"].map((id) => `soundcloud:${id}`));
    expect(r2.continuation).toBe("");
  });
});

describe("seeding", () => {
  it("each source is asked about its own copy of the song", async () => {
    const plugin = vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1")] }));
    const d = deps({ mode: () => "unified", sources: () => ["youtube", "soundcloud"], plugin,
                     copyOn: (target, source, id) => (source === "nullbeat" && id === "nb:1"
                       ? target === "youtube" ? { source: "youtube", id: "v7" } : { source: "soundcloud", id: "sc7", pageUrl: "https://soundcloud.com/a/b" }
                       : undefined) });
    await relatedFor({ id: "nb:1", source: "nullbeat", title: "Seed" }, undefined, [], d);
    expect(d.youtube).toHaveBeenCalledWith("v7");
    expect(plugin).toHaveBeenCalledWith("soundcloud", expect.objectContaining({
      copy: { source: "soundcloud", id: "sc7", media: "sound", pageUrl: "https://soundcloud.com/a/b" } }), undefined);
  });

  it("a source with no copy is matched for one within 3 s, else skipped for a day", async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    let found = false;
    const matchOn = vi.fn((target: string) => target === "soundcloud" ? later(1_000, undefined).then(() => { found = true; }) : undefined);
    const plugin = vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1")] }));
    const d = deps({ mode: () => "unified", sources: () => ["youtube", "soundcloud"], plugin, log, matchOn, memory: new SuggestMemory(),
                     copyOn: (target) => (target === "soundcloud" && found ? { source: "soundcloud", id: "sc7" } : undefined) });
    const p = relatedFor({ id: "nb:1", source: "nullbeat", title: "Seed" }, undefined, [], d);
    await vi.advanceTimersByTimeAsync(1_000);
    await p;
    expect(plugin).toHaveBeenCalledWith("soundcloud", expect.objectContaining({ copy: { source: "soundcloud", id: "sc7", media: "sound" } }), undefined);
    expect(d.youtube).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('[suggest] youtube: no copy of "Seed"');

    const miss = vi.fn(() => later(3_500, undefined));
    const d2 = deps({ mode: () => "unified", sources: () => ["soundcloud"], plugin, log, matchOn: miss, memory: new SuggestMemory() });
    const p2 = relatedFor({ id: "nb:2", source: "nullbeat", title: "Seed" }, undefined, [], d2);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(rows(await p2)).toEqual([]);
    await relatedFor({ id: "nb:2", source: "nullbeat", title: "Seed" }, undefined, [], d2);
    expect(miss).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(86_400_000);
    const p3 = relatedFor({ id: "nb:2", source: "nullbeat", title: "Seed" }, undefined, [], d2);
    await vi.advanceTimersByTimeAsync(3_000);
    await p3;
    expect(miss).toHaveBeenCalledTimes(2);
  });

  it("a source that recommends by words is asked about the track itself", async () => {
    const plugin = vi.fn(async (): Promise<SongPage> => ({ songs: [song("youtube", "v5")] }));
    const d = deps({ mode: () => "order", sources: () => ["lastfm"], plugin });
    await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(plugin).toHaveBeenCalledWith("lastfm", expect.objectContaining({ copy: { source: "youtube", id: "v0", media: "sound" } }), undefined);
  });
});

describe("prefetchRelated", () => {
  it("the next track's sources are asked ahead, so its list waits for nothing", async () => {
    vi.useFakeTimers();
    const memory = new SuggestMemory();
    const youtube = vi.fn(() => later(1_000, { autoplay: ytRow("y1"), suggestions: [], continuation: "" }));
    const plugin = vi.fn(() => later(5_000, { songs: [song("soundcloud", "s1")] }));
    const d = deps({ mode: () => "order", sources: () => ["soundcloud", "youtube"], youtube, plugin, memory,
                     copyOn: () => ({ source: "soundcloud", id: "sc0" }) });
    const warm = prefetchRelated({ id: "v0", title: "Seed" }, d);
    await vi.advanceTimersByTimeAsync(5_000);
    await warm;
    let done = false;
    const p = relatedFor({ id: "v0", title: "Seed" }, undefined, ["other"], d).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(rows(await p)).toEqual(["soundcloud:s1"]);
    expect(youtube).toHaveBeenCalledTimes(1);
    expect(plugin).toHaveBeenCalledTimes(1);
  });
});

describe("relatedFor", () => {
  it("YouTube's null autoplay is kept, never a promoted row", async () => {
    const d = deps({
      sources: () => ["youtube"],
      youtube: vi.fn(async () => ({ autoplay: null, suggestions: [ytRow("y1")], continuation: "" })),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(r.autoplay).toBeNull();
    expect(r.suggestions.map((x) => x.id)).toEqual(["y1"]);
  });

  it("every source failing rejects; some failing still answers", async () => {
    const fail = vi.fn(async () => { throw new Error("down"); });
    const d = deps({ mode: () => "order", sources: () => ["youtube", "soundcloud"], youtube: fail, plugin: fail,
                     copyOn: () => ({ source: "soundcloud", id: "sc0" }) });
    await expect(relatedFor({ id: "v0", title: "Seed" }, undefined, [], d)).rejects.toThrow();
    const d2 = deps({ mode: () => "unified", sources: () => ["youtube", "soundcloud"], youtube: fail, copyOn: () => ({ source: "soundcloud", id: "sc0" }),
                      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [] })) });
    await expect(relatedFor({ id: "v0", title: "Seed" }, undefined, [], d2))
      .resolves.toEqual({ autoplay: null, suggestions: [], continuation: "" });
  });

  it("a slow source does not hold the list past 10 s", async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    const d = deps({
      mode: () => "order", sources: () => ["slow"], log, copyOn: () => ({ source: "slow", id: "x1" }),
      plugin: vi.fn(() => new Promise<SongPage>(() => {})),
    });
    let done = false;
    const p = relatedFor({ id: "x", source: "fast", title: "Seed" }, undefined, [], d).then((r) => { done = true; return r; }, (e) => { done = true; throw e; });
    p.catch(() => {});
    await vi.advanceTimersByTimeAsync(9_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).rejects.toThrow();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("slow failed after 10000 ms (no answer in 10 s)"));
  });

  it("a source not in sources.suggestions is never asked", async () => {
    const d = deps({ mode: () => "unified", sources: () => ["soundcloud"], copyOn: () => ({ source: "soundcloud", id: "sc0" }) });
    await relatedFor({ id: "v0", source: "youtube", title: "Seed" }, undefined, [], d);
    expect(d.youtube).not.toHaveBeenCalled();
    expect(d.plugin).toHaveBeenCalledTimes(1);
    const d2 = deps({ mode: () => "unified", sources: () => ["youtube"] });
    await relatedFor({ id: "s0", source: "soundcloud", title: "Seed" }, undefined, [], d2);
    expect(d2.plugin).not.toHaveBeenCalled();
  });

  it("an unreadable continuation is a spent one", async () => {
    const d = deps({ sources: () => ["constructor"] });
    const hollow = Buffer.from(JSON.stringify({})).toString("base64");
    await expect(relatedFor({ id: "v0", title: "Seed" }, hollow, [], d)).resolves.toEqual({ autoplay: null, suggestions: [], continuation: "" });
    expect(d.plugin).not.toHaveBeenCalled();
  });
});

describe("Hide unplayable", () => {
  const copyless = (title: string, artists: string[]): SongDescription => ({ title, artists, keys: [] });
  const nocopy = (title: string, artists: string[]) =>
    "nocopy:" + createHash("sha1").update(title + "\n" + artists.join(", ")).digest("hex").slice(0, 16);

  it("an unplayable row is left out while Hide unplayable is on", async () => {
    const d = deps({
      mode: () => "unified", copyOn: (target) => ({ source: target, id: `${target}0` }),
      sources: () => ["youtube", "soundcloud", "lastfm"],
      streams: () => new Set(["soundcloud"]),
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
      plugin: vi.fn(async (id: string): Promise<SongPage> => ({
        songs: id === "soundcloud" ? [copyless("Gone", ["A"]), song("soundcloud", "s1")]
                                   : [song("lastfm", "l1"), copyless("Tag", ["B"])],
      })),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    const rows = [r.autoplay!, ...r.suggestions];
    expect(rows.map((x) => `${x.source ?? "youtube"}:${x.id}`)).toEqual(["youtube:y1", "soundcloud:s1", "youtube:y2"]);
    expect(rows.every((x) => x.playable === undefined)).toBe(true);
  });

  it("off, it stays marked and never becomes autoplay", async () => {
    const d = deps({
      sources: () => ["soundcloud"],
      hideUnplayable: () => false,
      plugin: vi.fn(async (): Promise<SongPage> => ({
        songs: [copyless("Gone", ["A"]), song("soundcloud", "s1"), song("soundcloud", "s2")],
      })),
    });
    const r = await relatedFor({ id: "s0", source: "soundcloud", title: "Seed" }, undefined, [], d);
    expect(r.autoplay?.id).toBe("s1");
    expect(r.autoplay?.playable).toBeUndefined();
    expect(r.suggestions.map((x) => [x.id, x.playable])).toEqual([[nocopy("Gone", ["A"]), false], ["s2", undefined]]);

    const d2 = deps({ sources: () => ["soundcloud"], hideUnplayable: () => false, streams: () => new Set(),
                      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1")] })) });
    const r2 = await relatedFor({ id: "s0", source: "soundcloud", title: "Seed" }, undefined, [], d2);
    expect(r2.autoplay).toBeNull();
    expect(r2.suggestions).toEqual([expect.objectContaining({ id: "s1", source: "soundcloud", playable: false })]);
  });

  it("a private copy's row reaches the queue marked", () => {
    const d = { ...song("soundcloud", "s1"), copy: { source: "soundcloud", id: "s1", pageUrl: "https://soundcloud.com/a/s1",
                                                     privateLink: true, media: "sound" as const } };
    expect(rowOf(d, { hide: false, streams: new Set(["soundcloud"]) })).toMatchObject({ id: "s1", pageUrl: "https://soundcloud.com/a/s1", privateLink: true });
    expect(rowOf(song("soundcloud", "s2"), { hide: false, streams: new Set(["soundcloud"]) })).not.toHaveProperty("privateLink");
  });

  it("a copy-less row gets a stable nocopy id", () => {
    const d = { ...copyless("Song", ["One", "Two"]), duration: 200, album: "LP" };
    const row = rowOf(d, { hide: false, streams: new Set() });
    expect(row).toEqual({ id: nocopy("Song", ["One", "Two"]), title: "Song", channel: "One, Two", duration: 200,
                          thumbnail: "", album: "LP", playable: false });
    expect(row!.id).toMatch(/^nocopy:[0-9a-f]{16}$/);
    expect(rowOf({ ...d }, { hide: false, streams: new Set() })!.id).toBe(row!.id);
    expect(rowOf(copyless("Song", ["One"]), { hide: false, streams: new Set() })!.id).not.toBe(row!.id);
    expect(rowOf(d, { hide: true, streams: new Set() })).toBeNull();
    expect(rowOf(song("youtube", "v1"), { hide: true, streams: new Set() })).toEqual(expect.objectContaining({ id: "v1", source: "youtube" }));
  });
});

describe("songs without a copy", () => {
  const settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
  let queue: MatchQueue | undefined;
  function matching(answer: (side: MatchSide) => Found[] | Promise<Found[]>): Pick<RelatedDeps, "resolve"> {
    const store = lib.songStore();
    const identity = new Identity({ store, settings: () => settings, now: () => Date.now(), log: () => {} });
    const ytm: Matcher = { source: "youtube", match: async (side) => answer(side) };
    queue = new MatchQueue({ matchers: () => [ytm], identity, settings: () => settings, busy: () => false, checks: store,
                             now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: () => {} });
    const q = queue;
    return { resolve: (ds, budgetMs) => resolveDescriptions(ds, { identity, queue: q, mb: async () => null }, budgetMs) };
  }
  const yt = (id: string, title: string): Found => ({ source: "youtube", copy: { source: "youtube", id, media: "sound" },
                                                      side: { title, artists: ["A"], duration: 201, keys: [] } });
  const copyless = (title: string): SongDescription => ({ title, artists: ["A"], duration: 200, keys: [] });
  const lastfm = (songs: SongDescription[]) => vi.fn(async (): Promise<SongPage> => ({ songs }));
  beforeEach(() => lib.setLibraryForTest({ tracks: [], playlists: [] }));
  afterEach(() => { queue?.stop(); lib.closeLibrary(); });

  it("a copy-less recommendation gets a copy within the budget", async () => {
    const d = deps({ sources: () => ["lastfm"], plugin: lastfm([copyless("Song")]), ...matching((side) => [yt("v9", side.title)]) });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect(r.autoplay).toEqual({ id: "v9", title: "Song", channel: "A", duration: 200, thumbnail: "", source: "youtube" });
  });

  it("an unmatched one stays out under Hide unplayable", async () => {
    const d = deps({ sources: () => ["lastfm"], plugin: lastfm([copyless("Song"), copyless("Other")]),
                     ...matching((side) => side.title === "Song" ? [yt("v9", "Song")] : []) });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, [], d);
    expect([r.autoplay, ...r.suggestions].map((x) => x?.id)).toEqual(["v9"]);
  });

  it("a slow match does not hold the page past 5 s", async () => {
    vi.useFakeTimers();
    const d = deps({ sources: () => ["lastfm"], plugin: lastfm([copyless("Slow"), copyless("Fast")]),
                     ...matching((side) => side.title === "Fast" ? [yt("v1", "Fast")] : new Promise<Found[]>(() => {})) });
    let done = false;
    const p = relatedFor({ id: "v0", title: "Seed" }, undefined, [], d).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect([r.autoplay, ...r.suggestions].map((x) => x?.id)).toEqual(["v1"]);
  });

  it("a SoundCloud track with a YouTube copy gets YouTube suggestions too", async () => {
    const youtube = vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("v7"), ytRow("y2")], continuation: "yt-2" }));
    const d = deps({
      mode: () => "unified", sources: () => ["youtube", "soundcloud"], youtube,
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1")] })),
      copyOn: (target, _source, id) => (target === "youtube" && id === "s0" ? { source: "youtube", id: "v7" } : undefined),
    });
    const r = await relatedFor({ id: "s0", source: "soundcloud", title: "Seed" }, undefined, [], d);
    expect(youtube).toHaveBeenCalledWith("v7");
    expect([r.autoplay, ...r.suggestions].map((x) => `${x?.source ?? "youtube"}:${x?.id}`))
      .toEqual(["youtube:y1", "soundcloud:s1", "youtube:y2"]);
    expect(d.youtubeMore).toHaveBeenCalledWith("yt-2");
    youtube.mockClear();
    await relatedFor({ id: "s5", source: "soundcloud", title: "Seed" }, undefined, [], d);
    expect(youtube).not.toHaveBeenCalled();
  });

  it("an excluded song's other copy is left out", async () => {
    const d = deps({
      mode: () => "unified", copyOn: (target) => ({ source: target, id: `${target}0` }),
      sources: () => ["youtube", "soundcloud"],
      youtube: vi.fn(async () => ({ autoplay: ytRow("y1"), suggestions: [ytRow("y2")], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1"), song("soundcloud", "s2")] })),
      copyIdsOf: (_source, id) => (id === "s1" ? ["s1", "v5"] : id === "y2" ? ["y2", "sc:9"] : [id]),
    });
    const r = await relatedFor({ id: "v0", title: "Seed" }, undefined, ["v5", "sc:9"], d);
    expect([r.autoplay, ...r.suggestions].map((x) => x?.id)).toEqual(["y1", "s2"]);
  });

  it("one song from two sources is one row", async () => {
    const d = deps({
      mode: () => "unified", copyOn: (target) => ({ source: target, id: `${target}0` }),
      sources: () => ["youtube", "soundcloud"],
      youtube: vi.fn(async () => ({ autoplay: ytRow("yA"), suggestions: [ytRow("yS")], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "scS"), song("soundcloud", "sc2")] })),
      copyIdsOf: (_source, id) => (id === "yS" || id === "scS" ? ["yS", "scS"] : [id]),
    });
    const r = await relatedFor({ id: "seed", source: "youtube", title: "x" }, undefined, ["other"], d);
    expect([r.autoplay, ...r.suggestions].map((x) => `${x?.source ?? "youtube"}:${x?.id}`))
      .toEqual(["youtube:yA", "soundcloud:scS", "soundcloud:sc2"]);
  });

  it("YouTube's autoplay already played gives way to the first row that plays", async () => {
    const d = deps({
      sources: () => ["youtube", "soundcloud"],
      youtube: vi.fn(async () => ({ autoplay: ytRow("played1"), suggestions: [ytRow("y2"), ytRow("y3")], continuation: "" })),
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "s1")] })),
      copyOn: (target) => (target === "youtube" ? { source: "youtube", id: "vSeed" } : undefined),
    });
    const r = await relatedFor({ id: "nb:1", source: "nullbeat", title: "x" }, undefined, ["played1"], d);
    expect(r.autoplay?.id).toBe("y2");
    expect(r.suggestions.map((x) => x.id)).toEqual(["y3"]);
  });

  it("YouTube's autoplay that is the track's own song gives way to the first row that plays", async () => {
    const d = deps({
      sources: () => ["youtube"],
      youtube: vi.fn(async () => ({ autoplay: ytRow("vSeed"), suggestions: [{ ...ytRow("y1"), playable: false as const }, ytRow("y2")],
                                    continuation: "" })),
      copyOn: () => ({ source: "youtube", id: "vSeed" }),
      hideUnplayable: () => false,
    });
    const r = await relatedFor({ id: "nb:1", source: "nullbeat", title: "x" }, undefined, [], d);
    expect(r.autoplay?.id).toBe("y2");
    expect(r.suggestions.map((x) => x.id)).toEqual(["y1"]);
  });

  it("a row of the track's own song is left out", async () => {
    const d = deps({
      sources: () => ["soundcloud"],
      plugin: vi.fn(async (): Promise<SongPage> => ({ songs: [song("soundcloud", "scSeed"), song("soundcloud", "s2")] })),
      copyOn: () => ({ source: "soundcloud", id: "scSeed" }),
      copyIdsOf: (_source, id) => (id === "nb:1" || id === "scSeed" ? ["nb:1", "scSeed"] : [id]),
    });
    const r = await relatedFor({ id: "nb:1", source: "nullbeat", title: "x" }, undefined, [], d);
    expect([r.autoplay, ...r.suggestions].map((x) => x?.id)).toEqual(["s2"]);
  });
});

describe("suggestionSources", () => {
  const running = [
    { id: "soundcloud", roles: ["recommender" as const] },
    { id: "lastfm", roles: ["recommender" as const, "scrobbler" as const] },
    { id: "nogrant", roles: ["recommender" as const] },
    { id: "plain", roles: [] },
  ];

  it("unset means YouTube and every running recommender", () => {
    expect(suggestionSources(undefined, running)).toEqual(["youtube", "soundcloud", "lastfm", "nogrant"]);
  });

  it("a stored list wins, in its order, keeping only sources that can answer", () => {
    expect(suggestionSources(["lastfm", "youtube", "plain", "gone"], running)).toEqual(["lastfm", "youtube"]);
    expect(suggestionSources([], running)).toEqual([]);
  });
});
