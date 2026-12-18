import { describe, expect, it } from "vitest";
import { hayWords, looseLines, prefixDistance, standIns, typoBudget } from "./library-search";

describe("library search forms", () => {
  it("adds joined, romaji and short-vowel forms", () => {
    expect(looseLines(["meme shii"])).toEqual(["meme shii", "memeshii"]);
    expect(looseLines(["くろーんくろーん gumi"])).toEqual(
      ["くろーんくろーん gumi", "くろーんくろーんgumi", "kuroonkuroon gumi", "kuroonkuroongumi", "kuronkuron gumi", "kuronkurongumi"]);
    expect(looseLines(["memeしい"])).toEqual(["memeしい", "memeshii", "memeshi"]);
    expect(looseLines(["clone", "", "clone"])).toEqual(["clone"]);
    expect(looseLines(["ほんや"])).toContain("honya");
  });

  it("allows one typo from five letters and two from nine", () => {
    expect([4, 5, 8, 9].map(typoBudget)).toEqual([0, 1, 1, 2]);
  });

  it("measures a word against the nearest prefix of a name", () => {
    expect(prefixDistance("shiii", "shii", 1)).toEqual({ d: 1, at: 4 });
    expect(prefixDistance("kikou", "kikuo", 1).d).toBe(1);
    expect(prefixDistance("memeshi", "memeshii", 1)).toEqual({ d: 0, at: 7 });
    expect(prefixDistance("lemon", "melon", 1).d).toBe(2);
    expect(prefixDistance("aaaaa", "b", 1).d).toBe(2);
  });

  it("offers the names a typo away, nearest first", () => {
    const vocab = [...hayWords(["meme shii\nmemeshii\nshine", "toukyou\ntokyo"])];
    expect(standIns("shiii", vocab).map((x) => [x.text, x.d])).toEqual([["shii", 0], ["shiii", 0]]);
    expect(standIns("kikou", ["kikuo", "kiss"]).map((x) => [x.text, x.d])).toEqual([["kikou", 0], ["kikuo", 1]]);
    expect(standIns("meme", vocab)).toEqual([{ text: "meme", d: 0 }]);
    expect(standIns("tookyoo", vocab).find((x) => x.text === "tokyo")?.d).toBe(0);
  });
});
