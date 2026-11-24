import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "fs";
import { CK, DRIFT_DATA_DIR, STABLE_VIDEO, keepResponse, keyPaths } from "./setup";
import {
  fetchNextData,
  fetchMusicHome,
  fetchRecommendedChips,
  fetchSearch,
  fetchSearchContinuation,
  parseNextResponse,
} from "../src/innertube";
import { join } from "path";
import { webClientVersion, musicClientVersion, refreshMusicClientVersion, resetClientVersionForTest } from "../src/client-version";

describe("innertube drift", () => {
  it("search parses results and continuation chains", async () => {
    const s = await fetchSearch("hatsune miku", ...CK);
    expect(s.results.length, `${s.results.length} results, ${s.playlists?.length ?? 0} lists, ` +
      `continuation ${s.continuation ? "yes" : "no"}`).toBeGreaterThanOrEqual(10);
    for (const r of s.results.slice(0, 10)) {
      expect(r.id).toBeTruthy();
      expect(r.title).toBeTruthy();
    }
    expect(s.continuation).toBeTruthy();

    const more = await fetchSearchContinuation(s.continuation!, ...CK);
    expect(more.results.length).toBeGreaterThanOrEqual(5);
    expect(more.results[0].id).toBeTruthy();
  });

  it("youtube.com names its clientVersion", async () => {
    resetClientVersionForTest();
    const fallback = webClientVersion();
    await fetchRecommendedChips(...CK);
    expect(webClientVersion(), "no INNERTUBE_CLIENT_VERSION on youtube.com").not.toBe(fallback);
  });

  it("music.youtube.com names its clientVersion", async () => {
    resetClientVersionForTest();
    const fallback = musicClientVersion();
    await refreshMusicClientVersion();
    expect(musicClientVersion(), "no INNERTUBE_CLIENT_VERSION on music.youtube.com").not.toBe(fallback);
  });

  it("guest jar captures visitor cookies", async () => {
    // the search above ran on the guest profile; capture must have landed
    const jar = join(DRIFT_DATA_DIR, "guest-cookies", "drift.json");
    expect(existsSync(jar)).toBe(true);
    expect(readFileSync(jar, "utf8")).toContain("VISITOR_INFO1_LIVE");
  });

  it("music home parses sections", async () => {
    const home = await fetchMusicHome(...CK);
    expect(home.sections.length).toBeGreaterThanOrEqual(1);
    // A shelf's entries are `items` (HomeSection).
    const withContent = home.sections.filter((s) => (s.items?.length ?? 0) > 0);
    expect(withContent.length).toBeGreaterThanOrEqual(1);
    const first = withContent[0].items[0];
    expect(first.playlistId || first.videoId).toBeTruthy();
  });

  it("up-next parses autoplay + suggestions", async () => {
    // fetchNext in its two halves, so a failure can show what YouTube sent
    const data = await fetchNextData(STABLE_VIDEO, ...CK);
    expect(data, "/next answered with an HTTP error").toBeTruthy();
    const nx = parseNextResponse(data);
    if (!nx.autoplay?.id || nx.suggestions.length < 5) {
      const file = keepResponse("next", data);
      expect.fail(`autoplay ${nx.autoplay?.id ?? "none"}, ${nx.suggestions.length} suggestions; ` +
        `autoplay keys at ${keyPaths(data, /autoplay/i).join(", ") || "none"}; response kept in ${file}`);
    }
    expect(nx.suggestions[0].title).toBeTruthy();
  });
});
