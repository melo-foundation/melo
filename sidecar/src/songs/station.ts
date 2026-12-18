import { MAX_ROWS, type SongDescription } from "./model";
import { PAGE_MATCH_MS } from "./matching";
import type { SongPage } from "../plugins/manager";
import {
  SOURCE_TIMEOUT_MS, capped, decodeCursor, encodeCursor, relatedTrackOf, resolved, rowOf, seedSong,
  type RelatedRow, type RelatedTrack, type Resolve,
} from "./related";
import {
  Asking, PRIORITY_WAIT_MS, STRAGGLER_MS, SkipSource, SuggestMemory, firstInOrder, gathered, seedCopy, shareOf, takeTurns,
  type CopyRef, type Refill, type SourceMode,
} from "./suggest";

export interface StationDeps {
  sources(): string[];
  station(sourceId: string, seed: SongDescription, continuation?: string): Promise<SongPage>;
  related(sourceId: string, song: SongDescription, continuation?: string): Promise<SongPage>;
  youtube?(videoId: string): Promise<RelatedRow[]>;
  excluded(sourceId: string): boolean;
  refusal(sourceId: string): Error | null;
  hideUnplayable(): boolean;
  streams(): Set<string>;
  log(message: string): void;
  random?(): number;
  resolve?: Resolve;
  copyIdsOf?(source: string, id: string): string[];
  mode?(): SourceMode;
  copyOn?(target: string, source: string, id: string): CopyRef | undefined;
  matchOn?(target: string, source: string, id: string, budgetMs: number): Promise<void> | undefined;
  memory?: SuggestMemory;
  playRow?(rows: RelatedRow[]): RelatedRow;
}

export interface StationBatch { tracks: RelatedRow[]; continuation: string }

type Song = RelatedTrack & { source: string };

type SourceState =
  | { k: "station"; c?: string; seed?: Song }
  | { k: "walk"; from: Song; c?: string; next: Song[] }
  | { k: "yt"; v?: string; seed?: Song };

interface Held { row: RelatedRow; keys: string[]; song?: Song }

interface Station {
  seed: Song; seen: string[]; sources: Record<string, SourceState>; m: SourceMode; at?: string; rest: string[]; last?: Song;
  o?: string[]; held?: Record<string, Held[]>; t?: string;
}

const YOUTUBE = "youtube";
const NO_SUCH_CALL = -32601;
const UNAVAILABLE = -32050;
export const NO_STATION = -32051;

export class NoStationError extends Error {
  readonly code = NO_STATION;
}
const SEEN_CAP = 1000;
const ROUNDS = 5;
const NEXT_CAP = 20;

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
const keyOf = (source: string, id: string) => `${source}:${id}`;
const songKey = (id: string) => `song:${id}`;

function songOfRow(d: SongDescription): Song {
  return { id: d.copy!.id, source: d.copy!.source, title: d.title, artists: d.artists,
           ...(d.duration ? { duration: d.duration } : {}) };
}

function songOf(raw: unknown): Song | null {
  const t = relatedTrackOf(raw);
  return t?.source ? t as Song : null;
}

function stateOf(raw: unknown): SourceState | null {
  const r = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : null;
  const c = typeof r?.c === "string" && r.c ? { c: r.c } : {};
  const seed = songOf(r?.seed);
  if (r?.k === "station") return { k: "station", ...c, ...(seed ? { seed } : {}) };
  if (r?.k === "yt") return { k: "yt", ...(typeof r.v === "string" && r.v ? { v: r.v } : {}), ...(seed ? { seed } : {}) };
  if (r?.k !== "walk") return null;
  const from = songOf(r.from);
  const next = Array.isArray(r.next) ? r.next.map(songOf).filter((s): s is Song => s !== null) : [];
  return from ? { k: "walk", from, next, ...c } : null;
}

function heldOf(raw: unknown): Held | null {
  const r = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : null;
  const row = r?.row !== null && typeof r?.row === "object" ? r.row as RelatedRow : null;
  if (!row || typeof row.id !== "string" || !row.id || !Array.isArray(r!.keys)) return null;
  const song = songOf(r!.song);
  return { row, keys: r!.keys.filter((k): k is string => typeof k === "string"), ...(song ? { song } : {}) };
}

