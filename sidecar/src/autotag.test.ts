import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The lookup chain against stubbed services: the query each one is sent, what
// each accepts, the confidence bar, and the batch run's skip.
vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: { thumbQuality: "medium" }, cookieSource: "guest", browser: "", cookieProfile: "t" }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));
const stored = new Map<string, any>();
const reviews = new Map<string, any>();
vi.mock("./library", () => ({
  updateTrackMetadata: (id: string, m: any) => { stored.set(id, m); return true; },
  cacheAlbumArt: async () => "art.jpg",
  localFileOf: () => undefined,
  getTrackMetadata: () => undefined,
  setTrackReview: (id: string, r: any) => { if (r) reviews.set(id, r); else reviews.delete(id); return true; },
}));

import { parseMusicWatchInfo, type SearchResult } from "./innertube";
import { lookupMetadata, lookupDeezer, lookupMusicBrainz, lookupYoutubeMusic, pickUploadSong,
         __setWatchInfoForTest, __setSongSearchForTest } from "./metadata";
import { enrichTrack, tagInputKey, settleReview } from "./tagging";

const fixture = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "ytm", name + ".json"), "utf-8"));

const realFetch = globalThis.fetch;
let urls: string[];
type Route = (u: string) => any;
function serve(...routes: [string, Route][]) {
  globalThis.fetch = (async (input: any) => {
    const u = decodeURIComponent(String(input));
    urls.push(u);
    for (const [part, body] of routes) if (u.includes(part)) return new Response(JSON.stringify(body(u)), { status: 200 });
    return new Response(JSON.stringify({ recordings: [], artists: [], data: [] }), { status: 200 });
  }) as any;
}
const OFF = { ytmusic: false, lastfm: false, musicbrainz: false, deezer: false };
let logs: string[];
beforeEach(() => {
  urls = []; logs = []; stored.clear();
  vi.spyOn(console, "log").mockImplementation((...a: any[]) => { logs.push(a.join(" ")); });
  __setWatchInfoForTest(async () => null);
  __setSongSearchForTest(async () => []);
});
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

const dz = (title: string, artist: string, duration: number, album = "Album") =>
  ({ title, artist: { name: artist }, duration, album: { title: album, cover_xl: "https://e-cdns-images.dzcdn.net/x.jpg" } });

describe("Deezer", () => {
  it("asks in free text with the cleaned title, never artist:", async () => {
    serve(["deezer.com/search", () => ({ data: [dz("Never Gonna Give You Up", "Rick Astley", 213, "Whenever You Need Somebody")] })]);
    const r = await lookupDeezer("Rick Astley", "Never Gonna Give You Up (4K Remaster)", 214);
    expect(urls[0]).toContain("q=Rick Astley Never Gonna Give You Up&");
    expect(urls[0]).not.toContain("artist:");
    expect(urls[0]).not.toContain("Remaster");
    expect(r).toMatchObject({ artist: "Rick Astley", album: "Whenever You Need Somebody", source: "deezer" });
    expect(r!.confidence).toBeGreaterThan(0.9);
  });

  it("skips results by another artist, rendition or length for the one that matches", async () => {
    serve(["deezer.com/search", () => ({ data: [
      dz("Smells Like Teen Spirit (Slowed + Reverb)", "Alien Cake Music", 340),
      dz("Smells Like Teen Spirit", "Nirvana", 260, "Too short"),
      dz("Smells Like Teen Spirit", "Nirvana", 301, "Nevermind"),
    ] })]);
    expect(await lookupDeezer("Nirvana", "Smells Like Teen Spirit", 301)).toMatchObject({ artist: "Nirvana", album: "Nevermind" });
  });
});

const rec = (over: any) => ({ score: 100, title: "Never Gonna Give You Up", length: 213000,
  "artist-credit": [{ name: "Rick Astley" }], "first-release-date": "1987-07-27", releases: [], ...over });
const release = (title: string, type: string, date: string, over: any = {}) =>
  ({ id: `id-${title}`, title, date, status: "Official", "release-group": { id: `rg-${title}`, "primary-type": type }, ...over });

