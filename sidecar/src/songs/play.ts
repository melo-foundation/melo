import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, type Stats } from "node:fs";
import { lstat, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { RpcError } from "../rpc";
import type { LibraryTrack } from "../library";
import { VIDEO_ID, type SearchResult } from "../innertube";
import type { StreamError, StreamResult } from "../streams";
import { ownSong, type StoredCopy } from "../library-db";
import { searchText } from "./match";
import { hasPair, isNoCopyId, levelsOf, normalizeQuality, withLevels, withMeasured, withStreamMeasure, type Levels, type LinkKind, type Measure, type SongLink, type Quality, type SourceQualities,
         type StoredLink, wantsLevel } from "./model";
import { copiesOf, declaredQualities, foldDownloads, holds, measuredLevels, ownTrack, playedLevels, pickedCopy, playOrder, rankCopies, streamKey, streamQualityOf,
         playedQuality, type Copy, type CopyKind, type CopyLibrary, type CopyTrack, type PlaySettings } from "./copies";
import type { Found, Identity, IdentityStore } from "./identity";
import type { Print } from "./fingerprint";
import { bestQuality, checkQuality, rankByQuality } from "./quality";
import { canDecode, formatName, formatOf, transcodeFor, type StreamFormat, type Transcode } from "../decodable";
import { youtubeWatchUrl } from "../youtube-url";
import { relayedFrom } from "../stream-relay";

export interface PlayTrack extends CopyTrack {
  title?: string; youtubeId?: string; pageUrl?: string; privateLink?: boolean; channel?: string; artists?: string[]; duration?: number;
  live?: boolean;
}

export interface PlayDeps {
  lib: CopyLibrary;
  settings(): PlaySettings;
  streamSources(): string[];
  kept(trackId: string): string | undefined;
  fileUrl(t: LibraryTrack): string | null;
  fileQuality(t: LibraryTrack): Promise<Quality | undefined>;
  youtube(id: string, fresh: boolean): Promise<StreamResult | StreamError>;
  plugin(sourceId: string, id: string, o: { prefetch: boolean; transcode?: Transcode }): Promise<Record<string, unknown>>;
  decodes?(s: StreamFormat): boolean;
  remember(c: Copy, q: Quality): void;
  streamLevels(c: Copy, m: Measure): void;
  streamPair?(c: Copy, url: string, o: { budgetMs: number; duration?: number }): Promise<void>;
  noteRev(key: string, rev: string): void;
  revOf(key: string): string | undefined;
  fileRev(t: LibraryTrack): string | undefined;
  fileLevels(trackId: string, rev: string, levels: Levels): Promise<{ ok: boolean; written: boolean }>;
  sourceName(sourceId: string): string;
  downloads?(sourceId: string): boolean;
  now(): number;
  log(m: string): void;
  match(songId: string, o: { priority: "play" | "prefetch"; sources: string[]; budgetMs: number }): Promise<void>;
  ask?(songId: string): Promise<void> | undefined;
  asking?(songId: string): Promise<void> | undefined;
  checking?(songId: string): string[];
  hasPrint(copyKey: string): boolean;
  alignment?(from: string, to: string): number | undefined;
  held?: UpgradeHold;
  confirm?(songId: string, key: string): Promise<boolean>;
  identity: Pick<Identity, "played" | "link" | "separate" | "heard" | "searchReadingsOf">;
  changed?(songIds: string[]): void;
  videoLinks?(songId: string): StoredLink[];
  length?(copyKey: string, seconds: number): void;
}

export interface CopyId { key: string; kind: CopyKind; source: string; id: string; name: string; rev?: string; pageUrl?: string }
export type SongStream =
  | ({ ok: true; url: string; copy: CopyId; quality?: Quality; more: boolean; tried: string[] } & Record<string, unknown>)
  | StreamError;

const DOWNLOADED = "downloaded";
const YOUTUBE = "youtube";
const CHAIN_MS = 90_000;
export const AGE_MATCH_MS = 8000;
const ageChecked = (e: unknown) => { const code = (e as { code?: unknown } | null)?.code; return code === -32043 || code === -32044; };
export const PLAY_MATCH_MS = 2000;
export const PREFETCH_MATCH_MS = 8000;
export const UPGRADE_HOLD_MS = 120_000;

export class UpgradeHold {
  private held = new Map<string, { p: Promise<Record<string, unknown>>; until: number }>();
  hold(key: string, p: Promise<Record<string, unknown>>): void {
    const now = Date.now();
    for (const [k, h] of this.held) if (h.until <= now) this.held.delete(k);
    this.held.set(key, { p, until: now + UPGRADE_HOLD_MS });
  }
  take(key: string): Promise<Record<string, unknown>> | undefined {
    const h = this.held.get(key);
    this.held.delete(key);
    return h && h.until > Date.now() ? h.p : undefined;
  }
}

export const PAIR_PLAY_MS = 1500;
export const PAIR_PREFETCH_MS = 8000;

const startsFast = (c: Copy) => c.kind === "file" || c.source === YOUTUBE;

const CANDIDATES = 10;
const MAX_READINGS = 4;
const MEMO_SIZE = 500;
const MAX_TEXT = 512;
const MAX_ARTISTS = 20;

const isQuality = (q: unknown): q is Quality => q !== null && typeof q === "object" && !Array.isArray(q);

function sourceQuality(raw: unknown): Quality | undefined {
  if (!isQuality(raw)) return undefined;
  const q = normalizeQuality(raw, { levels: false });
  return q && { ...q, estimated: (raw as unknown as Record<string, unknown>).estimated === true };
}

export interface SourceQualityStore { load(): Record<string, Quality>; save(source: string, q: Quality): void }
export interface LevelStore { get(key: string): Measure | undefined; put(key: string, m: Measure): void }

export class QualityMemo {
  private byKey = new Map<string, Quality>();
  private bySource: Map<string, Quality> | undefined;
  private levels = new Map<string, Measure>();
  private revs = new Map<string, string>();

  constructor(private stored?: SourceQualityStore, private user?: (source: string) => Quality | undefined,
              private measures?: LevelStore) {}

  rememberLevels(key: string, m: Measure): void {
    bounded(this.levels, key, m);
    try { this.measures?.put(key, m); } catch { }
  }

  streamLevels(key: string): Measure | undefined {
    const m = this.levels.get(key);
    if (m) return m;
    let stored: Measure | undefined;
    try { stored = this.measures?.get(key); } catch { }
    if (stored) bounded(this.levels, key, stored);
    return stored;
  }
  noteRev(key: string, rev: string): void { bounded(this.revs, key, rev); }
  revOf(key: string): string | undefined { return this.revs.get(key); }

  private sources(): Map<string, Quality> {
    if (!this.bySource) {
      this.bySource = new Map();
      try {
        for (const [source, raw] of Object.entries(this.stored?.load() ?? {})) {
          const q = sourceQuality(raw);
          if (q) this.bySource.set(source, q);
        }
      }
      catch { }
    }
    return this.bySource;
  }

  remember(c: Pick<Copy, "key" | "source">, q: Quality): void {
    bounded(this.byKey, c.key, q);
    const last = c.source === YOUTUBE || c.source === DOWNLOADED ? undefined : sourceQuality(q);
    if (!last) return;
    this.sources().set(c.source, last);
    try { this.stored?.save(c.source, last); } catch { }
  }

  streamQuality(key: string, source: string): Quality | undefined {
    return this.byKey.get(key) ?? this.user?.(source) ?? this.last(source);
  }

  copyQuality(key: string): Quality | undefined { return this.byKey.get(key); }

  last(source: string): Quality | undefined {
    const last = this.sources().get(source);
    return last ? { ...last, estimated: true, guess: true } : undefined;
  }
}

function bounded<T>(m: Map<string, T>, key: string, v: T): void {
  m.delete(key);
  m.set(key, v);
  if (m.size > MEMO_SIZE) m.delete(m.keys().next().value!);
}

export function userSourceQuality(stored: unknown, base: Quality | undefined): Quality | undefined {
  if (!isQuality(stored)) return undefined;
  const r = stored as unknown as Record<string, unknown>;
  const { sampleRate, bitDepth, lossless } = checkQuality({ sampleRate: r.sampleRate, bitDepth: r.bitDepth, lossless: r.lossless }).fields;
  if (sampleRate === undefined && bitDepth === undefined && lossless === undefined) return undefined;
  return { ...base, ...(sampleRate ? { sampleRate } : {}), ...(bitDepth ? { bitDepth } : {}),
           ...(lossless !== undefined ? { lossless } : {}),
           ...(lossless === false && !base?.bitrate ? { lossyBest: true } : {}), estimated: true };
}

export function userQualities(d: { ui(): Record<string, unknown> | undefined; pluginOf(source: string): string;
                                   declared(source: string): SourceQualities | undefined; learned(source: string): Quality | undefined }) {
  const stored = (source: string) => {
    const pluginId = d.pluginOf(source);
    return pluginId ? d.ui()?.[`sourceQuality.${pluginId}`] : undefined;
  };
  const user = (source: string) => userSourceQuality(stored(source), d.declared(source)?.typical ?? d.learned(source));
  return {
    user,
    sourceQualities: (source: string): SourceQualities | undefined => {
      const declared = d.declared(source);
      const typical = user(source);
      if (!typical) return declared;
      const picks = stored(source);
      return { typical, streams: declared?.streams.length ? declared.streams.map((q) => userSourceQuality(picks, q)!) : [typical] };
    },
  };
}

export function songTrackOf(raw: unknown): PlayTrack | null {
  const r = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : null;
  if (!r || typeof r.id !== "string" || !r.id) return null;
  const out: PlayTrack = { id: r.id };
  for (const k of ["source", "title", "youtubeId", "pageUrl", "channel"] as const)
    if (typeof r[k] === "string" && r[k]) out[k] = r[k] as string;
  const artists = Array.isArray(r.artists) ? r.artists.filter((a): a is string => typeof a === "string" && !!a) : [];
  if (artists.length) out.artists = artists;
  if (typeof r.duration === "number" && Number.isFinite(r.duration) && r.duration > 0) out.duration = r.duration;
  if (r.privateLink === true) out.privateLink = true;
  if (r.live === true) { out.live = true; delete out.duration; }
  return out;
}

export function storeCopies(o: { store: Pick<IdentityStore, "trackById" | "tracksOfSong" | "copiesOfSong"> & Partial<Pick<IdentityStore, "suggestionsOf" | "evidenceOf">>;
                                 identity: Pick<Identity, "songOf">; mergeOn(): boolean;
                                 fileExists(t: LibraryTrack): boolean; streamQuality(key: string, source: string): Quality | undefined;
                                 copyQuality?(key: string): Quality | undefined;
                                 streamLevels(key: string): Measure | undefined;
                                 sourceQualities(source: string): SourceQualities | undefined; log?(m: string): void }): CopyLibrary {
  const failed = (e: unknown) => o.log?.(`[play] song store: ${firstLine((e as Error)?.message ?? e)}`);
  const rows = (songId: string, state: "merged" | "offered") => {
    try { return o.store.copiesOfSong(songId).filter((c) => c.state === state); }
    catch (e) { failed(e); return []; }
  };
  const suggested = (songId: string): StoredCopy[] => {
    try {
      return (o.store.suggestionsOf?.(songId) ?? []).flatMap((x) => {
        const t = o.store.trackById(x.track);
        if (!t || (t.songId || ownSong(t.id)) === songId) return [];
        return [{ songId, source: x.source, id: x.id, state: "offered" as const, link: { kind: "sound" as const, why: "scan", at: x.at },
                  data: { title: t.metadata?.cleanTitle || t.title, artists: t.metadata?.artist ? [t.metadata.artist] : t.artists ?? [],
                          ...(t.channel ? { channel: t.channel } : {}), ...(t.duration ? { duration: t.duration } : {}) }, used: x.at }];
      });
    } catch (e) { failed(e); return []; }
  };
  return {
    track: o.store.trackById,
    tracksOfSong: o.store.tracksOfSong,
    fileExists: o.fileExists,
    streamQuality: o.streamQuality,
    ...(o.copyQuality ? { copyQuality: o.copyQuality } : {}),
    streamLevels: o.streamLevels,
    sourceQualities: o.sourceQualities,
    songOf: (t) => {
      const own = o.store.trackById(t.id);
      if (own) return own.songId || ownSong(own.id);
      try { return o.identity.songOf(t.source || YOUTUBE, t.id); }
      catch (e) { failed(e); return ownSong(t.id); }
    },
    matchedCopies: (songId) => rows(songId, "merged"),
    offeredCopies: (songId) => [...rows(songId, "offered"), ...suggested(songId)],
    mergeOn: o.mergeOn,
    why: (songId, key) => {
      try { return (o.store.evidenceOf?.(songId, key)?.facts ?? []).map((f) => `${f.field} ${f.level}`); }
      catch (e) { failed(e); return []; }
    },
  };
}

function foundOf(track: PlayTrack, deps: PlayDeps): Found | undefined {
  if (deps.lib.track(track.id) || !track.title || track.id.startsWith("local-")) return undefined;
  const source = track.source || YOUTUBE;
  return {
    source,
    copy: { source, id: track.id, ...(track.pageUrl && source !== YOUTUBE ? { pageUrl: track.pageUrl } : {}),
            ...(track.pageUrl && source !== YOUTUBE && track.privateLink ? { privateLink: true } : {}),
            media: source === YOUTUBE ? "both" : "sound" },
    side: { title: track.title, artists: track.artists ?? [], ...(track.channel ? { channel: track.channel } : {}),
            ...(track.duration ? { duration: track.duration } : {}), keys: [] },
  };
}

function songOfTrack(track: PlayTrack, deps: PlayDeps): string {
  try {
    const f = deps.lib.mergeOn() ? foundOf(track, deps) : undefined;
    if (f) deps.identity.played(f, (song) => deps.changed?.([song]));
    return deps.lib.songOf(track);
  } catch (e: any) {
    deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`);
    return deps.lib.track(track.id)?.songId || ownSong(track.id);
  }
}

const nameOf = (track: PlayTrack, deps: PlayDeps) => deps.lib.track(track.id)?.title || track.title || track.id;

export function noCopyError(title: string, verb: "play" | "add" | "download"): RpcError {
  return new RpcError(-32000, `${title} has no copy to ${verb}`);
}

function refuseNoCopy(track: PlayTrack): void {
  if (isNoCopyId(track.id)) throw noCopyError(track.title || track.id, "play");
}
const firstLine = (s: unknown) => String(s ?? "").split("\n")[0];

async function measured(copies: Copy[], deps: PlayDeps,
                        probes = new Map<string, Promise<Quality | undefined>>()): Promise<Copy[]> {
  return Promise.all(copies.map(async (c) => {
    if (c.kind !== "file" || c.quality) return c;
    const t = deps.lib.track(c.trackId);
    if (!t) return c;
    let probe = probes.get(c.key);
    if (!probe) probes.set(c.key, probe = deps.fileQuality(t).catch(() => undefined));
    const q = await probe;
    return q ? { ...c, quality: q } : c;
  }));
}

function fileAnswer(c: Copy, deps: PlayDeps): Record<string, unknown> {
  const t = deps.lib.track(c.trackId);
  const url = t ? deps.fileUrl(t) : null;
  if (!t || !url) throw new Error("The file is gone");
  return {
    ok: true, url, title: t.title ?? "", channel: t.channel ?? "",
    ...(t.channelId ? { channelId: t.channelId } : {}),
    duration: t.duration ?? 0, thumbnail: t.thumbnail ?? "", offline: true,
  };
}

async function resolveCopy(c: Copy, fresh: boolean, deps: PlayDeps, prefetch = false,
                           transcode?: Transcode): Promise<Record<string, unknown>> {
  if (c.kind === "file") return fileAnswer(c, deps);
  if (c.source === YOUTUBE) return await deps.youtube(c.id, fresh) as unknown as Record<string, unknown>;
  return deps.plugin(c.source, c.id, { prefetch, ...(transcode ? { transcode } : {}) });
}

const undecodable = (c: Copy, r: Record<string, unknown>, deps: PlayDeps) =>
  c.kind === "stream" && c.source !== YOUTUBE && !(deps.decodes ?? canDecode)(r as StreamFormat);

export function unconvertedError(r: StreamFormat, sourceName: string, source: string, verb: "play" | "save"): RpcError {
  const format = formatName(formatOf(r) ?? "this format");
  return new RpcError(-32000, verb === "play" ? `melo can't play ${format}, and ${sourceName} didn't convert this song`
    : `Can't save this song: melo can't play ${format}, and ${sourceName} didn't convert it`, { source });
}

const copyName = (c: Pick<Copy, "source" | "origin">, deps: Pick<PlayDeps, "sourceName">): string =>
  c.origin ? copyName({ source: c.origin }, deps)
    : c.source === DOWNLOADED ? "Downloaded" : c.source === YOUTUBE ? "YouTube" : deps.sourceName(c.source);

function outranking(top: Copy, copies: Copy[], s: PlaySettings, streamSources: string[], lib: CopyLibrary): string[] {
  const order = playOrder(s.playOrder, streamSources);
  const at = (c: Pick<Copy, "source">) => { const i = order.indexOf(c.source); return i < 0 ? order.length : i; };
  const held = new Set(copies.filter((c) => c.kind === "stream").map((c) => c.source));
  return [YOUTUBE, ...streamSources].filter((source, i, all) => all.indexOf(source) === i && !held.has(source)).filter((source) => {
    if (s.playFrom !== "auto") return at({ source }) < at(top);
    const declared = declaredQualities(source, lib);
    const quality = bestQuality([lib.streamQuality(`${source}:`, source), declared?.typical, ...declared?.streams ?? []]);
    const rival = { source, kind: "stream" as const, quality };
    return rankByQuality<Pick<Copy, "kind" | "source" | "quality">>([top, rival], playedQuality, at)[0] === rival;
  });
}

function contender(top: Copy, copies: Copy[], s: PlaySettings, streamSources: string[]): Copy | undefined {
  const sure = rankCopies(copies.map(({ guess: _, ...c }) => c), s, streamSources, {});
  for (const c of sure) {
    if (c.key === top.key) return undefined;
    const g = copies.find((x) => x.key === c.key);
    if (g?.guess) return g;
  }
  return undefined;
}

function within(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p.then(() => {}, () => {}), new Promise<void>((ok) => { timer = setTimeout(ok, ms); })])
    .finally(() => clearTimeout(timer));
}

