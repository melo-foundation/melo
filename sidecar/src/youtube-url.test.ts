import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { isYouTubeVideoId, youtubeWatchUrl, youtubeWatchUrlFor } from "./youtube-url";
import { copyAddress } from "./songs/copies";
import { activityFor } from "./discord";
import { videoTitle } from "./names/youtube-title";
import { lookupMusicBrainzByVideo } from "./metadata";

const NOT_YOUTUBE = ["sc:2457299583", "nb:al-1f2e3d", "myplugin:track/1", "local-7", "", "dQw4w9WgXc", "dQw4w9WgXcQQ", "dQw4w9WgX/Q",
                     "sc:12345678", undefined, null, 12345678901];
const YT = /youtube\.com|youtu\.be/;

describe("youtube watch links", () => {
  it("builds one only for an 11-character video id", () => {
    expect(youtubeWatchUrl("dQw4w9WgXcQ")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(youtubeWatchUrl("dQw4w9WgXcQ", { list: "RDdQw4w9WgXcQ", start_radio: "1" }))
      .toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1");
    for (const id of NOT_YOUTUBE) {
      expect(isYouTubeVideoId(id)).toBe(false);
      expect(youtubeWatchUrl(id)).toBe("");
      expect(youtubeWatchUrl(id, { list: "PL1" })).toBe("");
    }
  });

  it("refuses an internal fetch for anything else, with one log line", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const id of NOT_YOUTUBE) expect(() => youtubeWatchUrlFor(id, "test")).toThrow("not a YouTube video");
      expect(log).toHaveBeenCalledTimes(NOT_YOUTUBE.length);
      expect(youtubeWatchUrlFor("dQw4w9WgXcQ", "test")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    } finally { log.mockRestore(); }
  });

  it("no public link path turns a source's id into a YouTube link", async () => {
    for (const id of NOT_YOUTUBE.filter((x): x is string => typeof x === "string" && x !== "")) {
      expect(copyAddress("youtube", id)).toBe("");
      for (const t of [{ id, title: "Song" }, { id, source: "youtube", title: "Song" }, { id: "local-1", youtubeId: id, title: "Song" }]) {
        expect(JSON.stringify(activityFor(t, true, 0, 1_000_000)) ?? "").not.toMatch(YT);
      }
      const fetch = vi.fn();
      expect(await videoTitle(id, { fetch, slot: async () => {} })).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(await lookupMusicBrainzByVideo(id)).toBeNull();
    }
  });

  it("is built nowhere else in the sidecar", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { if (f !== "fixtures") walk(p); continue; }
        if (!/\.ts$/.test(f) || /\.test\.ts$/.test(f) || f === "youtube-url.ts") continue;
        if (/watch\?v=|youtu\.be\/\$\{|youtu\.be\/"\s*\+/.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    walk(__dirname);
    expect(hits).toEqual([]);
  });
});
