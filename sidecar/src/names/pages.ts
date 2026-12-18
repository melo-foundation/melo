import type { NameEntry, NamesReach } from "../settings";
import type { ReadItem, Reading } from "../readings/other";
import { hanLanguage, readLangOf } from "../readings/readings";
import { pickReal, usesGenerated } from "./choose";
import { fold, kindOf, langOf, scriptLanguage, scriptOf, type NameField, type StoredName } from "./model";
import type { NamesSettings } from "./library-names";
import { cleanChannelAsArtist, stripTags, suggestMetadata } from "../metadata-heuristic";

export const NAMES_PAGE = "names:ytm-page";
const ASKED_MAX = 50;
const ASKED_MS = 600_000;

export interface TrackRow {
  id?: string; videoId?: string; kind?: string; isPlaylist?: boolean; isChannel?: boolean; source?: string;
  title?: string; channel?: string; album?: string;
  shownTitle?: string; shownArtist?: string; shownAlbum?: string;
}
export type PageKind = "search" | "home" | "radio" | "account" | "channel";
export interface Page { kind: PageKind; lang?: string; key?: string; again?: (hl: string) => Promise<TrackRow[]> }
export interface ShownChange { id: string; shownTitle: string; shownArtist: string }
export interface PagesDeps {
  settings(): NamesSettings & { reach: NamesReach };
  library(row: TrackRow, id: string): { title: string; artist: string; album: string } | undefined;
  readings: { read(items: ReadItem[]): Promise<Array<Reading | null> | undefined> };
  asked: Map<string, { at: number; rows: Promise<TrackRow[]> }>;
  now(): number;
  slot(): Promise<void>;
  count(what: string): void;
  log(m: string): void;
  open?: OpenPages;
}

const primary = (tag: string) => tag.split(/[-_]/)[0].toLowerCase();

export function rowId(r: TrackRow): string {
  if (r.isPlaylist === true || r.isChannel === true) return "";
  if (typeof r.kind === "string") return r.kind === "song" && typeof r.videoId === "string" ? r.videoId : "";
  return typeof r.id === "string" ? r.id : "";
}

const artistOf = (r: TrackRow) => typeof r.channel === "string" ? r.channel : "";
const titleOf = (r: TrackRow) => typeof r.title === "string" ? r.title : "";
const shownTitle = (r: TrackRow) => r.shownTitle || titleOf(r);
const shownArtist = (r: TrackRow) => r.shownArtist || artistOf(r);

export function pickPair(original: string, app: string, field: NameField, s: NamesSettings): string {
  const names: StoredName[] = [];
  if (original) names.push({ field, value: original, lang: langOf(original), origin: "ytm", role: "original", copy: "", at: 0 });
  if (app && app !== original) {
    const n: StoredName = { field, value: app, lang: s.appLang, origin: "ytm", role: "", copy: "", at: 0 };
    if (field !== "artist" && kindOf(n, names) === "translation") n.role = "translation";
    names.push(n);
  }
  return pickReal(names, field, s.list, s.appLang)?.value || original || app;
}

export function shownRows<T extends TrackRow>(rows: T[], page: Page, d: PagesDeps): { rows: T[]; later?: Promise<ShownChange[]> } {
  const s = d.settings();
  const others: T[] = [];
  const out = rows.map((r) => {
    const id = r && typeof r === "object" ? rowId(r) : "";
    if (!id) return r;
    const lib = d.library(r, id);
    if (!lib) { others.push(r); return r; }
    return { ...r, shownTitle: lib.title, shownArtist: lib.artist, ...(lib.album ? { shownAlbum: lib.album } : {}) };
  });
  if (s.reach === "library" || !others.length) return { rows: out };
  const fetched = s.reach === "fetched" ? askAgain(others, page, s, d) : undefined;
  const generated = usesGenerated(s.list);
  if (!fetched && !generated) return { rows: out };
  const later = (async () => {
    const changes = new Map<string, ShownChange>();
    for (const c of await fetched ?? []) changes.set(c.id, c);
    if (generated) for (const c of await readRows(others, changes, d)) changes.set(c.id, c);
    return [...changes.values()];
  })().catch((e) => { d.log(`[names] ${page.kind} page: ${String((e as Error)?.message ?? e)}`); return [] as ShownChange[]; });
  return { rows: out, later };
}