const modeOf = (v: unknown): SourceMode => (v === "order" || v === "unified" ? v : "follow");

function stationOf(continuation: string): Station | null {
  const v = continuation ? decodeCursor(continuation) : null;
  const seed = songOf(v?.seed);
  if (!v || !seed || !v.sources || typeof v.sources !== "object") return null;
  const sources: Record<string, SourceState> = {};
  for (const [id, raw] of Object.entries(v.sources)) {
    const s = stateOf(raw);
    if (s) sources[id] = s;
  }
  const strs = (l: unknown) => (Array.isArray(l) ? l.filter((k): k is string => typeof k === "string") : []);
  const last = songOf(v.last);
  const held: Record<string, Held[]> = {};
  if (v.held && typeof v.held === "object") {
    for (const [id, l] of Object.entries(v.held)) {
      const rows = Array.isArray(l) ? l.map(heldOf).filter((x): x is Held => x !== null) : [];
      if (rows.length) held[id] = rows;
    }
  }
  return { seed, seen: strs(v.seen), sources, m: modeOf(v.m), rest: strs(v.rest),
           ...(typeof v.at === "string" && v.at ? { at: v.at } : {}), ...(last ? { last } : {}),
           ...(Array.isArray(v.o) ? { o: strs(v.o) } : {}), ...(Object.keys(held).length ? { held } : {}),
           ...(typeof v.t === "string" && v.t ? { t: v.t } : {}) };
}

function pick(list: Song[], random: () => number): { from: Song; next: Song[] } {
  const i = Math.min(list.length - 1, Math.floor(random() * list.length));
  return { from: list[i], next: list.filter((_, j) => j !== i) };
}

function advance(s: SourceState, fresh: Song[], cursor: string | undefined, random: () => number): SourceState | null {
  if (s.k === "yt") {
    const last = [...fresh].reverse().find((x) => x.source === YOUTUBE);
    return last ? { k: "yt", v: last.id } : null;
  }
  if (s.k === "station") return cursor ? { ...s, c: cursor } : null;
  if (fresh.length) return { k: "walk", ...pick(fresh.slice(0, NEXT_CAP), random) };
  if (cursor) return { ...s, c: cursor };
  return s.next.length ? { k: "walk", ...pick(s.next, random) } : null;
}

const startOf = (id: string, seed?: Song): SourceState =>
  id === YOUTUBE ? { k: "yt", ...(seed ? { seed } : {}) } : { k: "station", ...(seed ? { seed } : {}) };

interface Answer { state: SourceState; page: SongPage }

function ytSong(r: RelatedRow): SongDescription {
  return { title: r.title, artists: r.artists?.length ? r.artists : r.channel ? [r.channel] : [], keys: [],
           ...(r.duration ? { duration: r.duration } : {}), ...(r.thumbnail ? { thumbnail: r.thumbnail } : {}),
           ...(r.album ? { album: r.album } : {}), copy: { source: YOUTUBE, id: r.id, media: "both" } };
}

