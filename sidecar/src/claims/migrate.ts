import type { LibraryDb } from "../library-db";
import type { LibraryTrack } from "../library";
import type { TrackMetadata } from "../metadata-heuristic";
import { MATCH_RULES } from "../songs/match";
import { project, type ClaimReader, type Projected } from "./resolve";
import { CLAIM_KEYS, claimText, FIELD_OF, RELEASE_FIELDS, userSubject, viaOfSource, type ClaimField } from "./store";

type Db = Pick<LibraryDb, "putClaim" | "claimsOf" | "chosen" | "choose" | "hasClaims" | "namesOf" | "tx" | "getMeta" | "setMeta">;
const ownCopy = (t: Pick<LibraryTrack, "id" | "source">) => `${t.source || "youtube"}:${t.id}`;
const songOf = (t: LibraryTrack) => t.songId || `song:${t.id}`;

export const projected = (t: LibraryTrack): Projected =>
  ({ id: t.id, songId: songOf(t), copies: [ownCopy(t), `downloaded:${t.id}`], ...(t.metadata ? { metadata: t.metadata } : {}) });
export const reader = (d: Pick<LibraryDb, "chosen" | "claimsOf">): ClaimReader =>
  ({ chosen: (s, f) => d.chosen(s, f), claimsOf: (c, f) => d.claimsOf(c, f) });

export function seedTrack(d: Db, t: LibraryTrack, at = 0): void {
  const m = t.metadata;
  if (!m) return;
  const song = songOf(t);
  for (const [key, field] of CLAIM_KEYS) {
    const value = claimText(m[key]);
    if (value === undefined) continue;
    if (m.source === "manual") {
      const subject = userSubject(field, song, t.id);
      const id = d.putClaim({ subject, field, value, origin: "user", copy: "", via: "user", score: 1, rules: MATCH_RULES, at });
      if (!d.chosen(subject, field)) d.choose(subject, field, id, at);
      continue;
    }
    const origin = m.source ?? "heuristic";
    d.putClaim({ subject: song, field, value, origin, copy: origin === "file" ? `downloaded:${t.id}` : ownCopy(t),
                 via: viaOfSource(m.source), score: typeof m.confidence === "number" ? m.confidence : 1, rules: MATCH_RULES, at });
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
function sorted(x: unknown): unknown {
  if (!x || typeof x !== "object" || Array.isArray(x)) return x;
  return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted((x as Record<string, unknown>)[k])]));
}

export interface Change { track: string; field: string; was: unknown; now: unknown }
export interface Seeded { tracks: number; claims: number; choices: number; userNames: number; changes: Change[] }

export function seedClaims(d: Db & Pick<LibraryDb, "customOf">, tracks: LibraryTrack[], count: () => { claims: number; choices: number }): Seeded {
  return d.tx(() => {
    for (const t of tracks) seedTrack(d, t);
    let userNames = 0;
    for (const song of new Set(tracks.map(songOf)))
      for (const n of d.namesOf(song)) {
        if (n.origin !== "user") continue;
        const field = n.field as ClaimField, subject = RELEASE_FIELDS.has(field) ? undefined : song;
        if (!subject) continue;
        const id = d.putClaim({ subject, field, value: n.value, lang: n.lang, origin: "user", copy: "", via: "user", score: 1,
                                rules: MATCH_RULES, at: 0 });
        userNames++;
        if (!d.chosen(subject, field)) d.choose(subject, field, id, 0);
      }
    const r = reader(d), changes: Change[] = [];
    for (const t of tracks) {
      const now = project(projected(t), r);
      if (same(now ?? {}, t.metadata ?? {})) continue;
      const was = (t.metadata ?? {}) as Record<string, unknown>, is = (now ?? {}) as Record<string, unknown>;
      for (const k of new Set([...Object.keys(was), ...Object.keys(is)])) {
        if (same(was[k], is[k])) continue;
        const field = FIELD_OF.get(k as keyof TrackMetadata);
        const custom = field && !RELEASE_FIELDS.has(field) && d.chosen(songOf(t), field);
        if (!custom) throw new Error(`claims: ${t.id} ${k} would show ${JSON.stringify(is[k])}, not ${JSON.stringify(was[k])}`);
        changes.push({ track: t.id, field: k, was: was[k], now: is[k] });
      }
    }
    d.setMeta("claims", "1");
    return { tracks: tracks.length, ...count(), userNames, changes };
  });
}
