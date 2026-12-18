import type { PagePair } from "./names/sources";
import type { CookieSource } from "./settings";
import { loadSettings, localePref, namesListOf, type NameEntry } from "./settings";
import { pickPair } from "./names/pages";
import { setName } from "./subscriptions";
import { captureResponseCookies } from "./guest-cookies";
import { USER_AGENT } from "./platform";
import {
  buildHeaders, musicPost, textOf, decodeTitle, findKey, pickThumb, musicThumb, parseMusicListItem, channelIds, identityKey,
  type SearchResult, type SearchPlaylistResult,
} from "./innertube";
import { webClientVersion } from "./client-version";

export type CreatorKind = "artist" | "topic" | "ytmArtist" | "channel" | "podcast";

export interface CreatorIds {
  channel: string;
  oac?: string;
  topic?: string;
  artist?: string;
}

export type ArtistSectionKey =
  | "topSongs" | "albums" | "singles" | "videos" | "live" | "featuredOn" | "playlists" | "similar"
  | "episodes" | "podcasts";
export type ChannelTabKey = "videos" | "shorts" | "live" | "releases" | "playlists" | "podcasts";

export interface Creator {
  id: string;
  kind: CreatorKind;
  name: string;
  ids: CreatorIds;
  handle: string;
  avatar: string;
  banner: string;
  subscribers: string;
  audience: string;
  description: string;
  views: string;
  videos: string;
  verified: boolean;
  oac: boolean;
  lang?: string;
  subscribed?: boolean;
  sections: ArtistSectionKey[];
  tabs: ChannelTabKey[];
}

export interface CreatorRef { channelId: string; name: string; thumbnail: string; subtitle: string }
export interface CreatorRelease {
  browseId: string;
  playlistId: string;
  title: string;
  kind: string;
  year?: number;
  thumbnail: string;
  channelId?: string;
}
export interface CreatorVideo extends SearchResult {
  live?: boolean;
  upcoming?: boolean;
  short?: boolean;
  membersOnly?: boolean;
}
export type CreatorItem =
  | { type: "track"; track: CreatorVideo }
  | { type: "release"; release: CreatorRelease }
  | { type: "playlist"; playlist: SearchPlaylistResult }
  | { type: "creator"; creator: CreatorRef };

export interface ArtistSection {
  key: ArtistSectionKey;
  title: string;
  items: CreatorItem[];
  more?: { browseId: string; params: string };
}

export interface MusicArtistPage {
  header: "immersive" | "visual" | "other" | "none";
  name: string;
  subscribeId: string;
  subscribed?: boolean;
  subscribers: string;
  audience: string;
  description: string;
  views: string;
  banner: string;
  avatar: string;
  topicId: string;
  sections: ArtistSection[];
}

function runsText(runs: any): string { return textOf(runs); }

export function channelBanner(url: string): string {
  const i = url.indexOf("=");
  return i > 0 && /googleusercontent\.com|ggpht\.com/.test(url) ? url.slice(0, i) + "=w2560-k-c0xffffffff-no-nd-rj" : url;
}
export function artistBanner(url: string): string {
  return /=w\d+-h\d+/.test(url) ? url.replace(/=w\d+-h\d+/, "=w3840-h1600") : url;
}

function discographyKind(params: string): "albums" | "singles" | "" {
  try {
    const b = Buffer.from(decodeURIComponent(params), "base64");
    for (let i = 0; i + 3 < b.length; i++)
      if (b[i] === 0x7a && b[i + 2] === 0x08) return b[i + 3] === 1 ? "albums" : b[i + 3] === 2 ? "singles" : "";
  } catch { }
  return "";
}

