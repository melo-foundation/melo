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
import {
  parseChannelsPage, parseLibraryArtists, parseSubscriptionsFeed, subscriptionAccepted, setYtNetForTest,
  fetchYoutubeList, fetchYoutubeFeed, setYoutubeSubscription, storeYoutubeList, cachedYoutubeList, patchYoutubeList,
  forgetYoutubeListsForTest,
} from "./yt-subscriptions";

// Hand-built in YouTube.js's shapes, every value fake (test-fixtures/signed-in/README.txt)
const fx = (n: string) => JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "signed-in", n + ".json"), "utf-8"));
const A = "UCaaaaaaaaaaaaaaaaaaaaaa", B = "UCbbbbbbbbbbbbbbbbbbbbbb", C = "UCcccccccccccccccccccccc", T = "UCtttttttttttttttttttttt";
const who: ["browser", string, string] = ["browser", "firefox", ""];

describe("signed-in parsing", () => {
  it("reads the channel list and its next page", () => {
    const p = parseChannelsPage(fx("channels"));
    expect(p.channels.map((c) => [c.id, c.name])).toEqual([[A, "Fake Artist"], [B, "Fake Science"]]);
    expect(p.channels[0].avatar).toMatch(/a88/);
    // FEchannels sends avatars protocol-relative
    expect(p.channels[1].avatar).toBe("https://example.invalid/b88.jpg");
    expect(p.continuation).toBe("CHANNELS_PAGE_2");
    expect(parseChannelsPage(fx("channels-cont")).channels.map((c) => c.id)).toEqual([C]);
  });

  it("reads YouTube Music's artists", () => {
    expect(parseLibraryArtists(fx("library-artists"))).toMatchObject({ artists: [{ id: T, name: "Fake Artist" }], continuation: "ARTISTS_PAGE_2" });
  });

  it("the feed keeps the grid, drops Most relevant and the Shorts shelf, and marks live and upcoming", () => {
    const now = Date.UTC(2026, 9, 21);
    const f = parseSubscriptionsFeed(fx("subscriptions-feed"), now);
    expect(f.items.map((i) => i.id)).toEqual(["fakevideo01", "fakevideo02", "fakevideo03", "fakevideo04"]);
    expect(f.skipped).toEqual(["Most relevant", "Shorts"]);
    expect(f.items[0]).toMatchObject({ channelId: A, duration: 210, publishedAt: now - 2 * 3600_000, approximate: true });
    expect(f.items[1].live).toBe(true);
    expect(f.items[2]).toMatchObject({ upcoming: true, publishedAt: 1893456000_000 });
    expect(f.items[3].duration).toBe(3723);
    expect(f.continuation).toBe("FEED_PAGE_2");
  });

  it("a subscribe counts only when YouTube answers with actions", () => {
    expect(subscriptionAccepted(200, { actions: [{ updateSubscribeButtonAction: { subscribed: true } }] })).toBe(true);
    expect(subscriptionAccepted(200, { responseContext: {} })).toBe(false);
    expect(subscriptionAccepted(401, { error: { code: 401 } })).toBe(false);
  });
});

describe("signed-in requests", () => {
  const sent: Array<{ endpoint: string; body: any }> = [];
  let answers: Record<string, () => { status: number; data: any }> = {};
  beforeEach(() => {
    sent.length = 0;
    const dir = mkdtempSync(join(tmpdir(), "melo-yt-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    forgetYoutubeListsForTest();
    answers = {
      FEchannels: () => ({ status: 200, data: fx("channels") }),
      CHANNELS_PAGE_2: () => ({ status: 200, data: fx("channels-cont") }),
      FEmusic_library_corpus_artists: () => ({ status: 200, data: fx("library-artists") }),
      FEsubscriptions: () => ({ status: 200, data: fx("subscriptions-feed") }),
      FEED_PAGE_2: () => ({ status: 200, data: { onResponseReceivedActions: [] } }),
    };
    setYtNetForTest({
      post: async (_o, endpoint, body) => {
        sent.push({ endpoint, body });
        const k = String(body.browseId ?? body.continuation ?? endpoint);
        return (answers[k] ?? (() => ({ status: 404, data: null })))();
      },
      sleep: async () => {},
    });
  });
  afterAll(() => setYtNetForTest(null));

  it("reads every page of the list, then marks artists by YouTube Music's list", async () => {
    const list = await fetchYoutubeList(who);
    expect(list.map((c) => c.id)).toEqual([A, B, C]);
    expect(list[0]).toMatchObject({ kind: "artist", ids: { artist: T } });
    expect(list[1].kind).toBe("channel");
    expect(sent.map((s) => s.body.browseId ?? s.body.continuation)).toEqual(["FEchannels", "CHANNELS_PAGE_2", "FEmusic_library_corpus_artists"]);
  });

  // a constructed page: whether the signed-in list carries this toggle is unverified
  it("an artist's SUBSCRIBE toggle links it to its OAC by id, whatever its name", async () => {
    const U = "UCuuuuuuuuuuuuuuuuuuuuuu";
    expect(parseLibraryArtists(fx("library-artists-toggle")).artists).toEqual([{ id: U, name: "Another Name", avatar: "", oac: B }]);
    answers.FEmusic_library_corpus_artists = () => ({ status: 200, data: fx("library-artists-toggle") });
    const list = await fetchYoutubeList(who);
    expect(list[1]).toMatchObject({ id: B, kind: "artist", ids: { artist: U, topic: U } });
    expect(list[0].kind).toBe("channel");
  });

  it("reads two feed pages", async () => {
    const f = await fetchYoutubeFeed(who);
    expect(f.items.length).toBe(4);
    expect(sent.length).toBe(2);
  });

  it("subscribe and unsubscribe send one channel each, with the web client's params", async () => {
    answers["subscription/subscribe"] = () => ({ status: 200, data: { actions: [{}] } });
    answers["subscription/unsubscribe"] = () => ({ status: 200, data: { actions: [{}] } });
    expect(await setYoutubeSubscription(A, true, who)).toBe(true);
    expect(await setYoutubeSubscription(A, false, who)).toBe(true);
    expect(sent.map((s) => [s.endpoint, s.body])).toEqual([
      ["subscription/subscribe", { channelIds: [A], params: "EgIIAhgA" }],
      ["subscription/unsubscribe", { channelIds: [A], params: "CgIIAhgA" }]]);
  });

  it("a refused subscribe is asked once more after the browser is read again, never more", async () => {
    answers["subscription/subscribe"] = () => ({ status: 401, data: { error: { code: 401 } } });
    expect(await setYoutubeSubscription(A, true, who)).toBe(false);
    expect(sent.length).toBe(2);
  });

  it("the list's copy on disk follows melo's own subscribes", () => {
    storeYoutubeList("browser:firefox", [{ id: A, name: "A", addedAt: 0 }], 5);
    forgetYoutubeListsForTest();
    patchYoutubeList("browser:firefox", { id: B, name: "B", addedAt: 0 }, true);
    patchYoutubeList("browser:firefox", { id: A, name: "A", addedAt: 0 }, false);
    forgetYoutubeListsForTest();
    expect(cachedYoutubeList("browser:firefox")).toEqual({ at: 5, channels: [{ id: B, name: "B", addedAt: 0 }] });
  });
});
