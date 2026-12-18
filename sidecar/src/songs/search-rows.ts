import { ownSong } from "../library-db";
import type { Found, Identity, IdentitySettings } from "./identity";
import { compareSongs, lengthGap, likelyKey, LIKELY_LENGTH_S, normalizeSide, pickMatch, type MatchSide, type Normalized,
  type Verdict } from "./match";
import { isNoCopyId, keysOf } from "./model";

export type Row = Record<string, unknown>;
export interface SearchRowDeps {
  identity: Identity;
  settings(): IdentitySettings;
  changed?(songIds: string[]): void;
  log?(m: string): void;
}

const QUERIES = 5;
const ROWS = 200;

interface Seen { source: string; id: string; side: MatchSide; n: Normalized; songId: string; pageUrl?: string; thumbnail?: string }
interface Session { rows: Map<string, Seen[]>; songs: Map<string, string> }

const sessions = new WeakMap<Identity, Map<string, Session>>();

function sessionOf(identity: Identity, query: string): Session {
  let all = sessions.get(identity);
  if (!all) sessions.set(identity, all = new Map());
  let s = all.get(query);
  if (s) all.delete(query);
  else s = { rows: new Map(), songs: new Map() };
  all.set(query, s);
  while (all.size > QUERIES) all.delete(all.keys().next().value!);
  return s;
}

const isTrack = (r: Row) => typeof r.id === "string" && !!r.id && r.isPlaylist !== true && r.playable !== false
  && !isNoCopyId(r.id) && !r.id.startsWith("local-");
const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const sourceOf = (r: Row, answer: string) => typeof r.source === "string" && r.source ? r.source : answer;

function sideOf(r: Row, source: string): MatchSide {
  const copy = `${source}:${r.id as string}`;
  return {
    title: typeof r.title === "string" ? r.title : "",
    artists: strings(r.artists),
    ...(typeof r.channel === "string" && r.channel ? { channel: r.channel } : {}),
    ...(typeof r.duration === "number" && Number.isFinite(r.duration) && r.duration > 0 ? { duration: r.duration } : {}),
    ...(r.artistsMayBeUploaders === true ? { artistsMayBeUploaders: true } : {}),
    ...(r.keysByUploader === true ? { keysByUploader: true } : {}),
    keys: keysOf(r).map((k) => ({ ...k, how: r.keysByUploader === true ? "inferred" as const : "declared" as const, copy })),
  };
}

const groupKey = (n: Normalized) => n.title && n.artists[0] ? likelyKey(n) : "";

const found = (s: Seen): Found => ({
  source: s.source,
  copy: { source: s.source, id: s.id, ...(s.pageUrl ? { pageUrl: s.pageUrl } : {}), media: s.source === "youtube" ? "both" : "sound",
          ...(s.thumbnail ? { thumbnail: s.thumbnail } : {}) },
  side: s.side,
});

function near(a: Normalized, b: Normalized): boolean {
  if (a.keys.some((k) => b.keys.some((x) => x.kind === k.kind && x.value === k.value))) return true;
  return (lengthGap(a, b) ?? Infinity) <= LIKELY_LENGTH_S
    && !!a.artists[0] && !!b.artists[0] && b.artists.includes(a.artists[0]) && a.artists.includes(b.artists[0]);
}

function best(x: Seen, among: Seen[]): { item: Seen; verdict: Verdict } | null {
  return pickMatch(among.filter((y) => (y.source !== x.source || y.id !== x.id) && near(x.n, y.n))
    .map((y) => ({ item: y, verdict: compareSongs(y.n, x.n) })));
}

