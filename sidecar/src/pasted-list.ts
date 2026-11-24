// A YouTube link typed or pasted into search: only what it names, never
// YouTube's search results for the link's text.
import type { CookieSource } from "./settings";
import { captureResponseCookies } from "./guest-cookies";
import { localePref } from "./settings";
import { parseYoutubeId } from "./library";
import { USER_AGENT } from "./platform";
import * as it from "./innertube";
import { webClientVersion } from "./client-version";

export type ListKind = "playlist" | "album" | "mix" | "account";

export interface PastedLink {
  videoId: string;     // "" when the link names no video
  playlistId: string;  // "" when the link names no list
  kind?: ListKind;     // the list's
}
export type PastedList = PastedLink & { kind: ListKind };

const LIST_ID = /^[A-Za-z0-9_-]{2,}$/;
const HOSTS = new Set(["youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com"]);

/** What a list id is: an album's OLAK5uy_ list, a mix (RD… other than a
 *  curated RDCLAK5uy_ list), an account's own list, or a playlist. */
export function listKind(id: string): ListKind {
  if (id === "LL" || id === "WL" || id === "LM") return "account";
  if (id.startsWith("OLAK5uy_")) return "album";
  if (id.startsWith("RD") && !id.startsWith("RDCLAK5uy_")) return "mix";
  return "playlist";
}

/** The video and list a YouTube or YouTube Music link names, or null for
 *  anything else: any host, with or without a scheme; a `list=` on any path,
 *  a browse/VL… page, or any video link parseYoutubeId reads. */
export function parsePastedLink(input: string): PastedLink | null {
  const s = String(input ?? "").trim();
  if (!s || /\s/.test(s)) return null;
  let u: URL;
  try { u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  if (!HOSTS.has(u.hostname.toLowerCase().replace(/^(www|m)\./, ""))) return null;
  const browse = u.pathname.match(/^\/browse\/VL([A-Za-z0-9_-]+)/);
  const list = browse ? browse[1] : u.searchParams.get("list") ?? "";
  const playlistId = LIST_ID.test(list) ? list : "";
  // embed/videoseries is a list player, not a video
  const named = parseYoutubeId(u.href) ?? "";
  const videoId = named === "videoseries" ? "" : named;
  if (!playlistId && !videoId) return null;
  return playlistId ? { videoId, playlistId, kind: listKind(playlistId) } : { videoId, playlistId };
}

type Who = [CookieSource, string, string];

async function webNext(body: Record<string, unknown>, who: Who): Promise<any | null> {
  const origin = "https://www.youtube.com";
  const headers = await it.buildHeaders(origin, ...who);
  const res = await fetch(`${origin}/youtubei/v1/next?prettyPrint=false`, {
    method: "POST", headers,
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: webClientVersion(),
                                                hl: localePref().hl, gl: localePref().gl } }, ...body }),
  });
  if (who[0] === "guest") captureResponseCookies(who[2], res);
  return res.ok ? res.json() : null;
}

/** A playlist's or mix's row from its watch panel: the title, owner, count and first video's art. */
export function parsePanelCard(data: any, playlistId: string): it.SearchPlaylistResult | null {
  const p = data?.contents?.twoColumnWatchNextResults?.playlist?.playlist;
  const title = typeof p?.title === "string" ? p.title : it.textOf(p?.title);
  if (!p || !title) return null;
  const first = (p.contents || []).find((c: any) => c?.playlistPanelVideoRenderer)?.playlistPanelVideoRenderer;
  const channelId = it.firstChannelId(p.longBylineText) || "";
  return { playlistId, title, channel: it.textOf(p.ownerName), videoCount: Number(p.totalVideos) || 0,
           thumbnail: it.pickThumb(first?.thumbnail?.thumbnails), ...(channelId ? { channelId } : {}) };
}

/** The MPRE page of an album's OLAK5uy_ list: the album its own track shelf's
 *  album column links to most, never another album the page shows. */
