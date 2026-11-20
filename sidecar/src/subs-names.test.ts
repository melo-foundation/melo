import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// One name a creator: the row, the feed and the creator page agree, in the
// current language. The row was added from a byline that names it differently.
const locale = { hl: "en-GB", gl: "GB" as string | undefined };
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: { thumbQuality: "medium" } }),
  localePref: () => locale,
}));

import { setEnv } from "./env";
import * as subs from "./subscriptions";
import * as feed from "./feed";
import { resolveFull, setCreatorFetchersForTest } from "./creators";

const OAC = "UCUDVBtnOQi4c7E8jebpjc9Q", TOPIC = "UCmMUZbaYdNH0bEd1PAlAqsA";
const page = readFileSync(join(__dirname, "..", "test-fixtures", "creators", "ytm-artist.json"), "utf-8");
// the page's name in each language
const byLang: Record<string, string> = { "en-GB": "Oasis", fr: "Oasis (fr)" };
const id = subs.identityOf("guest", "", "A");
const guest: ["guest", string, string] = ["guest", "", "A"];
const rows = () => subs.rowsFor(id, null);
const rss = `<feed><entry><yt:videoId>aaaaaaaaaa1</yt:videoId><title>Song</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=aaaaaaaaaa1"/>
  <author><name>oasis</name></author><published>2026-10-20T00:00:00Z</published></entry></feed>`;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "melo-subs-names-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  subs.forgetListsForTest();
  feed.forgetFeedStateForTest();
  locale.hl = "en-GB";
  setCreatorFetchersForTest({
    music: async () => { const j = JSON.parse(page); j.header.musicImmersiveHeaderRenderer.title.runs[0].text = byLang[locale.hl]; return j; },
    web: async () => { throw new Error("offline"); },
  });
  feed.setFeedNet({ rss: async () => ({ status: 200, text: rss }), videosTab: async () => null, sleep: async () => {} });
  subs.addChannel(id.key, { id: OAC, name: "OASIS (byline)" });
});
afterAll(() => { setCreatorFetchersForTest(null); feed.setFeedNet(null); });

describe("a subscription's name", () => {
  it("is the name the creator's page gives once read; the sidebar row and the feed card agree", async () => {
    await feed.refreshChannels([OAC]);
    expect(rows()[0].name).toBe("OASIS (byline)");
    await resolveFull(TOPIC, guest);
    expect(rows()[0]).toMatchObject({ name: "Oasis", listed: "OASIS (byline)" });
    expect(feed.feedFor(id, rows(), false).items[0].channel).toBe("Oasis");
    // read again later, from disk
    subs.forgetListsForTest();
    expect(rows()[0].name).toBe("Oasis");
  });

  it("follows a language change: the old language's names go, the page read again names it", async () => {
    await resolveFull(OAC, guest);
    locale.hl = "fr";
    expect(rows()[0].name).toBe("OASIS (byline)");
    await resolveFull(OAC, guest);
    expect(rows()[0].name).toBe("Oasis (fr)");
    // and back: the first language's names were dropped with it
    locale.hl = "en-GB";
    expect(rows()[0].name).toBe("OASIS (byline)");
  });
});
