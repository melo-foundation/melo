import type { LibraryDb, PlayRow } from "../library-db";
import type { PlaySettings } from "../settings";

export interface Finished {
  id: number; key: string; at: number; songId: string; copy: string; profile: string; seconds: number;
  track: Record<string, unknown>;
}

export type RecordDeps = {
  store: Pick<LibraryDb, "addPlay" | "playSeconds" | "endPlay" | "openPlays" | "tx">;
  settings(): Pick<PlaySettings, "history">;
  profile(): string;
  songOfCopy(copyKey: string, trackId: string): string;
  finished(f: Finished): void;
  added(row: PlayRow): void;
  now(): number;
  log(m: string): void;
} & PageRules;

export interface PageRules {
  onServer(source: string, url: string): boolean | undefined;
  privatePage(url: string): boolean;
}

const KEPT_TEXT = ["id", "title", "channel", "source", "youtubeId", "channelId", "songId"] as const;
const KEPT_LISTS = ["artists", "artistIds"] as const;
const TEXT_MAX = 500;

const cut = (s: string) => s.length > TEXT_MAX ? s.slice(0, TEXT_MAX) : s;

export function storedTrack(t: Record<string, unknown>, rules: PageRules): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of KEPT_TEXT) if (typeof t[k] === "string") out[k] = cut(t[k] as string);
  if (typeof t.duration === "number" && Number.isFinite(t.duration)) out.duration = t.duration;
  if (t.live === true) { out.live = true; delete out.duration; }
  for (const k of KEPT_LISTS)
    if (Array.isArray(t[k])) out[k] = (t[k] as unknown[]).filter((x) => typeof x === "string").map((x) => cut(x as string));
  const source = typeof t.source === "string" ? t.source : "";
  const address = (k: string) => typeof t[k] === "string" && (t[k] as string).length <= TEXT_MAX ? t[k] as string : undefined;
  const thumbnail = address("thumbnail");
  if (thumbnail !== undefined && rules.onServer(source, thumbnail) === false) out.thumbnail = thumbnail;
  const page = keptPage(address("pageUrl"), source, t.privateLink === true, rules);
  if (page) out.pageUrl = page;
  if (t.privateLink === true || (typeof t.pageUrl === "string" && rules.privatePage(t.pageUrl))) out.privateLink = true;
  return out;
}

