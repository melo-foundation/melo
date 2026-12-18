import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const tracks: any[] = [1, 2, 3].map((n) => ({ id: `t${n}`, title: `T${n}`, channel: "C", duration: 100, thumbnail: "", downloaded: false, addedAt: 0 }));
const writes: Array<[string, any]> = [];
vi.mock("./library", async () => {
  const { patchMetadata, suggestMetadata } = await import("./metadata-heuristic");
  return {
    getLibrary: () => ({ tracks, playlists: [] }),
    getTrackMetadata: (id: string) => tracks.find((t) => t.id === id),
    updateTrackMetadata: (id: string, m: any) => {
      writes.push([id, m]);
      const t = tracks.find((x) => x.id === id);
      if (t) t.metadata = m === null ? undefined : patchMetadata(t.metadata, m);
      return !!t;
    },
    cacheAlbumArt: async () => null,
    ownWords: (t: any) => suggestMetadata(t.title, t.channel),
    lookupNamesOf: () => [],
    uploaderTitleOf: () => undefined,
    localFileOf: () => undefined,
    setTrackReview: () => true,
    storeTrackNames: () => {},
    storeArtistNames: () => 0,
  };
});
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ cookieSource: "guest", browser: "", cookieProfile: "t" }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));

import { lookupYoutubeMusic, musicCounterpart, musicPair, storedPair, setMusicPairStore, __setWatchInfoForTest, __setLibraryPaceForTest,
         setLibraryPace, searchedPair, __setVideoSearchForTest } from "./metadata";
import type { MusicPair } from "./library-db";

describe("YouTube Music pace", () => {
  it("spaces a library run's requests and leaves a single track's alone", async () => {
    const at: number[] = [];
    __setWatchInfoForTest(async () => { at.push(Date.now()); return null; });
    __setLibraryPaceForTest(400);
    for (const id of ["aaaaaaaaaa1", "aaaaaaaaaa2", "aaaaaaaaaa3"]) await lookupYoutubeMusic(id);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(390);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(390);
    setLibraryPace(false);
    at.length = 0;
    for (const id of ["aaaaaaaaaa4", "aaaaaaaaaa5"]) await lookupYoutubeMusic(id);
    expect(at[1] - at[0]).toBeLessThan(390);
  });
});

describe("a song's counterpart", () => {
  it("is read from the /next a lookup made, else asked in YouTube Music's pace", async () => {
    const asked: string[] = [], at: number[] = [];
    __setWatchInfoForTest(async (id) => {
      asked.push(id); at.push(Date.now());
      return { videoId: id, type: "ATV", title: "S", artist: "A", cover: "",
               counterpart: { videoId: `omv-${id}`, type: "OMV", title: "S", artist: "A", cover: "" } };
    });
    await lookupYoutubeMusic("bbbbbbbbbb1");
    expect((await musicCounterpart("bbbbbbbbbb1"))?.counterpart?.videoId).toBe("omv-bbbbbbbbbb1");
    expect(asked).toEqual(["bbbbbbbbbb1"]);
    __setLibraryPaceForTest(400);
    expect((await musicCounterpart("bbbbbbbbbb2"))?.counterpart?.videoId).toBe("omv-bbbbbbbbbb2");
    expect(asked).toEqual(["bbbbbbbbbb1", "bbbbbbbbbb2"]);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(390);
    setLibraryPace(false);
  });

  it("a /next with no answer is not kept", async () => {
    let n = 0;
    __setWatchInfoForTest(async (id) => (n++ ? { videoId: id, type: "ATV", title: "S", artist: "A", cover: "" } : null));
    expect(await musicCounterpart("cccccccccc1")).toBeUndefined();
    expect((await musicCounterpart("cccccccccc1"))?.videoId).toBe("cccccccccc1");
    expect(n).toBe(2);
  });
});

