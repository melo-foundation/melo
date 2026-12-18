import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { LibraryDb } from "../library-db";
import { mbArtistOf } from "../metadata";
import { ArtistLinks, groupIdOf, nameOwner, ownerOf, mbUrlLinks } from "./links";

const kikuo = mbArtistOf(JSON.parse(readFileSync(join(__dirname, "fixtures", "kikuo-mb-artist.json"), "utf8")))!;
const KIKUO = "artist:mb:23987750-a64d-4241-a147-2213890464a2";
const OAC = "artist:yt:UCq3vSkJtBZdBjC8yrG-1xmA", TOPIC = "artist:yt:UCsrf178D7cjgbhrxfcIWcXg";

function fresh(): { db: LibraryDb; links: ArtistLinks } {
  const db = new LibraryDb(":memory:");
  return { db, links: new ArtistLinks(db) };
}

describe("artist owners", () => {
  it("names a plugin's artist by its source and id, and a name by its folded form", () => {
    expect(ownerOf("jellyfin", "a:1")).toBe("artist:jellyfin:a:1");
    expect(nameOwner("  Yuki ")).toBe("artist:n:yuki");
    expect(nameOwner("")).toBe("");
  });

  it("takes the group's id from its strongest owner: MusicBrainz, YouTube, a source, a name", () => {
    expect(groupIdOf(["artist:n:x", "artist:plex:9", OAC, KIKUO])).toBe(KIKUO);
    expect(groupIdOf(["artist:n:x", "artist:plex:9", OAC])).toBe(OAC);
    expect(groupIdOf(["artist:n:x", "artist:plex:9"])).toBe("artist:plex:9");
  });
});

describe("artist groups", () => {
  it("joins owners over links and keeps an apart pair in two groups", () => {
    const { links } = fresh();
    links.link("artist:a:1", "artist:b:1", "user", {}, 1);
    links.link("artist:b:1", "artist:c:1", "user", {}, 2);
    expect(links.group("artist:a:1").sort()).toEqual(["artist:a:1", "artist:b:1", "artist:c:1"]);
    links.apart("artist:a:1", "artist:c:1", 3);
    const a = links.group("artist:a:1"), c = links.group("artist:c:1");
    expect(a).toContain("artist:a:1");
    expect(a).not.toContain("artist:c:1");
    expect(c).not.toContain("artist:a:1");
    expect([...a, ...c].sort()).toEqual(["artist:a:1", "artist:b:1", "artist:c:1"]);
  });

  it("keeps an apart pair apart after a later automatic link", () => {
    const { links } = fresh();
    links.apart(KIKUO, OAC, 1);
    links.link(KIKUO, OAC, "mb-url", { url: "x" }, 2);
    expect(links.group(KIKUO)).toEqual([KIKUO]);
    expect(links.group(OAC)).toEqual([OAC]);
  });

  it("lets the user's link undo an apart, and an apart undo the user's link", () => {
    const { links } = fresh();
    links.apart("artist:a:1", "artist:b:1", 1);
    expect(links.isApart("artist:b:1", "artist:a:1")).toBe(true);
    expect(links.isApart("artist:b:1", "artist:c:1")).toBe(false);
    links.link("artist:a:1", "artist:b:1", "user", {}, 2);
    expect(links.group("artist:a:1").sort()).toEqual(["artist:a:1", "artist:b:1"]);
    links.apart("artist:a:1", "artist:b:1", 3);
    expect(links.group("artist:a:1")).toEqual(["artist:a:1"]);
  });

  it("never links a name-only owner without the user", () => {
    const { links } = fresh();
    expect(links.link("artist:n:yuki", "artist:jellyfin:7", "plugin-mbid", {}, 1)).toBe(false);
    expect(links.group("artist:n:yuki")).toEqual(["artist:n:yuki"]);
    expect(links.link("artist:n:yuki", "artist:jellyfin:7", "user", {}, 2)).toBe(true);
    expect(links.group("artist:n:yuki").sort()).toEqual(["artist:jellyfin:7", "artist:n:yuki"]);
  });

  it("is kept in library.db", () => {
    const { db, links } = fresh();
    links.link(KIKUO, OAC, "mb-url", { url: "u" }, 5);
    expect(new ArtistLinks(db).group(OAC).sort()).toEqual([KIKUO, OAC].sort());
    expect(db.artistLinksOf([OAC])).toEqual([{ a: KIKUO, b: OAC, how: "mb-url", evidence: { url: "u" }, at: 5 }]);
  });
});

describe("mb-url links", () => {
  it("links a MusicBrainz artist to the channels its url-relations name, both YouTube types", () => {
    expect(mbUrlLinks(kikuo).map(([a, b]) => [a, b])).toEqual([[KIKUO, OAC], [KIKUO, TOPIC]]);
    const { links } = fresh();
    links.noteMbArtist(kikuo, 1);
    expect(links.group(TOPIC).sort()).toEqual([KIKUO, OAC, TOPIC].sort());
    expect(groupIdOf(links.group(OAC))).toBe(KIKUO);
  });

  it("never links a URL that is not a channel", () => {
    const urls = [{ type: "youtube", url: "https://www.youtube.com/@kikuo" },
                  { type: "youtube", url: "https://www.youtube.com/user/kikuosound" },
                  { type: "youtube music", url: "https://music.youtube.com/browse/MPREb_x" },
                  { type: "video channel", url: "https://www.youtube.com/channel/UCq3vSkJtBZdBjC8yrG-1xmA" },
                  { type: "youtube", url: "https://evil.example/channel/UCq3vSkJtBZdBjC8yrG-1xmA" }];
    expect(mbUrlLinks({ ...kikuo, urls })).toEqual([]);
  });

  it("reads the lookups library.db already holds once", () => {
    const db = new LibraryDb(":memory:");
    db.putMbArtist(kikuo.mbid, kikuo, 1);
    db.putMbArtist("00000000-0000-0000-0000-000000000000", null, 1);
    for (const [a, b] of mbUrlLinks(kikuo)) db.dropArtistLinks(a < b ? a : b, a < b ? b : a, "mb-url");
    const links = new ArtistLinks(db);
    expect(links.group(OAC)).toEqual([OAC]);
    links.backfillMb(2);
    expect(links.group(OAC).sort()).toEqual([KIKUO, OAC, TOPIC].sort());
  });
});
