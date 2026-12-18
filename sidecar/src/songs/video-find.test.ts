import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { findVideo, linkVerdict, pairVideo, pictureMatchers, type FindDeps, type FindSong, type VideoMatcher } from "./video-find";
import { normalizeSide, type MatchSide } from "./match";
import type { Considered, Found } from "./identity";
import type { StoredKey, StoredLink } from "./model";
import type { MusicWatchInfo } from "../innertube";
import type { VideoRow } from "./youtube-match";
import type { IdentitySettings, VideoSettings } from "../settings";

const DAY = 24 * 3600 * 1000;
const NOW = 100 * DAY;
const SONG: MatchSide = { title: "Song", artists: ["A"], duration: 200, keys: [] };
const ISRC: StoredKey = { kind: "isrc", value: "USRC17607839", how: "declared", copy: "deezer:1" };

const video = (source: string, id: string, title = "Song (Official Video)", o: Partial<MatchSide> = {}): Found =>
  ({ source, copy: { source, id, media: "both" }, side: { title, artists: ["A"], duration: 205, videoType: "omv", keys: [], ...o } });
const copy = (source: string, id: string): Found =>
  ({ source, copy: { source, id, media: "both" }, side: { title: "Song", artists: ["A"], duration: 201, keys: [] } });
const atv = (counterpart: Partial<MusicWatchInfo> | null = {}): MusicWatchInfo => ({
  videoId: "atv1", type: "ATV", title: "Song", artist: "A", cover: "",
  ...(counterpart ? { counterpart: { videoId: "omv1", type: "OMV", title: "Song (Official Video)", artist: "A", cover: "", ...counterpart } } : {}),
});

