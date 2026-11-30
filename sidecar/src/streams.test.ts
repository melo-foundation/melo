import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Resolver tests run offline: yt-dlp, the PO token, cookies, the relay and
// fetch are all stand-ins.
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  ytdlp: vi.fn(),
  poTokenSession: vi.fn(),
  held: new Map<string, string>(),
  dropped: [] as string[],
  mergeGuestCookies: vi.fn(),
  channel: "stable",
}));
vi.mock("./ytdlp", () => ({
  ytdlp: h.ytdlp, looksStale: () => false, ytdlpChannel: () => h.channel,
  updateOnEvidence: async () => "skipped",
}));
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => h.settings,
  localePref: () => ({ hl: "en", gl: "US" }),
}));
vi.mock("./potoken", () => ({
  poTokenSession: h.poTokenSession, mintPoToken: async () => null, warmPoTokenSession: () => {},
  heldPoToken: (id: string) => h.held.get(id) ?? null,
  dropHeldPoToken: (id: string) => { h.held.delete(id); },
  dropHeldPoTokens: (why: string) => { h.dropped.push(why); h.held.clear(); },
}));
vi.mock("./guest-cookies", async (orig) => ({
  ...(await orig<typeof import("./guest-cookies")>()),
  writeNetscapeCookieFile: async () => "/nonexistent/melo-test-cookies.txt",
  parseNetscapeCookieFile: () => [{ name: "VISITOR_INFO1_LIVE", value: "x", domain: ".youtube.com" }],
  mergeGuestCookies: h.mergeGuestCookies,
  cookiesTxtPath: () => "/nonexistent/melo-test-cookies.txt",
}));
vi.mock("./library", async (orig) => ({
  ...(await orig<typeof import("./library")>()),
  getDownloadedUrl: () => null,
}));
vi.mock("./stream-relay", () => ({ relayUrl: async (raw: string) => raw }));
import { fetchStreamUrl, setSessionBuilderForTest, fetchVideoStreamUrl, needsStreamRelay, ytdlpReason, streamIdentity, resolveIdentities, isBotWall, playerTracking } from "./streams";
import type { SettingsV2 } from "./settings";
import { invalidateStreamCache, invalidateVideoCache, primeVideoCacheForTest, primeStreamCacheForTest, videoCacheHas, streamCacheHas } from "./streams";
import { WALL_MESSAGES, forgetWalls, setBrowserSignedInForTest, videoFormatSelector, setSleepForTest, REFUSED_STREAM, pickAudioFormat,
         setPremiumForTest } from "./streams";
import { withAdPlaybackContext, isRegionLocked, visitorId, fastPathPhrase, withFastPath } from "./streams";
import { RpcError } from "./rpc";
import { Parser } from "youtubei.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REGION_TEXT = "The uploader has not made this video available in your country";
import { AUDIO_FORMAT } from "./ytdlp-proc";

describe("needsStreamRelay", () => {
  it("is true for googlevideo CDN hosts", () => {
    expect(needsStreamRelay(
      "https://rr2---sn-uxanug5-hxaes.googlevideo.com/videoplayback?expire=1&id=x",
    )).toBe(true);
    expect(needsStreamRelay("https://googlevideo.com/videoplayback")).toBe(true);
  });

  it("is false for the localhost relay, file URLs, and other https", () => {
    expect(needsStreamRelay("http://127.0.0.1:12345/s/abc")).toBe(false);
    expect(needsStreamRelay("http://localhost:12345/s/abc")).toBe(false);
    expect(needsStreamRelay("file:///home/me/Music/track.webm")).toBe(false);
    expect(needsStreamRelay("https://www.youtube.com/watch?v=RIItBfZ6S3Q")).toBe(false);
    expect(needsStreamRelay("https://example.com/audio.mp3")).toBe(false);
    expect(needsStreamRelay("")).toBe(false);
  });
});

describe("streamIdentity", () => {
  const base = { cookieSource: "guest", browser: "firefox", cookieProfile: "Jazz" } as SettingsV2;
  it("is the browser when playback cookies are the browser's", () => {
    expect(streamIdentity({ ...base, streamCookieSource: "browser" })).toEqual(["browser", "firefox", "Jazz"]);
  });
  it("is the main identity otherwise", () => {
    expect(streamIdentity({ ...base, streamCookieSource: "same" })).toEqual(["guest", "firefox", "Jazz"]);
  });
});

describe("resolveIdentities", () => {
  const base = { cookieSource: "guest", browser: "firefox", cookieProfile: "Jazz" } as SettingsV2;
  it("tries the main identity, then the browser, when set to Browser", () => {
    expect(resolveIdentities({ ...base, streamCookieSource: "browser" }))
      .toEqual([["guest", "firefox", "Jazz"], ["browser", "firefox", "Jazz"]]);
  });
  it("is the main identity alone when set to Same", () => {
    expect(resolveIdentities({ ...base, streamCookieSource: "same" })).toEqual([["guest", "firefox", "Jazz"]]);
  });
  it("is none, then the browser, when the main identity is none", () => {
    expect(resolveIdentities({ ...base, cookieSource: "none", streamCookieSource: "browser" }))
      .toEqual([["none", "firefox", "Jazz"], ["browser", "firefox", "Jazz"]]);
  });
  it("is the browser alone when the main identity is already the browser", () => {
    expect(resolveIdentities({ ...base, cookieSource: "browser", streamCookieSource: "browser" }))
      .toEqual([["browser", "firefox", "Jazz"]]);
  });
});