export function twoRowItem(card: any): CreatorItem | null {
  const nav = card?.navigationEndpoint || {};
  const bid: string = nav.browseEndpoint?.browseId || "";
  const page: string = nav.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "";
  const title = textOf(card.title);
  const subtitle = textOf(card.subtitle);
  const thumbs = card.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails;
  const vid: string = nav.watchEndpoint?.videoId || "";
  if (vid) {
    const segs = subtitle.split(/\s+•\s+/);
    return { type: "track", track: { id: vid, title, channel: segs[0] || "", duration: 0, thumbnail: pickThumb(thumbs),
                                     views: segs.find((s) => /views?$/i.test(s)) || "", ...channelIds(card.subtitle?.runs) } };
  }
  if (bid.startsWith("MPRE")) {
    const segs = subtitle.split(/\s+•\s+/).map((s) => s.trim()).filter(Boolean);
    const year = segs.find((s) => /^\d{4}$/.test(s));
    const overlay = findKey(card.thumbnailOverlay, "watchPlaylistEndpoint")?.playlistId || "";
    return { type: "release", release: { browseId: bid, playlistId: overlay, title,
             kind: segs.find((s) => !/^\d{4}$/.test(s) && !card.subtitle?.runs?.find((r: any) => r.text === s && r.navigationEndpoint)) || "Album",
             ...(year ? { year: parseInt(year, 10) } : {}), thumbnail: musicThumb(thumbs), ...channelIds(card.subtitle?.runs) } };
  }
  if (bid.startsWith("UC") || page === "MUSIC_PAGE_TYPE_ARTIST" || page === "MUSIC_PAGE_TYPE_USER_CHANNEL")
    return { type: "creator", creator: { channelId: bid, name: title, thumbnail: musicThumb(thumbs), subtitle } };
  if (bid.startsWith("VL") || bid.startsWith("MPSP")) {
    const segs = subtitle.split(/\s+•\s+/).map((s) => s.trim()).filter(Boolean);
    return { type: "playlist", playlist: { playlistId: bid.startsWith("VL") ? bid.slice(2) : bid, title,
             channel: segs[segs.length - 1] || "", videoCount: 0, thumbnail: musicThumb(thumbs), kind: segs[0] || "Playlist",
             ...channelIds(card.subtitle?.runs) } };
  }
  return null;
}

function moreOf(header: any, shelf: any): { browseId: string; params: string } | undefined {
  const be = header?.moreContentButton?.buttonRenderer?.navigationEndpoint?.browseEndpoint
    || findKey(header?.title, "browseEndpoint") || shelf?.bottomEndpoint?.browseEndpoint;
  return be?.browseId ? { browseId: be.browseId, params: be.params || "" } : undefined;
}

export function shareEntityId(serialized: unknown): string {
  if (typeof serialized !== "string" || !serialized) return "";
  let bytes: Buffer;
  try { bytes = Buffer.from(decodeURIComponent(serialized).replace(/-/g, "+").replace(/_/g, "/"), "base64"); }
  catch { return ""; }
  const varint = (at: number): [number, number] => {
    let v = 0, shift = 0;
    while (at < bytes.length) { const b = bytes[at++]; v += (b & 0x7f) * 2 ** shift; shift += 7; if (!(b & 0x80)) break; }
    return [v, at];
  };
  for (let i = 0; i < bytes.length;) {
    const [key, a] = varint(i);
    const field = Math.floor(key / 8), wire = key % 8;
    if (wire === 0) { i = varint(a)[1]; continue; }
    if (wire === 1) { i = a + 8; continue; }
    if (wire === 5) { i = a + 4; continue; }
    if (wire !== 2) return "";
    const [len, b] = varint(a);
    if (field === 3) { const id = bytes.subarray(b, b + len).toString("utf-8"); return /^UC[\w-]{22}$/.test(id) ? id : ""; }
    i = b + len;
  }
  return "";
}