async function batch(st: Station, count: number, deps: StationDeps, fallThrough = true): Promise<StationBatch> {
  const want = Math.min(MAX_ROWS, Math.max(1, Math.floor(count) || 20));
  const random = deps.random ?? Math.random;
  const memory = deps.memory ?? new SuggestMemory();
  const seedKey = keyOf(st.seed.source, st.seed.id);
  const copiesOf = (source: string, id: string): string[] => {
    try { return deps.copyIdsOf?.(source, id) ?? []; }
    catch (e) { deps.log(`[station] songs: ${String((e as Error)?.message ?? e).split("\n")[0]}`); return []; }
  };
  const seen = new Set([seedKey, ...st.seen, ...copiesOf(st.seed.source, st.seed.id).map(songKey)]);
  const until = Date.now() + SOURCE_TIMEOUT_MS;
  const live = new Map(Object.entries(st.sources));
  const failed = new Map<string, unknown>();
  let answered = false;
  const tracks: RelatedRow[] = [];
  const rowOptions = { hide: deps.hideUnplayable(), streams: deps.streams() };
  let matchLeft = PAGE_MATCH_MS;
  const holdsCopies = (id: string) => id === YOUTUBE || rowOptions.streams.has(id);

  const seedFor = async (id: string, from: Song): Promise<CopyRef> => {
    const playing = { source: from.source, id: from.id };
    if (!holdsCopies(id)) return playing;
    const c = await seedCopy(id, playing, from.title, deps, memory);
    if (!c) throw new SkipSource("no copy of the song");
    seen.add(keyOf(c.source, c.id));
    return c;
  };
  const ask = async (id: string, s: SourceState): Promise<Answer> => {
    if (s.k === "yt") {
      const v = s.v ?? (await seedFor(YOUTUBE, s.seed ?? st.seed)).id;
      return { state: s, page: { songs: (await deps.youtube!(v)).map(ytSong) } };
    }
    if (s.k === "station") {
      const from = s.seed ?? st.seed;
      const copy = await seedFor(id, from);
      const song = seedSong(from, from.source, copy);
      try { return { state: s, page: await deps.station(id, song, s.c) }; }
      catch (e) { if (codeOf(e) !== NO_SUCH_CALL) throw e; }
      s = { k: "walk", from: { ...from, id: copy.id, source: copy.source }, next: [] };
    }
    return { state: s, page: await deps.related(id, seedSong(s.from, s.from.source), s.c) };
  };

  interface Row { d: SongDescription; row: RelatedRow; keys: string[] }
  const freshOf = (songs: SongDescription[]): Row[] => {
    const mine = new Set<string>();
    return songs.flatMap((d) => {
      const row = rowOf(d, rowOptions);
      if (!row) return [];
      const keys = [d.copy ? keyOf(d.copy.source, d.copy.id) : row.id, ...(d.copy ? copiesOf(d.copy.source, d.copy.id).map(songKey) : [])];
      if (keys.some((k) => seen.has(k) || mine.has(k))) return [];
      for (const k of keys) mine.add(k);
      return [{ d, row, keys }];
    });
  };
  const matchAll = async (answers: Array<Answer | null>) => {
    const songs = answers.flatMap((a) => a?.page.songs ?? []);
    const began = Date.now();
    const matched = matchLeft > 0 ? await resolved(songs, deps.resolve, deps.log, "station", matchLeft) : songs;
    matchLeft -= Date.now() - began;
    let at = 0;
    return answers.map((a) => freshOf(matched.slice(at, at += a?.page.songs?.length ?? 0)));
  };
  const failOf = (id: string) => (e: unknown): null => {
    deps.log(`[station] ${id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
    failed.set(id, e);
    return null;
  };
  const lines: string[] = [];

  const held = new Map<string, Held[]>(Object.entries(st.held ?? {}));
  const heldRows = (list: Array<{ d: SongDescription; row: RelatedRow; keys: string[] }>): Held[] =>
    list.map((x) => ({ row: x.row, keys: x.keys, ...(x.d.copy ? { song: songOfRow(x.d) } : {}) }));
  const took = (id: string, a: Answer, list: Array<{ d: SongDescription; row: RelatedRow; keys: string[] }>) => {
    answered = true;
    const fresh = list.filter((x) => x.row.playable !== false && x.d.copy).map((x) => songOfRow(x.d));
    const next = advance(a.state, fresh, a.page.continuation, random);
    if (next) live.set(id, next); else live.delete(id);
    return heldRows(list);
  };
  if (st.m === "unified") {
    st.o ??= Object.keys(st.sources);
    const empty = [...live.keys()].filter((id) => !held.get(id)?.length);
    const waiting = new Set<string>();
    if (empty.length && until > Date.now()) {
      const asking = new Asking(empty, (id) => ask(id, live.get(id)!), until - Date.now());
      await gathered(asking, (a) => (a.page.songs ?? []).length > 0, STRAGGLER_MS);
      const answers = asking.outcomes.map((o, i) => o.state === "ok" ? o.value
        : o.state === "failed" ? failOf(empty[i])(o.skipped ? new SkipSource(o.error) : new Error(o.error)) : null);
      empty.forEach((id, i) => { if (asking.outcomes[i].state === "pending") waiting.add(id); });
      if (waiting.size) lines.push(`late ${[...waiting].join(", ")}`);
      const lists = await matchAll(answers);
      empty.forEach((id, i) => { if (answers[i]) held.set(id, took(id, answers[i]!, lists[i])); });
    }
    const more = async (id: string): Promise<Refill<Held>> => {
      if (failed.has(id) || waiting.has(id)) return "pass";
      const s = live.get(id);
      if (!s) return "spent";
      const left = until - Date.now();
      if (left <= 0) return "stop";
      const a = await capped(ask(id, s), left).catch(failOf(id));
      if (!a) return "pass";
      const [list] = await matchAll([a]);
      return took(id, a, list);
    };
    const pick = deps.playRow ? (rows: Held[]) => {
      try {
        const chosen = deps.playRow!(rows.map((x) => x.row));
        return rows.find((x) => x.row === chosen) ?? rows[0];
      } catch { return rows[0]; }
    } : undefined;
    const res = await takeTurns({ order: st.o.filter((id) => live.has(id) || held.has(id)), held, keys: (x) => x.keys,
                                  taken: seen, ...(pick ? { pick } : {}), more }, want, st.t);
    const given = res.rows.map((x) => x.row);
    tracks.push(...given.map((x) => x.row));
    if (given.length) answered = true;
    const lastPlays = [...given].reverse().find((x) => x.song && x.row.playable !== false);
    if (lastPlays) st.last = lastPlays.song;
    if (given.length) lines.push(`share ${shareOf(tracks)}`);
    for (const id of res.spent) { live.delete(id); held.delete(id); }
    st.held = Object.fromEntries([...held].filter(([id, l]) => l.length && st.o!.includes(id)));
    st.t = res.next;
  } else {
    for (let round = 0; round < ROUNDS && tracks.length < want; round++) {
      let left = until - Date.now();
      let ids = [...live.keys()].filter((id) => !failed.has(id));
      if (!ids.length && fallThrough && st.at && st.rest.length && left > 0) {
        deps.log(`[suggest] station "${st.seed.title}": ${st.at} spent; ${st.rest.join(", ")} next`);
        for (const id of st.rest) live.set(id, startOf(id, st.last ?? st.seed));
        ids = [...st.rest];
        st.rest = [];
        delete st.at;
      }
      if (!ids.length || left <= 0) break;
      let answers: Array<Answer | null>;
      if (!st.at) {
        const asking = new Asking(ids, (id) => ask(id, live.get(id)!), left);
        const usable = (a: Answer) => (a.page.songs ?? []).some((d) => !d.copy) || freshOf(a.page.songs ?? []).some((x) => x.row.playable !== false);
        const w = await firstInOrder(asking, usable, PRIORITY_WAIT_MS, (id) => { if (memory.cooldown.failed(id)) deps.log(`[suggest] ${id}: resting 60 s`); });
        asking.outcomes.forEach((o, i) => {
          if (o.state === "failed") failOf(ids[i])(o.skipped ? new SkipSource(o.error) : new Error(o.error));
        });
        const ok = asking.outcomes.findIndex((o) => o.state === "ok");
        const chosen = w >= 0 ? w : ok;
        lines.push(ids.map((id, i) => `${id} ${asking.outcomes[i].state}`).join(", "));
        if (chosen < 0) { for (const id of ids) live.delete(id); break; }
        st.at = ids[chosen];
        const order = deps.sources();
        st.rest = order.slice(order.indexOf(st.at) + 1).filter((id) => id !== YOUTUBE || !!deps.youtube);
        for (const id of ids) if (id !== st.at) live.delete(id);
        ids = [st.at];
        answers = [(asking.outcomes[chosen] as { value: Answer }).value];
        left = until - Date.now();
      } else {
        answers = await Promise.all(ids.map((id) => capped(ask(id, live.get(id)!), left).catch(failOf(id))));
      }
      const lists = await matchAll(answers);
      const rows = lists.flat();
      for (const x of rows) for (const k of x.keys) seen.add(k);
      tracks.push(...rows.map((x) => x.row));
      const lastPlays = [...rows].reverse().find((x) => x.d.copy && x.row.playable !== false);
      if (lastPlays) st.last = songOfRow(lastPlays.d);
      ids.forEach((id, i) => {
        const a = answers[i];
        if (!a) return;
        answered = true;
        const fresh = lists[i].filter((x) => x.row.playable !== false && x.d.copy).map((x) => songOfRow(x.d));
        const next = advance(a.state, fresh, a.page.continuation, random);
        if (next) live.set(id, next); else live.delete(id);
      });
    }
  }
  deps.log(`[suggest] station ${st.m} "${st.seed.title}": ${tracks.length} rows${st.at ? `, from ${st.at}` : ""}`
           + `${lines.length ? `; ${lines.join("; ")}` : ""}${failed.size ? `; failed ${[...failed.keys()].join(", ")}` : ""}`);

  if (!answered && failed.size) {
    const errors = [...failed.values()];
    if (errors.every((e) => e instanceof SkipSource)) throw new NoStationError("no source has this song");
    throw errors.find((e) => codeOf(e) === UNAVAILABLE) ?? new Error("no station source answered");
  }
  const holding = Object.keys(st.held ?? {}).length > 0;
  const goesOn = live.size > 0 || holding || (st.m !== "unified" && !!st.at && st.rest.length > 0);
  const continuation = goesOn
    ? encodeCursor({ seed: st.seed, seen: [seedKey, ...[...seen].filter((k) => k !== seedKey).slice(1 - SEEN_CAP)],
                     sources: Object.fromEntries(live), m: st.m, rest: st.rest,
                     ...(st.at ? { at: st.at } : {}), ...(st.last ? { last: st.last } : {}),
                     ...(st.m === "unified" ? { o: st.o, ...(holding ? { held: st.held } : {}), ...(st.t ? { t: st.t } : {}) } : {}) })
    : "";
  return { tracks, continuation };
}

export async function stationFor(seed: RelatedTrack, deps: StationDeps, count = 20): Promise<StationBatch> {
  const source = seed.source || YOUTUBE;
  const ids = deps.sources().filter((id) => id !== YOUTUBE || !!deps.youtube);
  if (!ids.length) {
    const refused = source !== YOUTUBE && !deps.excluded(source) ? deps.refusal(source) : null;
    throw refused ?? new NoStationError("no source makes stations");
  }
  const m = deps.mode?.() ?? "follow";
  const start = (asked: string[], mode: SourceMode, at?: string, rest: string[] = []): Station => ({
    seed: { ...seed, source }, seen: [keyOf(source, seed.id)], m: mode, rest,
    sources: Object.fromEntries(asked.map((id): [string, SourceState] => [id, startOf(id)])), ...(at ? { at } : {}),
  });
  if (m === "follow" && ids.includes(source)) {
    const own = await batch(start([source], "follow", source, ids.filter((id) => id !== source)), count, deps, false).catch((e) => {
      deps.log(`[station] ${source}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
      return null;
    });
    if (own?.tracks.some((t) => t.playable !== false)) return own;
    const others = ids.filter((id) => id !== source);
    if (!others.length) {
      if (own) return own;
      throw new NoStationError("no station source answered");
    }
    return batch(start(others, "order"), count, deps);
  }
  return batch(start(ids, m === "unified" ? "unified" : m), count, deps);
}

export async function stationMore(continuation: string, count: number, deps: StationDeps): Promise<StationBatch> {
  const st = stationOf(continuation);
  if (!st || (!Object.keys(st.sources).length && !st.rest.length && !st.held)) return { tracks: [], continuation: "" };
  return batch(st, count, deps);
}

export function stationReply(b: StationBatch) {
  return b.tracks.length || b.continuation
    ? { ok: true, tracks: b.tracks, continuation: b.continuation }
    : { ok: false, error: "No tracks found", code: NO_STATION, tracks: b.tracks, continuation: b.continuation };
}
