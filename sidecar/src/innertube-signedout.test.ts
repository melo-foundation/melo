import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync } from "fs";
import { join } from "path";
import { setEnv } from "./env";
import * as innertube from "./innertube";
import { tempDir } from "./test-temp";

describe("signed-out song search", () => {
  const dir = tempDir("melo-signedout-");
  const sent: Array<{ url: string; vd: string; signal: unknown; auth: string }> = [];
  const realFetch = globalThis.fetch;

  beforeAll(() => {
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    (globalThis as any).fetch = async (url: string, init: any = {}) => {
      let vd = "-";
      try { vd = JSON.parse(init.body).context.client.visitorData ?? "-"; } catch { }
      sent.push({ url, vd, signal: init.signal, auth: init.headers?.Authorization ?? "" });
      return new Response(JSON.stringify({ responseContext: { visitorData: "VD_USER" } }));
    };
  });
  afterAll(() => { globalThis.fetch = realFetch; innertube.clearCookieCache(); rmSync(dir, { recursive: true, force: true }); });

  it("sends no visitor id and can be aborted", async () => {
    await innertube.fetchMusicHome("none", "", "");
    await innertube.fetchMusicSearch("a b", "none", "", "", { type: "song" });
    expect(sent.at(-1)!.vd).toBe("VD_USER");
    const ac = new AbortController();
    expect(await innertube.searchSongsSignedOut("a b", ac.signal)).toEqual([]);
    const last = sent.at(-1)!;
    expect(last.url).toContain("/youtubei/v1/search");
    expect(last.vd).toBe("-");
    expect(last.auth).toBe("");
    expect((last.signal as AbortSignal).aborted).toBe(false);
    ac.abort();
    expect((last.signal as AbortSignal).aborted).toBe(true);
  });

  it("a videos search is signed out too", async () => {
    const ac = new AbortController();
    expect(await innertube.searchVideosSignedOut("a b", ac.signal)).toEqual([]);
    const last = sent.at(-1)!;
    expect([last.vd, last.auth]).toEqual(["-", ""]);
    ac.abort();
    expect((last.signal as AbortSignal).aborted).toBe(true);
  });
});