export function parseArtistIds(data: any): { header: MusicArtistPage["header"]; subscribeId: string; topicId: string } {
  const h = data?.header || {};
  const imm = h.musicImmersiveHeaderRenderer, vis = h.musicVisualHeaderRenderer;
  const hdr = imm || vis || (Object.keys(h).length ? Object.values(h)[0] as any : null);
  let topicId = shareEntityId(hdr?.shareEndpoint?.shareEntityEndpoint?.serializedShareEntity);
  if (!topicId && imm) {
    const m = /"browseId":"MPAD(UC[\w-]{22})"/.exec(JSON.stringify(data?.contents ?? ""));
    if (m) topicId = m[1];
  }
  return { header: imm ? "immersive" : vis ? "visual" : hdr ? "other" : "none",
           subscribeId: hdr?.subscriptionButton?.subscribeButtonRenderer?.channelId || "", topicId };
}

export function parseMusicArtistPage(data: any): MusicArtistPage {
  const h = data?.header || {};
  const imm = h.musicImmersiveHeaderRenderer, vis = h.musicVisualHeaderRenderer;
  const hdr = imm || vis || (h ? Object.values(h)[0] as any : null);
  const sub = hdr?.subscriptionButton?.subscribeButtonRenderer;
  const out: MusicArtistPage = {
    header: imm ? "immersive" : vis ? "visual" : hdr ? "other" : "none",
    name: textOf(hdr?.title),
    subscribeId: sub?.channelId || "",
    ...(typeof sub?.subscribed === "boolean" ? { subscribed: sub.subscribed } : {}),
    subscribers: textOf(sub?.longSubscriberCountText) || textOf(sub?.subscriberCountText),
    audience: textOf(imm?.monthlyListenerCount),
    description: textOf(imm?.description),
    views: "",
    banner: artistBanner(pickThumb(hdr?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails, 1080)),
    avatar: musicThumb(vis?.foregroundThumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails),
    topicId: imm ? parseArtistIds(data).topicId : "",
    sections: [],
  };
  const contents = data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
    ?.sectionListRenderer?.contents || [];
  let videoShelves = 0;
  for (const s of contents) {
    const about = s?.musicDescriptionShelfRenderer;
    if (about) {
      out.views = textOf(about.subheader);
      if (!out.description) out.description = textOf(about.description);
      continue;
    }
    const shelf = s?.musicShelfRenderer || s?.musicCarouselShelfRenderer;
    if (!shelf) continue;
    const header = shelf.header ? Object.values(shelf.header)[0] as any : null;
    const title = textOf(header?.title) || textOf(shelf.title);
    const more = moreOf(header, shelf);
    if (s.musicShelfRenderer) {
      const items: CreatorItem[] = [];
      for (const it of shelf.contents || []) {
        const p = parseMusicListItem(it?.musicResponsiveListItemRenderer);
        if (p?.kind === "track") items.push({ type: "track", track: p.track });
      }
      if (items.length) out.sections.push({ key: "topSongs", title, items, ...(more ? { more } : {}) });
      continue;
    }
    const rows = shelf.contents || [];
    if (rows.some((r: any) => r?.musicMultiRowListItemRenderer)) {
      const items: CreatorItem[] = [];
      for (const r of rows) {
        const m = r?.musicMultiRowListItemRenderer;
        const vid = findKey(m, "watchEndpoint")?.videoId;
        if (!vid) continue;
        items.push({ type: "track", track: { id: vid, title: decodeTitle(textOf(m.title)), channel: out.name,
                     duration: 0, thumbnail: musicThumb(m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) } });
      }
      if (items.length) out.sections.push({ key: "episodes", title, items });
      continue;
    }
    const items = rows.map((r: any) => twoRowItem(r?.musicTwoRowItemRenderer)).filter((x: CreatorItem | null): x is CreatorItem => !!x);
    if (!items.length) continue;
    let key: ArtistSectionKey;
    const kinds = new Set(items.map((i: CreatorItem) => i.type));
    if (more?.browseId.startsWith("MPAD")) {
      if (!out.topicId) out.topicId = more.browseId.slice(4);
      key = discographyKind(more.params) || (out.sections.some((x) => x.key === "albums") ? "singles" : "albums");
    } else if (kinds.has("release")) key = out.sections.some((x) => x.key === "albums") ? "singles" : "albums";
    else if (kinds.has("creator")) key = "similar";
    else if (kinds.has("track")) key = videoShelves++ === 0 && (!more || more.browseId.startsWith("VL")) ? "videos" : "live";
    else if (items.every((i: CreatorItem) => i.type === "playlist" && i.playlist.playlistId.startsWith("MPSP"))) key = "podcasts";
    else key = more ? "playlists" : "featuredOn";
    out.sections.push({ key, title, items, ...(more ? { more } : {}) });
  }
  return out;
}