describe("MusicBrainz", () => {
  it("asks for the cleaned title and reads every recording for the official album", async () => {
    serve(["musicbrainz.org/ws/2/recording", () => ({ recordings: [
      // the first recording is the DJ-mix edit; the album is on the third
      rec({ length: 91000, disambiguation: "part of “Ten Years of Pop” DJ-mix",
            releases: [release("Ten Years of Pop", "Album", "1990", { "release-group": { "primary-type": "Album", "secondary-types": ["DJ-mix"] } })] }),
      rec({ releases: [release("Hits of 87", "Album", "1987-12", { "release-group": { "primary-type": "Album", "secondary-types": ["Compilation"] } }),
                       release("Never Gonna Give You Up", "Single", "1987-07-27")] }),
      rec({ releases: [release("Whenever You Need Somebody", "Album", "1987-11-16")] }),
    ] })]);
    const r = await lookupMusicBrainz("Rick Astley", "Never Gonna Give You Up (Official Video)", 214);
    expect(urls[0]).toContain('recording:"Never Gonna Give You Up" AND artist:"Rick Astley"');
    expect(urls[0]).toContain("limit=25");
    expect(r).toMatchObject({ album: "Whenever You Need Somebody", year: 1987, source: "musicbrainz",
                              albumArt: "https://coverartarchive.org/release-group/rg-Whenever You Need Somebody/front-500" });
  });

  it("takes the single when the recording is on no studio album", async () => {
    serve(["musicbrainz.org/ws/2/recording", () => ({ recordings: [
      rec({ releases: [release("Live in Berlin", "Album", "1988", { "release-group": { "primary-type": "Album", "secondary-types": ["Live"] } }),
                       release("Never Gonna Give You Up", "Single", "1987-07-27"),
                       release("Bootleg", "Album", "1986", { status: "Bootleg" })] }),
    ] })]);
    expect((await lookupMusicBrainz("Rick Astley", "Never Gonna Give You Up", 214))?.album).toBe("Never Gonna Give You Up");
  });

  it("takes the lead artist's own release before a guest's album", async () => {
    serve(["musicbrainz.org/ws/2/recording", () => ({ recordings: [rec({ title: "怪電話", length: 342000,
      "artist-credit": [{ name: "r-906", joinphrase: " feat. " }, { name: "POPY" }],
      releases: [release("Infructescence", "Album", "2023-07-12", { "artist-credit": [{ name: "POPY" }] }),
                 release("怪電話", "Single", "2023-07-12", { "artist-credit": [{ name: "r-906" }] })] })] })]);
    expect((await lookupMusicBrainz("r-906", "怪電話", 345))?.album).toBe("怪電話");
  });

  it("refuses a recording of another length", async () => {
    serve(["musicbrainz.org/ws/2/recording", () => ({ recordings: [rec({ length: 400000, releases: [release("Extended", "Album", "1987")] })] })]);
    expect(await lookupMusicBrainz("Rick Astley", "Never Gonna Give You Up", 214)).toBeNull();
  });
});

describe("the confidence bar", () => {
  it("leaves a track as it is under the bar, and logs the score", async () => {
    // the right title and length, by somebody else: 0.65
    serve(["deezer.com/search", () => ({ data: [dz("Smells Like Teen Spirit", "Alien Cake Music", 301)] })]);
    const r = await lookupMetadata("Nirvana", "Smells Like Teen Spirit", undefined, undefined,
      { ...OFF, deezer: true }, undefined, { title: "Nirvana - Smells Like Teen Spirit", channel: "x", duration: 301 });
    expect(r).toBeNull();
    expect(logs.some((l) => /score 0\.65 < 0\.7, held for review/.test(l))).toBe(true);
  });
});

