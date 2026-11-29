// A signed-in browser account's real subscriptions: the list (FEchannels, with
// YouTube Music's artist list to tell artists apart), the feed
// (FEsubscriptions without its "Most relevant" block) and subscribe /
// unsubscribe. Signed with the identity's SAPISIDHASH like every other call.
//
// Shapes follow YouTube.js and ytmusicapi; melo has no recorded signed-in
// answer to check them against.
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { dataDir } from "./env";
import { writeFileAtomic } from "./atomic";
import { localePref, type CookieSource } from "./settings";
import { USER_AGENT } from "./platform";
import { buildHeaders, textOf, decodeTitle, findKey, pickThumb, musicThumb, firstChannelId, parseDuration, extractContinuationToken, forgetBrowser } from "./innertube";
import { tabVideo } from "./creator-tabs";
import { agoToMs, type FeedItem } from "./feed-item";
import type { StoredChannel } from "./subscriptions";
import { webClientVersion, musicClientVersion } from "./client-version";

type Ident = [CookieSource, string, string];
const CHANNEL_ID = /^UC[\w-]{22}$/;

// ---- parsers ----

/** Every subscribed channel a FEchannels page (or its continuation) lists, and the token for more. */
export function parseChannelsPage(data: any): { channels: StoredChannel[]; continuation: string } {
  const channels: StoredChannel[] = [];
  let continuation = "";
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    const r = o.channelRenderer || o.gridChannelRenderer;
    if (r && CHANNEL_ID.test(String(r.channelId ?? ""))) {
      if (!channels.some((c) => c.id === r.channelId))
        channels.push({ id: r.channelId, name: textOf(r.title), avatar: pickThumb(r.thumbnail?.thumbnails, 88), kind: "channel", addedAt: 0 });
      return;
    }
    const tok = o.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (typeof tok === "string" && tok) { continuation = tok; return; }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data?.contents ?? data?.onResponseReceivedActions ?? data, 0);
  return { channels, continuation };
}

export interface LibraryArtist { id: string; name: string; avatar: string; oac?: string }
/**
 * YouTube Music's subscribed artists: the ids it opens as artist pages, and
 * the channel its SUBSCRIBE toggle names (the OAC) when the item has one.
 */
export function parseLibraryArtists(data: any): { artists: LibraryArtist[]; continuation: string } {
  const artists: LibraryArtist[] = [];
  let continuation = "";
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    const r = o.musicResponsiveListItemRenderer;
    if (r) {
      const id: string = r.navigationEndpoint?.browseEndpoint?.browseId || "";
      const oac = String(findKey(r.menu, "subscribeEndpoint")?.channelIds?.[0] ?? "");
      if (CHANNEL_ID.test(id) && !artists.some((a) => a.id === id))
        artists.push({ id, name: textOf(r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text),
                       avatar: musicThumb(r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails),
                       ...(CHANNEL_ID.test(oac) && oac !== id ? { oac } : {}) });
      return;
    }
    const next = o.nextContinuationData?.continuation;
    if (typeof next === "string" && next) continuation = next;
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data?.contents ?? data?.continuationContents ?? data, 0);
  return { artists, continuation };
}

function feedVideo(c: any, now: number): FeedItem | null {
  if (c?.videoRenderer?.videoId) {
    const v = c.videoRenderer;
    const ov = JSON.stringify(v.thumbnailOverlays ?? "") + JSON.stringify(v.badges ?? "");
    const age = textOf(v.publishedTimeText);
    const at = agoToMs(age, now);
    return {
      id: v.videoId, title: decodeTitle(textOf(v.title)), channel: textOf(v.ownerText) || textOf(v.shortBylineText),
      channelId: firstChannelId(v.ownerText) || firstChannelId(v.shortBylineText) || "",
      thumbnail: pickThumb(v.thumbnail?.thumbnails), duration: parseDuration(textOf(v.lengthText)),
      publishedAt: at || now, approximate: true, views: textOf(v.shortViewCountText) || textOf(v.viewCountText),
      source: "youtube",
      ...(/"style":"LIVE"|BADGE_STYLE_TYPE_LIVE_NOW/.test(ov) ? { live: true } : {}),
      ...(v.upcomingEventData ? { upcoming: true, publishedAt: Number(v.upcomingEventData.startTime) * 1000 || now } : {}),
      ...(/MEMBERS_ONLY/.test(ov) ? { membersOnly: true } : {}),
    };
  }
  if (c?.lockupViewModel?.contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
    const v = tabVideo(c.lockupViewModel, "", "");
    if (!v) return null;
    const at = agoToMs(v.age ?? "", now);
    return { id: v.id, title: v.title, channel: v.channel, channelId: v.channelId || "", thumbnail: v.thumbnail,
             duration: v.duration, publishedAt: at || now, approximate: true, views: v.views, source: "youtube",
             ...(v.live ? { live: true } : {}), ...(v.upcoming ? { upcoming: true } : {}), ...(v.membersOnly ? { membersOnly: true } : {}) };
  }
  if (c?.shortsLockupViewModel) {
    const s = c.shortsLockupViewModel;
    const id = s?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
    if (!id) return null;
    return { id, title: decodeTitle(s?.overlayMetadata?.primaryText?.content || ""), channel: "", channelId: "", duration: 0,
             thumbnail: pickThumb(s?.thumbnail?.sources), publishedAt: now, approximate: true, short: true, source: "youtube" };
  }
  return null;
}

