import { describe, it, expect } from "vitest";
import { cleanForQuery } from "./metadata-heuristic";
import { normText, baseTitle, artistMatch, renditionAgrees, isLiveTake, lengthScore, lengthAgrees, matchScore,
         pickRelease, releaseClass, MIN_CONFIDENCE, type MbRelease } from "./tag-match";

describe("comparing titles and artists", () => {
  it("compares words, not accents, case or punctuation", () => {
    expect(normText("Beyoncé & JAY-Z")).toBe("beyonce and jay z");
    expect(normText("夜に駆ける")).toBe("夜に駆ける");
    expect(baseTitle("Get Lucky (feat. Pharrell Williams)")).toBe("get lucky");
    expect(baseTitle("Bohemian Rhapsody - Remastered 2011")).toBe("bohemian rhapsody");
  });

  it("matches an artist inside a shared credit", () => {
    expect(artistMatch("Daft Punk", "Nile Rodgers, Pharrell & Daft Punk")).toBe(true);
    expect(artistMatch("Lady Gaga feat. Bruno Mars", "Bruno Mars")).toBe(true);
    expect(artistMatch("Nirvana", "Alien Cake Music")).toBe(false);
    expect(artistMatch("", "Nirvana")).toBe(false);
  });

  it("never pairs a live take, remix or edit with the studio track", () => {
    expect(renditionAgrees("Nirvana - Smells Like Teen Spirit (Live at Reading 1992)", "Smells Like Teen Spirit")).toBe(false);
    expect(renditionAgrees("Smells Like Teen Spirit", "Smells Like Teen Spirit (Slowed + Reverb)")).toBe(false);
    expect(renditionAgrees("Roses (Imanbek Remix)", "Roses (Imanbek Remix)")).toBe(true);
    expect(renditionAgrees("Never Gonna Give You Up (Official Video)", "Never Gonna Give You Up")).toBe(true);
  });
});

describe("track length", () => {
  it("scores spotDL's way and drops a candidate about 14 s off", () => {
    expect(lengthScore(214, 214)).toBe(1);
    expect(lengthScore(214, 224)).toBeCloseTo(Math.exp(-1));
    expect(lengthAgrees(214, 228)).toBe(true);
    expect(lengthAgrees(214, 229)).toBe(false);
  });

  it("compares nothing when a length is unknown", () => {
    expect(lengthScore(undefined, 214)).toBeNull();
    expect(lengthScore(0, 214)).toBeNull();
    expect(lengthAgrees(undefined, 214)).toBe(true);
  });
});

describe("match score", () => {
  const asked = { title: "Smells Like Teen Spirit", artist: "Nirvana", duration: 301 };

  it("is near 1 for the same title, artist and length", () => {
    expect(matchScore(asked, { title: "Smells Like Teen Spirit", artist: "Nirvana", duration: 301 })).toBe(1);
    expect(matchScore(asked, { title: "Smells Like Teen Spirit", artist: "Nirvana" })).toBeGreaterThanOrEqual(MIN_CONFIDENCE);
  });

  it("falls under the bar for another artist", () => {
    const s = matchScore(asked, { title: "Smells Like Teen Spirit", artist: "Alien Cake Music", duration: 301 });
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(MIN_CONFIDENCE);
  });

  it("is 0 for another song, another length or another rendition", () => {
    expect(matchScore(asked, { title: "Come As You Are", artist: "Nirvana", duration: 301 })).toBe(0);
    expect(matchScore(asked, { title: "Smells Like Teen Spirit", artist: "Nirvana", duration: 330 })).toBe(0);
    expect(matchScore(asked, { title: "Smells Like Teen Spirit (Live)", artist: "Nirvana", duration: 301 })).toBe(0);
    expect(matchScore({ ...asked, title: "" }, { title: "x", artist: "Nirvana" })).toBe(0);
  });
});

describe("MusicBrainz release", () => {
  const rel = (title: string, type: string, date: string, extra: Partial<MbRelease> = {}): MbRelease =>
    ({ title, date, status: "Official", "release-group": { id: title, "primary-type": type }, ...extra });

  it("takes the official studio album over a single, and the earliest album", () => {
    const pick = pickRelease([rel("Single", "Single", "1987-07-27"), rel("Reissue", "Album", "2022-01-01"),
                              rel("Whenever You Need Somebody", "Album", "1987-11-12")]);
    expect(pick?.title).toBe("Whenever You Need Somebody");
  });

  it("never takes a compilation, DJ mix, live album, bootleg or Various Artists release", () => {
    const comp = rel("Now 10", "Album", "1987-01-01", { "release-group": { "primary-type": "Album", "secondary-types": ["Compilation"] } });
    const mix = rel("Ten Years of Pop", "Album", "1990-01-01", { "release-group": { "primary-type": "Album", "secondary-types": ["DJ-mix"] } });
    const live = rel("1991-06-17: Crest Theatre", "Album", "1991-06-17", { "release-group": { "primary-type": "Album", "secondary-types": ["Live"] } });
    const boot = rel("Bootleg", "Album", "1980-01-01", { status: "Bootleg" });
    const va = rel("Hits", "Album", "1985-01-01", { "artist-credit": [{ name: "Various Artists" }] });
    for (const r of [comp, mix, live, boot, va]) expect(releaseClass(r)).toBeNull();
    expect(pickRelease([comp, mix, live, boot, va])).toBeNull();
    expect(pickRelease([comp, rel("Nevermind", "Album", "1991-09-24"), live])?.title).toBe("Nevermind");
  });
});

describe("lookup queries", () => {
  it("keeps an artist whose name holds \"ft\" and drops a featured one", () => {
    expect(cleanForQuery("Daft Punk", "Get Lucky").artist).toBe("Daft Punk");
    expect(cleanForQuery("Lady Gaga ft. Bruno Mars", "Die With A Smile").artist).toBe("Lady Gaga");
    expect(cleanForQuery("Dua Lipa (feat. DaBaby)", "Levitating").artist).toBe("Dua Lipa");
  });

  it("drops video and remaster marks from the title", () => {
    expect(cleanForQuery("Rick Astley", "Never Gonna Give You Up (4K Remaster)").title).toBe("Never Gonna Give You Up");
    expect(cleanForQuery("Queen", "Bohemian Rhapsody (Official Video)").title).toBe("Bohemian Rhapsody");
    expect(cleanForQuery("Daft Punk", "Get Lucky (feat. Pharrell Williams)").title).toBe("Get Lucky");
  });
});

describe("live takes", () => {
  it("knows a live clip by its title, outside the song's own name", () => {
    expect(isLiveTake("Linkin Park - In the End (Live In Texas)", "In the End")).toBe(true);
    expect(isLiveTake("YOASOBI「夜に駆ける」 from 『ROCK IN JAPAN FESTIVAL 2022』", "夜に駆ける")).toBe(true);
    expect(isLiveTake("Oasis - Live Forever (Official Video)", "Live Forever")).toBe(false);
    expect(isLiveTake("Queen - Bohemian Rhapsody (Lyrics)", "Bohemian Rhapsody")).toBe(false);
  });
});

describe("Japanese rendition marks", () => {
  it("knows a karaoke or off-vocal take", () => {
    expect(renditionAgrees("いますぐ輪廻", "いますぐ輪廻 (ガイド無しカラオケ)")).toBe(false);
    expect(renditionAgrees("いますぐ輪廻 / 初音ミク", "いますぐ輪廻 (Off Vocal)")).toBe(false);
  });
});
