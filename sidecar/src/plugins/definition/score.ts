import { compareSongs, lengthApart, normalizeSide, type MatchSide } from "../../songs/match";
import type { StoredKey } from "../../songs/keys";

const EXACT = 1, LIKELY = 0.9, LIKELY_LENGTH_APART = 0.6;

type Song = { title?: string; artists?: string[]; duration?: number; keys?: Array<{ kind: string; value: string }> };
type Row = Record<string, unknown>;

const KEY_KINDS = new Set(["isrc", "mbid", "acoustid"]);

function side(title: unknown, artists: unknown, duration: unknown, keys: Array<{ kind: string; value: string }>): MatchSide {
  return {
    title: typeof title === "string" ? title : "",
    artists: Array.isArray(artists) ? artists.filter((a): a is string => typeof a === "string") : [],
    ...(typeof duration === "number" && duration > 0 ? { duration } : {}),
    keys: keys.filter((k) => KEY_KINDS.has(k?.kind) && typeof k.value === "string" && k.value)
      .map((k) => ({ kind: k.kind, value: k.kind === "isrc" ? k.value.toUpperCase() : k.value.toLowerCase(), how: "declared", copy: "" }) as StoredKey),
  };
}

export function scoreRows(song: Song, rows: Row[]): Row[] {
  const mine = normalizeSide(side(song?.title, song?.artists, song?.duration, Array.isArray(song?.keys) ? song.keys : []));
  const out: Row[] = [];
  for (const row of rows) {
    const keys = [
      ...(typeof row.isrc === "string" ? [{ kind: "isrc", value: row.isrc }] : []),
      ...(typeof row.mbid === "string" ? [{ kind: "mbid", value: row.mbid }] : []),
    ];
    const theirs = normalizeSide(side(row.title, row.artists, row.duration, keys));
    const v = compareSongs(mine, theirs);
    if (v.level === "none") continue;
    const confidence = v.level === "exact" ? EXACT : lengthApart(mine, theirs) ? LIKELY_LENGTH_APART : LIKELY;
    out.push({ ...row, confidence });
  }
  return out.sort((a, b) => (b.confidence as number) - (a.confidence as number));
}