export interface WebChannelPage {
  channelId: string;
  name: string;
  musicArtistName: string;
  handle: string;
  avatar: string;
  banner: string;
  subscribers: string;
  description: string;
  oacBadge: boolean;
  verified: boolean;
  videos: string;
  aboutToken: string;
  tabs: Partial<Record<ChannelTabKey, string>>;
}

export interface CreatorAbout {
  description: string;
  country: string;
  views: string;
  videos: string;
  joined: string;
  links: { title: string; url: string }[];
}

export function parseAbout(data: any): CreatorAbout | null {
  const a = findKey(data?.onResponseReceivedEndpoints, "aboutChannelViewModel");
  if (!a) return null;
  const s = (v: any) => (typeof v === "string" ? v : v?.content ?? textOf(v) ?? "") as string;
  const links = (a.links || []).map((l: any) => l?.channelExternalLinkViewModel).filter(Boolean)
    .map((v: any) => ({ title: s(v.title), url: s(v.link) }))
    .filter((l: { title: string; url: string }) => l.url && !/support\.google\.com/.test(l.url));
  return { description: s(a.description), country: s(a.country), views: s(a.viewCountText),
           videos: s(a.videoCountText), joined: s(a.joinedDateText), links };
}

const TAB_KEYS: Record<string, ChannelTabKey> = {
  videos: "videos", shorts: "shorts", streams: "live", releases: "releases", playlists: "playlists", podcasts: "podcasts",
};
function tabKeyOf(params: string): ChannelTabKey | null {
  try {
    const b = Buffer.from(decodeURIComponent(params).replace(/-/g, "+").replace(/_/g, "/"), "base64");
    if (b[0] !== 0x12) return null;
    return TAB_KEYS[b.subarray(2, 2 + b[1]).toString("latin1")] ?? null;
  } catch { return null; }
}

export function parseWebChannelPage(data: any): WebChannelPage {
  const md = data?.metadata?.channelMetadataRenderer || {};
  const vm = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
  const c4 = data?.header?.c4TabbedHeaderRenderer;
  const rows: any[] = vm?.metadata?.contentMetadataViewModel?.metadataRows || [];
  const parts: string[] = rows.flatMap((r) => (r?.metadataParts || []).map((p: any) => String(p?.text?.content ?? "")));
  const tabs: WebChannelPage["tabs"] = {};
  for (const t of data?.contents?.twoColumnBrowseResultsRenderer?.tabs || []) {
    const be = t?.tabRenderer?.endpoint?.browseEndpoint;
    const key = be?.params ? tabKeyOf(be.params) : null;
    if (key) tabs[key] = be.params;
  }
  const title = JSON.stringify(vm?.title ?? c4?.badges ?? "");
  return {
    channelId: md.externalId || c4?.channelId || "",
    name: md.title || textOf(c4?.title) || vm?.title?.dynamicTextViewModel?.text?.content || "",
    musicArtistName: md.musicArtistName || "",
    handle: parts.find((p) => p.startsWith("@")) || textOf(c4?.channelHandleText) || "",
    avatar: pickThumb(vm?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources
                      ?? md.avatar?.thumbnails ?? c4?.avatar?.thumbnails, 176),
    banner: channelBanner(pickThumb(vm?.banner?.imageBannerViewModel?.image?.sources ?? c4?.banner?.thumbnails, 1080)),
    subscribers: parts.find((p) => /subscriber/i.test(p)) || textOf(c4?.subscriberCountText) || "",
    description: md.description || "",
    oacBadge: /AUDIO_BADGE|OFFICIAL_ARTIST_BADGE|Official Artist Channel/.test(title),
    verified: /CHECK_CIRCLE|BADGE_STYLE_TYPE_VERIFIED/.test(title),
    videos: parts.find((p) => /\bvideos?$/i.test(p)) || "",
    aboutToken: /"continuationCommand":\{"token":"([^"]+)"/.exec(JSON.stringify(vm?.description ?? ""))?.[1] || "",
    tabs,
  };
}

