import * as lib from "../library";
import type { TrackMetadata } from "../metadata-heuristic";
import { claimSource } from "../library-db";
import { projected } from "./migrate";
import { sourceOfCopy } from "./rank";
import { resolve, type ClaimReader } from "./resolve";
import { CLAIM_KEYS, KEY_OF, userSubject, type Claim, type ClaimField } from "./store";
import type { StoredName } from "../names/model";
import { MATCH_RULES, uploaderOnly } from "../songs/match";
import { copyAddress } from "../songs/copies";
import type { SongKeyKind, SongLink } from "../songs/model";
import { kindOf } from "../names/model";
import { filedArtists } from "../names/choose";

export interface SourceValue { id: number; value: string; via: string; copy: string; held: boolean; lang?: string }
export interface FieldFacts {
  field: ClaimField;
  shown: { value: string; origin: string } | null;
  auto: { value: string; origin: string; kind?: string } | null;
  chosen: number | null;
  custom: { id: number; value: string } | null;
  sources: Array<{ origin: string; values: SourceValue[] }>;
}
export interface NameFacts { value: string; kind: string; lang: string; langName: string; origin: string }
export interface SongFacts {
  trackId: string; songId: string;
  fields: FieldFacts[];
  names: Record<"title" | "artist" | "album", NameFacts[]>;
  keys: Array<{ kind: string; value: string; how: string; copy: string; source: string }>;
  copies: Array<{ key: string; source: string; title: string; link: string; url: string; sound?: "different"; why: string[] }>;
  pages: Array<{ origin: string; url: string }>;
}

const songOf = (t: lib.LibraryTrack) => t.songId || `song:${t.id}`;
const ownCopy = (t: lib.LibraryTrack) => `${t.source || "youtube"}:${t.id}`;
const NAME_FIELDS = new Set<ClaimField>(["title", "artist", "album"]);
const NAME_ORIGIN: Record<string, string> = { ytm: "ytmusic", mb: "musicbrainz", split: "split" };
const nameOrigin = (n: { origin: string; copy: string }) => n.origin === "source" ? sourceOfCopy(n.copy) : NAME_ORIGIN[n.origin] ?? n.origin;
const SEARCH_ONLY = new Set(["hint", "reading", "sort"]);

export function langName(tag: string): string {
  const base = tag.split("-").filter((p) => !/^[A-Z][a-z]{3}$/.test(p) && !/^(Latn|Hira|Kana|Jpan|Hans|Hant)$/i.test(p)
                                            && !/^(hepburn|pinyin|wadegile|alalc97)$/i.test(p)).join("-");
  if (!base || base === "und") return "";
  try {
    const n = new Intl.DisplayNames([base], { type: "language" }).of(base);
    return n && n !== base ? n.charAt(0).toUpperCase() + n.slice(1) : "";
  } catch { return ""; }
}

function copiesOfSong(d: NonNullable<ReturnType<typeof lib.claimsStore>>, song: string): string[] {
  const out: string[] = [];
  for (const t of lib.tracksOfSong(song)) out.push(ownCopy(t), `downloaded:${t.id}`);
  for (const c of d.copiesOfSong(song)) if (c.state === "merged") out.push(`${c.source}:${c.id}`);
  return out;
}

type Store = NonNullable<ReturnType<typeof lib.claimsStore>>;
interface Word { field: ClaimField; value: string; origin: string; copy: string; lang: string }

