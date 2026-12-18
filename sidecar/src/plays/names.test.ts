import { describe, expect, it } from "vitest";
import type { LibraryTrack } from "../library";
import type { StoredKey } from "../songs/model";
import { scrobbleSong } from "./names";
import { storedTrack } from "./record";
import { secretLink } from "../songs/urls";

const lt = (extra: Partial<LibraryTrack> & { id: string }): LibraryTrack =>
  ({ title: "", channel: "", duration: 0, thumbnail: "", downloaded: false, addedAt: 0, ...extra }) as LibraryTrack;

function deps(o: { tracks?: LibraryTrack[]; keys?: StoredKey[]; server?: (source: string, url: string) => boolean } = {}) {
  return {
    libraryTrack: (id: string) => (o.tracks ?? []).find((t) => t.id === id),
    keysOf: () => o.keys ?? [],
    onServer: o.server ?? (() => false),
    privatePage: secretLink,
  };
}

describe("the song a scrobbler is sent", () => {
  it("tags name the song", () => {
    const tracks = [lt({ id: "v1", title: "Artist - Song (Official Video)", channel: "Artist VEVO",
                         metadata: { cleanTitle: "Tagged Song", artist: "Tagged Artist", album: "LP" } })];
    expect(scrobbleSong({ track: { id: "v1", title: "Artist - Song (Official Video)", channel: "Artist VEVO", duration: 200 },
                          copy: "youtube:v1", songId: "song:v1" }, deps({ tracks })))
      .toEqual({ title: "Tagged Song", artists: ["Tagged Artist"], album: "LP", duration: 200, keys: [] });
  });

  it("the original names go out whatever the Names order shows; a hand edit stays the user's", () => {
    const tracks = [lt({ id: "v1", title: "YOASOBI - Yoru ni Kakeru", channel: "YOASOBI",
                         metadata: { cleanTitle: "Yoru ni Kakeru", artist: "YOASOBI", album: "THE BOOK", source: "ytmusic" } }),
                    lt({ id: "v2", title: "x", channel: "y", metadata: { cleanTitle: "My Name", source: "manual" } })];
    const d = { ...deps({ tracks }), originalOf: () => ({ title: "夜に駆ける", artist: "YOASOBI", album: "THE BOOK" }) };
    expect(scrobbleSong({ track: { id: "v1", title: "YOASOBI - Yoru ni Kakeru", duration: 261 }, copy: "youtube:v1", songId: "song:v1" }, d))
      .toEqual({ title: "夜に駆ける", artists: ["YOASOBI"], album: "THE BOOK", duration: 261, keys: [] });
    expect(scrobbleSong({ track: { id: "v2", title: "x" }, copy: "youtube:v2", songId: "song:v2" }, d)).toMatchObject({ title: "My Name" });
  });

  it("a track's own artists name it when it has no tags", () => {
    expect(scrobbleSong({ track: { id: "v1", title: "Song", channel: "Someone", artists: ["A", "B"] }, copy: "youtube:v1",
                          songId: "song:v1" }, deps()))
      .toMatchObject({ title: "Song", artists: ["A", "B"] });
  });

  it("a YouTube upload splits into artist and title", () => {
    expect(scrobbleSong({ track: { id: "v1", title: "Artist - Song (Official Video)", channel: "Artist VEVO" },
                          copy: "youtube:v1", songId: "song:v1" }, deps()))
      .toMatchObject({ title: "Song", artists: ["Artist"] });
  });

  it("a Topic channel is the artist", () => {
    expect(scrobbleSong({ track: { id: "v1", title: "Song", channel: "Artist - Topic" }, copy: "youtube:v1",
                          songId: "song:v1" }, deps()))
      .toMatchObject({ title: "Song", artists: ["Artist"] });
  });

  it("inferred keys stay home", () => {
    const keys: StoredKey[] = [
      { kind: "isrc", value: "USRC17607839", how: "inferred", copy: "" },
      { kind: "isrc", value: "GBAYE0601498", how: "declared", copy: "youtube:v1" },
      { kind: "mbid", value: "11111111-1111-4111-8111-111111111111", how: "sound", copy: "" },
      { kind: "isrc", value: "GBAYE0601498", how: "sound", copy: "" },
      { kind: "acoustid", value: "22222222-2222-4222-8222-222222222222", how: "deezer", copy: "" },
    ];
    expect(scrobbleSong({ track: { id: "v1", title: "Song", artists: ["A"] }, copy: "youtube:v1", songId: "song:v1" },
                        deps({ keys })).keys)
      .toEqual([{ kind: "isrc", value: "GBAYE0601498" }, { kind: "mbid", value: "11111111-1111-4111-8111-111111111111" }]);
  });

  it("a server track's play carries none of its server's addresses", () => {
    const server = (source: string, url: string) => source === "jellyfin" && url.startsWith("https://jf.example.org/");
    const track = { id: "jf1", source: "jellyfin", title: "Song", artists: ["A"],
                    thumbnail: "https://jf.example.org/Items/jf1/Images/Primary?api_key=secret",
                    pageUrl: "https://jf.example.org/web/index.html" };
    const d = scrobbleSong({ track, copy: "jellyfin:jf1", songId: "song:jf1" }, deps({ server }));
    expect(d).toEqual({ title: "Song", artists: ["A"], keys: [] });
    expect(JSON.stringify(d)).not.toContain("jf.example.org");
  });

  it("no copy is named, whatever played", () => {
    const tracks = [lt({ id: "sc:1", source: "soundcloud", title: "Song", downloaded: true, fileName: "f.opus" })];
    const track = { id: "sc:1", source: "soundcloud", title: "Song", artists: ["A"], pageUrl: "https://soundcloud.com/a/song" };
    for (const copy of ["soundcloud:sc:1", "youtube:v9", "downloaded:sc:1", "jellyfin:jf1"])
      expect(scrobbleSong({ track, copy, songId: "s" }, deps({ tracks }))).not.toHaveProperty("copy");
  });

  it("the length is the track's, and none when it is not known", () => {
    const tracks = [lt({ id: "v1", duration: 180 })];
    expect(scrobbleSong({ track: { id: "v1", title: "S", artists: ["A"] }, copy: "youtube:v1", songId: "s" }, deps({ tracks })).duration)
      .toBe(180);
    expect(scrobbleSong({ track: { id: "v2", title: "S", artists: ["A"], duration: 0 }, copy: "youtube:v2", songId: "s" }, deps()))
      .not.toHaveProperty("duration");
  });
  it("a song with no artist anywhere names its uploader, unless the title names it", () => {
    expect(scrobbleSong({ track: { id: "sc:2", source: "soundcloud", title: "night drive", channel: "lofi kid", artists: [] },
                          copy: "soundcloud:sc:2", songId: "s" }, deps())).toMatchObject({ title: "night drive", artists: ["lofi kid"] });
    expect(scrobbleSong({ track: { id: "sc:3", title: "lofi kid night drive", channel: "lofi kid", artists: [] },
                          copy: "soundcloud:sc:3", songId: "s" }, deps()).artists).toEqual([]);
  });
});
