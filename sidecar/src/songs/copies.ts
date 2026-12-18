import { fileURLToPath } from "url";
import { levelsOf, withStreamMeasure, type CopyRef, type Levels, type Measure, type Quality, type SongLink, type SourceQualities } from "./model";
import type { LibraryTrack } from "../library";
import type { StoredCopy } from "../library-db";
import type { SettingsV2 } from "../settings";
import { rankByQuality, YOUTUBE_QUALITIES } from "./quality";
import { deliveredQuality } from "../decodable";
import { youtubeWatchUrl } from "../youtube-url";

export type CopyKind = "stream" | "file";
export interface Copy extends CopyRef { key: string; kind: CopyKind; quality?: Quality; trackId: string; link?: SongLink;
                                        origin?: string; stream?: Copy; guess?: true }

export interface PlaySettings {
  playFrom: "order" | "auto";
  playOrder: string[] | null;
  hideUnplayable: boolean;
}

export interface CopyTrack { id: string; source?: string }
export interface CopyLibrary {
  track(id: string): LibraryTrack | undefined;
  tracksOfSong(songId: string): LibraryTrack[];
  fileExists(t: LibraryTrack): boolean;
  streamQuality(key: string, source: string): Quality | undefined;
  copyQuality?(key: string): Quality | undefined;
  streamLevels(key: string): Measure | undefined;
  sourceQualities(source: string): SourceQualities | undefined;
  songOf(t: CopyTrack): string;
  matchedCopies(songId: string): StoredCopy[];
  offeredCopies(songId: string): StoredCopy[];
  mergeOn(): boolean;
  why?(songId: string, key: string): string[];
}

const DOWNLOADED = "downloaded";
const YOUTUBE = "youtube";

