import { createHash } from "crypto";
import type { Found, Identity, IdentitySettings, IdentityStore, MatchCall, MatchTarget, Matcher } from "./identity";
import { compareSongs, lengthApart, matchable, MATCH_RULES, normalizeSide, oneRecording, pickMatch, songReadings, searchesUploader, uploaderName, wordsVerdict, type MatchSide,
         type Recording, type Verdict } from "./match";
import { DEEZER, trustedHow, type CopyRef, type SongDescription, type SongKey, type StoredKey } from "./model";
import type { VideoMatcher } from "./video-find";
import { suggestMetadata } from "../metadata-heuristic";

export type Priority = "play" | "prefetch" | "list" | "add" | "background";

export const MISS_TTL_MS = 86_400_000;
export const MISS_TTL_BACKGROUND_MS = 7 * MISS_TTL_MS;
export const OPEN_GAP_MS = 60_000;
export const FAILED_RETRY_MS = [60_000, 300_000, 900_000, 3_600_000];
const failedWait = (fails: number) => FAILED_RETRY_MS[Math.min(fails, FAILED_RETRY_MS.length) - 1];
export const BACKGROUND_GAP_MS = 2000;
export const DAILY_CAP = 1000;
export const BROWSE_CAP = 800;
export const MATCH_TIMEOUT_MS = 8000;
const URGENT_AT_ONCE = 2;
const AT_ONCE = 4;
export const REST_AFTER = 3;
export const REST_MS = [3_600_000, 14_400_000, 86_400_000];
const SOFT_WALL = 3;
const IDLE_MS = 3_600_000;
const BUSY_MS = 250;
const WALK_SLICE = 200;
const DAY_MS = 86_400_000;
const PRUNE_MS = 3_600_000;
export const PAGE_MATCH_MS = 5000;
const PAGE_AT_ONCE = 4;
const PAGE_MEMO = 2000;
const MB_RETRY_MS = 600_000;

const RANK: Record<Priority, number> = { background: 0, add: 1, list: 2, prefetch: 3, play: 4 };
const ISRC_SEARCH: Verdict = { level: "exact", why: "isrc search" };
export { DEEZER } from "./model";
const urgent = (p: Priority) => RANK[p] >= RANK.prefetch;

export interface MatchDeps {
  matchers(): Matcher[];
  identity: Identity;
  settings(): IdentitySettings;
  busy(): boolean;
  checks: Pick<IdentityStore, "checkOf" | "noteCheck" | "noteFailed" | "noteRequest" | "requestsSince" | "pruneRequests">;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(m: string): void;
  paused?(source: string): boolean;
  isrc?(side: MatchSide, call: MatchCall): Promise<string | null>;
  isrcRecord?(code: string, call: MatchCall): Promise<IsrcRecord | null>;
}

export interface IsrcRecord { title: string; artists: string[]; duration?: number }

type Gate = "ask" | "skip" | "end";
interface Job { songId: string; priority: Priority; sources?: Set<string>; ttl?: number; open?: true; done: Promise<void>; finish(): void }
interface Holder { id: string }

const AKA_CALLS = 2;

export function pluginMatcher(sourceId: string, match: (sourceId: string, song: SongDescription) => Promise<Found[]>, timeoutMs?: number): Matcher {
  return {
    source: sourceId,
    usesKeys: true,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    match: async (side, call) => {
      const ask = (song: SongDescription) => {
        call?.request?.();
        return match(sourceId, song);
      };
      const givenUp = () => !!call?.signal?.aborted;
      const own = describe(side, uploaderName(side.channel));
      let found = await ask(own);
      const { aka: _aka, ...bare } = own;
      for (const r of songReadings(side).slice(1, AKA_CALLS + 1)) {
        if (!Array.isArray(found) || found.length || givenUp()) break;
        found = await ask({ ...bare, title: r.title, artists: r.artists });
      }
      return Array.isArray(found) && !found.length && !givenUp() && searchesUploader(side) ? ask(describe(side, "")) : found;
    },
  };
}

const describe = (side: MatchSide, uploader: string): SongDescription => ({
  title: side.title, artists: side.artists ?? [], ...(uploader ? { uploader } : {}),
  ...(side.duration !== undefined ? { duration: side.duration } : {}),
  keys: side.keys.map(({ kind, value }) => ({ kind, value })),
  ...(side.aka?.length ? { aka: songReadings(side).slice(1).map((r) => (r.artists.length ? r : { title: r.title })) } : {}),
});

