// The subscriptions feed: latest uploads of every channel an identity follows,
// newest first.
//
// Local lists read each channel's RSS feed (no cookies, so one per-channel
// cache serves every identity), then the Videos tab only for channels that
// posted something new, for lengths and live state. A signed-in browser reads
// YouTube's own feed and adds RSS for its melo-only additions and the
// every-account list, minus what it hides.
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { dataDir } from "./env";
import { writeFileAtomic } from "./atomic";
import { USER_AGENT } from "./platform";
import { decodeTitle } from "./innertube";
import { parseChannelTab } from "./creator-tabs";
import { idsOf, type Identity, type SubscriptionRow } from "./subscriptions";

import { agoToMs, type FeedItem } from "./feed-item";

// a channel's RSS is read again after 20 minutes
export const CHANNEL_REFRESH_MS = 20 * 60_000;
// YouTube's own feed after 10 minutes
export const YOUTUBE_FEED_REFRESH_MS = 10 * 60_000;
// 4 requests at once, each started up to 400 ms late
export const CONCURRENCY = 4;
const JITTER_MS = 400;
// RSS is tried 3 times, each wait longer than the last
const RSS_TRIES = 3, RETRY_MS = 600;
// a request with no answer in 15 s has failed
export const REQUEST_TIMEOUT_MS = 15_000;
// at most 12 Videos-tab reads a refresh; the rest fill on later refreshes
export const TAB_FILLS_PER_RUN = 12;
// 5 or more failures that are 80% of the answers: RSS is down (Videos tabs
// instead), or, counting both ways, YouTube is not reachable (stop)
const OUTAGE_MIN = 5, OUTAGE_SHARE = 0.8;
// after either, 30 minutes before trying again
export const OUTAGE_BACKOFF_MS = 30 * 60_000;
// 15 a channel (all RSS gives), 600 a feed
const PER_CHANNEL = 15, FEED_MAX = 600;
// the same song from an artist's OAC and its Topic channel within 3 days is one item
const PAIR_WINDOW_MS = 3 * 86400_000;
// the Videos tab, newest first; its params are stable across channels
export const VIDEOS_TAB = "EgZ2aWRlb3PyBgQKAjoA";

// ---- RSS ----

function unxml(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
}
const tag = (e: string, name: string) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(e); return m ? unxml(m[1].trim()) : ""; };
const attr = (e: string, name: string, a: string) => { const m = new RegExp(`<${name}\\b[^>]*\\b${a}="([^"]*)"`).exec(e); return m ? unxml(m[1]) : ""; };

