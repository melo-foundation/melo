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

export function identityOf(source: CookieSource, browser: string, profile: string): Identity {
  if (source === "browser") return { kind: "browser", key: `browser:${browser}`, browser, profile: "" };
  if (source === "guest") return { kind: "guest", key: `guest:${profile}`, browser: "", profile };
  return { kind: "none", key: "none", browser: "", profile: "" };
}

export interface LinkedIds { oac?: string; topic?: string; artist?: string }
export interface StoredChannel {
  id: string;
  name: string;
  avatar?: string;
  kind?: CreatorKind;
  ids?: LinkedIds;
  addedAt: number;
}
export interface StoredList { version: 1; channels: StoredChannel[]; hidden: string[] }

export type Origin = "youtube" | "melo" | "every";
export interface SubscriptionRow extends StoredChannel {
  origin: Origin; hidden: boolean;
  listed?: string;
}

const dir = () => join(dataDir(), "subscriptions");
const fileOf = (key: string) => join(dir(), encodeURIComponent(key) + ".json");
const empty = (): StoredList => ({ version: 1, channels: [], hidden: [] });

const lists = new Map<string, StoredList>();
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

export function forgetListsForTest(): void { lists.clear(); unreadable.clear(); links = null; names = null; }

const linksFile = () => join(dir(), "links.json");
let links: Map<string, LinkedIds> | null = null;

function linkMap(): Map<string, LinkedIds> {
  if (links) return links;
  links = new Map();
  try {
    const p = JSON.parse(readFileSync(linksFile(), "utf-8"));
    for (const [k, v] of Object.entries(p?.links ?? {}))
      if (CHANNEL_ID.test(k)) links.set(k, clean({ id: k, ids: v }).ids ?? {});
  } catch { }
  return links;
}

export function setLinks(id: string, ids: LinkedIds): boolean {
  if (!CHANNEL_ID.test(id)) return false;
  const m = linkMap();
  const next = clean({ id, ids }).ids ?? {};
  const was = m.get(id);
  if (was && JSON.stringify(was) === JSON.stringify(next)) return false;
  if (was && Object.keys(next).length < Object.keys(was).length && Object.entries(next).every(([k, v]) => (was as any)[k] === v)) return false;
  m.set(id, next);
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileAtomic(linksFile(), JSON.stringify({ version: 1, links: Object.fromEntries(m) }, null, 1));
  return true;
}

export function hasLinks(id: string): boolean { return linkMap().has(id); }

export function pruneLinks(): number {
  const m = linkMap();
  if (!m.size) return 0;
  const used = new Set<string>();
  let names: string[] = [];
  try { names = readdirSync(dir()); } catch { return 0; }
  for (const n of names) {
    if (!n.endsWith(".json") || n === "links.json" || n === "names.json" || n.startsWith("feed-") || n.includes(".reader.")) continue;
    try { for (const c of JSON.parse(readFileSync(join(dir(), n), "utf-8"))?.channels ?? []) used.add(String(c?.id)); }
    catch { return 0; }
  }
  for (const c of lists.values()) for (const x of c.channels) used.add(x.id);
  const drop = [...m.entries()].filter(([k, v]) => !used.has(k) && !Object.values(v).some((x) => used.has(String(x)))).map(([k]) => k);
  if (!drop.length) return 0;
  for (const k of drop) m.delete(k);
  writeFileAtomic(linksFile(), JSON.stringify({ version: 1, links: Object.fromEntries(m) }, null, 1));
  return drop.length;
}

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
  } catch { }
  names = { hl, map };
  return map;
}

export function storedCreatorNames(): { hl: string; names: Array<[string, string]> } {
  try {
    const p = JSON.parse(readFileSync(namesFile(), "utf-8"));
    const group = creatorGroups(), seen = new Set<string>(), out: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(p?.names ?? {})) {
      const n = typeof v === "string" ? v.trim() : "";
      const key = `${group(k)}\n${n}`;
      if (CHANNEL_ID.test(k) && n && !seen.has(key)) { seen.add(key); out.push([k, n]); }
    }
    return { hl: typeof p?.hl === "string" ? p.hl : "", names: out };
  } catch { return { hl: "", names: [] }; }
}