export function pluginVideoMatcher(sourceId: string,
                                   match: (sourceId: string, song: SongDescription, o: { picture: true }) => Promise<Found[]>): VideoMatcher {
  return { source: sourceId, match: (side, o) => { o.request?.(); return match(sourceId, describe(side, uploaderName(side.channel)), { picture: true }); } };
}

const current = (c: { rules?: number }) => (c.rules ?? 0) === MATCH_RULES;
const splitKey = (key: string): [string, string] => {
  const at = key.indexOf(":");
  return [key.slice(0, at), key.slice(at + 1)];
};
const message = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0];

const LIST_SLICE = 50;

export function listTracksAdded(ids: string[], d: { identity: Pick<Identity, "added">; queue: Pick<MatchQueue, "startBackground">;
                                                    log(m: string): void }): void {
  let i = 0;
  const slice = () => {
    for (const end = Math.min(ids.length, i + LIST_SLICE); i < end; i++) {
      try { d.identity.added(ids[i]); }
      catch (e) { d.log(`[identity] ${ids[i]}: ${message(e)}`); }
    }
    if (i < ids.length) setImmediate(slice);
    else d.queue.startBackground();
  };
  slice();
}

const LEVEL_RANK: Record<string, number> = { exact: 2, likely: 1, none: 0 };

export class MatchQueue {
  private pending: Job[] = [];
  private running = 0;
  private urgentRunning = 0;
  private inflight = new Map<string, Promise<void>>();
  private gen = 0;
  private walking = false;
  private wakeIdle: (() => void) | undefined;
  private looseDone = new Set<string>();
  private broken = new Set<string>();
  private sent = new Map<string, number[]>();
  private seeded = false;
  private pruned = 0;
  private lastAsk = new Map<string, number>();
  private unanswered = new Map<string, number>();
  private rests = new Map<string, number>();
  private restUntil = new Map<string, number>();
  private empties = new Map<string, string[]>();
  private pageEmpties = new Map<string, number>();
  private looking = 0;
  private played = new Set<string>();
  private begun = false;
  private opening = new Map<string, { done: Promise<void>; sources: string[] }>();
  private opened = new Map<string, number>();

  constructor(private d: MatchDeps) {}

  matchSong(songId: string, o: { priority: Priority; sources?: string[]; budgetMs?: number; ttl?: number; open?: true }): Promise<void> {
    if (this.off()) return Promise.resolve();
    const work = this.enqueue(songId, o.priority, o.sources, o.ttl, o.open);
    if (o.priority === "play" && this.d.isrc) {
      this.played.add(songId);
      if (this.begun) this.startBackground();
    }
    return o.budgetMs === undefined ? work : Promise.race([work, this.d.sleep(Math.max(0, o.budgetMs))]);
  }

  askOnOpen(songId: string): Promise<void> | undefined {
    const running = this.opening.get(songId);
    if (running || this.off()) return running?.done;
    const t = this.d.identity.matchTarget(songId);
    if (!t.copy || !t.side.title) return undefined;
    const sources = this.d.matchers().filter((m) => this.dueOnOpen(t.copy!, t.held, m.source) && this.open(m.source, { paused: false, resting: false }))
      .map((m) => m.source);
    if (!sources.length) return undefined;
    for (const s of sources) this.opened.set(`${t.copy}|${s}`, this.d.now());
    const ask = this.matchSong(songId, { priority: "play", sources, open: true }).finally(() => this.opening.delete(songId));
    this.opening.set(songId, { done: ask, sources });
    return ask;
  }

  openAsk(songId: string): Promise<void> | undefined {
    return this.opening.get(songId)?.done;
  }

  openSources(songId: string): string[] {
    return [...(this.opening.get(songId)?.sources ?? [])];
  }

  startBackground(): void {
    this.begun = true;
    if (this.off()) return;
    if (this.walking) { this.wakeIdle?.(); return; }
    this.walking = true;
    this.seed();
    const gen = this.gen;
    void this.background(gen)
      .catch((e) => this.d.log(`[match] background: ${message(e)}`))
      .finally(() => { if (gen === this.gen) this.walking = false; });
  }

  stop(): void {
    this.gen++;
    this.walking = false;
    this.wakeIdle?.();
    for (const j of this.pending.splice(0)) j.finish();
  }

  level(): IdentitySettings["merge"] {
    return this.d.settings().merge;
  }

