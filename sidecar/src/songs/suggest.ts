import type { SourceMode } from "../settings";

export type { SourceMode };

export const PRIORITY_WAIT_MS = 4000;
export const STRAGGLER_MS = 3000;
export const SEED_MATCH_MS = 3000;
export const UNIFIED_PAGE = 20;
const SEED_MISS_MS = 86_400_000;
const COOLDOWN_FAILS = 3;
const COOLDOWN_WINDOW_MS = 300_000;
const COOLDOWN_MS = 60_000;
const EMPTY_ASKS = 3;
const CACHE_MS = 600_000;
const CACHE_CAP = 64;

export function capped<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} s`)), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

export interface CopyRef { source: string; id: string; pageUrl?: string; privateLink?: boolean }

export class Cooldown {
  private fails = new Map<string, number[]>();
  private until = new Map<string, number>();
  constructor(private now: () => number = Date.now) {}

  resting(id: string): boolean {
    const u = this.until.get(id);
    return u !== undefined && this.now() < u;
  }

  failed(id: string): boolean {
    const t = this.now();
    const recent = (this.fails.get(id) ?? []).filter((x) => t - x < COOLDOWN_WINDOW_MS);
    recent.push(t);
    if (recent.length < COOLDOWN_FAILS) { this.fails.set(id, recent); return false; }
    this.fails.delete(id);
    this.until.set(id, t + COOLDOWN_MS);
    return true;
  }
}

export class AnswerCache {
  private entries = new Map<string, { at: number; value: Promise<unknown> }>();
  constructor(private now: () => number = Date.now) {}

  get<T>(key: string, ask: () => Promise<T>): Promise<T> {
    const t = this.now();
    const hit = this.entries.get(key);
    if (hit && t - hit.at < CACHE_MS) return hit.value as Promise<T>;
    const value = ask();
    this.entries.delete(key);
    this.entries.set(key, { at: t, value });
    value.catch(() => { if (this.entries.get(key)?.value === value) this.entries.delete(key); });
    while (this.entries.size > CACHE_CAP) this.entries.delete(this.entries.keys().next().value!);
    return value;
  }
}

export class SuggestMemory {
  readonly misses = new Map<string, number>();
  readonly cooldown: Cooldown;
  readonly cache: AnswerCache;
  constructor(readonly now: () => number = Date.now) {
    this.cooldown = new Cooldown(now);
    this.cache = new AnswerCache(now);
  }
}

export interface SeedDeps {
  copyOn?(target: string, source: string, id: string): CopyRef | undefined;
  matchOn?(target: string, source: string, id: string, budgetMs: number): Promise<void> | undefined;
  log(message: string): void;
}

export async function seedCopy(target: string, playing: CopyRef, title: string, deps: SeedDeps, memory: SuggestMemory,
                               match = true): Promise<CopyRef | null> {
  if (target === playing.source) return playing;
  const own = () => {
    try { return deps.copyOn?.(target, playing.source, playing.id); }
    catch (e) { deps.log(`[suggest] ${target}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); return undefined; }
  };
  const held = own();
  if (held) return held;
  const missKey = `${target}|${playing.source}:${playing.id}`;
  const missed = memory.misses.get(missKey);
  const fresh = missed === undefined || memory.now() - missed >= SEED_MISS_MS;
  if (match && fresh) {
    const looking = (() => {
      try { return deps.matchOn?.(target, playing.source, playing.id, SEED_MATCH_MS); }
      catch { return undefined; }
    })();
    if (looking) {
      await capped(looking, SEED_MATCH_MS).catch(() => {});
      const found = own();
      if (found) { memory.misses.delete(missKey); return found; }
      memory.misses.set(missKey, memory.now());
    }
  }
  deps.log(`[suggest] ${target}: no copy of "${title}"`);
  return null;
}

export type Outcome<T> =
  | { state: "pending" }
  | { state: "ok"; value: T; ms: number }
  | { state: "failed"; error: string; ms: number; skipped?: true };

export class SkipSource extends Error {}

export class Asking<T> {
  readonly outcomes: Outcome<T>[];
  readonly settled: Promise<void>;
  private listeners = new Set<() => void>();
  private began: number;

  constructor(readonly ids: string[], ask: (id: string) => Promise<T>, capMs: number, private now: () => number = Date.now) {
    this.began = now();
    this.outcomes = ids.map(() => ({ state: "pending" }));
    this.settled = Promise.all(ids.map((id, i) => {
      let p: Promise<T>;
      try { p = ask(id); } catch (e) { p = Promise.reject(e); }
      return capped(p, capMs).then(
        (value) => { this.outcomes[i] = { state: "ok", value, ms: this.now() - this.began }; },
        (e) => {
          this.outcomes[i] = { state: "failed", error: String((e as Error)?.message ?? e).split("\n")[0], ms: this.now() - this.began,
                               ...(e instanceof SkipSource ? { skipped: true as const } : {}) };
        },
      ).then(() => { for (const f of [...this.listeners]) f(); });
    })).then(() => {});
  }

