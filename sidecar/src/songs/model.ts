import { publicUrl } from "./urls";
import { checkQuality } from "./quality";

export const NOCOPY_PREFIX = "nocopy:";
export const isNoCopyId = (id: unknown): boolean => typeof id === "string" && id.startsWith(NOCOPY_PREFIX);

import type { SongKey, SongKeyKind } from "./keys";
export { trustedHow, type KeyHow, type SongKey, type SongKeyKind, type StoredKey } from "./keys";

export const DEEZER = "deezer";

export type LinkKind = "own" | "key" | "sound" | "likely" | "user";
export type LinkedSound = "exact" | "likely" | "different";
export interface SongLink { kind: LinkKind; why: string; at: number; sound?: LinkedSound }

export type Media = "sound" | "picture" | "both";
export interface CopyRef { source: string; id: string; pageUrl?: string; privateLink?: boolean; media: Media; thumbnail?: string;
                          quality?: Quality }

export interface Segment { from: number; to: number; videoAt: number; user?: true; score?: number }

export type LinkState = "linked" | "unmatched" | "tooLong";

export interface LinkData {
  how: "isrc" | "likely" | "user" | "counterpart" | "file"; state: LinkState;
  title?: string; duration?: number; at: number; reanchor?: string;
  unmatchedFrom?: number;
  mapper?: number;
  delay?: number;
  triedOver?: string[];
  height?: number;
  page?: string;
}

export interface StoredLink { songId: string; source: string; id: string; map: Segment[]; data: LinkData }

export interface Quality {
  codec?: string; bitrate?: number; sampleRate?: number; lossless?: boolean; estimated: boolean;
  channels?: number; bitDepth?: number; lossyBest?: boolean;
  loudness?: number;
  peak?: number;
  albumLoudness?: number; albumPeak?: number;
  guess?: boolean;
  height?: number;
}
export interface SourceQualities { typical?: Quality; streams: Quality[] }

export type { Recording } from "./match";
export type RecordingNames = { title: string; artists?: string[]; duration?: number; aliases?: string[]; artistAliases?: string[][] };
export interface Aka { title: string; artists?: string[] }
export const MAX_AKA = 12;

export interface SongDescription {
  title: string;
  artists: string[];
  uploader?: string;
  album?: string;
  duration?: number;
  thumbnail?: string;
  keys: SongKey[];
  copy?: CopyRef;
  aka?: Aka[];
  artistsMayBeUploaders?: true;
  keysByUploader?: true;
  artistIds?: string[];
}

export const MAX_ROWS = 100;

const MAX_TEXT = 500;
const MAX_ARTISTS = 50;
const MAX_ID = 256;
export const MAX_URL = 2048;

const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function record(raw: unknown): Record<string, unknown> | null {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
}
function text(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim().slice(0, MAX_TEXT);
  return s || undefined;
}
function positive(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}
function httpsUrl(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > MAX_URL) return undefined;
  try { const u = new URL(v); return u.protocol === "https:" ? u.href : undefined; }
  catch { return undefined; }
}

export function keysOf(r: Record<string, unknown>): SongKey[] {
  const keys: SongKey[] = [];
  const isrc = typeof r.isrc === "string" ? r.isrc.replace(/-/g, "").toUpperCase() : "";
  if (ISRC.test(isrc)) keys.push({ kind: "isrc", value: isrc });
  for (const kind of ["mbid", "acoustid"] as const) {
    const v = typeof r[kind] === "string" ? (r[kind] as string).toLowerCase() : "";
    if (UUID.test(v)) keys.push({ kind, value: v });
  }
  return keys;
}

export interface Credit { name: string; owner: string; mbid?: string }

export function creditsOf(raw: unknown, source: string | null): Credit[] {
  if (!Array.isArray(raw)) return [];
  const out: Credit[] = [];
  for (const a of raw) {
    if (out.length >= MAX_ARTISTS) break;
    if (typeof a === "string") { const name = text(a); if (name) out.push({ name, owner: "" }); continue; }
    const r = record(a), name = r && text(r.name);
    if (!r || !name) continue;
    const id = source && typeof r.id === "string" && r.id && r.id.length <= MAX_ID ? r.id : "";
    const mbid = typeof r.mbid === "string" && UUID.test(r.mbid.toLowerCase()) ? r.mbid.toLowerCase() : "";
    out.push({ name, owner: id ? `artist:${source}:${id}` : mbid ? `artist:mb:${mbid}` : "", ...(mbid ? { mbid } : {}) });
  }
  return out;
}

export function ownersOf(credits: Credit[]): string[] | undefined {
  return credits.some((c) => c.owner) ? credits.map((c) => c.owner) : undefined;
}

