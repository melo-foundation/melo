import type { TrackMetadata } from "../metadata-heuristic";

export type ClaimField = "title" | "artist" | "album" | "album_artist" | "year" | "genre" | "track" | "disc" | "art" | "length";
export type ClaimVia = "own" | "lookup" | "key:mbid" | "key:isrc" | "sound" | "split" | "user" | "names" | "held" | "kept" | "upload";
export interface Claim {
  id?: number; subject: string; field: ClaimField; value: string; kind?: string; lang?: string; origin: string; copy: string;
  via: ClaimVia; score: number; rules: number; at: number;
}
export interface Choice { subject: string; field: ClaimField; slot: string; claim: number; at: number }

export const CLAIM_KEYS: Array<[keyof TrackMetadata, ClaimField]> = [
  ["cleanTitle", "title"], ["artist", "artist"], ["album", "album"], ["albumArtist", "album_artist"], ["year", "year"],
  ["genre", "genre"], ["trackNumber", "track"], ["discNumber", "disc"], ["albumArt", "art"], ["duration", "length"],
];
export const FIELD_OF = new Map(CLAIM_KEYS);
export const KEY_OF = new Map(CLAIM_KEYS.map(([k, f]) => [f, k]));
const NUMERIC = new Set<ClaimField>(["year", "track", "disc", "length"]);
export const RELEASE_FIELDS = new Set<ClaimField>(["album", "album_artist", "year", "track", "disc", "art"]);

export function claimText(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}
export function shownValue(field: ClaimField, text: string): string | number {
  return NUMERIC.has(field) ? Number(text) : text;
}

export const viaOfSource = (source: TrackMetadata["source"] | undefined): ClaimVia =>
  source === "file" || source === "ytmusic" || source === "heuristic" ? "own" : source === "manual" ? "user" : "lookup";
export const userSubject = (field: ClaimField, songId: string, trackId: string, album: "track" | "song" = "track"): string =>
  RELEASE_FIELDS.has(field) && album === "track" ? `track:${trackId}` : songId;
