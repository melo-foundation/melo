import { describe, expect, it } from "vitest";
import { isVideoPicture, pickArt, type ArtCandidate } from "./art";
import { ART_SOURCES, ART_SOURCES_DEFAULT, artSourcesOrder, rankOf } from "./rank";
import { retiredArtKeys } from "../settings";

describe("Artwork from", () => {
  const rank = rankOf(ART_SOURCES_DEFAULT, [], ART_SOURCES);
  const video: ArtCandidate = { source: "youtube", value: "v" };
  const file: ArtCandidate = { source: "file", value: "f" };
  const mb: ArtCandidate = { source: "musicbrainz", value: "mb" };
  const dz: ArtCandidate = { source: "deezer", value: "dz" };

  it("the top source with a picture", () => {
    expect(pickArt([video, file, mb], rank)).toBe(file);
    expect(pickArt([video, dz, mb], rank)).toBe(video);
    expect(pickArt([{ ...video, value: "" }, mb, dz], rank)).toBe(dz);
    expect(pickArt([], rank)).toBeUndefined();
    const mbTop = rankOf(["musicbrainz", ...ART_SOURCES_DEFAULT.filter((x) => x !== "musicbrainz")], [], ART_SOURCES);
    expect(pickArt([video, file, dz, mb], mbTop)).toBe(mb);
    const ytLast = rankOf([...ART_SOURCES_DEFAULT.filter((x) => x !== "youtube"), "youtube"], [], ART_SOURCES);
    expect(pickArt([video, mb], ytLast)).toBe(mb);
  });

  it("is Files, YouTube, Deezer, YouTube Music, MusicBrainz, then the rest; plugins, servers, SoundCloud and web pages last", () => {
    expect(artSourcesOrder(undefined)).toEqual(["file", "youtube", "deezer", "ytmusic", "musicbrainz", "vocadb", "acoustid"]);
    expect(artSourcesOrder(undefined, [...ART_SOURCES_DEFAULT, "web", "soundcloud", "jellyfin", "tagger", "lastfm"], ["tagger", "lastfm"]))
      .toEqual(["file", "youtube", "deezer", "ytmusic", "musicbrainz", "vocadb", "acoustid", "lastfm", "tagger", "jellyfin", "soundcloud", "web"]);
    expect(artSourcesOrder(["musicbrainz", "file"])).toEqual(["musicbrainz", "file", "youtube", "deezer", "ytmusic", "vocadb", "acoustid"]);
    const r = rankOf(ART_SOURCES_DEFAULT, ["tagger"], ART_SOURCES);
    expect(r("youtube")).toBeLessThan(r("deezer"));
    expect(r("lastfm")).toBeLessThan(r("tagger"));
    expect(r("tagger")).toBeLessThan(r("jellyfin"));
    expect(r("jellyfin")).toBeLessThan(r("soundcloud"));
    expect(r("soundcloud")).toBeLessThan(r("web"));
  });

  it("a stored Artwork with Cover first moves YouTube below every known source once; Artwork and Art priority leave", () => {
    const ui = retiredArtKeys;
    const last = ["file", "deezer", "ytmusic", "musicbrainz", "vocadb", "acoustid", "jellyfin", "plex", "opensubsonic",
                  "soundcloud", "web", "youtube"];
    expect(ui({ artOrder: ["cover", "video"], theme: "x" })).toEqual({ theme: "x", artSources: last });
    expect(ui({ artPriority: "album" })).toEqual({ artSources: last });
    expect(ui({ artOrder: ["cover", "video"], artSources: ["musicbrainz", "youtube", "file"] }).artSources)
      .toEqual(["musicbrainz", "file", "deezer", "ytmusic", "vocadb", "acoustid", "jellyfin", "plex", "opensubsonic",
                "soundcloud", "web", "youtube"]);
    const r = rankOf(last, [], ART_SOURCES);
    expect(r("web")).toBeLessThan(r("youtube"));
  });

  it("a stored Artwork with Video first keeps the video's thumbnail on top of a stored Artwork from", () => {
    const ui = retiredArtKeys;
    expect(ui({ artOrder: ["video", "cover"] })).toEqual({});
    expect(ui({ artPriority: "thumbnail", artPriority2: 1 })).toEqual({ artPriority2: 1 });
    expect((ui({ artOrder: ["video", "cover"], artSources: ["musicbrainz", "file"] }).artSources as string[]).slice(0, 3))
      .toEqual(["youtube", "musicbrainz", "file"]);
    expect(ui({ artPriority: "album", artOrder: ["video", "cover"] })).toEqual({});
    expect(ui({ namesBy: "source", theme: "x" })).toEqual({ theme: "x" });
    expect(ui({ theme: "x" })).toEqual({ theme: "x" });
  });

  it("knows a YouTube thumbnail a source names", () => {
    expect(isVideoPicture("https://i.ytimg.com/vi/q_mvEsO_yiM/hqdefault.jpg")).toBe(true);
    expect(isVideoPicture("https://i9.ytimg.com/vi_webp/q_mvEsO_yiM/mqdefault.webp")).toBe(true);
    expect(isVideoPicture("https://lh3.googleusercontent.com/abc=w544-h544")).toBe(false);
    expect(isVideoPicture("https://coverartarchive.org/release/x/front")).toBe(false);
  });
});
