// A signed-in account's playlists: YouTube's (FEplaylist_aggregation: Watch
// later, Liked videos, its own and saved ones), then YouTube Music's
// (FEmusic_liked_playlists) not already listed. A live list, never written
// into library.v2.json; the last read is kept per identity for the next start.
//
// Shapes follow YouTube.js (Innertube.getPlaylists, LockupView, GridPlaylist)
// and ytmusicapi (get_library_playlists); the test fixtures are hand-built in
// them (test-fixtures/signed-in/README.txt).
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { dataDir } from "./env";
import { writeFileAtomic } from "./atomic";
import type { CookieSource } from "./settings";
import { textOf, findKey, pickThumb, absoluteUrl } from "./innertube";
import { net } from "./yt-subscriptions";
import { fetchHistoryPage, historyCard } from "./account-history";

type Ident = [CookieSource, string, string];

export interface AccountPlaylist {
  playlistId: string;
  title: string;
  thumbnail: string;
  count: number;      // -1 when the subtitle names none
  subtitle: string;   // YouTube's own line, localized
  editable?: false;   // History: read only, no edit goes to it
  saved?: true;       // someone else's, in the library: only unsaving goes to it
}

// "25 songs", "1,204 tracks", "3 episodes": the count when the subtitle has one
const COUNT = /^([\d][\d,.\s ]*)\s+\S+$/;
function countOf(segments: string[]): number {
  for (const s of segments) {
    const m = COUNT.exec(s.trim());
    if (m) return Number(m[1].replace(/[^\d]/g, ""));
  }
  return -1;
}

function lastThumb(t: any): string {
  const list = t?.musicThumbnailRenderer?.thumbnail?.thumbnails;
  return Array.isArray(list) && list.length ? absoluteUrl(String(list[list.length - 1].url ?? "")) : "";
}

// SE (Episodes for later) is a podcast queue YouTube refuses to serve as a playlist
const REFUSED = new Set(["SE"]);
// the account's own lists, never saved from anyone
const SPECIAL = new Set(["WL", "LL", "LM"]);

/** A youtube.com card's byline names its channel only when the playlist is someone else's. */
function bylineChannel(rows: any[]): boolean {
  for (const r of rows) for (const p of r?.metadataParts ?? [])
    for (const run of p?.text?.commandRuns ?? [])
      if (String(findKey(run, "browseEndpoint")?.browseId ?? "").startsWith("UC")) return true;
  return false;
}

/** One YouTube Music grid card: a VL browse is a playlist; "New playlist" and anything else is not. */
export function playlistOf(card: any): AccountPlaylist | null {
  const bid: string = card?.navigationEndpoint?.browseEndpoint?.browseId
    || findKey(card?.title, "browseEndpoint")?.browseId || "";
  if (!bid.startsWith("VL") || bid.length < 3 || REFUSED.has(bid.slice(2))) return null;
  const subtitle = textOf(card.subtitle);
  const id = bid.slice(2);
  // the account's own card offers Delete in its menu; any other is saved
  const saved = !SPECIAL.has(id) && !findKey(card.menu, "deletePlaylistEndpoint");
  return { playlistId: id, title: textOf(card.title), thumbnail: lastThumb(card.thumbnailRenderer),
           count: countOf(subtitle.split("•")), subtitle, ...(saved ? { saved: true as const } : {}) };
}

/** Every playlist a FEmusic_liked_playlists page (or its continuation) lists, and the token for more. */
export function parseLibraryPlaylists(data: any): { playlists: AccountPlaylist[]; continuation: string } {
  const playlists: AccountPlaylist[] = [];
  let continuation = "";
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    if (o.musicTwoRowItemRenderer) {
      const p = playlistOf(o.musicTwoRowItemRenderer);
      if (p && !playlists.some((x) => x.playlistId === p.playlistId)) playlists.push(p);
      return;
    }
    const next = o.nextContinuationData?.continuation
      || o.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (typeof next === "string" && next) { continuation = next; return; }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data?.contents ?? data?.continuationContents ?? data?.onResponseReceivedActions ?? data, 0);
  return { playlists, continuation };
}

const LOCKUP_LISTS = new Set(["LOCKUP_CONTENT_TYPE_PLAYLIST", "LOCKUP_CONTENT_TYPE_ALBUM", "LOCKUP_CONTENT_TYPE_PODCAST"]);

