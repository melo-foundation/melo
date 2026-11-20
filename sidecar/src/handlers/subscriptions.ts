// RPCs for subscriptions: the lists melo keeps per identity.
import { method, notify } from "../rpc";
import { loadSettings } from "../settings";
import * as subs from "../subscriptions";
import * as it from "../innertube";
import * as yt from "../yt-subscriptions";
import type { CookieSource } from "../settings";
import * as feed from "../feed";
import { net as creatorNet, resolveFull, onCreatorPage, originalLanguage } from "../creators";
import { LinkQueue, linksOf, type ArtistIds, type LinkNet, type LinkItem } from "../link-ids";

import { log } from "../rpc";
import { planSubscribe, planUnsubscribe, modeOf, type Target } from "../subscribe-flow";
import * as reader from "../subs-reader";
import { readFileSync } from "fs";
import { writeFileAtomic } from "../atomic";
import { findChannels } from "../subs-find";

export function currentIdentity(): subs.Identity {
  const s = loadSettings();
  return subs.identityOf(s.cookieSource, s.browser, s.cookieProfile);
}

// "every" is the list on every account; anything else is the current identity's
const keyOf = (scope: unknown) => scope === "every" ? subs.EVERY : currentIdentity().key;
const changed = () => notify("subs/changed", { identity: currentIdentity().key });

function who(): [CookieSource, string, string] {
  const s = loadSettings();
  return [s.cookieSource, s.browser, s.cookieProfile];
}

/** Only a signed-in browser has a real list; a guest profile keeps melo's own, signed in or not. */
export async function isSignedInBrowser(id: subs.Identity): Promise<boolean> {
  if (id.kind !== "browser") return false;
  const cookies = await it.resolveCookies("browser", id.browser, "").catch(() => []);
  return it.hasAuthCookie(cookies);
}

/** The real list of a signed-in browser: the copy on disk while fresh, else read again; null when not signed in. */
export async function youtubeList(id: subs.Identity, fresh: boolean): Promise<{ channels: subs.StoredChannel[]; at: number } | null> {
  if (!(await isSignedInBrowser(id))) return null;
  const c = yt.cachedYoutubeList(id.key);
  if (c && !fresh && Date.now() - c.at < yt.YT_LIST_TTL_MS) return c;
  try {
    const channels = await yt.fetchYoutubeList(who());
    yt.storeYoutubeList(id.key, channels);
    return { channels, at: Date.now() };
  } catch {
    return c;   // YouTube not reached: the last copy, with its age
  }
}

// the feed refreshes every 30 minutes while melo runs
const FEED_TIMER_MS = 30 * 60_000;

async function rowsNow(fresh = false) {
  const id = currentIdentity();
  const real = await youtubeList(id, fresh);
  return { id, signedIn: real !== null, rows: subs.rowsFor(id, real?.channels ?? null) };
}

/** One line a refresh: channels asked, answered, failed and why, items, time. */
export function refreshLine(identity: string, channels: number, r: feed.RefreshResult, items: number, youtube: string): string {
  const reasons = new Map<string, number>();
  for (const e of r.errors) reasons.set(e.reason, (reasons.get(e.reason) ?? 0) + 1);
  const why = [...reasons].map(([k, n]) => `${k} ×${n}`).join(", ");
  const ids = r.errors.slice(0, 6).map((e) => e.channelId).join(" ") + (r.errors.length > 6 ? " …" : "");
  return `[subs] refresh ${identity}: ${channels} channels, ${r.asked} asked, ${r.answered} answered`
    + (r.byTab ? ` (${r.byTab} by Videos tab)` : "")
    + `, ${r.failed} failed${why ? ` (${why}: ${ids})` : ""}, ${r.skipped} not due`
    + (r.outage ? ", YouTube not reachable" : "") + youtube
    + `, ${items} items, ${r.newItems} new, ${r.filled} filled, in ${(r.ms / 1000).toFixed(1)} s`;
}

