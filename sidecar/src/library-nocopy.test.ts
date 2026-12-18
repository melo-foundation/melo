import { beforeEach, describe, expect, it } from "vitest";
import * as lib from "./library";

const track = (id: string) => ({ id, title: `t-${id}`, channel: "C", duration: 60, thumbnail: "" });
const NOCOPY = "nocopy:0123456789abcdef";
const attempts = { videoFormats: [], audioFormats: [] } as unknown as Parameters<typeof lib.downloadTrack>[1];

describe("a nocopy track", () => {
  beforeEach(() => lib.setLibraryForTest({ tracks: [], playlists: [] }));

  it("is refused by add, add to playlist, new playlist and download", () => {
    const pl = lib.createPlaylist("Mine");
    expect(() => lib.addTrack(track(NOCOPY))).toThrow(expect.objectContaining({ code: -32000, message: `t-${NOCOPY} has no copy to add` }));
    expect(() => lib.addTrackToPlaylist(pl.playlistId, track(NOCOPY))).toThrow(expect.objectContaining({ code: -32000 }));
    expect(() => lib.createPlaylist("Other", NOCOPY)).toThrow(expect.objectContaining({ code: -32000 }));
    expect(() => lib.downloadTrack(NOCOPY, attempts)).toThrow(expect.objectContaining({ code: -32000, message: "This song has no copy to download" }));
    expect(() => lib.downloadVideo(NOCOPY, attempts, 720, [])).toThrow(expect.objectContaining({ code: -32000 }));
    expect(lib.getLibrary().tracks).toEqual([]);
    expect(lib.getLibrary().playlists.map((p) => [p.title, p.trackIds])).toEqual([["Mine", []]]);
  });

  it("is left out of a saved or copied list; real ids are kept", () => {
    lib.addPlaylist("PLx", "Saved", "", [track("aaaaaaaaaaa"), track(NOCOPY)]);
    const copy = lib.copyPlaylist("Copy", "", [track(NOCOPY), track("bbbbbbbbbbb")]);
    lib.addTrack(track("ccccccccccc"));
    expect(lib.getLibrary().playlists.find((p) => p.playlistId === "PLx")!.trackIds).toEqual(["aaaaaaaaaaa"]);
    expect(copy.trackIds).toEqual(["bbbbbbbbbbb"]);
    expect(lib.getLibrary().tracks.map((t) => t.id).sort()).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"]);
  });
});
