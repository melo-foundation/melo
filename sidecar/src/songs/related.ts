import { createHash } from "crypto";
import { NOCOPY_PREFIX, type SongDescription } from "./model";
import type { SongPage } from "../plugins/manager";
import type { SourceRole } from "../plugins/permissions";
import type { SearchResult } from "../innertube";
import { PAGE_MATCH_MS } from "./matching";
import {
  Asking, PRIORITY_WAIT_MS, STRAGGLER_MS, SkipSource, SuggestMemory, UNIFIED_PAGE, capped, firstInOrder, gathered, outcomeText,
  seedCopy, shareOf, takeTurns, type CopyRef, type Outcome, type Refill, type SourceMode,
} from "./suggest";

export { capped };

export type RelatedRow = SearchResult & { source?: string; pageUrl?: string; privateLink?: true; playable?: false;
                                         artistsMayBeUploaders?: true; keysByUploader?: true };

export interface RelatedTrack {
  id: string;
  source?: string;
  title: string;
  artists?: string[];
  channel?: string;
  duration?: number;
}

export interface RelatedPage { autoplay: RelatedRow | null; suggestions: RelatedRow[]; continuation: string }

export interface RelatedDeps {
  sources(): string[];
  youtube(videoId: string): Promise<{ autoplay: RelatedRow | null; suggestions: RelatedRow[]; continuation: string }>;
  youtubeMore(token: string): Promise<{ suggestions: RelatedRow[]; continuation: string }>;
  plugin(sourceId: string, song: SongDescription, continuation?: string): Promise<SongPage>;
  hideUnplayable(): boolean;
  streams(): Set<string>;
  log(message: string): void;
  mode?(): SourceMode;
  copyOn?(target: string, source: string, id: string): CopyRef | undefined;
  matchOn?(target: string, source: string, id: string, budgetMs: number): Promise<void> | undefined;
  copyIdsOf?(source: string, id: string): string[];
  resolve?: Resolve;
  memory?: SuggestMemory;
  playRow?(rows: RelatedRow[]): RelatedRow;
}

export const SOURCE_TIMEOUT_MS = 10_000;

const YOUTUBE = "youtube";

export interface RunningSource { id: string; roles: SourceRole[] }

export function suggestionSources(stored: unknown, running: RunningSource[]): string[] {
  const able = running.filter((s) => s.roles.includes("recommender")).map((s) => s.id);
  if (!Array.isArray(stored)) return [YOUTUBE, ...able];
  const ids = stored.filter((s): s is string => typeof s === "string").map((s) => (s === "ytmusic" ? YOUTUBE : s));
  return [...new Set(ids)].filter((id) => id === YOUTUBE || able.includes(id));
}

export function relatedTrackOf(raw: unknown): RelatedTrack | null {
  const r = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : null;
  if (!r || typeof r.id !== "string" || !r.id) return null;
  const str = (v: unknown) => typeof v === "string" ? v : undefined;
  const source = r.id.startsWith("local-") ? "downloaded" : str(r.source);
  return {
    id: r.id,
    title: str(r.title) ?? "",
    ...(source ? { source } : {}),
    ...(Array.isArray(r.artists) ? { artists: r.artists.filter((a): a is string => typeof a === "string" && !!a) } : {}),
    ...(str(r.channel) ? { channel: str(r.channel) } : {}),
    ...(typeof r.duration === "number" && Number.isFinite(r.duration) && r.duration > 0 ? { duration: r.duration } : {}),
  };
}

export function seedSong(t: RelatedTrack, source: string, copy?: CopyRef): SongDescription {
  const artists = t.artists?.length ? t.artists : t.channel ? [t.channel] : [];
  const c = copy ?? { source, id: t.id };
  return {
    title: t.title, artists, keys: [],
    ...(t.duration ? { duration: t.duration } : {}),
    copy: { source: c.source, id: c.id, media: "sound", ...(c.pageUrl ? { pageUrl: c.pageUrl } : {}),
                  ...(c.pageUrl && c.privateLink === true ? { privateLink: true as const } : {}) },
  };
}

