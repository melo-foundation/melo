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
import { setYtNetForTest } from "./yt-subscriptions";
import {
  parseLibraryPlaylists, parseYoutubePlaylists, mergeAccountPlaylists, fetchAccountPlaylists, accountPlaylists, cachedAccountPlaylists,
  forgetAccountPlaylistsForTest, READ_GAP_MS, type AccountPlaylist,
} from "./account-playlists";

// Hand-built in YouTube.js's shapes, every value fake (test-fixtures/signed-in/README.txt)
const fx = (n: string) => JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "signed-in", n + ".json"), "utf-8"));
const who: ["browser", string, string] = ["browser", "firefox", ""];
const OWN = "PLfakeownplaylist0000000000000001", SAVED = "PLfakesavedplaylist000000000000002";
const WEB_SAVED = "PLfakewebsavedplaylist00000000003";

describe("account playlists: parsing", () => {
  it("reads Liked music, own and saved playlists, skips New playlist, and gives the next page", () => {
    const p = parseLibraryPlaylists(fx("library-playlists"));
    expect(p.playlists.map((x) => [x.playlistId, x.title, x.count])).toEqual([
      ["LM", "Liked music", -1], [OWN, "Fake Road Trip", 25], [SAVED, "Fake Saved Mix", 1204]]);
    expect(p.playlists[0]).toMatchObject({ subtitle: "Auto playlist", thumbnail: "https://example.invalid/VLLM=w544-h544" });
    expect(p.continuation).toBe("PLAYLISTS_PAGE_2");
    const c = parseLibraryPlaylists(fx("library-playlists-cont"));
    expect(c.playlists.map((x) => x.playlistId)).toEqual([SAVED]);
    expect(c.continuation).toBe("");
  });

  it("youtube.com: Watch later, Liked videos and own playlists, then the next page; Episodes for later skipped", () => {
    const p = parseYoutubePlaylists(fx("youtube-playlists"));
    expect(p.playlists.map((x) => [x.playlistId, x.title, x.count, x.subtitle])).toEqual([
      ["WL", "Watch later", 12, "Private • Playlist"], ["LL", "Liked videos", 1048, "Private • Playlist"],
      [OWN, "Fake Road Trip", 25, "Private • Playlist"]]);
    expect(p.playlists[0].thumbnail).toMatch(/^https:\/\/example\.invalid\/WL-/);
    expect(p.continuation).toBe("YT_PLAYLISTS_PAGE_2");
    const c = parseYoutubePlaylists(fx("youtube-playlists-cont"));
    expect(c.playlists.map((x) => [x.playlistId, x.subtitle])).toEqual([[WEB_SAVED, "Fake Channel • Playlist"]]);
    expect(c.continuation).toBe("");
  });

  it("own or saved: a youtube.com byline naming a channel is saved; a YouTube Music card is own only when it offers Delete", () => {
    const saved = (l: AccountPlaylist[]) => l.map((x) => [x.playlistId, x.saved === true]);
    expect(saved(parseYoutubePlaylists(fx("youtube-playlists")).playlists)).toEqual([["WL", false], ["LL", false], [OWN, false]]);
    expect(saved(parseYoutubePlaylists(fx("youtube-playlists-cont")).playlists)).toEqual([[WEB_SAVED, true]]);
    expect(saved(parseLibraryPlaylists(fx("library-playlists")).playlists)).toEqual([["LM", false], [OWN, false], [SAVED, true]]);
    const grid = (byline: any) => parseYoutubePlaylists({ contents: { items: [{ gridPlaylistRenderer: { playlistId: "PLg", title: { simpleText: "G" }, shortBylineText: byline } }] } }).playlists[0];
    expect(grid({ runs: [{ text: "Them", navigationEndpoint: { browseEndpoint: { browseId: "UCthem" } } }] }).saved).toBe(true);
    expect(grid({ runs: [{ text: "Private" }] }).saved).toBeUndefined();
  });

  it("youtube.com: the older grid card, and a lockup that is a video is no playlist", () => {
    const page = { contents: { items: [
      { gridPlaylistRenderer: { playlistId: "PLfakegrid", title: { runs: [{ text: "Fake Grid" }] },
        videoCountShortText: { simpleText: "1,204" }, thumbnail: { thumbnails: [{ url: "https://example.invalid/g.jpg", width: 336 }] } } },
      { lockupViewModel: { contentId: "fakevideo01", contentType: "LOCKUP_CONTENT_TYPE_VIDEO" } },
      { lockupViewModel: { contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST",
        rendererContext: { commandContext: { onTap: { innertubeCommand: { browseEndpoint: { browseId: "VLPLfakebyendpoint" } } } } },
        metadata: { lockupMetadataViewModel: { title: { content: "By Endpoint" } } } } },
    ] } };
    expect(parseYoutubePlaylists(page).playlists.map((x) => [x.playlistId, x.title, x.count])).toEqual([
      ["PLfakegrid", "Fake Grid", 1204], ["PLfakebyendpoint", "By Endpoint", -1]]);
  });

  it("merge: YouTube's order first, then YouTube Music's not already there", () => {
    const yt = parseYoutubePlaylists(fx("youtube-playlists")).playlists;
    const ytm = parseLibraryPlaylists(fx("library-playlists")).playlists;
    const m = mergeAccountPlaylists(yt, ytm);
    expect(m.map((x) => x.playlistId)).toEqual(["WL", "LL", OWN, "LM", SAVED]);
    expect(m.find((x) => x.playlistId === OWN)?.subtitle).toBe("Private • Playlist");
  });

  it("a page with no grid is no playlists", () => {
    expect(parseLibraryPlaylists({ contents: {} })).toEqual({ playlists: [], continuation: "" });
    expect(parseLibraryPlaylists(null)).toEqual({ playlists: [], continuation: "" });
    expect(parseYoutubePlaylists({ contents: {} })).toEqual({ playlists: [], continuation: "" });
    expect(parseYoutubePlaylists(null)).toEqual({ playlists: [], continuation: "" });
  });
});

