import type { SearchResult } from "../innertube";
import type { Found, MatchCall, Matcher } from "./identity";
import type { VideoMatcher } from "./video-find";
import { compareSongs, normalizeSide, searchesUploader, searchText, type MatchSide, type Normalized } from "./match";

export const CANARY_QUERY = "Daft Punk Get Lucky";
const ISRC_KEEP = 3;
const TEXT_KEEP = 10;

export interface YoutubeMatchDeps { search(query: string, signal?: AbortSignal): Promise<SearchResult[]> }

function found(r: SearchResult): Found {
  return {
    source: "youtube",
    copy: { source: "youtube", id: r.id, media: "sound" },
    side: {
      title: r.title,
      artists: Array.isArray(r.artists) ? r.artists : [],
      ...(r.channel ? { channel: r.channel } : {}),
      ...(r.duration > 0 ? { duration: r.duration } : {}),
      videoType: "atv",
      keys: [],
    },
  };
}

const RATED = ["clean", "explicit"];
const linkable = (mine: Normalized, theirs: Normalized) =>
  theirs.edits.every((e) => mine.edits.includes(e)) && RATED.every((e) => mine.edits.includes(e) === theirs.edits.includes(e));
const near = (mine: Normalized, theirs: Normalized) => compareSongs(mine, theirs).level !== "none";

export function youtubeMatcher(deps: YoutubeMatchDeps): Matcher {
  const search = (query: string, call?: MatchCall) => { call?.request?.(); return deps.search(query, call?.signal); };
  const byText = async (side: MatchSide, call?: MatchCall): Promise<Found[]> => {
    const query = searchText(side);
    if (!query) return [];
    let rows = (await search(query, call)).filter((r) => r?.id);
    if (!rows.length && searchesUploader(side)) rows = (await search(searchText({ ...side, channel: undefined }), call)).filter((r) => r?.id);
    return rows.slice(0, TEXT_KEEP).map((r) => found(r));
  };
  return {
    source: "youtube",
    usesKeys: true,
    canary: async (call) => (await search(CANARY_QUERY, call)).some((r) => r?.id),
    async match(side: MatchSide, call?: MatchCall): Promise<Found[]> {
      const key = side.keys.find((k) => k.kind === "isrc" && k.how === "declared")
        ?? side.keys.find((k) => k.kind === "isrc" && k.how === "deezer");
      if (!key) return byText(side, call);
      const me = normalizeSide(side);
      const passed = (await search(key.value, call))
        .filter((r) => r?.id)
        .map((r) => { const f = found(r); return { f, n: normalizeSide(f.side) }; })
        .filter((x) => near(me, x.n))
        .slice(0, ISRC_KEEP);
      if (!passed.length) return byText(side, call);
      if (key.how === "declared" && passed.length === 1 && linkable(me, passed[0].n)) passed[0].f.linkKey = true;
      return passed.map((x) => x.f);
    },
  };
}

export type VideoRow = SearchResult & { videoType?: string };
export interface YoutubeVideoDeps { searchVideos(query: string, signal?: AbortSignal): Promise<VideoRow[]> }

const VIDEO_TYPES: Record<string, "omv" | "atv"> = { OMV: "omv", ATV: "atv" };
type VideoType = "omv" | "atv" | "ugc";
const typeOf = (r: VideoRow): VideoType => VIDEO_TYPES[r.videoType ?? ""] ?? "ugc";
const RANK: Record<VideoType, number> = { omv: 0, atv: 1, ugc: 2 };

export function videoQueries(side: MatchSide): string[] {
  const n = normalizeSide(side);
  const own = searchText(side);
  const bare = n.title ? searchText({ title: n.title, artists: n.artists.length ? n.artists : n.uploader ?? [], keys: [] }) : "";
  const akas = (side.aka ?? []).map((a) => searchText({ ...side, title: a.title, ...(a.artists?.length ? { artists: a.artists } : {}) }));
  const out: string[] = [];
  for (const q of [own, bare, ...akas]) if (q && !out.some((x) => x.toLowerCase() === q.toLowerCase())) out.push(q);
  return out;
}

export function youtubeVideoMatcher(deps: YoutubeVideoDeps): VideoMatcher {
  return {
    source: "youtube",
    async match(side, o) {
      const queries = videoQueries(side);
      const rows = new Map<string, VideoRow>();
      for (const q of queries) {
        o.request?.();
        const got = (await deps.searchVideos(`${q} official video`, o.signal)).filter((r) => r?.id);
        for (const r of got) rows.set(r.id, r);
        if (got.some((r) => typeOf(r) !== "ugc")) break;
      }
      return [...rows.values()].sort((a, b) => RANK[typeOf(a)] - RANK[typeOf(b)]).slice(0, TEXT_KEEP).map((r) => {
        const f = found(r);
        return { ...f, copy: { ...f.copy, media: "both" as const }, side: { ...f.side, videoType: typeOf(r) } };
      });
    },
  };
}