describe("isBotWall", () => {
  it("matches YouTube's bot wall", () => {
    expect(isBotWall("Sign in to confirm you’re not a bot. Use --cookies-from-browser ...")).toBe(true);
  });
  it("ignores other failures", () => {
    expect(isBotWall("This video is not available")).toBe(false);
  });
});

describe("ytdlpReason", () => {
  it("skips a blank first line and warnings", () => {
    expect(ytdlpReason("\nWARNING: [youtube] x: nsig extraction failed\nERROR: [youtube] rYAe_MfPTDY: This video is not available\n"))
      .toBe("This video is not available");
  });
  it("keeps a message that is not an ERROR line", () => {
    expect(ytdlpReason("Error: spawn yt-dlp ENOENT")).toBe("Error: spawn yt-dlp ENOENT");
  });
  it("is empty for empty output", () => {
    expect(ytdlpReason("\n\n")).toBe("");
  });
  it("says the disk is full when yt-dlp could not unpack itself", () => {
    expect(ytdlpReason("[PYI-4672:ERROR] Failed to extract Cryptodome/Cipher/_ARC4.abi3.so: decompression resulted in return code -1!\n"))
      .toMatch(/^yt-dlp could not unpack into .+: the disk is full$/);
  });
});

describe("video cache", () => {
  it("is keyed per video and cap, and a video 403 leaves the audio entry alone", () => {
    primeStreamCacheForTest("vid1", "https://rr1.googlevideo.com/a?expire=9999999999&clen=10");
    primeVideoCacheForTest("vid1", 720, "https://rr1.googlevideo.com/v?expire=9999999999&clen=10");
    primeVideoCacheForTest("vid1", 1080, "https://rr1.googlevideo.com/w?expire=9999999999&clen=10");
    expect(videoCacheHas("vid1", 720)).toBe(true);
    expect(videoCacheHas("vid1", 1080)).toBe(true);
    invalidateVideoCache("vid1");
    expect(videoCacheHas("vid1", 720)).toBe(false);
    expect(videoCacheHas("vid1", 1080)).toBe(false);
    expect(streamCacheHas("vid1")).toBe(true);
    invalidateStreamCache("vid1");
    expect(streamCacheHas("vid1")).toBe(false);
  });
});

describe("fetchVideoStreamUrl", () => {
  it("names the video it resolved", async () => {
    primeVideoCacheForTest("vid2", 720, "https://example.com/v?expire=9999999999&clen=10");
    const r = await fetchVideoStreamUrl("vid2", 720, ["vp9"]);
    expect(r.ok).toBe(true);
    expect((r as { videoId?: string }).videoId).toBe("vid2");
    invalidateVideoCache("vid2");
  });
});

// The ytdlp stand-in answers per identity (which cookie flag it got) and per
// client (player_client, "default" when none is named).
type Answer = { url: string; available_at?: number; format_id?: string } | { err: string };
function ytdlpAnswers(table: (identity: string, client: string) => Answer) {
  h.ytdlp.mockImplementation(async (args: string[]) => {
    const identity = args.includes("--cookies-from-browser") ? "browser"
      : args.includes("--cookies") ? "guest" : "none";
    const ex = args.find((a) => a.startsWith("youtube:player_client="));
    const client = ex ? /player_client=([^;]+)/.exec(ex)![1] : "default";
    const a = table(identity, client);
    if ("err" in a) throw Object.assign(new Error("yt-dlp failed"), { stderr: `ERROR: [youtube] x: ${a.err}` });
    return { stdout: JSON.stringify({ ...a, title: "t", channel: "c", duration: 1, thumbnail: "" }) };
  });
}
// the stand-in PO token session is null, so the fast path declines for that
const noPot = (m: string) => m.includes(". ") ? m.replace(". ", ". Direct playback: no PO token. ") : `${m} Direct playback: no PO token.`;
const WALL = "Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.";
const GOOD = "https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10&good";
const WALLED = "https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10&walled";

