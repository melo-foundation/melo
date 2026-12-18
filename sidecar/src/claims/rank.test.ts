import { describe, it, expect } from "vitest";
import { DETAILS_DEFAULT, detailsOrder, rankOf, sourceIdOf } from "./rank";

describe("Song details from", () => {
  it("unset is the default order, Last.fm's plugin and other identifier plugins after AcoustID, other sources last", () => {
    expect(detailsOrder(undefined)).toEqual(DETAILS_DEFAULT);
    expect(DETAILS_DEFAULT).not.toContain("lastfm");
    expect(detailsOrder(undefined, [...DETAILS_DEFAULT, "soundcloud", "tagger", "lastfm"], ["tagger", "lastfm"]))
      .toEqual(["musicbrainz", "vocadb", "ytmusic", "deezer", "acoustid", "lastfm", "tagger", "youtube", "file", "soundcloud"]);
  });

  it("a stored order keeps its places; a source it lacks joins after the last of its group or an earlier one", () => {
    const stored = ["youtube", "deezer", "musicbrainz", "ytmusic", "acoustid", "lastfm", "file"];
    expect(detailsOrder(stored)).toEqual(["youtube", "deezer", "musicbrainz", "vocadb", "ytmusic", "acoustid", "lastfm", "file"]);
    const files = ["file", ...DETAILS_DEFAULT.filter((x) => x !== "file")];
    expect(detailsOrder(files, ["jellyfin"])).toEqual([...files, "jellyfin"]);
    expect(detailsOrder(["file", "youtube"])[0]).toBe("musicbrainz");
  });

  it("anything that is not an id is dropped", () => {
    expect(detailsOrder(["deezer", 3, "", "deezer", null])).toEqual(detailsOrder(["deezer"]));
    expect(detailsOrder("deezer")).toEqual(DETAILS_DEFAULT);
  });

  it("an id the order lacks ranks where it would go", () => {
    const rank = rankOf(["musicbrainz", "ytmusic", "youtube"], ["tagger"]);
    expect(rank("musicbrainz")).toBeLessThan(rank("ytmusic"));
    expect(rank("tagger")).toBeGreaterThan(rank("ytmusic"));
    expect(rank("tagger")).toBeLessThan(rank("youtube"));
    expect(rank("soundcloud")).toBeGreaterThan(rank("youtube"));
  });

  it("a copy's own text is its copy's source", () => {
    expect(sourceIdOf("heuristic", "youtube:abc")).toBe("youtube");
    expect(sourceIdOf("source", "soundcloud:1")).toBe("soundcloud");
    expect(sourceIdOf("split", "downloaded:abc")).toBe("file");
    expect(sourceIdOf("source", "youtube:local-1")).toBe("file");
    expect(sourceIdOf("mb", "")).toBe("musicbrainz");
    expect(sourceIdOf("ytm", "youtube:abc")).toBe("ytmusic");
    expect(sourceIdOf("vocadb", "youtube:abc")).toBe("vocadb");
  });
});