  async copyFor(side: MatchSide, o: { copy: string; plays?(source: string): boolean }): Promise<Found | null | undefined> {
    if (this.off()) return undefined;
    if (!matchable(side)) return null;
    const me = normalizeSide(side), gen = this.gen, exact = this.d.settings().merge === "exact";
    let settled = true;
    this.looking++;
    try {
      for (const m of this.d.matchers()) {
        if (gen !== this.gen || this.off()) return undefined;
        if (o.plays && !o.plays(m.source)) continue;
        const was = this.d.checks.checkOf(o.copy, m.source);
        if (was && !was.found && current(was) && this.d.now() - was.at < MISS_TTL_MS) continue;
        if (!this.open(m.source, { cap: BROWSE_CAP })) { settled = false; continue; }
        const answer = await this.lookup(m, side, gen);
        if (!answer) { settled = false; continue; }
        const near = (f: Found) => {
          if (f.linkKey) return true;
          const n = normalizeSide(f.side), v = compareSongs(me, n);
          return v.level === "exact" || (v.level === "likely" && !lengthApart(me, n));
        };
        const pick = pickMatch(answer.found.filter((f) => f?.source === m.source && f.copy?.id && f.side && near(f))
          .map((f) => ({ item: f, verdict: f.linkKey ? ISRC_SEARCH : compareSongs(me, normalizeSide(f.side)) })));
        const hit = !!pick && (!exact || pick.verdict.level === "exact");
        if (hit || answer.sure) this.d.checks.noteCheck(o.copy, m.source, hit, this.d.now(), MATCH_RULES);
        if (hit) return pick!.item;
      }
      return settled ? null : undefined;
    } finally { this.looking--; }
  }

  requests(source: string): (() => void) | undefined {
    return this.open(source, { cap: BROWSE_CAP }) ? () => this.count(source) : undefined;
  }

  async pictureSearch(source: string, ask: (call: MatchCall) => Promise<Found[]>): Promise<Found[]> {
    if (!this.open(source)) throw new Error(`${source} is at its cap, resting or paused`);
    const canary = this.d.matchers().find((m) => m.source === source)?.canary;
    const m: Matcher = { source, ...(canary ? { canary } : {}), match: (_side, call) => ask(call ?? {}) };
    const answer = await this.lookup(m, { title: "", keys: [] }, this.gen);
    if (!answer?.sure) throw new Error(`no answer from ${source}`);
    return answer.found;
  }

  working(): boolean {
    return this.pending.length > 0 || this.running > 0 || this.urgentRunning > 0 || this.looking > 0;
  }

  private meter(source: string): () => void {
    let sent = 0;
    this.count(source);
    return () => { if (sent++) this.count(source); };
  }

  private async lookup(m: Matcher, side: MatchSide, gen: number): Promise<{ found: Found[]; sure: boolean } | undefined> {
    const abort = new AbortController();
    let answer: Found[];
    try {
      answer = await this.timed(m.match(side, { signal: abort.signal, request: this.meter(m.source) }), () => abort.abort(), m.timeoutMs);
      if (!Array.isArray(answer)) answer = [];
    } catch (e) {
      if (gen === this.gen) this.noteUnanswered(m.source, message(e));
      return undefined;
    }
    if (gen !== this.gen) return undefined;
    if (answer.length || !m.canary) {
      this.pageEmpties.delete(m.source);
      this.answered(m.source);
      return { found: answer, sure: true };
    }
    const n = (this.pageEmpties.get(m.source) ?? 0) + 1;
    this.pageEmpties.set(m.source, n);
    if (n < SOFT_WALL) return { found: [], sure: false };
    this.pageEmpties.delete(m.source);
    const stop = new AbortController();
    const open = await this.timed(m.canary({ signal: stop.signal, request: this.meter(m.source) }), () => stop.abort())
      .catch(() => false);
    if (gen !== this.gen) return undefined;
    if (!open) {
      for (let i = 0; i < SOFT_WALL; i++) this.noteUnanswered(m.source, `no rows from ${SOFT_WALL} searches in a row`, i > 0);
      return undefined;
    }
    this.answered(m.source);
    return { found: [], sure: true };
  }

  countRequest(source: string): void {
    this.count(source);
  }

  private count(source: string): void {
    this.seed();
    const now = this.d.now();
    let list = this.sent.get(source);
    if (!list) this.sent.set(source, list = []);
    list.push(now);
    try {
      this.d.checks.noteRequest(source, now);
      if (now - this.pruned >= PRUNE_MS) { this.pruned = now; this.d.checks.pruneRequests(now - DAY_MS); }
    } catch (e) {
      this.d.log(`[match] requests: ${message(e)}`);
    }
  }

  private off(): boolean {
    return this.d.settings().merge === "off";
  }

