// A signed-in account's watch history (www.youtube.com FEhistory), newest
// first, as a read-only list: the Library card and PlaylistView's pages.
//
// Shapes follow YouTube.js (Innertube.getHistory, parser/youtube/History.js:
// item sections of Video or LockupView); the test fixtures are hand-built in
// them (test-fixtures/signed-in/README.txt).
import type { CookieSource } from "./settings";
import { textOf, pickThumb, parseDuration, decodeTitle, firstChannelId, parseLockupVideo } from "./innertube";
import { net } from "./yt-subscriptions";
import { describeLibraryPage, type AccountPlaylist } from "./account-playlists";

type Ident = [CookieSource, string, string];
const WEB = "https://www.youtube.com";

/** The id the History card and its list go by; never an editable playlist. */
export const HISTORY_ID = "FEhistory";

export interface HistoryTrack {
  id: string; title: string; channel: string; channelId?: string;
  duration: number; thumbnail: string; views?: string; age?: string;
}

function videoOf(v: any): HistoryTrack | null {
  if (typeof v?.videoId !== "string" || v.videoId.length !== 11) return null;
  const time = (v.thumbnailOverlays ?? []).map((o: any) => textOf(o?.thumbnailOverlayTimeStatusRenderer?.text)).find(Boolean) ?? "";
  const channelId = firstChannelId(v.ownerText) || firstChannelId(v.longBylineText) || firstChannelId(v.shortBylineText);
  return {
    id: v.videoId, title: decodeTitle(textOf(v.title)),
    channel: textOf(v.ownerText) || textOf(v.longBylineText) || textOf(v.shortBylineText),
    ...(channelId ? { channelId } : {}),
    duration: parseDuration(textOf(v.lengthText) || time), thumbnail: pickThumb(v.thumbnail?.thumbnails),
    views: textOf(v.shortViewCountText) || textOf(v.viewCountText),
  };
}

/** The videos a FEhistory page (or its continuation) lists, newest first, and the token for more. Shorts are left out. */
export function parseHistory(data: any): { tracks: HistoryTrack[]; continuation: string } {
  const tracks: HistoryTrack[] = [];
  let continuation = "";
  const add = (t: HistoryTrack | null) => { if (t && !tracks.some((x) => x.id === t.id)) tracks.push(t); };
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    if (o.reelShelfRenderer || o.shortsLockupViewModel || o.reelItemRenderer) return;
    if (o.videoRenderer) { add(videoOf(o.videoRenderer)); return; }
    if (o.lockupViewModel) {
      const l = o.lockupViewModel;
      if (l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && typeof l.contentId === "string" && l.contentId.length === 11)
        add(parseLockupVideo(l) as HistoryTrack | null);
      return;
    }
    const next = o.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (typeof next === "string" && next) { continuation = next; return; }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data?.contents ?? data?.onResponseReceivedActions ?? data, 0);
  return { tracks, continuation };
}

/** One page of history: the first without a token, else the page the token names. */
export async function fetchHistoryPage(who: Ident, continuation = ""): Promise<{ tracks: HistoryTrack[]; continuation: string }> {
  const r = await net.post(WEB, "browse", continuation ? { continuation } : { browseId: HISTORY_ID }, who);
  if (r.status !== 200 || !r.data) throw new Error(`${HISTORY_ID} ${r.status}`);
  console.error(`[account] history${continuation ? " page" : ""}: ${describeLibraryPage(r.data)}`);
  return parseHistory(r.data);
}

/** The Library card: the most recent video's art. */
export function historyCard(tracks: HistoryTrack[]): AccountPlaylist {
  return { playlistId: HISTORY_ID, title: "History", thumbnail: tracks[0]?.thumbnail ?? "", count: -1, subtitle: "", editable: false };
}