  onChange(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  pending(): boolean { return this.outcomes.some((o) => o.state === "pending"); }
}

export function firstInOrder<T>(asking: Asking<T>, usable: (v: T) => boolean, waitMs: number,
                                missed?: (id: string) => void): Promise<number> {
  return new Promise((resolve) => {
    let waited = false, done = false;
    const decide = (): number | null => {
      let out = false;
      for (let i = 0; i < asking.outcomes.length; i++) {
        const o = asking.outcomes[i];
        if (o.state === "ok" && usable(o.value)) return i;
        if (o.state === "pending") {
          if (!waited) return null;
          out = true;
        }
      }
      return out ? null : -1;
    };
    const check = () => {
      if (done) return;
      const w = decide();
      if (w === null) return;
      done = true;
      clearTimeout(timer);
      off();
      resolve(w);
    };
    const timer = setTimeout(() => {
      waited = true;
      asking.outcomes.forEach((o, i) => { if (o.state === "pending") missed?.(asking.ids[i]); });
      check();
    }, waitMs);
    const off = asking.onChange(check);
    check();
  });
}

export function gathered<T>(asking: Asking<T>, usable: (v: T) => boolean, stragglerMs: number): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined, done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      off();
      resolve();
    };
    const check = () => {
      if (!asking.pending()) return finish();
      if (!timer && asking.outcomes.some((o) => o.state === "ok" && usable(o.value))) timer = setTimeout(finish, stragglerMs);
    };
    const off = asking.onChange(check);
    check();
  });
}

export type Refill<R> = R[] | "spent" | "pass" | "stop";

export interface Turns<R> {
  order: string[];
  held: Map<string, R[]>;
  keys(row: R): string[];
  taken: Set<string>;
  blocked?(row: R): boolean;
  pick?(rows: R[]): R;
  more(id: string): Promise<Refill<R>>;
}

export async function takeTurns<R>(t: Turns<R>, want: number, from?: string):
    Promise<{ rows: Array<{ row: R; source: string }>; next?: string; spent: Set<string> }> {
  const live = [...t.order];
  let at = from ? Math.max(0, live.indexOf(from)) : 0;
  const rows: Array<{ row: R; source: string }> = [];
  const spent = new Set<string>();
  const asks = new Map<string, number>();
  const gone = (r: R) => t.keys(r).some((k) => t.taken.has(k)) || !!t.blocked?.(r);
  while (rows.length < want && live.length) {
    if (at >= live.length) at = 0;
    const id = live[at];
    let q = t.held.get(id);
    if (!q) t.held.set(id, q = []);
    while (q.length && gone(q[0])) q.shift();
    if (!q.length) {
      const n = asks.get(id) ?? 0;
      const r = n < EMPTY_ASKS ? await t.more(id) : "pass";
      if (r === "stop") return { rows, next: id, spent };
      if (r === "spent" || r === "pass") {
        if (r === "spent") spent.add(id);
        live.splice(at, 1);
        continue;
      }
      asks.set(id, n + 1);
      q.push(...r);
      continue;
    }
    asks.delete(id);
    const row = q.shift()!;
    const ks = new Set(t.keys(row));
    const same: R[] = [];
    for (const [other, oq] of t.held) {
      if (other === id) continue;
      const r = oq.find((x) => t.keys(x).some((k) => ks.has(k)));
      if (r) same.push(r);
    }
    for (const r of [row, ...same]) for (const k of t.keys(r)) t.taken.add(k);
    rows.push({ row: same.length && t.pick ? t.pick([row, ...same]) : row, source: id });
    at++;
  }
  return { rows, ...(live.length ? { next: live[at % live.length] } : {}), spent };
}

export function shareOf(rows: Array<{ source?: string }>, fallback = "youtube"): string {
  const n = new Map<string, number>();
  for (const r of rows.slice(0, 10)) n.set(r.source || fallback, (n.get(r.source || fallback) ?? 0) + 1);
  return [...n].map(([s, k]) => `${s} ${k}`).join(", ") || "none";
}

export function outcomeText<T>(id: string, o: Outcome<T>, rows: (v: T) => number): string {
  if (o.state === "pending") return `${id} out`;
  if (o.state === "failed") return o.skipped ? `${id} skipped` : `${id} failed after ${o.ms} ms (${o.error})`;
  return `${id} ${o.ms} ms ${rows(o.value)} rows`;
}
