// Subscriptions melo keeps itself, one list per identity: each guest profile,
// No account, and a signed-in browser's additions and hides layered over its
// real YouTube list. "every" is the list merged into every identity's feed and
// never written to YouTube. Files: <dataDir>/subscriptions/<identity>.json,
// beside guest-cookies/, written atomically.
import { join } from "path";
import { existsSync, readFileSync, readdirSync, renameSync, unlinkSync, mkdirSync } from "fs";
import { dataDir } from "./env";
import { writeFileAtomic, backupOnce, backupPath } from "./atomic";
import { localePref, type CookieSource } from "./settings";
import type { CreatorKind } from "./creators";

export const EVERY = "every";
const CHANNEL_ID = /^UC[\w-]{22}$/;

export type IdentityKind = "browser" | "guest" | "none";
export interface Identity { kind: IdentityKind; key: string; browser: string; profile: string }

/** The identity melo speaks as, keyed like the account menu: browser:<b>, guest:<profile>, none. */
export function identityOf(source: CookieSource, browser: string, profile: string): Identity {
  if (source === "browser") return { kind: "browser", key: `browser:${browser}`, browser, profile: "" };
  if (source === "guest") return { kind: "guest", key: `guest:${profile}`, browser: "", profile };
  return { kind: "none", key: "none", browser: "", profile: "" };
}

export interface LinkedIds { oac?: string; topic?: string; artist?: string }
export interface StoredChannel {
  id: string;              // the subscribe target (an artist's OAC, else the channel)
  name: string;
  avatar?: string;
  kind?: CreatorKind;
  ids?: LinkedIds;         // the creator's other ids: its uploads may come from any of them
  addedAt: number;
}
export interface StoredList { version: 1; channels: StoredChannel[]; hidden: string[] }

export type Origin = "youtube" | "melo" | "every";
export interface SubscriptionRow extends StoredChannel {
  origin: Origin; hidden: boolean;
  listed?: string;         // the name its list holds, when the resolved name differs
}

const dir = () => join(dataDir(), "subscriptions");
const fileOf = (key: string) => join(dir(), encodeURIComponent(key) + ".json");
const empty = (): StoredList => ({ version: 1, channels: [], hidden: [] });

const lists = new Map<string, StoredList>();
// a file that exists and will not parse is never saved over (the library's rule)
const unreadable = new Set<string>();

function parse(raw: string): StoredList {
  const p = JSON.parse(raw);
  return {
    version: 1,
    channels: Array.isArray(p.channels) ? p.channels.filter((c: any) => c && CHANNEL_ID.test(String(c.id)))
      .map((c: any) => clean(c)) : [],
    hidden: Array.isArray(p.hidden) ? p.hidden.map(String).filter((x: string) => CHANNEL_ID.test(x)) : [],
  };
}

function clean(c: any): StoredChannel {
  const ids: LinkedIds = {};
  for (const k of ["oac", "topic", "artist"] as const)
    if (typeof c.ids?.[k] === "string" && CHANNEL_ID.test(c.ids[k])) ids[k] = c.ids[k];
  return {
    id: String(c.id), name: String(c.name ?? ""), addedAt: Number(c.addedAt) || Date.now(),
    ...(typeof c.avatar === "string" && c.avatar ? { avatar: c.avatar } : {}),
    ...(typeof c.kind === "string" && c.kind ? { kind: c.kind } : {}),
    ...(Object.keys(ids).length ? { ids } : {}),
  };
}

export function getList(key: string): StoredList {
  const hit = lists.get(key);
  if (hit) return hit;
  const path = fileOf(key);
  let list = empty();
  if (existsSync(path)) {
    try { list = parse(readFileSync(path, "utf-8")); }
    catch (e) {
      const bak = backupPath(path);
      try { if (!bak) throw e; list = parse(readFileSync(bak, "utf-8")); }
      catch { unreadable.add(key); process.stderr.write(`[subscriptions] ${path} will not parse; not saving over it\n`); }
    }
  }
  lists.set(key, list);
  return list;
}

function save(key: string): void {
  if (unreadable.has(key)) return;
  const path = fileOf(key);
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  backupOnce(path);
  writeFileAtomic(path, JSON.stringify(getList(key), null, 1));
}