/** One youtube.com playlist card: a lockupViewModel, or the older gridPlaylistRenderer / playlistRenderer. */
export function webPlaylistOf(o: any): AccountPlaylist | null {
  const lvm = o?.lockupViewModel;
  if (lvm) {
    if (!LOCKUP_LISTS.has(lvm.contentType)) return null;
    const bid: string = findKey(lvm.rendererContext, "browseEndpoint")?.browseId || "";
    const id: string = lvm.contentId || (bid.startsWith("VL") ? bid.slice(2) : "");
    if (!id || REFUSED.has(id)) return null;
    const meta = lvm.metadata?.lockupMetadataViewModel;
    const rows: any[] = meta?.metadata?.contentMetadataViewModel?.metadataRows ?? [];
    const first = (rows[0]?.metadataParts ?? []).map((p: any) => String(p?.text?.content ?? "")).filter(Boolean);
    const thumb = lvm.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel
      || lvm.contentImage?.thumbnailViewModel;
    const badges = (thumb?.overlays ?? []).flatMap((v: any) => [
      ...(v?.thumbnailOverlayBadgeViewModel?.thumbnailBadges ?? []), ...(v?.thumbnailBottomOverlayViewModel?.badges ?? [])])
      .map((b: any) => String(b?.thumbnailBadgeViewModel?.text ?? ""));
    const saved = !SPECIAL.has(id) && bylineChannel(rows);
    return { playlistId: id, title: String(meta?.title?.content ?? ""), thumbnail: pickThumb(thumb?.image?.sources),
             count: countOf(badges), subtitle: first.join(" • "), ...(saved ? { saved: true as const } : {}) };
  }
  const r = o?.gridPlaylistRenderer || o?.playlistRenderer;
  if (!r) return null;
  const id = String(r.playlistId ?? "");
  if (!id || REFUSED.has(id)) return null;
  const n = textOf(r.videoCountShortText) || textOf(r.videoCountText) || textOf(r.thumbnailText);
  const count = /^[\d][\d,.\s ]*$/.test(n.trim()) ? Number(n.replace(/[^\d]/g, "")) : countOf([n]);
  const thumbs = r.thumbnail?.thumbnails ?? r.thumbnails?.[0]?.thumbnails;
  const byline = r.shortBylineText ?? r.longBylineText;
  const saved = !SPECIAL.has(id) && String(findKey(byline, "browseEndpoint")?.browseId ?? "").startsWith("UC");
  return { playlistId: id, title: textOf(r.title), thumbnail: pickThumb(thumbs), count,
           subtitle: textOf(r.shortBylineText) || textOf(r.longBylineText), ...(saved ? { saved: true as const } : {}) };
}

/** Every playlist a youtube.com FEplaylist_aggregation page (or its continuation) lists, and the token for more. */
export function parseYoutubePlaylists(data: any): { playlists: AccountPlaylist[]; continuation: string } {
  const playlists: AccountPlaylist[] = [];
  let continuation = "";
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    if (o.lockupViewModel || o.gridPlaylistRenderer || o.playlistRenderer) {
      const p = webPlaylistOf(o);
      if (p && !playlists.some((x) => x.playlistId === p.playlistId)) playlists.push(p);
      return;
    }
    const next = o.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token
      || o.nextContinuationData?.continuation;
    if (typeof next === "string" && next) { continuation = next; return; }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data?.contents ?? data?.onResponseReceivedActions ?? data?.continuationContents ?? data, 0);
  return { playlists, continuation };
}

/** YouTube's list first, History right after Watch later and Liked videos, then YouTube Music's playlists it does not hold. */
export function mergeAccountPlaylists(youtube: AccountPlaylist[], music: AccountPlaylist[], history?: AccountPlaylist): AccountPlaylist[] {
  const out: AccountPlaylist[] = [];
  for (const p of [...youtube, ...music]) if (!out.some((x) => x.playlistId === p.playlistId)) out.push(p);
  if (history) {
    let at = 0;
    while (at < out.length && (out[at].playlistId === "WL" || out[at].playlistId === "LL")) at++;
    out.splice(at, 0, history);
  }
  return out;
}

/** What a library page holds, for the log: signed-in flag, renderers and the browse ids of its cards. */
export function describeLibraryPage(data: any): string {
  const params = (data?.responseContext?.serviceTrackingParams ?? []).flatMap((s: any) => s?.params ?? []);
  const logged = params.find((p: any) => p?.key === "logged_in")?.value ?? "?";
  const kinds = new Map<string, number>();
  const ids: string[] = [];
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    for (const [k, v] of Object.entries(o)) {
      if (k.endsWith("Renderer")) kinds.set(k, (kinds.get(k) ?? 0) + 1);
      if (k === "browseId" && typeof v === "string" && !ids.includes(v)) ids.push(v);
      walk(v, d + 1);
    }
  };
  walk(data?.contents ?? data?.onResponseReceivedActions ?? data?.continuationContents ?? data, 0);
  return `logged_in ${logged}; ${[...kinds].map(([k, n]) => `${k} ${n}`).join(", ")}; browse ${ids.slice(0, 40).join(" ")}`;
}

const WEB = "https://www.youtube.com", MUSIC = "https://music.youtube.com";
// a page every 1.5 s, as the subscription list reads; 10 pages per list at most
const PAGE_GAP_MS = 1500;
const MAX_PAGES = 10;

type Parse = (data: any) => { playlists: AccountPlaylist[]; continuation: string };