describe("fetchStreamUrl identities", () => {
  const guestThenBrowser = { cookieSource: "guest", browser: "firefox", cookieProfile: "Default",
                             streamCookieSource: "browser" };
  beforeEach(async () => {
    await new Promise((r) => setImmediate(r));   // the last test's cookie writeback
    h.ytdlp.mockReset();
    h.mergeGuestCookies.mockReset();
    h.poTokenSession.mockResolvedValue(null);   // innertube declines at once
    h.settings = { ...guestThenBrowser };
    setPremiumForTest(async () => null);   // never a real account lookup
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
      status: String(url).includes("walled") ? 403 : 206,
      body: { cancel: () => {} },
      text: async () => "",
    })));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setSessionBuilderForTest(null);
    setBrowserSignedInForTest(null);
    forgetWalls();
  });

  it("says guest playback only when the guest was refused", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW1").catch((x) => x);
    expect(e).toMatchObject({ code: -32040, message: noPot(WALL_MESSAGES.guest), data: { identity: "guest" } });
  });

  it("does not say guest when no cookies were sent", async () => {
    h.settings = { ...guestThenBrowser, cookieSource: "none", streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW2").catch((x) => x);
    expect(e).toMatchObject({ code: -32040, message: noPot(WALL_MESSAGES.none), data: { identity: "none" } });
    expect(e.message).not.toMatch(/guest/);
  });

  it("reports -32041 when the browser's cookies met the wall too", async () => {
    setBrowserSignedInForTest(async () => true);
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW3").catch((x) => x);
    expect(e).toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browser),
                              data: { identity: "browser", signedIn: true } });
    expect(e.message).not.toMatch(/guest/);
  });

  it("offers no switch to nightly when yt-dlp is on nightly already", async () => {
    setBrowserSignedInForTest(async () => true);
    h.channel = "nightly";
    try {
      ytdlpAnswers(() => ({ err: WALL }));
      const e = await fetchStreamUrl("idW3n").catch((x) => x);
      expect(e).toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browserNightly) });
      expect(e.message).not.toMatch(/nightly/);
    } finally { h.channel = "stable"; }
  });

  it("says the browser is signed out when its store has no YouTube login", async () => {
    setBrowserSignedInForTest(async () => false);
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW4")).rejects.toMatchObject({
      code: -32041, message: noPot(WALL_MESSAGES.browserSignedOut), data: { signedIn: false } });
  });

  it("keeps the browser-only wall at -32041", async () => {
    h.settings = { ...guestThenBrowser, cookieSource: "browser" };
    setBrowserSignedInForTest(async () => null);
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW5")).rejects.toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browser) });
  });

  it("answers a recent wall at once, and asks again when fresh", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW6")).rejects.toMatchObject({ code: -32040 });
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
    await expect(fetchStreamUrl("idW6")).rejects.toMatchObject({ code: -32040 });
    expect(h.ytdlp).toHaveBeenCalledTimes(3);   // remembered
    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await fetchStreamUrl("idW6", { fresh: true })).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalledTimes(4);
  });

  it("asks again after the cookies change or the walls are forgotten", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW7")).rejects.toMatchObject({ code: -32040 });
    h.settings = { ...guestThenBrowser };   // Use browser account
    ytdlpAnswers((id) => id === "browser" ? { url: GOOD } : { err: WALL });
    expect((await fetchStreamUrl("idW7")).ok).toBe(true);

    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW8")).rejects.toMatchObject({ code: -32040 });
    forgetWalls();
    const before = h.ytdlp.mock.calls.length;
    await expect(fetchStreamUrl("idW8")).rejects.toMatchObject({ code: -32040 });
    expect(h.ytdlp.mock.calls.length).toBe(before + 3);
  });

  it("shares one resolve between a prefetch and the play that follows it", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const [a, b] = await Promise.all([fetchStreamUrl("idW9").catch((x) => x), fetchStreamUrl("idW9").catch((x) => x)]);
    expect(a.code).toBe(-32040);
    expect(b.code).toBe(-32040);
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
  });

  it("gives the browser's own reason when it got past the wall to no format", async () => {
    ytdlpAnswers((id) => id === "guest" ? { err: WALL }
      : { err: "Requested format is not available. Use --list-formats for a list of available formats" });
    expect(await fetchStreamUrl("idW10")).toEqual({ ok: false,
      error: "Requested format is not available. Use --list-formats for a list of available formats" });
  });

  it("moves to the browser after a wall under the guest", async () => {
    ytdlpAnswers((id) => id === "guest" ? { err: WALL } : { url: GOOD });
    expect((await fetchStreamUrl("idA")).ok).toBe(true);
  });

  it("moves on after a walled URL", async () => {
    ytdlpAnswers((id, client) => id === "guest"
      ? (client === "default" ? { url: WALLED } : { err: "Video unavailable" })
      : { url: GOOD });
    expect((await fetchStreamUrl("idB")).ok).toBe(true);
  });

  it("calls a refused URL refused, not the unavailable a later client says, and asks again next time", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers((_id, client) => client === "default" ? { url: WALLED } : { err: "This video is unavailable" });
    expect(await fetchStreamUrl("idB2")).toEqual({ ok: false, error: REFUSED_STREAM });
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
    expect(await fetchStreamUrl("idB2")).toEqual({ ok: false, error: REFUSED_STREAM });
    expect(h.ytdlp).toHaveBeenCalledTimes(6);   // not remembered
  });

  it("keeps a refused URL's reason when the browser then finds the video unavailable", async () => {
    ytdlpAnswers((id, client) => id === "guest" && client === "default" ? { url: WALLED } : { err: "Video unavailable" });
    expect(await fetchStreamUrl("idB3")).toEqual({ ok: false, error: REFUSED_STREAM });
  });

  describe("available_at", () => {
    let slept: number[];
    let open: boolean;
    const GATED = "https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10&c=TVHTML5&gated";
    beforeEach(() => {
      slept = [];
      open = false;
      setSleepForTest(async (ms) => { slept.push(ms); open = true; });
      vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
        status: String(url).includes("gated") && !open ? 403 : 206,
        body: { cancel: () => {} }, text: async () => "",
      })));
    });
    afterEach(() => setSleepForTest(null));

    it("waits until a second past it before probing the tail", async () => {
      ytdlpAnswers(() => ({ url: GATED, available_at: Math.floor(Date.now() / 1000) + 3, format_id: "251" }));
      expect((await fetchStreamUrl("idT1")).ok).toBe(true);
      expect(slept).toHaveLength(1);
      expect(slept[0]).toBeGreaterThan(2900);
      expect(slept[0]).toBeLessThanOrEqual(4000);
      expect(h.ytdlp).toHaveBeenCalledTimes(1);
    });

    it("waits at most 10 s", async () => {
      ytdlpAnswers(() => ({ url: GATED, available_at: Math.floor(Date.now() / 1000) + 600 }));
      expect((await fetchStreamUrl("idT2")).ok).toBe(true);
      expect(slept).toEqual([10000]);
    });

    it("does not wait for a format already available", async () => {
      ytdlpAnswers(() => ({ url: GOOD, available_at: Math.floor(Date.now() / 1000) - 5 }));
      expect((await fetchStreamUrl("idT3")).ok).toBe(true);
      expect(slept).toEqual([]);
    });

    it("logs the client that supplied the URL and the wait", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        ytdlpAnswers(() => ({ url: GATED, available_at: Math.floor(Date.now() / 1000) + 3, format_id: "251" }));
        expect((await fetchStreamUrl("idT4")).ok).toBe(true);
        const lines = log.mock.calls.map((c) => String(c[0]));
        expect(lines.some((l) => /yt-dlp resolved idT4 .*default c=TVHTML5 itag 251, waited \d\.\ds/.test(l))).toBe(true);
        expect(lines.some((l) => l.includes(GATED))).toBe(false);
      } finally { log.mockRestore(); }
    });
  });

  it("asks web_music for the ad-free player response, except with the browser's cookies", async () => {
    setPremiumForTest(async () => null);
    ytdlpAnswers((id, client) => client === "web_music" && id === "guest" ? { url: GOOD } : { err: "Video unavailable" });
    expect((await fetchStreamUrl("idP1")).ok).toBe(true);
    const ex = (call: unknown[]) => (call[0] as string[]).find((a) => a.startsWith("youtube:")) ?? "";
    expect(ex(h.ytdlp.mock.calls[1])).toMatch(/player_client=web_music;.*use_ad_playback_context=true/);
    expect(ex(h.ytdlp.mock.calls[0])).not.toMatch(/use_ad_playback_context/);   // default client

    h.ytdlp.mockReset();
    h.settings = { ...guestThenBrowser, cookieSource: "browser" };
    ytdlpAnswers((_id, client) => client === "web_music" ? { url: GOOD } : { err: "Video unavailable" });
    expect((await fetchStreamUrl("idP2")).ok).toBe(true);
    expect(ex(h.ytdlp.mock.calls[1])).not.toMatch(/use_ad_playback_context/);   // not known: not asked
    setPremiumForTest(null);
  });

  it("gives the browser's cookies the ad-free response only once the account is known not Premium", async () => {
    const ex = (call: unknown[]) => (call[0] as string[]).find((a) => a.startsWith("youtube:")) ?? "";
    h.settings = { ...guestThenBrowser, cookieSource: "browser" };
    try {
      for (const [premium, id, asked] of [[false, "idP3", true], [true, "idP4", false]] as const) {
        h.ytdlp.mockReset();
        setPremiumForTest(async () => premium);
        ytdlpAnswers((_id, client) => client === "web_music" ? { url: GOOD } : { err: "Video unavailable" });
        expect((await fetchStreamUrl(id)).ok).toBe(true);
        expect(/use_ad_playback_context=true/.test(ex(h.ytdlp.mock.calls[1]))).toBe(asked);
      }
    } finally { setPremiumForTest(null); }
  });

  it("asks for stereo opus, then AAC, never plain bestaudio first", async () => {
    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await fetchStreamUrl("idF1")).ok).toBe(true);
    const args: string[] = h.ytdlp.mock.calls[0][0];
    expect(args[args.indexOf("-f") + 1]).toBe(AUDIO_FORMAT);
    // ranked by yt-dlp, so a Premium account's higher-quality stereo formats come first
    expect(AUDIO_FORMAT.split("/")).toEqual(["bestaudio[acodec=opus][audio_channels<=2]",
      "bestaudio[ext=m4a][audio_channels<=2]", "bestaudio[audio_channels<=2]", "bestaudio", "best"]);
  });

  it("picks the in-process stream as yt-dlp would: best stereo opus, Premium's first", () => {
    const f = (itag: number, mime: string, q: string, bitrate: number, extra: object = {}) =>
      ({ itag, mime_type: mime, audio_quality: q, bitrate, audio_channels: 2, ...extra });
    const standard = [
      f(140, 'audio/mp4; codecs="mp4a.40.2"', "AUDIO_QUALITY_MEDIUM", 130000),
      f(251, 'audio/webm; codecs="opus"', "AUDIO_QUALITY_MEDIUM", 135000, { is_drc: true }),
      f(251, 'audio/webm; codecs="opus"', "AUDIO_QUALITY_MEDIUM", 130000),
      f(250, 'audio/webm; codecs="opus"', "AUDIO_QUALITY_LOW", 70000),
      f(258, 'audio/mp4; codecs="mp4a.40.2"', "AUDIO_QUALITY_HIGH", 390000, { audio_channels: 6 }),
    ];
    const plain = pickAudioFormat(standard);
    expect(plain?.itag).toBe(251);
    expect((plain as { is_drc?: boolean }).is_drc).toBeFalsy();   // not the DRC copy
    const premium = [...standard, f(774, 'audio/webm; codecs="opus"', "AUDIO_QUALITY_HIGH", 260000)];
    expect(pickAudioFormat(premium)?.itag).toBe(774);
    expect(pickAudioFormat(standard.filter((x) => !/opus/.test(x.mime_type)))?.itag).toBe(140);
  });

  it("never asks the browser when the guest resolves", async () => {
    ytdlpAnswers((id) => id === "guest" ? { url: GOOD } : { err: "should not be asked" });
    expect((await fetchStreamUrl("idK")).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalledTimes(1);
  });

  it("reports the browser's wall when the browser's cookies cannot be read", async () => {
    ytdlpAnswers((id) => id === "guest"
      ? { err: WALL }
      : { err: "could not find firefox cookies database in /home/x/.mozilla/firefox" });
    await expect(fetchStreamUrl("idI")).rejects.toMatchObject({
      code: -32041, message: noPot(WALL_MESSAGES.browserUnread), data: { identity: "browser" } });
  });

  it("reports the browser's wall when the browser finds the video unavailable", async () => {
    ytdlpAnswers((id) => id === "guest" ? { err: WALL } : { err: "Video unavailable" });
    await expect(fetchStreamUrl("idC")).rejects.toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browser) });
  });

  it("stops at an unavailable video without asking the browser", async () => {
    ytdlpAnswers(() => ({ err: "Video unavailable" }));
    const r = await fetchStreamUrl("idD");
    expect(r).toEqual({ ok: false, error: "Video unavailable" });
    expect(h.ytdlp).toHaveBeenCalledTimes(3);   // one identity, three clients
  });

  it("writes no guest cookies back after a browser run, and does after a guest run", async () => {
    ytdlpAnswers((id) => id === "guest" ? { err: WALL } : { url: GOOD });
    expect((await fetchStreamUrl("idE")).ok).toBe(true);
    await new Promise((r) => setImmediate(r));
    expect(h.mergeGuestCookies).not.toHaveBeenCalled();

    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await fetchStreamUrl("idF")).ok).toBe(true);
    await vi.waitFor(() => expect(h.mergeGuestCookies).toHaveBeenCalledTimes(1));
  });

  const oneAudio = (url: string) => setSessionBuilderForTest(async () => ({
    session: { player: {} },
    getBasicInfo: async () => ({
      playability_status: { status: "OK" },
      streaming_data: { adaptive_formats: [{ itag: 251, has_audio: true, has_video: false, decipher: async () => url }] },
      basic_info: { title: "t", author: "a", duration: 1 },
    }),
  }) as never);

  it("plays on a token minted ahead without asking for the minter", async () => {
    h.held.set("idAh1", "ahead"); h.poTokenSession.mockClear();
    oneAudio(GOOD);
    const r = await fetchStreamUrl("idAh1");
    expect(r.ok && r.url).toContain("pot=ahead");
    expect(h.poTokenSession).not.toHaveBeenCalled();
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("mints afresh on the same URL when a token minted ahead is refused, not via yt-dlp", async () => {
    h.held.set("idAh2", "walled"); h.held.set("other", "x"); h.dropped = [];
    const mint = vi.fn(async () => "fresh");
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint });
    oneAudio("https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10");
    const r = await fetchStreamUrl("idAh2");
    expect(r.ok && r.url).toContain("pot=fresh");
    expect(mint).toHaveBeenCalledWith("idAh2");
    expect(h.dropped).toHaveLength(1);
    expect(h.held.size).toBe(0);
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("asks MWEB when YTMUSIC throws", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    const asked: string[] = [];
    const audio = { itag: 251, has_audio: true, has_video: false,
                    decipher: async () => GOOD };
    setSessionBuilderForTest(async () => ({
      session: { player: {} },
      getBasicInfo: async (_id: string, o: { client: string }) => {
        asked.push(o.client);
        if (o.client === "YTMUSIC") throw new Error("YTMUSIC exploded");
        return { playability_status: { status: "OK" }, streaming_data: { adaptive_formats: [audio] },
                 basic_info: { title: "t", author: "a", duration: 1 } };
      },
    }) as never);
    const r = await fetchStreamUrl("idG");
    expect(r.ok).toBe(true);
    expect(asked).toEqual(["YTMUSIC", "MWEB"]);
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("asks MWEB after YTMUSIC reports UNPLAYABLE", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    const asked: string[] = [];
    const audio = { itag: 251, has_audio: true, has_video: false, decipher: async () => GOOD };
    setSessionBuilderForTest(async () => ({
      session: { player: {} },
      getBasicInfo: async (_id: string, o: { client: string }) => {
        asked.push(o.client);
        return o.client === "MWEB"
          ? { playability_status: { status: "OK" }, streaming_data: { adaptive_formats: [audio] },
              basic_info: { title: "t", author: "a", duration: 1 } }
          : { playability_status: { status: "UNPLAYABLE", reason: "Video unavailable" } };
      },
    }) as never);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await fetchStreamUrl("idH")).ok).toBe(true);
      expect(log.mock.calls.some((c) => /innertube resolved idH .*; MWEB itag 251\)/.test(String(c[0])))).toBe(true);
    } finally { log.mockRestore(); }
    expect(asked).toEqual(["YTMUSIC", "MWEB"]);
  });

  // sJL6WA-aGkQ, a Japan-only video, asked from Australia as a guest
  const regionFx = (name: string) => readFileSync(join(__dirname, "..", "test-fixtures", "region", name), "utf-8");

  it("reports -32042 when innertube says the video is not available in this country", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    const status = (client: string) => Parser.parseResponse(
      JSON.parse(regionFx(client === "YTMUSIC" ? "player-ytmusic.json" : "player-mweb.json"))).playability_status;
    setSessionBuilderForTest(async () => ({
      session: { player: {} },
      getBasicInfo: async (_id: string, o: { client: string }) => ({ playability_status: status(o.client) }),
    }) as never);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(fetchStreamUrl("idR1")).rejects.toMatchObject({ code: -32042, message: REGION_TEXT });
    } finally { log.mockRestore(); }
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("reports -32042 when one yt-dlp client names the country and the others say Video unavailable", async () => {
    const stderr: Record<string, string> = {
      default: regionFx("ytdlp-default.txt"), web_music: regionFx("ytdlp-web_music.txt"),
      web_embedded: regionFx("ytdlp-web_embedded.txt"),
    };
    h.ytdlp.mockImplementation(async (args: string[]) => {
      const ex = args.find((a) => a.startsWith("youtube:player_client="));
      const client = ex ? /player_client=([^;]+)/.exec(ex)![1] : "default";
      throw Object.assign(new Error("yt-dlp failed"), { stderr: stderr[client] });
    });
    await expect(fetchStreamUrl("idR2")).rejects.toMatchObject({ code: -32042, message: REGION_TEXT });
    // the address decides the country: the browser's cookies are not tried
    expect(h.ytdlp.mock.calls.some(([a]) => (a as string[]).includes("--cookies-from-browser"))).toBe(false);
  });

  it("asks yt-dlp when only one innertube client says region", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    const ytm = Parser.parseResponse(JSON.parse(regionFx("player-ytmusic.json"))).playability_status;
    setSessionBuilderForTest(async () => ({
      session: { player: {} },
      getBasicInfo: async (_id: string, o: { client: string }) => ({ playability_status: o.client === "YTMUSIC" ? ytm
        : { status: "LOGIN_REQUIRED", reason: "Sign in to confirm your age" } }),
    }) as never);
    ytdlpAnswers(() => ({ url: GOOD }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try { expect((await fetchStreamUrl("idR4")).ok).toBe(true); } finally { log.mockRestore(); }
  });

  it("tries the browser when one client says region and another met the wall", async () => {
    ytdlpAnswers((identity, client) => identity === "browser" ? { url: GOOD }
      : client === "web_music" ? { err: REGION_TEXT } : { err: WALL });
    expect((await fetchStreamUrl("idR5")).ok).toBe(true);
  });

  it("says region once every identity failed and one said region", async () => {
    setBrowserSignedInForTest(async () => true);
    ytdlpAnswers((identity, client) => identity === "browser" ? { err: "Video unavailable" }
      : client === "web_music" ? { err: REGION_TEXT } : { err: WALL });
    await expect(fetchStreamUrl("idR6")).rejects.toMatchObject({ code: -32042, message: REGION_TEXT });
  });

  it("keeps a refused URL ahead of another client's region", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers((_i, client) => client === "default" ? { url: WALLED } : { err: REGION_TEXT });
    expect(await fetchStreamUrl("idR7")).toEqual({ ok: false, error: REFUSED_STREAM });
  });

  it("keeps a bare Video unavailable an ordinary failure", async () => {
    ytdlpAnswers(() => ({ err: "Video unavailable" }));
    expect(await fetchStreamUrl("idR3")).toEqual({ ok: false, error: "Video unavailable" });
  });
});