/**
 * The subscriptions feed: the grid's own items, newest first as YouTube sends
 * them. Shelves riding on it ("Most relevant", Shorts) are left out; they are
 * not the chronological list.
 */
export function parseSubscriptionsFeed(data: any, now = Date.now()): { items: FeedItem[]; continuation: string; skipped: string[] } {
  const items: FeedItem[] = [];
  const skipped: string[] = [];
  let continuation = "";
  const grid = data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.richGridRenderer;
  const lists: any[][] = [];
  if (Array.isArray(grid?.contents)) lists.push(grid.contents);
  for (const a of data?.onResponseReceivedActions ?? []) {
    const l = a?.appendContinuationItemsAction?.continuationItems;
    if (Array.isArray(l)) lists.push(l);
  }
  for (const list of lists) {
    for (const it of list) {
      if (it?.richSectionRenderer) {
        const shelf = it.richSectionRenderer.content?.richShelfRenderer || it.richSectionRenderer.content?.reelShelfRenderer;
        skipped.push(textOf(shelf?.title) || (shelf ? "shelf" : "section"));
        continue;
      }
      const v = feedVideo(it?.richItemRenderer?.content, now);
      if (v && !items.some((x) => x.id === v.id)) items.push(v);
    }
    continuation = extractContinuationToken(list) || continuation;
  }
  return { items, continuation, skipped };
}

/** Whether YouTube took a subscribe or unsubscribe: an answer with actions and no error. */
export function subscriptionAccepted(status: number, data: any): boolean {
  if (status < 200 || status >= 300 || !data || data.error) return false;
  return Array.isArray(data.actions) && data.actions.length > 0;
}

// ---- network ----

export interface YtNet {
  post: (origin: string, endpoint: string, body: Record<string, unknown>, who: Ident) => Promise<{ status: number; data: any }>;
  sleep: (ms: number) => Promise<void>;
}

