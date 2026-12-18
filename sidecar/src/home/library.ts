import type { HomeShelf, ShelfItem } from "./sources";

export interface PlayEntry { at: number; songId: string; source: string; track: Record<string, unknown> }
export interface LibraryEntry { id: string; title: string; channel: string; duration: number; thumbnail: string; addedAt: number;
                                source?: string; artists?: string[]; album?: string }

export interface MeloHomeDeps {
  plays(limit: number): PlayEntry[];
  tracks(): LibraryEntry[];
}

export type MeloShelf = HomeShelf & { place: "lead" | "tail" };

const SHELF = 20, PLAYS_READ = 2000;

const str = (v: unknown): string => typeof v === "string" ? v : "";

function itemOf(t: Record<string, unknown>, fallbackSource?: string): ShelfItem {
  const source = str(t.source) || fallbackSource || "";
  const artists = Array.isArray(t.artists) ? t.artists.filter((a): a is string => typeof a === "string") : undefined;
  return {
    kind: "song", videoId: str(t.id), playlistId: "", title: str(t.title), description: str(t.channel), channel: str(t.channel),
    thumbnail: str(t.thumbnail), ...(typeof t.duration === "number" && t.duration > 0 ? { duration: t.duration } : {}),
    ...(artists?.length ? { artists } : {}), ...(str(t.album) ? { album: str(t.album) } : {}),
    ...(source && source !== "youtube" && source !== "downloaded" ? { source } : {}),
  };
}

export function meloShelves(d: MeloHomeDeps): MeloShelf[] {
  const plays = d.plays(PLAYS_READ);
  const out: MeloShelf[] = [];
  const again: ShelfItem[] = [];
  const seen = new Set<string>();
  const count = new Map<string, { n: number; last: number; track: Record<string, unknown> }>();
  for (const p of plays) {
    const c = count.get(p.songId);
    if (c) c.n++; else count.set(p.songId, { n: 1, last: p.at, track: p.track });
    if (seen.has(p.songId) || again.length >= SHELF) continue;
    seen.add(p.songId);
    again.push(itemOf(p.track));
  }
  if (again.length) out.push({ id: "melo:listen-again", source: "melo", title: "Listen again", items: again, place: "lead" });
  const added = [...d.tracks()].sort((a, b) => b.addedAt - a.addedAt).slice(0, SHELF)
    .map((t) => itemOf(t as unknown as Record<string, unknown>, t.source));
  if (added.length) out.push({ id: "melo:recently-added", source: "melo", title: "Recently added", items: added, place: "tail" });
  const most = [...count.values()].filter((c) => c.n >= 2).sort((a, b) => b.n - a.n || b.last - a.last).slice(0, SHELF)
    .map((c) => itemOf(c.track));
  if (most.length) out.push({ id: "melo:most-played", source: "melo", title: "Most played", items: most, place: "tail" });
  return out;
}