/** Read what is due, then the identity's merged feed; written to disk for the next open. */
export async function refreshFeed(force: boolean): Promise<feed.FeedView & { result?: feed.RefreshResult }> {
  const { id, signedIn, rows } = await rowsNow();
  let youtube = "";
  if (signedIn) {
    await feed.refreshYoutubeFeed(id.key, force)
      .then((read) => { youtube = read ? ", YouTube feed read" : ""; })
      .catch((e) => { youtube = `, YouTube feed failed (${String(e)})`; });
  }
  const ids = feed.rssChannels(rows, signedIn);
  const result = await feed.refreshChannels(ids, force);
  const view = feed.feedFor(id, rows, signedIn);
  feed.storeFeed(id.key, view);
  if (result.asked || result.outage || youtube) log(refreshLine(id.key, ids.length, result, view.items.length, youtube));
  return { ...view, result };
}

// background refreshes asked for and not yet announced: refreshing from the
// moment one is asked, not from when its list is read
let background = 0;
export function refreshingNow(): boolean { return background > 0 || feed.refreshing(); }

export function refreshInBackground(force: boolean): Promise<void> {
  background++;
  return refreshFeed(force)
    .catch((e) => { log(`[subs] refresh failed: ${String(e)}`); return null; })
    .then((v) => {
      background--;
      notify("subs/feedChanged", { identity: currentIdentity().key, count: v ? v.items.length : -1 });
    });
}

// links learnt from YouTube Music: kept forever in links.json, {} for a plain channel
function noteLinks(asked: string, p: ArtistIds | null, item?: LinkItem): { reask?: string } | void {
  // the own-script re-ask answers the name alone
  if (item?.hl) { if (p?.name) { subs.setName(idsNamed(asked, p), p.name); changedSoon(); } return; }
  const links = linksOf(asked, p);
  let touched = subs.setLinks(asked, links);
  // the subscribe target learns its Topic id too
  if (p?.header === "immersive" && p.subscribeId && p.subscribeId !== asked)
    touched = subs.setLinks(p.subscribeId, linksOf(p.subscribeId, p)) || touched;
  if (touched) changedSoon();
  if (!p?.name || p.header !== "immersive" && p.header !== "visual") return;
  // a romanised name for a creator its list names in CJK: one more request, in its own script
  if (p.lang && item?.hint && originalLanguage([item.hint]) && !originalLanguage([p.name])) return { reask: p.lang };
  subs.setName(idsNamed(asked, p), p.name);
  changedSoon();
}
const idsNamed = (asked: string, p: ArtistIds) => [asked, p.subscribeId, p.topicId].filter(Boolean);
let changeTimer: ReturnType<typeof setTimeout> | null = null;
function changedSoon(): void {
  if (changeTimer) return;
  changeTimer = setTimeout(() => { changeTimer = null; changed(); }, 1000);
  changeTimer.unref?.();
}

let links = new LinkQueue(noteLinks);
/** @internal tests */
export function setLinkNetForTest(n: LinkNet | null): LinkQueue {
  links = n ? new LinkQueue(noteLinks, n) : new LinkQueue(noteLinks);
  return links;
}

/** The rows that came without their other ids, swept in the background. */
export function linkRows(rows: subs.SubscriptionRow[]): Promise<void> {
  const todo = [...new Set([...subs.unlinked(rows), ...rows.filter((r) => !subs.hasName(r.id)).map((r) => r.id)])];
  return links.sweep(todo, Object.fromEntries(rows.map((r) => [r.id, r.listed ?? r.name])));
}

/** A song's creators, by the ids its track names: the ones melo knows nothing of are looked up. */
export function learnIds(ids: string[], rows: subs.SubscriptionRow[]): Promise<void> {
  const known = new Set(rows.flatMap((r) => subs.idsOf(r)));
  return links.learn(ids.filter((id) => /^UC[\w-]{22}$/.test(id) && !known.has(id) && !subs.hasLinks(id)));
}

function channelOf(c: any): subs.StoredChannel {
  const id = String(c?.id ?? c?.channelId ?? "");
  if (!/^UC[\w-]{22}$/.test(id)) throw new Error("not a channel id");
  const ids: subs.LinkedIds = {};
  for (const k of ["oac", "topic", "artist"] as const) if (typeof c?.ids?.[k] === "string") ids[k] = c.ids[k];
  return { id, name: String(c?.name ?? ""), addedAt: Date.now(), ...(c?.avatar ? { avatar: String(c.avatar) } : {}),
           ...(c?.kind ? { kind: c.kind } : {}), ...(Object.keys(ids).length ? { ids } : {}) };
}

