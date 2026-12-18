import type { HomeItem, HomeSection } from "../innertube";
import type { HomePage } from "../plugins/manager";
import type { SongDescription } from "../songs/model";
import { resolved, rowOf, type Resolve } from "../songs/related";

export interface HomeShelf {
  id: string;
  source: string;
  title: string;
  strapline?: string;
  items: ShelfItem[];
}

export type ShelfItem = Partial<Omit<HomeItem, "kind">> & { kind: string; title: string; source?: string; pageUrl?: string; playable?: false };

export interface HomeAnswer { shelves: HomeShelf[]; continuation: string }

export interface FeedRow { id: string; title: string; channel?: string; thumbnail?: string; duration?: number; channelId?: string }

export interface HomeDeps {
  flavour(): "ytmusic" | "youtube";
  musicHome(): Promise<{ sections: HomeSection[]; continuation: string }>;
  musicHomeMore(token: string): Promise<{ sections: HomeSection[]; continuation: string }>;
  feed(): Promise<FeedRow[]>;
  plugin(sourceId: string, continuation?: string): Promise<HomePage>;
  hideUnplayable(): boolean;
  streams(): Set<string>;
  resolve?: Resolve;
  log(message: string): void;
}

export const fold = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

function withIds(source: string, raw: { id: string; title: string; strapline?: string; items: ShelfItem[] }[]): HomeShelf[] {
  const seen = new Map<string, number>();
  return raw.filter((s) => s.items.length > 0).map((s) => {
    const base = `${source}:${s.id}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { id: n > 1 ? `${base}#${n}` : base, source, title: s.title, ...(s.strapline ? { strapline: s.strapline } : {}), items: s.items };
  });
}

function feedItem(r: FeedRow): ShelfItem {
  return { kind: "video", videoId: r.id, playlistId: "", title: r.title, description: r.channel ?? "", channel: r.channel ?? "",
           thumbnail: r.thumbnail ?? "", ...(r.duration ? { duration: r.duration } : {}), ...(r.channelId ? { channelId: r.channelId } : {}) };
}

function songItem(d: SongDescription, o: { hide: boolean; streams: Set<string> }): ShelfItem | null {
  const row = rowOf(d, o);
  if (!row) return null;
  return { kind: "song", videoId: row.id, playlistId: "", title: row.title, description: row.channel, channel: row.channel,
           artists: d.artists, thumbnail: row.thumbnail, ...(row.duration ? { duration: row.duration } : {}),
           ...(row.album ? { album: row.album } : {}), ...(row.source ? { source: row.source } : {}),
           ...(row.pageUrl ? { pageUrl: row.pageUrl } : {}), ...(row.playable === false ? { playable: false as const } : {}) };
}

function albumItem(source: string, a: Record<string, unknown>): ShelfItem {
  const artists = Array.isArray(a.artists) ? a.artists.filter((x): x is string => typeof x === "string") : [];
  const by = artists.join(", ");
  return { kind: "album", videoId: "", playlistId: "", albumId: String(a.id), source, title: String(a.title ?? ""),
           description: by ? `Album • ${by}` : "Album", channel: by, ...(artists.length ? { artists } : {}),
           ...(typeof a.year === "number" ? { year: a.year } : {}), thumbnail: typeof a.thumbnail === "string" ? a.thumbnail : "" };
}

export async function homeOf(source: string, continuation: string | undefined, d: HomeDeps): Promise<HomeAnswer> {
  const more = typeof continuation === "string" && continuation.length > 0;
  if (source === "youtube" && d.flavour() === "ytmusic") {
    const r = more ? await d.musicHomeMore(continuation!) : await d.musicHome();
    return { shelves: withIds("youtube", r.sections.map((s) => ({ id: fold(s.title), title: s.title, strapline: s.strapline,
                                                                    items: s.items as ShelfItem[] }))),
             continuation: r.continuation || "" };
  }
  if (source === "youtube") {
    if (more) return { shelves: [], continuation: "" };
    return { shelves: withIds("youtube", [{ id: "feed", title: "Recommended", items: (await d.feed()).map(feedItem) }]), continuation: "" };
  }
  const page = await d.plugin(source, more ? continuation : undefined);
  const o = { hide: d.hideUnplayable(), streams: d.streams() };
  const songs = await resolved(page.shelves.flatMap((s) => s.songs), d.resolve, d.log, `home:${source}`);
  let at = 0;
  const raw = page.shelves.map((s) => ({
    id: fold(s.id), title: s.title, strapline: s.subtitle,
    items: s.albums ? s.albums.map((a) => albumItem(source, a))
      : songs.slice(at, at += s.songs.length).map((x) => songItem(x, o)).filter((x): x is ShelfItem => x !== null),
  }));
  return { shelves: withIds(source, raw), continuation: page.continuation ?? "" };
}
