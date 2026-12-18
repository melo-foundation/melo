import { ownSong, type PlayRow } from "../library-db";
import type { PlayStore } from "../library";
import { splitKey } from "../songs/identity";

export interface HistoryEntry {
  id: number; at: number; songId: string; copy: string; source: string; profile: string; seconds: number;
  track: Record<string, unknown>;
}

export interface HistoryDeps {
  store: Pick<PlayStore, "playsPage" | "playProfiles" | "clearPlays" | "removePlay">;
  songOfCopy(source: string, id: string): string | undefined;
  apartOf(copyKey: string): string[];
  trackById(id: string): { id: string; source?: string; songId?: string } | undefined;
  mergeOn(): boolean;
  removing?<T>(f: () => T): T;
}

type SongDeps = Pick<HistoryDeps, "songOfCopy" | "apartOf" | "trackById" | "mergeOn">;

const PAGE = 200, PAGE_MAX = 500;

function trackOfCopy(source: string, id: string, d: SongDeps) {
  const t = id ? d.trackById(id) : undefined;
  return t && (source === "downloaded" || source === (t.source || "youtube")) ? t : undefined;
}

export function songOfPlay(copy: string, storedSong: string, d: SongDeps): string {
  const [source, id] = splitKey(copy);
  if (!d.mergeOn()) return trackOfCopy(source, id, d) ? ownSong(id) : storedSong;
  if (source === "downloaded") {
    const t = trackOfCopy(source, id, d);
    return t ? t.songId || ownSong(t.id) : storedSong;
  }
  if (!id) return storedSong;
  try { return d.songOfCopy(source, id) || (d.apartOf(copy).length ? ownSong(id) : storedSong); } catch { return storedSong; }
}

export function historyEntry(r: PlayRow, d: SongDeps): HistoryEntry {
  const songId = songOfPlay(r.copy, r.songId, d);
  const at = r.copy.indexOf(":");
  return { id: r.id, at: r.at, songId, copy: r.copy, source: at < 0 ? "" : r.copy.slice(0, at), profile: r.profile,
           seconds: r.seconds, track: { ...r.track, songId } };
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function historyPage(o: { before?: { at: number; id: number }; profile?: string; limit?: number },
                            d: HistoryDeps): { rows: HistoryEntry[]; more: boolean } {
  const limit = finite(o.limit) ? Math.min(PAGE_MAX, Math.max(1, Math.floor(o.limit))) : PAGE;
  const before = o.before && finite(o.before.at) && finite(o.before.id) ? { at: o.before.at, id: o.before.id } : undefined;
  const profile = typeof o.profile === "string" && o.profile ? o.profile : undefined;
  const rows = d.store.playsPage({ before, profile, limit: limit + 1 });
  const merge = d.mergeOn(), read = { ...d, mergeOn: () => merge };
  return { rows: rows.slice(0, limit).map((r) => historyEntry(r, read)), more: rows.length > limit };
}

export function historyProfiles(d: HistoryDeps): string[] {
  return d.store.playProfiles();
}

const removing = <T>(d: HistoryDeps, f: () => T): T => d.removing ? d.removing(f) : f();

export function clearHistory(d: HistoryDeps): { removed: number } {
  return { removed: removing(d, () => d.store.clearPlays()) };
}

export function removeFromHistory(id: unknown, d: HistoryDeps): { removed: boolean } {
  return { removed: Number.isSafeInteger(id) && (id as number) > 0 && removing(d, () => d.store.removePlay(id as number)) };
}

export function startHistory(d: HistoryDeps, on: { method(name: string, fn: (p: unknown) => unknown): void;
                                                   notify(name: string, p: unknown): void }): void {
  const args = (p: unknown) => (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
  on.method("history/page", (p) => historyPage(args(p), d));
  on.method("history/profiles", () => ({ profiles: historyProfiles(d) }));
  on.method("history/clear", () => {
    const r = clearHistory(d);
    on.notify("history/cleared", r);
    return r;
  });
  on.method("history/remove", (p) => {
    const id = args(p).id, r = removeFromHistory(id, d);
    if (r.removed) on.notify("history/removed", { id });
    return r;
  });
}
