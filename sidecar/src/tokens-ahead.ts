// Which videos hold a PO token minted ahead: the queue's current and next tracks
// as Qt sends them, and on Memory Low the library's 1,000 most recently played.

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { dataDir } from "./env";
import { writeFileAtomic } from "./atomic";
import { getLibrary, getDownloadedUrl } from "./library";
import { libraryTokensWanted, setTokensAhead } from "./potoken";

const LIBRARY_AHEAD = 1000;
// more than LIBRARY_AHEAD: plays of tracks outside the library share the list
const PLAYED_KEPT = 2000;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

const playedPath = () => join(dataDir(), "played.json");
let played: string[] | null = null;
let saveTimer: NodeJS.Timeout | null = null;

function loadPlayed(): string[] {
  if (played) return played;
  try {
    const p = existsSync(playedPath()) ? JSON.parse(readFileSync(playedPath(), "utf-8")) : [];
    played = Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : [];
  } catch {
    played = [];
  }
  return played;
}

function notePlayed(id: string): void {
  const list = loadPlayed();
  if (list[0] === id) return;
  played = [id, ...list.filter((x) => x !== id)].slice(0, PLAYED_KEPT);
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { writeFileAtomic(playedPath(), JSON.stringify(played)); } catch { /* kept in memory */ }
  }, 5000);
  saveTimer.unref();
}

/** Library tracks that stream from YouTube: most recently played first, then most recently added. */
export function libraryAhead(limit = LIBRARY_AHEAD): string[] {
  const tracks = getLibrary().tracks.filter((t) => YT_ID.test(t.id) && !getDownloadedUrl(t.id));
  const inLib = new Set(tracks.map((t) => t.id));
  const out = loadPlayed().filter((id) => inLib.has(id)).slice(0, limit);
  if (out.length < limit) {
    const have = new Set(out);
    const rest = tracks.filter((t) => !have.has(t.id)).sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
    for (const t of rest) { if (out.length >= limit) break; out.push(t.id); }
  }
  return out;
}

let queueIds: string[] = [];

/** Qt's queue: the playing track's id first, then what follows it. */
export function queueAhead(ids: unknown, current: unknown): void {
  queueIds = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string" && YT_ID.test(x)) : [];
  if (typeof current === "string" && YT_ID.test(current)) notePlayed(current);
  refreshTokensAhead();
}

/** The wanted set again: the queue changed, or the library or the memory level did. */
export function refreshTokensAhead(): void {
  setTokensAhead(libraryTokensWanted() ? [...queueIds, ...libraryAhead()] : queueIds);
}

/** @internal */
export function resetTokensAheadForTest(): void {
  played = null; queueIds = [];
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
}
