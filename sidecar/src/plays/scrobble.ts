import type { PlayStore } from "../library";
import type { QueueRow } from "../library-db";
import type { ScrobblerLimits } from "../plugins/manifest";
import type { PlaySettings } from "../settings";
import type { SongDescription } from "../songs/model";
import type { Finished } from "./record";
import type { PastSender } from "./past";

export const targetOf = (source: string, profile: string): string => `${source}@${profile}`;
export const sourceOfTarget = (target: string): string => {
  const i = target.indexOf("@");
  return i < 0 ? target : target.slice(0, i);
};

export interface ScrobbleTarget { source: string; name: string; on: boolean; missed: number; likes?: boolean;
                                  profiles?: Array<{ profile: string; missed: number; sending?: true }>;
                                  sending?: { done: number; total: number }; signedOut?: true }

export interface ScrobbleSettingsDeps {
  sources(): ReadonlyArray<{ id: string; name: string; roles: readonly string[]; pluginId: string }>;
  granted(pluginId: string): boolean;
  scrobblers(): Record<string, boolean>;
  save(scrobblers: Record<string, boolean>): void;
  likes(): Record<string, boolean>;
  saveLikes(likes: Record<string, boolean>): void;
  takesLikes?(source: string): boolean;
  store: Pick<PlayStore, "dropScrobbles" | "scrobbleTargets">;
  past?: Pick<PastSender, "start" | "stop" | "targets" | "profiles" | "sending">;
  signedOut?(source: string): boolean;
  hasAccount?(target: string): boolean | undefined;
  log?(line: string): void;
}

export function scrobbleTargets(d: ScrobbleSettingsDeps): { targets: ScrobbleTarget[] } {
  const saved = d.scrobblers(), likes = d.likes();
  return { targets: d.sources().filter((s) => s.roles.includes("scrobbler") && d.granted(s.pluginId))
    .map((s) => ({ source: s.id, name: s.name, on: saved[s.id] !== false, missed: 0,
                   ...(d.takesLikes?.(s.id) ? { likes: likes[s.id] !== false } : {}), ...pastOf(s.id, d),
                   ...(d.signedOut?.(s.id) ? { signedOut: true as const } : {}) })) };
}

function pastOf(source: string, d: ScrobbleSettingsDeps): Partial<ScrobbleTarget> {
  if (!d.past) return {};
  try {
    const jobs = new Set(d.past.targets());
    const profiles = d.past.profiles(source)
      .filter((p) => p.missed > 0 && d.hasAccount?.(targetOf(source, p.profile)) !== false)
      .map((p) => jobs.has(targetOf(source, p.profile)) ? { ...p, sending: true as const } : p);
    const sending = d.past.sending(source);
    return { missed: profiles.reduce((n, p) => n + p.missed, 0), profiles, ...(sending ? { sending } : {}) };
  } catch (e) {
    d.log?.(`[scrobble] ${source} past plays not read: ${String((e as Error)?.message ?? e)}`);
    return {};
  }
}

function stopPast(source: string, d: ScrobbleSettingsDeps): void {
  try { for (const t of d.past?.targets() ?? []) if (sourceOfTarget(t) === source) d.past!.stop(t); }
  catch (e) { d.log?.(`[scrobble] ${source} past plays not stopped: ${String((e as Error)?.message ?? e)}`); }
}

export function sendPast(p: unknown, d: ScrobbleSettingsDeps): { targets: ScrobbleTarget[] } {
  const { source, profiles } = (p ?? {}) as { source?: unknown; profiles?: unknown };
  const now = scrobbleTargets(d);
  const row = now.targets.find((t) => t.source === source);
  if (!d.past || !row?.on || !Array.isArray(profiles)) return now;
  try {
    for (const profile of profiles)
      if (typeof profile === "string" && d.hasAccount?.(targetOf(row.source, profile)) !== false)
        d.past.start(targetOf(row.source, profile));
  }
  catch (e) { d.log?.(`[scrobble] ${row.source} past plays not started: ${String((e as Error)?.message ?? e)}`); }
  return scrobbleTargets(d);
}

