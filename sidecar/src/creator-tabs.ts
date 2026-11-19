// A creator's content beyond its artist page: a whole discography list and
// the YouTube channel tabs (videos, shorts, live, releases, playlists,
// podcasts), each paged by continuation.
import {
  textOf, decodeTitle, findKey, pickThumb, parseLockupVideo, parseLockupPlaylist, extractContinuationToken, parseDuration,
  firstChannelId,
} from "./innertube";
import {
  net, resolveFull, twoRowItem, parseWebChannelPage, type Ident, type CreatorRelease, type CreatorVideo,
  type CreatorItem, type ChannelTabKey,
} from "./creators";

/** An MPAD… "All" page: every album (or single), newest first as YouTube Music orders it. */
export function parseDiscography(data: any): CreatorRelease[] {
  const grid = findKey(data?.contents, "gridRenderer");
  const out: CreatorRelease[] = [];
  for (const it of grid?.items || []) {
    const p = twoRowItem(it?.musicTwoRowItemRenderer);
    if (p?.type === "release") out.push(p.release);
  }
  return out;
}

function badgeTexts(lvm: any): { texts: string[]; styles: string[] } {
  const texts: string[] = [], styles: string[] = [];
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 12) return;
    const b = o.thumbnailBadgeViewModel || o.badgeViewModel;
    if (b) { if (b.text) texts.push(String(b.text)); if (b.badgeStyle) styles.push(String(b.badgeStyle)); }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(lvm, 0);
  return { texts, styles };
}

/** A tab's video lockup, with what its badges say: live now, upcoming, members only. */
export function tabVideo(lvm: any, channelId: string, channel: string): CreatorVideo | null {
  const v = parseLockupVideo(lvm);
  if (!v?.id) return null;
  const { texts, styles } = badgeTexts(lvm);
  const meta = JSON.stringify(lvm?.metadata ?? "");
  const out: CreatorVideo = { ...v, channel: v.channel || channel, channelId: v.channelId || channelId };
  if (styles.some((s) => /LIVE/.test(s)) || texts.some((t) => /^live$/i.test(t))) out.live = true;
  if (texts.some((t) => /upcoming|premiere/i.test(t)) || /Scheduled for|Premieres /.test(meta)) out.upcoming = true;
  if (texts.some((t) => /members/i.test(t)) || styles.some((s) => /MEMBERS/.test(s))) out.membersOnly = true;
  return out;
}

function shortsItem(s: any, channelId: string, channel: string): CreatorVideo | null {
  const vid = s?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || findKey(s, "reelWatchEndpoint")?.videoId;
  if (!vid) return null;
  return { id: vid, title: decodeTitle(s?.overlayMetadata?.primaryText?.content || ""), channel, channelId, duration: 0,
           thumbnail: pickThumb(s?.thumbnail?.sources) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
           views: s?.overlayMetadata?.secondaryText?.content || "", short: true };
}

function releaseRenderer(pr: any): CreatorRelease | null {
  if (!pr?.playlistId) return null;
  return { browseId: "", playlistId: pr.playlistId, title: textOf(pr.title), kind: "",
           thumbnail: pickThumb(pr.thumbnails?.[0]?.thumbnails), ...(firstChannelId(pr.shortBylineText) ? { channelId: firstChannelId(pr.shortBylineText) } : {}) };
}

function tabItems(items: any[], channelId: string, channel: string): CreatorItem[] {
  const out: CreatorItem[] = [];
  const one = (c: any) => {
    if (!c) return;
    if (c.lockupViewModel) {
      const l = c.lockupViewModel;
      if (l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
        const v = tabVideo(l, channelId, channel);
        if (v) out.push({ type: "track", track: v });
      } else {
        const p = parseLockupPlaylist(l);
        if (p) out.push({ type: "playlist", playlist: p });
      }
    } else if (c.shortsLockupViewModel) {
      const v = shortsItem(c.shortsLockupViewModel, channelId, channel);
      if (v) out.push({ type: "track", track: v });
    } else if (c.playlistRenderer) {
      const r = releaseRenderer(c.playlistRenderer);
      if (r) out.push({ type: "release", release: r });
    } else if (c.videoRenderer?.videoId) {
      const vr = c.videoRenderer;
      out.push({ type: "track", track: { id: vr.videoId, title: decodeTitle(textOf(vr.title)), channel, channelId,
                 duration: parseDuration(textOf(vr.lengthText)), thumbnail: pickThumb(vr.thumbnail?.thumbnails),
                 age: textOf(vr.publishedTimeText), views: textOf(vr.viewCountText) } });
    } else if (c.gridRenderer) c.gridRenderer.items?.forEach(one);
    else if (c.itemSectionRenderer) c.itemSectionRenderer.contents?.forEach(one);
  };
  for (const it of items || []) one(it?.richItemRenderer?.content ?? it);
  return out;
}

