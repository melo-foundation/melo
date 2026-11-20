import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: { thumbQuality: "medium" } }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));

import { setEnv } from "./env";
import * as feed from "./feed";
import * as subs from "./subscriptions";
import type { FeedItem } from "./feed-item";

const OAC = "UCUDVBtnOQi4c7E8jebpjc9Q";
const ch = (n: number) => "UC" + String(n).padStart(22, "x");
const rssXml = readFileSync(join(__dirname, "..", "test-fixtures", "feed", "rss-oac.xml"), "utf-8");
const videosTab = JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "creators", "web-videos.json"), "utf-8"));

const entry = (id: string, at: string, title = "Song " + id, short = false) => `<entry><yt:videoId>${id}</yt:videoId>
  <title>${title}</title><link rel="alternate" href="https://www.youtube.com/${short ? "shorts/" + id : "watch?v=" + id}"/>
  <author><name>Chan</name></author><published>${at}</published></entry>`;
const xml = (...entries: string[]) => `<feed>${entries.join("")}</feed>`;

let now = Date.UTC(2026, 9, 21, 12);
const asked: string[] = [];
const tabs: string[] = [];
let answers: Record<string, { status: number; text: string }> = {};

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "melo-feed-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  subs.forgetListsForTest();
  feed.forgetFeedStateForTest();
  asked.length = 0; tabs.length = 0; answers = {};
  now = Date.UTC(2026, 9, 21, 12);
  feed.setFeedNet({
    rss: async (id) => { asked.push(id); return answers[id] ?? { status: 404, text: "" }; },
    videosTab: async (id) => { tabs.push(id); return videosTab; },
    youtubeFeed: async () => [],
    sleep: async () => {},
    now: () => now,
  });
});
afterAll(() => feed.setFeedNet(null));

describe("RSS", () => {
  it("reads entries, marks Shorts by their link and keeps the publish time", () => {
    const items = feed.parseRss(rssXml, OAC);
    expect(items.length).toBe(3);
    expect(items[0]).toMatchObject({ id: "1fHCMOOUsso", short: true, channel: "Oasis", channelId: OAC, source: "rss",
                                     publishedAt: Date.parse("2026-10-17T10:37:27+00:00") });
    expect(items[2].short).toBeUndefined();
    expect(items[1].title).toContain("Cigarettes & Alcohol");
    expect(items[0].views).toBe("52K views");
  });
});