function copyWords(d: Store, song: string): Word[] {
  const out: Word[] = [];
  const names = d.namesOf(song).filter((n) => !SEARCH_ONLY.has(n.role) && n.origin !== "generated" && n.origin !== "user");
  const said = (copy: string, field: ClaimField) => out.some((w) => w.copy === copy && w.field === field && w.origin === sourceOfCopy(copy));
  const own = lib.tracksOfSong(song).map((t) => ownCopy(t));
  const merged = d.copiesOfSong(song).filter((c) => c.state === "merged");
  const uploaders = new Set(merged.filter((c) => uploaderOnly({ ...c.data, keys: [] })).map((c) => `${c.source}:${c.id}`));
  for (const n of names) if (!(n.field === "artist" && uploaders.has(n.copy))) out.push({ field: n.field, value: n.value, origin: nameOrigin(n), copy: n.copy || own[0] || "", lang: n.lang });
  const raw = (copy: string, field: ClaimField, value: unknown) => {
    const v = typeof value === "string" ? value.trim() : typeof value === "number" && value > 0 ? String(value) : "";
    if (v && (!NAME_FIELDS.has(field) || !said(copy, field))) out.push({ field, value: v, origin: sourceOfCopy(copy), copy, lang: "" });
  };
  for (const t of lib.tracksOfSong(song)) {
    const copy = ownCopy(t), x = t as lib.LibraryTrack & { album?: string; year?: number; genre?: string };
    raw(copy, "title", t.title);
    if (!t.id.startsWith("local-")) raw(copy, "artist", t.artists?.length ? t.artists.join(", ") : t.channel);
    raw(copy, "album", x.album);
    raw(copy, "year", x.year);
    raw(copy, "genre", x.genre);
    if (t.thumbnail && !t.thumbnail.startsWith("file:")) raw(copy, "art", t.thumbnail);
  }
  for (const c of merged) {
    const copy = `${c.source}:${c.id}`, x = c.data as typeof c.data & { year?: number; genre?: string };
    raw(copy, "title", x.title);
    if (!uploaders.has(copy)) raw(copy, "artist", x.artists?.length ? x.artists.join(", ") : x.channel);
    raw(copy, "album", x.album);
    raw(copy, "year", x.year);
    raw(copy, "genre", x.genre);
    if (x.thumbnail) raw(copy, "art", x.thumbnail);
  }
  return out;
}

function keepCopyWords(d: Store, song: string, copies: string[]): void {
  const words = copyWords(d, song);
  if (!words.length) return;
  const have = new Map<ClaimField, Set<string>>();
  for (const [, field] of CLAIM_KEYS)
    have.set(field, new Set(d.claimsOf(copies, field).map((c) => `${c.origin}\n${c.copy}\n${c.value}`)));
  const fresh = words.filter((w) => !have.get(w.field)?.has(`${w.origin}\n${w.copy}\n${w.value}`));
  if (!fresh.length) return;
  d.tx(() => {
    for (const w of fresh)
      d.putClaim({ subject: song, field: w.field, value: w.value, lang: w.lang, origin: w.origin, copy: w.copy, via: "kept",
                   score: 1, rules: MATCH_RULES, at: 0 });
  });
}