async function post(origin: string, endpoint: string, body: Record<string, unknown>, who: Ident): Promise<{ status: number; data: any }> {
  const headers = await buildHeaders(origin, ...who);
  headers["User-Agent"] = USER_AGENT;
  const music = origin.includes("music.");
  const client = music ? { clientName: "WEB_REMIX", clientVersion: musicClientVersion() } : { clientName: "WEB", clientVersion: webClientVersion() };
  const res = await fetch(`${origin}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST", headers,
    body: JSON.stringify({ context: { client: { ...client, hl: localePref().hl, gl: localePref().gl } }, ...body }),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
// shared by every signed-in account read, so one test seam answers them all
export const net: YtNet = { post, sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)) };
/** @internal tests */
export function setYtNetForTest(n: Partial<YtNet> | null): void {
  net.post = n?.post ?? post;
  net.sleep = n?.sleep ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
}

const WEB = "https://www.youtube.com", MUSIC = "https://music.youtube.com";
// a page every 1.5 s; 40 pages of channels at most
const PAGE_GAP_MS = 1500;
const MAX_PAGES = 40;

/** The account's whole channel list, artists marked from YouTube Music's own list. */
export async function fetchYoutubeList(who: Ident): Promise<StoredChannel[]> {
  let r = await net.post(WEB, "browse", { browseId: "FEchannels" }, who);
  if (r.status !== 200) throw new Error(`FEchannels ${r.status}`);
  let page = parseChannelsPage(r.data);
  const out = [...page.channels];
  for (let i = 1; page.continuation && i < MAX_PAGES; i++) {
    await net.sleep(PAGE_GAP_MS);
    r = await net.post(WEB, "browse", { continuation: page.continuation }, who);
    if (r.status !== 200) break;
    page = parseChannelsPage(r.data);
    for (const c of page.channels) if (!out.some((x) => x.id === c.id)) out.push(c);
  }
  // artists: one page is enough to mark most; a failure leaves them channels
  await net.sleep(PAGE_GAP_MS);
  const a = await net.post(MUSIC, "browse", { browseId: "FEmusic_library_corpus_artists" }, who).catch(() => null);
  if (a?.status === 200) {
    const artists = parseLibraryArtists(a.data).artists;
    for (const c of out) {
      // by the toggle's OAC where it names one, else by id or name
      const hit = artists.find((x) => x.oac === c.id) || artists.find((x) => x.id === c.id || x.name.trim().toLowerCase() === c.name.trim().toLowerCase());
      if (hit) { c.kind = "artist"; if (hit.id !== c.id) c.ids = { ...c.ids, artist: hit.id, ...(hit.oac === c.id ? { topic: hit.id } : {}) }; }
    }
  }
  return out;
}

/** The first two pages of the account's subscriptions feed. */
export async function fetchYoutubeFeed(who: Ident, pages = 2): Promise<{ items: FeedItem[]; skipped: string[] }> {
  let r = await net.post(WEB, "browse", { browseId: "FEsubscriptions" }, who);
  if (r.status !== 200) throw new Error(`FEsubscriptions ${r.status}`);
  let page = parseSubscriptionsFeed(r.data);
  const items = [...page.items], skipped = [...page.skipped];
  for (let i = 1; page.continuation && i < pages; i++) {
    await net.sleep(PAGE_GAP_MS);
    r = await net.post(WEB, "browse", { continuation: page.continuation }, who);
    if (r.status !== 200) break;
    page = parseSubscriptionsFeed(r.data);
    for (const v of page.items) if (!items.some((x) => x.id === v.id)) items.push(v);
    skipped.push(...page.skipped);
  }
  return { items, skipped };
}

/**
 * Subscribe or unsubscribe on YouTube, one channel, one request. A refusal
 * that may be a stale cookie read re-reads the browser once and asks again.
 */
export async function setYoutubeSubscription(id: string, on: boolean, who: Ident): Promise<boolean> {
  if (!CHANNEL_ID.test(id)) throw new Error("not a channel id");
  const ask = () => net.post(WEB, on ? "subscription/subscribe" : "subscription/unsubscribe",
                             { channelIds: [id], params: on ? "EgIIAhgA" : "CgIIAhgA" }, who);
  let r = await ask();
  if (!subscriptionAccepted(r.status, r.data) && (r.status === 401 || r.status === 403) && who[0] === "browser") {
    forgetBrowser(who[1]);
    r = await ask();
  }
  return subscriptionAccepted(r.status, r.data);
}

// ---- the list's on-disk copy, per identity ----

// the real list is read again after 30 minutes
export const YT_LIST_TTL_MS = 30 * 60_000;
interface ListCache { at: number; channels: StoredChannel[] }
const listPath = (key: string) => join(dataDir(), "subscriptions", "youtube-" + encodeURIComponent(key) + ".json");
const memo = new Map<string, ListCache>();

export function cachedYoutubeList(key: string): ListCache | null {
  const hit = memo.get(key);
  if (hit) return hit;
  try {
    if (!existsSync(listPath(key))) return null;
    const c = JSON.parse(readFileSync(listPath(key), "utf-8"));
    if (!Array.isArray(c?.channels)) return null;
    memo.set(key, c);
    return c;
  } catch { return null; }
}

export function storeYoutubeList(key: string, channels: StoredChannel[], at = Date.now()): void {
  const c = { at, channels };
  memo.set(key, c);
  writeFileAtomic(listPath(key), JSON.stringify(c));
}

/** The list after a subscribe or unsubscribe melo made itself, without reading it again. */
export function patchYoutubeList(key: string, ch: StoredChannel, on: boolean): void {
  const c = cachedYoutubeList(key);
  if (!c) return;
  const channels = c.channels.filter((x) => x.id !== ch.id);
  if (on) channels.unshift(ch);
  storeYoutubeList(key, channels, c.at);
}

/** @internal tests */
export function forgetYoutubeListsForTest(): void { memo.clear(); }