describe("refresh", () => {
  it("reads RSS, then the Videos tab only for channels with new long uploads", async () => {
    answers[OAC] = { status: 200, text: rssXml };
    answers[ch(1)] = { status: 200, text: xml(entry("short000001", "2026-10-20T00:00:00Z", "S", true)) };
    const r = await feed.refreshChannels([OAC, ch(1)]);
    expect(r).toMatchObject({ asked: 2, failed: 0, filled: 1, outage: false });
    expect(tabs).toEqual([OAC]);
    // the tab gave the long upload its length
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: OAC, name: "Oasis" });
    const v = feed.feedFor(id, subs.rowsFor(id, null), false);
    expect(v.items.find((x) => x.id === "3ggG76Ghq4U")?.duration).toBe(290);
  });

  it("skips channels read within the threshold, and reads them once it passes", async () => {
    answers[ch(1)] = { status: 200, text: xml(entry("aaaaaaaaaaa", "2026-10-20T00:00:00Z")) };
    await feed.refreshChannels([ch(1)]);
    const r = await feed.refreshChannels([ch(1)]);
    expect(r).toMatchObject({ asked: 0, skipped: 1 });
    now += feed.CHANNEL_REFRESH_MS;
    await feed.refreshChannels([ch(1)]);
    expect(asked).toEqual([ch(1), ch(1)]);
  });

  it("no new uploads, no Videos tab", async () => {
    answers[ch(1)] = { status: 200, text: xml(entry("aaaaaaaaaaa", "2026-10-20T00:00:00Z")) };
    await feed.refreshChannels([ch(1)]);
    now += feed.CHANNEL_REFRESH_MS;
    await feed.refreshChannels([ch(1)]);
    expect(tabs).toEqual([ch(1)]);
  });

  it("asks at most four at once", async () => {
    let inFlight = 0, most = 0;
    feed.setFeedNet({
      rss: async () => { inFlight++; most = Math.max(most, inFlight); await new Promise((ok) => setTimeout(ok, 2)); inFlight--; return { status: 200, text: xml() }; },
      sleep: async () => {}, now: () => now,
    });
    await feed.refreshChannels(Array.from({ length: 10 }, (_, i) => ch(i)));
    expect(most).toBe(feed.CONCURRENCY);
  });

  it("a 404 or a 500 is asked again", async () => {
    let n = 0;
    feed.setFeedNet({ rss: async (i) => { asked.push(i); return ++n < 3 ? { status: n === 1 ? 404 : 500, text: "" } : { status: 200, text: xml(entry("aaaaaaaaaaa", "2026-10-20T00:00:00Z")) }; },
                      videosTab: async () => null, sleep: async () => {}, now: () => now });
    const r = await feed.refreshChannels([ch(1)]);
    expect(r).toMatchObject({ asked: 1, answered: 1, failed: 0 });
    expect(asked).toEqual([ch(1), ch(1), ch(1)]);
  });

  it("a channel RSS does not answer for comes from its Videos tab, its ages approximate", async () => {
    const r = await feed.refreshChannels([OAC]);
    expect(r).toMatchObject({ asked: 1, answered: 1, byTab: 1, failed: 0 });
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: OAC, name: "Oasis" });
    const v = feed.feedFor(id, subs.rowsFor(id, null), false);
    expect(v.failed).toEqual([]);
    const x = v.items.find((i) => i.id === "3ggG76Ghq4U")!;
    expect(x).toMatchObject({ duration: 290, approximate: true, source: "tab", channelId: OAC });
    expect(x.publishedAt).toBe(now - 10 * 86400_000);
  });

  it("a time RSS gave stays when the Videos tab reads the channel next", async () => {
    answers[OAC] = { status: 200, text: xml(entry("3ggG76Ghq4U", "2026-10-10T08:00:00Z", "Exact")) };
    await feed.refreshChannels([OAC]);
    answers = {};
    await feed.refreshChannels([OAC], true);
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: OAC, name: "Oasis" });
    const x = feed.feedFor(id, subs.rowsFor(id, null), false).items.find((i) => i.id === "3ggG76Ghq4U")!;
    expect(x.publishedAt).toBe(Date.parse("2026-10-10T08:00:00Z"));
    expect(x.approximate).toBeUndefined();
    expect(x.duration).toBe(290);
  });

  it("RSS failing for most channels is not an outage while the Videos tab answers", async () => {
    const r = await feed.refreshChannels(Array.from({ length: 20 }, (_, i) => ch(i)));
    expect(r).toMatchObject({ asked: 20, answered: 20, failed: 0, outage: false });
    // RSS rests, the tab reads on
    asked.length = 0; tabs.length = 0;
    now += feed.CHANNEL_REFRESH_MS;
    await feed.refreshChannels([ch(1)]);
    expect(asked).toEqual([]);
    expect(tabs).toEqual([ch(1)]);
  });

  it("neither RSS nor the Videos tab answering is an outage: the rest are not asked, the cache stays, and the feed rests", async () => {
    answers[ch(0)] = { status: 200, text: xml(entry("aaaaaaaaaaa", "2026-10-20T00:00:00Z")) };
    await feed.refreshChannels([ch(0)]);
    answers = {};
    feed.setFeedNet({ rss: async (i) => { asked.push(i); return { status: 404, text: "" }; }, videosTab: async () => null,
                      sleep: async () => {}, now: () => now });
    now += feed.CHANNEL_REFRESH_MS;
    const r = await feed.refreshChannels(Array.from({ length: 20 }, (_, i) => ch(i)));
    expect(r.outage).toBe(true);
    expect(r.asked).toBeLessThan(20);
    expect(r.errors[0].reason).toBe("404, Videos tab failed");
    const id = subs.identityOf("none", "", "");
    subs.addChannel(id.key, { id: ch(0), name: "Zero" });
    const v = feed.feedFor(id, subs.rowsFor(id, null), false);
    expect(v.items.map((x) => x.id)).toEqual(["aaaaaaaaaaa"]);
    expect(v.outage).toBe(true);
    asked.length = 0;
    expect((await feed.refreshChannels([ch(1)])).outage).toBe(true);
    expect(asked).toEqual([]);
    now += feed.OUTAGE_BACKOFF_MS;
    await feed.refreshChannels([ch(1)]);
    expect(asked.length).toBeGreaterThan(0);
  });

  it("a request with no answer fails after the timeout instead of holding the refresh", async () => {
    feed.setFeedNet({ rss: () => new Promise(() => {}), videosTab: () => new Promise(() => {}),
                      sleep: async () => {}, now: () => now, timeoutMs: 20 });
    const r = await feed.refreshChannels([ch(1)]);
    expect(r).toMatchObject({ asked: 1, failed: 1 });
    expect(r.errors[0].reason).toBe("timeout, Videos tab failed");
    expect(feed.refreshing()).toBe(false);
  }, 2000);

  it("an answer that is not a feed, or an empty feed, leaves the channel's uploads", async () => {
    answers[ch(1)] = { status: 200, text: xml(entry("aaaaaaaaaaa", "2026-10-20T00:00:00Z")) };
    await feed.refreshChannels([ch(1)]);
    feed.setFeedNet({ rss: async () => ({ status: 200, text: "<html>consent</html>" }), videosTab: async () => null,
                      sleep: async () => {}, now: () => now });
    const r = await feed.refreshChannels([ch(1)], true);
    expect(r.errors[0]?.reason).toBe("not a feed, Videos tab failed");
    feed.setFeedNet({ rss: async () => ({ status: 200, text: xml() }), videosTab: async () => null, sleep: async () => {}, now: () => now });
    await feed.refreshChannels([ch(1)], true);
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: ch(1), name: "One" });
    expect(feed.feedFor(id, subs.rowsFor(id, null), false).items.map((x) => x.id)).toEqual(["aaaaaaaaaaa"]);
  });

  it("a channel asked for while a refresh runs is read once it ends", async () => {
    let release = () => {};
    const gate = new Promise<void>((ok) => { release = ok; });
    feed.setFeedNet({ rss: async (i) => { asked.push(i); await gate; return { status: 200, text: xml() }; }, videosTab: async () => null,
                      sleep: async () => {}, now: () => now });
    const first = feed.refreshChannels([ch(1)]);
    await Promise.resolve();
    const second = feed.refreshChannels([ch(1), ch(2)]);
    release();
    await first;
    const r = await second;
    expect(asked).toEqual([ch(1), ch(2)]);
    expect(r.asked).toBe(1);
  });

  it("the cache is on disk: a restart opens the same feed", async () => {
    answers[ch(1)] = { status: 200, text: xml(entry("aaaaaaaaaaa", "2026-10-20T00:00:00Z")) };
    await feed.refreshChannels([ch(1)]);
    feed.forgetFeedStateForTest();
    subs.forgetListsForTest();
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: ch(1), name: "One" });
    expect(feed.feedFor(id, subs.rowsFor(id, null), false).items.length).toBe(1);
  });
});

