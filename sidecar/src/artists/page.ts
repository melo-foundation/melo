import type { ArtistAnswer } from "../plugins/manager";
import { CHANNEL, groupIdOf, nameOwner, parseOwner, ytOwner } from "./links";

export interface PageTrack {
  id: string; title: string; channel: string; duration: number; thumbnail: string; addedAt: number;
  source?: string; channelId?: string; artists?: string[]; artistIds?: string[];
  metadata?: { artist?: string; album?: string };
}

export interface PageAlbum { album: string; count: number; thumbnail: string }

export interface PageDeps {
  group(owner: string): string[];
  tracks(): PageTrack[];
  sources(): Array<{ id: string; name: string; artist: boolean }>;
  artist(source: string, id: string): Promise<ArtistAnswer>;
  notify(method: string, params: unknown): void;
  apart?(a: string, b: string): boolean;
}

export interface PageOffer { owner: string; name: string; sourceName: string }

export interface PageAsk { id?: string; owner?: string; name?: string; token?: unknown }

export interface PageSlot { owner: string; source: string; sourceName: string }
export interface PageFirst {
  token: unknown;
  owner: string; group: string;
  owners: string[];
  name: string;
  youtube: string;
  library: PageTrack[];
  libraryAlbums: PageAlbum[];
  slots: PageSlot[];
  offers: PageOffer[];
}

const LIBRARY_SONGS = 500;
const OFFERS = 5;

function creditsOf(t: PageTrack): Array<[string, string]> {
  const names = t.artists ?? [], ids = t.artistIds ?? [];
  if (names.length && ids.length === names.length) return names.map((n, i) => [ids[i] ? ownerOfId(ids[i]) : "", n]);
  if (!t.source || t.source === "youtube") {
    if (ids.length) return ids.map((id) => [ownerOfId(id), ""]);
    if (t.channelId && CHANNEL.test(t.channelId)) return [[ytOwner(t.channelId), t.channel]];
  }
  if (names.length) return names.map((n) => ["", n]);
  return [["", t.metadata?.artist || t.channel || ""]];
}
const ownerOfId = (id: string): string => CHANNEL.test(id) ? ytOwner(id) : id;

export function openArtistPage(ask: PageAsk, d: PageDeps): PageFirst {
  const name = typeof ask.name === "string" ? ask.name.trim() : "";
  const owner = typeof ask.id === "string" && CHANNEL.test(ask.id) ? ytOwner(ask.id)
    : typeof ask.owner === "string" && parseOwner(ask.owner) ? ask.owner : nameOwner(name);
  const empty: PageFirst = { token: ask.token ?? null, owner: "", group: "", owners: [], name, youtube: "", library: [], libraryAlbums: [], slots: [], offers: [] };
  if (!owner) return empty;
  const owners = d.group(owner);
  const set = new Set(owners);
  const yt = owners.find((o) => parseOwner(o)?.source === "yt");
  const youtube = yt ? parseOwner(yt)!.id : "";

  const library: PageTrack[] = [];
  const tracks = d.tracks();
  for (let i = tracks.length - 1; i >= 0 && library.length < LIBRARY_SONGS; i--) {
    const t = tracks[i];
    if (creditsOf(t).some(([o, n]) => o ? set.has(o) : !!n && set.has(nameOwner(n)))) library.push(t);
  }
  library.sort((a, b) => b.addedAt - a.addedAt);

  const order = d.sources();
  const slots: PageSlot[] = [];
  for (const s of order) {
    if (!s.artist) continue;
    for (const o of owners) if (parseOwner(o)?.source === s.id) slots.push({ owner: o, source: s.id, sourceName: s.name });
  }
  const shown = name || libraryName(library, set);
  const first: PageFirst = { token: ask.token ?? null, owner, group: owners.length ? groupIdOf(owners) : owner, owners,
                             name: shown, youtube, library, libraryAlbums: albumsOf(library), slots,
                             offers: offersOf(tracks, shown, owners, order, d) };
  for (const slot of slots) {
    const id = parseOwner(slot.owner)!.id;
    d.artist(slot.source, id).then(
      (a) => d.notify("artist/section", { token: first.token, owner: slot.owner, source: slot.source, ok: true, ...a }),
      (e) => d.notify("artist/section", { token: first.token, owner: slot.owner, source: slot.source, ok: false,
                                          error: failureLine(e, slot.sourceName) }));
  }
  return first;
}

function offersOf(tracks: PageTrack[], name: string, owners: string[], order: Array<{ id: string; name: string }>,
                  d: PageDeps): PageOffer[] {
  const own = nameOwner(name);
  if (!own) return [];
  const set = new Set(owners), found = new Map<string, string>();
  for (const t of tracks) for (const [o, n] of creditsOf(t)) {
    if (!o || set.has(o) || found.has(o) || parseOwner(o)?.source === "n" || nameOwner(n) !== own) continue;
    if (d.apart && owners.some((g) => d.apart!(g, o))) continue;
    found.set(o, n);
  }
  const rank = (o: string) => { const i = order.findIndex((s) => s.id === parseOwner(o)?.source); return i < 0 ? order.length : i; };
  return [...found].sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : 1)).slice(0, OFFERS)
    .map(([o, n]) => {
      const src = parseOwner(o)!.source;
      return { owner: o, name: n, sourceName: src === "yt" ? "YouTube" : src === "mb" ? "MusicBrainz" : order.find((s) => s.id === src)?.name ?? src };
    });
}

function albumsOf(tracks: PageTrack[]): PageAlbum[] {
  const by = new Map<string, PageAlbum>();
  for (const t of tracks) {
    const album = (t.metadata?.album ?? "").trim();
    if (!album) continue;
    const a = by.get(album);
    if (a) a.count++; else by.set(album, { album, count: 1, thumbnail: t.thumbnail });
  }
  return [...by.values()].sort((a, b) => b.count - a.count);
}

function libraryName(tracks: PageTrack[], set: Set<string>): string {
  for (const t of tracks) for (const [o, n] of creditsOf(t)) if (n && (o ? set.has(o) : set.has(nameOwner(n)))) return n;
  return "";
}

export function failureLine(e: unknown, sourceName: string): string {
  const raw = String((e as Error)?.message ?? e ?? "").split("\n")[0].trim();
  if (!raw || /timed out$/.test(raw)) return `No answer from ${sourceName}.`;
  const own = raw.replace(/^[^:]{1,40}:\s+/, "");
  const line = own.charAt(0).toUpperCase() + own.slice(1);
  return /[.!?]$/.test(line) ? line : line + ".";
}