export function copyAddress(source: string, id: string, page?: string, file?: string): string {
  if (file) return file;
  if (source === YOUTUBE) return youtubeWatchUrl(id);
  if (page && /^https?:\/\//i.test(page)) return page;
  if (page?.startsWith("file:")) try { return fileURLToPath(page); } catch { return ""; }
  return "";
}

export function playSettingsOf(s: Partial<SettingsV2>): PlaySettings {
  const order = s.playOrder;
  return {
    playFrom: s.playFrom === "auto" ? "auto" : "order",
    playOrder: Array.isArray(order) && order.every((id) => typeof id === "string" && id) ? [...order] : null,
    hideUnplayable: s.hideUnplayable !== false,
  };
}

export function playOrder(stored: string[] | null, streamSources: string[]): string[] {
  return [...new Set([...(stored ?? []), DOWNLOADED, YOUTUBE, ...streamSources])];
}

export function videoOrder(stored: string[] | null, videoSources: string[]): string[] {
  return playOrder(stored, videoSources);
}

function streamRef(t: CopyTrack & { youtubeId?: string }): { source: string; id: string } | null {
  if (t.id.startsWith("local-")) return t.youtubeId ? { source: YOUTUBE, id: t.youtubeId } : null;
  return { source: t.source || YOUTUBE, id: t.id };
}

export function streamKey(t: CopyTrack & { youtubeId?: string }): string | undefined {
  const ref = streamRef(t);
  return ref ? `${ref.source}:${ref.id}` : undefined;
}

export function streamTimeline(t: CopyTrack & { youtubeId?: string; fileFrom?: string }): string[] {
  const key = streamKey(t), file = `${DOWNLOADED}:${t.id}`;
  if (!key) return [file];
  return !t.fileFrom || t.fileFrom === key ? [key, file] : [key];
}

export function fileSourceKey(t: CopyTrack & { youtubeId?: string; fileFrom?: string; ownFile?: boolean }): string | undefined {
  if (t.id.startsWith("local-") || t.ownFile) return undefined;
  return t.fileFrom ?? streamKey(t);
}

export function holds(c: Copy, key: string | undefined): boolean {
  return !!key && (c.key === key || c.stream?.key === key);
}

type StreamTrack = CopyTrack & { youtubeId?: string; pageUrl?: string; privateLink?: boolean; streamQuality?: Quality; listedQuality?: Quality;
                                 streamLevels?: Levels };

export function ownTrack(c: Pick<Copy, "kind" | "key" | "trackId">, lib: Pick<CopyLibrary, "track">): LibraryTrack | undefined {
  const t = lib.track(c.trackId);
  return t && (c.kind === "file" || streamKey(t) === c.key) ? t : undefined;
}

export function measuredLevels(c: Pick<Copy, "kind" | "key" | "trackId">, lib: Pick<CopyLibrary, "track" | "streamLevels">): Measure | Levels | undefined {
  return lib.streamLevels(c.key) ?? ownTrack(c, lib)?.streamLevels;
}

export function playedLevels(m: Measure | Levels | undefined): Levels | undefined {
  return m && "estimate" in m && m.estimate ? { loudness: m.loudness } : m && levelsOf(m);
}

export function declaredQualities(source: string, lib: Pick<CopyLibrary, "sourceQualities">): SourceQualities | undefined {
  return source === YOUTUBE ? YOUTUBE_QUALITIES : lib.sourceQualities(source);
}

export function streamQualityOf(key: string, source: string,
                                lib: Pick<CopyLibrary, "streamQuality" | "sourceQualities">): Quality | undefined {
  return lib.streamQuality(key, source) ?? declaredQualities(source, lib)?.typical;
}

function stream(source: string, id: string, trackId: string, lib: CopyLibrary,
                o: { pageUrl?: string; privateLink?: boolean; quality?: Quality; listed?: Quality; levels?: Levels; link?: SongLink | null } = {}): Copy {
  const key = `${source}:${id}`;
  const stated = o.quality ?? lib.copyQuality?.(key) ?? o.listed ?? streamQualityOf(key, source, lib);
  const quality = stated && withStreamMeasure(stated, playedLevels(lib.streamLevels(key) ?? o.levels));
  return {
    source, id, key, kind: "stream", trackId,
    media: source === YOUTUBE ? "both" : "sound",
    ...(source !== YOUTUBE && o.pageUrl ? { pageUrl: o.pageUrl } : {}),
    ...(source !== YOUTUBE && o.pageUrl && o.privateLink ? { privateLink: true } : {}),
    ...(quality ? { quality } : {}),
    ...(o.link ? { link: o.link } : {}),
  };
}

function streamCopy(t: StreamTrack & { songLink?: SongLink }, lib: CopyLibrary): Copy | null {
  const ref = streamRef(t);
  return ref && stream(ref.source, ref.id, t.id, lib, { pageUrl: t.pageUrl, privateLink: t.privateLink === true, quality: t.streamQuality,
                                                      listed: t.listedQuality, levels: t.streamLevels, link: t.songLink });
}

function trackCopies(t: LibraryTrack, lib: CopyLibrary): Copy[] {
  const out: Copy[] = [];
  const origin = fileSourceKey(t)?.split(":")[0];
  if (t.downloaded && lib.fileExists(t))
    out.push({ source: DOWNLOADED, id: t.id, key: `${DOWNLOADED}:${t.id}`, kind: "file", trackId: t.id, media: "sound",
               ...(t.fileQuality ? { quality: t.fileQuality } : {}), ...(t.songLink ? { link: t.songLink } : {}),
               ...(origin ? { origin } : {}) });
  const s = streamCopy(t, lib);
  if (s) out.push(s);
  return out;
}

export function copiesOf(track: CopyTrack, lib: CopyLibrary): Copy[] {
  const own = lib.track(track.id);
  const mine = own ? trackCopies(own, lib) : [streamCopy(track, lib)].filter((c): c is Copy => c !== null);
  if (!lib.mergeOn()) return mine;
  const songId = lib.songOf(track);
  const others = lib.tracksOfSong(songId).filter((t) => t.id !== track.id).flatMap((t) => trackCopies(t, lib));
  const matched = lib.matchedCopies(songId).map((r) => {
    const c = stream(r.source, r.id, track.id, lib, { pageUrl: r.data.pageUrl, privateLink: r.data.privateLink === true,
                                                      listed: r.data.listedQuality, link: r.link });
    return r.link.kind === "likely" ? { ...c, guess: true as const } : c;
  });
  const seen = new Set<string>();
  return [...mine, ...others, ...matched].filter((c) => !seen.has(c.key) && !!seen.add(c.key));
}

export function foldDownloads(copies: Copy[], lib: CopyLibrary): Copy[] {
  const taken = new Set<string>();
  const out = copies.map((c) => {
    const t = c.kind === "file" ? lib.track(c.trackId) : undefined;
    const from = t && fileSourceKey(t);
    const s = from && !taken.has(from) ? copies.find((x) => x.kind === "stream" && x.key === from) : undefined;
    if (!s) return c;
    taken.add(from!);
    return { ...c, stream: s };
  });
  return out.filter((c) => !(c.kind === "stream" && taken.has(c.key)));
}

export function pickedCopy(track: CopyTrack, key: string, lib: CopyLibrary): Copy | undefined {
  const song = lib.songOf(track), offers = lib.offeredCopies(song);
  const at = key.indexOf(":"), other = at < 0 ? undefined : lib.track(key.slice(at + 1));
  const ours = !!other && (lib.songOf(other) === song || offers.some((r) => `${r.source}:${r.id}` === key));
  const own = ours ? trackCopies(other!, lib).find((c) => c.key === key) : undefined;
  if (own) return own;
  if (other || !lib.mergeOn()) return undefined;
  const row = offers.find((r) => `${r.source}:${r.id}` === key);
  if (!row) return undefined;
  if (row.source === DOWNLOADED) return undefined;
  return stream(row.source, row.id, track.id, lib, { pageUrl: row.data.pageUrl, privateLink: row.data.privateLink === true,
                                                     listed: row.data.listedQuality });
}

export const playedQuality = (c: Pick<Copy, "kind" | "source" | "quality">) =>
  c.kind === "stream" && c.source !== YOUTUBE && c.quality ? deliveredQuality(c.quality) : c.quality;

function toFront(copies: Copy[], key?: string): Copy[] {
  const i = key ? copies.findIndex((c) => holds(c, key)) : -1;
  return i < 0 ? copies : [copies[i], ...copies.slice(0, i), ...copies.slice(i + 1)];
}

export function rankCopies(copies: Copy[], s: PlaySettings, streamSources: string[],
                           o: { kept?: string; pick?: string }): Copy[] {
  const order = playOrder(s.playOrder, streamSources);
  const at = (c: Copy) => { const i = order.indexOf(c.source); return i < 0 ? order.length : i; };
  const ranked = s.playFrom === "auto"
    ? rankByQuality(copies, playedQuality, at)
    : copies.map((c) => ({ c, i: at(c) })).sort((a, b) => a.i - b.i).map((e) => e.c);
  const off = (c: Copy) => c.kind === "stream" && c.source !== YOUTUBE && !streamSources.includes(c.source);
  const sure = ranked.filter((c) => !c.guess), guesses = ranked.filter((c) => c.guess);
  return toFront(toFront([...sure.filter((c) => !off(c)), ...sure.filter(off), ...guesses], o.kept), o.pick);
}

export function rankStreams<R extends { source?: string; id: string }>(rows: R[], s: PlaySettings, streamSources: string[],
                                                                      lib: Pick<CopyLibrary, "streamQuality" | "sourceQualities">): R[] {
  const copies: Copy[] = rows.map((r) => {
    const source = r.source || YOUTUBE, key = `${source}:${r.id}`;
    const quality = streamQualityOf(key, source, lib);
    return { source, id: r.id, key, kind: "stream" as const, trackId: "", media: "sound" as const, ...(quality ? { quality } : {}) };
  });
  return rankCopies(copies, s, streamSources, {}).map((c) => rows[copies.indexOf(c)]);
}

export function songCover(track: CopyTrack, lib: CopyLibrary, s: PlaySettings, streamSources: string[],
                            kept?: string): string | undefined {
  if (!lib.mergeOn()) return undefined;
  const stored = new Map(lib.matchedCopies(lib.songOf(track)).map((r) => [`${r.source}:${r.id}`, r.data.thumbnail]));
  for (const c of rankCopies(copiesOf(track, lib), s, streamSources, { kept })) {
    const own = ownTrack(c, lib);
    if (own?.id === track.id) continue;
    const pic = own ? own.thumbnail : stored.get(c.key);
    if (pic) return pic;
    if (c.kind === "stream" && c.source === YOUTUBE) return `https://i.ytimg.com/vi/${encodeURIComponent(c.id)}/hqdefault.jpg`;
  }
  return undefined;
}

const NO_LIBRARY: CopyLibrary = {
  track: () => undefined, tracksOfSong: () => [], fileExists: () => false, streamQuality: () => undefined,
  streamLevels: () => undefined, sourceQualities: () => undefined, songOf: () => "", matchedCopies: () => [],
  offeredCopies: () => [], mergeOn: () => false,
};

export function plainDownload(track: LibraryTrack, s: PlaySettings): Copy | undefined {
  return downloadCopy(copiesOf(track, NO_LIBRARY), playOrder(s.playOrder, []));
}

export function downloadCopy(copies: Copy[], order: string[]): Copy | undefined {
  const at = (c: Copy) => { const i = order.indexOf(c.source); return i < 0 ? order.length : i; };
  return rankByQuality(copies.filter((c) => c.kind === "stream"), playedQuality, at)[0];
}