function world(o: {
  merge?: IdentitySettings["merge"]; videoOrder?: string[]; song?: Partial<FindSong>; rows?: Record<string, Found[]>;
  hang?: string[]; info?: MusicWatchInfo; searched?: number; considered?: Considered["result"]; slow?: number; paused?: string[];
  stored?: MusicWatchInfo; videos?: VideoRow[];
} = {}) {
  const links: StoredLink[] = [], asked: string[] = [], considered: Found[] = [], marks: Array<[string, number]> = [];
  const matcher = (source: string): VideoMatcher => ({
    source,
    match: vi.fn(async (_side: MatchSide, p: { picture: true }) => {
      expect(p.picture).toBe(true);
      asked.push(source);
      if (o.hang?.includes(source)) return new Promise<Found[]>(() => {});
      if (o.slow) await new Promise((ok) => setTimeout(ok, o.slow));
      return o.rows?.[source] ?? [];
    }),
  });
  const sources = Object.keys({ ...(o.rows ?? {}), ...Object.fromEntries((o.hang ?? []).map((s) => [s, []])) });
  const counterpart = vi.fn(async () => o.info);
  const searches: Array<[string, string]> = [];
  const searchPair = vi.fn(async (videoId: string, query: string, pick: (rows: VideoRow[]) => VideoRow | undefined) => {
    searches.push([videoId, query]);
    const r = pick(o.videos ?? []);
    return r && { videoId, type: "ATV", title: "", artist: "", cover: "",
                  counterpart: { videoId: r.id, type: "OMV", title: r.title, artist: r.artists?.[0] ?? "", artists: r.artists, cover: "" } };
  });
  const deps: FindDeps = {
    song: () => ({ songId: "song:a", side: SONG, youtube: "atv1", linked: [], ...o.song }),
    matchers: () => sources.map(matcher),
    counterpart,
    stored: () => o.stored,
    searchPair,
    consider: vi.fn(async (f: Found): Promise<Considered> => { considered.push(f); return { result: o.considered ?? "merged", songId: "song:a" }; }),
    link: (l) => links.push(l),
    settings: (): IdentitySettings & VideoSettings => ({ merge: o.merge ?? "likely", matchBySound: "played", groupInSearch: true,
      videoRanking: "order", videoOrder: o.videoOrder ?? null, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace" }),
    searched: () => o.searched,
    markSearched: (songId, at) => marks.push([songId, at]),
    now: () => NOW,
    paused: (source) => (o.paused ?? []).includes(source),
    log: vi.fn(),
  };
  return { deps, links, asked, considered, marks, counterpart, searches };
}

afterEach(() => { vi.useRealTimers(); });

describe("findVideo", () => {
  it("an ATV's counterpart becomes a link under Likely", async () => {
    const w = world({ info: atv(), rows: { youtube: [video("youtube", "other")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("link");
    expect(w.counterpart).toHaveBeenCalledWith("atv1");
    expect(w.links).toEqual([{ songId: "song:a", source: "youtube", id: "omv1", map: [],
                               data: { how: "counterpart", state: "linked", at: NOW, title: "Song (Official Video)" } }]);
    expect(w.asked).toEqual([]);
    expect(w.marks).toEqual([["song:a", NOW]]);
  });

  it("under Exact only a counterpart links, as a shared ISRC does; a likely music video does not", async () => {
    const paired = world({ merge: "exact", info: atv() });
    expect(await findVideo({ id: "atv1" }, paired.deps)).toBe("link");
    expect(paired.links[0].data.how).toBe("counterpart");

    const likely = world({ merge: "exact", rows: { youtube: [video("youtube", "v1")] } });
    expect(await findVideo({ id: "atv1" }, likely.deps)).toBe("none");
    expect(likely.links).toEqual([]);

    const keyed = world({ merge: "exact", song: { side: { ...SONG, keys: [ISRC] } },
                          rows: { youtube: [video("youtube", "v1", "Song (Official Video)", { keys: [ISRC], duration: 260 })] } });
    expect(await findVideo({ id: "atv1" }, keyed.deps)).toBe("link");
    expect(keyed.links[0]).toMatchObject({ source: "youtube", id: "v1", data: { how: "isrc" } });
  });

  it("Off finds nothing", async () => {
    const w = world({ merge: "off", info: atv(), rows: { youtube: [video("youtube", "v1")], vimeo: [copy("vimeo", "c1")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("none");
    expect([w.asked, w.counterpart.mock.calls, w.links, w.considered, w.marks]).toEqual([[], [], [], [], []]);
  });

  it("a same-recording hit is considered as a copy, not linked", async () => {
    const w = world({ rows: { vimeo: [copy("vimeo", "c1"), copy("vimeo", "c2")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("copy");
    expect(w.considered.map((f) => f.copy.id)).toEqual(["c1"]);
    expect(w.links).toEqual([]);
  });

  it("a music video after a copy in one answer is linked, and the copy is never considered", async () => {
    const w = world({ rows: { vimeo: [copy("vimeo", "c1"), video("vimeo", "v1")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("link");
    expect(w.links.map((l) => l.id)).toEqual(["v1"]);
    expect(w.considered).toEqual([]);
  });

  it("one copy is considered per find", async () => {
    const w = world({ considered: "offered", videoOrder: ["vimeo", "dailymotion"],
                      rows: { vimeo: [copy("vimeo", "c1"), copy("vimeo", "c2")], dailymotion: [copy("dailymotion", "c3")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("none");
    expect(w.considered.map((f) => f.copy.id)).toEqual(["c1"]);
    expect(w.asked).toEqual(["vimeo", "dailymotion"]);
  });

  it("an upload or an art track from a videos search is never considered, and the answer marks the song", async () => {
    const typed = (id: string, videoType: "ugc" | "atv"): Found => ({ ...copy("youtube", id), side: { ...copy("youtube", id).side, videoType } });
    const w = world({ rows: { youtube: [typed("lyric", "ugc"), typed("atv2", "atv")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("none");
    expect(w.considered).toEqual([]);
    expect(w.marks).toEqual([["song:a", NOW]]);
  });

  it("while YouTube is paused its counterpart is not asked", async () => {
    const w = world({ info: atv(), paused: ["youtube"] });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("none");
    expect(w.counterpart).not.toHaveBeenCalled();
    expect(w.links).toEqual([]);
  });

  it("a stored pairing links with no request, even when the song was searched within 30 days or YouTube is paused", async () => {
    for (const o of [{ searched: NOW - 3 * DAY }, { paused: ["youtube"] }, {}]) {
      const w = world({ stored: atv(), rows: { youtube: [video("youtube", "other")] }, ...o });
      expect(await findVideo({ id: "atv1" }, w.deps)).toBe("link");
      expect(w.counterpart).not.toHaveBeenCalled();
      expect(w.asked).toEqual([]);
      expect(w.links.map((l) => [l.id, l.data.how, l.data.title])).toEqual([["omv1", "counterpart", "Song (Official Video)"]]);
    }
  });

  it("a stored pairing already linked, or with no music video, leaves the find as it was", async () => {
    const linked = world({ stored: atv(), searched: NOW - 3 * DAY, song: { linked: ["youtube:omv1"] } });
    expect(await findVideo({ id: "atv1" }, linked.deps)).toBe("none");
    expect(linked.links).toEqual([]);
    const lone = world({ stored: atv(null), searched: NOW - 3 * DAY });
    expect(await findVideo({ id: "atv1" }, lone.deps)).toBe("none");
    expect(lone.counterpart).not.toHaveBeenCalled();
  });

  it("a play links YouTube Music's pairing: as kept with no request, else asked once when asking is allowed", async () => {
    const stored = world({ stored: atv() });
    expect(await pairVideo({ id: "atv1" }, stored.deps, false)).toBe(true);
    expect(stored.counterpart).not.toHaveBeenCalled();
    expect(stored.links.map((l) => l.id)).toEqual(["omv1"]);
    const asked = world({ info: atv() });
    expect(await pairVideo({ id: "atv1" }, asked.deps, false)).toBe(false);
    expect(asked.counterpart).not.toHaveBeenCalled();
    expect(await pairVideo({ id: "atv1" }, asked.deps, true)).toBe(true);
    expect(asked.counterpart).toHaveBeenCalledWith("atv1");
    expect(asked.asked).toEqual([]);
    const paused = world({ info: atv(), paused: ["youtube"] });
    expect(await pairVideo({ id: "atv1" }, paused.deps, true)).toBe(false);
    expect(paused.counterpart).not.toHaveBeenCalled();
    const off = world({ stored: atv(), merge: "off" });
    expect(await pairVideo({ id: "atv1" }, off.deps, true)).toBe(false);
  });

  const FLAMINGO: MatchSide = { title: "Flamingo", artists: ["Kenshi Yonezu"], duration: 196, keys: [] };
  const flamingoVideos: VideoRow[] = JSON.parse(readFileSync(resolve(__dirname, "fixtures/ytm-videos-flamingo.json"), "utf8"));
  const guestAtv: MusicWatchInfo = { videoId: "atv1", type: "ATV", title: "Flamingo", artist: "Kenshi Yonezu", cover: "" };

  it("a guest's play of an art track searches YouTube Music's videos once and links the official video as its counterpart", async () => {
    const w = world({ info: guestAtv, song: { side: FLAMINGO }, videos: flamingoVideos });
    expect(await pairVideo({ id: "atv1" }, w.deps, true, "search")).toBe(true);
    expect(w.searches).toEqual([["atv1", "Kenshi Yonezu Flamingo"]]);
    expect(w.links.map((l) => [l.id, l.data?.how])).toEqual([["Uh6dkL1M9DM", "counterpart"]]);
    expect(w.asked).toEqual([]);
  });

  it("a guest's search links nothing for a cover or another song's video, and runs only for a played art track", async () => {
    const covers = world({ info: guestAtv, song: { side: FLAMINGO }, videos: flamingoVideos.filter((r) => r.id !== "Uh6dkL1M9DM") });
    expect(await pairVideo({ id: "atv1" }, covers.deps, true, "search")).toBe(false);
    expect(covers.searches).toHaveLength(1);
    expect(covers.links).toEqual([]);
    const remix = world({ info: guestAtv, song: { side: { ...FLAMINGO, title: "Flamingo (Remix)" } }, videos: flamingoVideos });
    expect(await pairVideo({ id: "atv1" }, remix.deps, true, "search")).toBe(false);
    expect(remix.links).toEqual([]);
    const notPlayed = world({ info: guestAtv, song: { side: FLAMINGO }, videos: flamingoVideos });
    expect(await pairVideo({ id: "atv1" }, notPlayed.deps, false, "search")).toBe(false);
    const omv = world({ info: { ...guestAtv, type: "OMV" }, song: { side: FLAMINGO }, videos: flamingoVideos });
    expect(await pairVideo({ id: "atv1" }, omv.deps, true, "search")).toBe(false);
    const signedIn = world({ info: guestAtv, song: { side: FLAMINGO }, videos: flamingoVideos });
    expect(await pairVideo({ id: "atv1" }, signedIn.deps, true)).toBe(false);
    expect([notPlayed.searches, omv.searches, signedIn.searches]).toEqual([[], [], []]);
  });

  it("a counterpart already linked, or one that is no music video, is passed over", async () => {
    const linked = world({ info: atv(), song: { linked: ["youtube:omv1"] } });
    expect(await findVideo({ id: "atv1" }, linked.deps)).toBe("none");
    const ugc = world({ info: atv({ type: "UGC" }) });
    expect(await findVideo({ id: "atv1" }, ugc.deps)).toBe("none");
    const omv = world({ info: { ...atv(), type: "OMV" } });
    expect(await findVideo({ id: "atv1" }, omv.deps)).toBe("none");
    expect([linked.links, ugc.links, omv.links]).toEqual([[], [], []]);
  });

  it("a second find of a song while one runs awaits it", async () => {
    vi.useFakeTimers();
    const w = world({ slow: 1000, rows: { youtube: [video("youtube", "v1")] } });
    const a = findVideo({ id: "atv1" }, w.deps), b = findVideo({ id: "atv1" }, w.deps);
    await vi.advanceTimersByTimeAsync(1000);
    expect([await a, await b]).toEqual(["link", "link"]);
    expect(w.asked).toEqual(["youtube"]);
    expect(w.links).toHaveLength(1);
  });

  it("a find is marked only when a source answered", async () => {
    const empty = world({ rows: { youtube: [] } });
    expect(await findVideo({ id: "atv1" }, empty.deps)).toBe("none");
    expect(empty.marks).toEqual([["song:a", NOW]]);
    vi.useFakeTimers();
    const silent = world({ hang: ["youtube"] });
    const found = findVideo({ id: "atv1" }, silent.deps);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await found).toBe("none");
    expect(silent.marks).toEqual([]);
  });

  it("a video already linked to the song is passed over", async () => {
    const w = world({ song: { linked: ["youtube:v1"] }, rows: { youtube: [video("youtube", "v1"), video("youtube", "v2")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("link");
    expect(w.links.map((l) => l.id)).toEqual(["v2"]);
  });

  it("matchers are asked in Video order and stop at the first link", async () => {
    const w = world({ videoOrder: ["vimeo", "dailymotion", "youtube"],
                      rows: { youtube: [video("youtube", "y1")], vimeo: [], dailymotion: [video("dailymotion", "d1")] } });
    expect(await findVideo({ id: "atv1" }, w.deps)).toBe("link");
    expect(w.asked).toEqual(["vimeo", "dailymotion"]);
    expect(w.links.map((l) => `${l.source}:${l.id}`)).toEqual(["dailymotion:d1"]);
  });

  it("a song searched 3 days ago is not searched again; after 31 days it is", async () => {
    const recent = world({ searched: NOW - 3 * DAY, rows: { youtube: [video("youtube", "v1")] } });
    expect(await findVideo({ id: "atv1" }, recent.deps)).toBe("none");
    expect([recent.asked, recent.marks]).toEqual([[], []]);
    const old = world({ searched: NOW - 31 * DAY, rows: { youtube: [video("youtube", "v1")] } });
    expect(await findVideo({ id: "atv1" }, old.deps)).toBe("link");
    expect(old.marks).toEqual([["song:a", NOW]]);
  });

  it("a matcher hanging 10 s is passed over", async () => {
    vi.useFakeTimers();
    const w = world({ videoOrder: ["vimeo", "youtube"], hang: ["vimeo"], rows: { youtube: [video("youtube", "v1")] } });
    const found = findVideo({ id: "atv1" }, w.deps);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(w.asked).toEqual(["vimeo"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await found).toBe("link");
    expect(w.asked).toEqual(["vimeo", "youtube"]);
  });

  it("the whole find stops at 30 s", async () => {
    vi.useFakeTimers();
    const w = world({ videoOrder: ["a", "b", "c", "youtube"], hang: ["a", "b", "c"], rows: { youtube: [video("youtube", "v1")] } });
    const found = findVideo({ id: "atv1" }, w.deps);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await found).toBe("none");
    expect(w.asked).toEqual(["a", "b", "c"]);
    expect(w.marks).toEqual([]);
  });
});

describe("linkVerdict", () => {
  const song = normalizeSide(SONG);
  const of = (title: string, o: Partial<MatchSide> = {}) => normalizeSide({ title, artists: ["A"], duration: 205, videoType: "omv", keys: [], ...o });

  it("a music video with another title is refused", () => {
    expect(linkVerdict(song, of("Other Song (Official Video)"), [], "likely")).toEqual({ link: false, how: "likely", why: "title differs" });
  });

  it("a live video is refused", () => {
    expect(linkVerdict(song, of("Song (Live at Wembley)"), [], "likely")).toMatchObject({ link: false, why: "version differs" });
  });

  it("a music video 40 s longer still links", () => {
    expect(linkVerdict(song, of("Song (Official Video)", { duration: 240 }), [], "likely")).toMatchObject({ link: true, how: "likely" });
    expect(linkVerdict(song, of("Song (Official Video)", { duration: undefined }), [], "likely")).toMatchObject({ link: true });
  });

  it("another artist's video of the title is refused", () => {
    expect(linkVerdict(song, of("Song (Official Video)", { artists: ["B"] }), [], "likely")).toMatchObject({ link: false, why: "artist differs" });
  });

  it("versions are compared as sets", () => {
    const keyed = (versions: string[], n: ReturnType<typeof normalizeSide>) => ({ ...n, versions, keys: [ISRC] });
    expect(linkVerdict(keyed(["live", "remix"], song), keyed(["remix", "live"], of("Song")), [], "exact")).toMatchObject({ link: true, how: "isrc" });
  });

  it("Off links nothing, not even a counterpart", () => {
    expect(linkVerdict(song, of("Song (Official Video)"), [], "off", { counterpart: true })).toMatchObject({ link: false });
  });
});

describe("pictureMatchers", () => {
  const m = (source: string): VideoMatcher => ({ source, match: vi.fn(async (_s, o) => { o.request?.(); return [video(source, "x")]; }) });
  const src = (id: string, o: { video?: boolean; roles?: string[]; plugin?: string } = {}) =>
    ({ id, pluginId: o.plugin ?? id, roles: o.roles ?? ["stream", "matcher"], video: o.video ?? true });

  it("YouTube, then each matcher source with video, each through the gate", async () => {
    const plugins: Record<string, VideoMatcher> = {};
    const gated: string[] = [];
    const out = pictureMatchers({
      sources: [src("vimeo"), src("nofilm", { video: false }), src("stream", { roles: ["stream"] })],
      youtube: m("youtube"), plugin: (id) => (plugins[id] = m(id)),
      gate: async (source, ask) => { gated.push(source); if (source === "youtube") throw new Error("resting"); return ask({ request: () => {} }); },
    });
    expect(out.map((x) => x.source)).toEqual(["youtube", "vimeo"]);
    await expect(out[0].match(SONG, { picture: true })).rejects.toThrow("resting");
    expect(await out[1].match(SONG, { picture: true })).toEqual([video("vimeo", "x")]);
    expect(gated).toEqual(["youtube", "vimeo"]);
    expect(plugins.vimeo.match).toHaveBeenCalledWith(SONG, expect.objectContaining({ picture: true, request: expect.any(Function) }));
  });
});
