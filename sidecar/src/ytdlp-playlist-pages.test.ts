import { describe, it, expect, vi, afterEach } from "vitest";

// The yt-dlp playlist fallback, with YouTube.js failing and yt-dlp a stand-in
// that holds a playlist of `size` videos.
const h = vi.hoisted(() => ({ ytdlp: vi.fn(), size: 0 }));
vi.mock("./ytdlp", () => ({ ytdlp: h.ytdlp, looksStale: () => false, ytdlpChannel: () => "stable",
                            updateOnEvidence: async () => "skipped" }));
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ cookieSource: "none", browser: "", cookieProfile: "test", ui: {} }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));
vi.mock("./potoken", () => ({ poTokenSession: vi.fn(), mintPoToken: async () => null, warmPoTokenSession: () => {},
  heldPoToken: () => null, dropHeldPoToken: () => {}, dropHeldPoTokens: () => {} }));
vi.mock("./stream-relay", () => ({ relayUrl: async (raw: string) => raw }));

import { fetchPlaylistTracks, setSessionBuilderForTest } from "./streams";

function holdPlaylist(size: number) {
  h.size = size;
  h.ytdlp.mockImplementation(async (args: string[]) => {
    const [from, to] = args[args.indexOf("--playlist-items") + 1].split(":").map(Number);
    const lines: string[] = [];
    for (let i = from; i <= Math.min(to, h.size); i++)
      lines.push(JSON.stringify({ id: `v${i}`, title: `T${i}`, playlist_title: "Big", duration: 1 }));
    return { stdout: lines.join("\n") };
  });
}

describe("the yt-dlp playlist fallback", () => {
  afterEach(() => { setSessionBuilderForTest(null); h.ytdlp.mockReset(); });
  const noYoutubeJs = () => setSessionBuilderForTest(async () => { throw new Error("offline"); });

  it("pages a playlist too big for one buffer and keeps every video in order", async () => {
    noYoutubeJs();
    holdPlaylist(2500);
    const r: any = await fetchPlaylistTracks("PLbig");
    expect(r.ok).toBe(true);
    expect(r.title).toBe("Big");
    expect(r.tracks).toHaveLength(2500);
    expect(r.tracks[2499].id).toBe("v2500");
    const pages = h.ytdlp.mock.calls.map((c) => c[0][c[0].indexOf("--playlist-items") + 1]);
    expect(pages).toEqual(["1:1000", "1001:2000", "2001:3000"]);
  });

  it("asks once more after a full last page and stops at an empty one", async () => {
    noYoutubeJs();
    holdPlaylist(1000);
    const r: any = await fetchPlaylistTracks("PLexact");
    expect(r.tracks).toHaveLength(1000);
    expect(h.ytdlp).toHaveBeenCalledTimes(2);
  });

  it("takes a mix's first 50 in one call", async () => {
    noYoutubeJs();
    holdPlaylist(500);
    const r: any = await fetchPlaylistTracks("RDabcdefghijk");
    expect(r.tracks).toHaveLength(50);
    expect(h.ytdlp).toHaveBeenCalledTimes(1);
  });
});