export interface RowOptions { hide: boolean; streams: Set<string> }

export function rowOf(d: SongDescription, o: RowOptions): RelatedRow | null {
  const playable = !!d.copy && (d.copy.source === YOUTUBE || o.streams.has(d.copy.source));
  if (!playable && o.hide) return null;
  const channel = d.artists.join(", ");
  return {
    id: d.copy ? d.copy.id : nocopyId(d.title, channel), title: d.title, channel,
    duration: d.duration ?? 0, thumbnail: d.thumbnail ?? "",
    ...(d.copy ? { source: d.copy.source } : {}),
    ...(d.copy?.pageUrl ? { pageUrl: d.copy.pageUrl } : {}),
    ...(d.copy?.pageUrl && d.copy.privateLink ? { privateLink: true as const } : {}),
    ...(d.album ? { album: d.album } : {}),
    ...(d.artistIds ? { artists: d.artists, artistIds: d.artistIds } : {}),
    ...(d.artistsMayBeUploaders ? { artistsMayBeUploaders: true as const } : {}),
    ...(d.keysByUploader ? { keysByUploader: true as const } : {}),
    ...(playable ? {} : { playable: false as const }),
  };
}

function nocopyId(title: string, channel: string): string {
  return NOCOPY_PREFIX + createHash("sha1").update(`${title}\n${channel}`).digest("hex").slice(0, 16);
}

export function encodeCursor(v: unknown): string {
  return Buffer.from(JSON.stringify(v), "utf8").toString("base64");
}

