import { describe, it, expect, vi, afterEach } from "vitest";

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

import { parseFeedback, feedbackBody } from "./feedback";
import { parseChipContinuationResponse, parseMusicHome, sendFeedback } from "./innertube";

// Hand-written from the renderer shapes YouTube's web client reads (no
// signed-in response is recorded in the repo); tokens and ids are invented.
const notification = (text: string, undo: string) => ([{ replaceEnclosingAction: { item: { notificationMultiActionRenderer: {
  responseText: { runs: [{ text }] },
  buttons: [
    { buttonRenderer: { text: { runs: [{ text: "Undo" }] },
      serviceEndpoint: { undoFeedbackEndpoint: { undoToken: undo, actions: [{ undoFeedbackAction: {} }] } } } },
    { buttonRenderer: { text: { runs: [{ text: "Tell us why" }] }, navigationEndpoint: { getSurveyCommand: {} } } },
  ],
} } } }]);
const sheetItem = (title: string, image: string, onTap: any) => ({ listItemViewModel: {
  title: { content: title },
  leadingImage: { sources: [{ clientResource: { imageName: image } }] },
  rendererContext: { commandContext: { onTap: { innertubeCommand: onTap } } },
} });
const feedbackCmd = (token: string, text: string, undo: string) =>
  ({ feedbackEndpoint: { feedbackToken: token, uiActions: { hideEnclosingContainer: true }, actions: notification(text, undo) } });

// a home feed lockup, its menu a sheet of list items
function lockup(id: string, signedIn: boolean) {
  const items = [
    sheetItem("Add to queue", "ADD_TO_QUEUE_TAIL", { signalServiceEndpoint: {} }),
    sheetItem("Save to playlist", "BOOKMARK_BORDER", { showSheetCommand: {} }),
    sheetItem("Share", "SHARE", { shareEntityServiceEndpoint: {} }),
    ...(signedIn ? [
      sheetItem("Not interested", "NOT_INTERESTED", feedbackCmd("NI_" + id, "Video removed", "UNDO_NI_" + id)),
      sheetItem("Don't recommend channel", "REMOVE", feedbackCmd("DR_" + id, "We won't recommend this channel to you again", "UNDO_DR_" + id)),
    ] : []),
    sheetItem("Send feedback", "FEEDBACK", { userFeedbackEndpoint: {} }),
  ];
  return { richItemRenderer: { content: { lockupViewModel: {
    contentId: id, contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
    contentImage: { thumbnailViewModel: { image: { sources: [{ url: "https://i/" + id, width: 480 }] } } },
    metadata: { lockupMetadataViewModel: {
      title: { content: "Video " + id },
      metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "Channel" } }] }] } },
      menuButton: { buttonViewModel: { onTap: { innertubeCommand: { showSheetCommand: { panelLoadingStrategy: { inlineContent: {
        sheetViewModel: { content: { listViewModel: { listItems: items } } } } } } } } } },
    } },
  } } } };
}

const menuItem = (text: string, icon: string, endpoint: any) =>
  ({ menuServiceItemRenderer: { text: { runs: [{ text }] }, icon: { iconType: icon }, serviceEndpoint: endpoint } });

