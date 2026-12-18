import type { TrackMetadata } from "../metadata-heuristic";
import { CLAIM_KEYS, RELEASE_FIELDS, shownValue, type Claim, type ClaimField } from "./store";

export interface ClaimReader {
  chosen(subject: string, field: ClaimField): Claim | undefined;
  claimsOf(copies: string[], field: ClaimField): Claim[];
  rank?(c: Claim): number;
}
export interface Projected { id: string; songId: string; copies: string[]; metadata?: TrackMetadata;
                             songCopies?: string[] }

const VIA_RANK: Record<string, number> = { own: 0, "key:mbid": 1, "key:isrc": 1, sound: 2, lookup: 3, names: 3, split: 4, user: 5 };

const SHOWN_ORIGINS = new Set(["heuristic", "ytmusic", "musicbrainz", "deezer", "acoustid", "lastfm", "file", "names"]);

const NAME_FIELDS = new Set<ClaimField>(["title", "artist", "album"]);

export function resolve(t: Projected, field: ClaimField, r: ClaimReader, album: "track" | "song" = "track"): Claim | undefined {
  const subjects = RELEASE_FIELDS.has(field) && album === "track" ? [`track:${t.id}`, t.songId] : [t.songId];
  for (const s of subjects) { const c = r.chosen(s, field); if (c) return c; }
  const all = r.claimsOf(t.copies, field);
  const rank = !NAME_FIELDS.has(field) && r.rank ? r.rank : undefined;
  const newest = (cs: Claim[]) => {
    const sorted = cs.sort((a, b) => b.at - a.at || (VIA_RANK[a.via] ?? 9) - (VIA_RANK[b.via] ?? 9) || b.score - a.score || (b.id ?? 0) - (a.id ?? 0));
    if (!rank || sorted.length < 2) return sorted[0];
    const top = new Map<number, Claim>();
    for (const c of sorted) { const k = rank(c); if (!top.has(k)) top.set(k, c); }
    return [...top].sort((a, b) => a[0] - b[0]).find(([, c]) => c.value !== "")?.[1] ?? sorted[0];
  };
  const shown = (cs: Claim[]) => cs.filter((c) => (SHOWN_ORIGINS.has(c.origin) || c.via === "lookup") && c.via !== "held" && c.via !== "kept");
  const own = newest(shown(all)) ?? newest(all.filter((c) => c.via === "held" && c.value !== ""));
  const others = RELEASE_FIELDS.has(field) && t.songCopies ? t.songCopies.filter((c) => !t.copies.includes(c)) : [];
  const found = own || !others.length ? own : newest(shown(r.claimsOf(others, field)).filter((c) => c.value !== ""));
  if (field !== "year" || (found && found.value !== "")) return found;
  const uploaded = (cs: Claim[]) => newest(cs.filter((c) => c.via === "upload" && c.value !== ""));
  return uploaded(all) ?? (others.length ? uploaded(r.claimsOf(others, field)) : undefined) ?? found;
}

export function project(t: Projected, r: ClaimReader, album: "track" | "song" = "track"): TrackMetadata | undefined {
  const out: Record<string, unknown> = {}, claimKeys = new Set(CLAIM_KEYS.map(([k]) => k as string));
  const values = new Map<string, string | number>();
  for (const [key, field] of CLAIM_KEYS) {
    const c = resolve(t, field, r, album);
    if (c && c.value !== "") values.set(key, shownValue(field, c.value));
  }
  for (const [k, v] of Object.entries(t.metadata ?? {})) {
    if (!claimKeys.has(k)) out[k] = v;
    else if (values.has(k)) { out[k] = values.get(k); values.delete(k); }
  }
  for (const [k, v] of values) out[k] = v;
  return Object.keys(out).length ? out as TrackMetadata : undefined;
}