function keptPage(raw: string | undefined, source: string, privateLink: boolean, rules: PageRules): string | undefined {
  if (!raw || privateLink || !/^https:\/\//i.test(raw) || rules.privatePage(raw)) return undefined;
  let u: URL;
  try { u = new URL(raw); } catch { return undefined; }
  if (u.hostname.toLowerCase().replace(/\.$/, "") === "on.soundcloud.com") return undefined;
  const on = rules.onServer(source, raw);
  if (on === true || (on === undefined && (u.search || u.hash || u.username || u.password))) return undefined;
  return u.origin + u.pathname;
}

type Play = Omit<PlayRow, "id" | "ended">;

export class PlayRecord {
  private held = new Map<string, Play>();
  private written = new Map<string, Play>();
  private done = new Set<string>();
  private closed = new Map<string, Play>();
  private storeDown = false;

  constructor(private d: RecordDeps) {}

  add(p: unknown): void {
    const play = this.read("add", p);
    if (!play || this.over(play.key)) return;
    const held = this.held.get(play.key);
    if (held) { if (play.seconds > held.seconds) this.held.set(play.key, { ...held, seconds: play.seconds, copy: play.copy }); return; }
    if (!this.written.has(play.key) && !this.d.settings().history) { this.held.set(play.key, play); return; }
    const wrote = this.stored(() => this.d.store.addPlay(play));
    if (!wrote) { if (!this.written.has(play.key)) this.held.set(play.key, play); return; }
    if (!this.written.has(play.key)) this.written.set(play.key, this.closed.get(play.key) ?? play);
    if (wrote.v.added) this.d.added({ ...play, id: wrote.v.id, ended: false });
  }

  progress(p: unknown): void {
    const play = this.read("progress", p);
    if (!play || this.over(play.key)) return;
    const held = this.held.get(play.key);
    if (held) { this.held.set(play.key, { ...held, seconds: play.seconds, copy: play.copy }); return; }
    if (!this.written.has(play.key)) { this.add(p); return; }
    this.stored(() => this.d.store.playSeconds(play.key, play.seconds, play.copy));
  }

  end(p: unknown): void {
    const play = this.read("end", p);
    if (!play || this.over(play.key)) return;
    const held = this.held.get(play.key);
    if (held) {
      this.held.delete(play.key);
      this.finish({ ...held, seconds: play.seconds, copy: play.copy }, 0);
      return;
    }
    const first = this.written.get(play.key);
    if (!first && !this.d.settings().history) { this.finish(play, 0); return; }
    const r = this.stored(() => this.d.store.tx(() => ({
      wrote: first ? undefined : this.d.store.addPlay(play),
      row: this.d.store.endPlay(play.key, play.seconds, play.copy),
    })));
    if (!r) { if (!first) this.finish(play, 0); return; }
    this.written.delete(play.key);
    this.closed.delete(play.key);
    const row = r.v.row;
    if (!row) { this.finish({ ...(first ?? play), seconds: play.seconds, copy: play.copy }, 0); return; }
    if (r.v.wrote?.added) this.d.added(row);
    this.finish(row, row.id);
  }

  closeLeftovers(): void {
    for (const r of this.stored(() => this.d.store.openPlays())?.v ?? []) {
      const ended = this.stored(() => this.d.store.endPlay(r.key, r.seconds, r.copy))?.v;
      if (!ended) continue;
      this.finish(ended, ended.id);
      this.closed.set(ended.key, ended);
    }
  }

  flush(): void {
    const held = [...this.held.values()];
    this.held.clear();
    for (const p of held) this.finish(p, 0);
  }

  private over(key: string): boolean {
    return this.done.has(key) && !this.closed.has(key);
  }

  private finish(p: Play | PlayRow, id: number): void {
    if (this.done.has(p.key)) return;
    this.done.add(p.key);
    this.d.finished({ id, key: p.key, at: p.at, songId: p.songId, copy: p.copy, profile: p.profile, seconds: p.seconds,
                      track: p.track });
  }

  private stored<T>(f: () => T): { v: T } | undefined {
    try { const v = f(); this.storeDown = false; return { v }; } catch (e) {
      if (!this.storeDown) this.d.log(`[plays] library.db did not take a play: ${(e as Error)?.message ?? e}; new plays are held in memory until it does`);
      this.storeDown = true;
      return undefined;
    }
  }

  private read(call: string, p: unknown): Play | undefined {
    const o = p && typeof p === "object" ? p as Record<string, unknown> : {};
    const t = o.track && typeof o.track === "object" && !Array.isArray(o.track) ? o.track as Record<string, unknown> : {};
    const key = typeof o.key === "string" ? o.key : "", id = typeof t.id === "string" ? t.id : "";
    if (!key || !id || typeof o.seconds !== "number" || !Number.isFinite(o.seconds)) {
      this.d.log(`[plays] ${call}: not a play, dropped`);
      return undefined;
    }
    const track = storedTrack(t, this.d);
    const copy = typeof o.copy === "string" && o.copy ? o.copy : `${track.source || "youtube"}:${id}`;
    const songId = this.d.songOfCopy(copy, id) || (typeof track.songId === "string" && track.songId) || `song:${id}`;
    const num = (v: unknown, or: number) => typeof v === "number" && Number.isFinite(v) ? v : or;
    return { key, at: num(o.at, this.d.now()), songId, copy, profile: this.d.profile(), seconds: Math.max(0, o.seconds),
             duration: Math.max(0, num(o.duration, 0)), track };
  }
}

export function startPlays(record: PlayRecord, on: { method(name: string, fn: (p: unknown) => unknown): void;
                                                     onExit(f: () => void): void }): void {
  record.closeLeftovers();
  on.onExit(() => record.flush());
  const trial = (p: unknown) => String((p as { copy?: unknown })?.copy ?? "").startsWith("_try:");
  for (const call of ["add", "progress", "end"] as const) on.method(`plays/${call}`, (p) => { if (!trial(p)) record[call](p); return {}; });
}