function dropKind(source: string, kind: "played" | "liked", d: ScrobbleSettingsDeps): void {
  try { for (const t of d.store.scrobbleTargets()) if (sourceOfTarget(t) === source) d.store.dropScrobbles(t, kind); }
  catch (e) { d.log?.(`[scrobble] ${source} queue not dropped: ${String((e as Error)?.message ?? e)}`); }
}

export function setScrobbler(p: unknown, d: ScrobbleSettingsDeps): { targets: ScrobbleTarget[]; refused?: true } {
  const { source, on } = (p ?? {}) as { source?: unknown; on?: unknown };
  const now = scrobbleTargets(d);
  if (typeof source !== "string" || typeof on !== "boolean" || !now.targets.some((t) => t.source === source))
    return { ...now, refused: true };
  d.save({ ...d.scrobblers(), [source]: on });
  if (!on) {
    stopPast(source, d);
    dropKind(source, "played", d);
  }
  return scrobbleTargets(d);
}

export function setScrobblerLikes(p: unknown, d: ScrobbleSettingsDeps): { targets: ScrobbleTarget[]; refused?: true } {
  const { source, on } = (p ?? {}) as { source?: unknown; on?: unknown };
  const now = scrobbleTargets(d);
  if (typeof source !== "string" || typeof on !== "boolean" || !now.targets.some((t) => t.source === source && t.likes !== undefined))
    return { ...now, refused: true };
  d.saveLikes({ ...d.likes(), [source]: on });
  if (!on) dropKind(source, "liked", d);
  return scrobbleTargets(d);
}

export function startScrobbleSettings(d: ScrobbleSettingsDeps, on: { method(name: string, fn: (p: unknown) => unknown): void;
                                                                    notify(name: string, p: unknown): void }): void {
  on.method("scrobble/targets", () => scrobbleTargets(d));
  on.method("scrobble/set", (p) => {
    const { refused, ...r } = setScrobbler(p, d);
    if (!refused) on.notify("scrobble/changed", {});
    return r;
  });
  on.method("scrobble/setLikes", (p) => {
    const { refused, ...r } = setScrobblerLikes(p, d);
    if (!refused) on.notify("scrobble/changed", {});
    return r;
  });
  on.method("scrobble/sendPast", (p) => sendPast(p, d));
  on.method("scrobble/stopPast", (p) => {
    const source = (p as { source?: unknown } | null)?.source;
    if (typeof source === "string") stopPast(source, d);
    return scrobbleTargets(d);
  });
}

export const SCROBBLE_GAP_MS = 1000;
export const RETRY_FIRST_MS = 30_000;
export const RETRY_MAX_MS = 21_600_000;
export const QUEUE_MAX = 10_000;
export const GIVE_UP_TRIES = 5;
const DAY_MS = 86_400_000;

export interface QueueDeps {
  store: Pick<PlayStore, "enqueueScrobble" | "renameProfile" | "firstScrobble" | "removeScrobble" | "scrobbleTargets" | "retryScrobble"
    | "settleScrobble" | "dropScrobbles" | "trimScrobbles" | "scrobblesFrom" | "tx">;
  targets(): string[];
  known(source: string): "running" | "waiting" | "gone";
  call(source: string, call: "played" | "liked", params: object): Promise<"ok" | "rejected" | "signedOut" | { wait: number }>;
  nowPlaying?(source: string, params: { song: SongDescription; account?: string }): Promise<boolean>;
  callMany?(source: string, plays: object[]):
    Promise<{ rejected: number[] } | { wait: number } | "missing" | "signedOut" | "unbatch">;
  account?(target: string): string;
  hasAccount?(target: string): boolean | undefined;
  signedOutChanged?(target: string): void;
  describe(f: Pick<Finished, "track" | "copy" | "songId">): SongDescription;
  songOf?(copy: string, trackId: string): string;
  takesLikes?(source: string): boolean;
  settings(): PlaySettings;
  limits(source: string): ScrobblerLimits;
  now(): number;
  setTimer(fn: () => void, ms: number): () => void;
  log(m: string): void;
  pastMoved?(target: string): void;
  dropped?(target: string): void;
}

const bare = (song: SongDescription): SongDescription => {
  const { copy: _, ...rest } = song;
  return rest;
};