export function annotateRows<T extends object = Row>(query: string, sourceId: string, rows: T[], d: SearchRowDeps,
                                                    o: { first?: boolean } = {}): T[] {
  if (!Array.isArray(rows)) return rows;
  const all = rows as unknown as Row[];
  const tracks = all.filter((r): r is Row => !!r && typeof r === "object" && isTrack(r));
  let merged: Map<Row, Seen> | undefined;
  if (tracks.length && d.settings().merge !== "off") {
    try { merged = songsOf(query, sourceId, tracks, d, o.first === true); }
    catch (e) { d.log?.(`[search] songs of ${sourceId} rows: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
  }
  let shown = new Map<string, { sources: string[]; video?: string }>();
  if (merged) {
    try { shown = d.identity.shownOf(new Set([...merged.values()].map((s) => s.songId))); }
    catch (e) { d.log?.(`[search] copies of ${sourceId} rows: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
  }
  return all.map((r) => {
    if (!r || typeof r !== "object" || !isTrack(r)) return r;
    const seen = merged?.get(r), source = sourceOf(r, sourceId);
    const n = seen?.n ?? normalizeSide(sideOf(r, source));
    const songId = seen?.songId ?? ownSong(r.id as string);
    const has = shown.get(songId) ?? { sources: [] };
    const sources = has.sources.includes(source) ? has.sources : [source, ...has.sources];
    const video = source !== "youtube" ? has.video : undefined;
    return { ...r, songId, likelyKey: groupKey(n), songSources: sources, ...(video ? { songVideoId: video } : {}) };
  }) as unknown as T[];
}

function songsOf(query: string, sourceId: string, tracks: Row[], d: SearchRowDeps, first: boolean): Map<Row, Seen> {
  const session = query ? sessionOf(d.identity, query) : undefined;
  if (session && first) {
    session.rows.delete(sourceId);
    for (const k of [...session.songs.keys()]) if (k.startsWith(`${sourceId}:`)) session.songs.delete(k);
  }
  const out = new Map<Row, Seen>();
  const sources = tracks.map((r) => sourceOf(r, sourceId));
  const sides = tracks.map((r, i) => sideOf(r, sources[i]));
  const ask = tracks.map((r, i) => ({ source: sources[i], id: r.id as string }))
    .filter((c) => !session?.songs.has(`${c.source}:${c.id}`));
  const read = d.identity.songsOf(ask);
  const asked = new Map(ask.map((c, i) => [`${c.source}:${c.id}`, read[i]]));
  tracks.forEach((r, i) => {
    const id = r.id as string, key = `${sources[i]}:${id}`;
    out.set(r, { source: sources[i], id, side: sides[i], n: normalizeSide(sides[i]),
                 songId: asked.get(key) ?? session!.songs.get(key)!,
                 ...(typeof r.pageUrl === "string" && r.pageUrl ? { pageUrl: r.pageUrl } : {}),
                 ...(typeof r.thumbnail === "string" && r.thumbnail ? { thumbnail: r.thumbnail } : {}) });
  });
  if (!session) return out;

  let kept = session.rows.get(sourceId);
  if (!kept) session.rows.set(sourceId, kept = []);
  const copyKey = (s: Seen) => `${s.source}:${s.id}`;
  const byId = new Map(kept.map((s) => [copyKey(s), s]));
  const mine: Seen[] = [];
  for (const s of out.values()) {
    const at = byId.get(copyKey(s));
    if (at) { mine.push(at); continue; }
    if (kept.length >= ROWS) continue;
    kept.push(s);
    byId.set(copyKey(s), s);
    mine.push(s);
  }
  const joined = new Set<string>();
  for (const x of mine) {
    for (const [source, theirs] of session.rows) {
      if (source === sourceId) continue;
      const pick = best(x, theirs);
      if (!pick || best(pick.item, kept)?.item !== x) continue;
      let r: Joined;
      try { r = join(x, pick.item, pick.verdict, d); }
      catch (e) {
        d.log?.(`[search] ${x.source}:${x.id} with ${pick.item.source}:${pick.item.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
        continue;
      }
      if (r === "merged") joined.add(x.songId);
      if (r !== "none") break;
    }
    session.songs.set(`${x.source}:${x.id}`, x.songId);
  }
  if (joined.size) d.changed?.([...joined]);
  const now = new Map(mine.map((m) => [copyKey(m), m.songId]));
  for (const [r, s] of out) out.set(r, { ...s, songId: now.get(copyKey(s)) ?? s.songId });
  return out;
}

type Joined = "merged" | "together" | "paired" | "none";

function join(x: Seen, y: Seen, verdict: Verdict, d: SearchRowDeps): Joined {
  const hx = d.identity.holding(x.source, x.id), hy = d.identity.holding(y.source, y.id);
  if (hx && hx === hy) { x.songId = y.songId = hx; return "together"; }
  if (hx && hy) return "none";
  if (hx || hy) {
    const r = hy ? d.identity.consider(hy, found(x)) : d.identity.consider(hx!, found(y));
    if (r.result !== "merged") return "none";
    x.songId = y.songId = r.songId;
    return "merged";
  }
  if (d.identity.apart(`${x.source}:${x.id}`, `${y.source}:${y.id}`)) return "none";
  d.identity.pairUnplayed(found(x), found(y));
  if (verdict.level !== "exact" && d.settings().merge !== "likely") return "none";
  x.songId = y.songId;
  return "paired";
}