describe("YouTube Music song search", () => {
  const song = (over: Partial<SearchResult>): SearchResult => ({ id: "JhulBGMA7G4", title: "Harder, Better, Faster, Stronger",
    channel: "Daft Punk", duration: 224, thumbnail: "https://lh3.googleusercontent.com/s=w120-h120", album: "Discovery", ...over });
  let searched: string[], asked: string[];
  beforeEach(() => {
    searched = []; asked = [];
    __setWatchInfoForTest(async (id) => {
      asked.push(id);
      return id === "x84m3YyO2oU" ? parseMusicWatchInfo(fixture("watch-omv"), "x84m3YyO2oU")
                                  : id === "bdzAg2CXQxA" ? parseMusicWatchInfo(fixture("watch-ugc"), "bdzAg2CXQxA") : null;
    });
  });
  const omvFacts = { title: "Daft Punk - Harder, Better, Faster, Stronger (Official Video)", channel: "Daft Punk", duration: 225 };

  it("finds an official video's song by its YouTube Music title and artist", async () => {
    __setSongSearchForTest(async (q) => { searched.push(q); return [song({})]; });
    const r = await lookupYoutubeMusic("x84m3YyO2oU", omvFacts);
    expect(searched).toEqual(["Daft Punk Harder, Better, Faster, Stronger"]);
    // the song's own /next comes after; it is not listed here, so the search row's album stands
    expect(asked).toEqual(["x84m3YyO2oU", "JhulBGMA7G4"]);
    expect(r).toMatchObject({ source: "ytmusic", album: "Discovery", artist: "Daft Punk", albumArt: expect.stringMatching(/=w1000-h1000/) });
    expect(r!.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it("refuses a song by another artist, a remix, or a song with no album", { timeout: 20000 }, async () => {
    for (const s of [song({ channel: "Some Cover Band" }), song({ title: "Harder, Better, Faster, Stronger (Remix)" }), song({ album: undefined })]) {
      __setSongSearchForTest(async () => [s]);
      expect(await lookupMetadata("Daft Punk", "Harder, Better, Faster, Stronger", undefined, undefined,
                                  { ...OFF, ytmusic: true }, "x84m3YyO2oU", omvFacts)).toBeNull();
    }
  });

  it("never gives a live video the studio song", async () => {
    __setSongSearchForTest(async () => [song({})]);
    expect(await lookupYoutubeMusic("x84m3YyO2oU", { ...omvFacts, title: "Daft Punk - Harder, Better, Faster, Stronger (Live 2007)" })).toBeNull();
  });

  it("matches an upload by title, artist and a length within 3 s", () => {
    const facts = { title: "Daft Punk - Superheroes", channel: "someone", duration: 237 };
    const s = song({ id: "s1", title: "Superheroes", duration: 237 });
    expect(pickUploadSong([s], facts)?.song.id).toBe("s1");
    expect(pickUploadSong([{ ...s, duration: 241 }], facts)).toBeNull();
    expect(pickUploadSong([{ ...s, duration: 0 }], facts)).toBeNull();
    expect(pickUploadSong([{ ...s, channel: "Not Them" }], facts)).toBeNull();
    expect(pickUploadSong([{ ...s, title: "Superheroes (Live)" }], facts)).toBeNull();
  });

  it("searches an upload's de-junked title", async () => {
    __setSongSearchForTest(async (q) => { searched.push(q); return []; });
    await lookupYoutubeMusic("bdzAg2CXQxA", { title: "Daft Punk - Superheroes (DJ Revan extended mix)", channel: "DJRevan", duration: 400 });
    expect(searched).toEqual(["DJRevan Daft Punk Superheroes"]);
  });

  it("asks nothing more without the video's facts", async () => {
    __setSongSearchForTest(async (q) => { searched.push(q); return [song({})]; });
    expect(await lookupYoutubeMusic("x84m3YyO2oU")).toBeNull();
    expect(searched).toEqual([]);
  });
});

describe("Auto-tag library", () => {
  const ON = { lastfmApiKey: "", tagYoutubeMusic: false, tagLastfm: false, tagMusicBrainz: false, tagDeezer: true };
  const track = { id: "Q6SHkQMFVlc", title: "Nirvana - Smells Like Teen Spirit", channel: "My Music Harbourage",
                  duration: 301, thumbnail: "", downloaded: false, addedAt: 0 };
  beforeEach(() => serve(["deezer.com/search", () => ({ data: [dz("Smells Like Teen Spirit", "Nirvana", 301, "Nevermind")] })]));

  it("stores what produced a tag, and a re-run with the same inputs asks nothing", async () => {
    expect(await enrichTrack(track, "api", ON)).toBe(true);
    const tagged = stored.get(track.id);
    expect(tagged).toMatchObject({ album: "Nevermind", source: "deezer", tagInput: tagInputKey(track, "api", ON) });
    const asked = urls.length;
    expect(await enrichTrack({ ...track, metadata: tagged }, "api", ON)).toBe(false);
    expect(urls.length).toBe(asked);
  });

  it("asks again when the inputs change", async () => {
    await enrichTrack(track, "api", ON);
    const tagged = stored.get(track.id);
    const asked = urls.length;
    expect(await enrichTrack({ ...track, title: "Nirvana - Smells Like Teen Spirit (Official)", metadata: tagged }, "api", ON)).toBe(true);
    expect(urls.length).toBeGreaterThan(asked);
    expect(tagInputKey(track, "api", { ...ON, tagMusicBrainz: true })).not.toBe(tagInputKey(track, "api", ON));
  });

  it("skips a track whose lookup found nothing, once the heuristic is stored", async () => {
    serve();
    expect(await enrichTrack(track, "api", ON)).toBe(true);
    const tagged = stored.get(track.id);
    expect(tagged).toMatchObject({ source: "heuristic", artist: "Nirvana", tagInput: expect.any(String) });
    const asked = urls.length;
    expect(await enrichTrack({ ...track, metadata: tagged }, "api", ON)).toBe(false);
    expect(urls.length).toBe(asked);
  });
});

describe("Auto-tag library after a failed request", () => {
  const ON = { lastfmApiKey: "", tagYoutubeMusic: false, tagLastfm: false, tagMusicBrainz: true, tagDeezer: true };
  const track = { id: "Q6SHkQMFVlc", title: "Nirvana - Smells Like Teen Spirit", channel: "My Music Harbourage",
                  duration: 301, thumbnail: "", downloaded: false, addedAt: 0 };

  it("asks again next run when a service refused", { timeout: 20000 }, async () => {
    globalThis.fetch = (async (input: any) => {
      urls.push(String(input));
      return String(input).includes("musicbrainz")
        ? new Response("busy", { status: 503 })
        : new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as any;
    expect(await enrichTrack(track, "api", ON)).toBe(true);
    expect(stored.get(track.id)).toMatchObject({ source: "heuristic" });
    expect(stored.get(track.id).tagInput).toBeUndefined();
  });
});

describe("albums for lyric videos and live clips", () => {
  const ON = { ...OFF, deezer: true };
  it("gives a lyric video the studio album", async () => {
    serve(["deezer.com/search", () => ({ data: [dz("Bohemian Rhapsody", "Queen", 355, "A Night at the Opera")] })]);
    const r = await lookupMetadata("Queen", "Bohemian Rhapsody", undefined, undefined, ON, undefined,
      { title: "Queen - Bohemian Rhapsody (Lyrics)", channel: "7clouds Rock", duration: 356 });
    expect(r).toMatchObject({ album: "A Night at the Opera" });
  });

  it("gives a live clip the song and no album", async () => {
    serve(["deezer.com/search", () => ({ data: [dz("In the End (Live In Texas)", "Linkin Park", 234, "Meteora 20th Anniversary Edition")] })]);
    const r = await lookupMetadata("Linkin Park", "In the End (Live In Texas)", undefined, undefined, ON, undefined,
      { title: "Linkin Park - In the End (Live In Texas)", channel: "Linkin Park", duration: 234 });
    expect(r).toMatchObject({ artist: "Linkin Park", source: "deezer" });
    expect(r!.album).toBeUndefined();
    expect(r!.albumArt).toBeUndefined();
  });
});

describe("the review list", () => {
  const ON = { lastfmApiKey: "", tagYoutubeMusic: false, tagLastfm: false, tagMusicBrainz: false, tagDeezer: true };
  const track = { id: "Q6SHkQMFVlc", title: "Nirvana - Smells Like Teen Spirit", channel: "My Music Harbourage",
                  duration: 301, thumbnail: "", downloaded: false, addedAt: 0 };
  beforeEach(() => {
    reviews.clear();
    serve(["deezer.com/search", () => ({ data: [dz("Smells Like Teen Spirit", "Alien Cake Music", 301, "Teen Spirit Covers")] })]);
  });

  it("holds an answer under the bar for review and keeps the heuristic meanwhile", async () => {
    await enrichTrack(track, "api", ON);
    expect(stored.get(track.id)).toMatchObject({ source: "heuristic", artist: "Nirvana" });
    expect(reviews.get(track.id)).toMatchObject({ artist: "Alien Cake Music", album: "Teen Spirit Covers", confidence: 0.65 });
  });

  it("applies an accepted answer and drops a rejected one", async () => {
    await enrichTrack(track, "api", ON);
    const metadata = stored.get(track.id);
    const held = { result: reviews.get(track.id), at: 1 };
    expect(await settleReview({ ...track, metadata, review: held }, false, ON)).toBe(true);
    expect(reviews.has(track.id)).toBe(false);
    expect(stored.get(track.id)).toMatchObject({ source: "heuristic" });
    expect(await settleReview({ ...track, metadata, review: held }, true, ON)).toBe(true);
    expect(stored.get(track.id)).toMatchObject({ artist: "Alien Cake Music", album: "Teen Spirit Covers",
                                                 tagInput: metadata.tagInput });
  });

  it("clears the list entry once a lookup is sure", async () => {
    reviews.set(track.id, { artist: "x" });
    serve(["deezer.com/search", () => ({ data: [dz("Smells Like Teen Spirit", "Nirvana", 301, "Nevermind")] })]);
    await enrichTrack(track, "api", ON);
    expect(reviews.has(track.id)).toBe(false);
  });
});

describe("an imported file's own tags", () => {
  it("are left alone by auto-tag, as hand edits are", async () => {
    const t = { id: "local-x", title: "song", channel: "Local file", duration: 100, thumbnail: "", downloaded: true, addedAt: 0,
                metadata: { artist: "Band", cleanTitle: "Song", source: "file" as const } };
    expect(await enrichTrack(t, "api", { lastfmApiKey: "", tagYoutubeMusic: true, tagLastfm: false, tagMusicBrainz: true, tagDeezer: true })).toBe(false);
    expect(urls).toEqual([]);
  });
});

describe("a track the heuristic cannot read", () => {
  it("keeps its tags and is skipped next run", async () => {
    serve();
    const ON = { lastfmApiKey: "", tagYoutubeMusic: false, tagLastfm: false, tagMusicBrainz: false, tagDeezer: true };
    const t = { id: "BgPBgTEvi08", title: "ニャニャニャチュニャ (feat. Kotoha)", channel: "TAK", duration: 157, thumbnail: "",
                downloaded: false, addedAt: 0, metadata: { artist: "TAK", album: "Old", source: "deezer" as const } };
    expect(await enrichTrack(t, "api", ON)).toBe(false);
    const kept = stored.get(t.id);
    expect(kept).toMatchObject({ artist: "TAK", album: "Old", source: "deezer", tagInput: tagInputKey(t, "api", ON) });
    const asked = urls.length;
    expect(await enrichTrack({ ...t, metadata: kept }, "api", ON)).toBe(false);
    expect(urls.length).toBe(asked);
  });
});

describe("a live album's track", () => {
  it("keeps its album", async () => {
    serve(["deezer.com/search", () => ({ data: [dz("The Man Who Sold The World (Live)", "Nirvana", 261, "MTV Unplugged In New York")] })]);
    const r = await lookupMetadata("Nirvana", "The Man Who Sold The World (Live)", undefined, undefined, { ...OFF, deezer: true }, undefined,
      { title: "Nirvana - The Man Who Sold The World (MTV Unplugged)", channel: "Nirvana", duration: 262 });
    expect(r?.album).toBe("MTV Unplugged In New York");
  });
});