type Parsed = { song?: SongDescription; at?: number };
function parsed(payload: string): Parsed {
  try {
    const p = JSON.parse(payload);
    if (!p || typeof p !== "object") return {};
    if (p.song && typeof p.song === "object") p.song = bare(p.song);
    return p;
  } catch { return {}; }
}

const said = (song: SongDescription | undefined) =>
  `"${song?.artists?.join(", ") ?? ""} - ${song?.title ?? ""}"`;

export class ScrobbleQueue {
  private busy = new Set<string>();
  private timers = new Map<string, () => void>();
  private queued = new Set<string>();
  private probes = new Map<string, { id: number; tries: number; phase: "next" | "head" }>();
  private stopped = false;
  private storeDown = false;
  private single = new Set<string>();
  private unbatched = new Map<string, number>();
  private out = new Set<string>();
  private renamed = new Map<string, string>();

  constructor(private d: QueueDeps) {}

  played(f: Finished): void {
    if (f.track?.live === true) { this.d.log(`[scrobble] play ${f.key} is a station; not queued`); return; }
    let song: SongDescription;
    try { song = this.d.describe(f); } catch (e) {
      this.d.log(`[scrobble] play ${f.key} not queued: ${String((e as Error)?.message ?? e)}`);
      return;
    }
    this.enqueue(f.profile, "played", { song, at: f.at, seconds: f.seconds }, f.id, f.key);
  }

  playing(track: Record<string, unknown>, profile: string): void {
    this.nowSent = undefined;
    this.announce(track, profile);
  }

  corrected(id: string): void {
    const now = this.nowSent;
    if (!now || now.id !== id) return;
    this.announce(now.track, now.profile, now.said);
  }

  private nowSent?: { id: string; track: Record<string, unknown>; profile: string; said: string };
  private announce(track: Record<string, unknown>, profile: string, was?: string): void {
    if (!this.d.nowPlaying || track.live === true) return;
    const id = typeof track.id === "string" ? track.id : "";
    const from = typeof track.source === "string" && track.source ? track.source : "youtube";
    if (!id || from.startsWith("_try")) return;
    const s = this.d.settings();
    let song: SongDescription | undefined;
    for (const source of this.d.targets()) {
      const target = targetOf(source, profile);
      if (s.scrobblers[source] === false || this.d.known(source) !== "running" || this.out.has(target)
          || this.d.hasAccount?.(target) === false) continue;
      if (!song) {
        try { song = bare(this.d.describe({ track, copy: `${from}:${id}`, songId: this.d.songOf?.(`${from}:${id}`, id) || `song:${id}` })); }
        catch (e) { this.d.log(`[scrobble] now playing not sent: ${String((e as Error)?.message ?? e)}`); return; }
        const key = JSON.stringify(song);
        if (was === key) return;
        this.nowSent = { id, track, profile, said: key };
      }
      if (song.duration !== undefined && this.short(source, song, song.duration)) continue;
      const account = this.d.account ? { account: this.d.account(target) } : {};
      const named = song;
      this.d.nowPlaying(source, { song: named, ...account })
        .catch((e) => this.d.log(`[scrobble] ${source} now playing ${said(named)} not sent: ${String((e as Error)?.message ?? e)}`));
    }
  }

  private short(source: string, song: SongDescription, seconds: number): boolean {
    const min = this.d.limits(source).minSeconds;
    return min !== undefined && (song.duration ?? seconds) < min;
  }

  liked(song: SongDescription, on: boolean, profile: string): void {
    this.enqueue(profile, "liked", { song, on }, 0);
  }

  drop(target: string): void {
    this.cancel(target);
    this.signIn(target);
    this.stored(() => this.d.store.dropScrobbles(target));
    this.stored(() => this.d.dropped?.(target));
  }

  queuePast(target: string, plays: readonly Finished[]): void {
    const source = sourceOfTarget(target);
    this.stored(() => this.d.store.tx(() => {
      for (const f of plays) {
        if (f.track?.live === true) continue;
        let song: SongDescription;
        try { song = this.d.describe(f); } catch (e) {
          this.d.log(`[scrobble] play ${f.key} not queued: ${String((e as Error)?.message ?? e)}`);
          continue;
        }
        if (this.short(source, song, f.seconds)) continue;
        const payload = { song: bare(song), at: f.at, seconds: f.seconds };
        this.d.store.enqueueScrobble(target, "played", JSON.stringify(payload), this.d.now(), f.id, true);
      }
    }));
    void this.run(target);
  }

