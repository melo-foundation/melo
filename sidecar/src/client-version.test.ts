import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { setEnv } from "./env";
import { webClientVersion, musicClientVersion, noteClientVersion, resetClientVersionForTest,
         refreshMusicClientVersion } from "./client-version";

beforeEach(() => resetClientVersionForTest());

describe("clientVersion", () => {
  it("falls back to one dated version per client", () => {
    expect(webClientVersion()).toMatch(/^2\.\d{8}\.00\.00$/);
    expect(musicClientVersion()).toBe(`1.${webClientVersion().slice(2, 10)}.01.00`);
  });

  it("takes the version youtube.com names", () => {
    noteClientVersion(`ytcfg.set({"INNERTUBE_CLIENT_NAME":"WEB","INNERTUBE_CLIENT_VERSION":"2.20261116.00.00"})`);
    expect(webClientVersion()).toBe("2.20261116.00.00");
    expect(musicClientVersion()).toMatch(/^1\.\d{8}\.01\.00$/);
  });

  it("takes YouTube Music's from its own page", () => {
    noteClientVersion(`"INNERTUBE_CLIENT_NAME":"WEB_REMIX","INNERTUBE_CLIENT_VERSION":"1.20261112.01.00"`);
    expect(musicClientVersion()).toBe("1.20261112.01.00");
  });

  it("ignores a page without one, or one of another shape", () => {
    const before = webClientVersion();
    noteClientVersion("<html></html>");
    noteClientVersion(`"INNERTUBE_CLIENT_NAME":"WEB","INNERTUBE_CLIENT_VERSION":"19.45.4"`);
    noteClientVersion(`"INNERTUBE_CLIENT_NAME":"MWEB","INNERTUBE_CLIENT_VERSION":"2.20261116.01.00"`);
    expect(webClientVersion()).toBe(before);
  });
});

describe("YouTube Music's daily read", () => {
  const PAGE = `"INNERTUBE_CLIENT_NAME":"WEB_REMIX","INNERTUBE_CLIENT_VERSION":"1.20261115.14.00"`;
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "melo-cver-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: join(dir, "yt-dlp"), osPrefersDark: true, appVersion: "test" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads music.youtube.com and keeps it for a day", async () => {
    const f = vi.fn(async () => new Response(PAGE));
    vi.stubGlobal("fetch", f);
    await refreshMusicClientVersion(1_000_000);
    expect(musicClientVersion()).toBe("1.20261115.14.00");
    resetClientVersionForTest();
    await refreshMusicClientVersion(1_000_000 + 60_000);
    expect(f).toHaveBeenCalledTimes(1);
    expect(musicClientVersion()).toBe("1.20261115.14.00");
    await refreshMusicClientVersion(1_000_000 + 25 * 3600_000);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("keeps the fallback when the page names none or the fetch fails", async () => {
    const fallback = musicClientVersion();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html></html>")));
    await refreshMusicClientVersion();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await refreshMusicClientVersion();
    expect(musicClientVersion()).toBe(fallback);
  });
});