export function albumPageOf(data: any): string {
  const shelf = it.findKey(data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents
                           ?? data?.contents?.singleColumnBrowseResultsRenderer, "musicPlaylistShelfRenderer");
  const count = new Map<string, number>();
  for (const row of shelf?.contents ?? []) {
    for (const col of row?.musicResponsiveListItemRenderer?.flexColumns ?? []) {
      for (const run of col?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? []) {
        const be = run?.navigationEndpoint?.browseEndpoint;
        const id = String(be?.browseId ?? "");
        if (id.startsWith("MPRE") && be?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType === "MUSIC_PAGE_TYPE_ALBUM")
          count.set(id, (count.get(id) ?? 0) + 1);
      }
    }
  }
  let best = "", n = 0;
  for (const [id, c] of count) if (c > n) { best = id; n = c; }
  return best;
}

async function albumCard(playlistId: string, who: Who): Promise<it.SearchPlaylistResult | null> {
  const browseId = albumPageOf(await it.musicPost("browse", { browseId: `VL${playlistId}` }, ...who));
  const a = browseId ? await it.fetchMusicAlbum(browseId, ...who) : null;
  if (!a) return null;
  return { playlistId, title: a.title, channel: a.artist, videoCount: 0, thumbnail: a.thumbnail, kind: a.kind,
           browseId, ...(a.year ? { year: a.year } : {}), ...(a.channelId ? { channelId: a.channelId } : {}) };
}

/** The row a pasted list shows as, or null when it cannot be shown. */
export async function listCard(link: PastedList, who: Who): Promise<it.SearchPlaylistResult | null> {
  if (link.kind === "album") {
    const a = await albumCard(link.playlistId, who).catch(() => null);
    if (a) return a;
  }
  const data = await webNext({ playlistId: link.playlistId, ...(link.videoId ? { videoId: link.videoId } : {}) }, who);
  return parsePanelCard(data, link.playlistId);
}

/** A video's row from its /player details; null when YouTube gives none (private, removed). */
export function parseVideoRow(data: any): it.SearchResult | null {
  const d = data?.videoDetails;
  if (!d || !it.VIDEO_ID.test(d.videoId ?? "") || !d.title) return null;
  const channelId = typeof d.channelId === "string" && /^UC[\w-]{22}$/.test(d.channelId) ? d.channelId : "";
  return { id: d.videoId, title: it.decodeTitle(d.title), channel: d.author || "",
           duration: Number(d.lengthSeconds) || 0, thumbnail: it.pickThumb(d.thumbnail?.thumbnails),
           ...(channelId ? { channelId } : {}) };
}

// /player answers a video's details with no identity, ~10 KB
export async function videoRow(videoId: string): Promise<it.SearchResult | null> {
  const origin = "https://www.youtube.com";
  const res = await fetch(`${origin}/youtubei/v1/player?prettyPrint=false`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Origin": origin, "Referer": `${origin}/`, "User-Agent": USER_AGENT },
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: webClientVersion(),
                                                hl: localePref().hl, gl: localePref().gl } }, videoId }),
  });
  return res.ok ? parseVideoRow(await res.json()) : null;
}

export interface PastedDeps {
  video: (videoId: string) => Promise<it.SearchResult | null>;
  card: (link: PastedList) => Promise<it.SearchPlaylistResult | null>;
  signedIn: () => Promise<boolean>;
}

/** Search for a pasted link, or null when the text is not one: the list's
 *  row, then the video's, and nothing else. An account's own list shows only
 *  when signed in. */
export async function searchPasted(query: string, deps: PastedDeps): Promise<it.InnerTubeSearchResult | null> {
  const link = parsePastedLink(query);
  if (!link) return null;
  const quiet = <T>(what: string, p: Promise<T | null>) =>
    p.catch((e) => { console.error(`[search] pasted ${what}: ${String(e).split("\n")[0]}`); return null; });
  const listed = link.kind && (link.kind !== "account" || await deps.signedIn().catch(() => false));
  const [card, video] = await Promise.all([
    listed ? quiet(link.playlistId, deps.card(link as PastedList)) : null,
    link.videoId ? quiet(link.videoId, deps.video(link.videoId)) : null,
  ]);
  return { results: video ? [video] : [], playlists: card ? [card] : [] };
}