async function flow(raw: unknown, on: boolean, rawTarget: unknown): Promise<{ ok?: boolean; ask?: boolean; where?: string; error?: string }> {
  let ch = channelOf(raw);
  // a subscribe goes to the creator's subscribe target (an artist's OAC, not
  // its Topic channel) and keeps every id it has; the creator is cached
  if (on) {
    const c = await resolveFull(ch.id, who()).then((r) => r.creator).catch(() => null);
    if (c) ch = { ...ch, id: c.id, name: c.name || ch.name, kind: c.kind,
                  ...(c.avatar ? { avatar: c.avatar } : {}),
                  ids: { ...(c.ids.oac ? { oac: c.ids.oac } : {}), ...(c.ids.topic ? { topic: c.ids.topic } : {}),
                         ...(c.ids.artist ? { artist: c.ids.artist } : {}) } };
  }
  const target = rawTarget === "youtube" || rawTarget === "melo" || rawTarget === "every" ? rawTarget as Target : undefined;
  const { id, signedIn, rows } = await rowsNow();
  const state = subs.stateOf(rows, ch);
  const mode = modeOf(loadSettings().subscribeMode);
  const step = on ? planSubscribe(signedIn, mode, state, target) : planUnsubscribe(signedIn, mode, state, target);
  const real = state.id ?? ch.id;
  switch (step.do) {
    case "ask": return { ask: true };
    case "nothing": return { ok: true, where: "nothing" };
    case "youtube-subscribe":
    case "youtube-unsubscribe": {
      const yes = step.do === "youtube-subscribe";
      const ok = await yt.setYoutubeSubscription(yes ? ch.id : real, yes, who());
      if (!ok) return { ok: false, error: "YouTube did not take it" };
      yt.patchYoutubeList(id.key, yes ? ch : { ...ch, id: real }, yes);
      if (yes) subs.unhide(id.key, subs.idsOf(ch));
      // off YouTube is off in melo too: melo's own copy under it would keep it subscribed
      else for (const i of new Set([real, ...subs.idsOf(ch)])) subs.removeChannel(id.key, i);
      break;
    }
    case "unhide": subs.unhide(id.key, [...subs.idsOf(ch), real]); break;
    case "hide": subs.hide(id.key, real); break;
    case "add": subs.addChannel(step.list === "every" ? subs.EVERY : id.key, ch); break;
    case "remove": for (const i of new Set([real, ...subs.idsOf(ch)])) subs.removeChannel(step.list === "every" ? subs.EVERY : id.key, i); break;
  }
  changed();
  return { ok: true, where: step.do };
}