/** @internal tests: forget what was read, so the next read is from disk. */
export function forgetListsForTest(): void { lists.clear(); unreadable.clear(); links = null; names = null; }

// ---- linked ids ----
// A creator's other ids, learnt for a row that came without them (an import,
// YouTube's own list), keyed by the row's id and shared by every identity: a
// track names an artist by its Topic id, its subscription is the OAC.
const linksFile = () => join(dir(), "links.json");
let links: Map<string, LinkedIds> | null = null;

function linkMap(): Map<string, LinkedIds> {
  if (links) return links;
  links = new Map();
  try {
    const p = JSON.parse(readFileSync(linksFile(), "utf-8"));
    for (const [k, v] of Object.entries(p?.links ?? {}))
      if (CHANNEL_ID.test(k)) links.set(k, clean({ id: k, ids: v }).ids ?? {});
  } catch { /* none yet */ }
  return links;
}

/** Records what a creator's other ids are; {} for a channel that has none. True when it changed. */
export function setLinks(id: string, ids: LinkedIds): boolean {
  if (!CHANNEL_ID.test(id)) return false;
  const m = linkMap();
  const next = clean({ id, ids }).ids ?? {};
  const was = m.get(id);
  if (was && JSON.stringify(was) === JSON.stringify(next)) return false;
  // a page that names fewer ids does not take back what another named
  if (was && Object.keys(next).length < Object.keys(was).length && Object.entries(next).every(([k, v]) => (was as any)[k] === v)) return false;
  m.set(id, next);
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileAtomic(linksFile(), JSON.stringify({ version: 1, links: Object.fromEntries(m) }, null, 1));
  return true;
}

/** Whether a lookup for this id has been made. */
export function hasLinks(id: string): boolean { return linkMap().has(id); }

/**
 * Drops the links of channels no identity lists any more: every own list and
 * every copy of a YouTube list in the folder is read. The count dropped.
 */
export function pruneLinks(): number {
  const m = linkMap();
  if (!m.size) return 0;
  const used = new Set<string>();
  let names: string[] = [];
  try { names = readdirSync(dir()); } catch { return 0; }
  for (const n of names) {
    if (!n.endsWith(".json") || n === "links.json" || n === "names.json" || n.startsWith("feed-") || n.includes(".reader.")) continue;
    try { for (const c of JSON.parse(readFileSync(join(dir(), n), "utf-8"))?.channels ?? []) used.add(String(c?.id)); }
    catch { return 0; }   // a list that will not read: keep everything
  }
  for (const c of lists.values()) for (const x of c.channels) used.add(x.id);
  const drop = [...m.entries()].filter(([k, v]) => !used.has(k) && !Object.values(v).some((x) => used.has(String(x)))).map(([k]) => k);
  if (!drop.length) return 0;
  for (const k of drop) m.delete(k);
  writeFileAtomic(linksFile(), JSON.stringify({ version: 1, links: Object.fromEntries(m) }, null, 1));
  return drop.length;
}

// ---- names ----
// One name a creator, the one its page shows in the current language, keyed by
// the row's id and shared by every identity; a language change drops them all.
const namesFile = () => join(dir(), "names.json");
let names: { hl: string; map: Map<string, string> } | null = null;
const NAMES_MAX = 2000;

function nameMap(): Map<string, string> {
  const hl = localePref().hl;
  if (names?.hl === hl) return names.map;
  const map = new Map<string, string>();
  try {
    const p = JSON.parse(readFileSync(namesFile(), "utf-8"));
    if (p?.hl === hl)
      for (const [k, v] of Object.entries(p?.names ?? {}))
        if (CHANNEL_ID.test(k) && typeof v === "string" && v.trim()) map.set(k, v.trim());
  } catch { /* none yet */ }
  names = { hl, map };
  return map;
}

/** Records the name a creator's page gives it in the current language, under each of its ids. */
/** Whether a creator's page has named it in the current language. */
export function hasName(id: string): boolean { return nameMap().has(id); }

