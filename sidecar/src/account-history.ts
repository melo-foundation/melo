import type { CookieSource } from "./settings";
import { textOf, pickThumb, parseDuration, decodeTitle, firstChannelId, parseLockupVideo } from "./innertube";
import { net } from "./yt-subscriptions";
import { describeLibraryPage, type AccountPlaylist } from "./account-playlists";

type Ident = [CookieSource, string, string];
const WEB = "https://www.youtube.com";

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

export async function fetchHistoryPage(who: Ident, continuation = ""): Promise<{ tracks: HistoryTrack[]; continuation: string }> {
  const r = await net.post(WEB, "browse", continuation ? { continuation } : { browseId: HISTORY_ID }, who);
  if (r.status !== 200 || !r.data) throw new Error(`${HISTORY_ID} ${r.status}`);
  console.error(`[account] history${continuation ? " page" : ""}: ${describeLibraryPage(r.data)}`);
  return parseHistory(r.data);
}

export function historyCard(tracks: HistoryTrack[]): AccountPlaylist {
  return { playlistId: HISTORY_ID, title: "History", thumbnail: tracks[0]?.thumbnail ?? "", count: -1, subtitle: "", editable: false };
}
