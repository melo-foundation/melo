import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const locale = { hl: "en", gl: "US" };
const settingsNow: { ui: Record<string, unknown> } = { ui: { thumbQuality: "medium" } };
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => settingsNow,
  localePref: () => locale,
}));

import {
  parseMusicArtistPage, parseWebChannelPage, normalizeCreator, setCreatorFetchersForTest, resolveCreator, resolveFull, artistSections, parseAbout, originalLanguage, withOriginalNames, onPagePairs, topSongs, channelBanner, artistBanner,
} from "./creators";
import { parseMusicListItem } from "./innertube";

const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "creators", name + ".json"), "utf-8"));
const OAC = "UCUDVBtnOQi4c7E8jebpjc9Q", TOPIC = "UCmMUZbaYdNH0bEd1PAlAqsA", VERITASIUM = "UCHnyfMqiRRG1u-2MsSQLbXA";
const guest: ["guest", string, string] = ["guest", "", "Test"];

describe("YouTube Music artist page", () => {
  const p = parseMusicArtistPage(fx("ytm-artist"));

  it("reads the immersive header: name, subscribe target, counts", () => {
    expect(p).toMatchObject({ header: "immersive", name: "Oasis", subscribeId: OAC, topicId: TOPIC });
    expect(p.subscribers).toMatch(/4\.67M/);
    expect(p.banner).toMatch(/^https:/);
  });

  it("names each section by what it holds, in YouTube Music's order", () => {
    expect(p.sections.map((s) => s.key)).toEqual(
      ["topSongs", "albums", "singles", "videos", "episodes", "podcasts", "live", "featuredOn", "playlists", "similar"]);
    const songs = p.sections[0];
    expect(songs.items[0]).toMatchObject({ type: "track", track: { id: "hpSrLjc5SMs", title: "Wonderwall", channelId: TOPIC } });
    expect(songs.more?.browseId).toMatch(/^VLOLAK5uy_/);
    const albums = p.sections[1];
    expect(albums.more).toEqual({ browseId: "MPAD" + TOPIC, params: expect.any(String) });
    expect(albums.items[0]).toMatchObject({ type: "release", release: { browseId: expect.stringMatching(/^MPRE/), year: 2025 } });
    const similar = p.sections.find((s) => s.key === "similar")!;
    expect(similar.items[0]).toMatchObject({ type: "creator", creator: { channelId: expect.stringMatching(/^UC/), name: "U2" } });
    const videos = p.sections.find((s) => s.key === "videos")!;
    expect(videos.items[0]).toMatchObject({ type: "track", track: { id: "3ggG76Ghq4U", channelId: TOPIC } });
  });

  it("a plain channel has a visual header", () => {
    const c = parseMusicArtistPage(fx("ytm-channel"));
    expect(c).toMatchObject({ header: "visual", subscribeId: VERITASIUM });
    expect(c.avatar).toMatch(/^https:/);
  });
});

describe("YouTube channel page", () => {
  it("an Official Artist Channel carries the audio badge and its tabs", () => {
    const w = parseWebChannelPage(fx("web-oac"));
    expect(w).toMatchObject({ channelId: OAC, name: "Oasis", musicArtistName: "", handle: "@oasisinetofficial", oacBadge: true });
    expect(Object.keys(w.tabs).sort()).toEqual(["live", "playlists", "podcasts", "releases", "shorts", "videos"]);
    expect(w.subscribers).toMatch(/subscribers/);
  });

  it("a Topic channel names its artist", () => {
    const w = parseWebChannelPage(fx("web-topic"));
    expect(w).toMatchObject({ channelId: TOPIC, musicArtistName: "Oasis", oacBadge: false });
    expect(w.tabs).toEqual({});
  });
});

describe("normalized creator", () => {
  it("either Oasis id is one artist, subscribed to on its OAC", () => {
    const ytm = parseMusicArtistPage(fx("ytm-artist")), web = parseWebChannelPage(fx("web-oac"));
    for (const asked of [OAC, TOPIC]) {
      const c = normalizeCreator(asked, ytm, web);
      expect(c).toMatchObject({ id: OAC, kind: "artist", name: "Oasis", ids: { channel: asked, oac: OAC, topic: TOPIC, artist: TOPIC },
                                handle: "@oasisinetofficial" });
      expect(c.sections).toContain("albums");
      expect(c.tabs).toContain("videos");
    }
  });

  it("a Topic-only artist subscribes to its Topic channel", () => {
    const ytm = { ...parseMusicArtistPage(fx("ytm-artist")), subscribeId: TOPIC };
    expect(normalizeCreator(TOPIC, ytm, parseWebChannelPage(fx("web-topic")))).toMatchObject({ id: TOPIC, kind: "topic" });
  });

  it("a plain channel stays a channel", () => {
    const c = normalizeCreator(VERITASIUM, parseMusicArtistPage(fx("ytm-channel")), null);
    expect(c).toMatchObject({ id: VERITASIUM, kind: "channel" });
  });

  it("a Topic channel YouTube Music does not answer for is still a topic", () => {
    expect(normalizeCreator(TOPIC, null, parseWebChannelPage(fx("web-topic")))).toMatchObject({ kind: "topic", id: TOPIC, name: "Oasis" });
  });

  it("a podcast show is a podcast", () => {
    expect(normalizeCreator("MPSPPLxyz", null, null).kind).toBe("podcast");
  });
});