export function addMatchWait(matching: Promise<unknown>): Promise<void> {
  return within(matching, PLAY_MATCH_MS);
}

function started<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

const ENCODE_PARAMS = ["format", "maxBitRate", "bitrate", "codec"];

function streamRev(r: Record<string, unknown>): string {
  if (typeof r.format === "string" && r.format) return `format:${r.format}`;
  const url = relayedFrom(String(r.url ?? "")) ?? String(r.url ?? "");
  let at = url;
  try {
    const u = new URL(url);
    const encode = ENCODE_PARAMS.flatMap((k) => u.searchParams.getAll(k).map((v) => `${k}=${v}`));
    at = u.origin + u.pathname + (encode.length ? `?${encode.join("&")}` : "");
  } catch { }
  return `url:${createHash("sha256").update(at).digest("hex").slice(0, 16)}`;
}

function statedQuality(c: Copy, lib: CopyLibrary): Quality | undefined {
  return ownTrack(c, lib)?.streamQuality ?? lib.streamQuality(c.key, c.source);
}

function resolvedQuality(c: Copy, r: Record<string, unknown>, deps: PlayDeps, copies: Copy[]): Quality | undefined {
  if (c.kind === "file") return fileQualityNow(c, copies, deps.lib);
  const reported = isQuality(r.quality) ? withLevels(r.quality, levelsOf(statedQuality(c, deps.lib))) : undefined;
  if (reported) deps.remember(c, reported);
  const measured = playedLevels(measuredLevels(c, deps.lib));
  const q = reported ?? c.quality;
  return q ? withStreamMeasure(q, measured) : measured && { estimated: true, ...measured };
}