  private seed(): void {
    if (this.seeded) return;
    this.seeded = true;
    this.pruned = this.d.now();
    try {
      for (const c of this.d.checks.requestsSince(this.d.now() - DAY_MS)) {
        let list = this.sent.get(c.source);
        if (!list) this.sent.set(c.source, list = []);
        list.push(c.at);
      }
    } catch (e) {
      this.d.log(`[match] requests: ${message(e)}`);
    }
  }

  private enqueue(songId: string, priority: Priority, sources?: string[], ttl?: number, open?: true): Promise<void> {
    const want = sources ? new Set(sources) : undefined;
    const waiting = this.pending.find((j) => j.songId === songId);
    if (waiting) {
      if (RANK[priority] > RANK[waiting.priority]) waiting.priority = priority;
      if (ttl !== undefined) waiting.ttl = Math.min(ttl, waiting.ttl ?? ttl);
      waiting.sources = waiting.sources && want ? new Set([...waiting.sources, ...want]) : undefined;
      if (open) waiting.open = open;
      this.pump();
      return waiting.done;
    }
    let finish = () => {};
    const done = new Promise<void>((ok) => { finish = ok; });
    this.pending.push({ songId, priority, ...(want ? { sources: want } : {}), ...(ttl !== undefined ? { ttl } : {}), ...(open ? { open } : {}), done, finish });
    this.pump();
    return done;
  }

  private pump(): void {
    this.pending.sort((a, b) => RANK[b.priority] - RANK[a.priority]);
    for (let i = 0; i < this.pending.length;) {
      const job = this.pending[i], hurry = urgent(job.priority);
      if (hurry ? this.urgentRunning >= URGENT_AT_ONCE : this.running >= AT_ONCE) { i++; continue; }
      this.pending.splice(i, 1);
      if (hurry) this.urgentRunning++; else this.running++;
      const gen = this.gen, ttl = job.ttl ?? (job.priority === "background" ? MISS_TTL_BACKGROUND_MS : MISS_TTL_MS);
      void this.runSong(job.songId, { ttl, sources: job.sources, ...(job.open ? { open: true } : {}) }, gen)
        .catch((e) => this.d.log(`[match] ${job.songId}: ${message(e)}`))
        .finally(() => {
          if (hurry) this.urgentRunning--; else this.running--;
          job.finish();
          this.pump();
        });
    }
  }

  private async runSong(songId: string, o: { ttl: number; sources?: Set<string>; loose?: boolean; open?: true;
                                             gate?: (source: string) => Promise<Gate> },
                        gen: number): Promise<void> {
    if (this.off()) return;
    const song: Holder = { id: songId };
    if (o.loose !== false) this.matchLibrary(song);
    let target = this.d.identity.matchTarget(song.id);
    if (!target.copy || !target.side.title || !matchable(target.side)) return;
    let fresh = false;
    if (o.gate && this.isrcDue(target)) {
      const g = await o.gate(DEEZER);
      if (g === "end") return;
      if (g === "ask" && await this.askIsrc(target, gen)) {
        target = this.d.identity.matchTarget(song.id);
        fresh = true;
      }
    }
    const due = this.d.matchers().filter((m) => (!o.sources || o.sources.has(m.source))
      && (o.open ? this.dueOnOpen(target.copy!, target.held, m.source, false)
                : fresh && m.usesKeys ? !target.held.has(m.source) : this.due(target.copy!, target.held, m.source, o.ttl)));
    if (!o.gate) {
      await Promise.all(due.filter((m) => this.open(m.source, { paused: false, resting: o.open !== true })).map((m) => this.ask(m, target, song, gen)));
      return;
    }
    for (const m of due) {
      const g = await o.gate(m.source);
      if (g === "end") return;
      if (g === "ask") await this.ask(m, target, song, gen);
    }
  }

  private isrcDue(t: { copy?: string; side?: MatchSide; songId?: string }): boolean {
    if (!this.d.isrc || !t.copy || (t.side && !((t.side.duration ?? 0) > 0))) return false;
    const c = this.d.checks.checkOf(t.copy, DEEZER);
    if (c?.fails && this.d.now() - c.at < failedWait(c.fails)) return false;
    if (c && (c.found || (current(c) && this.d.now() - c.at < MISS_TTL_BACKGROUND_MS))) return false;
    const keys = t.side?.keys ?? (t.songId ? this.d.identity.keysOf(t.songId) : []);
    let mv: boolean | undefined;
    const video = () => mv ??= !!(t.side ?? (t.songId ? this.d.identity.sideOf(t.songId) : undefined))?.mv;
    return !keys.some((k) => k.kind === "isrc" && !(k.copy && this.d.identity.joinedByWords(k.copy) && video()));
  }