describe("isRegionLocked", () => {
  it("matches YouTube's and yt-dlp's country wording", () => {
    expect(isRegionLocked(REGION_TEXT)).toBe(true);
    expect(isRegionLocked("This video is not available from your location due to geo restriction")).toBe(true);
  });
  it("ignores other failures", () => {
    expect(isRegionLocked("Video unavailable")).toBe(false);
    expect(isRegionLocked("Video unavailable. This video is private")).toBe(false);
    expect(isRegionLocked(WALL)).toBe(false);
  });
});

describe("withAdPlaybackContext", () => {
  it("adds the ad playback context to MWEB and YT Music player requests only", async () => {
    const seen: [string, any][] = [];
    const actions = { execute: async (endpoint: string, args?: any) => { seen.push([endpoint, args]); return {}; } };
    withAdPlaybackContext(actions);
    const ctx = { contentPlaybackContext: { signatureTimestamp: 1 } };
    await actions.execute("/player", { client: "MWEB", playbackContext: ctx, parse: true });
    await actions.execute("player", { client: "YTMUSIC", playbackContext: ctx });   // as getBasicInfo calls it
    await actions.execute("/player", { client: "WEB", playbackContext: ctx });
    await actions.execute("/next", { client: "MWEB" });
    expect(seen[0][1]).toEqual({ client: "MWEB", parse: true,
      playbackContext: { contentPlaybackContext: { signatureTimestamp: 1 }, adPlaybackContext: { pyv: true } } });
    expect(seen[1][1].playbackContext.adPlaybackContext).toEqual({ pyv: true });
    expect(seen[2][1].playbackContext.adPlaybackContext).toBeUndefined();
    expect(seen[3][1]).toEqual({ client: "MWEB" });
    expect(ctx).toEqual({ contentPlaybackContext: { signatureTimestamp: 1 } });
  });
});

