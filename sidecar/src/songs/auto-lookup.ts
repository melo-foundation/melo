import type { LastLookup, LibraryTrack, OutsideRow } from "../library";
import { lookupDue } from "./scan";
import { urgently } from "../lookup-priority";

export const PLAYED_KEPT = 2;
const BUSY_MS = 250;
export const PLAYING_WAIT_MS = 6000;
export const SONG_WAIT_MS = 30_000;

export interface AutoLookupDeps<R> {
  enabled(): boolean;
  track(id: string): LibraryTrack | undefined;
  outside?(row: OutsideRow): LibraryTrack | undefined;
  songOf(t: LibraryTrack): string;
  last(t: LibraryTrack): LastLookup;
  run(t: LibraryTrack, signal?: AbortSignal): Promise<R>;
  stop?(id: string): AbortSignal | undefined;
  busy(): boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(m: string): void;
}

export class LookupQueue<R> {
  private running = new Map<string, Promise<R>>();
  private played: OutsideRow[] = [];
  private draining: Promise<void> | undefined;
  private current: string | undefined;
  private since = new Map<string, number>();
  private behind = new Set<Promise<unknown>>();
  private woken: (() => void) | undefined;

  constructor(private d: AutoLookupDeps<R>) {}

  lookUp(t: LibraryTrack, signal?: AbortSignal, urgent = false): Promise<R> {
    const song = this.d.songOf(t);
    const now = this.running.get(song);
    if (now) return now;
    const run = () => this.d.run(t, signal);
    const p = (urgent ? urgently(run) : run()).finally(() => this.running.delete(song));
    this.running.set(song, p);
    return p;
  }

  due(t: LibraryTrack): boolean {
    try { return lookupDue(this.d.last(t), this.d.now()); }
    catch (e) { this.d.log(`[lookup] ${t.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); return false; }
  }

  added(id: string): Promise<R> | undefined {
    const t = this.d.track(id);
    if (!t || t.live || !this.d.enabled() || !this.due(t)) return undefined;
    const p = this.lookUp(t);
    p.catch((e) => this.d.log(`[lookup] ${id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`));
    return p;
  }

  play(id: string, row?: OutsideRow): void {
    if (!this.d.enabled() || row?.live === true) return;
    this.current = id;
    const t = this.resolve({ ...row, id });
    if (t ? t.live || !this.due(t) : !row) return;
    this.played = [{ ...row, id }, ...this.played.filter((x) => x.id !== id)].slice(0, PLAYED_KEPT);
    this.since.set(id, this.d.now());
    for (const k of this.since.keys()) if (!this.played.some((x) => x.id === k)) this.since.delete(k);
    this.woken?.();
    this.draining ??= this.drain().finally(() => { this.draining = undefined; });
  }

  skip(ids: string[]): void {
    if (ids.length) this.played = this.played.filter((x) => !ids.includes(x.id));
  }

  private resolve(row: OutsideRow): LibraryTrack | undefined {
    return this.d.track(row.id) ?? this.d.outside?.(row);
  }

  working(): boolean { return this.played.length > 0 || this.draining !== undefined || this.behind.size > 0; }

  async whenIdle(): Promise<void> {
    while (this.draining || this.behind.size) await (this.draining ?? Promise.all(this.behind));
  }

  private wake(): Promise<void> { return new Promise((ok) => { this.woken = ok; }); }

  private async drain(): Promise<void> {
    while (this.played.length) {
      const row = this.played[0];
      const urgent = row.id === this.current;
      const waited = this.d.now() - (this.since.get(row.id) ?? this.d.now());
      if (this.d.busy() && !(urgent && waited >= PLAYING_WAIT_MS)) { await this.d.sleep(BUSY_MS); continue; }
      const signal = this.d.stop?.(row.id);
      const t = signal?.aborted ? undefined : this.resolve(row);
      if (!t && urgent && !signal?.aborted && this.d.enabled() && waited < SONG_WAIT_MS) { await this.d.sleep(BUSY_MS * 2); continue; }
      if (!urgent && t && this.behind.size) { await Promise.race([...this.behind, this.wake()]); continue; }
      this.played = this.played.filter((x) => x !== row);
      this.since.delete(row.id);
      if (!t) { if (!signal?.aborted) this.d.log(`[lookup] ${row.id}: no song to look up`); continue; }
      if (t.live || !this.d.enabled() || !this.due(t)) continue;
      const said = (e: unknown) => this.d.log(`[lookup] ${row.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
      if (urgent) this.d.log(`[lookup] ${row.id}: playing, looked up first (${Math.round(waited / 100) / 10} s after its play)`);
      const p: Promise<unknown> = this.lookUp(t, signal, urgent).catch(said).finally(() => { this.behind.delete(p); this.woken?.(); });
      this.behind.add(p);
      if (urgent) await Promise.race([p, this.wake()]);
    }
  }
}