describe("resolution over the network", () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    setCreatorFetchersForTest({
      music: async (body) => { calls.push("music " + (body.browseId ?? body.continuation)); return fx("ytm-artist"); },
      web: async (body) => {
        calls.push("web " + (body.browseId ?? body.continuation) + (body.params ? " " + body.params : ""));
        return body.params ? fx("web-videos") : fx("web-oac");
      },
    });
  });
  afterAll(() => setCreatorFetchersForTest(null));
  const find = { byVideo: async () => "", byName: () => "", search: async () => "" };

  it("reads the artist page then the OAC's channel page, and answers from the cache after", async () => {
    const c = await resolveCreator({ id: TOPIC }, guest, find);
    expect(c).toMatchObject({ id: OAC, kind: "artist" });
    expect(calls).toEqual([`music ${TOPIC}`, `web ${OAC}`]);
    await resolveCreator({ id: OAC }, guest, find);
    await artistSections(TOPIC, guest);
    expect(calls.length).toBe(2);
  });

  it("a name resolves through a video, the library, then a search", async () => {
    const order: string[] = [];
    await resolveCreator({ name: "Oasis", videoId: "v" }, guest, {
      byVideo: async () => { order.push("video"); return ""; },
      byName: () => { order.push("library"); return ""; },
      search: async () => { order.push("search"); return TOPIC; },
    });
    expect(order).toEqual(["video", "library", "search"]);
    await expect(resolveCreator({ name: "Nobody" }, guest, find)).rejects.toThrow();
  });
});

describe("what a creator says about itself", () => {
  it("reads the YouTube Music views, the badge, the video count and the About token", () => {
    const w = parseWebChannelPage(fx("web-oac"));
    expect(w.oacBadge).toBe(true);
    expect(w.verified || w.oacBadge).toBe(true);
    const c = normalizeCreator(OAC, parseMusicArtistPage(fx("ytm-artist")), w);
    expect(c).toMatchObject({ verified: true, oac: true });
    expect(typeof c.views).toBe("string");
    expect(typeof c.videos).toBe("string");
  });

  it("parses the About panel, without the auto-generated notice link", () => {
    const vm = {
      description: "The official channel", country: "United Kingdom", viewCountText: "4,283,057,801 views",
      videoCountText: "352 videos", joinedDateText: { content: "Joined Dec 27, 2005" },
      links: [
        { channelExternalLinkViewModel: { title: { content: "Website" }, link: { content: "georgemichael.com" } } },
        { channelExternalLinkViewModel: { title: { content: "Auto-generated by YouTube" }, link: { content: "support.google.com/youtube?p=sub_to_oac" } } },
      ],
    };
    const data = { onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { continuationItems: [
      { aboutChannelRenderer: { metadata: { aboutChannelViewModel: vm } } }] } }] };
    expect(parseAbout(data)).toEqual({ description: "The official channel", country: "United Kingdom",
      views: "4,283,057,801 views", videos: "352 videos", joined: "Joined Dec 27, 2005",
      links: [{ title: "Website", url: "georgemichael.com" }] });
    expect(parseAbout({})).toBeNull();
  });
});

