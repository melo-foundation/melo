import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  ytdlp: vi.fn(),
  poTokenSession: vi.fn(),
  minted: null as { token: string; visitorData: string } | null,
  held: new Map<string, string>(),
  dropped: [] as string[],
  mergeGuestCookies: vi.fn(),
  channel: "stable",
  signedIn: new Set<string>(),
  relay: vi.fn(async (raw: string) => raw),
  update: vi.fn(async () => "skipped"),
}));
vi.mock("./ytdlp", () => ({
  ytdlp: h.ytdlp, looksStale: () => false, ytdlpChannel: () => h.channel,
  updateOnEvidence: (...a: unknown[]) => h.update(...(a as [])),
}));
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => h.settings,
  localePref: () => ({ hl: "en", gl: "US" }),
}));
vi.mock("./potoken", () => ({
  poTokenSession: h.poTokenSession, mintPoToken: async () => h.minted, warmPoTokenSession: () => {},
  heldPoToken: (id: string) => h.held.get(id) ?? null,
  dropHeldPoToken: (id: string) => { h.held.delete(id); },
  dropHeldPoTokens: (why: string) => { h.dropped.push(why); h.held.clear(); },
}));
vi.mock("./guest-cookies", async (orig) => ({
  ...(await orig<typeof import("./guest-cookies")>()),
  guestJarArgs: async () => ["--cookies", "/nonexistent/melo-test-cookies.txt"],
  jarSignedIn: (profile: string) => h.signedIn.has(profile),
  mergeGuestCookies: h.mergeGuestCookies,
}));
vi.mock("./library", async (orig) => ({
  ...(await orig<typeof import("./library")>()),
  getDownloadedUrl: (id: string) => id === "dlfile_____" ? "file:///music/dlfile_____.opus" : null,
}));
vi.mock("./stream-relay", () => ({ relayUrl: (...a: [string]) => h.relay(...a) }));
vi.mock("./innertube", async (orig) => {
  const real = await orig<typeof import("./innertube")>();
  return { ...real, resolveCookies: async (source: string, browser: string, profile: string) => {
    if (source === "browser") throw new Error(`test read of ${browser}'s cookies`);
    return real.resolveCookies(source as never, browser, profile);
  } };
});
import { fetchStreamUrl, youtubeLoudness, setSessionBuilderForTest, fetchVideoStreamUrl, needsStreamRelay, ytdlpReason, streamIdentity, resolveIdentities, isBotWall, playerTracking } from "./streams";
import type { SettingsV2 } from "./settings";
import { invalidateStreamCache, invalidateVideoCache, primeVideoCacheForTest, primeStreamCacheForTest, videoCacheHas, streamCacheHas } from "./streams";
import { WALL_MESSAGES, WALL_FIX, forgetWalls, setBrowserSignedInForTest, videoFormatSelector, setSleepForTest, REFUSED_STREAM, pickAudioFormat,
         setPremiumForTest, AGE_RESTRICTED, AGE_REFUSED, AGE_MESSAGES, forgetAgeGatesForTest, knownAgeGate, ageStatus, ytdlpQuality,
         downloadAttempts } from "./streams";
import { withAdPlaybackContext, isRegionLocked, visitorId, fastPathPhrase, withFastPath, botWallAt, onSpeechLanguage } from "./streams";
import { RpcError } from "./rpc";
import { setAccountForTest } from "./innertube";
import { Parser, Utils } from "youtubei.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REGION_TEXT = "The uploader has not made this video available in your country";
import { AUDIO_FORMAT, HEAD_AUDIO_FORMAT } from "./ytdlp-proc";
import { youtubeQuality } from "./songs/quality";

beforeEach(() => setBrowserSignedInForTest(async () => null));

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

describe("fetchStreamUrl", () => {
  it("answers with the download unless told not to", async () => {
    primeStreamCacheForTest("dlfile_____", "https://rr1.googlevideo.com/a?expire=9999999999&clen=10");
    expect(await fetchStreamUrl("dlfile_____")).toMatchObject({ ok: true, url: "file:///music/dlfile_____.opus" });
    expect(await fetchStreamUrl("dlfile_____", { file: false })).toMatchObject({ ok: true, url: "https://rr1.googlevideo.com/a?expire=9999999999&clen=10" });
    invalidateStreamCache("dlfile_____");
  });
});

describe("fetchVideoStreamUrl", () => {
  it("names the video it resolved", async () => {
    primeVideoCacheForTest("vid2_______", 720, "https://example.com/v?expire=9999999999&clen=10");
    const r = await fetchVideoStreamUrl("vid2_______", 720, ["vp9"]);
    expect(r.ok).toBe(true);
    expect((r as { videoId?: string }).videoId).toBe("vid2_______");
    invalidateVideoCache("vid2_______");
  });
});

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
const noPot = (m: string) => m.includes(". ") ? m.replace(". ", ". Direct playback: no PO token. ") : `${m} Direct playback: no PO token.`;
const WALL = "Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.";
const GOOD = "https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10&good";
const WALLED = "https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10&walled";