export function pageLanguage(rows: TrackRow[]): string | undefined {
  const count = new Map<string, number>();
  for (const r of rows) {
    const lang = scriptLanguage(`${titleOf(r)} ${artistOf(r)}`);
    if (lang) count.set(lang, (count.get(lang) ?? 0) + 1);
  }
  let best: string | undefined, n = 0;
  for (const [lang, k] of count) if (k > n) { best = lang; n = k; }
  return best && 2 * n >= rows.length ? best : undefined;
}

function askAgain(rows: TrackRow[], page: Page, s: NamesSettings, d: PagesDeps): Promise<ShownChange[]> | undefined {
  if (!page.again || !page.key) return undefined;
  const asked = page.lang || s.appLang;
  const original = pageLanguage(rows);
  const at = (e: NameEntry) => s.list.indexOf(e);
  const hl = original && primary(original) !== primary(asked) && at("original") < at("app") ? original
    : !original && s.list[0] === "app" && primary(asked) !== primary(s.appLang) ? s.appLang : "";
  if (!hl) return undefined;
  const key = `${page.key}\n${hl}`, kept = d.asked.get(key);
  let answer: Promise<TrackRow[]>;
  if (kept && d.now() - kept.at < ASKED_MS) answer = kept.rows;
  else {
    const again = page.again;
    answer = (async () => { await d.slot(); d.count(NAMES_PAGE); return again(hl); })();
    d.asked.delete(key);
    d.asked.set(key, { at: d.now(), rows: answer.catch(() => []) });
    while (d.asked.size > ASKED_MAX) d.asked.delete(d.asked.keys().next().value!);
  }
  return (async () => {
    const by = new Map<string, TrackRow>();
    for (const r of await answer) { const id = rowId(r); if (id) by.set(id, r); }
    const out: ShownChange[] = [];
    for (const r of rows) {
      const o = by.get(rowId(r));
      if (!o) continue;
      const [origT, appT, origA, appA] = hl === original
        ? [titleOf(o), titleOf(r), artistOf(o), artistOf(r)] : [titleOf(r), titleOf(o), artistOf(r), artistOf(o)];
      const title = pickPair(origT, appT, "title", s) || shownTitle(r), artist = pickPair(origA, appA, "artist", s) || shownArtist(r);
      if (title !== shownTitle(r) || artist !== shownArtist(r)) out.push({ id: rowId(r), shownTitle: title, shownArtist: artist });
    }
    return out;
  })();
}

export function readableTitle(title: string, channel: string): string {
  const m = suggestMetadata(title, channel, channel), clean = m.cleanTitle?.trim();
  if (!clean || clean === title) return title;
  const own = !m.artist || [channel, cleanChannelAsArtist(channel), ...channel.split(/[/&×,]/)].some((c) => fold(c) === fold(m.artist!));
  return own || stripTags(title) !== title ? clean : title;
}