describe("names in the creator's own script", () => {
  const page = (name: string, title: string, artist: string, album: string, rel: string) => ({
    header: "immersive" as const, name, subscribeId: "", subscribers: "", audience: "", description: "", views: "",
    banner: "", avatar: "", topicId: "",
    sections: [
      { key: "topSongs" as const, title: "Top songs", items: [{ type: "track" as const, track: { id: "v1", title, channel: artist, duration: 0,
        thumbnail: "", artists: [artist], artistIds: ["UC9j5Kb44k2uRO-0oAvxSn4Q"], album, views: "45M plays" } }] },
      { key: "albums" as const, title: "Albums", items: [{ type: "release" as const, release: { browseId: "MPREa", playlistId: "", title: rel, kind: "Album", thumbnail: "" } }] },
    ],
  });

  it("reads the language from the script", () => {
    expect(originalLanguage(["Ushirokara haiyoritai", "恋は渾沌の隷也 - Koihakaosunoshimobenari"])).toBe("ja");
    expect(originalLanguage(["방탄소년단"])).toBe("ko");
    expect(originalLanguage(["周杰倫"])).toBe("zh-TW");
    expect(originalLanguage(["Oasis", "Wonderwall"])).toBe("");
  });

  it("takes every name from the original page and keeps the labels", () => {
    const en = page("Ushirokara haiyoritai", "恋は渾沌の隷也 - Koihakaosunoshimobenari", "Ushirokarahaiyoritaig", "Koihachaosnoshimobenari", "Taiyoiwakumoeyohaos");
    const ja = page("後ろから這いより隊", "恋は渾沌の隷也", "後ろから這いより隊G", "恋は渾沌の隷也", "太陽曰く燃えよカオス");
    (ja.sections[0].items[0] as any).track.views = "再生回数 4583万 回";
    const p = withOriginalNames(en, ja);
    expect(p.name).toBe("後ろから這いより隊");
    expect(p.sections[0].items[0]).toMatchObject({ track: { title: "恋は渾沌の隷也", artists: ["後ろから這いより隊G"], album: "恋は渾沌の隷也", views: "45M plays" } });
    expect(p.sections[1].items[0]).toMatchObject({ release: { title: "太陽曰く燃えよカオス", kind: "Album" } });
    expect(p.sections[0].title).toBe("Top songs");
  });

  it("creator pages teach artist names", () => {
    const HAIYORI_G = "\u5f8c\u308d\u304b\u3089\u9019\u3044\u3088\u308a\u968aG";
    const KOI = "\u604b\u306f\u6e3e\u6c8c\u306e\u96b7\u4e5f";
    const en = page("Ushirokara haiyoritai", `${KOI} - Koihakaosunoshimobenari`, "Ushirokarahaiyoritaig", "Koihachaosnoshimobenari", "Taiyoiwakumoeyohaos");
    const ja = page("\u5f8c\u308d\u304b\u3089\u9019\u3044\u3088\u308a\u968a", KOI, HAIYORI_G, KOI, "\u592a\u967d");
    const got: unknown[] = [];
    onPagePairs((pairs) => got.push(...pairs));
    withOriginalNames(en, ja);
    onPagePairs(null);
    expect(got).toEqual([{ channelId: "UC9j5Kb44k2uRO-0oAvxSn4Q", app: "Ushirokarahaiyoritaig", original: HAIYORI_G, lang: "ja" }]);
  });

  it("asks the page again in the creator's language, once", async () => {
    const asked: (string | undefined)[] = [];
    const id = "UC9j5Kb44k2uRO-0oAvxSn4Q";
    setCreatorFetchersForTest({
      music: async (_b, _w, hl) => {
        asked.push(hl);
        const j = fx("ytm-artist");
        const songs = j.contents.singleColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].musicShelfRenderer;
        const run = songs.contents[0].musicResponsiveListItemRenderer.flexColumns[0].musicResponsiveListItemFlexColumnRenderer.text.runs[0];
        run.text = hl === "ja" ? "恋は渾沌の隷也" : "恋は渾沌の隷也 - Koihakaosunoshimobenari";
        return j;
      },
      web: async () => fx("web-oac"),
    });
    const { creator, sections } = await artistSections(id, guest);
    expect(asked).toEqual([undefined, "ja"]);
    expect(creator.lang).toBe("ja");
    expect((sections[0].items[0] as any).track.title).toBe("恋は渾沌の隷也");
    setCreatorFetchersForTest(null);
  });

  it("App language first asks no second page", async () => {
    const asked: (string | undefined)[] = [];
    setCreatorFetchersForTest({
      music: async (_b, _w, hl) => {
        asked.push(hl);
        const j = fx("ytm-artist");
        const songs = j.contents.singleColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].musicShelfRenderer;
        songs.contents[0].musicResponsiveListItemRenderer.flexColumns[0].musicResponsiveListItemFlexColumnRenderer.text.runs[0].text =
          hl === "ja" ? "恋は渾沌の隷也" : "恋は渾沌の隷也 - Koihakaosunoshimobenari";
        return j;
      },
      web: async () => fx("web-oac"),
    });
    settingsNow.ui = { thumbQuality: "medium", nameScript: "app" };
    try {
      const { creator, sections } = await artistSections("UC9j5Kb44k2uRO-0oAvxSn4Q", guest);
      expect(asked).toEqual([undefined]);
      expect(creator.lang ?? "").toBe("");
      expect((sections[0].items[0] as any).track.title).toBe("恋は渾沌の隷也 - Koihakaosunoshimobenari");
    } finally {
      settingsNow.ui = { thumbQuality: "medium" };
      setCreatorFetchersForTest(null);
    }
  });

  it("the shown name is picked by the list, the own name kept", () => {
    const en = page("Ushirokara haiyoritai", "恋は渾沌の隷也 - Koihakaosunoshimobenari", "Ushirokarahaiyoritaig", "Koihachaosnoshimobenari", "Taiyoiwakumoeyohaos");
    const ja = page("後ろから這いより隊", "恋は渾沌の隷也", "後ろから這いより隊G", "恋は渾沌の隷也", "太陽曰く燃えよカオス");
    const p = withOriginalNames(en, ja, { list: ["latin", "original", "app"], appLang: "en" });
    expect(p.sections[0].items[0]).toMatchObject({ track: { title: "恋は渾沌の隷也", shownArtist: "Ushirokarahaiyoritaig" } });
    expect((p.sections[0].items[0] as any).track.shownTitle).toBeUndefined();
    expect(p.name).toBe("Ushirokara haiyoritai");
    const o = withOriginalNames(en, ja, { list: ["original", "app", "latin"], appLang: "en" });
    expect((o.sections[0].items[0] as any).track.shownTitle).toBeUndefined();
    expect(o.name).toBe("後ろから這いより隊");
  });
});