export function normalizeCreator(askedId: string, ytm: MusicArtistPage | null, web: WebChannelPage | null): Creator {
  const ids: CreatorIds = { channel: askedId };
  let kind: CreatorKind = "channel";
  if (askedId.startsWith("MPSP")) kind = "podcast";
  else if (ytm?.header === "immersive") {
    const topic = ytm.topicId, sub = ytm.subscribeId;
    ids.artist = topic || askedId;
    if (topic) ids.topic = topic;
    if (sub && topic && sub !== topic) { kind = "artist"; ids.oac = sub; }
    else if (topic && (!sub || sub === topic)) kind = web?.oacBadge ? "artist" : "topic";
    else if (web?.oacBadge || (sub && sub !== askedId)) { kind = "artist"; ids.oac = sub || askedId; }
    else kind = "ytmArtist";
    if (kind === "artist" && !ids.oac && web?.oacBadge) ids.oac = web.channelId || askedId;
  } else if (web?.musicArtistName) {
    kind = "topic"; ids.topic = askedId;
  } else if (web?.oacBadge) {
    kind = "artist"; ids.oac = askedId;
  } else if (ytm && ytm.sections.length && ytm.sections.every((s) => s.key === "episodes" || s.key === "podcasts")) {
    kind = "podcast";
  }
  const id = (ytm?.header === "immersive" && ytm.subscribeId) || ids.oac || (kind === "topic" ? ids.topic! : askedId);
  return {
    id, kind,
    name: (web?.musicArtistName || ytm?.name || web?.name || "").trim(),
    ids,
    handle: web?.handle || "",
    avatar: web?.avatar || ytm?.avatar || "",
    banner: ytm?.banner || web?.banner || "",
    subscribers: ytm?.subscribers || web?.subscribers || "",
    audience: ytm?.audience || "",
    description: ytm?.description || web?.description || "",
    views: ytm?.views || "",
    videos: web?.videos || "",
    verified: !!(web?.verified || web?.oacBadge),
    oac: !!web?.oacBadge,
    ...(ytm && typeof ytm.subscribed === "boolean" ? { subscribed: ytm.subscribed } : {}),
    sections: [...new Set((ytm?.sections ?? []).map((s) => s.key))],
    tabs: Object.keys(web?.tabs ?? {}) as ChannelTabKey[],
  };
}

export type Ident = [CookieSource, string, string];
const WEB_ORIGIN = "https://www.youtube.com";

async function webBrowse(body: Record<string, unknown>, who: Ident, hl?: string): Promise<any> {
  const headers = await buildHeaders(WEB_ORIGIN, ...who);
  headers["User-Agent"] = USER_AGENT;
  const res = await fetch(`${WEB_ORIGIN}/youtubei/v1/browse?prettyPrint=false`, {
    method: "POST", headers,
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: webClientVersion(),
                                               hl: hl || localePref().hl, gl: localePref().gl } }, ...body }),
  });
  if (who[0] === "guest") captureResponseCookies(who[2], res);
  if (!res.ok) throw new Error(`YouTube browse failed: ${res.status} ${res.statusText}`);
  return res.json();
}

