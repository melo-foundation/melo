import type { PlayStore } from "../library";
import type { PlaySettings } from "../settings";
import { streamKey } from "../songs/copies";
import { songTrackOf } from "../songs/play";
import type { SongDescription } from "../songs/model";

export type YtRating = "LIKE" | "DISLIKE" | "INDIFFERENT";
export interface LikeDeps {
  store: Pick<PlayStore, "setLike" | "likesOf" | "tx">;
  profile(): string;
  songOf(copy: string, trackId: string): string;
  songOfRow(copy: string, storedSong: string): string;
  describe(f: { track: Record<string, unknown>; copy: string; songId: string }): SongDescription;
  liked(song: SongDescription, on: boolean, profile: string): void;
  now(): number;
  log(m: string): void;
  moved?(): void;
}
export interface MapDeps extends LikeDeps {
  keysOfSong(songId: string): string[];
}
export interface RateDeps extends LikeDeps {
  youtube(videoId: string, rating: YtRating): Promise<void>;
  settings(): Pick<PlaySettings, "sendLikes">;
  signedIn(): Promise<boolean>;
}

const RATINGS: Record<YtRating, "like" | "dislike" | "none"> = { LIKE: "like", DISLIKE: "dislike", INDIFFERENT: "none" };
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const record = (p: unknown): Record<string, unknown> => p !== null && typeof p === "object" ? p as Record<string, unknown> : {};

function likedTrack(r: Record<string, unknown>): { track: Record<string, unknown>; copy: string } | undefined {
  const raw = record(r.track), sane = songTrackOf(raw);
  const videoId = typeof r.videoId === "string" && VIDEO_ID.test(r.videoId) ? r.videoId : "";
  const track: Record<string, unknown> | undefined = sane
    ? { ...sane, ...(raw.privateLink === true ? { privateLink: true } : {}) }
    : videoId ? { id: videoId, source: "youtube" } : undefined;
  const id = String(track?.id ?? "");
  const copy = track && (streamKey(track as { id: string; source?: string }) ?? (id.startsWith("local-") ? `downloaded:${id}` : undefined));
  return track && copy ? { track, copy } : undefined;
}

function ratingOf(p: unknown): YtRating {
  const rating = record(p).rating;
  if (typeof rating !== "string" || !(rating in RATINGS)) throw new Error(`unknown rating ${String(rating)}`);
  return rating as YtRating;
}

function songLikes(songId: string, profile: string, d: LikeDeps) {
  return d.store.likesOf(profile).filter((l) => d.songOfRow(l.copy, l.songId) === songId).sort((a, b) => b.at - a.at);
}

export function recordLike(p: unknown, d: LikeDeps): void {
  const rating = ratingOf(p);
  const liked = likedTrack(record(p));
  if (!liked) return;
  const { track, copy } = liked, profile = d.profile();
  try {
    const songId = d.songOf(copy, String(track.id ?? ""));
    const kept = songLikes(songId, profile, d);
    const before = kept[0]?.rating ?? (record(p).was === "LIKE" ? "like" : "none");
    if (before === RATINGS[rating]) return;
    d.store.tx(() => {
      for (const k of kept) if (k.copy !== copy) d.store.setLike(k.copy, profile, k.songId, "none", d.now());
      d.store.setLike(copy, profile, songId, RATINGS[rating], d.now());
    });
    d.moved?.();
    const on = rating === "LIKE";
    if ((before === "like") !== on) d.liked(d.describe({ track, copy, songId }), on, profile);
  } catch (e) {
    d.log(`[likes] not recorded: ${String((e as Error)?.message ?? e)}`);
  }
}

export async function rateSong(p: unknown, d: RateDeps): Promise<{ ok: true }> {
  const rating = ratingOf(p);
  const r = record(p);
  if (!likedTrack(r)) throw new Error("No track");
  const videoId = typeof r.videoId === "string" && VIDEO_ID.test(r.videoId) ? r.videoId : "";
  if (videoId && d.settings().sendLikes && await d.signedIn()) await d.youtube(videoId, rating);
  recordLike(p, d);
  return { ok: true };
}

export function likeMap(d: MapDeps): Record<string, "LIKE" | "DISLIKE"> {
  const out: Record<string, "LIKE" | "DISLIKE"> = {};
  const newest = new Map<string, { copy: string; rating: "like" | "dislike"; at: number }>();
  try {
    for (const l of d.store.likesOf(d.profile())) {
      const song = d.songOfRow(l.copy, l.songId), was = newest.get(song);
      if (!was || l.at > was.at) newest.set(song, l);
    }
    for (const [song, l] of newest) {
      const rating = l.rating === "like" ? "LIKE" : "DISLIKE";
      for (const key of new Set([l.copy, ...d.keysOfSong(song)])) {
        out[key] = rating;
        if (key.startsWith("youtube:")) out[key.slice(8)] = rating;
      }
    }
  } catch (e) {
    d.log(`[likes] map not read: ${String((e as Error)?.message ?? e)}`);
  }
  return out;
}

export class LikeBroadcast {
  private pending = false;
  private last = said({});
  constructor(private d: { map(): Record<string, string>; notify(ratings: Record<string, string>): void;
                           setTimer(fn: () => void, ms: number): () => void }) {}

  read(): Record<string, string> {
    const m = this.d.map();
    this.last = said(m);
    return m;
  }

  moved(): void {
    if (this.pending) return;
    this.pending = true;
    this.d.setTimer(() => {
      this.pending = false;
      const m = this.d.map(), now = said(m);
      if (now === this.last) return;
      this.last = now;
      this.d.notify(m);
    }, LIKES_SEND_MS);
  }
}

const LIKES_SEND_MS = 100;
const said = (m: Record<string, string>) => JSON.stringify(Object.keys(m).sort().map((k) => [k, m[k]]));