describe("videoFormatSelector", () => {
  it("asks for video-only first, then a muxed stream over https, then any muxed stream", () => {
    const f = videoFormatSelector(720, ["vp9", "h264"]).split("/");
    expect(f).toEqual([
      "bv[height<=720][vcodec~='^vp0?9']", "bv[height<=720][vcodec~='^avc1']",
      "b[height<=720][vcodec~='^vp0?9'][protocol^=http]", "b[height<=720][vcodec~='^avc1'][protocol^=http]",
      "b[height<=720][vcodec~='^vp0?9']", "b[height<=720][vcodec~='^avc1']",
    ]);
  });
});

// A format list per identity and client, and a selector evaluated against it the
// way yt-dlp does: the first alternative with a match wins.
type Fmt = { vcodec: string; acodec: string; height: number; protocol: string; url: string; available_at?: number };
function pick(selector: string, formats: Fmt[]): Fmt | null {
  for (const alt of selector.split("/")) {
    const m = /^(bv|b)((?:\[[^\]]+\])*)$/.exec(alt);
    if (!m) continue;
    const conds = [...m[2].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]);
    const ok = formats.filter((f) => (m[1] === "bv" ? f.acodec === "none" : f.acodec !== "none") && f.vcodec !== "none"
      && conds.every((c) => {
        let k: RegExpExecArray | null;
        if ((k = /^height<=(\d+)$/.exec(c))) return f.height <= Number(k[1]);
        if ((k = /^vcodec~='(.+)'$/.exec(c))) return new RegExp(k[1]).test(f.vcodec);
        if ((k = /^protocol\^=(\w+)$/.exec(c))) return f.protocol.startsWith(k[1]);
        return false;
      }));
    if (ok.length) return ok.sort((a, b) => b.height - a.height)[0];
  }
  return null;
}
const DASH_720: Fmt = { vcodec: "vp09.00.31.08", acodec: "none", height: 720, protocol: "https",
                        url: "https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10&dash" };
