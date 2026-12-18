import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scriptOf, langOf, fold, searchForms, splitTwoScripts, kindOf, type StoredName } from "./model";

describe("names model", () => {
  it("script and language from the text", () => {
    expect(langOf("うっせぇわ")).toBe("ja");
    expect(langOf("米津玄師")).toBe("zh-Hani");
    expect(langOf("米津玄師", { japanese: true })).toBe("ja");
    expect(langOf("아이유")).toBe("ko");
    expect(langOf("Земфира")).toBe("und-Cyrl");
    expect(langOf("Βαγγέλης")).toBe("el");
    expect(langOf("Lemon")).toBe("und-Latn");
    expect(langOf("舞台性ナニカ", { declared: "en" })).toBe("ja");
    expect(langOf("Histrionic", { declared: "en" })).toBe("en");
    expect(scriptOf("舞台性ナニカ")).toBe("Kana");
    expect(scriptOf("米津玄師")).toBe("Hani");
    expect(scriptOf("1999")).toBe("Zyyy");
  });

  it("folding finds the same text", () => {
    expect(fold("ＬＥＭＯＮ")).toBe(fold("lemon"));
    expect(fold("Beyoncé")).toBe(fold("beyonce"));
    expect(fold("ウッセェワ")).toBe(fold("うっせぇわ"));
    expect(fold("Ｚемфира")).toBe(fold("zемфира"));
    expect(fold("が")).toBe("が");
    expect(fold("가")).toBe("가");
    expect(fold("Ἀθήνα")).toBe("αθηνα");
    expect(fold("  Lemon  -  Live!! ")).toBe("lemon live");
    expect(fold("ラーメン")).toBe("らーめん");
  });

  it("two-script titles split", () => {
    const parts = (t: string) => splitTwoScripts(t).map((p) => [p.value, p.lang, p.reading]);
    expect(parts("Kenshi Yonezu (米津玄師)")).toEqual([["Kenshi Yonezu", "ja-Latn", true], ["米津玄師", "ja", false]]);
    expect(parts("怪物 (Monster)")).toEqual([["怪物", "zh-Hani", false], ["Monster", "und-Latn", false]]);
    expect(parts("うっせぇわ - Usseewa")).toEqual([["うっせぇわ", "ja", false], ["Usseewa", "ja-Latn", true]]);
    expect(parts("아이유 (IU)")).toEqual([["아이유", "ko", false], ["IU", "und-Latn", false]]);
    expect(parts("Земфира (Zemfira)")).toEqual([["Земфира", "und-Cyrl", false], ["Zemfira", "und-Latn", false]]);
    expect(parts("我愛你-上海蟹- (Wo Ai Ni -Shanghai Crab-)"))
      .toEqual([["我愛你-上海蟹-", "zh-Hani", false], ["Wo Ai Ni -Shanghai Crab-", "und-Latn", false]]);
    expect(parts("Song (Live)")).toEqual([]);
    expect(parts("曲名 (2019)")).toEqual([]);
    expect(parts("曲名 (Official Video)")).toEqual([]);
    expect(parts("曲名 (Live)")).toEqual([]);
    expect(parts("Song")).toEqual([]);
  });

  it("the other separators split", () => {
    expect(splitTwoScripts("夜に駆ける -Yoru ni Kakeru-").map((p) => p.lang)).toEqual(["ja", "ja-Latn"]);
    expect(splitTwoScripts("アイドル／Idol").map((p) => [p.value, p.reading])).toEqual([["アイドル", false], ["Idol", true]]);
  });

  it("pinyin is not romaji", () => {
    const parts = (t: string) => splitTwoScripts(t).map((p) => [p.value, p.lang, p.reading]);
    expect(parts("\u6211\u611b\u4f60 (Wo Ai Ni)")).toEqual([["\u6211\u611b\u4f60", "zh-Hani", false], ["Wo Ai Ni", "zh-Latn-pinyin", true]]);
    expect(parts("\u4f60\u597d (Ni Hao)")).toEqual([["\u4f60\u597d", "zh-Hani", false], ["Ni Hao", "zh-Latn-pinyin", true]]);
    expect(parts("\u4f60\u597d (N\u01d0 H\u01ceo)")[1]).toEqual(["N\u01d0 H\u01ceo", "zh-Latn-pinyin", true]);
    expect(parts("Kenshi Yonezu (\u7c73\u6d25\u7384\u5e2b)")).toEqual([["Kenshi Yonezu", "ja-Latn", true], ["\u7c73\u6d25\u7384\u5e2b", "ja", false]]);
  });

  it("a bare dash or slash splits only a reading", () => {
    expect(splitTwoScripts("Kikuo - \u821e\u53f0\u6027\u30ca\u30cb\u30ab")).toEqual([]);
    expect(splitTwoScripts("YOASOBI - \u7fa4\u9752")).toEqual([]);
    expect(splitTwoScripts("Lemon / \u7c73\u6d25\u7384\u5e2b")).toEqual([]);
    expect(splitTwoScripts("\u3046\u3063\u305b\u3047\u308f - Usseewa")).toHaveLength(2);
    expect(splitTwoScripts("\u30a2\u30a4\u30c9\u30eb\uff0fIdol")).toHaveLength(2);
  });

  it("every script is told apart", () => {
    expect(scriptOf("\u0ba4\u0bae\u0bbf\u0bb4\u0bcd")).toBe("Taml");
    expect(langOf("\u0ba4\u0bae\u0bbf\u0bb4\u0bcd")).toBe("und-Taml");
    expect(langOf("\u0ba4\u0bae\u0bbf\u0bb4\u0bcd", { declared: "en" })).toBe("und-Taml");
    expect(langOf("\u10e5\u10d0\u10e0\u10d7\u10e3\u10da\u10d8")).toBe("und-Geor");
    expect(scriptOf("\u2014 123 \u2014")).toBe("Zyyy");
  });

  it("declared tags with a script or on Han", () => {
    expect(langOf("\u7c73\u6d25\u7384\u5e2b", { declared: "zh-Hant" })).toBe("zh-Hant");
    expect(langOf("Lemon", { declared: "zh-Hant" })).toBe("und-Latn");
    expect(langOf("Zemfira", { declared: "sr-Latn" })).toBe("sr-Latn");
    expect(langOf("\u7c73\u6d25\u7384\u5e2b", { declared: "ko" })).toBe("ko");
  });

  it("folding reads letters as they are searched", () => {
    expect(fold("Røyksopp")).toBe("royksopp");
    expect(fold("Łódź")).toBe("lodz");
    expect(fold("Đorđe")).toBe("dorde");
    expect(fold("Straße")).toBe("strasse");
    expect(fold("Æther Œuvre")).toBe("aether oeuvre");
    expect(fold("\u03a3\u03af\u03c3\u03c5\u03c6\u03bf\u03c2")).toBe(fold("\u03c3\u03b9\u03c3\u03c5\u03c6\u03bf\u03c3"));
    expect(fold("\u0645\u064f\u062d\u064e\u0645\u064e\u0651\u062f")).toBe("\u0645\u062d\u0645\u062f");
    expect(fold("\u05e9\u05b8\u05c1\u05dc\u05d5\u05b9\u05dd")).toBe("\u05e9\u05dc\u05d5\u05dd");
    expect(fold("\u0928\u092e\u0938\u094d\u0924\u0947")).toBe("\u0928\u092e\u0938\u094d\u0924\u0947");
    expect(fold("\u0e20\u0e32\u0e29\u0e32\u0e44\u0e17\u0e22")).toBe("\u0e20\u0e32\u0e29\u0e32\u0e44\u0e17\u0e22");
  });

  it("folding matches the shared table", () => {
    const rows = JSON.parse(readFileSync(join(__dirname, "..", "..", "test-fixtures", "names", "fold.json"), "utf-8")) as [string, string][];
    expect(rows.length).toBeGreaterThan(30);
    for (const [text, want] of rows) expect([text, fold(text)]).toEqual([text, want]);
  });

  it("folding keeps # and apostrophes in words", () => {
    expect(fold("#1 Fan")).toBe("#1 fan");
    expect(fold("Don't Stop")).toBe("don't stop");
    expect(fold("Don’t Stop")).toBe("don't stop");
    expect(fold("Rock 'n' Roll")).toBe("rock 'n' roll");
    expect(fold("A ' # B")).toBe("a b");
  });

  it("search forms: romaji long vowels shortened, pinyin joined, others as folded", () => {
    expect(searchForms("Toukyou", "ja-Latn")).toEqual(["toukyou", "tokyo"]);
    expect(searchForms("Ii", "ja-Latn")).toEqual(["ii", "i"]);
    expect(searchForms("Kanden", "ja-Latn")).toEqual(["kanden"]);
    expect(searchForms("Wo Ai Ni", "zh-Latn-pinyin")).toEqual(["wo ai ni", "woaini"]);
    expect(searchForms("Wo Ai Ni", "en")).toEqual(["wo ai ni"]);
    expect(searchForms("Toukyou", "und-Latn")).toEqual(["toukyou"]);
    expect(searchForms("Saranghae Yo", "ko-Latn")).toEqual(["saranghae yo"]);
  });
});