export function setName(ids: string[], name: string): void {
  const n = String(name ?? "").trim();
  const m = nameMap();
  const todo = [...new Set(ids)].filter((id) => CHANNEL_ID.test(id) && m.get(id) !== n);
  if (!n || !todo.length) return;
  for (const id of todo) { m.delete(id); m.set(id, n); }
  // the 2000 creators read last
  for (const k of [...m.keys()].slice(0, Math.max(0, m.size - NAMES_MAX))) m.delete(k);
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileAtomic(namesFile(), JSON.stringify({ version: 1, hl: names!.hl, names: Object.fromEntries(m) }, null, 1));
}

function withName<T extends StoredChannel>(c: T): T & { listed?: string } {
  const n = nameMap().get(c.id);
  return n && n !== c.name ? { ...c, name: n, listed: c.name } : c;
}

const hasIds = (c: { ids?: LinkedIds }) => !!c.ids && Object.keys(c.ids).length > 0;

function withLinks<T extends StoredChannel>(c: T): T {
  if (hasIds(c)) return c;
  const ids = linkMap().get(c.id);
  return ids && Object.keys(ids).length ? { ...c, ids } : c;
}

/** The rows whose other ids are not known yet. */
export function unlinked(rows: Array<{ id: string; ids?: LinkedIds }>): string[] {
  const m = linkMap();
  return [...new Set(rows.filter((r) => !hasIds(r) && !m.has(r.id)).map((r) => r.id))];
}

export function idsOf(c: { id: string; ids?: LinkedIds }): string[] {
  return [c.id, c.ids?.oac, c.ids?.topic, c.ids?.artist].filter((x): x is string => !!x);
}
/** One creator under two ids (its OAC and its Topic channel) is one subscription. */
export function sameCreator(a: { id: string; ids?: LinkedIds }, b: { id: string; ids?: LinkedIds }): boolean {
  const x = new Set(idsOf(a));
  return idsOf(b).some((i) => x.has(i));
}

/** Add a channel to a local list; one already there takes the newer name and ids. True when it was new. */
export function addChannel(key: string, ch: Omit<StoredChannel, "addedAt"> & { addedAt?: number }): boolean {
  if (!CHANNEL_ID.test(ch.id)) throw new Error("not a channel id");
  const list = getList(key);
  const c = clean({ ...ch, addedAt: ch.addedAt ?? Date.now() });
  const at = list.channels.findIndex((x) => sameCreator(x, c));
  if (at >= 0) {
    const old = list.channels[at];
    list.channels[at] = { ...old, ...c, name: c.name || old.name, addedAt: old.addedAt, ids: { ...old.ids, ...c.ids } };
    save(key);
    return false;
  }
  list.channels.push(c);
  save(key);
  return true;
}

export function removeChannel(key: string, id: string): boolean {
  const list = getList(key);
  const before = list.channels.length;
  // under its learnt ids too: a copy kept under the Topic id goes with the OAC
  list.channels = list.channels.filter((x) => !idsOf(withLinks(x)).includes(id) && !idsOf(x).includes(id));
  if (list.channels.length === before) return false;
  save(key);
  return true;
}

/** Hide a real YouTube subscription in melo only; YouTube keeps it. */
export function hide(key: string, id: string): void {
  const list = getList(key);
  if (!list.hidden.includes(id)) { list.hidden.push(id); save(key); }
}
export function unhide(key: string, ids: string[]): boolean {
  const list = getList(key);
  const before = list.hidden.length;
  list.hidden = list.hidden.filter((x) => !ids.includes(x));
  if (list.hidden.length !== before) { save(key); return true; }
  return false;
}

/** A profile renamed in the account menu keeps its list; a deleted one loses it. */
export function renameIdentity(oldKey: string, newKey: string): void {
  lists.delete(oldKey); lists.delete(newKey);
  try { if (existsSync(fileOf(oldKey))) renameSync(fileOf(oldKey), fileOf(newKey)); } catch { /* left where it was */ }
}
export function deleteIdentity(key: string): void {
  lists.delete(key);
  for (const f of [fileOf(key), fileOf(key) + ".bak"]) { try { unlinkSync(f); } catch { /* gone */ } }
  pruneLinks();
}

/**
 * Every subscription an identity has: a signed-in browser's real list (its
 * hides marked, not dropped), then its own additions, then "every"; a creator
 * listed twice shows once, from the first of those.
 */
