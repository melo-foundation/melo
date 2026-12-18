import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as lib from "./library";

const track = (id: string) => ({ id, title: id, channel: "C", duration: 60, thumbnail: "" });

describe("playlist copies", () => {
  beforeEach(() => lib.setLibraryForTest({ tracks: [], playlists: [] }));
  afterAll(async () => { await new Promise((r) => setTimeout(r, 200)); });

  it("a copy is a new local playlist, the same name allowed twice", () => {
    const a = lib.copyPlaylist("Road Trip", "a.jpg", [track("aaaaaaaaaaa"), track("bbbbbbbbbbb")]);
    const b = lib.copyPlaylist("Road Trip", "a.jpg", [track("aaaaaaaaaaa")]);
    expect(a.playlistId).toMatch(/^local-/);
    expect(b.playlistId).not.toBe(a.playlistId);
    expect(a.trackIds).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]);
    expect(lib.getLibrary().playlists.map((p) => p.title)).toEqual(["Road Trip", "Road Trip"]);
  });

  it("a playlist under a YouTube id takes a local one, tracks and place kept", () => {
    lib.addPlaylist("local-1", "Mine", "", [track("ccccccccccc")]);
    lib.addPlaylist("PLown", "Road Trip", "o.jpg", [track("aaaaaaaaaaa"), track("bbbbbbbbbbb")]);
    const id = lib.rehomePlaylist("PLown");
    expect(id).toMatch(/^local-/);
    const pls = lib.getLibrary().playlists;
    expect(pls.map((p) => p.playlistId)).toEqual(["local-1", id]);
    expect(pls[1]).toMatchObject({ title: "Road Trip", thumbnail: "o.jpg", trackIds: ["aaaaaaaaaaa", "bbbbbbbbbbb"] });
    expect(lib.rehomePlaylist("local-1")).toBe("");
    expect(lib.rehomePlaylist("PLown")).toBe("");
  });
});