describe("the merged feed", () => {
  it("newest first, each upload credited to its subscription, every-account included, unread channels counted", async () => {
    answers[ch(1)] = { status: 200, text: xml(entry("aaaaaaaaaa1", "2026-10-18T00:00:00Z"), entry("aaaaaaaaaa2", "2026-10-20T00:00:00Z")) };
    answers[ch(2)] = { status: 200, text: xml(entry("bbbbbbbbbb1", "2026-10-19T00:00:00Z")) };
    await feed.refreshChannels([ch(1), ch(2)]);
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: ch(1), name: "One" });
    subs.addChannel(subs.EVERY, { id: ch(2), name: "Two" });
    subs.addChannel(id.key, { id: ch(3), name: "Unread" });
    const v = feed.feedFor(id, subs.rowsFor(id, null), false);
    expect(v.items.map((x) => [x.id, x.subscriptionId, x.origin])).toEqual([
      ["aaaaaaaaaa2", ch(1), "melo"], ["bbbbbbbbbb1", ch(2), "every"], ["aaaaaaaaaa1", ch(1), "melo"]]);
    expect(v.notLoaded).toBe(1);
  });

  it("an OAC's video and its Topic channel's art track are one item", () => {
    const rows: subs.SubscriptionRow[] = [{ id: ch(1), name: "Artist", ids: { oac: ch(1), topic: ch(2) }, origin: "melo", hidden: false, addedAt: 0 }];
    const yt: FeedItem[] = [
      { id: "omv00000001", title: "Song (Official Video)", channel: "Artist", channelId: ch(1), thumbnail: "", duration: 0, publishedAt: now - 1000, source: "youtube" },
      { id: "atv00000001", title: "Song", channel: "Artist - Topic", channelId: ch(2), thumbnail: "", duration: 200, publishedAt: now - 2000, source: "youtube" },
    ];
    feed.setFeedNet({ youtubeFeed: async () => yt, now: () => now, sleep: async () => {} });
    const id = subs.identityOf("browser", "firefox", "");
    return feed.refreshYoutubeFeed(id.key).then(() => {
      const v = feed.feedFor(id, rows, true);
      expect(v.items.map((x) => x.id)).toEqual(["omv00000001"]);
      expect(v.items[0].duration).toBe(200);
    });
  });

  it("a signed-in browser: YouTube's feed, its own additions by RSS, minus hidden channels", async () => {
    const yt: FeedItem[] = [
      { id: "real0000001", title: "R1", channel: "Real", channelId: ch(1), thumbnail: "", duration: 60, publishedAt: now - 1000, source: "youtube" },
      { id: "hidden00001", title: "H1", channel: "Hidden", channelId: ch(2), thumbnail: "", duration: 60, publishedAt: now - 500, source: "youtube" },
    ];
    feed.setFeedNet({ youtubeFeed: async () => yt, rss: async (i) => { asked.push(i); return answers[i] ?? { status: 404, text: "" }; },
                      videosTab: async () => null, now: () => now, sleep: async () => {} });
    answers[ch(3)] = { status: 200, text: xml(entry("local000001", "2026-10-21T11:00:00Z")) };
    const id = subs.identityOf("browser", "firefox", "");
    subs.addChannel(id.key, { id: ch(3), name: "Local" });
    subs.hide(id.key, ch(2));
    const rows = subs.rowsFor(id, [{ id: ch(1), name: "Real", addedAt: 0 }, { id: ch(2), name: "Hidden", addedAt: 0 }]);
    await feed.refreshYoutubeFeed(id.key);
    await feed.refreshChannels(feed.rssChannels(rows, true));
    expect(asked).toEqual([ch(3)]);
    const v = feed.feedFor(id, rows, true);
    expect(v.items.map((x) => [x.id, x.origin])).toEqual([["real0000001", "youtube"], ["local000001", "melo"]]);
    // its own feed is read again only after the threshold
    expect(await feed.refreshYoutubeFeed(id.key)).toBe(false);
    now += feed.YOUTUBE_FEED_REFRESH_MS;
    expect(await feed.refreshYoutubeFeed(id.key)).toBe(true);
  });
});