function withBorrowedLoudness(q: Quality | undefined, c: Copy, copies: Copy[], lib: CopyLibrary): Quality | undefined {
  if (q?.loudness !== undefined) return q;
  const loudness = borrowedLoudness(c, copies, lib);
  return loudness === undefined ? q : { ...(q ?? { estimated: true }), loudness };
}

const byWords = (k: Copy) => k.link?.kind === "likely" || !!k.guess;
const ownLevels = (k: Copy, lib: CopyLibrary) =>
  k.quality?.loudness !== undefined ? k.quality : k.kind === "stream" ? playedLevels(measuredLevels(k, lib)) : undefined;

function borrowedLoudness(c: Copy, copies: Copy[], lib: CopyLibrary): number | undefined {
  if (byWords(c)) return undefined;
  const levels = copies.filter((k) => k.key !== c.key && !byWords(k)).map((k) => ownLevels(k, lib)).filter((l) => l?.loudness !== undefined);
  return (levels.find(hasPair) ?? levels[0])?.loudness;
}

export function levelless(copies: Copy[], lib: CopyLibrary): Copy[] {
  return copies.filter((c) => c.kind === "stream" && ownLevels(c, lib)?.loudness === undefined
    && borrowedLoudness(c, copies, lib) === undefined);
}

function fileQualityNow(c: Copy, copies: Copy[], lib: CopyLibrary): Quality | undefined {
  const t = lib.track(c.trackId);
  if (c.trackId.startsWith("local-") || t?.ownFile) return c.quality;
  const own = t && streamKey(t);
  const yt = own ? copies.find((k) => k.kind === "stream" && k.source === YOUTUBE && k.key === own) : undefined;
  const levels = levelsOf(yt?.quality);
  return c.quality ? withLevels(c.quality, levels) : levels && { estimated: true, ...levels };
}