export interface Resolved {
  at: number; creator: Creator; ytm: MusicArtistPage | null; web: WebChannelPage | null; webId: string;
  about?: CreatorAbout | null;
}
const CREATOR_TTL_MS = 6 * 3600_000;
const CREATOR_MAX = 300;
const resolved = new Map<string, Resolved>();
export function clearCreatorCache(): void { resolved.clear(); }

function cached(key: string): Resolved | null {
  const hit = resolved.get(key);
  if (!hit || Date.now() - hit.at > CREATOR_TTL_MS) return null;
  return hit;
}
function remember(keys: string[], r: Resolved): void {
  for (const k of keys) { resolved.delete(k); resolved.set(k, r); }
  while (resolved.size > CREATOR_MAX) resolved.delete(resolved.keys().next().value!);
}

export interface CreatorFetchers {
  music: (body: Record<string, unknown>, who: Ident, hl?: string) => Promise<any>;
  web: (body: Record<string, unknown>, who: Ident, hl?: string) => Promise<any>;
}
export const net: CreatorFetchers = {
  music: (body, who, hl) => musicPost("browse", body, ...who, hl),
  web: webBrowse,
};
export function setCreatorFetchersForTest(f: Partial<CreatorFetchers> | null): void {
  net.music = f?.music ?? ((body, who, hl) => musicPost("browse", body, ...who, hl));
  net.web = f?.web ?? webBrowse;
  resolved.clear();
}

export function originalLanguage(texts: string[]): string {
  const all = texts.join("\n");
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(all)) return "ja";
  if (/\p{Script=Hangul}/u.test(all)) return "ko";
  if (/\p{Script=Han}/u.test(all)) return "zh-TW";
  return "";
}

function pageNames(p: MusicArtistPage): string[] {
  const out = [p.name];
  for (const s of p.sections) for (const it of s.items) {
    if (it.type === "track") out.push(it.track.title, ...(it.track.artists ?? []), it.track.album ?? "");
    else if (it.type === "release") out.push(it.release.title);
    else if (it.type === "playlist") out.push(it.playlist.title);
    else out.push(it.creator.name);
  }
  return out;
}

const itemKey = (it: CreatorItem): string =>
  it.type === "track" ? "t:" + it.track.id : it.type === "release" ? "r:" + (it.release.browseId || it.release.playlistId)
  : it.type === "playlist" ? "p:" + it.playlist.playlistId : "c:" + it.creator.channelId;

let pairsListener: ((pairs: PagePair[]) => void) | null = null;
export function onPagePairs(f: typeof pairsListener): void { pairsListener = f; }

function namesNow(): { list: NameEntry[]; appLang: string } {
  return { list: namesListOf(loadSettings()), appLang: localePref().hl };
}