export function rowsFor(id: Identity, youtube: StoredChannel[] | null): SubscriptionRow[] {
  const out: SubscriptionRow[] = [];
  const put = (raw: StoredChannel, origin: Origin, hidden: boolean) => {
    const c = withName(withLinks(raw));
    const twin = out.find((r) => sameCreator(r, c));
    // the first keeps the row; the others lend it their ids
    if (twin) { if (hasIds(c)) twin.ids = { ...c.ids, ...twin.ids }; return; }
    // lists saved before avatars were made absolute keep "//yt3…"
    out.push({ ...c, ...(c.avatar?.startsWith("//") ? { avatar: "https:" + c.avatar } : {}), origin, hidden });
  };
  const own = getList(id.key);
  const hidden = new Set(own.hidden);
  if (id.kind === "browser" && youtube)
    for (const raw of youtube) { const c = withLinks(raw); put(c, "youtube", idsOf(c).some((i) => hidden.has(i))); }
  for (const c of own.channels) put(c, "melo", false);
  if (id.key !== EVERY) for (const c of getList(EVERY).channels) put(c, "every", false);
  return out;
}

export interface SubscribedState { subscribed: boolean; origin?: Origin; hidden?: boolean; id?: string }
/** Whether this identity follows a creator, under any of its ids. */
export function stateOf(rows: SubscriptionRow[], c: { id: string; ids?: LinkedIds }): SubscribedState {
  const r = rows.find((x) => sameCreator(x, c));
  if (!r) return { subscribed: false };
  return { subscribed: !r.hidden, origin: r.origin, hidden: r.hidden, id: r.id };
}

// ---- import and export ----

export function exportList(key: string): string {
  return JSON.stringify({ format: "melo-subscriptions", version: 1,
                          channels: getList(key).channels.map((c) => ({ id: c.id, name: c.name, ...(c.ids ? { ids: c.ids } : {}) })) }, null, 1);
}

function idFromUrl(s: string): string {
  const m = /(UC[\w-]{22})/.exec(String(s ?? ""));
  return m ? m[1] : "";
}

/**
 * Channels from an export: melo's own, Google Takeout's subscriptions.csv,
 * NewPipe's JSON, or a FreeTube profiles file. Each id once.
 */
export function parseImport(text: string): Array<{ id: string; name: string }> {
  const out: Array<{ id: string; name: string }> = [];
  const push = (id: string, name: string) => {
    if (CHANNEL_ID.test(id) && !out.some((x) => x.id === id)) out.push({ id, name: String(name ?? "").trim() });
  };
  const t = text.replace(/^﻿/, "").trim();
  const json = (s: string): any => { try { return JSON.parse(s); } catch { return undefined; } };
  const whole = json(t);
  if (whole !== undefined) {
    if (Array.isArray(whole?.channels)) for (const c of whole.channels) push(String(c?.id ?? ""), c?.name);
    if (Array.isArray(whole?.subscriptions)) for (const s of whole.subscriptions) push(idFromUrl(s?.url ?? s?.id), s?.name);
    if (Array.isArray(whole)) for (const s of whole) push(idFromUrl(s?.id ?? s?.url ?? s?.channelId), s?.name ?? s?.title);
    return out;
  }
  // FreeTube: one profile a line
  const lines = t.split(/\r?\n/);
  if (lines.every((l) => !l.trim() || l.trim().startsWith("{"))) {
    for (const l of lines) for (const s of json(l)?.subscriptions ?? []) push(idFromUrl(s?.id), s?.name);
    return out;
  }
  // Takeout CSV: Channel Id,Channel Url,Channel Title
  for (const l of lines.slice(1)) {
    const cols = l.split(",");
    push(idFromUrl(cols[0]) || idFromUrl(cols[1]), cols.slice(2).join(",").replace(/^"|"$/g, ""));
  }
  return out;
}

/** Adds what an export lists to a local list; never to YouTube. The count added. */
export function importList(key: string, text: string): number {
  let n = 0;
  for (const c of parseImport(text)) if (addChannel(key, { id: c.id, name: c.name })) n++;
  return n;
}
