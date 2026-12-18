import type { PlayStore } from "../library";
import type { PlayRow } from "../library-db";
import type { ScrobblerLimits } from "../plugins/manifest";
import type { Finished } from "./record";
import { sourceOfTarget, type ScrobbleQueue } from "./scrobble";

export const PAST_BATCH = 50;
const DAY_MS = 86_400_000;
const JOB = "scrobblePast:";

export interface PastDeps {
  store: Pick<PlayStore, "missedPlays" | "missedCount" | "pastQueued" | "dropPastScrobbles" | "getMeta" | "setMeta"
    | "dropMeta" | "metaKeys" | "playProfiles" | "openPlays">;
  queue: Pick<ScrobbleQueue, "queuePast">;
  limits(source: string): ScrobblerLimits;
  now(): number;
  progress?(target: string): void;
  log(m: string): void;
}

interface Job { total: number; startedAt: number; open?: number[]; after?: { at: number; id: number } }

export const profileOfTarget = (target: string): string => target.slice(sourceOfTarget(target).length + 1);

const finishedOf = (r: PlayRow): Finished =>
  ({ id: r.id, key: r.key, at: r.at, songId: r.songId, copy: r.copy, profile: r.profile, seconds: r.seconds, track: r.track });

export class PastSender {
  constructor(private d: PastDeps) {}

  missed(target: string): number {
    return this.d.store.missedCount(target, this.since(target), undefined, [profileOfTarget(target)], undefined, [],
                                    this.shortest(target));
  }

  start(target: string): { total: number } {
    const was = this.job(target);
    if (was) return { total: was.total };
    const total = this.missed(target);
    if (!total) return { total: 0 };
    const profile = profileOfTarget(target);
    const open = this.d.store.openPlays().filter((r) => r.profile === profile).map((r) => r.id);
    this.save(target, { total, startedAt: this.d.now(), ...(open.length ? { open } : {}) });
    this.fill(target);
    this.d.progress?.(target);
    return { total };
  }

  stop(target: string): void {
    const had = this.job(target) !== undefined;
    this.d.store.dropPastScrobbles(target);
    this.d.store.dropMeta(JOB + target);
    if (had) this.d.progress?.(target);
  }

  resume(): void {
    for (const key of this.d.store.metaKeys(JOB)) {
      const target = key.slice(JOB.length);
      if (!this.job(target)) { this.d.store.dropMeta(key); continue; }
      if (!this.d.store.pastQueued(target)) this.fill(target);
    }
  }

  moved(target: string): void {
    if (!this.job(target)) return;
    if (!this.d.store.pastQueued(target)) this.fill(target);
    this.d.progress?.(target);
  }

  progress(target: string): { done: number; total: number } | undefined {
    const job = this.job(target);
    if (!job) return undefined;
    return { done: Math.min(job.total, Math.max(0, job.total - this.left(target, job))), total: job.total };
  }

  removing<T>(f: () => T): T {
    let before: Map<string, number>;
    try {
      before = new Map(this.targets().flatMap((t) => { const job = this.job(t); return job ? [[t, this.left(t, job)] as const] : []; }));
    } catch { return f(); }
    const r = f();
    try {
      for (const [target, was] of before) {
        const job = this.job(target);
        const gone = job ? was - this.left(target, job) : 0;
        if (!job || gone <= 0) continue;
        this.save(target, { ...job, total: Math.max(0, job.total - gone) });
        this.moved(target);
      }
    } catch (e) { this.d.log(`[scrobble] past plays not recounted: ${String((e as Error)?.message ?? e)}`); }
    return r;
  }

  private left(target: string, job: Job): number {
    return this.d.store.pastQueued(target) + this.d.store.missedCount(target, this.since(target), job.after,
      [profileOfTarget(target)], job.startedAt, job.open ?? [], this.shortest(target));
  }

  targets(): string[] {
    return this.d.store.metaKeys(JOB).map((k) => k.slice(JOB.length));
  }

  sending(source: string): { done: number; total: number } | undefined {
    const all = this.targets().filter((t) => sourceOfTarget(t) === source).map((t) => this.progress(t))
      .filter((p): p is { done: number; total: number } => p !== undefined);
    return all.length ? all.reduce((a, p) => ({ done: a.done + p.done, total: a.total + p.total })) : undefined;
  }

  profiles(source: string): Array<{ profile: string; missed: number }> {
    return this.d.store.playProfiles().map((profile) => ({ profile, missed: this.missed(`${source}@${profile}`) }));
  }

  private fill(target: string): void {
    const job = this.job(target);
    if (!job) return;
    const limits = this.d.limits(sourceOfTarget(target));
    const lot = Math.max(PAST_BATCH, limits.batch ?? 0);
    const rows = this.d.store.missedPlays(target, this.since(target), lot, job.after, [profileOfTarget(target)],
                                          job.startedAt, job.open ?? [], this.shortest(target));
    if (!rows.length) {
      this.d.store.dropMeta(JOB + target);
      this.d.log(`[scrobble] ${sourceOfTarget(target)} sent past plays: ${job.total}`);
      return;
    }
    const last = rows[rows.length - 1];
    this.save(target, { ...job, after: { at: last.at, id: last.id } });
    this.d.queue.queuePast(target, rows.map(finishedOf));
  }

  private shortest(target: string): number {
    return this.d.limits(sourceOfTarget(target)).minSeconds ?? 0;
  }

  private since(target: string): number {
    const days = this.d.limits(sourceOfTarget(target)).maxAgeDays;
    return days ? this.d.now() - days * DAY_MS : 0;
  }

  private job(target: string): Job | undefined {
    try {
      const j = JSON.parse(this.d.store.getMeta(JOB + target) ?? "null");
      return j && typeof j.total === "number" && typeof j.startedAt === "number" ? j : undefined;
    } catch { return undefined; }
  }

  private save(target: string, job: Job): void {
    this.d.store.setMeta(JOB + target, JSON.stringify(job));
  }
}
