// SponsorBlock segments for a video, from sponsor.ajay.app's hashed lookup.
import { createHash } from "node:crypto";
import { keptAliveFetch } from "./proxy";

export const SB_API = "https://sponsor.ajay.app/api/skipSegments/";
// every category with a time range; the UI picks which of them skip
export const SB_CATEGORIES = [
  "music_offtopic", "sponsor", "selfpromo", "interaction", "intro", "outro", "preview", "hook", "filler",
] as const;

export type Segment = { start: number; end: number; category: string; uuid: string; videoDuration: number };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
// the prefix length the API recommends; one prefix answers for dozens of videos
const PREFIX_LEN = 4;
const TIMEOUT_MS = 6000;
const CACHE_MAX = 300;
// a found list is kept an hour, a miss five minutes: new submissions show up
const HIT_TTL_MS = 3600_000;
const MISS_TTL_MS = 300_000;
const MIN_LENGTH = 0.5;

/** The hashed request: only a sha256 prefix of the id leaves the machine. */
export function lookupUrl(videoId: string): string {
  const prefix = createHash("sha256").update(videoId).digest("hex").slice(0, PREFIX_LEN);
  const q = new URLSearchParams({
    categories: JSON.stringify(SB_CATEGORIES),
    actionTypes: JSON.stringify(["skip"]),
  });
  return `${SB_API}${prefix}?${q}`;
}

/** This video's ranges out of a hashed answer, in time order. */
export function parseSegments(body: unknown, videoId: string): Segment[] {
  if (!Array.isArray(body)) return [];
  const hit = body.find((v: any) => v?.videoID === videoId);
  const out: Segment[] = [];
  for (const s of hit?.segments ?? []) {
    const [start, end] = Array.isArray(s?.segment) ? s.segment.map(Number) : [NaN, NaN];
    if (!Number.isFinite(start) || !Number.isFinite(end) || end - start <= MIN_LENGTH || start < 0) continue;
    if (s.actionType && s.actionType !== "skip") continue;
    if (!SB_CATEGORIES.includes(s.category)) continue;
    out.push({ start, end, category: String(s.category), uuid: String(s.UUID ?? ""),
              videoDuration: Number(s.videoDuration) > 0 ? Number(s.videoDuration) : 0 });
  }
  return out.sort((a, b) => a.start - b.start);
}

type Fetch = typeof fetch;
const cache = new Map<string, { at: number; segs: Segment[] }>();
const inflight = new Map<string, Promise<Segment[]>>();

export function clearSegmentCache(): void { cache.clear(); inflight.clear(); }

/** A video's segments, cached per id. A failure is an empty list and is not cached. */
export async function getSegments(videoId: string, fetchImpl: Fetch = fetch, now = Date.now): Promise<Segment[]> {
  if (typeof videoId !== "string" || !VIDEO_ID.test(videoId)) return [];
  const known = cache.get(videoId);
  if (known && now() - known.at < (known.segs.length ? HIT_TTL_MS : MISS_TTL_MS)) return known.segs;
  cache.delete(videoId);
  const pending = inflight.get(videoId);
  if (pending) return pending;
  const p = (async () => {
    try {
      // one connection kept open: a new one per track cost ~100 ms
      const get = (fetchImpl === fetch && keptAliveFetch()) || fetchImpl;
      const res = await get(lookupUrl(videoId), {
        headers: { "User-Agent": "melo (https://github.com/melo-foundation/melo)" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // 404: no video under this prefix has a segment
      const segs = res.status === 404 ? [] : res.ok ? parseSegments(await res.json(), videoId) : null;
      if (segs === null) return [];
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
      cache.set(videoId, { at: now(), segs });
      return segs;
    } catch {
      return [];
    }
  })();
  inflight.set(videoId, p);
  void p.finally(() => inflight.delete(videoId));
  return p;
}

// a row, a card or the next tracks: asked ahead so the start is known by play
const WARM_MAX = 12;
export function warmSegments(videoIds: unknown, fetchImpl: Fetch = fetch): number {
  if (!Array.isArray(videoIds)) return 0;
  const ids = [...new Set(videoIds.filter((v): v is string => typeof v === "string" && VIDEO_ID.test(v)))].slice(0, WARM_MAX);
  for (const id of ids) void getSegments(id, fetchImpl);
  return ids.length;
}
