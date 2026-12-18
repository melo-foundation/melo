import { describe, it, expect } from "vitest";
import { homeOf, type HomeDeps } from "./sources";
import { meloShelves } from "./library";
import type { HomeSection } from "../innertube";

const section = (title: string, n: number, strapline?: string): HomeSection => ({
  title, ...(strapline ? { strapline } : {}),
  items: Array.from({ length: n }, (_, i) => ({ kind: "song" as const, videoId: `${title}${i}`, playlistId: "", title: `S${i}`,
                                               description: "", channel: "A", thumbnail: "" })),
});

function deps(o: Partial<HomeDeps> = {}): HomeDeps {
  return {
    flavour: () => "ytmusic",
    musicHome: async () => ({ sections: [section("Quick picks", 3), section("Mixed for you", 2, "anna"), section("Quick picks", 1)],
                              continuation: "more" }),
    musicHomeMore: async (t) => ({ sections: t === "more" ? [section("Albums", 1)] : [], continuation: "" }),
    feed: async () => [{ id: "v1", title: "Video", channel: "C", thumbnail: "t", duration: 61 }],
    plugin: async () => ({ shelves: [] }),
    hideUnplayable: () => true,
    streams: () => new Set(["jf"]),
    log: () => {},
    ...o,
  };
}

describe("home/source", () => {
  it("YouTube Music's shelves keep their order and titles, each with a stable id", async () => {
    const r = await homeOf("youtube", undefined, deps());
    expect(r.shelves.map((s) => [s.id, s.title, s.source])).toEqual([
      ["youtube:quick picks", "Quick picks", "youtube"], ["youtube:mixed for you", "Mixed for you", "youtube"],
      ["youtube:quick picks#2", "Quick picks", "youtube"]]);
    expect(r.shelves[1].strapline).toBe("anna");
    expect(r.shelves[0].items.map((i) => i.videoId)).toEqual(["Quick picks0", "Quick picks1", "Quick picks2"]);
    expect(r.continuation).toBe("more");
    const next = await homeOf("youtube", "more", deps());
    expect(next.shelves.map((s) => s.id)).toEqual(["youtube:albums"]);
    expect(next.continuation).toBe("");
  });

  it("YouTube's feed is one shelf of videos", async () => {
    const r = await homeOf("youtube", undefined, deps({ flavour: () => "youtube" }));
    expect(r.shelves).toEqual([{ id: "youtube:feed", source: "youtube", title: "Recommended", items: [
      { kind: "video", videoId: "v1", playlistId: "", title: "Video", description: "C", channel: "C", thumbnail: "t", duration: 61 }] }]);
    expect((await homeOf("youtube", "x", deps({ flavour: () => "youtube" }))).shelves).toEqual([]);
  });

  it("a plugin's shelves are its songs as rows: one that plays carries its source, one that cannot is left out", async () => {
    const r = await homeOf("jf", "c", deps({
      plugin: async (id, c) => ({ continuation: c + "+", shelves: [
        { id: "Recent", title: "Recently added", songs: [
          { title: "One", artists: ["A", "B"], keys: [], duration: 200, thumbnail: "https://jf/1.jpg", copy: { source: "jf", id: "jf:1", media: "sound" } },
          { title: "Nope", artists: ["C"], keys: [] }] },
        { id: "empty", title: "Gone", songs: [{ title: "Nope", artists: [], keys: [] }] }] }),
    }));
    expect(r.continuation).toBe("c+");
    expect(r.shelves).toEqual([{ id: "jf:recent", source: "jf", title: "Recently added", items: [
      { kind: "song", videoId: "jf:1", playlistId: "", title: "One", description: "A, B", channel: "A, B", artists: ["A", "B"],
        thumbnail: "https://jf/1.jpg", duration: 200, source: "jf" }] }]);
  });

  it("a plugin's shelf of albums is album cards that name their source", async () => {
    const r = await homeOf("jf", undefined, deps({
      plugin: async () => ({ shelves: [{ id: "new", title: "Recently added", songs: [],
                                         albums: [{ id: "al1", title: "One", artists: ["A", "B"], year: 2020, thumbnail: "https://jf/1.jpg" }] }] }),
    }));
    expect(r.shelves[0].items).toEqual([{ kind: "album", videoId: "", playlistId: "", albumId: "al1", source: "jf", title: "One",
      description: "Album • A, B", channel: "A, B", artists: ["A", "B"], year: 2020, thumbnail: "https://jf/1.jpg" }]);
  });

  it("a plugin's copy-less songs are matched before they become rows", async () => {
    const r = await homeOf("jf", undefined, deps({
      plugin: async () => ({ shelves: [{ id: "a", title: "A", songs: [{ title: "Lfm", artists: ["X"], keys: [] }] }] }),
      resolve: async (songs) => songs.map((s) => ({ ...s, copy: { source: "youtube", id: "yt1", media: "sound" as const } })),
    }));
    expect(r.shelves[0].items.map((i) => [i.videoId, i.source])).toEqual([["yt1", "youtube"]]);
  });
});

describe("melo's own shelves", () => {
  const play = (id: number, at: number, songId: string, title: string) =>
    ({ id, at, songId, copy: `youtube:${songId}`, source: "youtube", profile: "", seconds: 100,
       track: { id: songId, title, channel: "A", thumbnail: "", duration: 100, songId } });

  it("Listen again: three plays of two songs give two cards, newest first", () => {
    const s = meloShelves({ plays: () => [play(3, 30, "b", "B"), play(2, 20, "a", "A"), play(1, 10, "b", "B")], tracks: () => [] });
    const again = s.find((x) => x.id === "melo:listen-again")!;
    expect(again.place).toBe("lead");
    expect(again.items.map((i) => i.title)).toEqual(["B", "A"]);
    expect(again.items[0]).toMatchObject({ kind: "song", videoId: "b", channel: "A" });
  });

  it("Most played: songs played twice or more, most first; Recently added: the Library's newest", () => {
    const s = meloShelves({
      plays: () => [play(5, 50, "a", "A"), play(4, 40, "b", "B"), play(3, 30, "b", "B"), play(2, 20, "b", "B"), play(1, 10, "a", "A"), play(0, 5, "c", "C")],
      tracks: () => [{ id: "t1", title: "Old", channel: "X", duration: 1, thumbnail: "", addedAt: 1 },
                     { id: "t2", title: "New", channel: "Y", duration: 1, thumbnail: "", addedAt: 9, source: "jf" }] as any,
    });
    expect(s.map((x) => [x.id, x.place])).toEqual([["melo:listen-again", "lead"], ["melo:recently-added", "tail"], ["melo:most-played", "tail"]]);
    expect(s[1].items.map((i) => [i.title, i.source])).toEqual([["New", "jf"], ["Old", undefined]]);
    expect(s[2].items.map((i) => i.title)).toEqual(["B", "A"]);
  });

  it("nothing played and an empty Library: no shelf", () => {
    expect(meloShelves({ plays: () => [], tracks: () => [] })).toEqual([]);
  });
});