export function withOriginalNames(page: MusicArtistPage, orig: MusicArtistPage, s = namesNow()): MusicArtistPage {
  const by = new Map<string, CreatorItem>();
  for (const s of orig.sections) for (const it of s.items) by.set(itemKey(it), it);
  const pick = (o: string, app: string, field: "title" | "artist" | "album" = "title") => pickPair(o, app, field, s);
  const name = (it: CreatorItem): CreatorItem => {
    const o = by.get(itemKey(it));
    if (!o || o.type !== it.type) return it;
    if (it.type === "track" && o.type === "track") {
      const t = { ...it.track, title: o.track.title || it.track.title };
      if (o.track.album) t.album = o.track.album;
      if (o.track.artists?.length && o.track.artists.length === (it.track.artists?.length ?? -1)) t.artists = o.track.artists;
      if (o.track.channel) t.channel = o.track.channel;
      const shown = { title: pick(o.track.title, it.track.title), artist: pick(o.track.channel, it.track.channel, "artist"),
                      album: pick(o.track.album ?? "", it.track.album ?? "", "album") };
      if (shown.title && shown.title !== t.title) t.shownTitle = shown.title;
      if (shown.artist && shown.artist !== t.channel) t.shownArtist = shown.artist;
      if (shown.album && shown.album !== (t.album ?? "")) t.shownAlbum = shown.album;
      return { type: "track", track: t };
    }
    if (it.type === "release" && o.type === "release") return { type: "release", release: { ...it.release, title: pick(o.release.title, it.release.title, "album") } };
    if (it.type === "playlist" && o.type === "playlist") return { type: "playlist", playlist: { ...it.playlist, title: pick(o.playlist.title, it.playlist.title) } };
    if (it.type === "creator" && o.type === "creator") return { type: "creator", creator: { ...it.creator, name: pick(o.creator.name, it.creator.name, "artist") } };
    return it;
  };
  const out = { ...page, name: pick(orig.name, page.name, "artist"),
                sections: page.sections.map((s) => ({ ...s, items: s.items.map(name) })) };
  if (pairsListener) {
    const pairs = artistPairs(page, by, originalLanguage(pageNames(orig)));
    if (pairs.length) try { pairsListener(pairs); } catch (e) { console.error("[creators] artist names:", e); }
  }
  return out;
}

function artistPairs(page: MusicArtistPage, by: Map<string, CreatorItem>, lang: string): PagePair[] {
  const out = new Map<string, PagePair>();
  const add = (channelId: string | undefined, app: string | undefined, original: string | undefined) => {
    if (channelId && app?.trim() && original?.trim()) out.set(`${channelId}\n${app}\n${original}`, { channelId, app, original, lang });
  };
  for (const s of page.sections) for (const it of s.items) {
    const o = by.get(itemKey(it));
    if (it.type === "track" && o?.type === "track") {
      const ids = it.track.artistIds ?? [], app = it.track.artists ?? [], orig = o.track.artists ?? [];
      if (ids.length === app.length && app.length === orig.length) ids.forEach((id, i) => add(id, app[i], orig[i]));
    } else if (it.type === "creator" && o?.type === "creator") add(it.creator.channelId, it.creator.name, o.creator.name);
  }
  return [...out.values()];
}

export function namesLanguage(ytm: MusicArtistPage | null): string {
  if (!ytm) return "";
  const lang = originalLanguage(pageNames(ytm));
  return lang && lang.split("-")[0] !== localePref().hl.split("-")[0] ? lang : "";
}

let pageListener: ((asked: string, ids: { header: string; subscribeId: string; topicId: string }) => void) | null = null;
export function onCreatorPage(f: typeof pageListener): void { pageListener = f; }

export async function resolveFull(id: string, who: Ident): Promise<Resolved> {
  const names = namesNow();
  const ik = identityKey(...who) + "|" + localePref().hl + "|" + names.list.join(",");
  const hit = cached(`${ik}|${id}`);
  if (hit) return hit;
  const ytmData = await net.music({ browseId: id }, who).catch(() => null);
  let ytm = ytmData ? parseMusicArtistPage(ytmData) : null;
  const lang = names.list.indexOf("original") < names.list.indexOf("app") ? namesLanguage(ytm) : "";
  if (ytm && lang) {
    const orig = await net.music({ browseId: id }, who, lang).catch(() => null);
    if (orig) ytm = withOriginalNames(ytm, parseMusicArtistPage(orig), names);
  }
  const pre = normalizeCreator(id, ytm, null);
  const webId = pre.ids.oac || id;
  let webData = id.startsWith("MPSP") ? null : await net.web({ browseId: webId }, who).catch(() => null);
  let web = webData ? parseWebChannelPage(webData) : null;
  if (!ytm && !web) throw new Error(`no page for ${id}`);
  const creator = normalizeCreator(id, ytm, web);
  if (ytm && pageListener) {
    try { pageListener(id, { header: ytm.header, subscribeId: ytm.subscribeId, topicId: ytm.topicId }); } catch { }
  }
  if (lang && ytm?.name) creator.name = ytm.name.trim();
  if (lang) creator.lang = lang;
  if (!id.startsWith("MPSP"))
    try { setName([id, creator.id, ...Object.values(creator.ids)], creator.name, lang); } catch { }
  const r: Resolved = { at: Date.now(), creator, ytm, web, webId };
  remember([...new Set([id, creator.id, ...Object.values(creator.ids)])].filter(Boolean).map((k) => `${ik}|${k}`), r);
  webData = null;
  return r;
}