/** A channel's videos.xml: up to 15 entries, Shorts marked by their /shorts/ link. */
export function parseRss(xml: string, channelId: string): FeedItem[] {
  const out: FeedItem[] = [];
  for (const e of xml.split("<entry>").slice(1)) {
    const id = tag(e, "yt:videoId");
    if (!/^[\w-]{11}$/.test(id)) continue;
    const href = attr(e, "link", "href");
    const views = attr(e, "media:statistics", "views");
    out.push({
      id, title: decodeTitle(tag(e, "title")), channel: tag(e, "name"),
      channelId: tag(e, "yt:channelId") || channelId,
      thumbnail: attr(e, "media:thumbnail", "url") || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      duration: 0, publishedAt: Date.parse(tag(e, "published")) || 0, source: "rss",
      ...(/\/shorts\//.test(href) ? { short: true } : {}),
      ...(views ? { views: compact(Number(views)) + " views" } : {}),
    });
  }
  return out;
}

function compact(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
  return String(n);
}

// ---- state on disk ----

export interface ChannelState {
  checkedAt: number;     // last answered RSS read
  failedAt?: number;
  status?: number;       // the last failure's HTTP status, 0 for no answer
  items: FeedItem[];
  filledAt?: number;     // when the Videos tab last filled lengths
}
interface RssStore { version: 1; channels: Record<string, ChannelState>; outageAt: number; rssDownAt: number }
interface YoutubeFeed { at: number; items: FeedItem[] }

const subsDir = () => join(dataDir(), "subscriptions");
const rssPath = () => join(subsDir(), "feed-rss.json");
const ytFeedPath = (key: string) => join(subsDir(), "feed-youtube-" + encodeURIComponent(key) + ".json");
const feedPath = (key: string) => join(subsDir(), "feed-" + encodeURIComponent(key) + ".json");

let rss: RssStore | null = null;
const ytFeeds = new Map<string, YoutubeFeed>();
function readJson<T>(p: string): T | null {
  try { return existsSync(p) ? JSON.parse(readFileSync(p, "utf-8")) as T : null; } catch { return null; }
}
function rssStore(): RssStore {
  if (!rss) {
    const r = readJson<RssStore>(rssPath());
    rss = r && r.channels ? { version: 1, channels: r.channels, outageAt: Number(r.outageAt) || 0, rssDownAt: Number(r.rssDownAt) || 0 }
               : { version: 1, channels: {}, outageAt: 0, rssDownAt: 0 };
  }
  return rss;
}
const saveRss = () => writeFileAtomic(rssPath(), JSON.stringify(rssStore()));
function ytFeed(key: string): YoutubeFeed | null {
  if (!ytFeeds.has(key)) { const f = readJson<YoutubeFeed>(ytFeedPath(key)); if (f?.items) ytFeeds.set(key, f); }
  return ytFeeds.get(key) ?? null;
}
/** @internal tests */
export function forgetFeedStateForTest(): void { rss = null; ytFeeds.clear(); }

// ---- network seams ----

export interface FeedNet {
  rss: (channelId: string) => Promise<{ status: number; text: string }>;
  videosTab: (channelId: string) => Promise<any>;
  youtubeFeed: () => Promise<FeedItem[]>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  timeoutMs: number;
}
const defaultNet: FeedNet = {
  rss: async (id) => {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`,
                            { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return { status: res.status, text: res.ok ? await res.text() : "" };
  },
  videosTab: async () => null,
  youtubeFeed: async () => [],
  sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  now: () => Date.now(),
  timeoutMs: REQUEST_TIMEOUT_MS,
};
let net: FeedNet = { ...defaultNet };
export function setFeedNet(n: Partial<FeedNet> | null): void { net = { ...defaultNet, ...(n ?? {}) }; }

class Timeout extends Error {}
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Timeout()), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

// ---- the refresh ----

export interface RefreshError { channelId: string; status: number; reason: string }
export interface RefreshResult {
  asked: number; answered: number; byTab: number; failed: number; newItems: number; filled: number;
  outage: boolean; skipped: number; ms: number;
  errors: RefreshError[];
}

let running: Promise<RefreshResult> | null = null;
let queued: { ids: Set<string>; force: boolean; done: Promise<RefreshResult> } | null = null;
export function refreshing(): boolean { return running !== null; }

/**
 * Read the RSS of every channel due, then the Videos tab of those with new
 * uploads. A call while one runs waits for it, then reads what it left due:
 * a channel added meanwhile is read by the next run, not dropped.
 */
export function refreshChannels(ids: string[], force = false): Promise<RefreshResult> {
  if (running) {
    if (!queued) {
      const q = { ids: new Set<string>(), force: false, done: null as unknown as Promise<RefreshResult> };
      q.done = running.catch(() => null).then(() => { queued = null; return refreshChannels([...q.ids], q.force); });
      queued = q;
    }
    for (const id of ids) queued.ids.add(id);
    queued.force ||= force;
    return queued.done;
  }
  running = doRefresh([...new Set(ids)], force).finally(() => { running = null; });
  return running;
}

/** Whether a refresh would read anything now: a channel due, outside an outage's rest. */
export function anyDue(ids: string[]): boolean {
  const st = rssStore(), now = net.now();
  if (now - st.outageAt < OUTAGE_BACKOFF_MS) return false;
  return ids.some((id) => !st.channels[id] || now - st.channels[id].checkedAt >= CHANNEL_REFRESH_MS);
}
export function youtubeFeedDue(key: string): boolean {
  const f = ytFeed(key);
  return !f || net.now() - f.at >= YOUTUBE_FEED_REFRESH_MS;
}

const reasonOf = (status: number) => status === 0 ? "no answer" : String(status);

/** A channel's Videos tab as feed items: lengths and live state, ages approximate. */
function tabItems(page: any, channelId: string, now: number): FeedItem[] {
  const out: FeedItem[] = [];
  for (const t of parseChannelTab(page, channelId).items) {
    if (t.type !== "track") continue;
    const v = t.track;
    out.push({
      id: v.id, title: v.title, channel: v.channel, channelId, thumbnail: v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
      duration: v.duration || 0, publishedAt: agoToMs(v.age ?? "", now), approximate: true, source: "tab",
      ...(v.views ? { views: v.views } : {}), ...(v.short ? { short: true } : {}), ...(v.live ? { live: true } : {}),
      ...(v.upcoming ? { upcoming: true } : {}), ...(v.membersOnly ? { membersOnly: true } : {}),
    });
  }
  return out;
}

async function doRefresh(ids: string[], force: boolean): Promise<RefreshResult> {
  const st = rssStore();
  const t0 = net.now();
  const out: RefreshResult = { asked: 0, answered: 0, byTab: 0, failed: 0, newItems: 0, filled: 0, outage: false, skipped: 0, ms: 0, errors: [] };
  const now = net.now();
  if (!force && now - st.outageAt < OUTAGE_BACKOFF_MS) { out.outage = true; out.skipped = ids.length; return out; }
  const due = ids.filter((id) => force || !st.channels[id] || now - st.channels[id].checkedAt >= CHANNEL_REFRESH_MS);
  out.skipped = ids.length - due.length;
  let rssDown = !force && now - st.rssDownAt < OUTAGE_BACKOFF_MS;
  let rssAsked = 0, rssFailed = 0;
  const fresh: string[] = [];

  // RSS, a few tries: YouTube answers 404 and 500 at random to good channels
  const readRss = async (id: string): Promise<{ status: number; text: string; reason: string }> => {
    let last = { status: 0, text: "", reason: "no answer" };
    for (let i = 0; i < RSS_TRIES && !(i && rssDown); i++) {
      if (i) await net.sleep(RETRY_MS * i + Math.floor(Math.random() * JITTER_MS));
      try {
        const r = await within(net.rss(id), net.timeoutMs);
        if (r.status === 200 && !/<feed[\s>]/.test(r.text)) last = { status: 0, text: "", reason: "not a feed" };
        else if (r.status === 200) return { ...r, reason: "" };
        else last = { ...r, reason: reasonOf(r.status) };
      } catch (e) {
        last = { status: 0, text: "", reason: e instanceof Timeout ? "timeout" : "no answer" };
      }
      if (last.status !== 0 && last.status !== 404 && last.status < 500) break;
    }
    return last;
  };

  for (let i = 0; i < due.length && !out.outage; i += CONCURRENCY) {
    await Promise.all(due.slice(i, i + CONCURRENCY).map(async (id) => {
      await net.sleep(Math.floor(Math.random() * JITTER_MS));
      out.asked++;
      const prev = st.channels[id];
      const rssOn = !rssDown;
      const r = rssOn ? await readRss(id) : { status: 0, text: "", reason: "RSS down" };
      if (rssOn) { rssAsked++; if (r.status !== 200) rssFailed++; }
      if (r.status === 200) {
        const items = parseRss(r.text, id).slice(0, PER_CHANNEL);
        const known = new Set((prev?.items ?? []).map((x) => x.id));
        const added = items.filter((x) => !known.has(x.id));
        // what an earlier read filled in stays: lengths, live state
        const merged = items.map((x) => {
          const old = prev?.items.find((p) => p.id === x.id);
          return old ? { ...x, duration: old.duration, ...(old.live ? { live: true } : {}), ...(old.upcoming ? { upcoming: true } : {}),
                         ...(old.membersOnly ? { membersOnly: true } : {}) } : x;
        });
        // an empty feed for a channel with uploads is a bad answer: what it had stays
        st.channels[id] = { checkedAt: net.now(), items: merged.length ? merged : prev?.items ?? [],
                            ...(prev?.filledAt ? { filledAt: prev.filledAt } : {}) };
        out.answered++;
        out.newItems += added.length;
        if (added.some((x) => !x.short)) fresh.push(id);
        return;
      }
      // no RSS: the Videos tab, which has lengths but only approximate ages
      const page = await within(net.videosTab(id), net.timeoutMs).catch(() => null);
      const tab = page ? tabItems(page, id, net.now()) : [];
      if (page && tab.length) {
        const old = new Map((prev?.items ?? []).map((x) => [x.id, x]));
        const got = new Set(tab.map((x) => x.id));
        // a time RSS gave stays; uploads the tab does not list (Shorts, older) stay
        const merged = [...tab.map((x): FeedItem => {
          const o = old.get(x.id);
          if (!o || o.approximate) return x;
          const { approximate: _, ...rest } = x;
          return { ...rest, title: o.title, publishedAt: o.publishedAt, ...(o.short ? { short: true } : {}) };
        }), ...(prev?.items ?? []).filter((x) => !got.has(x.id))]
          .sort((a, b) => b.publishedAt - a.publishedAt).slice(0, PER_CHANNEL);
        out.newItems += merged.filter((x) => !old.has(x.id)).length;
        st.channels[id] = { checkedAt: net.now(), items: merged, filledAt: net.now() };
        out.answered++;
        out.byTab++;
        return;
      }
      out.failed++;
      out.errors.push({ channelId: id, status: r.status, reason: r.reason + (page ? ", Videos tab empty" : ", Videos tab failed") });
      st.channels[id] = { ...(prev ?? { checkedAt: 0, items: [] }), failedAt: net.now(), status: r.status };
    }));
    // most of RSS failing even with tries: read the Videos tab instead for a while
    if (!rssDown && rssAsked >= OUTAGE_MIN && rssFailed / rssAsked >= OUTAGE_SHARE) {
      rssDown = true;
      st.rssDownAt = net.now();
    }
    // most channels unread by either way: YouTube is not reachable, stop
    if (out.asked >= OUTAGE_MIN && out.failed / out.asked >= OUTAGE_SHARE) {
      out.outage = true;
      st.outageAt = net.now();
    }
  }
  // lengths and live state for new uploads, a few channels a run
  for (const id of fresh.slice(0, out.outage ? 0 : TAB_FILLS_PER_RUN)) {
    const page = await within(net.videosTab(id), net.timeoutMs).catch(() => null);
    if (!page) continue;
    const tab = parseChannelTab(page, id);
    const ch = st.channels[id];
    for (const t of tab.items) {
      if (t.type !== "track") continue;
      const x = ch.items.find((i) => i.id === t.track.id);
      if (!x) continue;
      if (t.track.duration) x.duration = t.track.duration;
      if (t.track.live) x.live = true;
      if (t.track.upcoming) x.upcoming = true;
      if (t.track.membersOnly) x.membersOnly = true;
    }
    ch.filledAt = net.now();
    out.filled++;
  }
  saveRss();
  out.ms = net.now() - t0;
  return out;
}

/** YouTube's own feed for a signed-in browser, read again when older than its threshold. */
export async function refreshYoutubeFeed(key: string, force = false): Promise<boolean> {
  const f = ytFeed(key);
  if (!force && f && net.now() - f.at < YOUTUBE_FEED_REFRESH_MS) return false;
  const items = await net.youtubeFeed();
  const next = { at: net.now(), items };
  ytFeeds.set(key, next);
  writeFileAtomic(ytFeedPath(key), JSON.stringify(next));
  return true;
}

// ---- the merged feed ----

// "Song (Official Video)", "Song [Official Audio]" and "Song" are one song
function songKey(title: string): string {
  return title.toLowerCase()
    .replace(/[([](official|lyric|lyrics|audio|video|visuali[sz]er|music video|hd|4k|remaster(ed)?)[^)\]]*[)\]]/g, "")
    .replace(/\s+-\s+topic$/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export interface FeedView {
  items: Array<FeedItem & { subscriptionId: string; origin: string }>;
  refreshedAt: number;
  outage: boolean;
  failed: Array<{ channelId: string; status: number }>;
  notLoaded: number;      // followed channels with nothing read yet
}

/**
 * One identity's feed from what is cached: each upload once, credited to the
 * subscription it belongs to, newest first. A signed-in browser's YouTube feed
 * comes first; hidden channels drop out.
 */
export function feedFor(id: Identity, rows: SubscriptionRow[], signedIn: boolean): FeedView {
  const st = rssStore();
  const live = rows.filter((r) => !r.hidden);
  const hidden = rows.filter((r) => r.hidden);
  const owner = (channelId: string) => live.find((r) => idsOf(r).includes(channelId));
  const items: FeedView["items"] = [];
  // a creator shows its row's name; YouTube's own byline only where it names the channel alone
  const nameOf = (x: FeedItem, r: SubscriptionRow) =>
    r.name && (x.source !== "youtube" || x.channel === (r.listed ?? r.name)) ? r.name : x.channel;
  const put = (x: FeedItem, r: SubscriptionRow) => {
    if (items.some((i) => i.id === x.id)) return;
    items.push({ ...x, channel: nameOf(x, r), subscriptionId: r.id, origin: r.origin });
  };
  if (signedIn) {
    for (const x of ytFeed(id.key)?.items ?? []) {
      if (hidden.some((h) => idsOf(h).includes(x.channelId))) continue;
      const r = owner(x.channelId);
      put(x, r ?? { id: x.channelId, name: x.channel, origin: "youtube", hidden: false, addedAt: 0 });
    }
  }
  let notLoaded = 0, refreshedAt = signedIn ? ytFeed(id.key)?.at ?? 0 : 0;
  const failed: FeedView["failed"] = [];
  for (const r of live) {
    if (signedIn && r.origin === "youtube") continue;   // YouTube's feed has them
    const c = st.channels[r.id];
    if (!c || !c.checkedAt) notLoaded++;
    if (c?.failedAt && c.failedAt > c.checkedAt) failed.push({ channelId: r.id, status: c.status ?? 0 });
    if (c?.checkedAt) refreshedAt = Math.max(refreshedAt, c.checkedAt);
    for (const x of c?.items ?? []) put(x, r);
  }
  // the same song posted by two ids of one creator: keep the one with a length
  items.sort((a, b) => b.publishedAt - a.publishedAt);
  const kept: FeedView["items"] = [];
  for (const x of items) {
    const twin = kept.find((k) => k.subscriptionId === x.subscriptionId && k.channelId !== x.channelId
                                  && songKey(k.title) === songKey(x.title) && Math.abs(k.publishedAt - x.publishedAt) <= PAIR_WINDOW_MS);
    if (twin) { if (!twin.duration && x.duration) Object.assign(twin, { duration: x.duration }); continue; }
    kept.push(x);
  }
  return { items: kept.slice(0, FEED_MAX), refreshedAt, outage: net.now() - st.outageAt < OUTAGE_BACKOFF_MS, failed, notLoaded };
}

/** The merged feed written beside the lists, so the page opens on it at once. */
export function storeFeed(key: string, view: FeedView): void {
  writeFileAtomic(feedPath(key), JSON.stringify({ at: net.now(), ...view }));
}
export function storedFeed(key: string): FeedView | null {
  return readJson<FeedView>(feedPath(key));
}

/** The channels a refresh reads RSS for: all of a local identity's, a signed-in browser's own additions. */
export function rssChannels(rows: SubscriptionRow[], signedIn: boolean): string[] {
  return rows.filter((r) => !r.hidden && !(signedIn && r.origin === "youtube")).map((r) => r.id);
}