const VERSION = "link:";

export function videoVersions(track: PlayTrack, deps: PlayDeps): { copy: Copy; link: StoredLink }[] {
  if (!deps.videoLinks) return [];
  const copies = new Set(copiesOf(track, deps.lib).map((c) => c.key));
  return deps.videoLinks(deps.lib.songOf(track))
    .filter((l) => l.source !== "file" && !copies.has(`${l.source}:${l.id}`))
    .map((l) => ({ link: l, copy: { source: l.source, id: l.id, key: `${VERSION}${l.source}:${l.id}`, kind: "stream" as const,
                                    trackId: track.id, media: "both" as const } }));
}

export function topCopy(track: PlayTrack, deps: Pick<PlayDeps, "lib" | "settings" | "streamSources" | "kept">): string | undefined {
  if (track.live === true || deps.lib.track(track.id)?.live === true) return undefined;
  return rankCopies(copiesOf(track, deps.lib), deps.settings(), deps.streamSources(), { kept: deps.kept(track.id) })[0]?.key;
}

export async function streamFor(track: PlayTrack,
                                o: { fresh?: boolean; exclude?: string[]; pick?: string; prefetch?: boolean; from?: string;
                                     fast?: boolean; upgrade?: boolean } & PlayReported,
                                deps: PlayDeps): Promise<SongStream> {
  refuseNoCopy(track);
  const station = track.live === true || deps.lib.track(track.id)?.live === true;
  if (station) deps = { ...deps, lib: { ...deps.lib, mergeOn: () => false } };
  const began = deps.now();
  const s = deps.settings();
  const exclude = new Set(o.exclude ?? []);
  const kept = deps.kept(track.id);
  const probes = new Map<string, Promise<Quality | undefined>>();
  const list = async () => {
    const listed = copiesOf(track, deps.lib);
    const offer = !o.pick || listed.some((c) => c.key === o.pick) ? undefined : o.pick.startsWith(VERSION)
      ? videoVersions(track, deps).find((v) => v.copy.key === o.pick)?.copy : pickedCopy(track, o.pick, deps.lib);
    if (offer) listed.push(offer);
    const copies = s.playFrom === "auto" ? await measured(listed, deps, probes) : listed;
    const ranked = rankCopies(copies, s, deps.streamSources(), { kept, pick: o.pick }).filter((c) => !exclude.has(c.key));
    return { copies, ranked: o.from && o.pick ? ranked.filter((c) => c.key === o.pick) : ranked };
  };
  const on = deps.lib.mergeOn();
  const songId = on ? songOfTrack(track, deps) : "";
  let { copies, ranked } = await list();
  const resolving = new Map<string, Promise<Record<string, unknown>>>();
  if (on) {
    const top = ranked[0];
    const fixed = !top || top.key === o.pick || top.key === kept;
    const sources = fixed ? [] : outranking(top, copies, s, deps.streamSources(), deps.lib);
    const budgetMs = o.prefetch ? PREFETCH_MATCH_MS : PLAY_MATCH_MS;
    let asked: Promise<void>;
    try { asked = deps.match(songId, { priority: o.prefetch ? "prefetch" : "play", sources, budgetMs }); }
    catch (e: any) {
      deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`);
      asked = Promise.resolve();
    }
    if (sources.length) {
      if (!o.prefetch) resolving.set(top.key, started(resolveCopy(top, o.fresh === true, deps)));
      await within(asked, budgetMs);
      ({ copies, ranked } = await list());
    } else asked.catch(() => {});
  }
  const title = nameOf(track, deps);
  if (!ranked.length) throw noCopyError(title, "play");
  const held = o.from && o.pick ? deps.held?.take(o.pick) : undefined;
  if (held) resolving.set(o.pick!, held);
  const guessed = !held && o.upgrade && o.from && o.pick && deps.confirm ? copies.find((c) => c.key === o.pick && c.guess) : undefined;
  if (guessed) {
    let confirmed: Promise<boolean>;
    try { confirmed = deps.confirm!(songId, guessed.key); }
    catch (e: any) { deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`); confirmed = Promise.resolve(false); }
    resolving.set(guessed.key, started(confirmed.then((ok) => ok ? resolveCopy(guessed, o.fresh === true, deps)
      : Promise.reject(new Error(`${guessed.key} is not confirmed by its sound`)))));
  }
  let upgrade: Copy | undefined;
  const quick = o.fast && !o.prefetch && !o.pick && !o.from && !startsFast(ranked[0]) ? ranked.slice(1).find(startsFast) : undefined;
  if (quick) {
    const top = ranked[0];
    const run = (c: Copy) => {
      const p = resolving.get(c.key) ?? started(resolveCopy(c, o.fresh === true, deps));
      resolving.set(c.key, p);
      return p.then((r) => r.ok !== false, () => false);
    };
    const topOk = run(top), quickOk = run(quick);
    const first = await Promise.race([topOk.then((ok) => ({ top: true, ok })), quickOk.then((ok) => ({ top: false, ok }))]);
    if (!first.top && first.ok) {
      upgrade = top;
      ranked = [quick, ...ranked.filter((c) => c !== quick)];
      deps.held?.hold(top.key, resolving.get(top.key)!);
    }
  }
  const rival = on && !upgrade && !o.pick && !o.from && deps.confirm && ranked[0].key !== kept
    ? contender(ranked[0], copies, s, deps.streamSources()) : undefined;
  if (rival) {
    let confirmed: Promise<boolean>;
    try { confirmed = started(deps.confirm!(songId, rival.key)); }
    catch (e: any) { deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`); confirmed = Promise.resolve(false); }
    if (o.prefetch) upgrade = rival;
    else if (deps.held) {
      deps.held.hold(rival.key, started(confirmed.then((ok) => ok ? resolveCopy(rival, o.fresh === true, deps)
        : Promise.reject(new Error(`${rival.key} is not confirmed by its sound`)))));
      upgrade = rival;
    }
  }
  const tried: string[] = [];
  const unplayable: { c: Copy; r: Record<string, unknown> }[] = [];
  let first: { thrown: unknown } | { answer: StreamError } | undefined;
  const fromFirst = await tryRanked();
  if (fromFirst) return fromFirst;
  if (on && songId && !o.from && !o.pick && first && "thrown" in first && ageChecked(first.thrown)) {
    const held = new Set(copies.filter((c) => c.kind === "stream").map((c) => c.source));
    const sources = deps.streamSources().filter((x) => x !== YOUTUBE && !held.has(x));
    if (sources.length) {
      deps.log(`[play] ${title}: YouTube needs an age check; looking on ${sources.join(", ")}`);
      try { await within(deps.match(songId, { priority: o.prefetch ? "prefetch" : "play", sources, budgetMs: AGE_MATCH_MS }), AGE_MATCH_MS); }
      catch (e: any) { deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`); }
      ({ copies, ranked } = await list());
      const found = await tryRanked();
      if (found) return found;
    }
  }
  if (unplayable.length) throw unconvertedError(unplayable[0].r as StreamFormat, copyName(unplayable[0].c, deps), unplayable[0].c.source, "play");
  if (first && "thrown" in first) throw first.thrown;
  return first!.answer;

  async function tryRanked(): Promise<SongStream | undefined> {
    for (let i = 0; i < ranked.length; i++) {
      if (i > 0 && deps.now() - began >= CHAIN_MS) break;
      const c = ranked[i];
      if (tried.includes(c.key) || unplayable.some((u) => u.c.key === c.key)) continue;
      let why: string;
      try {
        const r = await (resolving.get(c.key) ?? resolveCopy(c, o.fresh === true, deps, o.prefetch === true));
        if (r.ok !== false && undecodable(c, r, deps)) {
          deps.log(`[play] ${title}: ${c.key} is ${formatOf(r as StreamFormat)}, which melo cannot play`);
          const converted = await convert(c, r);
          if (converted) {
            await pairFirst(c, r);
            return played(c, converted, i, r);
          }
          unplayable.push({ c, r });
          continue;
        }
        if (r.ok !== false) {
          await pairFirst(c, r);
          return played(c, r, i);
        }
        first ??= { answer: { ...r, source: c.source } as unknown as StreamError };
        why = firstLine(r.error);
      } catch (e: any) {
        if (!first) {
          if (e && typeof e === "object") e.data = { ...(e.data && typeof e.data === "object" ? e.data : {}), source: c.source };
          first = { thrown: e };
        }
        why = firstLine(e?.message ?? e);
      }
      tried.push(c.key);
      deps.log(`[play] ${title}: ${c.key} failed: ${why}`);
    }
    return undefined;
  }

  async function convert(c: Copy, r: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    const t = transcodeFor(r as StreamFormat);
    try {
      const converted = await resolveCopy(c, o.fresh === true, deps, o.prefetch === true, t);
      if (converted.ok !== false && !undecodable(c, converted, deps)) {
        deps.log(`[play] ${title}: ${c.key} converted to ${t.codec}`);
        return converted;
      }
      deps.log(`[play] ${title}: ${c.key} was not converted`);
    } catch (e: any) {
      deps.log(`[play] ${title}: ${c.key} was not converted: ${firstLine(e?.message ?? e)}`);
    }
    return undefined;
  }

  async function pairFirst(c: Copy, r: Record<string, unknown>): Promise<void> {
    if (station || r.live === true) return;
    if (!deps.streamPair || c.kind !== "stream" || c.source === YOUTUBE || c.key.startsWith(VERSION)) return;
    const url = typeof r.url === "string" ? r.url : "";
    if (!/^(https?|file):/i.test(url) || r.headers) return;
    const stated = isQuality(r.quality) ? r.quality : statedQuality(c, deps.lib);
    if (!wantsLevel({ quality: stated }) || hasPair(playedLevels(measuredLevels(c, deps.lib)))) return;
    const duration = typeof r.duration === "number" && r.duration > 0 ? r.duration : (track.duration ?? 0) > 0 ? track.duration : undefined;
    try { await deps.streamPair(c, url, { budgetMs: o.prefetch ? PAIR_PREFETCH_MS : PAIR_PLAY_MS, duration }); }
    catch (e: any) { deps.log(`[level] ${c.key}: ${firstLine(e?.message ?? e)}`); }
  }

  function played(c: Copy, r: Record<string, unknown>, i: number, original?: Record<string, unknown>): SongStream {
    const stated = resolvedQuality(c, original ?? r, deps, copies);
    const converted = original && isQuality(r.quality) ? withMeasured(r.quality, levelsOf(stated)) : undefined;
    const quality = withBorrowedLoudness(original ? converted : stated, c, copies, deps.lib);
    const own = ownTrack(c, deps.lib);
    const rev = c.kind === "file" ? (own ? deps.fileRev(own) : undefined) : streamRev(r);
    if (rev && c.kind === "stream") deps.noteRev(c.key, rev);
    let listen = false;
    const version = c.key.startsWith(VERSION);
    const live = station || r.live === true;
    try { listen = !live && c.kind === "stream" && !version && deps.lib.mergeOn() && !deps.hasPrint(c.key); }
    catch (e: any) { deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`); }
    let reportAs = "";
    try {
      reportAs = playReport(deps.lib.track(track.id) ?? track, version ? `${c.source}:${c.id}` : c.key, {
        mergeOn: deps.lib.mergeOn, songOf: () => songId || deps.lib.songOf(track), youtubeCopyOf: (song) => youtubeCopyOf(song, deps.lib),
        youtubeCopiesOf: (song) => youtubeCopiesOf(song, deps.lib),
      }, o);
    } catch (e: any) { deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`); }
    const seconds = Number((original ?? r).duration);
    if (c.kind === "stream" && !version && !live && seconds > 0) {
      try { deps.length?.(c.key, seconds); }
      catch (e: any) { deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`); }
    }
    let offset: number | undefined;
    try { offset = !o.from ? undefined : o.from === c.key ? 0 : deps.alignment?.(o.from, c.key); }
    catch (e: any) { deps.log(`[play] ${track.id}: ${firstLine(e?.message ?? e)}`); }
    return {
      ...r, ok: true, url: String(r.url ?? ""), ...(live ? { live: true } : {}),
      copy: { key: c.key, kind: c.kind, source: c.source, id: c.id, name: copyName(c, deps), ...(rev ? { rev } : {}),
              ...(c.pageUrl && !c.privateLink ? { pageUrl: c.pageUrl } : {}) },
      ...(quality ? { quality } : {}),
      more: i < ranked.length - 1, tried,
      ...(listen ? { listen: true } : {}),
      ...(reportAs ? { reportAs } : {}),
      ...(offset !== undefined && Number.isFinite(offset) ? { offset } : {}),
      ...(upgrade && c === ranked[0] ? { upgrade: upgrade.key } : {}),
    };
  }
}

function ownVideo(t: { id: string; source?: string; youtubeId?: string }): string {
  if (t.source && t.source !== YOUTUBE) return "";
  const v = t.id.startsWith("local-") ? t.youtubeId ?? "" : t.id;
  return VIDEO_ID.test(v) ? v : "";
}

export function youtubeCopyOf(songId: string, lib: Pick<CopyLibrary, "tracksOfSong" | "matchedCopies">): string | undefined {
  const own = lib.tracksOfSong(songId).filter((t) => ownVideo(t)).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))[0];
  if (own) return ownVideo(own);
  return lib.matchedCopies(songId).find((c) => c.source === YOUTUBE && VIDEO_ID.test(c.id))?.id;
}

export function reportVideoOf(track: PlayTrack, copyKey: string,
                              d: { mergeOn(): boolean; songOf?(t: PlayTrack): string; youtubeCopyOf(songId: string): string | undefined }): string {
  const playing = copyKey.startsWith(`${YOUTUBE}:`) ? copyKey.slice(YOUTUBE.length + 1) : "";
  if (VIDEO_ID.test(playing)) return playing;
  const own = ownVideo(track);
  if (own || !d.mergeOn()) return own;
  const v = d.youtubeCopyOf(d.songOf?.(track) ?? ownSong(track.id));
  return v && VIDEO_ID.test(v) ? v : "";
}

export function youtubeCopiesOf(songId: string, lib: Pick<CopyLibrary, "tracksOfSong" | "matchedCopies">): string[] {
  return [...lib.tracksOfSong(songId).map(ownVideo).filter(Boolean),
          ...lib.matchedCopies(songId).filter((c) => c.source === YOUTUBE && VIDEO_ID.test(c.id)).map((c) => c.id)];
}

export interface PlayReported { reporting?: string; reported?: string[] }

export function playReport(track: PlayTrack, copyKey: string,
                           d: Parameters<typeof reportVideoOf>[2] & { youtubeCopiesOf(songId: string): string[] },
                           o: PlayReported = {}): string {
  const reporting = VIDEO_ID.test(o.reporting ?? "") ? o.reporting! : "";
  const heard = new Set([...(o.reported ?? []), ...(reporting ? [reporting] : [])]);
  const playing = copyKey.startsWith(`${YOUTUBE}:`) ? copyKey.slice(YOUTUBE.length + 1) : "";
  if (VIDEO_ID.test(playing) && !heard.has(playing)) return playing;
  if (reporting) {
    const own = ownVideo(track);
    const song = d.mergeOn() ? d.youtubeCopiesOf(d.songOf?.(track) ?? ownSong(track.id)) : [];
    if (reporting === own || reporting === playing || song.includes(reporting)) return reporting;
  }
  const v = reportVideoOf(track, copyKey, d);
  return heard.has(v) ? "" : v;
}

export type ShownLink = "exact" | "likely" | "user";
const SHOWN: Partial<Record<LinkKind, ShownLink>> = { key: "exact", sound: "exact", likely: "likely", user: "user" };
export function shownLink(l: SongLink | undefined | null): { link?: ShownLink; sound?: "different" } {
  if (!l || !SHOWN[l.kind]) return {};
  if (l.kind === "user" && (l.sound === "exact" || l.sound === "likely")) return { link: l.sound };
  return { link: SHOWN[l.kind], ...(l.kind === "user" && l.sound === "different" ? { sound: "different" as const } : {}) };
}

export interface CopyAbout { title?: string; artist?: string; duration?: number }
export interface CopyRow extends CopyAbout { key: string; kind: CopyKind; source: string; name: string; quality?: Quality; kept: boolean; link?: ShownLink;
                                             sound?: "different"; download?: true; why?: string[] }
export interface OfferedRow { key: string; source: string; name: string; title: string; artist?: string; duration?: number; quality?: Quality;
                              suggested?: true }
export interface VideoRow { key: string; source: string; name: string; title?: string; duration?: number }
export interface CheckingRow { source: string; name: string }

function aboutOf(o: { title?: string; artists?: string[]; channel?: string; duration?: number }): CopyAbout {
  const artist = o.artists?.filter(Boolean).join(", ") || o.channel || "";
  const duration = seconds(o.duration);
  return { ...(o.title ? { title: o.title } : {}), ...(artist ? { artist } : {}), ...(duration ? { duration } : {}) };
}

function copyAbout(c: Copy, track: PlayTrack, deps: PlayDeps, matched: () => StoredCopy[]): CopyAbout {
  if (c.kind === "file") { const t = deps.lib.track(c.id); return t ? aboutOf(t) : {}; }
  const streams = (t: LibraryTrack | undefined): t is LibraryTrack => !!t && !t.id.startsWith("local-") && streamKey(t) === c.key;
  const t = [deps.lib.track(c.trackId), deps.lib.track(c.id)].find(streams);
  if (t) return aboutOf(t);
  if (c.trackId === track.id && !deps.lib.track(track.id) && streamKey(track) === c.key) return aboutOf(track);
  const r = matched().find((m) => `${m.source}:${m.id}` === c.key);
  return r ? aboutOf(r.data) : {};
}

export async function copiesFor(track: PlayTrack, deps: PlayDeps, o: { ask?: boolean; wait?: boolean } = {})
  : Promise<{ copies: CopyRow[]; offered: OfferedRow[]; videos?: VideoRow[]; asking?: boolean; checking?: CheckingRow[]; best?: string }> {
  refuseNoCopy(track);
  const songId = deps.lib.mergeOn() && (o.ask || o.wait) ? (o.ask ? songOfTrack(track, deps) : deps.lib.songOf(track)) : "";
  if (o.wait && songId) await deps.asking?.(songId)?.catch(() => {});
  let asking = false;
  const checking: CheckingRow[] = [];
  if (o.ask && songId) {
    try {
      asking = !!deps.ask?.(songId);
      for (const source of asking ? deps.checking?.(songId) ?? [] : []) checking.push({ source, name: copyName({ source }, deps) });
    } catch (e: any) { deps.log(`[copies] ${track.id}: ${firstLine(e?.message ?? e)}`); }
  }
  const kept = deps.kept(track.id);
  const copies = await measured(foldDownloads(copiesOf(track, deps.lib), deps.lib), deps);
  const ranked = rankCopies(copies, deps.settings(), deps.streamSources(), { kept });
  const offered = deps.lib.mergeOn() ? deps.lib.offeredCopies(deps.lib.songOf(track)) : [];
  let rows: StoredCopy[] | undefined;
  const matched = () => rows ??= deps.lib.mergeOn() ? deps.lib.matchedCopies(deps.lib.songOf(track)) : [];
  const downloads = (c: Copy) => canDownload(c, deps) || (!!c.stream && canDownload(c.stream, deps));
  const best = ranked.find(downloads);
  const song = deps.lib.mergeOn() ? deps.lib.songOf(track) : undefined;
  const whyOf = (key: string) => { const w = song ? deps.lib.why?.(song, key) ?? [] : []; return w.length ? { why: w } : {}; };
  const videos: VideoRow[] = videoVersions(track, deps).map(({ copy: c, link: l }) => {
    const duration = seconds(l.data.duration);
    return { key: c.key, source: c.source, name: copyName(c, deps), ...(l.data.title ? { title: l.data.title } : {}),
             ...(duration ? { duration } : {}) };
  });
  return {
    copies: ranked.map((c) => ({
      key: c.key, kind: c.kind, source: c.source, name: copyName(c, deps), ...copyAbout(c, track, deps, matched),
      ...(c.quality ? { quality: c.quality } : {}), kept: holds(c, kept), ...shownLink(c.link),
      ...(downloads(c) ? { download: true as const } : {}), ...whyOf(c.key),
    })),
    offered: offered.map((r) => {
      const key = `${r.source}:${r.id}`;
      const quality = streamQualityOf(key, r.source, deps.lib);
      const { artist, duration } = aboutOf(r.data);
      return { key, source: r.source, name: copyName(r, deps), title: r.data.title,
               ...(artist ? { artist } : {}), ...(duration ? { duration } : {}), ...(quality ? { quality } : {}),
               ...(r.link.why === "scan" ? { suggested: true as const } : {}) };
    }),
    ...(videos.length ? { videos } : {}),
    ...(o.ask ? { asking } : {}),
    ...(o.ask ? { checking } : {}),
    ...(best ? { best: best.key } : {}),
  };
}

const canDownload = (c: Copy, deps: Pick<PlayDeps, "downloads">) => c.kind === "stream" && deps.downloads?.(c.source) === true;

export function bestDownload(track: PlayTrack, deps: PlayDeps): Copy | undefined {
  return downloadCopies(track, deps)[0];
}

export function downloadCopies(track: PlayTrack, deps: PlayDeps): Copy[] {
  refuseNoCopy(track);
  return rankCopies(copiesOf(track, deps.lib), deps.settings(), deps.streamSources(), { kept: deps.kept(track.id) })
    .filter((c) => canDownload(c, deps));
}

export function downloadFrom(track: PlayTrack, key: unknown, deps: PlayDeps): Copy | undefined {
  refuseNoCopy(track);
  if (key === "best") return bestDownload(track, deps);
  if (typeof key !== "string" || !key) return undefined;
  const c = foldDownloads(copiesOf(track, deps.lib), deps.lib).find((x) => holds(x, key));
  return c?.kind === "stream" ? c : c?.stream;
}

export interface LinkRow { key: string; source: string; name: string; url: string; kind: CopyKind }

const HTTPS = /^https:\/\//i;

export function songLinks(track: PlayTrack, deps: PlayDeps): LinkRow[] {
  refuseNoCopy(track);
  const own = track.id.startsWith("local-") ? YOUTUBE : track.source || YOUTUBE;
  const order = playOrder(deps.settings().playOrder, deps.streamSources());
  const at = (source: string) => { const i = order.indexOf(source); return i < 0 ? order.length : i; };
  return copiesOf(track, deps.lib).flatMap((c): LinkRow[] => {
    if (c.kind !== "stream") return [];
    const url = c.source === YOUTUBE ? youtubeWatchUrl(c.id)
      : c.pageUrl && !c.privateLink && HTTPS.test(c.pageUrl) ? c.pageUrl : "";
    return url ? [{ key: c.key, source: c.source, name: copyName(c, deps), url, kind: c.kind }] : [];
  }).sort((a, b) => Number(a.source !== own) - Number(b.source !== own) || at(a.source) - at(b.source));
}

export async function keepLoudness(track: PlayTrack, p: { copy?: unknown; rev?: unknown; loudness?: unknown; peak?: unknown;
                                                          whole?: unknown; seconds?: unknown },
                                   deps: PlayDeps): Promise<{ ok: boolean; written: boolean }> {
  const refused = { ok: false, written: false };
  refuseNoCopy(track);
  const got = normalizeQuality({ loudness: p.loudness, peak: p.peak });
  if (got?.loudness === undefined || got.peak === undefined || typeof p.rev !== "string" || !p.rev) return refused;
  const levels = { loudness: got.loudness, peak: got.peak };
  const estimate = p.whole === false;
  if (estimate && !(typeof p.seconds === "number" && Number.isFinite(p.seconds) && p.seconds > 0)) return refused;
  const m: Measure = estimate ? { ...levels, estimate: true, seconds: p.seconds as number } : levels;
  const c = copiesOf(track, deps.lib).find((k) => k.key === p.copy)
    ?? (typeof p.copy === "string" && p.copy ? pickedCopy(track, p.copy, deps.lib) : undefined);
  if (!c) return refused;
  if (c.kind === "file") return estimate ? { ok: true, written: false } : deps.fileLevels(c.trackId, p.rev, levels);
  if (deps.revOf(c.key) !== p.rev) return refused;
  if (!replacesLevels(m, measuredLevels(c, deps.lib))) return { ok: true, written: false };
  deps.streamLevels(c, m);
  return { ok: true, written: true };
}

export function replacesLevels(m: Measure, kept: (Levels & { estimate?: true; seconds?: number }) | undefined): boolean {
  if (kept?.loudness === undefined) return true;
  if (kept.estimate) return !m.estimate || m.seconds! > (kept.seconds ?? 0);
  return !m.estimate && Math.abs(kept.loudness - m.loudness) > 1;
}

export function keepCopy(track: PlayTrack, key: unknown,
                         deps: { lib: CopyLibrary; setKept(trackId: string, key: string | null): boolean }): { ok: boolean } {
  refuseNoCopy(track);
  if (key === "") return { ok: deps.setKept(track.id, null) };
  if (typeof key !== "string" || !copiesOf(track, deps.lib).some((c) => c.key === key)) return { ok: false };
  return { ok: deps.setKept(track.id, key) };
}

export interface SongCallDeps extends PlayDeps {
  changed(songIds: string[]): void;
  printOf(file: string): Promise<Print | "missing" | null>;
  searchSongs(query: string): Promise<SearchResult[]>;
  searchVideos?(query: string): Promise<Array<SearchResult & { videoType?: string }>>;
  catalogues(): string[];
  searchCatalogue(sourceId: string, query: string): Promise<unknown[]>;
  counted(source: string): void;
  heardDir(): string;
}

const changedSongs = (deps: SongCallDeps, ...ids: string[]) => deps.changed([...new Set(ids.filter(Boolean))]);
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
const seconds = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;

export function songLink(track: PlayTrack, raw: unknown, deps: SongCallDeps): { ok: boolean } {
  refuseNoCopy(track);
  const r = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const source = text(r.source), id = text(r.id), title = text(r.title).slice(0, MAX_TEXT);
  const pageUrl = typeof r.pageUrl === "string" && r.pageUrl.length <= MAX_TEXT && /^https:\/\//i.test(r.pageUrl) ? r.pageUrl : undefined;
  if (!source || !id || id.length > MAX_TEXT || !title || isNoCopyId(id)) return { ok: false };
  const other = deps.lib.track(id);
  const libraryCopy = !!other && other.id !== track.id && (source === "downloaded" || streamKey(other) === `${source}:${id}`);
  if (!libraryCopy && (source === YOUTUBE ? !VIDEO_ID.test(id) : !deps.streamSources().includes(source))) return { ok: false };
  if (`${source}:${id}` === streamKey(deps.lib.track(track.id) ?? track)) return { ok: false };
  const songId = songOfTrack(track, deps);
  const duration = seconds(r.duration);
  const into = deps.identity.link(songId, {
    source, copy: { source, id, ...(pageUrl && source !== YOUTUBE ? { pageUrl } : {}),
                    ...(pageUrl && source !== YOUTUBE && r.privateLink === true ? { privateLink: true } : {}),
                    media: source === YOUTUBE ? "both" : "sound" },
    side: { title, artists: strings(r.artists).slice(0, MAX_ARTISTS).map((a) => a.slice(0, MAX_TEXT)),
            ...(duration ? { duration } : {}), ...(text(r.album) ? { album: text(r.album).slice(0, MAX_TEXT) } : {}), keys: [] },
  });
  changedSongs(deps, songId, into);
  return { ok: true };
}

export function songSeparate(track: PlayTrack, copy: unknown, deps: SongCallDeps): { ok: boolean; songId: string } {
  refuseNoCopy(track);
  const songId = songOfTrack(track, deps);
  if (typeof copy !== "string" || !copy) return { ok: false, songId };
  let to: string;
  try { to = deps.identity.separate(songId, copy).songId; }
  catch (e: any) {
    deps.log(`[identity] separate ${copy}: ${firstLine(e?.message ?? e)}`);
    return { ok: false, songId };
  }
  if (to !== songId) changedSongs(deps, songId, to);
  return { ok: to !== songId, songId: to };
}

export function heardFolder(env: NodeJS.ProcessEnv = process.env): string {
  return env.XDG_RUNTIME_DIR ? join(env.XDG_RUNTIME_DIR, "melo-heard") : join(tmpdir(), `melo-heard-${process.getuid?.() ?? 0}`);
}

function privateFolder(st: Stats): boolean {
  if (!st.isDirectory() || st.isSymbolicLink()) return false;
  if (process.platform === "win32") return true;
  return st.uid === (process.getuid?.() ?? st.uid) && (st.mode & 0o777) === 0o700;
}

export function makeHeardFolder(dir: string): boolean {
  try { mkdirSync(dir, { mode: 0o700 }); } catch (e: any) { if (e?.code !== "EEXIST") return false; }
  try { return privateFolder(lstatSync(dir)); } catch { return false; }
}

async function inside(file: unknown, dir: string): Promise<string | undefined> {
  if (typeof file !== "string" || !file || !dir) return undefined;
  try {
    const [folder, plain] = await Promise.all([lstat(dir), lstat(file)]);
    if (!privateFolder(folder) || !plain.isFile()) return undefined;
    const [f, d] = await Promise.all([realpath(file), realpath(dir)]);
    return f.startsWith(d + sep) ? f : undefined;
  } catch { return undefined; }
}

export async function songHeard(track: PlayTrack | null, copy: unknown, file: unknown, deps: SongCallDeps,
                                duration?: unknown, from?: unknown): Promise<{ ok: boolean }> {
  const path = await inside(file, deps.heardDir());
  try {
    if (!track) throw new RpcError(-32602, "No track");
    refuseNoCopy(track);
    if (!path || !deps.lib.mergeOn() || typeof copy !== "string") return { ok: false };
    if (!copiesOf(track, deps.lib).some((c) => c.key === copy && c.kind === "stream")) return { ok: false };
    const songId = songOfTrack(track, deps);
    const p = await deps.printOf(path);
    if (!p || p === "missing" || !deps.lib.mergeOn()) return { ok: false };
    const length = seconds(duration), start = seconds(from);
    if (deps.identity.heard(copy, { ...p, duration: length, head: true, ...(start ? { from: start } : {}) }) !== "none") changedSongs(deps, songId, deps.lib.songOf(track));
    return { ok: true };
  } finally {
    if (path) await rm(path, { force: true }).catch(() => {});
  }
}

export interface CandidateRow {
  source: string; name: string; id: string; title: string; artists: string[]; duration: number; pageUrl?: string; privateLink?: boolean;
  album?: string;
  musicVideo?: true;
}

export async function songCandidates(track: PlayTrack, query: unknown, deps: SongCallDeps): Promise<{ rows: CandidateRow[]; readings: string[] }> {
  refuseNoCopy(track);
  const typed = text(query);
  const readings = typed ? [typed]
    : deps.identity.searchReadingsOf(track).slice(0, MAX_READINGS).map((r) => searchText({ title: r.title, artists: r.artists, keys: [] }));
  if (!readings.length) return { rows: [], readings: [] };
  const own = new Set([...copiesOf(track, deps.lib).map((c) => c.key),
                       ...(deps.videoLinks?.(deps.lib.songOf(track)) ?? []).map((l) => `${l.source}:${l.id}`)]);
  const take = (rows: CandidateRow[]) => rows.filter((r) => !own.has(`${r.source}:${r.id}`)).slice(0, CANDIDATES);
  const fromSource = async (source: string, search: (q: string) => Promise<CandidateRow[]>) => {
    try {
      for (const q of readings) {
        deps.counted(source);
        const rows = await search(q);
        if (rows.length) return take(rows);
      }
    } catch (e: any) {
      deps.log(`[candidates] ${source}: ${firstLine(e?.message ?? e)}`);
    }
    return [];
  };
  const name = (source: string) => copyName({ source }, deps);
  const youtube = fromSource(YOUTUBE, async (q) => (await deps.searchSongs(q)).filter((r) => r?.id && text(r.title)).map((r) => ({
    source: YOUTUBE, name: name(YOUTUBE), id: r.id, title: text(r.title),
    artists: r.artists?.length ? r.artists : r.channel ? [r.channel] : [], duration: seconds(r.duration),
    ...(text(r.album) ? { album: text(r.album) } : {}),
  })));
  const videos = deps.searchVideos ? fromSource(YOUTUBE, async (q) => (await deps.searchVideos!(q))
    .filter((r) => r?.id && text(r.title) && r.videoType === "OMV").map((r) => ({
      source: YOUTUBE, name: name(YOUTUBE), id: r.id, title: text(r.title),
      artists: r.artists?.length ? r.artists : r.channel ? [r.channel] : [], duration: seconds(r.duration), musicVideo: true as const,
    }))) : Promise.resolve([]);
  const catalogues = deps.catalogues().map((source) => fromSource(source, async (q) => {
    const out: CandidateRow[] = [];
    for (const raw of await deps.searchCatalogue(source, q)) {
      const r = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {};
      const id = text(r.id), title = text(r.title);
      if (!id || !title) continue;
      const artists = strings(r.artists), channel = text(r.channel);
      const pageUrl = typeof r.pageUrl === "string" && /^https:\/\//i.test(r.pageUrl) ? r.pageUrl : undefined;
      out.push({ source, name: name(source), id, title, artists: artists.length ? artists : channel ? [channel] : [],
                 duration: seconds(r.duration), ...(pageUrl ? { pageUrl } : {}), ...(text(r.album) ? { album: text(r.album) } : {}),
                 ...(pageUrl && r.privateLink === true ? { privateLink: true } : {}) });
    }
    return out;
  }));
  return { rows: (await Promise.all([youtube, videos, ...catalogues])).flat(), readings };
}