function artistsOf(r: Record<string, unknown>): string[] {
  return creditsOf(r.artists, null).map((c) => c.name);
}

export async function normalizeCopy(raw: unknown, sourceId: string): Promise<CopyRef | null> {
  const r = record(raw);
  if (!r || typeof r.id !== "string" || !r.id || r.id.length > MAX_ID) return null;
  const page = httpsUrl(r.pageUrl);
  const quality = listedQuality(r.quality);
  return {
    source: sourceId,
    id: r.id,
    ...(page && await publicUrl(page) ? { pageUrl: page } : {}),
    ...(r.privateLink === true ? { privateLink: true } : {}),
    media: r.video === true ? "both" : "sound",
    ...(quality ? { quality } : {}),
  };
}

export interface IdentityName { field: "title" | "artist" | "album"; value: string; lang?: string; kind?: "original" | "translation" | "romanization" | "alias" }
export interface IdentityCredit { name: string; owner: string; featured?: true; names: IdentityName[] }
export interface Identity { keys: SongKey[]; title?: string; artists?: string[]; album?: string; credit?: string;
                            credits?: IdentityCredit[]; names?: IdentityName[]; year?: number; duration?: number; byCopy?: true;
                            url?: string }

const NAME_FIELDS = new Set(["title", "artist", "album"]);
const NAME_KINDS = new Set(["original", "translation", "romanization", "alias"]);
const MAX_NAMES = 50;
const LANG_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;
const PAGE_URL = /^https?:\/\/[^\s/]+\.[^\s]{2,500}$/;

function namesOf(raw: unknown, field?: IdentityName["field"]): IdentityName[] {
  const out: IdentityName[] = [];
  for (const n of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_NAMES) break;
    const r = record(n), value = r && text(r.value), f = field ?? r?.field;
    if (!r || !value || typeof f !== "string" || !NAME_FIELDS.has(f)) continue;
    const lang = typeof r.lang === "string" && LANG_TAG.test(r.lang) ? r.lang : undefined;
    const kind = typeof r.kind === "string" && NAME_KINDS.has(r.kind) ? r.kind as IdentityName["kind"] : undefined;
    out.push({ field: f as IdentityName["field"], value, ...(lang ? { lang } : {}), ...(kind ? { kind } : {}) });
  }
  return out;
}

export function creditLine(credits: Array<{ name: string; featured?: true }>): string {
  const lead = credits.filter((c) => !c.featured).map((c) => c.name), feat = credits.filter((c) => c.featured).map((c) => c.name);
  return [lead.join(", "), feat.length ? `feat. ${feat.join(", ")}` : ""].filter(Boolean).join(" ");
}

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const sameArtist = (a: IdentityCredit, b: IdentityCredit) => (!!a.owner && a.owner === b.owner) || (!!fold(a.name) && fold(a.name) === fold(b.name));

export function normalizeIdentity(raw: unknown, source: string | null = null): Identity | null {
  const r = record(raw);
  if (!r) return null;
  const keys = keysOf(r), title = text(r.title), artists = artistsOf(r).filter((a, i, all) => all.findIndex((b) => fold(b) === fold(a)) === i), album = text(r.album);
  if (!keys.length && !title && !artists.length && !album) return null;
  const list = Array.isArray(r.artists) ? r.artists : [];
  const credits: IdentityCredit[] = list.flatMap((a) => {
    const c = creditsOf([a], source)[0], row = record(a);
    return c ? [{ name: c.name, owner: c.owner, ...(row?.featured === true ? { featured: true as const } : {}), names: namesOf(row?.names, "artist") }] : [];
  }).slice(0, MAX_ARTISTS).filter((c, i, all) => !all.some((d, j) => d !== c && sameArtist(c, d) && (c.featured && !d.featured || j < i && !d.featured === !c.featured)));
  const names = namesOf(r.names), year = positive(r.year), duration = positive(r.duration);
  const url = typeof r.url === "string" && r.url.length <= 500 && PAGE_URL.test(r.url) ? r.url : "";
  const featured = credits.some((c) => c.featured);
  return { keys, ...(title ? { title } : {}), ...(artists.length ? { artists } : {}), ...(album ? { album } : {}),
           ...(featured ? { credit: creditLine(credits) } : {}),
           ...(credits.some((c) => c.featured || c.owner || c.names.length) ? { credits } : {}),
           ...(names.length ? { names } : {}),
           ...(year && Number.isInteger(year) && year >= 1000 && year <= 9999 ? { year } : {}),
           ...(duration ? { duration } : {}), ...(r.byCopy === true ? { byCopy: true as const } : {}),
           ...(url ? { url } : {}) };
}

