import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Fixtures: guest responses for Oasis (OAC UCUDVBtnOQi4c7E8jebpjc9Q, Topic
// UCmMUZbaYdNH0bEd1PAlAqsA) and Veritasium, trimmed by scripts to three items a
// list, with tracking, player and visitor data removed.
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: { thumbQuality: "medium" } }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));

import { setCreatorFetchersForTest } from "./creators";
import { parseDiscography, parseChannelTab, parseChannelTabContinuation, channelTab } from "./creator-tabs";

const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "creators", name + ".json"), "utf-8"));
const OAC = "UCUDVBtnOQi4c7E8jebpjc9Q", TOPIC = "UCmMUZbaYdNH0bEd1PAlAqsA", VERITASIUM = "UCHnyfMqiRRG1u-2MsSQLbXA";
const guest: ["guest", string, string] = ["guest", "", "Test"];

describe("discography and tabs", () => {
  it("reads a whole discography list", () => {
    const r = parseDiscography(fx("ytm-discography"));
    expect(r.length).toBe(3);
    expect(r[0]).toMatchObject({ browseId: expect.stringMatching(/^MPRE/), kind: "Album", year: 2025 });
  });

  it("the Videos tab: lengths, a next page and the sort chips", () => {
    const t = parseChannelTab(fx("web-videos"), OAC);
    expect(t.items.length).toBe(3);
    expect(t.items[0]).toMatchObject({ type: "track", track: { id: "3ggG76Ghq4U", duration: 290, channelId: OAC, channel: "Oasis" } });
    expect(t.continuation).toBeTruthy();
    expect(t.sorts.map((s) => s.label)).toEqual(expect.arrayContaining(["Latest", "Popular"]));
    expect(t.sorts.find((s) => s.label === "Latest")!.selected).toBe(true);
  });

  it("the Shorts tab marks its items short", () => {
    const t = parseChannelTab(fx("web-shorts"), OAC);
    expect(t.items[0]).toMatchObject({ type: "track", track: { id: "1fHCMOOUsso", short: true } });
  });

  it("the Releases tab lists playlists of releases", () => {
    const t = parseChannelTab(fx("web-releases"), OAC);
    expect(t.items[0]).toMatchObject({ type: "release", release: { playlistId: expect.stringMatching(/^OLAK5uy_/), channelId: OAC } });
    expect(t.continuation).toBeTruthy();
  });

  it("the Playlists tab lists playlists", () => {
    const t = parseChannelTab(fx("web-playlists"), OAC);
    expect(t.items[0]).toMatchObject({ type: "playlist", playlist: { title: "Oasis - The Station" } });
  });

  it("a next page appends, a sort chip reloads", () => {
    const lockup = (id: string) => ({ richItemRenderer: { content: { lockupViewModel: {
      contentId: id, contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
      metadata: { lockupMetadataViewModel: { title: { content: id } } },
      contentImage: { thumbnailViewModel: { image: { sources: [] }, overlays: [
        { thumbnailOverlayBadgeViewModel: { thumbnailBadges: [{ thumbnailBadgeViewModel: { text: "LIVE", badgeStyle: "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE" } }] } }] } },
    } } } });
    const cont = { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: "NEXT" } } } };
    const a = parseChannelTabContinuation({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [lockup("a"), cont] } }] }, OAC, "Oasis");
    expect(a.items.map((i: any) => i.track.id)).toEqual(["a"]);
    expect(a.continuation).toBe("NEXT");
    expect((a.items[0] as any).track.live).toBe(true);
    const r = parseChannelTabContinuation({ onResponseReceivedActions: [
      { reloadContinuationItemsCommand: { slot: "RICH_GRID_SLOT_HEADER", continuationItems: [{ chipBarViewModel: { chips: [
        { chipViewModel: { text: "Popular", selected: true, tapCommand: { innertubeCommand: { continuationCommand: { token: "P" } } } } }] } }] } },
      { reloadContinuationItemsCommand: { slot: "RICH_GRID_SLOT_CONTENTS", continuationItems: [lockup("b")] } },
    ] }, OAC, "Oasis");
    expect(r.items.map((i: any) => i.track.id)).toEqual(["b"]);
    expect(r.sorts).toEqual([{ label: "Popular", token: "P", selected: true }]);
  });
});

describe("tabs over the network", () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
    setCreatorFetchersForTest({
      music: async () => fx("ytm-artist"),
      web: async (body) => {
        calls.push("web " + (body.browseId ?? body.continuation) + (body.params ? " " + body.params : ""));
        return body.params ? fx("web-videos") : fx("web-oac");
      },
    });
  });
  afterAll(() => setCreatorFetchersForTest(null));

  it("a tab is asked of the channel that has it, with that tab's params", async () => {
    const t = await channelTab(TOPIC, "videos", guest);
    expect(t.items.length).toBe(3);
    expect(calls[calls.length - 1]).toMatch(new RegExp(`^web ${OAC} EgZ2aWRlb3`));
  });

});
