import { describe, it, expect } from "vitest";
import { lookupRounds, namePairs, NAME_ASKS, type NamePair, type RoundService } from "./lookup-rounds";

describe("the names a missed service is asked by", () => {
  it("each answer's own pair first, then each title by the first artist, then by the others; none twice", () => {
    const pairs = namePairs([
      { from: "deezer", title: "Clone Clone (feat. GUMI & KAGAMINE RIN)", artist: "Atena" },
      { from: "youtube original", titles: ["クローンクローン"] },
      { from: "youtube translation", titles: ["Clone Clone", "clone  clone"] },
      { from: "source hint", artists: ["Atena, Gumi, KAGAMINE RIN"] },
    ], [], 10);
    expect(pairs).toEqual([
      { title: "Clone Clone (feat. GUMI & KAGAMINE RIN)", artist: "Atena", from: "deezer" },
      { title: "クローンクローン", artist: "Atena", from: "youtube original" },
      { title: "Clone Clone", artist: "Atena", from: "youtube translation" },
      { title: "Clone Clone (feat. GUMI & KAGAMINE RIN)", artist: "Atena, Gumi, KAGAMINE RIN", from: "deezer + source hint" },
      { title: "クローンクローン", artist: "Atena, Gumi, KAGAMINE RIN", from: "youtube original + source hint" },
      { title: "Clone Clone", artist: "Atena, Gumi, KAGAMINE RIN", from: "youtube translation + source hint" },
    ]);
  });

  it("leaves out the pair already asked, a title that is only an artist's name, and stops at the cap", () => {
    const sources = [{ from: "upload", titles: ["Song", "Atena", "Other", "Third"], artists: ["Atena"] }];
    expect(namePairs(sources, [{ title: "song", artist: "ATENA" }]).map((p) => p.title)).toEqual(["Other", "Third"]);
    const many = [{ from: "x", titles: Array.from({ length: 20 }, (_, i) => `Title ${i}`), artists: ["A"] }];
    expect(namePairs(many, [])).toHaveLength(NAME_ASKS);
  });

  it("asks nothing without an artist to ask by", () => {
    expect(namePairs([{ from: "upload", titles: ["Song"] }], [])).toEqual([]);
  });
});

