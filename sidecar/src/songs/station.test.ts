import { describe, it, expect, vi, afterEach } from "vitest";
import { stationFor, stationMore, stationReply, type StationDeps } from "./station";
import { relatedTrackOf } from "./related";
import { SuggestMemory } from "./suggest";
import type { RelatedRow } from "./related";
import type { SongDescription } from "./model";
import { PluginCallError, PluginUnavailableError, type SongPage } from "../plugins/manager";

const song = (source: string, id: string, extra: Partial<SongDescription> = {}): SongDescription => ({
  title: `t-${id}`, artists: [`a-${id}`], duration: 200, keys: [],
  copy: { source, id, media: "sound" }, ...extra,
});
const noStation = async (): Promise<SongPage> => { throw new PluginCallError("sc has no station", -32601); };
const seed = { id: "s0", source: "sc", title: "Seed", artists: ["Someone"], duration: 180 };

function deps(over: Partial<StationDeps> = {}): StationDeps {
  return {
    sources: () => ["sc"],
    station: vi.fn(noStation),
    related: vi.fn(async (): Promise<SongPage> => ({ songs: [] })),
    log: () => {},
    random: () => 0,
    excluded: () => false,
    refusal: () => null,
    hideUnplayable: () => true,
    streams: () => new Set(["sc", "st", "rel", "a", "b", "other"]),
    copyOn: (target) => ({ source: target, id: "s0" }),
    ...over,
  };
}

afterEach(() => { vi.useRealTimers(); });

const keys = (rows: { id: string; source?: string }[]) => rows.map((r) => `${r.source}:${r.id}`);