describe("a song's pairing kept per copy", () => {
  const DAY = 86_400_000;
  let kept: Map<string, MusicPair>;
  let searchedAt: Map<string, number>;
  let asked: string[];
  const paired = (id: string) => ({ videoId: id, type: "ATV", title: "Flamingo", artist: "Kenshi Yonezu", cover: "",
                                    counterpart: { videoId: `omv-${id}`, type: "OMV", title: "Flamingo (MV)", artist: "Kenshi Yonezu", cover: "" } });
  beforeEach(() => {
    kept = new Map(); searchedAt = new Map(); asked = [];
    setMusicPairStore({ get: (id) => kept.get(id), put: (id, p) => { kept.set(id, p); },
                        searched: (id) => searchedAt.get(id), markSearched: (id, at) => { searchedAt.set(id, at); } });
  });
  afterEach(() => setMusicPairStore(undefined));

  it("a lookup's /next keeps the song's type and counterpart both ways, at no further request", async () => {
    __setWatchInfoForTest(async (id) => { asked.push(id); return paired(id); });
    await lookupYoutubeMusic("ffffffffff1");
    expect(asked).toEqual(["ffffffffff1"]);
    expect(kept.get("ffffffffff1")).toMatchObject({ type: "ATV", pair: { videoId: "omv-ffffffffff1", type: "OMV", title: "Flamingo (MV)" } });
    expect(kept.get("omv-ffffffffff1")).toMatchObject({ type: "OMV", pair: { videoId: "ffffffffff1", type: "ATV", title: "Flamingo" } });
  });

  it("a kept pairing is read with no request, in a new session too", async () => {
    __setWatchInfoForTest(async (id) => { asked.push(id); return null; });
    const words = { title: "Flamingo", artist: "Kenshi Yonezu" };
    kept.set("ffffffffff2", { type: "ATV", words, pair: { videoId: "Uh6dkL1M9DM", type: "OMV", title: "Flamingo (MV)" }, at: Date.now() - 400 * DAY });
    expect((await musicPair("ffffffffff2"))?.counterpart).toMatchObject({ videoId: "Uh6dkL1M9DM", type: "OMV", title: "Flamingo (MV)" });
    expect(storedPair("ffffffffff2")).toMatchObject({ type: "ATV", title: "Flamingo", artist: "Kenshi Yonezu" });
    expect(storedPair("ffffffffff9")).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it("a listed video kept before its words were is asked once more for them; an answer with none keeps its pairing", async () => {
    __setWatchInfoForTest(async (id) => { asked.push(id); return null; });
    const pair = { videoId: "Uh6dkL1M9DM", type: "OMV", title: "Flamingo (MV)" };
    kept.set("ffffffffff2", { type: "ATV", pair, at: Date.now() - 400 * DAY });
    expect((await musicPair("ffffffffff2"))?.counterpart?.videoId).toBe("Uh6dkL1M9DM");
    expect(kept.get("ffffffffff2")?.pair).toEqual(pair);
    __setWatchInfoForTest(async (id) => { asked.push(id); return paired(id); });
    await musicPair("ffffffffff2");
    expect(kept.get("ffffffffff2")?.words).toEqual({ title: "Flamingo", artist: "Kenshi Yonezu" });
    await musicPair("ffffffffff2");
    expect(asked).toEqual(["ffffffffff2", "ffffffffff2"]);
  });

  it("a song with nothing kept asks once and keeps the answer; one with no counterpart or no listing is asked again after 30 days", async () => {
    __setWatchInfoForTest(async (id) => { asked.push(id); return id === "ffffffffff3" ? paired(id) : null; });
    expect((await musicPair("ffffffffff3"))?.counterpart?.videoId).toBe("omv-ffffffffff3");
    expect(asked).toEqual(["ffffffffff3"]);
    expect(kept.get("ffffffffff3")?.pair?.videoId).toBe("omv-ffffffffff3");
    expect(await musicPair("ffffffffff4")).toBeUndefined();
    expect(kept.get("ffffffffff4")?.type).toBe("");
    kept.set("ffffffffff5", { type: "ATV", words: { title: "Flamingo", artist: "Kenshi Yonezu" }, at: Date.now() - 3 * DAY });
    expect((await musicPair("ffffffffff5"))?.type).toBe("ATV");
    expect(asked).toEqual(["ffffffffff3", "ffffffffff4"]);
    kept.set("ffffffffff4", { type: "", at: Date.now() - 31 * DAY });
    kept.set("ffffffffff5", { type: "ATV", words: { title: "Flamingo", artist: "Kenshi Yonezu" }, at: Date.now() - 31 * DAY });
    await musicPair("ffffffffff4");
    await musicPair("ffffffffff5");
    expect(asked).toEqual(["ffffffffff3", "ffffffffff4", "ffffffffff4", "ffffffffff5"]);
  });

  it("a failed request keeps nothing", async () => {
    __setWatchInfoForTest(async () => { throw new Error("offline"); });
    await expect(musicPair("ffffffffff6")).rejects.toThrow("offline");
    expect(kept.has("ffffffffff6")).toBe(false);
  });

  it("a guest's videos search keeps a found music video for good, and searches again 30 days after a miss", async () => {
    const queries: string[] = [];
    let rows = [{ id: "Uh6dkL1M9DM", title: "Flamingo", artists: ["Kenshi Yonezu"], channel: "Kenshi Yonezu", duration: 218,
                  thumbnail: "", videoType: "OMV" }];
    __setVideoSearchForTest(async (q) => { queries.push(q); return rows; });
    const omv = (r: any[]) => r.find((x) => x.videoType === "OMV");
    kept.set("CVe_AuaoQJk", { type: "ATV", at: Date.now() });
    expect((await searchedPair("CVe_AuaoQJk", "Kenshi Yonezu Flamingo", omv))?.counterpart).toMatchObject({ videoId: "Uh6dkL1M9DM", type: "OMV" });
    expect(kept.get("CVe_AuaoQJk")).toMatchObject({ type: "ATV", pair: { videoId: "Uh6dkL1M9DM", type: "OMV" } });
    kept.set("CVe_AuaoQJk", { ...kept.get("CVe_AuaoQJk")!, at: Date.now() - 400 * DAY });
    expect((await searchedPair("CVe_AuaoQJk", "Kenshi Yonezu Flamingo", omv))?.counterpart?.videoId).toBe("Uh6dkL1M9DM");
    expect(queries).toEqual(["Kenshi Yonezu Flamingo"]);

    rows = [];
    expect(await searchedPair("ffffffffff7", "A Song", omv)).toBeUndefined();
    expect(await searchedPair("ffffffffff7", "A Song", omv)).toBeUndefined();
    expect(queries).toEqual(["Kenshi Yonezu Flamingo", "A Song"]);
    searchedAt.set("ffffffffff7", Date.now() - 29 * DAY);
    await searchedPair("ffffffffff7", "A Song", omv);
    expect(queries).toHaveLength(2);
    searchedAt.set("ffffffffff7", Date.now() - 31 * DAY);
    await searchedPair("ffffffffff7", "A Song", omv);
    expect(queries).toHaveLength(3);
    expect(kept.has("ffffffffff7")).toBe(false);
  });

  it("a failed videos search marks nothing", async () => {
    __setVideoSearchForTest(async () => { throw new Error("offline"); });
    await expect(searchedPair("ffffffffff8", "A Song", () => undefined)).rejects.toThrow("offline");
    expect(searchedAt.has("ffffffffff8")).toBe(false);
  });
});