  pump(): void {
    this.single.clear();
    for (const t of this.stored(() => this.d.store.scrobbleTargets()) ?? []) void this.run(t);
  }

  signedOut(target: string): boolean { return this.out.has(target); }

  profileMoved(from: string, to: string | null): void {
    const profileOf = (t: string) => t.slice(sourceOfTarget(t).length + 1);
    const mine = (this.stored(() => this.d.store.scrobbleTargets()) ?? []).filter((t) => profileOf(t) === from);
    if (to === null) { for (const t of mine) this.drop(t); return; }
    for (const [was, now] of this.renamed) if (profileOf(now) === from) this.renamed.set(was, targetOf(sourceOfTarget(now), to));
    for (const t of mine) {
      this.cancel(t);
      if (this.out.delete(t)) this.out.add(targetOf(sourceOfTarget(t), to));
      if (this.busy.has(t)) this.renamed.set(t, targetOf(sourceOfTarget(t), to));
    }
    this.stored(() => this.d.store.renameProfile(from, to));
    for (const t of mine) if (!this.busy.has(t)) void this.run(targetOf(sourceOfTarget(t), to));
  }

  wake(source: string): void {
    for (const t of new Set([...this.out, ...this.timers.keys()]))
      if (sourceOfTarget(t) === source) { this.cancel(t); void this.run(t); }
  }

  stop(): void {
    this.stopped = true;
    for (const t of [...this.timers.keys()]) this.cancel(t);
  }

  private enqueue(profile: string, kind: "played" | "liked", payload: { song: SongDescription; [k: string]: unknown },
                  play: number, key?: string): void {
    const s = this.d.settings(), saved = kind === "played" ? s.scrobblers : s.scrobblerLikes;
    for (const source of this.d.targets()) {
      if (saved[source] === false) continue;
      if (kind === "liked" && this.d.known(source) === "running" && this.d.takesLikes?.(source) === false) continue;
      const target = targetOf(source, profile);
      if (key !== undefined && this.queued.has(`${target}\n${key}`)) continue;
      if (this.d.hasAccount?.(target) === false) continue;
      if (kind === "played" && this.short(source, payload.song, Number(payload.seconds))) continue;
      const trimmed = this.stored(() => this.d.store.tx(() => {
        this.d.store.enqueueScrobble(target, kind, JSON.stringify({ ...payload, song: bare(payload.song) }), this.d.now(), play);
        return this.d.store.trimScrobbles(target, QUEUE_MAX);
      }));
      if (trimmed === undefined) continue;
      if (key !== undefined) this.queued.add(`${target}\n${key}`);
      if (trimmed) this.d.log(`[scrobble] ${source} queue full: dropped the oldest ${trimmed}`);
      void this.run(target);
    }
  }

  private async run(target: string): Promise<void> {
    if (this.stopped || this.busy.has(target) || this.timers.has(target)) return;
    const source = sourceOfTarget(target);
    const s = this.d.settings(), playsOff = s.scrobblers[source] === false, likesOff = s.scrobblerLikes[source] === false;
    if (playsOff && likesOff) { this.drop(target); return; }
    if (playsOff && this.stored(() => this.d.store.dropScrobbles(target, "played"))) this.stored(() => this.d.dropped?.(target));
    if (likesOff) this.stored(() => this.d.store.dropScrobbles(target, "liked"));
    const state = this.d.known(source);
    if (state === "gone") {
      const n = this.stored(() => this.d.store.dropScrobbles(target));
      if (n) this.d.log(`[scrobble] ${source} dropped ${n}: the plugin has no scrobbling grant`);
      this.stored(() => this.d.dropped?.(target));
      return;
    }
    if (state === "waiting") return;
    this.busy.add(target);
    try { await this.loop(target, source); } finally {
      this.busy.delete(target);
      const now = this.renamed.get(target);
      if (now !== undefined) {
        this.renamed.delete(target);
        this.cancel(target);
        this.probes.delete(target);
        this.unbatched.delete(target);
        if (this.out.delete(target)) this.out.add(now);
        void this.run(now);
      }
    }
  }