describe("stationFor", () => {
  it("copy-less station rows are matched", async () => {
    const station = vi.fn(async (): Promise<SongPage> => ({
      songs: [{ title: "Gone", artists: ["A"], keys: [] }, { title: "Found", artists: ["A"], keys: [] }, song("sc", "r1")],
    }));
    const resolve = vi.fn(async (ds: SongDescription[], budgetMs?: number) => {
      expect(budgetMs).toBeLessThanOrEqual(5000);
      return ds.map((d) => (d.title === "Found" ? { ...d, copy: { source: "youtube", id: "v1", media: "both" as const } } : d));
    });
    const r = await stationFor(seed, deps({ station, resolve, sources: () => ["st"] }));
    expect(keys(r.tracks)).toEqual(["youtube:v1", "sc:r1"]);
    expect(r.tracks[0]).toMatchObject({ title: "Found", channel: "A" });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("an unplayable row is left out, or kept marked when Hide unplayable is off", async () => {
    const station = vi.fn(async (): Promise<SongPage> => ({
      songs: [{ title: "Gone", artists: ["A"], keys: [] }, song("sc", "r1"), song("off", "o1")], continuation: "p2",
    }));
    const on = await stationFor(seed, deps({ station }));
    expect(on.tracks.map((t) => [t.id, t.playable])).toEqual([["r1", undefined]]);

    const off = await stationFor(seed, deps({ station, hideUnplayable: () => false }));
    expect(off.tracks.map((t) => [t.source, t.playable])).toEqual([[undefined, false], ["sc", undefined], ["off", false]]);
    expect(off.tracks[0].id).toMatch(/^nocopy:[0-9a-f]{16}$/);
    const more = await stationMore(off.continuation, 20, deps({ station, hideUnplayable: () => false }));
    expect(more.tracks).toEqual([]);
  });

  it("a station from station()", async () => {
    const station = vi.fn(async (_id: string, _seed: SongDescription, c?: string): Promise<SongPage> => ({
      songs: c ? [] : [
        song("sc", "s0"),
        song("sc", "r1", { thumbnail: "https://i1.sndcdn.com/a.jpg",
                           copy: { source: "sc", id: "r1", pageUrl: "https://soundcloud.com/x/r1", media: "sound" } }),
        { title: "no copy", artists: [], keys: [] },
        ...Array.from({ length: 24 }, (_, i) => song("sc", `r${i + 2}`)),
      ],
      continuation: "p2",
    }));
    const d = deps({ station });
    const r = await stationFor(seed, d);
    expect(station).toHaveBeenCalledTimes(1);
    expect(station).toHaveBeenCalledWith("sc", expect.objectContaining({
      title: "Seed", artists: ["Someone"], duration: 180, copy: { source: "sc", id: "s0", media: "sound" } }), undefined);
    expect(d.related).not.toHaveBeenCalled();
    expect(r.tracks[0]).toEqual({ id: "r1", title: "t-r1", channel: "a-r1", duration: 200,
                                  thumbnail: "https://i1.sndcdn.com/a.jpg", source: "sc", pageUrl: "https://soundcloud.com/x/r1" });
    expect(r.tracks).toHaveLength(25);
    expect(keys(r.tracks)).not.toContain("sc:s0");
    expect(r.continuation).not.toBe("");
  });

  it("a station from related() alone never repeats", async () => {
    const related = vi.fn(async (_id: string, s: SongDescription, c?: string): Promise<SongPage> => {
      const base = Number(s.copy!.id.replace(/\D/g, "")) || 0;
      const from = c ? Number(c) : base;
      return { songs: ["s0", ...Array.from({ length: 8 }, (_, i) => `r${from + i}`)].map((id) => song("sc", id)),
               continuation: String(from + 4) };
    });
    const station = vi.fn(noStation);
    const d = deps({ station, related, random: () => 0.99 });
    const first = await stationFor(seed, d);
    expect(first.tracks.length).toBeGreaterThanOrEqual(20);
    expect(related.mock.calls[0][1].copy).toEqual({ source: "sc", id: "s0", media: "sound" });
    const returned = new Set(keys(first.tracks));
    expect(returned.has(`sc:${related.mock.calls[1][1].copy!.id}`)).toBe(true);

    const all = [...first.tracks];
    let c = first.continuation;
    for (let i = 0; i < 4 && c; i++) {
      const more = await stationMore(c, 20, d);
      all.push(...more.tracks);
      c = more.continuation;
    }
    expect(all.length).toBeGreaterThan(40);
    expect(new Set(keys(all)).size).toBe(all.length);
    expect(keys(all)).not.toContain("sc:s0");
    expect(station).toHaveBeenCalledTimes(1);
  });

  it("stationMore continues each source", async () => {
    const station = vi.fn(async (id: string, _s: SongDescription, c?: string): Promise<SongPage> => {
      if (id !== "st") throw new PluginCallError(`${id} has no station`, -32601);
      return c === "st-2" ? { songs: [song("st", "x3")] } : { songs: [song("st", "x1"), song("st", "x2")], continuation: "st-2" };
    });
    const related = vi.fn(async (_id: string, s: SongDescription): Promise<SongPage> =>
      ({ songs: [song("rel", `${s.copy!.id}a`), song("rel", `${s.copy!.id}b`)] }));
    const d = deps({ mode: () => "unified", sources: () => ["youtube", "st", "rel"], station, related });
    const first = await stationFor({ ...seed, source: "st" }, d, 4);
    expect(keys(first.tracks)).toEqual(["st:x1", "rel:s0a", "st:x2", "rel:s0b"]);
    station.mockClear(); related.mockClear();

    const more = await stationMore(first.continuation, 4, d);
    expect(station).toHaveBeenCalledWith("st", expect.objectContaining({ copy: { source: "st", id: "s0", media: "sound" } }), "st-2");
    expect(related.mock.calls[0][1].copy!.id).toMatch(/^s0[ab]$/);
    expect(keys(more.tracks).slice(0, 2)).toEqual(["st:x3", `rel:${related.mock.calls[0][1].copy!.id}a`]);
    station.mockClear();

    await stationMore(more.continuation, 4, d);
    expect(station).not.toHaveBeenCalled();
  });

  it("a station whose plugin goes away stops", async () => {
    let off = false;
    const station = vi.fn(async (): Promise<SongPage> => {
      if (off) throw new PluginUnavailableError("SoundCloud is turned off. Turn it on in Settings → Sources.", "disabled");
      return { songs: Array.from({ length: 20 }, (_, i) => song("sc", `r${i}`)), continuation: "p2" };
    });
    const d = deps({ station });
    const first = await stationFor(seed, d);
    off = true;
    const err = await stationMore(first.continuation, 20, d).catch((e) => e);
    expect(err).toBeInstanceOf(PluginUnavailableError);
    expect(err.code).toBe(-32050);
    expect(err.message).toBe("SoundCloud is turned off. Turn it on in Settings → Sources.");
  });

  it("a source that fails beside one that answers is left out", async () => {
    const log = vi.fn();
    const d = deps({
      mode: () => "unified", sources: () => ["a", "b"], log,
      station: vi.fn(async (id: string): Promise<SongPage> => {
        if (id === "b") throw new Error("boom");
        return { songs: [song("a", "a1")] };
      }),
    });
    const r = await stationFor({ ...seed, source: "a" }, d, 1);
    expect(keys(r.tracks)).toEqual(["a:a1"]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("b"));
  });

  it("no source to ask rejects with the no-station code", async () => {
    await expect(stationFor(seed, deps({ sources: () => ["youtube"] })))
      .rejects.toMatchObject({ code: -32051, message: "no source makes stations" });
  });

  it("a seed whose own source cannot recommend rejects with its refusal", async () => {
    const off = new PluginUnavailableError("SoundCloud is turned off. Turn it on in Settings → Sources.", "disabled");
    const refusal = vi.fn((id: string) => (id === "sc" ? off : null));
    const err = await stationFor(seed, deps({ sources: () => ["youtube"], refusal })).catch((e) => e);
    expect(err).toBe(off);
    expect(err.code).toBe(-32050);
    expect(refusal).toHaveBeenCalledWith("sc");
  });

  it("another source makes the station when the seed's own source is off", async () => {
    const refusal = vi.fn(() => new PluginUnavailableError("SoundCloud is turned off. Turn it on in Settings → Sources.", "disabled"));
    const station = vi.fn(async (): Promise<SongPage> => ({ songs: [song("other", "o1")] }));
    const r = await stationFor(seed, deps({ sources: () => ["youtube", "other"], refusal, station }), 1);
    expect(keys(r.tracks)).toEqual(["other:o1"]);
    expect(station).toHaveBeenCalledWith("other", expect.anything(), undefined);
    expect(refusal).not.toHaveBeenCalled();
  });

  it("a stored list that leaves the seed's source out keeps the plain refusal", async () => {
    const off = new PluginUnavailableError("SoundCloud is turned off. Turn it on in Settings → Sources.", "disabled");
    const d = deps({ sources: () => [], excluded: (id) => id === "sc", refusal: () => off });
    await expect(stationFor(seed, d)).rejects.toMatchObject({ code: -32051, message: "no source makes stations" });
  });

  it("a batch settles within 10 s however slow its source", async () => {
    vi.useFakeTimers();
    const station = vi.fn((): Promise<SongPage> => new Promise((res) =>
      setTimeout(() => res({ songs: [song("sc", "s0")], continuation: "more" }), 4_000)));
    let done = false;
    const p = stationFor(seed, deps({ station })).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(done).toBe(true);
    const r = await p;
    expect(r.tracks).toEqual([]);
    expect(r.continuation).not.toBe("");
    expect(station.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("an empty batch that can go on is not the end", () => {
    expect(stationReply({ tracks: [], continuation: "more" })).toEqual({ ok: true, tracks: [], continuation: "more" });
    expect(stationReply({ tracks: [], continuation: "" }))
      .toEqual({ ok: false, error: "No tracks found", code: -32051, tracks: [], continuation: "" });
    const row = { id: "r1", title: "t", channel: "c", duration: 1, thumbnail: "", source: "sc" };
    expect(stationReply({ tracks: [row], continuation: "" })).toEqual({ ok: true, tracks: [row], continuation: "" });
  });

  it("the seed never comes back, however long the station", async () => {
    let page = 0;
    const station = vi.fn(async (): Promise<SongPage> => {
      const from = page++ * 100;
      return { songs: [song("sc", "s0"), ...Array.from({ length: 99 }, (_, i) => song("sc", `r${from + i}`))], continuation: "more" };
    });
    const d = deps({ station });
    let r = await stationFor(seed, d, 100);
    const all = [...r.tracks];
    for (let i = 0; i < 12; i++) {
      r = await stationMore(r.continuation, 100, d);
      all.push(...r.tracks);
    }
    expect(all.length).toBeGreaterThan(1000);
    expect(keys(all)).not.toContain("sc:s0");
  });

  it("one song from two sources plays once, in a batch and across batches", async () => {
    const same: Record<string, string[]> = { a1: ["a1", "b1"], b1: ["a1", "b1"], a2: ["a2", "b2"], b2: ["a2", "b2"],
                                            b3: ["b3", "s0"], s0: ["b3", "s0"] };
    const station = vi.fn(async (id: string, _s: SongDescription, c?: string): Promise<SongPage> => ({
      songs: id === "a" ? (c ? [song("a", "a2")] : [song("a", "a1"), song("a", "a9")])
                        : (c ? [song("b", "b8")] : [song("b", "b1"), song("b", "b3"), song("b", "b2")]),
      continuation: c ? "" : "p2",
    }));
    const d = deps({ mode: () => "unified", sources: () => ["a", "b"], station, copyIdsOf: (_source, id) => same[id] ?? [id] });
    const first = await stationFor(seed, d, 3);
    expect(keys(first.tracks)).toEqual(["a:a1", "b:b2", "a:a9"]);
    const more = await stationMore(first.continuation, 20, d);
    expect(keys(more.tracks)).toEqual(["b:b8"]);
  });

  it("a spent or unreadable continuation ends the station", async () => {
    const d = deps();
    await expect(stationMore("", 20, d)).resolves.toEqual({ tracks: [], continuation: "" });
    await expect(stationMore("not base64 json", 20, d)).resolves.toEqual({ tracks: [], continuation: "" });
    expect(d.station).not.toHaveBeenCalled();
  });
});

describe("station modes", () => {
  const page = (source: string, ids: string[], continuation?: string): SongPage =>
    ({ songs: ids.map((id) => song(source, id)), ...(continuation ? { continuation } : {}) });
  const later = <T>(ms: number, v: T) => new Promise<T>((res) => setTimeout(() => res(v), ms));
  const yt = (id: string, artist = `ya-${id}`): RelatedRow => ({ id, title: `y-${id}`, channel: artist, duration: 100, thumbnail: "" });

  it("Follow source: the seed's own source, else the others in order", async () => {
    const station = vi.fn(async (id: string): Promise<SongPage> => page(id, id === "sc" ? ["r1"] : ["o1"]));
    const r = await stationFor(seed, deps({ sources: () => ["other", "sc"], station }), 1);
    expect(keys(r.tracks)).toEqual(["sc:r1"]);
    expect(station).toHaveBeenCalledTimes(1);

    const none = vi.fn(async (id: string): Promise<SongPage> => page(id, id === "sc" ? ["s0"] : ["o1"]));
    const r2 = await stationFor(seed, deps({ sources: () => ["other", "sc"], station: none }), 1);
    expect(keys(r2.tracks)).toEqual(["other:o1"]);
  });

  it("In order: the first source in order, kept for the station's life, then the next from the last song given", async () => {
    vi.useFakeTimers();
    const station = vi.fn((id: string, s: SongDescription, c?: string): Promise<SongPage> => id === "a"
      ? later(2_000, c ? page("a", ["a3"]) : page("a", ["a1", "a2"], "a-2"))
      : Promise.resolve(page("b", [`b-${s.copy!.id}`])));
    const d = deps({ mode: () => "order", sources: () => ["a", "b"], station,
                     copyOn: (target, _source, id) => ({ source: target, id }) });
    const p = stationFor({ ...seed, source: "x" }, d, 2);
    await vi.advanceTimersByTimeAsync(2_000);
    const first = await p;
    expect(keys(first.tracks)).toEqual(["a:a1", "a:a2"]);
    station.mockClear();
    const p2 = stationMore(first.continuation, 20, d);
    await vi.advanceTimersByTimeAsync(2_000);
    const more = await p2;
    expect(keys(more.tracks)).toEqual(["a:a3", "b:b-a3"]);
    expect(station).toHaveBeenLastCalledWith("b", expect.objectContaining({ copy: { source: "b", id: "a3", media: "sound" } }), undefined);
  });

  it("In order: a source above still out after 4 s gives way", async () => {
    vi.useFakeTimers();
    const station = vi.fn((id: string): Promise<SongPage> => id === "a" ? later(6_000, page("a", ["a1"])) : Promise.resolve(page("b", ["b1"])));
    const d = deps({ mode: () => "order", sources: () => ["a", "b"], station });
    let done = false;
    const p = stationFor({ ...seed, source: "x" }, d, 1).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(3_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(keys((await p).tracks)).toEqual(["b:b1"]);
  });

  it("Unified: YouTube joins through its song radio for the song's YouTube copy, taking turns with the rest", async () => {
    const youtube = vi.fn(async (v: string) => v === "vSeed"
      ? [yt("vSeed"), yt("y1", "Same"), yt("y2", "Same"), yt("y3", "Other")] : [yt("y9")]);
    const station = vi.fn(async (): Promise<SongPage> => page("sc", ["r1"]));
    const d = deps({ mode: () => "unified", sources: () => ["youtube", "sc"], station, youtube, memory: new SuggestMemory(),
                     copyOn: (target) => (target === "youtube" ? { source: "youtube", id: "vSeed" } : undefined) });
    const r = await stationFor(seed, d, 4);
    expect(youtube).toHaveBeenCalledWith("vSeed");
    expect(keys(r.tracks)).toEqual(["youtube:y1", "sc:r1", "youtube:y2", "youtube:y3"]);
    youtube.mockClear();
    await stationMore(r.continuation, 4, d);
    expect(youtube).toHaveBeenCalledWith("y3");
  });

  it("Unified: one row from each source in turn across batches; a source is asked again only when its rows run out", async () => {
    const station = vi.fn(async (id: string, _s: SongDescription, c?: string): Promise<SongPage> => id === "a"
      ? (c ? page("a", ["a7", "a8"]) : page("a", ["a1", "a2", "a3", "a4", "a5", "a6"], "a-2"))
      : page("b", ["b1", "b2", "b3"]));
    const d = deps({ mode: () => "unified", sources: () => ["a", "b"], station });
    const first = await stationFor({ ...seed, source: "x" }, d, 4);
    expect(keys(first.tracks)).toEqual(["a:a1", "b:b1", "a:a2", "b:b2"]);
    station.mockClear();
    const second = await stationMore(first.continuation, 4, d);
    expect(keys(second.tracks)).toEqual(["a:a3", "b:b3", "a:a4", "a:a5"]);
    expect(station).not.toHaveBeenCalled();
    const third = await stationMore(second.continuation, 4, d);
    expect(keys(third.tracks)).toEqual(["a:a6", "a:a7", "a:a8"]);
    expect(station).toHaveBeenCalledTimes(1);
    expect(station).toHaveBeenCalledWith("a", expect.anything(), "a-2");
    expect(third.continuation).toBe("");
  });

  it("Unified: a source still out 3 s after the first answer waits for the next batch", async () => {
    vi.useFakeTimers();
    const station = vi.fn((id: string): Promise<SongPage> => id === "a" ? later(8_000, page("a", ["a1"])) : Promise.resolve(page("b", ["b1"])));
    const d = deps({ mode: () => "unified", sources: () => ["a", "b"], station });
    let done = false;
    const p = stationFor({ ...seed, source: "x" }, d, 1).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(keys(r.tracks)).toEqual(["b:b1"]);
    expect(Object.keys(JSON.parse(Buffer.from(r.continuation, "base64").toString("utf8")).sources)).toContain("a");
  });

  it("an imported file's station asks the other sources about the song's copies on them", async () => {
    const youtube = vi.fn(async () => [yt("y1"), yt("y2")]);
    const d = deps({ mode: () => "order", sources: () => ["youtube"], youtube, memory: new SuggestMemory(),
                     copyOn: (target, source, id) => target === "youtube" && source === "downloaded" && id === "local-1"
                       ? { source: "youtube", id: "v1" } : undefined });
    const t = relatedTrackOf({ id: "local-1", title: "File" })!;
    expect(t.source).toBe("downloaded");
    const r = await stationFor(t, d, 2);
    expect(youtube).toHaveBeenCalledWith("v1");
    expect(keys(r.tracks)).toEqual(["youtube:y1", "youtube:y2"]);
  });

  it("a YouTube song's station asks YouTube with the song itself", async () => {
    const youtube = vi.fn(async () => [yt("y1")]);
    const d = deps({ mode: () => "unified", sources: () => ["youtube"], youtube });
    const r = await stationFor({ id: "v0", source: "youtube", title: "Seed" }, d, 1);
    expect(youtube).toHaveBeenCalledWith("v0");
    expect(keys(r.tracks)).toEqual(["youtube:y1"]);
  });

  it("a source with no copy of the song is skipped; none with one is no fault", async () => {
    const log = vi.fn();
    const d = deps({ mode: () => "order", sources: () => ["a"], copyOn: () => undefined, log });
    await expect(stationFor({ ...seed, source: "x" }, d)).rejects.toMatchObject({ code: -32051 });
    expect(d.station).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('[suggest] a: no copy of "Seed"');
  });
});