export async function normalizeDescription(raw: unknown, sourceId: string | null,
                                           pictureAllowed?: (url: string) => Promise<boolean>,
                                           creditSource: string | null = sourceId): Promise<SongDescription | null> {
  const r = record(raw);
  if (!r) return null;
  const title = text(r.title);
  if (!title) return null;

  let copy: CopyRef | undefined;
  if (sourceId !== null) {
    copy = await normalizeCopy(r, sourceId) ?? undefined;
    if (!copy) return null;
  }

  const credits = creditsOf(r.artists, creditSource);
  const artists = credits.map((c) => c.name), artistIds = ownersOf(credits);
  const album = text(r.album);
  const duration = positive(r.duration);
  const thumbnail = typeof r.thumbnail === "string" && r.thumbnail.length <= MAX_URL
    && (pictureAllowed ? await pictureAllowed(r.thumbnail) : httpsUrl(r.thumbnail) !== undefined)
    ? new URL(r.thumbnail).href : undefined;
  return {
    title,
    artists,
    ...(album ? { album } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(thumbnail ? { thumbnail } : {}),
    keys: keysOf(r),
    ...(copy ? { copy } : {}),
    ...(artistIds ? { artistIds } : {}),
  };
}

type LevelField = "loudness" | "peak" | "albumLoudness" | "albumPeak";
const integerIn = (lo: number, hi: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const finiteIn = (lo: number, hi: number, open = false) => (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && (open ? v > lo : v >= lo) && v <= hi;
const LEVEL_FIELDS: [LevelField, (v: unknown) => boolean][] = [
  ["loudness", finiteIn(-70, 0)], ["peak", finiteIn(0, 4, true)],
  ["albumLoudness", finiteIn(-70, 0)], ["albumPeak", finiteIn(0, 4, true)],
];

const QUALITY_FIELDS = Object.keys({
  codec: 1, bitrate: 1, sampleRate: 1, lossless: 1, estimated: 1,
  channels: 1, bitDepth: 1, lossyBest: 1, loudness: 1, peak: 1, albumLoudness: 1, albumPeak: 1, guess: 1, height: 1,
} satisfies Record<keyof Quality, 1>) as (keyof Quality)[];

export function sameQuality(a: Quality, b: Quality): boolean {
  return QUALITY_FIELDS.every((k) => a[k] === b[k]);
}

export type Levels = Pick<Quality, "loudness" | "peak">;
export type Measure = Required<Levels> & { estimate?: true; seconds?: number };

export function levelsOf(q: Levels | undefined): Levels | undefined {
  if (!q || (q.loudness === undefined && q.peak === undefined)) return undefined;
  return { ...(q.loudness !== undefined ? { loudness: q.loudness } : {}), ...(q.peak !== undefined ? { peak: q.peak } : {}) };
}

export function withLevels(q: Quality, levels: Levels | undefined): Quality {
  return levelsOf(q) || !levels ? q : { ...q, ...levelsOf(levels) };
}

export const hasPair = (q: Levels | undefined): boolean => q?.loudness !== undefined && q.peak !== undefined;

export const LOUDEST_TARGET_LUFS = -11;

export function wantsLevel(c: { quality?: Quality }): boolean {
  const q = c.quality;
  if (hasPair(q)) return false;
  return !(q?.loudness !== undefined && q.loudness >= LOUDEST_TARGET_LUFS);
}

export function withStreamMeasure(q: Quality, measured: Levels | undefined): Quality {
  return hasPair(measured) ? { ...q, loudness: measured!.loudness, peak: measured!.peak } : withLevels(q, measured);
}

export function withMeasured(q: Quality, measured: Levels | undefined): Quality {
  if (hasPair(q) || !hasPair(measured)) return withLevels(q, measured);
  return { ...q, loudness: measured!.loudness, peak: measured!.peak };
}

export function normalizeQuality(raw: unknown, o: { levels?: boolean } = {}): Quality | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const kept: Partial<Quality> = {};
  if (integerIn(1, 32)(r.channels)) kept.channels = r.channels as number;
  if (integerIn(1, 8640)(r.height)) kept.height = r.height as number;
  if (o.levels !== false) for (const [k, ok] of LEVEL_FIELDS) if (ok(r[k])) kept[k] = r[k] as number;
  return { ...checkQuality(r).fields, ...kept, estimated: r.estimated !== false };
}

export function listedQuality(raw: unknown): Quality | undefined {
  const q = normalizeQuality(raw);
  return q && (q.codec !== undefined || q.bitrate !== undefined || q.sampleRate !== undefined || q.lossless !== undefined)
    ? q : undefined;
}