describe("channel names", () => {
  // 佐藤乃子 as YouTube and its RSS name her; her row as melo resolved it
  const jp = (id: string, at: string) => entry(id, at).replace("<name>Chan</name>", "<name>佐藤乃子</name>");

  it("an upload read by RSS shows its subscription's name, not the RSS author", async () => {
    answers[ch(1)] = { status: 200, text: xml(jp("aaaaaaaaaa1", "2026-10-20T00:00:00Z")) };
    await feed.refreshChannels([ch(1)]);
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: ch(1), name: "sato noco" });
    expect(feed.feedFor(id, subs.rowsFor(id, null), false).items[0].channel).toBe("sato noco");
  });

  it("a row without a name keeps the RSS author", async () => {
    answers[ch(1)] = { status: 200, text: xml(jp("aaaaaaaaaa1", "2026-10-20T00:00:00Z")) };
    await feed.refreshChannels([ch(1)]);
    const id = subs.identityOf("guest", "", "A");
    subs.addChannel(id.key, { id: ch(1), name: "" });
    expect(feed.feedFor(id, subs.rowsFor(id, null), false).items[0].channel).toBe("佐藤乃子");
  });

  it("YouTube's own feed: a channel's upload takes the row's name, a collab byline stays", async () => {
    const yt: FeedItem[] = [
      { id: "solo0000001", title: "S", channel: "TAK / DORIDORI", channelId: ch(1), thumbnail: "", duration: 60, publishedAt: now - 1000, source: "youtube" },
      { id: "collab00001", title: "C", channel: "HoYoFair & TAK", channelId: ch(1), thumbnail: "", duration: 60, publishedAt: now - 2000, source: "youtube" },
    ];
    feed.setFeedNet({ youtubeFeed: async () => yt, now: () => now, sleep: async () => {} });
    const id = subs.identityOf("browser", "firefox", "");
    await feed.refreshYoutubeFeed(id.key);
    const rows: subs.SubscriptionRow[] = [{ id: ch(1), name: "タク", listed: "TAK / DORIDORI", origin: "youtube", hidden: false, addedAt: 0 }];
    expect(feed.feedFor(id, rows, true).items.map((x) => x.channel)).toEqual(["タク", "HoYoFair & TAK"]);
  });
});

describe("RSS titles", () => {
  it("reads a stored title the way every other source does", () => {
    const items = feed.parseRss(xml(entry("-VjYd81vSOU", "2026-10-20T00:00:00+00:00", "Promise { &amp;lt;pending&amp;gt; } &amp;amp;lt;")), OAC);
    expect(items[0].title).toBe("Promise { <pending> } &lt;");
  });
});
