import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArtistIds, parseMusicArtistPage, normalizeCreator, shareEntityId } from "./creators";

// YouTube Music artist pages as a guest gets them (headers only): the Topic id
// is in the share entity, the subscribe target in the subscribe button
const page = (n: string) => JSON.parse(readFileSync(join(__dirname, "../test-fixtures/creator-ids", n + ".json"), "utf-8"));

const cases = [
  { name: "Nujabes", files: ["artist-nujabes", "artist-nujabes-oac"], oac: "UCO5XcuQe_fLJVI3sZ0LmGCA", topic: "UCxQQET-tQsC4cwzLow9ZsuQ" },
  { name: "sato noco", files: ["artist-satonoco", "artist-satonoco-oac"], oac: "UCuGEddhCHvwUUdzUwkOFZiQ", topic: "UCVWzPehn6ouXvVCFLJBq5hQ" },
  { name: "Taylor Swift", files: ["artist-taylor-ytmid", "artist-taylor-oac"], oac: "UCqECaJ8Gagnn7YCbPEzWH6g", topic: "UCPC0L1d253x-KuMNwa05TpA" },
];

describe("artist ids from a YouTube Music page", () => {
  for (const c of cases)
    it(`${c.name}: the OAC from the subscribe button, the Topic id from the share entity`, () => {
      for (const f of c.files) {
        expect(parseArtistIds(page(f))).toEqual({ header: "immersive", subscribeId: c.oac, topicId: c.topic });
        expect(parseMusicArtistPage(page(f)).topicId).toBe(c.topic);
        // asked by either id, the subscribe target is the OAC
        for (const asked of [c.oac, c.topic]) {
          const cr = normalizeCreator(asked, parseMusicArtistPage(page(f)), null);
          expect(cr.id).toBe(c.oac);
          expect(cr.ids).toMatchObject({ oac: c.oac, topic: c.topic });
        }
      }
    });

  it("a Topic-only artist (Uyama Hiroto) subscribes to its own id", () => {
    const id = "UCJc0E-5k3E7aKCCbsN1eDQg";
    expect(parseArtistIds(page("artist-uyama"))).toEqual({ header: "immersive", subscribeId: id, topicId: id });
    const cr = normalizeCreator(id, parseMusicArtistPage(page("artist-uyama")), null);
    expect(cr.id).toBe(id);
    expect(cr.ids.oac).toBeUndefined();
  });

  it("a plain channel (MKBHD) has no Topic id", () => {
    expect(parseArtistIds(page("plain-mkbhd"))).toEqual({ header: "visual", subscribeId: "UCBJycsmduvYEL83R_U4JriQ", topicId: "" });
    expect(normalizeCreator("UCBJycsmduvYEL83R_U4JriQ", parseMusicArtistPage(page("plain-mkbhd")), null).ids)
      .toEqual({ channel: "UCBJycsmduvYEL83R_U4JriQ" });
  });

  it("an MPAD discography link stands in when there is no share entity", () => {
    const p = page("artist-nujabes");
    delete p.header.musicImmersiveHeaderRenderer.shareEndpoint;
    p.contents = { x: { browseEndpoint: { browseId: "MPADUCxQQET-tQsC4cwzLow9ZsuQ" } } };
    expect(parseArtistIds(p).topicId).toBe("UCxQQET-tQsC4cwzLow9ZsuQ");
  });

  it("a share entity that is not one reads as none", () => {
    expect(shareEntityId("")).toBe("");
    expect(shareEntityId("%%%")).toBe("");
    expect(shareEntityId(Buffer.from([0x1a, 0x03, 0x61, 0x62, 0x63]).toString("base64"))).toBe("");
  });
});