export function songFacts(trackId: string): SongFacts | null {
  const d = lib.claimsStore(), t = lib.trackById(trackId);
  if (!d || !t) return null;
  const song = songOf(t), copies = copiesOfSong(d, song);
  keepCopyWords(d, song, copies);
  const r = lib.claimReader(d), p = { ...projected(t), songCopies: copies }, row = lib.shownNamesOf(t), autoNames = lib.autoNamesOf(t);
  const fields: FieldFacts[] = CLAIM_KEYS.map(([, field]) => {
    const subject = userSubject(field, song, t.id), picked = d.chosen(subject, field);
    const bySource = new Map<string, SourceValue[]>();
    for (const c of d.claimsOf(copies, field)) {
      if (!c.value) continue;
      const list = bySource.get(c.origin) ?? [];
      if (!list.some((x) => x.value === c.value))
        list.push({ id: c.id!, value: c.value, via: c.via, copy: c.copy, held: c.via === "held" || c.via === "kept",
                    ...(c.lang ? { lang: c.lang } : {}) });
      bySource.set(c.origin, list);
    }
    const file = field === "art" ? lib.artFiles(t).custom : "";
    const art = field === "art" ? lib.artOf(t) : undefined;
    const shown = field === "art" ? (art ? { value: art.value, origin: art.origin } : null) : shownOf(t, field, picked, r, p, row);
    const order = (o: string) => o === shown?.origin ? 0 : o === sourceOfCopy(ownCopy(t)) ? 1 : 2;
    return {
      field,
      shown,
      auto: autoOf(t, field, r, p, autoNames),
      chosen: picked?.id ?? null,
      custom: file ? { id: 0, value: file } : picked && picked.origin === "user" && picked.value ? { id: picked.id!, value: picked.value } : null,
      sources: [...bySource].map(([origin, values]) => ({ origin, values })).sort((a, b) => order(a.origin) - order(b.origin)),
    };
  });
  const stored = d.namesOf(song), all = filedArtists(stored);
  const names = { title: [] as NameFacts[], artist: [] as NameFacts[], album: [] as NameFacts[] };
  all.forEach((n, i) => {
    if (SEARCH_ONLY.has(n.role) || n.copy.startsWith("picked:")) return;
    const list = names[n.field];
    if (!list.some((x) => x.value === n.value && x.origin === n.origin))
      list.push({ value: n.value, kind: n !== stored[i] ? "romanization" : kindOf(n, all), lang: n.lang, langName: langName(n.lang),
                  origin: nameOrigin(n) });
  });
  const keys = d.keyClaimsOfSong(song).map((k) => ({ kind: k.kind, value: k.value, how: k.how, copy: k.copy,
                                                      source: claimSource(k.how, k.copy || song) }));
  const link = (l: SongLink | null | undefined) => ({
    link: l?.kind === "user" && (l.sound === "exact" || l.sound === "likely") ? l.sound : l?.kind ?? "own",
    ...(l?.kind === "user" && l.sound === "different" ? { sound: "different" as const } : {}) });
  const rows = [...lib.tracksOfSong(song).map((x) => ({ key: ownCopy(x), source: x.source || "youtube", title: x.title,
                  url: copyAddress(x.source || "youtube", x.id, x.pageUrl, x.id.startsWith("local-") ? lib.localFileOf(x) : undefined),
                  ...link(x.songLink) })),
                ...d.copiesOfSong(song).filter((c) => c.state === "merged")
                  .map((c) => ({ key: `${c.source}:${c.id}`, source: c.source, title: c.data.title ?? "",
                                 url: copyAddress(c.source, c.id, c.data.pageUrl), ...link(c.link) }))];
  const copiesOut = rows.map((c) => ({ ...c, why: (d.evidenceOf(song, c.key)?.facts ?? []).map((f) => `${f.field} ${f.level}`) }));
  return { trackId: t.id, songId: song, fields, names, keys, copies: copiesOut, pages: d.sourcePagesOf(copies) };
}

function shownOf(t: lib.LibraryTrack, field: ClaimField, picked: Claim | undefined, r: ClaimReader,
                 p: ReturnType<typeof projected>, row: ReturnType<typeof lib.shownNamesOf>): FieldFacts["shown"] {
  if (picked && picked.value) return { value: picked.value, origin: picked.origin };
  const own = sourceOfCopy(ownCopy(t));
  if (NAME_FIELDS.has(field)) {
    const f = field as "title" | "artist" | "album", value = row.shown[f], from = row.from[f];
    if (value) {
      if (from) return { value, origin: from.origin === "user" ? "user" : nameOrigin(from) };
      const tag = resolve(p, field, r);
      return { value, origin: tag && tag.value === value ? tag.origin : own };
    }
  }
  const c = resolve(p, field, r);
  if (c && c.value) return { value: c.value, origin: c.origin };
  const x = t as lib.LibraryTrack & { album?: string };
  if (field === "album" && x.album) return { value: x.album, origin: own };
  if (field === "length" && t.duration > 0) return { value: String(t.duration), origin: own };
  return null;
}