describe("a feed item's feedback actions", () => {
  it("are read from a signed-in lockup's menu sheet, with the undo and what YouTube says", () => {
    const fb = parseFeedback(lockup("abcdefghijk", true));
    expect(fb).toEqual({
      notInterested: { token: "NI_abcdefghijk", undo: "UNDO_NI_abcdefghijk", notice: "Video removed" },
      dontRecommend: { token: "DR_abcdefghijk", undo: "UNDO_DR_abcdefghijk", notice: "We won't recommend this channel to you again" },
    });
  });

  it("are absent from a guest's menu (Add to queue, Save to playlist, Share, Send feedback)", () => {
    expect(parseFeedback(lockup("abcdefghijk", false))).toBeNull();
  });

  it("are read from a videoRenderer's menuServiceItemRenderers by icon, in any language", () => {
    const vr = { menu: { menuRenderer: { items: [
      menuItem("Zur Warteschlange", "ADD_TO_QUEUE_TAIL", { signalServiceEndpoint: {} }),
      menuItem("Kein Interesse", "NOT_INTERESTED", feedbackCmd("NI", "Video entfernt", "U1")),
      menuItem("Kanal nicht empfehlen", "REMOVE", feedbackCmd("DR", "Video entfernt", "U2")),
    ] } } };
    const fb = parseFeedback(vr);
    expect(fb?.notInterested?.token).toBe("NI");
    expect(fb?.dontRecommend?.token).toBe("DR");
    expect(fb?.notInterested?.notice).toBe("Video entfernt");
  });

  it("fall back to the English label when an entry has no icon", () => {
    const fb = parseFeedback({ items: [{ menuServiceItemRenderer: { text: { runs: [{ text: "Not interested" }] },
      serviceEndpoint: { feedbackEndpoint: { feedbackToken: "NI" } } } }] });
    expect(fb).toEqual({ notInterested: { token: "NI" } });
  });

  it("ignore other feedback entries (Remove from history uses DELETE)", () => {
    expect(parseFeedback({ items: [menuItem("Remove from watch history", "DELETE", feedbackCmd("X", "", ""))] })).toBeNull();
  });

  it("ride the recommended feed's items, and only where the item carries them", () => {
    const data = { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [
      lockup("aaaaaaaaaaa", true), lockup("bbbbbbbbbbb", false),
    ] } }] };
    const { tracks } = parseChipContinuationResponse(data, 30);
    expect(tracks.map((t) => t.id)).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]);
    expect(tracks[0].feedback?.notInterested?.token).toBe("NI_aaaaaaaaaaa");
    expect(tracks[1].feedback).toBeUndefined();
  });

  it("ride a YouTube Music home song from its menu", () => {
    const song = { musicResponsiveListItemRenderer: {
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: "Song", navigationEndpoint: { watchEndpoint: { videoId: "vid1" } } }] } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: "Artist" }] } } },
      ],
      menu: { menuRenderer: { items: [menuItem("Not interested", "NOT_INTERESTED", feedbackCmd("YNI", "", ""))] } },
    } };
    const home = { contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: {
      contents: [{ musicCarouselShelfRenderer: { header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: "Quick picks" }] } } },
                                                 contents: [song] } }],
    } } } }] } } };
    const item = parseMusicHome(home).sections[0].items[0];
    expect(item.videoId).toBe("vid1");
    expect(item.feedback).toEqual({ notInterested: { token: "YNI" } });
  });
});

describe("the feedback request", () => {
  afterEach(() => { vi.unstubAllGlobals(); jar = []; });
  const SIGNED_IN = [{ domain: ".youtube.com", name: "SAPISID", value: "abc/def" }];
  function stubFetch(status: number, answer: any) {
    const calls: { url: string; init: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return { ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => answer };
    }));
    return calls;
  }
  const PROCESSED = { feedbackResponses: [{ isProcessed: true }] };

  it("is youtubei.js's FeedbackEndpoint body", () => {
    expect(feedbackBody("T")).toEqual({ feedbackTokens: ["T"], isFeedbackTokenUnencrypted: false, shouldMerge: false });
  });

  it("posts the token to /feedback with the account, on the feed's own service", async () => {
    jar = SIGNED_IN;
    const calls = stubFetch(200, PROCESSED);
    await sendFeedback("NI_1", "youtube", "guest", "", "p");
    await sendFeedback("YNI", "ytmusic", "guest", "", "p");
    expect(calls.map((c) => c.url)).toEqual([
      "https://www.youtube.com/youtubei/v1/feedback?prettyPrint=false",
      "https://music.youtube.com/youtubei/v1/feedback?prettyPrint=false",
    ]);
    const body = JSON.parse(calls[0].init.body);
    expect(body.feedbackTokens).toEqual(["NI_1"]);
    expect(body.context.client.clientName).toBe("WEB");
    expect(JSON.parse(calls[1].init.body).context.client.clientName).toBe("WEB_REMIX");
    expect(calls[0].init.headers["Authorization"]).toMatch(/^SAPISIDHASH /);
  });

  it("is never sent signed out", async () => {
    const calls = stubFetch(200, PROCESSED);
    await expect(sendFeedback("NI_1", "youtube", "guest", "", "p")).rejects.toThrow(/401/);
    await expect(sendFeedback("NI_1", "ytmusic", "none", "", "")).rejects.toThrow(/401/);
    expect(calls.length).toBe(0);
  });

  it("fails when YouTube refuses it or leaves it unprocessed", async () => {
    jar = SIGNED_IN;
    stubFetch(500, {});
    await expect(sendFeedback("NI_1", "youtube", "guest", "", "p")).rejects.toThrow("feedback 500");
    stubFetch(200, { feedbackResponses: [{ isProcessed: false }] });
    await expect(sendFeedback("NI_1", "youtube", "guest", "", "p")).rejects.toThrow(/not processed/);
    await expect(sendFeedback("", "youtube", "guest", "", "p")).rejects.toThrow(/no feedback token/);
  });
});
