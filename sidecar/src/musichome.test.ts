import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseMusicHome, parseMusicHomeContinuation, parseSpokenDuration } from "./innertube";

// Shapes taken from live FEmusic_home responses; the values are invented.
const run = (text: string, nav?: any) => (nav ? { text, navigationEndpoint: nav } : { text });
const thumb = (url: string) => ({ musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url }] } } });
const shelf = (title: string, contents: any[]) => ({
  musicCarouselShelfRenderer: { header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [run(title)] } } }, contents },
});
const song = (videoId: string, title: string, artist: string) => ({
  musicResponsiveListItemRenderer: {
    thumbnail: thumb("https://i/" + videoId),
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [run(title, { watchEndpoint: { videoId } })] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [run(artist, { browseEndpoint: { browseId: "UCa" } }), run(" • "), run("Some album")] } } },
    ],
  },
});
const twoRow = (title: string, subtitle: string, browseId: string, overlayPlaylist?: string) => ({
  musicTwoRowItemRenderer: {
    title: { runs: [run(title)] },
    subtitle: { runs: [run(subtitle)] },
    navigationEndpoint: { browseEndpoint: { browseId } },
    thumbnailRenderer: thumb("https://i/" + title),
    ...(overlayPlaylist ? { thumbnailOverlay: { musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: {
      playNavigationEndpoint: { watchPlaylistEndpoint: { playlistId: overlayPlaylist } } } } } } } : {}),
  },
});
const home = {
  responseContext: { visitorData: "VD1" },
  contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: {
    header: { chipCloudRenderer: { chips: [
      { chipCloudChipRenderer: { text: { runs: [run("Relax")] }, isSelected: false,
        navigationEndpoint: { browseEndpoint: { browseId: "FEmusic_home", params: "P_RELAX" } } } },
    ] } },
    contents: [
      shelf("Quick picks", [song("vid1", "Song A", "Artist A")]),
      shelf("New releases", [twoRow("Album X", "Album • Artist X", "MPREb_1", "OLAK5uy_1"),
                             twoRow("Mix Y", "Playlist • YouTube Music", "VLRDCLAK5uy_2", "RDCLAK5uy_2")]),
      shelf("Artists", [twoRow("Artist Z", "Artist", "UCz", "RDEMz"), twoRow("Artist Q", "Artist", "UCq")]),
    ],
    continuations: [{ nextContinuationData: { continuation: "C1" } }],
  } } } }] } },
};

describe("parseMusicHome", () => {
  const r = parseMusicHome(home);

  it("keeps the mood chips with what opens each", () => {
    expect(r.chips).toEqual([{ text: "Relax", params: "P_RELAX", isSelected: false }]);
  });

  it("keeps the continuation and the visitor it belongs to", () => {
    expect(r.continuation).toBe("C1");
    expect(r.visitorData).toBe("VD1");
  });

  it("keeps songs, which it used to drop, with their artist", () => {
    const qp = r.sections.find((s) => s.title === "Quick picks")!;
    expect(qp.items).toEqual([{ kind: "song", videoId: "vid1", playlistId: "", title: "Song A",
                                description: "Artist A", channel: "Artist A", thumbnail: "https://i/vid1",
                                artists: ["Artist A"], artistIds: ["UCa"], channelId: "UCa" }]);
  });

  it("keeps a Quick picks song's album from its third column", () => {
    const row = song("vid2", "Beat It", "Michael Jackson");
    row.musicResponsiveListItemRenderer.flexColumns.push({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [
      run("Thriller", { browseEndpoint: { browseId: "MPREb_t" } })] } } });
    const page = JSON.parse(JSON.stringify(home));
    page.contents.singleColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0] =
      shelf("Quick picks", [row]);
    const it = parseMusicHome(page).sections.find((s) => s.title === "Quick picks")!.items[0];
    expect(it.album).toBe("Thriller");
    expect(it.albumId).toBe("MPREb_t");
  });

  it("opens an album from its album page, keeping its playlist", () => {
    const album = r.sections.find((s) => s.title === "New releases")!.items[0];
    expect(album.kind).toBe("album");
    expect(album.playlistId).toBe("OLAK5uy_1");
    expect(album.browseId).toBe("MPREb_1");
  });

  it("still keeps playlists, without the VL prefix", () => {
    const pl = r.sections.find((s) => s.title === "New releases")!.items[1];
    expect(pl.kind).toBe("playlist");
    expect(pl.playlistId).toBe("RDCLAK5uy_2");
  });

  it("keeps an artist only when it has a radio to play", () => {
    const artists = r.sections.find((s) => s.title === "Artists")!.items;
    expect(artists.map((a) => [a.kind, a.playlistId])).toEqual([["artist", "RDEMz"]]);
  });
});

