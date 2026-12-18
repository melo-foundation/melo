import { describe, it, expect } from "vitest";
import { parseLrc, parseJson3 } from "./lyrics";
import { tempDir } from "./test-temp";

describe("parseLrc", () => {
  it("reads stamps and keeps them in order", () => {
    const l = parseLrc("[00:12.50]first\n[01:03.00]second\n");
    expect(l).toEqual([{ t: 12.5, text: "first" }, { t: 63, text: "second" }]);
  });

  it("expands a line carrying several stamps", () => {
    expect(parseLrc("[00:10.00][00:40.00]hook")).toEqual([
      { t: 10, text: "hook" }, { t: 40, text: "hook" },
    ]);
  });

  it("ignores metadata headers and blank text", () => {
    expect(parseLrc("[ar:Someone]\n[00:05.00]\n")).toEqual([{ t: 5, text: "" }]);
    expect(parseLrc("no stamps here")).toEqual([]);
  });
});

describe("parseJson3", () => {
  it("joins the segments of each cue", () => {
    expect(parseJson3({ events: [
      { tStartMs: 1500, segs: [{ utf8: "hello " }, { utf8: "there" }] },
      { tStartMs: 4000, segs: [{ utf8: "\n" }] },
      { tStartMs: 6000, segs: [{ utf8: "next" }] },
    ]})).toEqual([{ t: 1.5, text: "hello there" }, { t: 6, text: "next" }]);
  });

  it("survives a payload with no events", () => {
    expect(parseJson3({})).toEqual([]);
    expect(parseJson3(null)).toEqual([]);
  });
});

describe("the lyrics cache", () => {
  it("is kept per song, and a name the user edits asks again", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { setEnv } = await import("./env");
    const { getLyrics } = await import("./lyrics");
    const { vi } = await import("vitest");
    const dir = tempDir("melo-lyrics-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(new URL(url).searchParams.get("track_name") ?? "");
      return { ok: true, json: async () => ({ syncedLyrics: "[00:01.00]la", plainLyrics: "la" }) };
    });
    try {
      const one = { videoId: "aaaaaaaaaaa", song: "song:aaaaaaaaaaa", artist: "YOASOBI", title: "夜に駆ける", duration: 261 };
      expect((await getLyrics(one))?.plain).toBe("la");
      await getLyrics({ ...one, videoId: "bbbbbbbbbbb" });
      expect(asked).toEqual(["夜に駆ける"]);
      await getLyrics({ ...one, title: "Racing into the Night" });
      expect(asked).toEqual(["夜に駆ける", "Racing into the Night"]);
    } finally {
      vi.unstubAllGlobals();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
