import { join } from "path";
import { existsSync, readFileSync, renameSync, unlinkSync } from "fs";
import { dataDir } from "./env";
import { writeFileAtomic, backupOnce, backupPath } from "./atomic";

const CHANNEL_ID = /^UC[\w-]{22}$/;
const SEEN_ITEMS_MAX = 3000;
const FILTERS = ["all", "videos", "shorts", "live"];

export interface ReaderGroup { id: string; name: string; channels: string[] }
export interface ReaderState {
  version: 1;
  groups: ReaderGroup[];
  seen: Record<string, number>;
  seenItems: string[];
  filter?: "all" | "videos" | "shorts" | "live";
}

const fileOf = (key: string) => join(dataDir(), "subscriptions", encodeURIComponent(key) + ".reader.json");
const empty = (): ReaderState => ({ version: 1, groups: [], seen: {}, seenItems: [] });

export function cleanState(p: any): ReaderState {
  const out = empty();
  const ids = new Set<string>();
  for (const g of Array.isArray(p?.groups) ? p.groups : []) {
    const id = String(g?.id ?? "");
    const name = String(g?.name ?? "").trim();
    if (!id || !name || ids.has(id)) continue;
    ids.add(id);
    const chans = Array.isArray(g?.channels) ? g.channels.map(String).filter((c: string) => CHANNEL_ID.test(c)) : [];
    out.groups.push({ id, name: name.slice(0, 80), channels: [...new Set<string>(chans)] });
  }
  if (p?.seen && typeof p.seen === "object")
    for (const [k, v] of Object.entries(p.seen))
      if (CHANNEL_ID.test(k) && Number.isFinite(Number(v))) out.seen[k] = Number(v);
  if (Array.isArray(p?.seenItems))
    out.seenItems = [...new Set<string>(p.seenItems.map(String).filter((x: string) => /^[\w-]{6,20}$/.test(x)))]
      .slice(-SEEN_ITEMS_MAX);
  if (FILTERS.includes(p?.filter)) out.filter = p.filter;
  return out;
}

export function readState(key: string): ReaderState {
  const path = fileOf(key);
  if (!existsSync(path)) return empty();
  try { return cleanState(JSON.parse(readFileSync(path, "utf-8"))); }
  catch {
    const bak = backupPath(path);
    try { if (bak) return cleanState(JSON.parse(readFileSync(bak, "utf-8"))); } catch { }
    return empty();
  }
}

export function writeState(key: string, state: unknown): ReaderState {
  const s = cleanState(state);
  const path = fileOf(key);
  backupOnce(path);
  writeFileAtomic(path, JSON.stringify(s));
  return s;
}

export function renameState(oldKey: string, newKey: string): void {
  try { if (existsSync(fileOf(oldKey))) renameSync(fileOf(oldKey), fileOf(newKey)); } catch { }
}
export function deleteState(key: string): void {
  for (const f of [fileOf(key), fileOf(key) + ".bak"]) { try { unlinkSync(f); } catch { } }
}
