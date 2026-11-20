import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { parsePastedLink, listKind, parsePanelCard, parseVideoRow, albumPageOf, searchPasted, type PastedList } from "./pasted-list";
import type { InnerTubeSearchResult, SearchPlaylistResult, SearchResult } from "./innertube";

const PL = "PLFHtY7cljv5DXfsogCl1g_hSVfdWQjo9K";
const V = "JN8_4D-faLU";

describe("parsePastedLink", () => {
  it("takes a list in every link form", () => {
    const cases: [string, string, string][] = [
      // a watch link with a pp parameter
      [`https://www.youtube.com/watch?v=${V}&list=${PL}&pp=0gcJCWYDOCosWNin`, PL, V],
      [`https://www.youtube.com/watch?v=${V}&list=${PL}&index=3&t=42s&si=abc`, PL, V],
      [`https://www.youtube.com/watch?list=${PL}&v=${V}`, PL, V],
      [`https://www.youtube.com/playlist?list=${PL}`, PL, ""],
      [`https://youtube.com/playlist?list=${PL}&si=xyz`, PL, ""],
      [`https://m.youtube.com/playlist?list=${PL}`, PL, ""],
      [`https://m.youtube.com/watch?v=${V}&list=${PL}`, PL, V],
      [`https://youtu.be/${V}?list=${PL}`, PL, V],
      [`https://youtu.be/${V}?si=abc&list=${PL}&t=10`, PL, V],
      [`https://music.youtube.com/playlist?list=${PL}`, PL, ""],
      [`https://music.youtube.com/watch?v=${V}&list=${PL}`, PL, V],
      [`https://music.youtube.com/browse/VL${PL}`, PL, ""],
      [`https://www.youtube.com/browse/VL${PL}`, PL, ""],
      [`www.youtube.com/playlist?list=${PL}`, PL, ""],
      [`youtube.com/watch?v=${V}&list=${PL}`, PL, V],
      [`music.youtube.com/playlist?list=${PL}`, PL, ""],
      [`youtu.be/${V}?list=${PL}`, PL, V],
      [`http://www.youtube.com/playlist?list=${PL}`, PL, ""],
      [`  https://www.youtube.com/playlist?list=${PL}  `, PL, ""],
      [`https://www.youtube.com/embed/videoseries?list=${PL}`, PL, ""],
      ["https://music.youtube.com/playlist?list=OLAK5uy_kFftR4F4OZ_rnM4lusrhrqDQirLSwsZ_0", "OLAK5uy_kFftR4F4OZ_rnM4lusrhrqDQirLSwsZ_0", ""],
      ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1", "RDdQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ", "RDAMVMdQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://music.youtube.com/playlist?list=RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs", "RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs", ""],
      ["https://www.youtube.com/playlist?list=LL", "LL", ""],
      ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=WL", "WL", "dQw4w9WgXcQ"],
      ["https://music.youtube.com/playlist?list=LM", "LM", ""],
    ];
    for (const [s, playlistId, videoId] of cases) {
      const r = parsePastedLink(s);
      expect(r?.playlistId, s).toBe(playlistId);
      expect(r?.videoId, s).toBe(videoId);
    }
  });

  it("takes a video link in every form", () => {
    for (const s of [`https://www.youtube.com/watch?v=${V}`, `https://youtu.be/${V}?si=abc`, `youtu.be/${V}`,
                     `https://music.youtube.com/watch?v=${V}`, `https://www.youtube.com/shorts/${V}`,
                     `https://m.youtube.com/watch?v=${V}&t=30`, `youtube.com/watch?v=${V}&pp=xyz`,
                     `https://www.youtube.com/embed/${V}`, `https://www.youtube.com/live/${V}`])
      expect(parsePastedLink(s), s).toEqual({ videoId: V, playlistId: "" });
  });

  it("leaves everything else to search as typed", () => {
    for (const s of ["", "lofi playlist", PL, V, "dQw4w9WgXcQ",
                     `https://example.com/playlist?list=${PL}`, `https://notyoutube.com/watch?v=${V}`,
                     `https://www.youtube.com/playlist?list=`, `https://www.youtube.com/@geekity13`,
                     `https://www.youtube.com/playlist?list=a b`, `youtube.com/playlist?list=${PL} and more`])
      expect(parsePastedLink(s), s).toBeNull();
  });
});