  private async askIsrc(target: MatchTarget, gen: number): Promise<boolean> {
    const abort = new AbortController(), copy = target.copy!;
    let isrc: string | null;
    try {
      isrc = await this.timed(this.d.isrc!(target.side, { signal: abort.signal, request: () => this.count(DEEZER) }), () => abort.abort());
    } catch (e) {
      if (gen === this.gen) { this.noteUnanswered(DEEZER, message(e)); this.d.checks.noteFailed(copy, DEEZER, this.d.now()); }
      return false;
    }
    if (gen !== this.gen || this.off()) return false;
    this.answered(DEEZER);
    const song = isrc ? this.d.identity.learned(copy, [{ kind: "isrc", value: isrc, how: "deezer", copy }]) : undefined;
    this.d.checks.noteCheck(copy, DEEZER, !!isrc, this.d.now(), MATCH_RULES);
    return !!song && this.d.identity.keysOf(song).some((k) => k.kind === "isrc" && k.value === isrc);
  }

  private due(copy: string, held: Set<string>, source: string, ttl: number): boolean {
    if (held.has(source)) return false;
    const c = this.d.checks.checkOf(copy, source);
    if (c?.fails) return this.d.now() - c.at >= failedWait(c.fails);
    return !c || (!c.found && !current(c)) || this.d.now() - c.at >= ttl;
  }

  private dueOnOpen(copy: string, held: Set<string>, source: string, paced = true): boolean {
    if (held.has(source)) return false;
    const c = this.d.checks.checkOf(copy, source);
    if (c?.fails) return this.d.now() - c.at >= failedWait(c.fails);
    if (c?.found && current(c)) return false;
    const last = this.opened.get(`${copy}|${source}`);
    return !paced || last === undefined || this.d.now() - last >= OPEN_GAP_MS;
  }

  private matchLibrary(song: Holder): void {
    const found: Found[] = [];
    for (const other of this.d.identity.looseCandidates(song.id, { lead: true })) {
      let t: MatchTarget;
      try { t = this.d.identity.matchTarget(other); } catch { continue; }
      if (!t.copy) continue;
      const [source, id] = splitKey(t.copy);
      found.push({ source, copy: { source, id, media: source === "youtube" ? "both" : "sound" }, side: t.side });
    }
    this.judge(song, found);
  }