let pruned = false;
export function registerSubscriptionHandlers(): void {
  pruned = false;
  // every artist page melo opens links its ids for free
  onCreatorPage((asked, p) => noteLinks(asked, p));

  // channel tabs and RSS are read without cookies: no identity is involved
  feed.setFeedNet({
    // in English: the feed reads its ages ("3 days ago")
    videosTab: (id) => creatorNet.web({ browseId: id, params: feed.VIDEOS_TAB }, ["none", "", ""], "en"),
    youtubeFeed: async () => (await yt.fetchYoutubeFeed(who())).items,
  });
  setInterval(() => {
    rowsNow().then(({ rows }) => { if (rows.length && !refreshingNow()) void refreshInBackground(false); }).catch(() => {});
  }, FEED_TIMER_MS).unref?.();

  // the feed as cached, at once; refresh reads what is due and announces subs/feedChanged
  method("subs/feed", async ({ refresh, force }) => {
    const { id, signedIn, rows } = await rowsNow();
    // nothing due: no refresh, so a page shown again does not flash a busy state
    if (refresh && (force === true || feed.anyDue(feed.rssChannels(rows, signedIn)) || (signedIn && feed.youtubeFeedDue(id.key))))
      void refreshInBackground(force === true);
    return { ...feed.feedFor(id, rows, signedIn), refreshing: refreshingNow() };
  });
  // a refresh, waited for
  method("subs/refresh", ({ force }) => refreshFeed(force === true));

  // a menu's creator that no row names yet: looked up once, ahead of the sweep
  method("subs/learn", async ({ ids }) => {
    const { rows } = await rowsNow();
    void learnIds(Array.isArray(ids) ? ids.map(String) : [], rows);
    return {};
  });
  // the sweep waits while something plays
  method("subs/playing", ({ on }) => { links.setPlaying(on === true); return {}; });
  // one creator's state for the current identity
  method("subs/state", async ({ channel }) => {
    const { signedIn, rows } = await rowsNow();
    return { ...subs.stateOf(rows, channelOf(channel)), signedIn, mode: modeOf(loadSettings().subscribeMode) };
  });
  // the Subscribe flow; { ask: true } when the identity and the setting leave the choice to the person
  method("subs/subscribe", ({ channel, target }) => flow(channel, true, target));
  method("subs/unsubscribe", ({ channel, target }) => flow(channel, false, target));

  // every subscription the current identity has, merged; fresh re-reads the real list
  method("subs/list", async ({ fresh }) => {
    const id = currentIdentity();
    const real = await youtubeList(id, fresh === true);
    // once a session: links of channels no identity lists any more
    if (!pruned) { pruned = true; subs.pruneLinks(); }
    const rows = subs.rowsFor(id, real?.channels ?? null);
    void linkRows(rows);
    return { identity: id, signedIn: real !== null, youtubeAt: real?.at ?? 0, rows };
  });
  // on YouTube itself, one channel; the copy of the real list follows
  method("subs/youtubeSet", async ({ channel, on }) => {
    const id = currentIdentity();
    if (!(await isSignedInBrowser(id))) return { ok: false, error: "not signed in" };
    const ok = await yt.setYoutubeSubscription(String(channel?.id ?? ""), on === true, who());
    if (ok) {
      yt.patchYoutubeList(id.key, { id: channel.id, name: String(channel.name ?? ""), addedAt: Date.now(),
                                    ...(channel.avatar ? { avatar: channel.avatar } : {}) }, on === true);
      changed();
    }
    return { ok };
  });

  method("subs/local", ({ scope }) => ({ identity: currentIdentity(), list: subs.getList(keyOf(scope)) }));
  method("subs/add", ({ channel, scope }) => {
    const added = subs.addChannel(keyOf(scope), channel);
    changed();
    return { added };
  });
  method("subs/remove", ({ id, scope }) => {
    const removed = subs.removeChannel(keyOf(scope), String(id ?? ""));
    changed();
    return { removed };
  });
  method("subs/hide", ({ id }) => { subs.hide(currentIdentity().key, String(id ?? "")); changed(); return {}; });
  method("subs/unhide", ({ ids }) => {
    subs.unhide(currentIdentity().key, Array.isArray(ids) ? ids.map(String) : []);
    changed();
    return {};
  });
  method("subs/export", ({ scope }) => ({ text: subs.exportList(keyOf(scope)) }));
  method("subs/import", ({ text, scope }) => {
    const added = subs.importList(keyOf(scope), String(text ?? ""));
    if (added) changed();
    return { added };
  });

  // ---- the Subscriptions page: groups and seen state, per identity, local only ----
  // identity is the key the state was read under, so a write that lands after
  // a switch goes to the identity it belongs to
  const readerKey = (identity: unknown) => typeof identity === "string" && identity ? identity : currentIdentity().key;
  method("subs/reader", ({ identity }) => ({ identity: readerKey(identity), state: reader.readState(readerKey(identity)) }));
  method("subs/readerSet", ({ identity, state }) => ({ state: reader.writeState(readerKey(identity), state) }));
  // Import… and Export… from the page: a file the portal picked
  method("subs/importFile", ({ path, scope }) => {
    const added = subs.importList(keyOf(scope), readFileSync(String(path ?? ""), "utf-8"));
    if (added) changed();
    return { added };
  });
  method("subs/exportFile", ({ path, scope }) => {
    writeFileAtomic(String(path ?? ""), subs.exportList(keyOf(scope)), 0o644);
    return {};
  });
  // Add channel: an id, URL, @handle or a search
  method("subs/find", async ({ text }) => ({ channels: await findChannels(String(text ?? "")) }));
}

/** A guest profile renamed or deleted takes its list with it. */
export function profileRenamed(oldName: string, newName: string): void {
  subs.renameIdentity(`guest:${oldName}`, `guest:${newName}`);
  reader.renameState(`guest:${oldName}`, `guest:${newName}`);
}
export function profileDeleted(name: string): void {
  subs.deleteIdentity(`guest:${name}`);
  reader.deleteState(`guest:${name}`);
}