describe("fetchStreamUrl identities", () => {
  const guestThenBrowser = { cookieSource: "guest", browser: "firefox", cookieProfile: "Default",
                             streamCookieSource: "browser" };
  beforeEach(async () => {
    await new Promise((r) => setImmediate(r));
    h.ytdlp.mockReset();
    h.mergeGuestCookies.mockReset();
    h.poTokenSession.mockResolvedValue(null);
    h.settings = { ...guestThenBrowser };
    setPremiumForTest(async () => null);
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
    forgetAgeGatesForTest();
    h.signedIn.clear();
    setAccountForTest("Default", undefined);
  });
  const signedInProfile = () => { h.signedIn.add("Default"); setAccountForTest("Default", { name: "Ada", handle: "@ada", photo: "" }); };

  it("says guest playback only when the guest was refused", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW1_______").catch((x) => x);
    expect(e).toMatchObject({ code: -32040, message: noPot(`${WALL_MESSAGES.guest} ${WALL_FIX.browser}`), data: { identity: "guest" } });
  });

  it("names Sign in, not the browser, when legacy login is hidden", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same", legacyLogin: "off" };
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW1h______").catch((x) => x);
    expect(e).toMatchObject({ code: -32040, message: noPot(`${WALL_MESSAGES.guest} ${WALL_FIX.signin}`) });
    expect(e.message).not.toMatch(/browser/);
  });

  it("names no sign-in for a profile that is signed in already", async () => {
    signedInProfile();
    h.settings = { ...guestThenBrowser, streamCookieSource: "same", legacyLogin: "off" };
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW1s______").catch((x) => x);
    expect(e).toMatchObject({ code: -32040, message: noPot(WALL_MESSAGES.guestSignedIn) });
    expect(e.message).not.toMatch(/Sign in|browser/);
  });

  it("names Sign in for a stale jar: YouTube named no account, or has not answered yet", async () => {
    h.signedIn.add("Default");
    h.settings = { ...guestThenBrowser, streamCookieSource: "same", legacyLogin: "off" };
    ytdlpAnswers(() => ({ err: WALL }));
    const unasked = await fetchStreamUrl("idW1u______").catch((x) => x);
    expect(unasked.message).toBe(noPot(`${WALL_MESSAGES.guest} ${WALL_FIX.signin}`));
    setAccountForTest("Default", null);
    forgetWalls();
    const refused = await fetchStreamUrl("idW1r______").catch((x) => x);
    expect(refused.message).toBe(noPot(`${WALL_MESSAGES.guest} ${WALL_FIX.signin}`));
  });

  it("keeps the browser's account for a signed-in profile while legacy login is shown", async () => {
    signedInProfile();
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW1b______").catch((x) => x);
    expect(e.message).toMatch(/Use your browser's YouTube account\.$/);
  });

  it("does not say guest when no cookies were sent", async () => {
    h.settings = { ...guestThenBrowser, cookieSource: "none", streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW2_______").catch((x) => x);
    expect(e).toMatchObject({ code: -32040, message: noPot(`${WALL_MESSAGES.none} ${WALL_FIX.browser}`), data: { identity: "none" } });
    expect(e.message).not.toMatch(/guest/);
  });

  it("reports -32041 when the browser's cookies met the wall too", async () => {
    setBrowserSignedInForTest(async () => true);
    ytdlpAnswers(() => ({ err: WALL }));
    const e = await fetchStreamUrl("idW3_______").catch((x) => x);
    expect(e).toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browser),
                              data: { identity: "browser", signedIn: true } });
    expect(e.message).not.toMatch(/guest/);
  });

  it("offers no switch to nightly when yt-dlp is on nightly already", async () => {
    setBrowserSignedInForTest(async () => true);
    h.channel = "nightly";
    try {
      ytdlpAnswers(() => ({ err: WALL }));
      const e = await fetchStreamUrl("idW3n______").catch((x) => x);
      expect(e).toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browserNightly) });
      expect(e.message).not.toMatch(/nightly/);
    } finally { h.channel = "stable"; }
  });

  it("says the browser is signed out when its store has no YouTube login", async () => {
    setBrowserSignedInForTest(async () => false);
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW4_______")).rejects.toMatchObject({
      code: -32041, message: noPot(WALL_MESSAGES.browserSignedOut), data: { signedIn: false } });
  });

  it("keeps the browser-only wall at -32041", async () => {
    h.settings = { ...guestThenBrowser, cookieSource: "browser" };
    setBrowserSignedInForTest(async () => null);
    ytdlpAnswers(() => ({ err: WALL }));
    const before = Date.now() + 1;
    await new Promise((ok) => setTimeout(ok, 2));
    await expect(fetchStreamUrl("idW5_______")).rejects.toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browser) });
    expect(botWallAt()).toBeGreaterThanOrEqual(before);
  });

  it("a head's wall pauses no matching and is not remembered for a play", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const was = botWallAt();
    await new Promise((ok) => setTimeout(ok, 2));
    await expect(fetchStreamUrl("idW7_______", { low: true })).rejects.toMatchObject({ code: -32040 });
    expect(botWallAt()).toBe(was);
    h.ytdlp.mockClear();
    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await fetchStreamUrl("idW7_______")).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalled();
    invalidateStreamCache("idW7_______");
  });

  it("answers a recent wall at once, and asks again when fresh", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const before = Date.now() + 1;
    await new Promise((ok) => setTimeout(ok, 2));
    await expect(fetchStreamUrl("idW6_______")).rejects.toMatchObject({ code: -32040 });
    expect(botWallAt()).toBeGreaterThanOrEqual(before);
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
    await expect(fetchStreamUrl("idW6_______")).rejects.toMatchObject({ code: -32040 });
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await fetchStreamUrl("idW6_______", { fresh: true })).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalledTimes(4);
  });

  it("a retry asks for a new URL even while the cached one has not expired", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await fetchStreamUrl("idFresh1___")).ok).toBe(true);
    const asked = h.ytdlp.mock.calls.length;
    expect((await fetchStreamUrl("idFresh1___")).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalledTimes(asked);
    expect((await fetchStreamUrl("idFresh1___", { fresh: true })).ok).toBe(true);
    expect(h.ytdlp.mock.calls.length).toBeGreaterThan(asked);
    invalidateStreamCache("idFresh1___");
  });

  it("asks again after the cookies change or the walls are forgotten", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW7_______")).rejects.toMatchObject({ code: -32040 });
    h.settings = { ...guestThenBrowser };
    ytdlpAnswers((id) => id === "browser" ? { url: GOOD } : { err: WALL });
    expect((await fetchStreamUrl("idW7_______")).ok).toBe(true);

    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idW8_______")).rejects.toMatchObject({ code: -32040 });
    forgetWalls();
    const before = h.ytdlp.mock.calls.length;
    await expect(fetchStreamUrl("idW8_______")).rejects.toMatchObject({ code: -32040 });
    expect(h.ytdlp.mock.calls.length).toBe(before + 3);
  });

  it("shares one resolve between a prefetch and the play that follows it", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    const [a, b] = await Promise.all([fetchStreamUrl("idW9_______").catch((x) => x), fetchStreamUrl("idW9_______").catch((x) => x)]);
    expect(a.code).toBe(-32040);
    expect(b.code).toBe(-32040);
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
  });

  it("gives the browser's own reason when it got past the wall to no format", async () => {
    ytdlpAnswers((id) => id === "guest" ? { err: WALL }
      : { err: "Requested format is not available. Use --list-formats for a list of available formats" });
    expect(await fetchStreamUrl("idW10______")).toEqual({ ok: false,
      error: "Requested format is not available. Use --list-formats for a list of available formats" });
  });

  it("moves to the browser after a wall under the guest", async () => {
    ytdlpAnswers((id) => id === "guest" ? { err: WALL } : { url: GOOD });
    expect((await fetchStreamUrl("idA________")).ok).toBe(true);
  });

  it("moves on after a walled URL", async () => {
    ytdlpAnswers((id, client) => id === "guest"
      ? (client === "default" ? { url: WALLED } : { err: "Video unavailable" })
      : { url: GOOD });
    expect((await fetchStreamUrl("idB________")).ok).toBe(true);
  });

  it("calls a refused URL refused, not the unavailable a later client says, and asks again next time", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers((_id, client) => client === "default" ? { url: WALLED } : { err: "This video is unavailable" });
    expect(await fetchStreamUrl("idB2_______")).toEqual({ ok: false, error: REFUSED_STREAM });
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
    expect(await fetchStreamUrl("idB2_______")).toEqual({ ok: false, error: REFUSED_STREAM });
    expect(h.ytdlp).toHaveBeenCalledTimes(6);
  });

  it("keeps a refused URL's reason when the browser then finds the video unavailable", async () => {
    ytdlpAnswers((id, client) => id === "guest" && client === "default" ? { url: WALLED } : { err: "Video unavailable" });
    expect(await fetchStreamUrl("idB3_______")).toEqual({ ok: false, error: REFUSED_STREAM });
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
      expect((await fetchStreamUrl("idT1_______")).ok).toBe(true);
      expect(slept).toHaveLength(1);
      expect(slept[0]).toBeGreaterThan(2900);
      expect(slept[0]).toBeLessThanOrEqual(4000);
      expect(h.ytdlp).toHaveBeenCalledTimes(1);
    });

    it("waits at most 10 s", async () => {
      ytdlpAnswers(() => ({ url: GATED, available_at: Math.floor(Date.now() / 1000) + 600 }));
      expect((await fetchStreamUrl("idT2_______")).ok).toBe(true);
      expect(slept).toEqual([10000]);
    });

    it("does not wait for a format already available", async () => {
      ytdlpAnswers(() => ({ url: GOOD, available_at: Math.floor(Date.now() / 1000) - 5 }));
      expect((await fetchStreamUrl("idT3_______")).ok).toBe(true);
      expect(slept).toEqual([]);
    });

    it("logs the client that supplied the URL and the wait", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        ytdlpAnswers(() => ({ url: GATED, available_at: Math.floor(Date.now() / 1000) + 3, format_id: "251" }));
        expect((await fetchStreamUrl("idT4_______")).ok).toBe(true);
        const lines = log.mock.calls.map((c) => String(c[0]));
        expect(lines.some((l) => /yt-dlp resolved idT4_______ .*default c=TVHTML5 itag 251, waited \d\.\ds/.test(l))).toBe(true);
        expect(lines.some((l) => l.includes(GATED))).toBe(false);
      } finally { log.mockRestore(); }
    });
  });

  it("asks web_music for the ad-free player response, except with the browser's cookies", async () => {
    setPremiumForTest(async () => null);
    ytdlpAnswers((id, client) => client === "web_music" && id === "guest" ? { url: GOOD } : { err: "Video unavailable" });
    expect((await fetchStreamUrl("idP1_______")).ok).toBe(true);
    const ex = (call: unknown[]) => (call[0] as string[]).find((a) => a.startsWith("youtube:")) ?? "";
    expect(ex(h.ytdlp.mock.calls[1])).toMatch(/player_client=web_music;.*use_ad_playback_context=true/);
    expect(ex(h.ytdlp.mock.calls[0])).not.toMatch(/use_ad_playback_context/);

    h.ytdlp.mockReset();
    h.settings = { ...guestThenBrowser, cookieSource: "browser" };
    ytdlpAnswers((_id, client) => client === "web_music" ? { url: GOOD } : { err: "Video unavailable" });
    expect((await fetchStreamUrl("idP2_______")).ok).toBe(true);
    expect(ex(h.ytdlp.mock.calls[1])).not.toMatch(/use_ad_playback_context/);
    setPremiumForTest(null);
  });

  it("gives the browser's cookies the ad-free response only once the account is known not Premium", async () => {
    const ex = (call: unknown[]) => (call[0] as string[]).find((a) => a.startsWith("youtube:")) ?? "";
    h.settings = { ...guestThenBrowser, cookieSource: "browser" };
    try {
      for (const [premium, id, asked] of [[false, "idP3_______", true], [true, "idP4_______", false]] as const) {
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
    expect((await fetchStreamUrl("idF1_______")).ok).toBe(true);
    const args: string[] = h.ytdlp.mock.calls[0][0];
    expect(args[args.indexOf("-f") + 1]).toBe(AUDIO_FORMAT);
    expect(AUDIO_FORMAT.split("/")).toEqual(["bestaudio[acodec=opus][audio_channels<=2]",
      "bestaudio[ext=m4a][audio_channels<=2]", "bestaudio[audio_channels<=2]", "bestaudio", "best"]);
  });

  it("a head asks for the smallest stream and never touches the play cache", async () => {
    primeStreamCacheForTest("idH1_______", "https://rr1.googlevideo.com/cached?expire=9999999999&clen=10");
    ytdlpAnswers(() => ({ url: GOOD, format_id: "249" }));
    const head = await fetchStreamUrl("idH1_______", { low: true });
    expect(head).toMatchObject({ ok: true, url: GOOD, quality: { codec: "opus", bitrate: 50 } });
    const args: string[] = h.ytdlp.mock.calls[0][0];
    expect(args[args.indexOf("-f") + 1]).toBe(HEAD_AUDIO_FORMAT);
    expect(HEAD_AUDIO_FORMAT.split("/").slice(0, 2)).toEqual(["249", "139"]);
    expect(await fetchStreamUrl("idH1_______")).toMatchObject({ url: "https://rr1.googlevideo.com/cached?expire=9999999999&clen=10" });
    invalidateStreamCache("idH1_______");
    await fetchStreamUrl("idH2_______", { low: true });
    h.ytdlp.mockClear();
    ytdlpAnswers(() => ({ url: GOOD, format_id: "251" }));
    expect(await fetchStreamUrl("idH2_______")).toMatchObject({ quality: { bitrate: 130 } });
    expect(h.ytdlp).toHaveBeenCalledTimes(1);
    invalidateStreamCache("idH2_______");
  });

  it("70 heads during a play leave the playing and prefetched entries intact", async () => {
    ytdlpAnswers(() => ({ url: GOOD, format_id: "251" }));
    h.relay.mockClear();
    await fetchStreamUrl("idPlay_____");
    await fetchStreamUrl("idNext_____");
    expect(h.relay).toHaveBeenCalledTimes(2);
    ytdlpAnswers(() => ({ url: GOOD + "&head", format_id: "249", http_headers: { "User-Agent": "ua" } } as any));
    for (let i = 0; i < 70; i++) {
      const r = await fetchStreamUrl(`idHead${String(i).padStart(5, "0")}`, { low: true });
      expect(r).toMatchObject({ ok: true, url: GOOD + "&head", headers: { "User-Agent": "ua" } });
    }
    expect(h.relay).toHaveBeenCalledTimes(2);
    for (const id of ["idPlay_____", "idNext_____"]) { expect(streamCacheHas(id)).toBe(true); invalidateStreamCache(id); }
  });

  it("a head's failure never asks for a yt-dlp update or the nightly prompt", async () => {
    h.update.mockClear();
    ytdlpAnswers(() => ({ err: "Requested format is not available. Use --list-formats for a list of available formats" }));
    expect((await fetchStreamUrl("idStale____", { low: true })).ok).toBe(false);
    await new Promise((ok) => setTimeout(ok, 5));
    expect(h.update).not.toHaveBeenCalled();
    await fetchStreamUrl("idStale____");
    await new Promise((ok) => setTimeout(ok, 5));
    expect(h.update).toHaveBeenCalled();
  });

  it("a muxed-only video's head resolves", async () => {
    h.ytdlp.mockImplementation(async (args: string[]) => {
      const f = args[args.indexOf("-f") + 1].split("/");
      if (!f.includes("best")) throw Object.assign(new Error("yt-dlp failed"), { stderr: "ERROR: [youtube] x: Requested format is not available" });
      return { stdout: JSON.stringify({ url: GOOD, format_id: "18", title: "t", channel: "c", duration: 1, thumbnail: "" }) };
    });
    expect(await fetchStreamUrl("idMuxed____", { low: true })).toMatchObject({ ok: true, url: GOOD });
  });

  it("a head's in-process pick is Opus 50 kbps, then AAC 48 kbps, then the smallest", () => {
    const f = (itag: number, mime: string, bitrate: number, extra: object = {}) =>
      ({ itag, mime_type: mime, audio_quality: "AUDIO_QUALITY_LOW", bitrate, audio_channels: 2, ...extra });
    const all = [f(251, "audio/webm; codecs=\"opus\"", 130000), f(140, "audio/mp4", 130000), f(139, "audio/mp4", 48000),
                 f(249, "audio/webm; codecs=\"opus\"", 50000, { is_drc: true }), f(249, "audio/webm; codecs=\"opus\"", 50000),
                 f(250, "audio/webm; codecs=\"opus\"", 70000)];
    const low = pickAudioFormat(all, { low: true });
    expect([low?.itag, (low as { is_drc?: boolean }).is_drc]).toEqual([249, undefined]);
    expect(pickAudioFormat(all.filter((x) => x.itag !== 249), { low: true })?.itag).toBe(139);
    expect(pickAudioFormat(all.filter((x) => x.itag !== 249 && x.itag !== 139), { low: true })?.itag).toBe(250);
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
    expect((plain as { is_drc?: boolean }).is_drc).toBeFalsy();
    const premium = [...standard, f(774, 'audio/webm; codecs="opus"', "AUDIO_QUALITY_HIGH", 260000)];
    expect(pickAudioFormat(premium)?.itag).toBe(774);
    expect(pickAudioFormat(standard.filter((x) => !/opus/.test(x.mime_type)))?.itag).toBe(140);
  });

  it("never asks the browser when the guest resolves", async () => {
    ytdlpAnswers((id) => id === "guest" ? { url: GOOD } : { err: "should not be asked" });
    expect((await fetchStreamUrl("idK________")).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalledTimes(1);
  });

  it("reports the browser's wall when the browser's cookies cannot be read", async () => {
    ytdlpAnswers((id) => id === "guest"
      ? { err: WALL }
      : { err: "could not find firefox cookies database in /home/x/.mozilla/firefox" });
    await expect(fetchStreamUrl("idI________")).rejects.toMatchObject({
      code: -32041, message: noPot(WALL_MESSAGES.browserUnread), data: { identity: "browser" } });
  });

  it("reports the browser's wall when the browser finds the video unavailable", async () => {
    ytdlpAnswers((id) => id === "guest" ? { err: WALL } : { err: "Video unavailable" });
    await expect(fetchStreamUrl("idC________")).rejects.toMatchObject({ code: -32041, message: noPot(WALL_MESSAGES.browser) });
  });

  it("stops at an unavailable video without asking the browser", async () => {
    ytdlpAnswers(() => ({ err: "Video unavailable" }));
    const r = await fetchStreamUrl("idD________");
    expect(r).toEqual({ ok: false, error: "Video unavailable" });
    expect(h.ytdlp).toHaveBeenCalledTimes(3);
  });

  it("says how each stream was resolved: innertube, yt-dlp, or a cached one", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    oneAudio(GOOD);
    const fast = await fetchStreamUrl("idVia1_____");
    expect(fast.ok && fast.via).toBe("innertube (guest; YTMUSIC itag 251)");
    const again = await fetchStreamUrl("idVia1_____");
    expect(again.ok && again.via).toBe("cached, innertube (guest; YTMUSIC itag 251)");
    h.poTokenSession.mockResolvedValue(null);
    ytdlpAnswers((id) => id === "guest" ? { err: WALL } : { url: GOOD });
    const slow = await fetchStreamUrl("idVia2_____");
    expect(slow.ok && slow.via).toMatch(/^yt-dlp \(browser; default .*itag/);
  });

  it("a resolve names its quality by itag", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    oneAudio(GOOD);
    const fast = await fetchStreamUrl("idQ1_______");
    expect(fast.ok && fast.quality?.codec).toBe("opus");
    expect(fast.ok && fast.quality).toEqual(youtubeQuality(251));
    const again = await fetchStreamUrl("idQ1_______");
    expect(again.ok && again.quality).toEqual(youtubeQuality(251));
    h.poTokenSession.mockResolvedValue(null);
    ytdlpAnswers(() => ({ url: GOOD, format_id: "140" }));
    const slow = await fetchStreamUrl("idQ2_______");
    expect(slow.ok && slow.quality).toEqual(youtubeQuality(140));
  });

  it("a resolve names its format, cached or not", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    oneAudio(GOOD);
    const fast = await fetchStreamUrl("idFmt1_____");
    expect(fast.ok && fast.format).toBe("251");
    const again = await fetchStreamUrl("idFmt1_____");
    expect(again.ok && again.via).toMatch(/^cached/);
    expect(again.ok && again.format).toBe("251");
    h.poTokenSession.mockResolvedValue(null);
    ytdlpAnswers(() => ({ url: GOOD, format_id: "251-drc" }));
    const slow = await fetchStreamUrl("idFmt2_____");
    expect(slow.ok && slow.format).toBe("251-drc");
  });

  it("a resolve carries the format's loudness", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    oneAudio(GOOD, { loudness_db: -3.86, track_absolute_loudness_lkfs: -10.86 });
    const fast = await fetchStreamUrl("idL1_______");
    expect(fast.ok && fast.quality).toEqual({ ...youtubeQuality(251), loudness: -10.86 });
    const again = await fetchStreamUrl("idL1_______");
    expect(again.ok && again.via).toMatch(/^cached/);
    expect(again.ok && again.quality).toEqual({ ...youtubeQuality(251), loudness: -10.86 });
  });

  it("an itag melo has no figures for keeps the estimate the copy had, with its loudness", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    oneAudio(GOOD, { itag: 600, track_absolute_loudness_lkfs: -10.86 });
    const r = await fetchStreamUrl("idL3_______");
    expect(r.ok && r.quality).toEqual({ ...youtubeQuality(251), loudness: -10.86 });
    oneAudio(GOOD, { itag: 600 });
    const bare = await fetchStreamUrl("idL4_______");
    expect(bare.ok && bare.quality).toBeUndefined();
  });

  it("a format without the field has none", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    oneAudio(GOOD, { loudness_db: -3.86 });
    const r = await fetchStreamUrl("idL2_______");
    expect(r.ok && r.quality).toEqual(youtubeQuality(251));
    expect(r.ok && r.quality && "loudness" in r.quality).toBe(false);
  });

  it("YouTube's loudness is the format's absolute LKFS, within R128's range", () => {
    expect(youtubeLoudness({ loudness_db: 2.26, track_absolute_loudness_lkfs: -4.74 })).toBe(-4.74);
    expect(youtubeLoudness({ loudness_db: -3.86 })).toBeUndefined();
    expect(youtubeLoudness({ track_absolute_loudness_lkfs: 1.5 })).toBeUndefined();
    expect(youtubeLoudness({ track_absolute_loudness_lkfs: Number.NaN })).toBeUndefined();
    expect(youtubeLoudness({ track_absolute_loudness_lkfs: -80 })).toBeUndefined();
  });

  const oneAudio = (url: string, extra: object = {}) => setSessionBuilderForTest(async () => ({
    session: { player: {} },
    getBasicInfo: async () => ({
      playability_status: { status: "OK" },
      streaming_data: { adaptive_formats: [{ itag: 251, has_audio: true, has_video: false, decipher: async () => url, ...extra }] },
      basic_info: { title: "t", author: "a", duration: 1 },
    }),
  }) as never);

  it("tells the language of the video's automatic captions, the speech YouTube heard", async () => {
    const heard: Array<[string, string]> = [];
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onSpeechLanguage((id, lang) => heard.push([id, lang]));
    try {
      h.held.set("idSp1______", "ahead"); h.held.set("idSp2______", "ahead");
      oneAudio(GOOD);
      await fetchStreamUrl("idSp2______");
      setSessionBuilderForTest(async () => ({
        session: { player: {} },
        getBasicInfo: async () => ({
          playability_status: { status: "OK" },
          streaming_data: { adaptive_formats: [{ itag: 251, has_audio: true, has_video: false, decipher: async () => GOOD }] },
          basic_info: { title: "t", author: "a", duration: 1 },
          captions: { caption_tracks: [{ language_code: "en", kind: undefined }, { language_code: "ja", kind: "asr" }] },
        }),
      }) as never);
      await fetchStreamUrl("idSp1______");
      expect(heard).toEqual([["idSp1______", "ja"]]);
      expect(log.mock.calls.map((c) => String(c[0])).filter((l) => /\[streams\] (heard|no asr)/.test(l)))
        .toEqual(["[streams] no asr (idSp2______, YTMUSIC)", "[streams] heard ja (idSp1______, YTMUSIC)"]);
    } finally { onSpeechLanguage(null); log.mockRestore(); }
  });

  it("plays on a token minted ahead without asking for the minter", async () => {
    h.held.set("idAh1______", "ahead"); h.poTokenSession.mockClear();
    oneAudio(GOOD);
    const r = await fetchStreamUrl("idAh1______");
    expect(r.ok && r.url).toContain("pot=ahead");
    expect(h.poTokenSession).not.toHaveBeenCalled();
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("mints afresh on the same URL when a token minted ahead is refused, not via yt-dlp", async () => {
    h.held.set("idAh2______", "walled"); h.held.set("other", "x"); h.dropped = [];
    const mint = vi.fn(async () => "fresh");
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint });
    oneAudio("https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10");
    const r = await fetchStreamUrl("idAh2______");
    expect(r.ok && r.url).toContain("pot=fresh");
    expect(mint).toHaveBeenCalledWith("idAh2______");
    expect(h.dropped).toHaveLength(1);
    expect(h.held.size).toBe(0);
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("a head never takes or drops a play's held PO token", async () => {
    h.held.set("idAh3______", "walled"); h.dropped = [];
    const mint = vi.fn(async () => "fresh");
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint });
    oneAudio("https://rr1.googlevideo.com/videoplayback?expire=9999999999&clen=10");
    const r = await fetchStreamUrl("idAh3______", { low: true });
    expect(r.ok && r.url).toContain("pot=fresh");
    expect(h.dropped).toEqual([]);
    expect(h.held.get("idAh3______")).toBe("walled");
    h.held.clear();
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
    const r = await fetchStreamUrl("idG________");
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
      expect((await fetchStreamUrl("idH________")).ok).toBe(true);
      expect(log.mock.calls.some((c) => /innertube resolved idH________ .*; MWEB itag 251\)/.test(String(c[0])))).toBe(true);
    } finally { log.mockRestore(); }
    expect(asked).toEqual(["YTMUSIC", "MWEB"]);
  });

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
      await expect(fetchStreamUrl("idR1_______")).rejects.toMatchObject({ code: -32042, message: REGION_TEXT });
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
    await expect(fetchStreamUrl("idR2_______")).rejects.toMatchObject({ code: -32042, message: REGION_TEXT });
    expect(h.ytdlp.mock.calls.some(([a]) => (a as string[]).includes("--cookies-from-browser"))).toBe(false);
  });

  it("asks yt-dlp when only one innertube client says region", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    const ytm = Parser.parseResponse(JSON.parse(regionFx("player-ytmusic.json"))).playability_status;
    setSessionBuilderForTest(async () => ({
      session: { player: {} },
      getBasicInfo: async (_id: string, o: { client: string }) => ({ playability_status: o.client === "YTMUSIC" ? ytm
        : { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you’re not a bot" } }),
    }) as never);
    ytdlpAnswers(() => ({ url: GOOD }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try { expect((await fetchStreamUrl("idR4_______")).ok).toBe(true); } finally { log.mockRestore(); }
  });

  it("tries the browser when one client says region and another met the wall", async () => {
    ytdlpAnswers((identity, client) => identity === "browser" ? { url: GOOD }
      : client === "web_music" ? { err: REGION_TEXT } : { err: WALL });
    expect((await fetchStreamUrl("idR5_______")).ok).toBe(true);
  });

  it("says region once every identity failed and one said region", async () => {
    setBrowserSignedInForTest(async () => true);
    ytdlpAnswers((identity, client) => identity === "browser" ? { err: "Video unavailable" }
      : client === "web_music" ? { err: REGION_TEXT } : { err: WALL });
    await expect(fetchStreamUrl("idR6_______")).rejects.toMatchObject({ code: -32042, message: REGION_TEXT });
  });

  it("keeps a refused URL ahead of another client's region", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers((_i, client) => client === "default" ? { url: WALLED } : { err: REGION_TEXT });
    expect(await fetchStreamUrl("idR7_______")).toEqual({ ok: false, error: REFUSED_STREAM });
  });

  it("keeps a bare Video unavailable an ordinary failure", async () => {
    ytdlpAnswers(() => ({ err: "Video unavailable" }));
    expect(await fetchStreamUrl("idR3_______")).toEqual({ ok: false, error: "Video unavailable" });
  });

  const AGE = "Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies.";

  it("reports an age-restricted video as its own failure, naming the browser's account while legacy login is shown", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: AGE }));
    const e = await fetchStreamUrl("idA1_______").catch((x) => x);
    expect(e).toBeInstanceOf(RpcError);
    expect(e).toMatchObject({ code: AGE_RESTRICTED, message: `${AGE_MESSAGES.signedOut} ${WALL_FIX.browser}` });
    expect(e.message).not.toMatch(/cookies|https?:/);
  });

  it("names Sign in for an age-restricted video when legacy login is hidden", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same", legacyLogin: "off" };
    ytdlpAnswers(() => ({ err: AGE }));
    await expect(fetchStreamUrl("idA2_______")).rejects.toMatchObject({
      code: AGE_RESTRICTED, message: `${AGE_MESSAGES.signedOut} ${WALL_FIX.signin}` });
  });

  it("says a signed-in profile was refused, and offers no sign-in", async () => {
    signedInProfile();
    h.settings = { ...guestThenBrowser, streamCookieSource: "same", legacyLogin: "off" };
    ytdlpAnswers(() => ({ err: AGE }));
    await expect(fetchStreamUrl("idA3_______")).rejects.toMatchObject({ code: AGE_REFUSED, message: AGE_MESSAGES.signedIn });
  });

  it("tries the browser's account on an age gate, and says so when it is refused too", async () => {
    setBrowserSignedInForTest(async () => true);
    ytdlpAnswers(() => ({ err: AGE }));
    await expect(fetchStreamUrl("idA4_______")).rejects.toMatchObject({ code: AGE_REFUSED, message: AGE_MESSAGES.signedIn });
    expect(h.ytdlp.mock.calls.some(([a]) => (a as string[]).includes("--cookies-from-browser"))).toBe(true);
  });

  it("plays an age-restricted video the browser's account gets past", async () => {
    ytdlpAnswers((identity) => identity === "browser" ? { url: GOOD } : { err: AGE });
    expect((await fetchStreamUrl("idA5_______")).ok).toBe(true);
  });

  it("takes innertube's age LOGIN_REQUIRED when yt-dlp names nothing better", async () => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    h.settings = { ...guestThenBrowser, streamCookieSource: "same", legacyLogin: "off" };
    setSessionBuilderForTest(async () => ({
      session: { player: {} },
      getBasicInfo: async () => ({ playability_status: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm your age" } }),
    }) as never);
    ytdlpAnswers(() => ({ err: "Video unavailable" }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(fetchStreamUrl("idA6_______")).rejects.toMatchObject({
        code: AGE_RESTRICTED, message: `${AGE_MESSAGES.signedOut} ${WALL_FIX.signin}` });
    } finally { log.mockRestore(); }
  });

  it("keeps the bot wall's sign-in line apart from the age gate", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ err: WALL }));
    await expect(fetchStreamUrl("idA7_______")).rejects.toMatchObject({ code: -32040 });
  });

  const said = (by: Record<string, { status: string; reason: string; sub?: string }>) => {
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    setSessionBuilderForTest(async () => ({
      session: { player: {} },
      getBasicInfo: async (_id: string, o: { client: string }) => {
        const { sub, ...st } = by[o.client];
        const playability_status = { ...st, ...(sub ? { error_screen: { subreason: { toString: () => sub } } } : {}) };
        if (st.status === "ERROR") throw new Utils.InnertubeError("This video is unavailable", playability_status);
        return { playability_status };
      },
    }) as never);
  };
  const gone = { YTMUSIC: { status: "ERROR", reason: "Video unavailable", sub: "N/A" },
                 MWEB: { status: "ERROR", reason: "This video is unavailable" } };
  const quiet = async <T>(f: () => Promise<T>): Promise<T> => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try { return await f(); } finally { log.mockRestore(); }
  };

  it("a head takes innertube's unavailable from every client as final, with no yt-dlp", async () => {
    said(gone);
    ytdlpAnswers(() => ({ err: "This video is unavailable" }));
    expect(await quiet(() => fetchStreamUrl("idGone1____", { low: true }))).toEqual({ ok: false, error: "This video is unavailable", gone: true });
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("a head takes removed and private as final too", async () => {
    said({ YTMUSIC: { status: "ERROR", reason: "Video unavailable", sub: "This video has been removed by the uploader" },
           MWEB: { status: "ERROR", reason: "This video has been removed by the uploader" } });
    expect(await quiet(() => fetchStreamUrl("idGone2____", { low: true })))
      .toEqual({ ok: false, error: "This video has been removed by the uploader", gone: true });
    said({ YTMUSIC: { status: "LOGIN_REQUIRED", reason: "This video is private" },
           MWEB: { status: "LOGIN_REQUIRED", reason: "Private video", sub: "Sign in if you've been granted access to this video" } });
    expect((await quiet(() => fetchStreamUrl("idGone3____", { low: true }))).ok).toBe(false);
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("a head takes YouTube's other gone wordings as final", async () => {
    for (const [n, reason] of ["This video isn't available anymore",
      "This video is no longer available because the YouTube account associated with this video has been terminated."].entries()) {
      said({ YTMUSIC: { status: "ERROR", reason: "Video unavailable", sub: reason }, MWEB: { status: "ERROR", reason } });
      const r = await quiet(() => fetchStreamUrl(`idGoneW${n}`, { low: true }));
      expect(r).toEqual({ ok: false, error: reason, gone: true });
    }
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("a play's thrown region answer stays an ordinary failure, as before", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    said({ YTMUSIC: { status: "ERROR", reason: "Video unavailable", sub: REGION_TEXT },
           MWEB: { status: "ERROR", reason: REGION_TEXT } });
    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await quiet(() => fetchStreamUrl("idGone5____"))).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalled();
    invalidateStreamCache("idGone5____");
  });

  it("a play keeps yt-dlp's fallbacks after innertube's unavailable", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    said(gone);
    ytdlpAnswers(() => ({ url: GOOD }));
    expect((await quiet(() => fetchStreamUrl("idGone4____"))).ok).toBe(true);
    expect(h.ytdlp).toHaveBeenCalled();
    invalidateStreamCache("idGone4____");
  });

  it("a head asks yt-dlp when a client's refusal is not the video being gone", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    ytdlpAnswers(() => ({ url: GOOD }));
    for (const [n, other] of [
      { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you’re not a bot" },
      { status: "ERROR", reason: "This content isn't available, try again later." },
      { status: "UNPLAYABLE", reason: "Video unavailable", sub: REGION_TEXT },
      { status: "ERROR", reason: "Video unavailable", sub: "This content isn't available, try again later." },
      { status: "LOGIN_REQUIRED", reason: "Video unavailable", sub: "Sign in to confirm you’re not a bot" },
      { status: "ERROR", reason: "Video unavailable", sub: "Something went wrong" },
    ].entries()) {
      h.ytdlp.mockClear();
      said({ YTMUSIC: gone.YTMUSIC, MWEB: other });
      expect((await quiet(() => fetchStreamUrl(`idNotGone_${n}`, { low: true }))).ok).toBe(true);
      expect(h.ytdlp).toHaveBeenCalled();
    }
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
    await actions.execute("player", { client: "YTMUSIC", playbackContext: ctx });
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

  const userCase = (muxed: Fmt[]) => (id: string, client: string) =>
    id === "guest" ? { err: WALL }
    : client === "default" ? muxed
    : client === "web_music" ? { err: WALL } : { err: "This video is unavailable" };

  it("plays the muxed stream the signed-in default client offers", async () => {
    formatsBy(userCase([HLS_720]));
    const r = await fetchVideoStreamUrl("vidU1______", 720, ["vp9", "h264"]);
    expect(r).toMatchObject({ ok: true, videoId: "vidU1______", url: HLS_720.url });
  });

  it("still prefers a video-only stream when there is one", async () => {
    formatsBy(userCase([HLS_720, DASH_720]));
    const r = await fetchVideoStreamUrl("vidU2______", 720, ["vp9", "h264"]);
    expect(r).toMatchObject({ ok: true, url: DASH_720.url });
  });

  it("gives the browser's format reason, not the guest's wall, when nothing matches", async () => {
    formatsBy(userCase([]));
    const r = await fetchVideoStreamUrl("vidU3______", 720, ["av1"]);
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
      const r = await fetchVideoStreamUrl("vidG1______", 720, ["vp9"]);
      expect(r).toMatchObject({ ok: true, url: gated.url });
      expect(slept).toHaveLength(1);
    } finally { setSleepForTest(null); }
  });

  it("names the browser when every client under it met the wall", async () => {
    setBrowserSignedInForTest(async () => true);
    formatsBy(() => ({ err: WALL }));
    await expect(fetchVideoStreamUrl("vidU4______", 720, ["vp9"])).rejects.toMatchObject({
      code: -32041, message: noPot(WALL_MESSAGES.browser) });
  });
});

describe("visitorId", () => {
  it("reads the id out of a visitorData, URL-encoded or not", () => {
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
    const e = withFastPath(new RpcError(-32040, `${WALL_MESSAGES.guest} ${WALL_FIX.browser}`, { identity: "guest" }), "url walled (403)");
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

describe("age-restricted videos", () => {
  const ageFx = (name: string) => readFileSync(join(__dirname, "..", "test-fixtures", "age", name), "utf-8");
  const status = (name: string) => Parser.parseResponse(JSON.parse(ageFx(name))).playability_status;
  const guestThenBrowser = { cookieSource: "guest", browser: "firefox", cookieProfile: "Default", streamCookieSource: "browser" };
  const OK_251 = { playability_status: { status: "OK" },
    streaming_data: { adaptive_formats: [{ itag: 251, has_audio: true, has_video: false, decipher: async () => GOOD }] },
    basic_info: { title: "夜に駆ける", author: "YOASOBI", duration: 275 } };
  let asked: string[];
  const sessions = (answer: (who: string, client: string) => unknown) => setSessionBuilderForTest(async (id) => ({
    session: { player: {}, logged_in: true },
    getBasicInfo: async (_v: string, o: { client: string }) => {
      asked.push(`${id[0]} ${o.client}`);
      const a = answer(id[0], o.client) as { playability_status: { status: string } };
      if (a.playability_status.status === "ERROR") throw new Utils.InnertubeError("This video is unavailable", a.playability_status);
      return a;
    },
  }) as never);
  const signedOut = (client: string) => ({ playability_status: status(client === "YTMUSIC" ? "player-ytmusic.json"
    : client === "MWEB" ? "player-mweb.json" : "player-web_embedded.json") });
  const quiet = async <T>(f: () => Promise<T>): Promise<T> => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try { return await f(); } finally { log.mockRestore(); }
  };
  beforeEach(() => {
    asked = [];
    h.ytdlp.mockReset();
    h.poTokenSession.mockResolvedValue({ visitorData: "vd", mint: async () => "tok" });
    h.settings = { ...guestThenBrowser };
    setPremiumForTest(async () => null);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
      status: String(url).includes("walled") ? 403 : 206, body: { cancel: () => {} }, text: async () => "" })));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setSessionBuilderForTest(null);
    setBrowserSignedInForTest(null);
    forgetWalls();
    forgetAgeGatesForTest();
    invalidateStreamCache("x8VYWazR5mE");
    h.minted = null;
  });

  it("reads YouTube's age statuses", () => {
    expect(ageStatus(status("player-ytmusic.json")?.status, "Sign in to confirm your age")).toBe(true);
    expect(ageStatus("AGE_VERIFICATION_REQUIRED", "")).toBe(true);
    expect(ageStatus("AGE_CHECK_REQUIRED", "")).toBe(true);
    expect(ageStatus("LOGIN_REQUIRED", "Sign in to confirm you’re not a bot")).toBe(false);
  });

  it("signed out, fails at once: the embedded player is asked in MWEB's place, yt-dlp never", async () => {
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    sessions((_w, client) => signedOut(client));
    ytdlpAnswers(() => ({ err: "Sign in to confirm your age. This video may be inappropriate for some users." }));
    await expect(quiet(() => fetchStreamUrl("x8VYWazR5mE"))).rejects.toMatchObject({ code: AGE_RESTRICTED });
    expect(asked).toEqual(["guest YTMUSIC", "guest WEB_EMBEDDED"]);
    expect(h.ytdlp).not.toHaveBeenCalled();
    expect(knownAgeGate("x8VYWazR5mE")).toMatch(/confirm your age/);
    asked = [];
    await expect(quiet(() => fetchStreamUrl("x8VYWazR5mE"))).rejects.toMatchObject({ code: AGE_RESTRICTED });
    expect(asked).toEqual([]);
  });

  it("goes from the signed-out guest straight to the account's creator client, in Opus", async () => {
    setBrowserSignedInForTest(async () => true);
    sessions((who, client) => who === "guest" ? signedOut(client)
      : client === "YTMUSIC" ? { playability_status: status("player-ytmusic-unverified.json") } : OK_251);
    const r = await quiet(() => fetchStreamUrl("x8VYWazR5mE"));
    expect(r).toMatchObject({ ok: true, via: "innertube (browser; WEB_CREATOR itag 251)", quality: youtubeQuality(251) });
    expect(asked).toEqual(["guest YTMUSIC", "guest WEB_EMBEDDED", "browser YTMUSIC", "browser WEB_CREATOR"]);
    expect(h.ytdlp).not.toHaveBeenCalled();
  });

  it("a video known to need an age check skips the signed-out identity", async () => {
    setBrowserSignedInForTest(async () => true);
    sessions((who, client) => who === "guest" ? signedOut(client)
      : client === "YTMUSIC" ? { playability_status: status("player-ytmusic-unverified.json") } : OK_251);
    await quiet(() => fetchStreamUrl("x8VYWazR5mE"));
    invalidateStreamCache("x8VYWazR5mE");
    asked = [];
    expect((await quiet(() => fetchStreamUrl("x8VYWazR5mE"))).ok).toBe(true);
    expect(asked).toEqual(["browser YTMUSIC", "browser WEB_CREATOR"]);
  });

  it("asks yt-dlp for web_creator with a PO token before its default clients, and takes its best audio", async () => {
    setBrowserSignedInForTest(async () => true);
    sessions((who, client) => who === "guest" ? signedOut(client)
      : client === "YTMUSIC" ? { playability_status: status("player-ytmusic-unverified.json") }
      : { playability_status: { status: "LOGIN_REQUIRED", reason: "Please sign in" } });
    h.minted = { token: "tok", visitorData: "vd" };
    ytdlpAnswers((who, client) => who === "browser" && client.startsWith("web_creator") ? { url: GOOD, format_id: "251" }
      : { url: GOOD, format_id: "18" });
    const r = await quiet(() => fetchStreamUrl("x8VYWazR5mE"));
    expect(r).toMatchObject({ ok: true, format: "251", quality: youtubeQuality(251) });
    expect(h.ytdlp).toHaveBeenCalledTimes(1);
    const args = h.ytdlp.mock.calls[0][0] as string[];
    expect(args).toContain("--cookies-from-browser");
    expect(args.find((a) => a.startsWith("youtube:"))).toMatch(/^youtube:player_client=web_creator;.*po_token=web_creator\.gvs\+/);
    expect(args[args.indexOf("-f") + 1]).toBe(AUDIO_FORMAT);
  });

  it("labels the muxed itag 18 as the AAC it carries, not Opus", async () => {
    setBrowserSignedInForTest(async () => true);
    h.poTokenSession.mockResolvedValue(null);
    ytdlpAnswers((who) => who === "browser" ? { url: GOOD, format_id: "18" } : { err: "Sign in to confirm your age" });
    const r = await quiet(() => fetchStreamUrl("x8VYWazR5mE"));
    expect(r).toMatchObject({ ok: true, format: "18", quality: { codec: "aac", bitrate: 96, estimated: true } });
    expect(h.ytdlp.mock.calls.filter(([a]) => !(a as string[]).includes("--cookies-from-browser"))).toHaveLength(1);
  });

  it("names an itag it has no figures for as yt-dlp states it", () => {
    expect(ytdlpQuality({ acodec: "mp4a.40.2", abr: 95.6, asr: 44100 })).toEqual({ quality: { codec: "aac", bitrate: 96, sampleRate: 44100, estimated: true } });
    expect(ytdlpQuality({ acodec: "opus", abr: 0 })).toEqual({ quality: { codec: "opus", estimated: true } });
    expect(ytdlpQuality({ acodec: "none" })).toEqual({});
  });

  it("a download of a video known to need an age check asks web_creator first", async () => {
    setBrowserSignedInForTest(async () => true);
    sessions((_w, client) => signedOut(client));
    h.settings = { ...guestThenBrowser, streamCookieSource: "same" };
    await expect(quiet(() => fetchStreamUrl("x8VYWazR5mE"))).rejects.toMatchObject({ code: AGE_RESTRICTED });
    expect(downloadAttempts("x8VYWazR5mE")).toHaveLength(2);
    expect(downloadAttempts("other______")).toHaveLength(3);
  });
});