  private ask(m: Matcher, target: MatchTarget, song: Holder, gen: number): Promise<void> {
    const key = `${target.copy}|${m.source}`;
    const out = this.inflight.get(key);
    if (out) return out;
    const run = (async () => {
      const abort = new AbortController();
      const call: MatchCall = { signal: abort.signal, request: this.meter(m.source) };
      let answer: Found[];
      try {
        answer = await this.timed(m.match(target.side, call), () => abort.abort(), m.timeoutMs);
        if (!Array.isArray(answer)) answer = [];
      } catch (e) {
        this.noteUnanswered(m.source, message(e));
        this.d.checks.noteFailed(target.copy!, m.source, this.d.now());
        return;
      }
      if (gen !== this.gen || this.off()) return;
      const copy = target.copy!, at = this.d.now();
      if (m.canary) {
        const waiting = this.empties.get(m.source) ?? [];
        if (!answer.length) {
          waiting.push(copy);
          this.empties.set(m.source, waiting);
          if (waiting.length < SOFT_WALL) return;
          this.empties.delete(m.source);
          const stop = new AbortController();
          const open = await this.timed(m.canary({ signal: stop.signal, request: this.meter(m.source) }),
                                        () => stop.abort()).catch(() => false);
          if (gen !== this.gen || this.off()) return;
          if (!open) {
            for (let i = 0; i < waiting.length; i++) this.noteUnanswered(m.source, `no rows from ${SOFT_WALL} searches in a row`, i > 0);
            return;
          }
          this.answered(m.source);
          for (const c of waiting) this.d.checks.noteCheck(c, m.source, false, this.d.now(), MATCH_RULES);
          return;
        }
        this.empties.delete(m.source);
        for (const c of waiting) this.d.checks.noteCheck(c, m.source, false, at, MATCH_RULES);
      }
      this.answered(m.source);
      answer = await this.checkIsrcs(answer);
      if (gen !== this.gen || this.off()) return;
      const hit = this.judge(song, answer);
      this.d.checks.noteCheck(copy, m.source, hit, at, MATCH_RULES);
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, run);
    return run;
  }

  private timed<T>(p: Promise<T>, giveUp: () => void, timeoutMs = MATCH_TIMEOUT_MS): Promise<T> {
    let settled = false;
    const watched = p.finally(() => { settled = true; });
    return Promise.race([watched, this.d.sleep(timeoutMs).then((): Promise<T> => {
      if (settled) return new Promise<T>(() => {});
      giveUp();
      throw new Error(`no answer in ${timeoutMs / 1000} s`);
    })]);
  }

  private async checkIsrcs(answer: Found[]): Promise<Found[]> {
    const out: Found[] = [];
    for (const f of answer) {
      const typed = f?.side?.artistsMayBeUploaders || f?.side?.keysByUploader
        ? (f.side.keys ?? []).filter((k) => k.kind === "isrc" && (k.how === "declared" || k.how === "inferred")) : [];
      if (!typed.length) { out.push(f); continue; }
      const keys: StoredKey[] = (f.side.keys ?? []).filter((k) => !typed.includes(k));
      for (const k of typed) {
        let rec: IsrcRecord | null | undefined;
        const abort = new AbortController();
        try {
          rec = this.d.isrcRecord ? await this.timed(this.d.isrcRecord(k.value, { signal: abort.signal, request: () => this.count(DEEZER) }),
                                                     () => abort.abort()) : undefined;
        } catch { rec = undefined; }
        const mine = normalizeSide({ ...f.side, keys: [] });
        if (!rec) keys.push({ ...k, how: "inferred" });
        else if (wordsVerdict(mine, normalizeSide({ ...rec, keys: [] })).level !== "none") keys.push({ ...k, how: "declared" });
        else this.d.log(`[match] isrc ${k.value} of ${f.source}:${f.copy.id} names another song: ${rec.title}`);
      }
      out.push({ ...f, side: { ...f.side, keys } });
    }
    return out;
  }

  private judge(song: Holder, found: Found[]): boolean {
    const bySource = new Map<string, Found[]>();
    for (const f of found) {
      if (!f?.source || !f.copy?.id || !f.side) continue;
      let list = bySource.get(f.source);
      if (!list) bySource.set(f.source, list = []);
      list.push(f);
    }
    let hit = false;
    for (const list of bySource.values()) {
      const sides = this.d.identity.sidesOf(song.id);
      const judged = list.map((f) => ({ item: f, verdict: this.d.identity.verdictOf(song.id, f, sides) }));
      let pick = pickMatch(judged);
      if (!pick) {
        const best = Math.max(0, ...judged.map((x) => LEVEL_RANK[x.verdict.level]));
        const top = best ? judged.filter((x) => LEVEL_RANK[x.verdict.level] === best) : [];
        if (top.length < 2) continue;
        if (oneRecording(top.map((x) => normalizeSide(x.item.side)))) pick = top[0];
        else {
          for (const x of top) {
            const r = this.d.identity.consider(song.id, x.item, { offerOnly: true });
            song.id = r.songId;
            if (r.result === "offered" || r.result === "merged") hit = true;
          }
          continue;
        }
      }
      const r = this.d.identity.consider(song.id, pick.item);
      song.id = r.songId;
      if (r.result === "merged" || r.result === "offered") hit = true;
    }
    return hit;
  }

  private answered(source: string): void {
    this.unanswered.delete(source);
    this.rests.delete(source);
  }

  private noteUnanswered(source: string, why: string, quiet = false): void {
    const n = (this.unanswered.get(source) ?? 0) + 1;
    this.unanswered.set(source, n);
    if (!quiet) this.d.log(`[match] ${source}: ${why}`);
    if (n < REST_AFTER) return;
    const level = this.rests.get(source) ?? 0, ms = REST_MS[Math.min(level, REST_MS.length - 1)];
    this.rests.set(source, level + 1);
    this.unanswered.delete(source);
    this.restUntil.set(source, this.d.now() + ms);
    this.d.log(`[match] ${source} is not answering; the background leaves it for ${ms / 3_600_000} h`);
  }

  private async background(gen: number): Promise<void> {
    const live = () => gen === this.gen && !this.off();
    while (live()) {
      let asked = 0, read = 0, matchers = this.d.matchers();
      const gate = async (source: string): Promise<Gate> => {
        if (!this.open(source, { cap: BROWSE_CAP })) return "skip";
        const wait = (this.lastAsk.get(source) ?? -Infinity) + BACKGROUND_GAP_MS - this.d.now();
        if (wait > 0) await this.d.sleep(wait);
        if (!(await this.idle(live))) return "end";
        this.lastAsk.set(source, this.d.now());
        asked++;
        return "ask";
      };
      const run = async (songId: string, loose: boolean) => {
        if (!(await this.idle(live))) return false;
        try {
          await this.runSong(songId, { ttl: MISS_TTL_BACKGROUND_MS, loose, gate }, gen);
        } catch (e) {
          this.broken.add(songId);
          this.d.log(`[match] ${songId}: ${message(e)}`);
        }
        await this.d.sleep(0);
        return true;
      };
      const songs = this.d.identity.librarySongs();
      for (let i = 0; i <= songs.length; i++) {
        if (!live()) return;
        for (const songId of [...this.played]) {
          this.played.delete(songId);
          let t: MatchTarget;
          try { t = this.d.identity.matchTarget(songId); } catch { continue; }
          if (this.broken.has(songId) || !this.isrcDue(t) || !this.open(DEEZER, { cap: BROWSE_CAP })) continue;
          if (!(await run(songId, false))) return;
        }
        const s = songs[i];
        if (!s) break;
        if (++read % WALK_SLICE === 0) { await this.d.sleep(0); matchers = this.d.matchers(); }
        if (this.broken.has(s.songId)) continue;
        const loose = !this.looseDone.has(s.songId);
        const due = matchers.some((m) => this.open(m.source, { cap: BROWSE_CAP }) && this.due(s.copy, s.held, m.source, MISS_TTL_BACKGROUND_MS))
          || (this.open(DEEZER, { cap: BROWSE_CAP }) && this.isrcDue({ copy: s.copy, songId: s.songId }));
        if (!due && !loose) continue;
        this.looseDone.add(s.songId);
        if (!(await run(s.songId, loose))) return;
      }
      if (!asked && live()) {
        await Promise.race([this.d.sleep(IDLE_MS), new Promise<void>((ok) => { this.wakeIdle = ok; })]);
        this.wakeIdle = undefined;
      }
    }
  }

  private open(source: string, o: { cap?: number; paused?: boolean; resting?: boolean } = {}): boolean {
    this.seed();
    const now = this.d.now(), list = this.sent.get(source);
    while (list?.length && list[0] <= now - DAY_MS) list.shift();
    return (list?.length ?? 0) < (o.cap ?? DAILY_CAP) && (o.resting === false || now >= (this.restUntil.get(source) ?? 0))
      && !(o.paused !== false && this.d.paused?.(source));
  }

  private async idle(live: () => boolean): Promise<boolean> {
    while (live() && (this.d.busy() || this.pending.length || this.running || this.urgentRunning || this.looking)) await this.d.sleep(BUSY_MS);
    return live();
  }
}

export interface ResolveDeps {
  identity: Identity;
  queue: MatchQueue;
  mb(mbid: string): Promise<Recording | null>;
  plays?(source: string): boolean;
  stale?(): boolean;
  log?(m: string): void;
}

interface Matched { copy: CopyRef; through: SongKey[] }
interface Memo { hit?: Matched; until: number }
const memos = new WeakMap<MatchQueue, Map<string, Memo>>();
const mbMemos = new WeakMap<MatchQueue, Map<string, { p: Promise<Recording | null>; until: number }>>();

function remember<T>(map: Map<string, T>, key: string, v: T): void {
  map.delete(key);
  map.set(key, v);
  while (map.size > PAGE_MEMO) map.delete(map.keys().next().value!);
}

const descKey = (x: SongDescription, level: string) => createHash("sha1").update(
  JSON.stringify([level, x.title, x.artists, x.duration ?? 0, x.keys.map((k) => `${k.kind}:${k.value}`).sort(),
                  ...(x.artistsMayBeUploaders ? ["uploaders"] : [])])).digest("hex").slice(0, 16);
const sameKey = (a: SongKey, b: SongKey) => a.kind === b.kind && a.value === b.value;

export async function resolveDescriptions(ds: SongDescription[], d: ResolveDeps, budgetMs = PAGE_MATCH_MS): Promise<SongDescription[]> {
  const want = ds.map((x, i) => (x.copy || !x.title ? -1 : i)).filter((i) => i >= 0);
  const level = d.queue.level();
  if (!want.length || level === "off") return ds;
  let memo = memos.get(d.queue);
  if (!memo) memos.set(d.queue, memo = new Map());
  const found = new Map<number, Matched>();
  let over = false, next = 0;
  const worker = async () => {
    while (!over && next < want.length && !d.stale?.()) {
      const i = want[next++];
      try {
        const m = await copyOf(ds[i], descKey(ds[i], level), d, memo!);
        if (m && !over) found.set(i, m);
      } catch (e) {
        d.log?.(`[match] ${ds[i].title}: ${message(e)}`);
      }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((ok) => { timer = setTimeout(ok, budgetMs); timer.unref?.(); });
  await Promise.race([Promise.all(Array.from({ length: Math.min(PAGE_AT_ONCE, want.length) }, worker)), budget]);
  over = true;
  clearTimeout(timer);
  return ds.map((x, i) => {
    const m = found.get(i);
    return m ? { ...x, copy: m.copy, keys: x.keys.filter((k) => m.through.some((t) => sameKey(k, t))) } : x;
  });
}

async function copyOf(x: SongDescription, key: string, d: ResolveDeps, memo: Map<string, Memo>): Promise<Matched | undefined> {
  const was = memo.get(key);
  if (was && (was.hit || Date.now() < was.until)) return was.hit;
  const known = (keys: SongKey[], own: boolean): Matched | undefined => {
    const k = d.identity.copyOfKeys(keys, d.plays);
    const its = !!k && own && trustedHow(k.key.how) && k.key.copy === `${k.copy.source}:${k.copy.id}`;
    return k && { copy: k.copy, through: its ? [k.key] : [] };
  };
  const held = known(x.keys, true);
  if (held) return held;
  const parsed = !x.artists.length && x.title ? suggestMetadata(x.title, x.uploader ?? "") : undefined;
  const words = parsed?.cleanTitle && parsed.artist ? { title: parsed.cleanTitle, artists: [parsed.artist] } : { title: x.title, artists: x.artists };
  let side: MatchSide = {
    ...words, ...(words.title !== x.title ? { aka: [{ title: x.title }] } : {}), ...(x.duration ? { duration: x.duration } : {}),
    ...(x.artistsMayBeUploaders ? { artistsMayBeUploaders: true } : {}),
    ...(x.keysByUploader ? { keysByUploader: true } : {}),
    keys: x.keys.map((k): StoredKey => ({ ...k, how: k.kind === "isrc" && !x.keysByUploader ? "declared" : "inferred", copy: "" })),
  };
  const mbid = x.keys.find((k) => k.kind === "mbid")?.value;
  if (mbid && !x.keys.some((k) => k.kind === "isrc")) {
    const rec = await mbRecording(mbid, d);
    if (rec) {
      const isrcs = rec.keys.filter((k) => k.kind === "isrc");
      const again = known(isrcs, false);
      if (again) return again;
      side = {
        title: side.title || rec.title, artists: side.artists?.length ? side.artists : rec.artists ?? [],
        ...((side.duration ?? rec.duration) ? { duration: side.duration ?? rec.duration } : {}),
        keys: [...side.keys, ...isrcs.map((k) => ({ ...k, how: "declared" as const }))],
      };
    }
  }
  const f = await d.queue.copyFor(side, { copy: `page:${key}`, ...(d.plays ? { plays: d.plays } : {}) });
  if (f === undefined) return undefined;
  const hit = f ? { copy: f.copy, through: throughKeys(x.keys, side, f) } : undefined;
  remember(memo, key, hit ? { hit, until: Infinity } : { until: Date.now() + MISS_TTL_MS });
  if (!f || !hit) return undefined;
  if (f.linkKey || compareSongs(normalizeSide(side), normalizeSide(f.side)).level === "exact") {
    const copyKey = `${f.source}:${f.copy.id}`;
    d.identity.learned(copyKey, side.keys.map((k) => ({ kind: k.kind, value: k.value, how: "inferred", copy: copyKey })));
  }
  return hit;
}

function throughKeys(own: SongKey[], side: MatchSide, f: Found): SongKey[] {
  if (f.linkKey) {
    const searched = side.keys.find((k) => k.kind === "isrc" && k.how === "declared");
    return searched ? own.filter((k) => sameKey(k, searched)) : [];
  }
  const v = compareSongs(normalizeSide(side), normalizeSide(f.side));
  if (v.level !== "exact") return [];
  return own.filter((k) => k.kind === v.why && f.side.keys.some((x) => sameKey(x, k) && trustedHow(x.how)));
}

function mbRecording(mbid: string, d: ResolveDeps): Promise<Recording | null> {
  let all = mbMemos.get(d.queue);
  if (!all) mbMemos.set(d.queue, all = new Map());
  const was = all.get(mbid);
  if (was && Date.now() < was.until) return was.p;
  const entry = { p: Promise.resolve<Recording | null>(null), until: Infinity };
  entry.p = d.mb(mbid).catch((e) => {
    d.log?.(`[match] MusicBrainz ${mbid}: ${message(e)}`);
    entry.until = Date.now() + MB_RETRY_MS;
    return null;
  });
  remember(all, mbid, entry);
  return entry.p;
}