async function readRows(rows: TrackRow[], changes: Map<string, ShownChange>, d: PagesDeps): Promise<ShownChange[]> {
  const items: ReadItem[] = [], at: Array<{ id: string; field: "title" | "artist"; row: TrackRow }> = [];
  for (const r of rows) {
    const id = rowId(r), c = changes.get(id);
    const artist = c?.shownArtist ?? shownArtist(r);
    const title = c?.shownTitle ?? readableTitle(shownTitle(r), artistOf(r));
    const named = (field: NameField, value: string): StoredName =>
      ({ field, value, lang: langOf(value), origin: "source", role: "", copy: "", at: 0 });
    const han = hanLanguage({ names: [named("title", title)], artistNames: [named("artist", artist)], channel: artistOf(r) });
    for (const [field, text] of [["title", title], ["artist", artist]] as const) {
      if (scriptOf(text) === "Latn") continue;
      const lang = readLangOf(text, han);
      if (!lang) continue;
      items.push({ text, lang });
      at.push({ id, field, row: r });
    }
  }
  if (!items.length) return [];
  const read = await d.readings.read(items);
  if (!read) return [];
  const out = new Map<string, ShownChange>();
  read.forEach((r, i) => {
    if (!r?.latin) return;
    const { id, field, row } = at[i];
    const c = out.get(id) ?? changes.get(id) ?? { id, shownTitle: shownTitle(row), shownArtist: shownArtist(row) };
    out.set(id, field === "title" ? { ...c, shownTitle: r.latin } : { ...c, shownArtist: r.latin });
  });
  return [...out.values()];
}

const OPEN_MAX = 400;

export class OpenPages {
  private by = new Map<PageKind, Map<string, { row: TrackRow; page: Page }>>();
  private gen = 0;

  seen(page: Page, rows: TrackRow[]): void {
    if (page.kind === "radio") return;
    let m = this.by.get(page.kind);
    if (!m) this.by.set(page.kind, m = new Map());
    for (const row of rows) {
      const id = rowId(row);
      if (!id) continue;
      m.delete(id);
      m.set(id, { row, page });
    }
    while (m.size > OPEN_MAX) m.delete(m.keys().next().value!);
  }

  async redo(d: PagesDeps, send: (kind: PageKind, rows: ShownChange[]) => void): Promise<void> {
    const gen = ++this.gen;
    for (const [kind, m] of [...this.by]) {
      const pages = new Map<Page, TrackRow[]>();
      for (const { row, page } of m.values()) pages.set(page, [...pages.get(page) ?? [], row]);
      const out = new Map<string, ShownChange>();
      for (const [page, rows] of pages) {
        const { rows: now, later } = shownRows(rows, page, d);
        for (const r of now) out.set(rowId(r), { id: rowId(r), shownTitle: r.shownTitle || "", shownArtist: r.shownArtist || "" });
        for (const c of await later ?? []) out.set(c.id, c);
      }
      if (gen !== this.gen) return;
      if (out.size) send(kind, [...out.values()]);
    }
  }
}

const ROW_KEYS = ["results", "suggestions", "tracks", "sections", "items", "autoplay", "track"];

export function shownIn<A>(answer: A, page: Page, d: PagesDeps): { answer: A; later?: Promise<ShownChange[]> } {
  const found: TrackRow[] = [];
  const collect = (v: unknown, depth: number) => {
    if (!v || typeof v !== "object" || depth > 6) return;
    if (Array.isArray(v)) { for (const x of v) collect(x, depth + 1); return; }
    const o = v as TrackRow;
    if (typeof o.title === "string" && rowId(o)) found.push(o);
    for (const k of ROW_KEYS) if (k in o) collect((o as Record<string, unknown>)[k], depth + 1);
  };
  collect(answer, 0);
  if (!found.length) return { answer };
  d.open?.seen(page, found);
  const { rows, later } = shownRows(found, page, d);
  const swap = new Map<TrackRow, TrackRow>();
  found.forEach((r, i) => { if (rows[i] !== r) swap.set(r, rows[i]); });
  if (!swap.size) return { answer, later };
  const rebuild = (v: unknown, depth: number): unknown => {
    if (!v || typeof v !== "object" || depth > 6) return v;
    if (Array.isArray(v)) return v.map((x) => rebuild(x, depth + 1));
    const o = swap.get(v as TrackRow) ?? v as Record<string, unknown>;
    let copy: Record<string, unknown> | null = null;
    for (const k of ROW_KEYS) {
      if (!(k in o)) continue;
      const was = (o as Record<string, unknown>)[k], now = rebuild(was, depth + 1);
      if (now !== was) (copy ??= { ...o })[k] = now;
    }
    return copy ?? o;
  };
  return { answer: rebuild(answer, 0) as A, later };
}