export interface TabSort { label: string; token: string; selected: boolean }
export interface TabPage { items: CreatorItem[]; continuation: string; sorts: TabSort[] }

function sortsOf(header: any): TabSort[] {
  const chips = header?.chipBarViewModel?.chips || header?.feedFilterChipBarRenderer?.contents || [];
  const out: TabSort[] = [];
  for (const c of chips) {
    const vm = c?.chipViewModel, old = c?.chipCloudChipRenderer;
    const token = vm?.tapCommand?.innertubeCommand?.continuationCommand?.token
      || old?.navigationEndpoint?.continuationCommand?.token || "";
    const label = vm?.text || textOf(old?.text);
    if (label && token) out.push({ label, token, selected: (vm?.selected ?? old?.isSelected) === true });
  }
  return out;
}

/** The selected tab of a channel browse: its items, its next page and its sort chips. */
export function parseChannelTab(data: any, channelId: string): TabPage {
  const web = parseWebChannelPage(data);
  const name = web.musicArtistName || web.name;
  for (const t of data?.contents?.twoColumnBrowseResultsRenderer?.tabs || []) {
    const r = t?.tabRenderer;
    if (!r?.selected) continue;
    const grid = r.content?.richGridRenderer;
    if (grid) return { items: tabItems(grid.contents, channelId, name), continuation: extractContinuationToken(grid.contents || []) || "",
                       sorts: sortsOf(grid.header) };
    const list = r.content?.sectionListRenderer?.contents || [];
    const inner = list.flatMap((s: any) => s?.itemSectionRenderer?.contents || []);
    const token = extractContinuationToken(list) || extractContinuationToken(inner)
      || extractContinuationToken(inner.flatMap((x: any) => x?.gridRenderer?.items || [])) || "";
    return { items: tabItems(inner, channelId, name), continuation: token, sorts: [] };
  }
  return { items: [], continuation: "", sorts: [] };
}

/** A tab's next page, or the page a sort chip reloads. */
export function parseChannelTabContinuation(data: any, channelId: string, channel: string): TabPage {
  const items: CreatorItem[] = [];
  let continuation = "";
  let sorts: TabSort[] = [];
  for (const a of [...(data?.onResponseReceivedActions || []), ...(data?.onResponseReceivedEndpoints || [])]) {
    const list = a?.appendContinuationItemsAction?.continuationItems || a?.reloadContinuationItemsCommand?.continuationItems;
    if (!Array.isArray(list)) continue;
    if (a.reloadContinuationItemsCommand?.slot === "RICH_GRID_SLOT_HEADER") {
      for (const x of list) if (x?.chipBarViewModel || x?.feedFilterChipBarRenderer) sorts = sortsOf(x);
      continue;
    }
    items.push(...tabItems(list, channelId, channel));
    continuation = extractContinuationToken(list) || continuation;
  }
  return { items, continuation, sorts };
}

/** A whole discography list (Albums or Singles & EPs), from the section's more link. */
/** lang: the creator's own language (Creator.lang); the titles come from it, the kinds stay the user's. */
export async function discography(browseId: string, params: string, who: Ident, lang = ""): Promise<CreatorRelease[]> {
  const body = { browseId, ...(params ? { params } : {}) };
  const [mine, orig] = await Promise.all([net.music(body, who),
                                          lang ? net.music(body, who, lang).catch(() => null) : Promise.resolve(null)]);
  const list = parseDiscography(mine);
  if (!orig) return list;
  const title = new Map(parseDiscography(orig).map((r) => [r.browseId || r.playlistId, r.title]));
  return list.map((r) => ({ ...r, title: title.get(r.browseId || r.playlistId) || r.title }));
}

/** One YouTube channel tab, first page. */
export async function channelTab(id: string, tab: ChannelTabKey, who: Ident): Promise<TabPage> {
  const r = await resolveFull(id, who);
  const params = r.web?.tabs[tab];
  if (!params) return { items: [], continuation: "", sorts: [] };
  return parseChannelTab(await net.web({ browseId: r.webId, params }, who), r.webId);
}

/** The page after a tab's token, or what a sort chip's token reloads. */
export async function channelTabMore(id: string, token: string, who: Ident): Promise<TabPage> {
  const r = await resolveFull(id, who);
  return parseChannelTabContinuation(await net.web({ continuation: token }, who), r.webId, r.creator.name);
}