  private async loop(target: string, source: string): Promise<void> {
    const limits = this.d.limits(source);
    const named = () => this.renamed.get(target) ?? target;
    for (;;) {
      const head = this.stored(() => this.d.store.firstScrobble(target));
      if (!head) { this.probes.delete(target); this.unbatched.delete(target); return; }
      if (head.id > (this.unbatched.get(target) ?? Infinity)) this.unbatched.delete(target);
      const now = this.d.now();
      let probe = this.probes.get(target);
      if (probe && probe.id !== head.id) { this.probes.delete(target); probe = undefined; }
      const row = probe?.phase === "next" ? this.stored(() => this.d.store.firstScrobble(target, head.id)) : head;
      if (!row) { this.probes.delete(target); this.wait(target, Math.max(0, head.nextAt - now)); return; }
      if (!probe && head.nextAt > now) { this.wait(target, head.nextAt - now); return; }
      const payload = parsed(row.payload);
      const at = typeof payload.at === "number" ? payload.at : row.made;
      if (limits.maxAgeDays && at < now - limits.maxAgeDays * DAY_MS) {
        this.stored(() => this.d.store.removeScrobble(row.id));
        this.d.log(`[scrobble] ${source} dropped ${row.kind} ${said(payload.song)}: older than ${limits.maxAgeDays} days`);
        if (row.past) this.stored(() => this.d.pastMoved?.(named()));
        continue;
      }
      const many = !probe && row.kind === "played" && row.past && (limits.batch ?? 1) > 1 && this.d.callMany && !this.single.has(source)
        && !this.unbatched.has(target)
        ? this.batchFrom(target, source, row, payload, limits, now) : undefined;
      let delay = SCROBBLE_GAP_MS;
      const account = this.d.account ? { account: this.d.account(target) } : {};
      try {
        if (many) {
          const r = await this.d.callMany!(source, many.map((m) => ({ ...m.payload, ...account })));
          if (r === "signedOut") { this.signOut(target, source); return; }
          if (typeof r === "object" && "wait" in r) { this.pause(target, source, r.wait); return; }
          if (r === "missing") {
            this.single.add(source);
            this.d.log(`[scrobble] ${source} has no playedMany: one play a call`);
            continue;
          }
          if (r === "unbatch") {
            this.unbatched.set(target, many[many.length - 1].row.id);
            this.d.log(`[scrobble] ${source} refused a batch: one play a call`);
            this.wait(target, delay);
            return;
          }
          this.signIn(target);
          const refused = new Set(r.rejected);
          many.forEach((m, i) => {
            this.stored(() => this.d.store.settleScrobble(m.row.id, named(), m.row.play, this.d.now()));
            this.d.log(`[scrobble] ${source} ${refused.has(i) ? "rejected" : "played"} ${said(m.payload.song)}`);
          });
          if (many.some((m) => m.row.past)) this.stored(() => this.d.pastMoved?.(named()));
          this.probes.delete(target);
          this.wait(target, delay);
          return;
        }
        const r = await this.d.call(source, row.kind, { ...payload, ...account });
        if (r === "signedOut") { this.signOut(target, source); return; }
        if (typeof r === "object") { this.pause(target, source, r.wait); return; }
        this.signIn(target);
        this.stored(() => this.d.store.settleScrobble(row.id, named(), row.play, this.d.now()));
        this.d.log(`[scrobble] ${source} ${r === "rejected" ? "rejected" : row.kind} ${said(payload.song)}`);
        if (row.past) this.stored(() => this.d.pastMoved?.(named()));
        if (probe?.phase === "next") this.probes.set(target, { ...probe, phase: "head" });
        else this.probes.delete(target);
      } catch (e) {
        const message = String((e as Error)?.message ?? e);
        if (this.d.known(source) !== "running") {
          this.d.log(`[scrobble] ${source} waits for its plugin: ${message}`);
          delay = -1;
        } else if (probe?.phase === "next") {
          this.probes.delete(target);
          delay = Math.max(0, head.nextAt - this.d.now());
        } else if (probe) {
          this.probes.delete(target);
          this.stored(() => this.d.store.removeScrobble(head.id));
          this.d.log(`[scrobble] ${source} gave up on ${said(payload.song)} after ${probe.tries + 1} tries: ${message}`);
          if (head.past) this.stored(() => this.d.pastMoved?.(named()));
        } else {
          const tries = row.tries + 1;
          delay = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (tries - 1));
          this.stored(() => this.d.store.retryScrobble(row.id, tries, this.d.now() + delay));
          this.d.log(`[scrobble] ${source} retry in ${Math.round(delay / 1000)} s: ${message}`);
          if (tries >= GIVE_UP_TRIES) {
            if (many) this.unbatched.set(target, many[many.length - 1].row.id);
            this.probes.set(target, { id: row.id, tries, phase: "next" });
            delay = SCROBBLE_GAP_MS;
          }
        }
      }
      if (delay >= 0) this.wait(target, delay);
      return;
    }
  }

  private batchFrom(target: string, source: string, row: QueueRow, payload: Parsed,
                    limits: ScrobblerLimits, now: number):
                    Array<{ row: QueueRow; payload: Parsed }> | undefined {
    const rows = this.stored(() => this.d.store.scrobblesFrom(target, row.id, limits.batch ?? 1)) ?? [];
    const out: Array<{ row: QueueRow; payload: Parsed }> = [];
    for (const r of rows) {
      if (r.kind !== "played" || !r.past || r.nextAt > now) break;
      const p = r.id === row.id ? payload : parsed(r.payload);
      const at = typeof p.at === "number" ? p.at : r.made;
      if (limits.maxAgeDays && at < now - limits.maxAgeDays * DAY_MS) {
        this.stored(() => this.d.store.removeScrobble(r.id));
        this.d.log(`[scrobble] ${source} dropped ${r.kind} ${said(p.song)}: older than ${limits.maxAgeDays} days`);
        if (r.past) this.stored(() => this.d.pastMoved?.(target));
        continue;
      }
      out.push({ row: r, payload: p });
    }
    return out.length ? out : undefined;
  }

  private pause(target: string, source: string, ms: number): void {
    const wait = Math.min(RETRY_MAX_MS, Math.max(SCROBBLE_GAP_MS, Number.isFinite(ms) ? ms : 0));
    this.d.log(`[scrobble] ${source} asks for a pause of ${Math.round(wait / 1000)} s`);
    this.wait(target, wait);
  }

  private signOut(target: string, source: string): void {
    this.probes.delete(target);
    if (!this.out.has(target)) {
      this.out.add(target);
      this.d.log(`[scrobble] ${source} is signed out: its plays wait for its settings`);
      this.d.signedOutChanged?.(target);
    }
    this.wait(target, RETRY_MAX_MS);
  }

  private signIn(target: string): void {
    if (this.out.delete(target)) this.d.signedOutChanged?.(target);
  }

  private wait(target: string, ms: number): void {
    if (this.stopped) return;
    this.cancel(target);
    this.timers.set(target, this.d.setTimer(() => { this.timers.delete(target); void this.run(target); }, ms));
  }

  private cancel(target: string): void {
    this.timers.get(target)?.();
    this.timers.delete(target);
  }

  private stored<T>(f: () => T): T | undefined {
    try { const v = f(); this.storeDown = false; return v; } catch (e) {
      if (!this.storeDown) this.d.log(`[scrobble] library.db did not take it: ${(e as Error)?.message ?? e}`);
      this.storeDown = true;
      return undefined;
    }
  }
}

export function followScrobblers(queue: Pick<ScrobbleQueue, "played" | "pump">, notify: (name: string, p: unknown) => void):
  { finished(f: Finished): void; changed(): void } {
  let early: Finished[] | null = [];
  return {
    finished: (f) => { if (early) early.push(f); else queue.played(f); },
    changed: () => {
      if (early) {
        const held = early;
        early = null;
        for (const f of held) queue.played(f);
      } else notify("scrobble/changed", {});
      queue.pump();
    },
  };
}