describe("account playlists: requests", () => {
  const sent: Array<{ origin: string; endpoint: string; body: any; who: any }> = [];
  let answers: Record<string, () => { status: number; data: any }> = {};
  beforeEach(() => {
    sent.length = 0;
    const dir = mkdtempSync(join(tmpdir(), "melo-ap-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
    forgetAccountPlaylistsForTest();
    answers = {
      FEplaylist_aggregation: () => ({ status: 200, data: fx("youtube-playlists") }),
      FEhistory: () => ({ status: 200, data: fx("history") }),
      YT_PLAYLISTS_PAGE_2: () => ({ status: 200, data: fx("youtube-playlists-cont") }),
      FEmusic_liked_playlists: () => ({ status: 200, data: fx("library-playlists") }),
      PLAYLISTS_PAGE_2: () => ({ status: 200, data: fx("library-playlists-cont") }),
    };
    setYtNetForTest({
      post: async (origin, endpoint, body, w) => {
        sent.push({ origin, endpoint, body, who: w });
        const k = String(body.browseId ?? body.continuation ?? endpoint);
        return (answers[k] ?? (() => ({ status: 404, data: null })))();
      },
      sleep: async () => {},
    });
  });
  afterAll(() => setYtNetForTest(null));

  const ALL = ["WL", "LL", "FEhistory", OWN, WEB_SAVED, "LM", SAVED];

  it("reads every page from youtube.com then YouTube Music, signed as the identity, without repeats", async () => {
    const list = await fetchAccountPlaylists(who);
    expect(list.map((p) => p.playlistId)).toEqual(ALL);
    expect(sent.map((s) => [s.origin, s.endpoint, s.body.browseId ?? s.body.continuation])).toEqual([
      ["https://www.youtube.com", "browse", "FEplaylist_aggregation"],
      ["https://www.youtube.com", "browse", "YT_PLAYLISTS_PAGE_2"],
      ["https://www.youtube.com", "browse", "FEhistory"],
      ["https://music.youtube.com", "browse", "FEmusic_liked_playlists"],
      ["https://music.youtube.com", "browse", "PLAYLISTS_PAGE_2"]]);
    expect(sent.every((s) => s.who === who)).toBe(true);
    expect(list[2]).toMatchObject({ title: "History", editable: false, thumbnail: expect.stringMatching(/fakevideo01/) });
    expect(list.filter((p) => p.playlistId !== "FEhistory").every((p) => p.editable === undefined)).toBe(true);
  });

  it("History goes right after Watch later and Liked videos, first without them, and is left out when refused", async () => {
    const card = { playlistId: "FEhistory", title: "History", thumbnail: "", count: -1, subtitle: "", editable: false as const };
    const pl = (id: string) => ({ playlistId: id, title: id, thumbnail: "", count: -1, subtitle: "" });
    expect(mergeAccountPlaylists([pl("WL"), pl(OWN)], [pl("LM")], card).map((p) => p.playlistId)).toEqual(["WL", "FEhistory", OWN, "LM"]);
    expect(mergeAccountPlaylists([], [pl("LM")], card).map((p) => p.playlistId)).toEqual(["FEhistory", "LM"]);
    answers.FEhistory = () => ({ status: 401, data: null });
    expect((await fetchAccountPlaylists(who)).map((p) => p.playlistId)).toEqual(ALL.filter((id) => id !== "FEhistory"));
  });

  it("logs the shape of every page it reads", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await fetchAccountPlaylists(who);
      const lines = log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[account] playlists"));
      expect(lines.length).toBe(4);
      expect(lines[0]).toMatch(/FEplaylist_aggregation: logged_in 1; .*browse VLWL VLLL/);
      expect(lines[2]).toMatch(/FEmusic_liked_playlists: logged_in \?/);
    } finally { log.mockRestore(); }
  });

  it("one site refusing still gives the other's list; both refusing is an error", async () => {
    answers.FEplaylist_aggregation = () => ({ status: 401, data: null });
    expect((await fetchAccountPlaylists(who)).map((p) => p.playlistId)).toEqual(["FEhistory", "LM", OWN, SAVED]);
    answers.FEmusic_liked_playlists = () => ({ status: 401, data: null });
    await expect(fetchAccountPlaylists(who)).rejects.toThrow(/FEplaylist_aggregation 401/);
    answers.FEplaylist_aggregation = () => ({ status: 200, data: fx("youtube-playlists") });
    expect((await fetchAccountPlaylists(who)).map((p) => p.playlistId)).toEqual(["WL", "LL", "FEhistory", OWN, WEB_SAVED]);
  });

  it("a refused later page ends that list", async () => {
    answers.YT_PLAYLISTS_PAGE_2 = () => ({ status: 500, data: null });
    answers.PLAYLISTS_PAGE_2 = () => ({ status: 500, data: null });
    expect((await fetchAccountPlaylists(who)).map((p) => p.playlistId)).toEqual(["WL", "LL", "FEhistory", OWN, "LM", SAVED]);
  });

  const deps = (over: Partial<Parameters<typeof accountPlaylists>[2]> = {}) => {
    const reads = { n: 0 };
    return { reads, d: { signedIn: async () => true, read: () => { reads.n++; return fetchAccountPlaylists(who); }, ...over } };
  };

  it("signed out: none, nothing asked, no copy read", async () => {
    const { reads, d } = deps({ signedIn: async () => false });
    const r = await accountPlaylists("browser:firefox", true, d);
    expect(r).toEqual({ signedIn: false, identity: "browser:firefox", playlists: [], at: 0 });
    expect(reads.n).toBe(0);
    expect(sent.length).toBe(0);
  });

  it("signed out stays empty even with a copy on disk from when signed in", async () => {
    await accountPlaylists("browser:firefox", true, deps().d);
    forgetAccountPlaylistsForTest();
    const r = await accountPlaylists("browser:firefox", false, deps({ signedIn: async () => false }).d);
    expect(r.playlists).toEqual([]);
  });

  it("the last read shows at once on the next start; a fresh ask reads again once 60 s have passed", async () => {
    let now = 1_000_000;
    const first = deps({ now: () => now });
    expect((await accountPlaylists("browser:firefox", true, first.d)).playlists.length).toBe(7);
    forgetAccountPlaylistsForTest();   // a new start
    const next = deps({ now: () => now });
    const r = await accountPlaylists("browser:firefox", false, next.d);
    expect(r.playlists.length).toBe(7);
    expect(next.reads.n).toBe(0);
    expect(cachedAccountPlaylists("browser:firefox")?.at).toBe(now);
    // a Library open within the gap: the copy
    await accountPlaylists("browser:firefox", true, next.d);
    expect(next.reads.n).toBe(0);
    now += READ_GAP_MS;
    await accountPlaylists("browser:firefox", true, next.d);
    expect(next.reads.n).toBe(1);
  });

  it("each identity has its own list", async () => {
    await accountPlaylists("browser:firefox", true, deps().d);
    const r = await accountPlaylists("guest:other", false, deps({ read: async () => [] as AccountPlaylist[] }).d);
    expect(r).toMatchObject({ identity: "guest:other", playlists: [] });
    expect(cachedAccountPlaylists("browser:firefox")?.playlists.length).toBe(7);
  });

  it("a failed read keeps the last list", async () => {
    let now = 0;
    await accountPlaylists("browser:firefox", true, deps({ now: () => now }).d);
    now += READ_GAP_MS;
    const r = await accountPlaylists("browser:firefox", true, deps({ now: () => now, read: async () => { throw new Error("offline"); } }).d);
    expect(r.playlists.length).toBe(7);
    expect(r.at).toBe(0);
  });

  it("two asks at once share one read", async () => {
    const { reads, d } = deps();
    const [a, b] = await Promise.all([accountPlaylists("browser:firefox", true, d), accountPlaylists("browser:firefox", true, d)]);
    expect(reads.n).toBe(1);
    expect(a.playlists).toEqual(b.playlists);
  });
});
