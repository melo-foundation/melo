import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  settings: { cookieSource: "browser", browser: "firefox", cookieProfile: "", ui: { thumbQuality: "medium" } } as Record<string, unknown>,
}));
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => h.settings,
  localePref: () => ({ hl: "en", gl: "US" }),
}));
vi.mock("./ytdlp", () => ({ ytdlp: vi.fn(async () => { throw new Error("no yt-dlp in tests"); }),
                            looksStale: () => false, ytdlpChannel: () => "stable",
                            updateOnEvidence: async () => "skipped" }));
vi.mock("./potoken", () => ({ poTokenSession: vi.fn(), mintPoToken: async () => null, warmPoTokenSession: () => {},
  heldPoToken: () => null, dropHeldPoToken: () => {}, dropHeldPoTokens: () => {} }));
vi.mock("./stream-relay", () => ({ relayUrl: async (raw: string) => raw }));

import { setYtNetForTest } from "./yt-subscriptions";
import { parseHistory, fetchHistoryPage, historyCard, HISTORY_ID } from "./account-history";
import { fetchPlaylistTracks, moreList, setSessionBuilderForTest } from "./streams";

// Hand-built in YouTube.js's shapes, every value fake (test-fixtures/signed-in/README.txt)
const fx = (n: string) => JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "signed-in", n + ".json"), "utf-8"));
const who: ["browser", string, string] = ["browser", "firefox", ""];
const A = "UCaaaaaaaaaaaaaaaaaaaaaa", B = "UCbbbbbbbbbbbbbbbbbbbbbb";

describe("watch history: parsing", () => {
  it("reads both video shapes newest first, leaves Shorts out, and gives the next page", () => {
    const p = parseHistory(fx("history"));
    expect(p.tracks.map((t) => [t.id, t.title, t.channel, t.channelId, t.duration])).toEqual([
      ["fakevideo01", "Fake Latest & Song", "Fake Artist", A, 225],
      ["fakevideo02", "Fake Lockup Song", "Fake Band", B, 250],
      ["fakevideo03", "Fake Older Song", "Fake Artist", A, 3723]]);
    expect(p.tracks[0].thumbnail).toMatch(/^https:\/\/example\.invalid\/fakevideo01-/);
    expect(p.continuation).toBe("HISTORY_PAGE_2");
    const c = parseHistory(fx("history-cont"));
    expect(c.tracks.map((t) => t.id)).toEqual(["fakevideo04", "fakevideo01"]);
    expect(c.continuation).toBe("");
  });

  it("an empty or paused history is no videos", () => {
    expect(parseHistory({ contents: {} })).toEqual({ tracks: [], continuation: "" });
    expect(parseHistory(null)).toEqual({ tracks: [], continuation: "" });
  });

  it("the card: History, the latest video's art, read only", () => {
    expect(historyCard(parseHistory(fx("history")).tracks)).toEqual({
      playlistId: HISTORY_ID, title: "History", thumbnail: expect.stringMatching(/fakevideo01/), count: -1, subtitle: "", editable: false });
    expect(historyCard([]).thumbnail).toBe("");
  });
});

describe("watch history: requests", () => {
  const sent: Array<{ origin: string; body: any; who: any }> = [];
  let answers: Record<string, () => { status: number; data: any }> = {};
  beforeEach(() => {
    sent.length = 0;
    answers = {
      FEhistory: () => ({ status: 200, data: fx("history") }),
      HISTORY_PAGE_2: () => ({ status: 200, data: fx("history-cont") }),
    };
    setYtNetForTest({
      post: async (origin, _endpoint, body, w) => {
        sent.push({ origin, body, who: w });
        const k = String(body.browseId ?? body.continuation);
        return (answers[k] ?? (() => ({ status: 404, data: null })))();
      },
      sleep: async () => {},
    });
    // History must never need the youtubei.js session
    setSessionBuilderForTest(async () => { throw new Error("no session for History"); });
  });
  afterAll(() => { setYtNetForTest(null); setSessionBuilderForTest(null); });

  it("reads FEhistory from youtube.com signed as the identity, and logs the page's shape", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const p = await fetchHistoryPage(who);
      expect(p.tracks.length).toBe(3);
      expect(sent).toEqual([{ origin: "https://www.youtube.com", body: { browseId: "FEhistory" }, who }]);
      expect(log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[account] history"))).toMatch(/logged_in 1; .*videoRenderer/);
    } finally { log.mockRestore(); }
    answers.FEhistory = () => ({ status: 401, data: null });
    await expect(fetchHistoryPage(who)).rejects.toThrow(/FEhistory 401/);
  });

  it("opens as a list in history order and pages on through its continuation", async () => {
    const first = await fetchPlaylistTracks(HISTORY_ID);
    expect(first).toMatchObject({ ok: true, title: "History" });
    expect((first as any).tracks.map((t: any) => t.id)).toEqual(["fakevideo01", "fakevideo02", "fakevideo03"]);
    const cursor = (first as any).cursor as string;
    expect(cursor).not.toBe("");
    const more = await moreList(cursor);
    // a video watched again shows once, at its latest
    expect(more).toMatchObject({ ok: true, cursor: "" });
    expect((more as any).tracks.map((t: any) => t.id)).toEqual(["fakevideo04"]);
    expect(sent.map((s) => s.body.browseId ?? s.body.continuation)).toEqual(["FEhistory", "HISTORY_PAGE_2"]);
    expect(sent.every((s) => s.origin === "https://www.youtube.com" && s.who.join(":") === "browser:firefox:")).toBe(true);
  });

  it("a refused history is the list's error, with no yt-dlp try", async () => {
    answers.FEhistory = () => ({ status: 401, data: null });
    expect(await fetchPlaylistTracks(HISTORY_ID)).toEqual({ ok: false, error: "Error: FEhistory 401" });
  });
});