export async function resolveCreator(p: { id?: string; name?: string; videoId?: string },
                                     who: Ident, find: { byVideo: (v: string) => Promise<string>; byName: (n: string) => string;
                                                         search: (n: string) => Promise<string> }): Promise<Creator> {
  let id = String(p.id ?? "");
  if (!id && p.videoId) id = await find.byVideo(p.videoId).catch(() => "");
  if (!id && p.name) id = find.byName(p.name) || await find.search(p.name).catch(() => "");
  if (!/^(UC[\w-]{22}|MPSP[\w-]+)$/.test(id)) throw new Error("no YouTube channel found");
  return (await resolveFull(id, who)).creator;
}

export async function artistSections(id: string, who: Ident): Promise<{ creator: Creator; sections: ArtistSection[] }> {
  const r = await resolveFull(id, who);
  return { creator: r.creator, sections: r.ytm?.sections ?? [] };
}

export async function creatorAbout(id: string, who: Ident): Promise<CreatorAbout | null> {
  const r = await resolveFull(id, who);
  if (r.about !== undefined) return r.about;
  const token = r.web?.aboutToken || "";
  r.about = token ? parseAbout(await net.web({ continuation: token }, who).catch(() => null)) : null;
  return r.about;
}

export function parsePlaylistSongs(data: any): CreatorItem[] {
  const out: CreatorItem[] = [];
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    const r = o.musicResponsiveListItemRenderer;
    if (r) {
      const p = parseMusicListItem(r);
      if (p?.kind === "track") out.push({ type: "track", track: p.track });
      return;
    }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data?.contents, 0);
  return out;
}

export async function topSongs(id: string, who: Ident, limit = 20): Promise<CreatorItem[]> {
  const r = await resolveFull(id, who);
  const more = r.ytm?.sections.find((s) => s.key === "topSongs")?.more;
  if (!more?.browseId.startsWith("VL")) return [];
  const lang = r.creator.lang || "";
  const [mine, orig] = await Promise.all([net.music({ browseId: more.browseId }, who),
                                          lang ? net.music({ browseId: more.browseId }, who, lang).catch(() => null) : Promise.resolve(null)]);
  let items = parsePlaylistSongs(mine).slice(0, limit);
  if (orig) {
    const page = (list: CreatorItem[]): MusicArtistPage => ({ header: "none", name: "", subscribeId: "", subscribers: "", audience: "",
      description: "", views: "", banner: "", avatar: "", topicId: "", sections: [{ key: "topSongs", title: "", items: list }] });
    items = withOriginalNames(page(items), page(parsePlaylistSongs(orig))).sections[0].items;
  }
  return items;
}

export async function searchArtistId(name: string, who: Ident): Promise<string> {
  const data = await musicPost("search", { query: name, params: "EgWKAQIgAWoMEA4QChADEAQQCRAF" }, ...who);
  const want = name.trim().toLowerCase();
  let found = "";
  const walk = (o: any, d: number) => {
    if (found || !o || typeof o !== "object" || d > 16) return;
    const r = o.musicResponsiveListItemRenderer;
    if (r) {
      const bid: string = r.navigationEndpoint?.browseEndpoint?.browseId || "";
      const title = textOf(r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text).trim().toLowerCase();
      if (bid.startsWith("UC") && title === want) { found = bid; return; }
    }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data, 0);
  return found;
}