function autoOf(t: lib.LibraryTrack, field: ClaimField, r: ClaimReader, p: ReturnType<typeof projected>,
                names: ReturnType<typeof lib.autoNamesOf>): FieldFacts["auto"] {
  const own = sourceOfCopy(ownCopy(t));
  if (field === "art") {
    const a = lib.artOf(t, undefined, false);
    return a ? { value: a.value, origin: a.origin } : null;
  }
  if (NAME_FIELDS.has(field)) {
    const n = names[field as "title" | "artist" | "album"];
    const from = n?.name ?? (n?.origin ? { origin: n.origin, copy: ownCopy(t) } : undefined);
    if (n && from) return { value: n.value, origin: nameOrigin(from), ...(n.entry ? { kind: n.entry } : {}) };
  }
  const c = resolve(p, field, { ...r, chosen: () => undefined });
  if (c && c.value) return { value: c.value, origin: c.origin };
  const x = t as lib.LibraryTrack & { album?: string };
  const word = field === "title" ? t.title : field === "artist" && !t.id.startsWith("local-") ? t.channel
    : field === "album" ? x.album : field === "length" && t.duration > 0 ? String(t.duration) : "";
  return word ? { value: word, origin: own } : null;
}

export function chooseClaim(trackId: string, field: ClaimField, claimId: number | null): boolean {
  const d = lib.claimsStore(), t = lib.trackById(trackId);
  if (!d || !t) return false;
  const song = songOf(t), subject = userSubject(field, song, t.id);
  if (claimId === null) d.unchoose(subject, field);
  else {
    if (!d.claimById(claimId)) return false;
    d.choose(subject, field, claimId, Date.now());
  }
  if (field === "art") lib.dropCustomArt(t.id);
  lib.reprojectSong(song);
  if (NAME_FIELDS.has(field)) {
    const c = claimId === null ? undefined : d.claimById(claimId);
    lib.pinName(song, field as "title" | "artist" | "album", c && c.origin !== "user" ? c.value : null);
  }
  return true;
}

export function claimCustom(trackId: string, field: ClaimField, value: string): boolean {
  const t = lib.trackById(trackId), key = KEY_OF.get(field);
  if (!t || !key || !lib.claimsStore()) return false;
  const v = field === "year" || field === "track" || field === "disc" ? Number(value) : value;
  if (typeof v === "number" && !Number.isFinite(v)) return false;
  if (NAME_FIELDS.has(field)) lib.pinName(songOf(t), field as "title" | "artist" | "album", null);
  if (field === "art") lib.dropCustomArt(t.id);
  lib.updateTrackMetadata(trackId, { source: "manual", [key]: v });
  lib.reprojectSong(songOf(t));
  return true;
}

export function unclaimCustom(trackId: string, field: ClaimField): boolean {
  const d = lib.claimsStore(), t = lib.trackById(trackId);
  if (!d || !t) return false;
  const song = songOf(t), subject = userSubject(field, song, t.id), picked = d.chosen(subject, field);
  if (picked?.origin === "user") { d.unchoose(subject, field); d.dropClaim(picked.id!); }
  if (field === "art") lib.dropCustomArt(t.id);
  if (NAME_FIELDS.has(field)) lib.dropCustomName(song, field as "title" | "artist" | "album");
  lib.reprojectSong(song);
  return true;
}

export function dropSongKey(trackId: string, kind: string, value: string): boolean {
  const d = lib.claimsStore(), t = lib.trackById(trackId);
  if (!d || !t || !["isrc", "mbid", "acoustid"].includes(kind)) return false;
  d.dropKey({ kind: kind as SongKeyKind, value }, songOf(t));
  return true;
}

export interface SoundLookup { hit: TrackMetadata | null; error?: string }

export interface LookupAnswer { hits: TrackMetadata[]; error?: string; soundError?: string }

export async function lookupSong(trackId: string, ask: (t: lib.LibraryTrack) => Promise<LookupAnswer>): Promise<{ ok: boolean; found: boolean; error?: string }> {
  const t = lib.trackById(trackId);
  if (!t || !lib.claimsStore()) return { ok: false, found: false };
  const r = await lib.whileAsked(() => ask(t)).catch((e): LookupAnswer => ({ hits: [], error: String((e as Error)?.message ?? e) }));
  for (const hit of r.hits) lib.applyLookup(trackId, hit);
  if (r.hits.length) lib.reprojectSong(songOf(t));
  lib.showLookedUp();
  const found = r.hits.length > 0;
  if (!found && r.error && !r.soundError) return { ok: false, found: false, error: r.error };
  return { ok: true, found, ...(r.soundError ? { error: r.soundError } : {}) };
}