describe("the creator cache", () => {
  it("holds a creator per language: a language change reads it again", async () => {
    let reads = 0;
    setCreatorFetchersForTest({ music: async () => { reads++; return fx("ytm-artist"); }, web: async () => fx("web-oac") });
    await resolveFull(OAC, guest);
    await resolveFull(OAC, guest);
    expect(reads).toBe(1);
    locale.hl = "fr";
    await resolveFull(OAC, guest);
    expect(reads).toBe(2);
    locale.hl = "en";
    setCreatorFetchersForTest(null);
  });
});

describe("top songs past the page's five", () => {
  it("reads the shelf's playlist page", async () => {
    const asked: string[] = [];
    setCreatorFetchersForTest({
      music: async (b: any) => {
        asked.push(String(b.browseId));
        if (String(b.browseId).startsWith("VL")) return fx("ytm-artist");
        return fx("ytm-artist");
      },
      web: async () => fx("web-oac"),
    });
    const items = await topSongs(OAC, guest, 2);
    expect(asked.some((a) => a.startsWith("VLOLAK5uy_"))).toBe(true);
    expect(items.length).toBe(2);
    expect(items[0]).toMatchObject({ type: "track", track: { id: "hpSrLjc5SMs" } });
    setCreatorFetchersForTest(null);
  });
});

describe("banners", () => {
  it("asks for a channel's whole 2560-wide art, not YouTube's pre-cut strip", () => {
    expect(channelBanner("https://yt3.googleusercontent.com/abc=w1060-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj"))
      .toBe("https://yt3.googleusercontent.com/abc=w2560-k-c0xffffffff-no-nd-rj");
    expect(channelBanner("")).toBe("");
  });
  it("asks for an artist's picture wide enough for a 2x window", () => {
    expect(artistBanner("https://lh3.googleusercontent.com/x=w1440-h600-p-l90-rj")).toBe("https://lh3.googleusercontent.com/x=w3840-h1600-p-l90-rj");
  });
});

describe("a top song row", () => {
  const col = (runs: any[]) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs } } });
  const row = (badges?: any[]) => ({
    playlistItemData: { videoId: "kPm0EJU8Ig0" },
    flexColumns: [
      col([{ text: "Careless Whisper" }]),
      col([{ text: "George Michael", navigationEndpoint: { browseEndpoint: { browseId: "UCgNivrx0yqbFoAEgf2AsRXg",
            browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_ARTIST" } } } } }]),
      col([{ text: "2.2B plays" }]),
      col([{ text: "Make It Big", navigationEndpoint: { browseEndpoint: { browseId: "MPREb_Dq1sVd1eFgw" } } }]),
    ],
    ...(badges ? { badges } : {}),
  });

  it("reads the album column, the plays and the E badge", () => {
    const p = parseMusicListItem(row([{ musicInlineBadgeRenderer: { icon: { iconType: "MUSIC_EXPLICIT_BADGE" } } }]));
    expect(p?.kind).toBe("track");
    expect((p as any).track).toMatchObject({ title: "Careless Whisper", album: "Make It Big", albumId: "MPREb_Dq1sVd1eFgw",
                                             views: "2.2B plays", artists: ["George Michael"], explicit: true });
    expect((parseMusicListItem(row()) as any).track.explicit).toBeUndefined();
  });
});
