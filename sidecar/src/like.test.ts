import { describe, it, expect, vi, afterEach } from "vitest";

// The jar a test hands the guest profile: signed in when it holds a SAPISID.
let jar: { domain: string; name: string; value: string }[] = [];
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: { thumbQuality: "medium" } }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));
vi.mock("./guest-cookies", async (orig) => ({
  ...(await orig<typeof import("./guest-cookies")>()),
  getGuestCookies: async () => jar,
  captureResponseCookies: () => {},
}));

import { likeRequest, setRating, parseNextResponse } from "./innertube";

const SIGNED_IN = [{ domain: ".youtube.com", name: "SAPISID", value: "abc/def" },
                   { domain: ".youtube.com", name: "SID", value: "sid" }];

function stubFetch(status: number) {
  const calls: { url: string; init: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => ({}) };
  }));
  return calls;
}

describe("the like request", () => {
  afterEach(() => { vi.unstubAllGlobals(); jar = []; });

  it("names the video as its target, on like/like, like/dislike and like/removelike", () => {
    const like = likeRequest("dQw4w9WgXcQ", "LIKE"), dislike = likeRequest("dQw4w9WgXcQ", "DISLIKE"),
          remove = likeRequest("dQw4w9WgXcQ", "INDIFFERENT");
    expect(like.path).toBe("/youtubei/v1/like/like");
    expect(dislike.path).toBe("/youtubei/v1/like/dislike");
    expect(remove.path).toBe("/youtubei/v1/like/removelike");
    for (const r of [like, dislike, remove]) {
      expect(r.body.target).toEqual({ videoId: "dQw4w9WgXcQ" });
      expect(r.body.context.client.clientName).toBe("WEB");
    }
  });

  it("goes to www.youtube.com with the account's authorization", async () => {
    jar = SIGNED_IN;
    const calls = stubFetch(200);
    await setRating("dQw4w9WgXcQ", "LIKE", "guest", "", "p");
    await setRating("dQw4w9WgXcQ", "DISLIKE", "guest", "", "p");
    await setRating("dQw4w9WgXcQ", "INDIFFERENT", "guest", "", "p");
    expect(calls.map((c) => c.url)).toEqual([
      "https://www.youtube.com/youtubei/v1/like/like?prettyPrint=false",
      "https://www.youtube.com/youtubei/v1/like/dislike?prettyPrint=false",
      "https://www.youtube.com/youtubei/v1/like/removelike?prettyPrint=false",
    ]);
    const h = calls[0].init.headers;
    expect(calls[0].init.method).toBe("POST");
    expect(h["Authorization"]).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/);
    expect(h["X-Goog-AuthUser"]).toBe("0");
    expect(h["Origin"]).toBe("https://www.youtube.com");
    expect(h["Cookie"]).toContain("SAPISID=abc/def");
    for (const c of calls) expect(JSON.parse(c.init.body).target).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("is refused without a signed-in cookie, and nothing is sent", async () => {
    const calls = stubFetch(200);
    await expect(setRating("dQw4w9WgXcQ", "LIKE", "guest", "", "p")).rejects.toThrow(/401/);
    await expect(setRating("dQw4w9WgXcQ", "DISLIKE", "none", "", "")).rejects.toThrow(/401/);
    expect(calls.length).toBe(0);
  });

  it("fails on YouTube's refusal and on a bad id", async () => {
    jar = SIGNED_IN;
    stubFetch(401);
    await expect(setRating("dQw4w9WgXcQ", "LIKE", "guest", "", "p")).rejects.toThrow("like 401");
    stubFetch(500);
    await expect(setRating("dQw4w9WgXcQ", "INDIFFERENT", "guest", "", "p")).rejects.toThrow("like 500");
    await expect(setRating("local-1", "LIKE", "guest", "", "p")).rejects.toThrow(/video id/);
    await expect(setRating("dQw4w9WgXcQ", "LOVE" as any, "guest", "", "p")).rejects.toThrow(/rating/);
  });
});

// The like button of a live /next response, trimmed: likeStatusEntity sits
// beside the toggle that carries the count.
function nextWith(likeStatus?: string) {
  const likeVm: any = { toggleButtonViewModel: { toggleButtonViewModel: {
    defaultButtonViewModel: { buttonViewModel: { title: "19M" } } } } };
  if (likeStatus) likeVm.likeStatusEntity = { key: "EgtkUXc0dzlXZ1hjUSA-KAE%3D", likeStatus };
  return { contents: { twoColumnWatchNextResults: { results: { results: { contents: [
    { videoPrimaryInfoRenderer: { videoActions: { menuRenderer: { topLevelButtons: [
      { segmentedLikeDislikeButtonViewModel: { likeButtonViewModel: { likeButtonViewModel: likeVm } } }] } } } },
  ] } } } } };
}

describe("the playing video's like state", () => {
  it("reads likeStatus from /next's like button", () => {
    expect(parseNextResponse(nextWith("LIKE")).info?.likeStatus).toBe("LIKE");
    expect(parseNextResponse(nextWith("DISLIKE")).info?.likeStatus).toBe("DISLIKE");
    expect(parseNextResponse(nextWith("INDIFFERENT")).info?.likeStatus).toBe("INDIFFERENT");
    expect(parseNextResponse(nextWith("LIKE")).info?.likes).toBe("19M");
  });
  it("is empty when the button carries none", () => {
    expect(parseNextResponse(nextWith()).info?.likeStatus).toBe("");
  });
});