const HLS_720: Fmt = { vcodec: "avc1.4D401F", acodec: "mp4a.40.2", height: 720, protocol: "m3u8_native",
                       url: "https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/9999999999/x" };

describe("fetchVideoStreamUrl identities", () => {
  const guestThenBrowser = { cookieSource: "guest", browser: "firefox", cookieProfile: "Default",
                             streamCookieSource: "browser" };
  function formatsBy(table: (identity: string, client: string) => Fmt[] | { err: string }) {
    h.ytdlp.mockImplementation(async (args: string[]) => {
      const identity = args.includes("--cookies-from-browser") ? "browser"
        : args.includes("--cookies") ? "guest" : "none";
      const ex = args.find((a) => a.startsWith("youtube:player_client="));
      const client = ex ? /player_client=([^;]+)/.exec(ex)![1] : "default";
      const t = table(identity, client);
      const fail = (m: string) => Object.assign(new Error("yt-dlp failed"), { stderr: `ERROR: [youtube] x: ${m}` });
      if ("err" in t) throw fail(t.err);
      const f = pick(args[args.indexOf("-f") + 1], t);
      if (!f) throw fail("Requested format is not available. Use --list-formats for a list of available formats");
      return { stdout: JSON.stringify({ url: f.url, height: f.height, width: f.height * 16 / 9, tbr: 2500,
                                        available_at: f.available_at }) };
    });
  }
  beforeEach(() => {
    h.ytdlp.mockReset();
    h.poTokenSession.mockResolvedValue(null);
    h.settings = { ...guestThenBrowser };
    vi.stubGlobal("fetch", vi.fn(async () => ({ status: 206, body: { cancel: () => {} }, text: async () => "" })));
  });
  afterEach(() => { vi.unstubAllGlobals(); setBrowserSignedInForTest(null); });

  // Guest is walled; under the browser the default client finds no video-only
  // format, web_music meets the wall and web_embedded says unavailable.
  const userCase = (muxed: Fmt[]) => (id: string, client: string) =>
    id === "guest" ? { err: WALL }
    : client === "default" ? muxed
    : client === "web_music" ? { err: WALL } : { err: "This video is unavailable" };

  it("plays the muxed stream the signed-in default client offers", async () => {
    formatsBy(userCase([HLS_720]));
    const r = await fetchVideoStreamUrl("vidU1", 720, ["vp9", "h264"]);
    expect(r).toMatchObject({ ok: true, videoId: "vidU1", url: HLS_720.url });
  });

  it("still prefers a video-only stream when there is one", async () => {
    formatsBy(userCase([HLS_720, DASH_720]));
    const r = await fetchVideoStreamUrl("vidU2", 720, ["vp9", "h264"]);
    expect(r).toMatchObject({ ok: true, url: DASH_720.url });
  });

  it("gives the browser's format reason, not the guest's wall, when nothing matches", async () => {
    formatsBy(userCase([]));
    const r = await fetchVideoStreamUrl("vidU3", 720, ["av1"]);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/^Requested format is not available/) });
  });

  it("waits out a gated picture's available_at before probing it", async () => {
    const slept: number[] = [];
    setSleepForTest(async (ms) => { slept.push(ms); });
    try {
      const gated = { ...DASH_720, url: DASH_720.url + "&gatedv", available_at: Math.floor(Date.now() / 1000) + 2 };
      formatsBy(() => [gated]);
      vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
        status: String(url).includes("gatedv") && !slept.length ? 403 : 206,
        body: { cancel: () => {} }, text: async () => "" })));
      const r = await fetchVideoStreamUrl("vidG1", 720, ["vp9"]);
      expect(r).toMatchObject({ ok: true, url: gated.url });
      expect(slept).toHaveLength(1);
    } finally { setSleepForTest(null); }
  });

  it("names the browser when every client under it met the wall", async () => {
    setBrowserSignedInForTest(async () => true);
    formatsBy(() => ({ err: WALL }));
    await expect(fetchVideoStreamUrl("vidU4", 720, ["vp9"])).rejects.toMatchObject({
      code: -32041, message: noPot(WALL_MESSAGES.browser) });
  });
});