describe("listKind", () => {
  it("names each kind of list", () => {
    expect(listKind(PL)).toBe("playlist");
    expect(listKind("OLAK5uy_kFftR4F4OZ_rnM4lusrhrqDQirLSwsZ_0")).toBe("album");
    expect(listKind("RDCLAK5uy_kmPRjHDECIcuVwnKsx2Ng7fyNgFKWNJFs")).toBe("playlist");
    for (const m of ["RDdQw4w9WgXcQ", "RDAMVMdQw4w9WgXcQ", "RDMMdQw4w9WgXcQ", "RDGMEMQ1dJ7wXfLlqCjwV0xfSNbA", "RDEMabc"])
      expect(listKind(m), m).toBe("mix");
    for (const a of ["LL", "WL", "LM"]) expect(listKind(a), a).toBe("account");
    expect(listKind("UUdzqWs1G2W-RUv2-M1QweIQ")).toBe("playlist");
  });
});

describe("parsePanelCard", () => {
  it("reads the watch panel's title, owner, count and art", () => {
    const data = { contents: { twoColumnWatchNextResults: { playlist: { playlist: {
      title: "meowsic", totalVideos: 16, ownerName: { simpleText: "Geekity" },
      longBylineText: { runs: [{ text: "Geekity", navigationEndpoint: { browseEndpoint: { browseId: "UCdzqWs1G2W-RUv2-M1QweIQ" } } }] },
      contents: [{ playlistPanelVideoRenderer: { videoId: V, thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/x/hq.jpg", width: 480 }] } } }],
    } } } } };
    expect(parsePanelCard(data, PL)).toEqual({ playlistId: PL, title: "meowsic", channel: "Geekity", videoCount: 16,
                                                thumbnail: "https://i.ytimg.com/vi/x/hq.jpg", channelId: "UCdzqWs1G2W-RUv2-M1QweIQ" });
  });
  it("is null for a list YouTube does not serve", () => {
    expect(parsePanelCard({ contents: { twoColumnWatchNextResults: {} } }, PL)).toBeNull();
    expect(parsePanelCard(null, PL)).toBeNull();
  });
});

describe("albumPageOf", () => {
  // YouTube Music's browse of VLOLAK5uy_kFftR4F4OZ_rnM4lusrhrqDQirLSwsZ_0 as a guest, trimmed
  const page = () => JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "ytm", "album-list-browse.json"), "utf-8"));
  const other = { musicCarouselShelfRenderer: { contents: [{ musicTwoRowItemRenderer: {
    navigationEndpoint: { browseEndpoint: { browseId: "MPREb_OTHERALBUM0",
      browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_ALBUM" } } } } } }] } };

  it("is the album the list's tracks link to", () => expect(albumPageOf(page())).toBe("MPREb_UJVkovhBHqE"));

  it("is not another album the page mentions first", () => {
    const d = page();
    const sections = d.contents.twoColumnBrowseResultsRenderer.secondaryContents.sectionListRenderer.contents;
    sections.unshift(other);
    d.contents.twoColumnBrowseResultsRenderer.tabs = [other];
    d.header = other;
    expect(albumPageOf(d)).toBe("MPREb_UJVkovhBHqE");
  });

  it("is none when the list has no album", () => {
    expect(albumPageOf({})).toBe("");
    expect(albumPageOf({ contents: { twoColumnBrowseResultsRenderer: { tabs: [other] } } })).toBe("");
  });
});

describe("parseVideoRow", () => {
  it("reads a video's details", () => {
    const data = { playabilityStatus: { status: "UNPLAYABLE" }, videoDetails: { videoId: V, title: "meow music 7", author: "Geekity",
      channelId: "UCdzqWs1G2W-RUv2-M1QweIQ", lengthSeconds: "129", thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/x/hq.jpg", width: 480 }] } } };
    expect(parseVideoRow(data)).toEqual({ id: V, title: "meow music 7", channel: "Geekity", duration: 129,
                                          thumbnail: "https://i.ytimg.com/vi/x/hq.jpg", channelId: "UCdzqWs1G2W-RUv2-M1QweIQ" });
  });
  it("is null for a video YouTube has no details of", () => {
    expect(parseVideoRow({ playabilityStatus: { status: "ERROR", reason: "Video unavailable" } })).toBeNull();
    expect(parseVideoRow(null)).toBeNull();
  });
});

describe("searchPasted", () => {
  const row = (id: string) => ({ id, title: "v " + id, channel: "c", duration: 1, thumbnail: "" });
  const mk = (signedIn = false) => {
    const looked: string[] = [];
    const carded: PastedList[] = [];
    const deps = {
      video: async (v: string): Promise<SearchResult | null> => { looked.push(v); return row(v); },
      card: async (l: PastedList): Promise<SearchPlaylistResult | null> => { carded.push(l); return { playlistId: l.playlistId, title: "meowsic", channel: "Geekity", videoCount: 16, thumbnail: "" }; },
      signedIn: async () => signedIn,
    };
    return { deps, looked, carded };
  };
  const ids = (r: InnerTubeSearchResult | null) => [...r!.playlists.map((p) => p.playlistId), ...r!.results.map((t) => t.id)];

  it("the user's links: the playlist, then that one video, nothing else", async () => {
    for (const [url, pl, v] of [
      [`https://www.youtube.com/watch?v=${V}&list=${PL}&pp=0gcJCWYDOCosWNin`, PL, V],
      ["https://www.youtube.com/watch?v=oq7aGYmxUvw&list=PLBdkDKGsn99cKVpwvgvYyfWdblCaZsDtj", "PLBdkDKGsn99cKVpwvgvYyfWdblCaZsDtj", "oq7aGYmxUvw"],
    ]) {
      const { deps, looked } = mk();
      const r = await searchPasted(url, deps);
      expect(ids(r), url).toEqual([pl, v]);
      expect(looked).toEqual([v]);
      expect(r!.continuation).toBeUndefined();
    }
  });

  it("a video link is that one video", async () => {
    const { deps, carded } = mk();
    for (const s of [`https://www.youtube.com/watch?v=${V}`, `https://music.youtube.com/watch?v=${V}`, `https://youtu.be/${V}?si=a`])
      expect(ids(await searchPasted(s, deps)), s).toEqual([V]);
    expect(carded).toEqual([]);
  });

  it("a playlist link with no video is the playlist alone", async () => {
    const { deps, looked } = mk();
    expect(ids(await searchPasted(`https://www.youtube.com/playlist?list=${PL}`, deps))).toEqual([PL]);
    expect(looked).toEqual([]);
  });

  it("text that is not a link is searched as typed", async () => {
    const { deps, looked, carded } = mk();
    expect(await searchPasted("some words", deps)).toBeNull();
    expect(await searchPasted(V, deps)).toBeNull();
    expect(looked).toEqual([]);
    expect(carded).toEqual([]);
  });

  it("a mix and an album lead with their own row", async () => {
    const { deps, carded } = mk();
    expect(ids(await searchPasted("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ", deps)))
      .toEqual(["RDdQw4w9WgXcQ", "dQw4w9WgXcQ"]);
    await searchPasted("https://music.youtube.com/playlist?list=OLAK5uy_kFftR4F4OZ_rnM4lusrhrqDQirLSwsZ_0", deps);
    expect(carded.map((l) => l.kind)).toEqual(["mix", "album"]);
  });

  it("an account's own list shows only when signed in", async () => {
    const out = mk(false);
    expect(ids(await searchPasted("https://www.youtube.com/playlist?list=LL", out.deps))).toEqual([]);
    expect(ids(await searchPasted(`https://www.youtube.com/watch?v=${V}&list=WL`, out.deps))).toEqual([V]);
    expect(out.carded).toEqual([]);
    const inn = mk(true);
    expect(ids(await searchPasted("https://music.youtube.com/playlist?list=LM", inn.deps))).toEqual(["LM"]);
  });

  it("a lookup that fails shows no row, never a search", async () => {
    const { deps } = mk();
    deps.video = async () => null;
    expect(ids(await searchPasted(`https://www.youtube.com/watch?v=${V}`, deps))).toEqual([]);
    expect(ids(await searchPasted(`https://youtu.be/${V}?list=${PL}`, deps))).toEqual([PL]);
    deps.card = async () => { throw new Error("HTTP 500"); };
    deps.video = async () => { throw new Error("fetch failed"); };
    expect(ids(await searchPasted(`https://www.youtube.com/watch?v=${V}&list=${PL}`, deps))).toEqual([]);
  });
});
