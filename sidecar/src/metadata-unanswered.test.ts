import { describe, it, expect, vi, afterEach } from "vitest";

const MB_ONLY = { ytmusic: false, musicbrainz: true, deezer: false };
const MB_DEEZER = { ytmusic: false, musicbrainz: true, deezer: true };

describe("a lookup a service did not answer", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const load = async (answer: (url: string) => Response | Promise<Response>) => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) => answer(String(url)));
    return import("./metadata");
  };
  const ask = async (m: typeof import("./metadata"), services: typeof MB_ONLY) => {
    const run = m.collectUnanswered(() => m.lookupMetadata("Daft Punk", "Get Lucky", undefined, services));
    await vi.advanceTimersByTimeAsync(600_000);
    return run;
  };

  for (const status of [503, 500, 502, 429])
    it(`MusicBrainz HTTP ${status} is named`, async () => {
      const m = await load(() => new Response("", { status }));
      expect(await ask(m, MB_ONLY)).toEqual({ value: null, unanswered: ["MusicBrainz"] });
    });

  it("a MusicBrainz timeout is named", async () => {
    const m = await load(() => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")));
    expect(await ask(m, MB_ONLY)).toEqual({ value: null, unanswered: ["MusicBrainz"] });
  });

  it("MusicBrainz answering with no recording is no match", async () => {
    const m = await load(() => new Response(JSON.stringify({ recordings: [], artists: [] })));
    expect(await ask(m, MB_ONLY)).toEqual({ value: null, unanswered: [] });
  });

  it("both services down are both named", async () => {
    const m = await load(() => new Response("", { status: 503 }));
    expect(await ask(m, MB_DEEZER)).toEqual({ value: null, unanswered: ["MusicBrainz", "Deezer"] });
  });

  it("the error names the services", async () => {
    const m = await load(() => new Response(""));
    expect(new m.UnansweredError(["MusicBrainz", "Deezer"]).message).toBe("unanswered: MusicBrainz, Deezer");
  });
});