describe("a name's kind", () => {
  const n = (value: string, role: StoredName["role"] = "", origin: StoredName["origin"] = "mb") =>
    ({ field: "title" as const, value, role, origin });
  const all = [n("夜に駆ける", "original"), n("Yoru ni Kakeru"), n("Racing into the Night"), n("你好", "original")];
  it("a Latin alias of a Japanese title that reads as its romaji is its romanization; one that does not, a translation", () => {
    expect(kindOf(n("Yoru ni Kakeru"), all)).toBe("romanization");
    expect(kindOf(n("Racing into the Night"), all)).toBe("translation");
    expect(kindOf(n("夜に駆ける", "original"), all)).toBe("original");
    expect(kindOf(n("Yoru ni Kakeru", "", "generated"), all)).toBe("romanization");
    expect(kindOf(n("Song"), [n("Song")])).toBe("");
  });
});

describe("the language a script points at", () => {
  it("covers every Han block, and reads Cyrillic by the letters only some languages have", async () => {
    const { scriptLanguage } = await import("./model");
    expect(scriptLanguage("\u{20000}")).toBe("zh-TW");
    expect(scriptLanguage("Щедрик")).toBe("ru");
    expect(scriptLanguage("Ще не вмерла України")).toBe("uk");
    expect(scriptLanguage("Купалінка, ўсё")).toBe("be");
    expect(scriptLanguage("Ђурђевдан је")).toBe("sr");
  });
});