describe("Look up's two rounds", () => {
  type Hit = { title: string; artist: string };
  const svc = (id: string, first: Hit | null, byName?: (p: NamePair) => Hit | null, asked: string[] = []): RoundService<Hit> => ({
    id, first: async () => first,
    ...(byName ? { byName: async (p: NamePair) => { asked.push(`${id}: ${p.artist} - ${p.title}`); return byName(p); } } : {}),
  });

  it("asks each service that missed by the names the others gave, stops at its first hit, and logs the name that found it", async () => {
    const asked: string[] = [], logs: string[] = [];
    const r = await lookupRounds([
      svc("ytmusic", null, () => null, asked),
      svc("deezer", { title: "Clone Clone (feat. GUMI & KAGAMINE RIN)", artist: "Atena" }, () => { throw new Error("asked again"); }, asked),
      svc("musicbrainz", null, (p) => (p.title === "クローンクローン" ? { title: "クローンクローン", artist: "Atena" } : null), asked),
      svc("acoustid", null),
    ], {
      words: (h, from) => ({ from, title: h.title, artist: h.artist }),
      more: () => [{ from: "youtube original", titles: ["クローンクローン"] }],
      asked: [{ title: "GUMI, Kagamine Rin", artist: "Atena" }],
      log: (m) => logs.push(m),
    });
    expect(r.map((x) => [x.id, x.round, !!x.hit])).toEqual([["ytmusic", 1, false], ["deezer", 1, true], ["musicbrainz", 2, true], ["acoustid", 1, false]]);
    expect(r[2].by).toEqual({ title: "クローンクローン", artist: "Atena", from: "youtube original" });
    expect(asked).toEqual([
      "ytmusic: Atena - Clone Clone (feat. GUMI & KAGAMINE RIN)", "musicbrainz: Atena - Clone Clone (feat. GUMI & KAGAMINE RIN)",
      "ytmusic: Atena - クローンクローン", "musicbrainz: Atena - クローンクローン",
    ]);
    expect(logs).toContain(`[lookup] musicbrainz hit by "Atena" - "クローンクローン" (from youtube original)`);
    expect(logs).toContain("[lookup] ytmusic: no hit by 2 other names");
  });

  it("has no second round when every service answered, or when no other name is known", async () => {
    let more = 0;
    const d = { words: (h: Hit, from: string) => ({ from, title: h.title, artist: h.artist }), more: () => { more++; return []; },
                asked: [{ title: "Song", artist: "Artist" }], log: () => {} };
    const hit = { title: "Song", artist: "Artist" };
    expect((await lookupRounds([svc("deezer", hit, () => hit)], d)).map((x) => x.round)).toEqual([1]);
    expect(more).toBe(0);
    const r = await lookupRounds([svc("deezer", hit), svc("musicbrainz", null, () => hit)], d);
    expect(r.map((x) => [x.id, x.round, !!x.hit])).toEqual([["deezer", 1, true], ["musicbrainz", 1, false]]);
  });

  it("a service that fails in round one is a miss, and one name failing moves on to the next", async () => {
    const logs: string[] = [];
    const r = await lookupRounds<Hit>([
      { id: "deezer", first: async () => { throw new Error("offline"); },
        byName: async (p) => { if (p.title === "A") throw new Error("HTTP 503"); return { title: p.title, artist: p.artist }; } },
    ], { words: () => undefined, more: () => [{ from: "names", titles: ["A", "B"], artists: ["X"] }], asked: [], log: (m) => logs.push(m) });
    expect(r[0]).toMatchObject({ id: "deezer", round: 2, hit: { title: "B" } });
    expect(logs[0]).toBe("[lookup] round 1: deezer error");
    expect(logs.some((m) => m.includes(`deezer by "X" - "A": Error: HTTP 503`))).toBe(true);
  });

  it("tells of each round-one hit as it lands, before a slow service answers", async () => {
    const told: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((ok) => { release = ok; });
    const run = lookupRounds<Hit>([
      { id: "ytmusic", first: async () => ({ title: "Lemon", artist: "Kenshi Yonezu" }) },
      { id: "musicbrainz", first: async () => { await slow; return null; } },
    ], { words: () => undefined, more: () => [], asked: [], log: () => {}, hit: (r) => told.push(r.id) });
    for (let k = 0; k < 5; k++) await new Promise((ok) => setImmediate(ok));
    expect(told).toEqual(["ytmusic"]);
    release();
    await run;
    expect(told).toEqual(["ytmusic"]);
  });

  it("a service that refuses two names in round two is asked no more", async () => {
    const asked: string[] = [];
    await lookupRounds<Hit>([
      { id: "musicbrainz", first: async () => null,
        byName: async (p) => { asked.push(p.title); throw new Error("unanswered: MusicBrainz"); } },
    ], { words: () => undefined, more: () => [{ from: "names", titles: ["A", "B", "C", "D"], artists: ["X"] }], asked: [], log: () => {} });
    expect(asked).toEqual(["A", "B"]);
  });

  it("a service round one could not reach asks its own words again first", async () => {
    const asked: string[] = [];
    const r = await lookupRounds<Hit>([
      { id: "musicbrainz", first: async () => null, refused: () => true,
        byName: async (p) => { asked.push(`${p.artist} - ${p.title} (${p.from})`); return p.from === "asked again" ? { title: p.title, artist: p.artist } : null; } },
      { id: "deezer", first: async () => ({ title: "Clone Clone", artist: "Atena" }) },
    ], { words: (h, from) => ({ from, title: h.title, artist: h.artist }), more: () => [],
         asked: [{ title: "クローンクローン", artist: "Atena" }], log: () => {} });
    expect(asked).toEqual(["Atena - クローンクローン (asked again)"]);
    expect(r[0]).toMatchObject({ round: 2, hit: { title: "クローンクローン" } });
  });
});