function creatorGroups(): (id: string) => string {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    if (r !== x) parent.set(x, r);
    return r;
  };
  const link = (ids: string[]) => { for (const x of ids.slice(1)) { const a = find(ids[0]), b = find(x); if (a !== b) parent.set(b, a); } };
  let files: string[] = [];
  try { files = readdirSync(dir()); } catch { }
  for (const f of files) {
    if (!f.endsWith(".json") || f === "links.json" || f === "names.json" || f.startsWith("feed-") || f.includes(".reader.")) continue;
    try { for (const c of JSON.parse(readFileSync(join(dir(), f), "utf-8"))?.channels ?? []) if (c && CHANNEL_ID.test(String(c.id))) link(idsOf(clean(c))); }
    catch { }
  }
  try {
    for (const [id, ids] of Object.entries(JSON.parse(readFileSync(linksFile(), "utf-8"))?.links ?? {}))
      if (CHANNEL_ID.test(id)) link(idsOf(clean({ id, ids })));
  } catch { }
  return find;
}

export function hasName(id: string): boolean { return nameMap().has(id); }

let nameListener: ((id: string, name: string, original: string) => void) | null = null;
export function onCreatorName(f: typeof nameListener): void { nameListener = f; }

export function setName(ids: string[], name: string, original = ""): void {
  const n = String(name ?? "").trim();
  const m = nameMap();
  const todo = [...new Set(ids)].filter((id) => CHANNEL_ID.test(id) && m.get(id) !== n);
  if (!n || !todo.length) return;
  try { nameListener?.(todo[0], n, original); } catch (e) { console.error("[subs] artist name:", e); }
  for (const id of todo) { m.delete(id); m.set(id, n); }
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

export function unlinked(rows: Array<{ id: string; ids?: LinkedIds }>): string[] {
  const m = linkMap();
  return [...new Set(rows.filter((r) => !hasIds(r) && !m.has(r.id)).map((r) => r.id))];
}

export function idsOf(c: { id: string; ids?: LinkedIds }): string[] {
  return [c.id, c.ids?.oac, c.ids?.topic, c.ids?.artist].filter((x): x is string => !!x);
}
export function sameCreator(a: { id: string; ids?: LinkedIds }, b: { id: string; ids?: LinkedIds }): boolean {
  const x = new Set(idsOf(a));
  return idsOf(b).some((i) => x.has(i));
}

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
  list.channels = list.channels.filter((x) => !idsOf(withLinks(x)).includes(id) && !idsOf(x).includes(id));
  if (list.channels.length === before) return false;
  save(key);
  return true;
}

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

export function renameIdentity(oldKey: string, newKey: string): void {
  lists.delete(oldKey); lists.delete(newKey);
  try { if (existsSync(fileOf(oldKey))) renameSync(fileOf(oldKey), fileOf(newKey)); } catch { }
}
export function deleteIdentity(key: string): void {
  lists.delete(key);
  for (const f of [fileOf(key), fileOf(key) + ".bak"]) { try { unlinkSync(f); } catch { } }
  pruneLinks();
}

export function rowsFor(id: Identity, youtube: StoredChannel[] | null): SubscriptionRow[] {
  const out: SubscriptionRow[] = [];
  const put = (raw: StoredChannel, origin: Origin, hidden: boolean) => {
    const c = withName(withLinks(raw));
    const twin = out.find((r) => sameCreator(r, c));
    if (twin) { if (hasIds(c)) twin.ids = { ...c.ids, ...twin.ids }; return; }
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
export function stateOf(rows: SubscriptionRow[], c: { id: string; ids?: LinkedIds }): SubscribedState {
  const r = rows.find((x) => sameCreator(x, c));
  if (!r) return { subscribed: false };
  return { subscribed: !r.hidden, origin: r.origin, hidden: r.hidden, id: r.id };
}

export function exportList(key: string): string {
  return JSON.stringify({ format: "melo-subscriptions", version: 1,
                          channels: getList(key).channels.map((c) => ({ id: c.id, name: c.name, ...(c.ids ? { ids: c.ids } : {}) })) }, null, 1);
}

function idFromUrl(s: string): string {
  const m = /(UC[\w-]{22})/.exec(String(s ?? ""));
  return m ? m[1] : "";
}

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
  const lines = t.split(/\r?\n/);
  if (lines.every((l) => !l.trim() || l.trim().startsWith("{"))) {
    for (const l of lines) for (const s of json(l)?.subscriptions ?? []) push(idFromUrl(s?.id), s?.name);
    return out;
  }
  for (const l of lines.slice(1)) {
    const cols = l.split(",");
    push(idFromUrl(cols[0]) || idFromUrl(cols[1]), cols.slice(2).join(",").replace(/^"|"$/g, ""));
  }
  return out;
}

export function importList(key: string, text: string): number {
  let n = 0;
  for (const c of parseImport(text)) if (addChannel(key, { id: c.id, name: c.name })) n++;
  return n;
}