export function decodeCursor(s: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(Buffer.from(s, "base64").toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

export type Resolve = (songs: SongDescription[], budgetMs?: number, part?: string) => Promise<SongDescription[]>;

export async function resolved(songs: SongDescription[], resolve: Resolve | undefined, log: (m: string) => void, what: string,
                               budgetMs?: number, part?: string): Promise<SongDescription[]> {
  if (!resolve || songs.every((d) => d.copy)) return songs;
  try {
    const out = await resolve(songs, budgetMs, part);
    return Array.isArray(out) && out.length === songs.length ? out : songs;
  } catch (e) {
    log(`[${what}] matching: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
    return songs;
  }
}

interface Raw { rows?: RelatedRow[]; songs?: SongDescription[]; cursor: string; autoplay?: RelatedRow | null }
interface SourcePage { rows: RelatedRow[]; cursor: string; autoplay?: RelatedRow | null; seed: CopyRef; from?: string }

interface OrderCursor { m: "o"; at: string; c?: string; rest: string[]; seed?: CopyRef }
interface Place { seed?: CopyRef; c?: string; skip: number }
interface UnifiedCursor { m: "u"; s: Record<string, Place>; shown: string[]; t?: string }

const SHOWN_CAP = 500;

const rowsOf = (p: SourcePage) => (p.autoplay ? [p.autoplay, ...p.rows] : p.rows);
const plays = (r: RelatedRow) => r.playable !== false;

function copyOf(v: unknown): CopyRef | undefined {
  const r = v !== null && typeof v === "object" ? v as Record<string, unknown> : null;
  return r && typeof r.source === "string" && r.source && typeof r.id === "string" && r.id
    ? { source: r.source, id: r.id, ...(typeof r.pageUrl === "string" ? { pageUrl: r.pageUrl } : {}) } : undefined;
}

function cursorOf(s: string): OrderCursor | UnifiedCursor | null {
  const v = decodeCursor(s);
  const strs = (l: unknown) => (Array.isArray(l) ? l.filter((x): x is string => typeof x === "string" && !!x) : []);
  if (v?.m === "o" && typeof v.at === "string" && v.at) {
    return { m: "o", at: v.at, rest: strs(v.rest), ...(typeof v.c === "string" && v.c ? { c: v.c } : {}),
             ...(copyOf(v.seed) ? { seed: copyOf(v.seed) } : {}) };
  }
  if (v?.m === "u" && v.s && typeof v.s === "object") {
    const s: Record<string, Place> = {};
    for (const [id, raw] of Object.entries(v.s as Record<string, unknown>)) {
      const p = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : null;
      if (!p) continue;
      s[id] = { skip: typeof p.skip === "number" && p.skip > 0 ? Math.floor(p.skip) : 0,
                ...(typeof p.c === "string" && p.c ? { c: p.c } : {}), ...(copyOf(p.seed) ? { seed: copyOf(p.seed) } : {}) };
    }
    return { m: "u", s, shown: strs(v.shown), ...(typeof v.t === "string" && v.t ? { t: v.t } : {}) };
  }
  return null;
}

export function youtubeGivesWay(r: { autoplay: unknown; suggestions: unknown[] }, sources: string[]): boolean {
  return !r.autoplay && r.suggestions.length === 0 && sources.some((id) => id !== YOUTUBE);
}

export async function relatedFor(track: RelatedTrack, continuation: string | undefined, exclude: string[],
                                 deps: RelatedDeps): Promise<RelatedPage> {
  const run = suggestRun(track, exclude, deps);
  if (continuation !== undefined && continuation !== "") {
    const cur = cursorOf(continuation);
    if (!cur) return { autoplay: null, suggestions: [], continuation: "" };
    return cur.m === "o" ? run.orderMore(cur) : run.unifiedMore(cur);
  }
  const mode = deps.mode?.() ?? "follow";
  const ids = deps.sources();
  if (mode === "unified") return run.unified(ids);
  if (mode === "order") return run.inOrder(ids, "in order");
  return run.follow(ids);
}

export async function prefetchRelated(track: RelatedTrack, deps: RelatedDeps): Promise<void> {
  const run = suggestRun(track, [], deps);
  const mode = deps.mode?.() ?? "follow";
  const ids = deps.sources();
  const own = track.source || YOUTUBE;
  const asked = mode !== "follow" ? ids : ids.includes(own) ? [own] : ids;
  await Promise.all(asked.map((id) => capped(run.ask(id), SOURCE_TIMEOUT_MS).catch(() => {})));
}

function suggestRun(track: RelatedTrack, exclude: string[], deps: RelatedDeps) {
  const seedSource = track.source || YOUTUBE;
  const memory = deps.memory ?? new SuggestMemory();
  const rowOptions: RowOptions = { hide: deps.hideUnplayable(), streams: deps.streams() };
  const playing: CopyRef = { source: seedSource, id: track.id };
  const excluded = new Set(exclude);
  const known = new Map<string, string[]>();
  const copiesOf = (source: string, id: string): string[] => {
    const key = `${source}:${id}`;
    let out = known.get(key);
    if (!out) {
      out = deps.copyIdsOf && !id.startsWith(NOCOPY_PREFIX) ? tryOr(() => deps.copyIdsOf!(source, id), [id], deps.log) : [id];
      if (!out.includes(id)) out = [id, ...out];
      known.set(key, out);
    }
    return out;
  };
  const keysOf = (r: RelatedRow) => copiesOf(r.source || YOUTUBE, r.id);
  const seedIds = new Set(copiesOf(seedSource, track.id));
  const blocked = (r: RelatedRow, taken?: Set<string>) =>
    keysOf(r).some((k) => excluded.has(k) || seedIds.has(k) || !!taken?.has(k));
  const take = (rows: RelatedRow[], taken: Set<string>) => rows.filter((r) => {
    if (blocked(r, taken)) return false;
    for (const k of keysOf(r)) taken.add(k);
    return true;
  });
  const usable = (p: SourcePage) => take(rowsOf(p), new Set()).some(plays);
  const holdsCopies = (id: string) => id === YOUTUBE || rowOptions.streams.has(id);
  const seeds = new Map<string, CopyRef>();

  const seedFor = async (id: string): Promise<CopyRef> => {
    if (!holdsCopies(id)) return playing;
    const c = await seedCopy(id, playing, track.title, deps, memory);
    if (!c) throw new SkipSource("no copy of the song");
    seeds.set(id, c);
    seedIds.add(c.id);
    return c;
  };
  const raw = (id: string, seed: CopyRef, c?: string): Promise<Raw> =>
    memory.cache.get(`${id}|${seed.source}:${seed.id}|${c ?? ""}`, (): Promise<Raw> => {
      if (id === YOUTUBE) {
        return c ? deps.youtubeMore(c).then((r) => ({ rows: r.suggestions, cursor: r.continuation }))
                 : deps.youtube(seed.id).then((r) => ({ rows: r.suggestions, cursor: r.continuation, autoplay: r.autoplay }));
      }
      return deps.plugin(id, seedSong(track, seedSource, seed), c).then((r) => ({ songs: r.songs, cursor: r.continuation ?? "" }));
    });
  const load = async (id: string, seed: CopyRef, c?: string): Promise<SourcePage> => {
    const r = await raw(id, seed, c);
    const rows = r.rows ? [...r.rows]
      : (await resolved(r.songs ?? [], deps.resolve, deps.log, "related", undefined, id))
          .map((d) => rowOf(d, rowOptions)).filter((x): x is RelatedRow => x !== null);
    return { rows, cursor: r.cursor, seed, ...(r.autoplay !== undefined ? { autoplay: r.autoplay } : {}), ...(c ? { from: c } : {}) };
  };
  const ask = async (id: string) => load(id, await seedFor(id));

  const rowCount = (p: SourcePage) => rowsOf(p).length;
  const log = (what: string, ids: string[], outcomes: Outcome<SourcePage>[], tail: string) =>
    deps.log(`[suggest] ${what} "${track.title}" (${seedSource}:${track.id}): `
             + `${ids.map((id, i) => outcomeText(id, outcomes[i], rowCount)).join(", ") || "no source"}; ${tail}`);
  const autoplayText = (p: RelatedPage) => `autoplay ${p.autoplay ? `${p.autoplay.source || YOUTUBE}:${p.autoplay.id}` : "none"}`;
  const watch = (asking: Asking<SourcePage>, missed: Set<string>) => {
    void asking.settled.then(() => asking.outcomes.forEach((o, i) => {
      if (o.state === "failed" && !o.skipped && !missed.has(asking.ids[i])) rest(asking.ids[i]);
    }));
  };
  const rest = (id: string) => { if (memory.cooldown.failed(id)) deps.log(`[suggest] ${id}: resting 60 s`); };
  const awake = (ids: string[]) => ids.filter((id) => {
    if (!memory.cooldown.resting(id)) return true;
    deps.log(`[suggest] ${id}: resting`);
    return false;
  });
  const noneAnswered = (outcomes: Outcome<SourcePage>[]) =>
    outcomes.length > 0 && outcomes.every((o) => o.state === "failed") && outcomes.some((o) => o.state === "failed" && !o.skipped);

  const single = (p: SourcePage): Omit<RelatedPage, "continuation"> => {
    const taken = new Set<string>();
    const ownAutoplay = p.autoplay ? take([p.autoplay], taken)[0] ?? null : null;
    const ownDecides = p.autoplay !== undefined && (p.autoplay === null || ownAutoplay !== null);
    const rows = take(p.rows, taken);
    if (ownDecides) return { autoplay: ownAutoplay, suggestions: rows };
    const first = rows.findIndex(plays);
    return first < 0 ? { autoplay: null, suggestions: rows } : { autoplay: rows[first], suggestions: rows.filter((_, i) => i !== first) };
  };
  const orderCursor = (at: string, p: SourcePage, after: string[]) =>
    p.cursor || after.length ? encodeCursor({ m: "o", at, rest: after, seed: p.seed, ...(p.cursor ? { c: p.cursor } : {}) }) : "";

  const inOrder = async (all: string[], what: string): Promise<RelatedPage> => {
    const ids = awake(all);
    const asking = new Asking(ids, ask, SOURCE_TIMEOUT_MS);
    const missed = new Set<string>();
    watch(asking, missed);
    const w = await firstInOrder(asking, usable, PRIORITY_WAIT_MS, (id) => { missed.add(id); rest(id); });
    if (w < 0) {
      const marked = noneAnswered(asking.outcomes) ? -1
        : asking.outcomes.findIndex((o) => o.state === "ok" && take(rowsOf(o.value), new Set()).length > 0);
      if (marked < 0) {
        log(what, ids, asking.outcomes, "no source had a row");
        if (noneAnswered(asking.outcomes)) throw new Error("no suggestion source answered");
        return { autoplay: null, suggestions: [], continuation: "" };
      }
      return commit(marked);
    }
    return commit(w);

    function commit(at: number): RelatedPage {
      const chosen = ids[at];
      void asking.settled.then(() => asking.outcomes.slice(0, at).forEach((o, i) => {
        if (o.state === "ok" && usable(o.value)) deps.log(`[suggest] ${ids[i]} answered after ${chosen} was chosen; left out`);
      }));
      const p = asking.outcomes[at] as { value: SourcePage };
      const page = { ...single(p.value), continuation: orderCursor(chosen, p.value, all.slice(all.indexOf(chosen) + 1)) };
      log(what, ids, asking.outcomes, `chosen ${chosen}; ${autoplayText(page)}`);
      return page;
    }
  };

  const follow = async (ids: string[]): Promise<RelatedPage> => {
    if (!ids.includes(seedSource) || memory.cooldown.resting(seedSource)) return inOrder(ids, "follow source, in order");
    const asking = new Asking([seedSource], ask, SOURCE_TIMEOUT_MS);
    watch(asking, new Set());
    await asking.settled;
    const o = asking.outcomes[0];
    const others = ids.filter((id) => id !== seedSource);
    if (o.state === "ok" && usable(o.value)) {
      const page = { ...single(o.value), continuation: orderCursor(seedSource, o.value, others) };
      log("follow source", [seedSource], asking.outcomes, `${autoplayText(page)}`);
      return page;
    }
    log("follow source", [seedSource], asking.outcomes, "in order");
    const page = await inOrder(ids.filter((id) => id !== seedSource), "follow source, in order");
    if (page.autoplay || page.suggestions.length || o.state !== "ok") return page;
    return { ...single(o.value), continuation: orderCursor(seedSource, o.value, []) };
  };

  const orderMore = async (cur: OrderCursor): Promise<RelatedPage> => {
    if (cur.c && cur.seed) {
      const p = await capped(load(cur.at, cur.seed, cur.c), SOURCE_TIMEOUT_MS);
      return { autoplay: null, suggestions: take(p.rows, new Set()), continuation: orderCursor(cur.at, p, cur.rest) };
    }
    for (let i = 0; i < cur.rest.length; i++) {
      const id = cur.rest[i];
      try {
        const p = await capped(ask(id), SOURCE_TIMEOUT_MS);
        const rows = take(rowsOf(p), new Set());
        if (!rows.some(plays)) continue;
        deps.log(`[suggest] in order "${track.title}": ${cur.at} spent, ${id} goes on`);
        return { autoplay: null, suggestions: rows, continuation: orderCursor(id, p, cur.rest.slice(i + 1)) };
      } catch (e) {
        deps.log(`[related] ${id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
      }
    }
    return { autoplay: null, suggestions: [], continuation: "" };
  };

  const pick = deps.playRow ? (rows: RelatedRow[]) => tryOr(() => deps.playRow!(rows), rows[0], deps.log) : undefined;
  const placeOf = (p: SourcePage, held: RelatedRow[]): Place | undefined => {
    if (held.length) return { seed: p.seed, skip: rowsOf(p).length - held.length, ...(p.from ? { c: p.from } : {}) };
    return p.cursor ? { seed: p.seed, c: p.cursor, skip: 0 } : undefined;
  };

  const turns = async (order: string[], start: Map<string, { page: Promise<SourcePage>; skip: number }>,
                       waiting: Record<string, Place>, taken: Set<string>, from: string | undefined, first: boolean) => {
    const current = new Map<string, SourcePage>();
    const failed = new Set<string>();
    const held = new Map<string, RelatedRow[]>();
    const more = async (id: string): Promise<Refill<RelatedRow>> => {
      const had = current.get(id);
      if (had && !had.cursor) return "spent";
      try {
        const p = had ? await capped(load(id, had.seed, had.cursor), SOURCE_TIMEOUT_MS) : await start.get(id)!.page;
        current.set(id, p);
        return rowsOf(p).slice(had ? 0 : start.get(id)!.skip);
      } catch (e) {
        deps.log(`[related] ${id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
        failed.add(id);
        return "spent";
      }
    };
    const res = await takeTurns({ order: order.filter((id) => start.has(id)), held, keys: keysOf, taken, blocked: (r) => blocked(r),
                                  ...(pick ? { pick } : {}), more }, UNIFIED_PAGE, from);
    const places: Record<string, Place> = {};
    for (const id of order) {
      if (waiting[id]) { places[id] = waiting[id]; continue; }
      const p = current.get(id);
      const pl = p && !res.spent.has(id) ? placeOf(p, held.get(id) ?? []) : undefined;
      if (pl) places[id] = pl;
    }
    const ids = Object.keys(places);
    const after = res.next ? order.indexOf(res.next) : 0;
    const next = [...order.slice(after), ...order.slice(0, after)].find((id) => ids.includes(id));
    const rows = res.rows.map((x) => x.row);
    const page = first ? autoplayFirst(rows) : { autoplay: null, suggestions: rows };
    const continuation = ids.length ? encodeCursor({ m: "u", s: places, shown: [...taken].slice(-SHOWN_CAP), ...(next ? { t: next } : {}) }) : "";
    return { page: { ...page, continuation }, failed: failed.size, asked: start.size };
  };
  const autoplayFirst = (rows: RelatedRow[]) => {
    const first = rows.findIndex(plays);
    return first < 0 ? { autoplay: null, suggestions: rows } : { autoplay: rows[first], suggestions: rows.filter((_, i) => i !== first) };
  };

  const unified = async (all: string[]): Promise<RelatedPage> => {
    const ids = awake(all);
    const asking = new Asking(ids, ask, SOURCE_TIMEOUT_MS);
    watch(asking, new Set());
    await gathered(asking, usable, STRAGGLER_MS);
    if (noneAnswered(asking.outcomes)) {
      log("unified", ids, asking.outcomes, "no source answered");
      throw new Error("no suggestion source answered");
    }
    const start = new Map<string, { page: Promise<SourcePage>; skip: number }>();
    const waiting: Record<string, Place> = {};
    ids.forEach((id, i) => {
      const o = asking.outcomes[i];
      if (o.state === "ok") start.set(id, { page: Promise.resolve(o.value), skip: 0 });
      else if (o.state === "pending") waiting[id] = { skip: 0, ...(seeds.get(id) ? { seed: seeds.get(id) } : {}) };
    });
    const { page } = await turns(ids, start, waiting, new Set(), undefined, true);
    log("unified", ids, asking.outcomes, `share ${shareOf([...(page.autoplay ? [page.autoplay] : []), ...page.suggestions])}; `
                                         + autoplayText(page));
    return page;
  };
  const unifiedMore = async (cur: UnifiedCursor): Promise<RelatedPage> => {
    const ids = Object.keys(cur.s);
    const start = new Map(ids.map((id) => {
      const pl = cur.s[id];
      const page = (async () => capped(load(id, pl.seed ?? await seedFor(id), pl.c), SOURCE_TIMEOUT_MS))();
      page.catch(() => {});
      return [id, { page, skip: pl.skip }] as const;
    }));
    const { page, failed, asked } = await turns(ids, start, {}, new Set(cur.shown), cur.t, false);
    deps.log(`[suggest] unified, more "${track.title}": ${page.suggestions.length} rows; share ${shareOf(page.suggestions)}`);
    if (asked > 0 && failed === asked && !page.suggestions.length) throw new Error("no suggestion source answered");
    return page;
  };

  return { ask, inOrder, follow, orderMore, unified, unifiedMore };
}

function tryOr<T>(f: () => T, fallback: T, log: (m: string) => void): T {
  try { return f(); }
  catch (e) { log(`[related] songs: ${String((e as Error)?.message ?? e).split("\n")[0]}`); return fallback; }
}