describe("parseMusicHomeContinuation", () => {
  it("reads the next shelves and the token after them", () => {
    const page = { continuationContents: { sectionListContinuation: {
      contents: [shelf("Pump it up", [twoRow("Mix", "Playlist", "VLPL1", "PL1")])],
      continuations: [{ nextContinuationData: { continuation: "C2" } }],
    } } };
    const r = parseMusicHomeContinuation(page);
    expect(r.sections.map((s) => s.title)).toEqual(["Pump it up"]);
    expect(r.continuation).toBe("C2");
  });

  it("ends when there is no further token", () => {
    const r = parseMusicHomeContinuation({ continuationContents: { sectionListContinuation: { contents: [] } } });
    expect(r.continuation).toBe("");
  });
});

// A guest's Podcasts chip page, recorded and cut to three episodes a shelf.
const podcasts = JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "ytm", "home-podcasts.json"), "utf-8"));

describe("the Podcasts chip", () => {
  const r = parseMusicHome(podcasts);

  it("keeps its shelves, which were all empty", () => {
    expect(r.sections.map((s) => [s.title, s.items.length])).toEqual([["History", 3], ["Finances", 3]]);
  });

  it("reads an episode's title, show, date, length, description, art and progress", () => {
    expect(r.sections[0].items[0]).toEqual({
      kind: "episode", videoId: "mMswne0FGXE", playlistId: "",
      title: "Blaze Bernstein: The Diary of Hate Behind A Brilliant Teen's Murder",
      description: "896K views • Oct 20 • 1 hr 8 min", channel: "True Crime with Kendall Rae",
      thumbnail: expect.stringContaining("i.ytimg.com/vi/mMswne0FGXE/"), duration: 4080,
      snippet: expect.stringContaining("casetify"), progress: 0,
      showId: "PLhah3AydMEVA9zNHYoSf1HIUMd34Ezrxw",
    });
  });

  it("opens a podcast card as its playlist", () => {
    const page = JSON.parse(JSON.stringify(home));
    page.contents.singleColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents =
      [shelf("Popular podcasts", [twoRow("The Show", "Podcast • Host", "MPSPPLshow")])];
    expect(parseMusicHome(page).sections[0].items[0]).toMatchObject({ kind: "playlist", playlistId: "PLshow", title: "The Show" });
  });

  it("reads a spoken length", () => {
    expect([parseSpokenDuration("1 hr 8 min"), parseSpokenDuration("9 min 7 sec"), parseSpokenDuration("57 min"),
            parseSpokenDuration("")]).toEqual([4080, 547, 3420, 0]);
  });
});

// A guest's Home, recorded and cut to two items a shelf.
const strapHome = JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "ytm", "home-strapline.json"), "utf-8"));

describe("a shelf's strapline", () => {
  const r = parseMusicHome(strapHome);

  it("is kept when the header carries one", () => {
    expect(r.sections.find((s) => s.title === "Springtime")!.strapline).toBe("FEEL THE WARMTH ☀️🌼");
  });

  it("is absent when it does not", () => {
    expect(r.sections.find((s) => s.title === "Quick picks")).not.toHaveProperty("strapline");
  });
});