describe("visitorId", () => {
  it("reads the id out of a visitorData, URL-encoded or not", () => {
    // field 1 "4mXiS6fY2FI", field 5 a timestamp
    const vd = Buffer.concat([Buffer.from([0x0a, 11]), Buffer.from("4mXiS6fY2FI"), Buffer.from([0x28, 0x01])]).toString("base64");
    expect(visitorId(vd)).toBe("4mXiS6fY2FI");
    expect(visitorId(encodeURIComponent(vd))).toBe("4mXiS6fY2FI");
    expect(visitorId("")).toBe("");
    expect(visitorId("%%")).toBe("");
  });
});

describe("the fast path's decline in a wall message", () => {
  it("names it in a few words", () => {
    expect(fastPathPhrase("no PO token session")).toBe("no PO token");
    expect(fastPathPhrase("held token refused; no PO token session")).toBe("no PO token");
    expect(fastPathPhrase("url walled (403)")).toBe("refused (403)");
    expect(fastPathPhrase("url walled (no response)")).toBe("no response");
    expect(fastPathPhrase("playability WEB LOGIN_REQUIRED (Sign in to confirm you’re not a bot), ANDROID ERROR")).toBe("blocked too");
    expect(fastPathPhrase("playability WEB UNPLAYABLE (This video is private.)")).toBe("This video is private");
    expect(fastPathPhrase("playability WEB ERROR, ANDROID ERROR")).toBe("WEB ERROR");
    expect(fastPathPhrase("decipher produced no url")).toBe("");
    expect(fastPathPhrase(undefined)).toBe("");
  });
  it("goes after the first sentence and keeps the code and data", () => {
    const e = withFastPath(new RpcError(-32040, WALL_MESSAGES.guest, { identity: "guest" }), "url walled (403)");
    expect(e.message).toBe("YouTube is blocking guest playback from your network. Direct playback: refused (403). Use your browser's YouTube account.");
    expect(e).toMatchObject({ code: -32040, data: { identity: "guest", fastPath: "url walled (403)" } });
    expect(withFastPath(new RpcError(-32041, WALL_MESSAGES.browserNightly), "no PO token session").message)
      .toBe("YouTube is blocking playback from your network, even with your browser's account. Direct playback: no PO token.");
    const same = new RpcError(-32040, WALL_MESSAGES.guest);
    expect(withFastPath(same, "decipher produced no url")).toBe(same);
  });
});

describe("playerTracking", () => {
  afterEach(() => setSessionBuilderForTest(null));

  it("attaches serviceIntegrityDimensions.poToken from the session on /player", async () => {
    const execute = vi.fn(async () => ({
      data: {
        playabilityStatus: { status: "OK" },
        playbackTracking: { videostatsPlaybackUrl: { baseUrl: "https://example.test/p" } },
        videoDetails: { lengthSeconds: "180", channelId: "UC123" },
      },
    }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setSessionBuilderForTest(async () => ({ session: { po_token: "test-pot", player: { signature_timestamp: 20123 } }, actions: { execute } } as any));
    const got = await playerTracking("ctFmqTzIAAM", "", "guest", "", "");
    expect(got).toMatchObject({
      tracking: { videostatsPlaybackUrl: { baseUrl: "https://example.test/p" } },
      lengthSeconds: "180",
      channelId: "UC123",
    });
    expect(execute).toHaveBeenCalledWith("/player", expect.objectContaining({
      videoId: "ctFmqTzIAAM",
      serviceIntegrityDimensions: { poToken: "test-pot" },
    }));
  });
});