/** Every page of one list; each page's shape goes to the log. */
async function readList(origin: string, browseId: string, parse: Parse, who: Ident): Promise<AccountPlaylist[]> {
  let r = await net.post(origin, "browse", { browseId }, who);
  if (r.status !== 200 || !r.data) throw new Error(`${browseId} ${r.status}`);
  console.error(`[account] playlists ${browseId}: ${describeLibraryPage(r.data)}`);
  let page = parse(r.data);
  const out = [...page.playlists];
  for (let i = 1; page.continuation && i < MAX_PAGES; i++) {
    await net.sleep(PAGE_GAP_MS);
    r = await net.post(origin, "browse", { continuation: page.continuation }, who);
    if (r.status !== 200 || !r.data) break;
    console.error(`[account] playlists ${browseId} page ${i + 1}: ${describeLibraryPage(r.data)}`);
    page = parse(r.data);
    for (const p of page.playlists) if (!out.some((x) => x.playlistId === p.playlistId)) out.push(p);
  }
  return out;
}

/** The account's whole playlist list with its History card, youtube.com's order first; an error only when neither site's list answers. */
export async function fetchAccountPlaylists(who: Ident): Promise<AccountPlaylist[]> {
  const fail = (e: unknown) => { console.error(`[account] playlists: ${String(e).split("\n")[0]}`); return e instanceof Error ? e : new Error(String(e)); };
  const youtube = await readList(WEB, "FEplaylist_aggregation", parseYoutubePlaylists, who).catch(fail);
  await net.sleep(PAGE_GAP_MS);
  const history = await fetchHistoryPage(who).then((h) => historyCard(h.tracks)).catch(fail);
  await net.sleep(PAGE_GAP_MS);
  const music = await readList(MUSIC, "FEmusic_liked_playlists", parseLibraryPlaylists, who).catch(fail);
  if (youtube instanceof Error && music instanceof Error) throw youtube;
  return mergeAccountPlaylists(youtube instanceof Error ? [] : youtube, music instanceof Error ? [] : music,
                               history instanceof Error ? undefined : history);
}

// ---- the last read, per identity ----

// a fresh read waits 60 s after the last one
export const READ_GAP_MS = 60_000;
interface Cached { at: number; playlists: AccountPlaylist[] }
const cachePath = (key: string) => join(dataDir(), "account", "playlists-" + encodeURIComponent(key) + ".json");
const memo = new Map<string, Cached>();
const reading = new Map<string, Promise<Cached>>();

export function cachedAccountPlaylists(key: string): Cached | null {
  const hit = memo.get(key);
  if (hit) return hit;
  try {
    if (!existsSync(cachePath(key))) return null;
    const c = JSON.parse(readFileSync(cachePath(key), "utf-8"));
    if (!Array.isArray(c?.playlists)) return null;
    memo.set(key, c);
    return c;
  } catch { return null; }
}

export function storeAccountPlaylists(key: string, playlists: AccountPlaylist[], at = Date.now()): void {
  const c = { at, playlists };
  memo.set(key, c);
  writeFileAtomic(cachePath(key), JSON.stringify(c));
}

// identity -> when an edit last went through; a read begun before it is stale
const editedAt = new Map<string, number>();

/** After an edit went through: the list as it now stands, and the next fresh ask reads again. */
export function patchAccountPlaylists(key: string, change: (list: AccountPlaylist[]) => AccountPlaylist[]): void {
  editedAt.set(key, Date.now());
  const c = cachedAccountPlaylists(key);
  storeAccountPlaylists(key, change(c ? c.playlists.slice() : []), 0);
}

/** @internal tests */
export function forgetAccountPlaylistsForTest(): void { memo.clear(); editedAt.clear(); }

export interface AccountPlaylistsDeps {
  signedIn: () => Promise<boolean>;
  read: () => Promise<AccountPlaylist[]>;
  now?: () => number;
}

/**
 * The list for an identity: none while signed out; else the last read when it
 * is recent or not fresh asked, else read again. A failed read keeps the last.
 */
export async function accountPlaylists(key: string, fresh: boolean, deps: AccountPlaylistsDeps)
  : Promise<{ signedIn: boolean; identity: string; playlists: AccountPlaylist[]; at: number }> {
  if (!(await deps.signedIn().catch(() => false))) return { signedIn: false, identity: key, playlists: [], at: 0 };
  const now = (deps.now ?? Date.now)();
  const c = cachedAccountPlaylists(key);
  // at 0: an edit went through since, so a fresh ask reads again
  if (c && (!fresh || (c.at > 0 && now - c.at < READ_GAP_MS))) return { signedIn: true, identity: key, ...c };
  // one read at a time per identity: a start and a Library open share it
  let p = reading.get(key);
  if (!p) {
    const begun = Date.now();
    p = deps.read().then((playlists) => {
      // an edit landed mid-read: this list may predate it, so it stays stale
      if ((editedAt.get(key) ?? 0) >= begun) return { at: 0, playlists: cachedAccountPlaylists(key)?.playlists ?? playlists };
      storeAccountPlaylists(key, playlists, now);
      return { at: now, playlists };
    });
    reading.set(key, p);
    p.catch(() => {}).finally(() => reading.delete(key));
  }
  try {
    return { signedIn: true, identity: key, ...(await p) };
  } catch {
    return { signedIn: true, identity: key, playlists: c?.playlists ?? [], at: c?.at ?? 0 };
  }
}
