import { describe, expect, it } from "vitest";
import { readJapanese, type JaToken } from "./japanese";
import { readChinese } from "./other";
import { tidyLatin } from "./tidy";

const tok = (surface: string, pos = "名詞", reading?: string, detail = ""): JaToken => ({ surface, pos, detail, ...(reading ? { reading } : {}) }) as JaToken;

describe("a reading's Latin letters", () => {
  it("have no space inside brackets or before punctuation, and keep feat. as written", () => {
    expect(tidyLatin("Nyanyanyachunya ( Feat . Kotoha )")).toBe("Nyanyanyachunya (feat. Kotoha)");
    expect(tidyLatin("Yoru Ni Kakeru 【 Mv 】 , Ok ! Why ? A : B ; C")).toBe("Yoru Ni Kakeru 【Mv】, Ok! Why? A: B; C")
    expect(tidyLatin("A [ B ] { C } 「 D 」 『 E 』")).toBe("A [B] {C} 「D」 『E』");
    expect(tidyLatin("Ft . X")).toBe("ft. X");
    expect(tidyLatin("Suteeji ！ Feat ． X ， Y ： Z ； W ？")).toBe("Suteeji！ feat． X， Y： Z； W？");
    expect(tidyLatin("A （ B ） 「 C 」 『 D 』 【 E 】 〈 F 〉 《 G 》 ［ H ］ ｛ I ｝")).toBe("A （B） 「C」 『D』 【E】 〈F〉 《G》 ［H］ ｛I｝");
  });

  it("a Japanese title with feat. in brackets reads without stray spaces", () => {
    const tokens = [tok("ニャニャニャチュニャ", "名詞", "ニャニャニャチュニャ"), tok(" ", "記号"), tok("(", "記号", undefined, "括弧開"),
                    tok("feat", "名詞"), tok(".", "記号"), tok(" ", "記号"), tok("Kotoha", "名詞"), tok(")", "記号", undefined, "括弧閉")];
    expect(readJapanese(tokens)?.latin).toBe("Nyanyanyachunya (feat. Kotoha)");
  });

  it("a Chinese title with brackets and punctuation reads without stray spaces", () => {
    expect(readChinese("你好（feat. 李白）！")?.latin).toBe("Ni Hao（feat. Li Bai）！");
    expect(readChinese("你好 ( feat . 李白 ) !")?.latin).toBe("Ni Hao (feat. Li Bai)!");
  });
});

describe("Korean", () => {
  it("reads by Revised Romanization, its sound changes applied", async () => {
    const { readOther } = await import("./other");
    expect(readOther("백마")?.latin).toBe("Baengma");
    expect(readOther("신라")?.latin).toBe("Silla");
    expect(readOther("국민 노래")?.latin).toBe("Gungmin Norae");
    expect(readOther("IU (아이유)")?.latin).toBe("IU (Aiyu)");
    expect(readOther("별로")?.latin).toBe("Byeollo");
  });
});

describe("small kana", () => {
  it("a word MeCab starts on a small kana spells on with the word before", () => {
    expect(readJapanese([tok("うっせ", "動詞", "ウッセ", "自立"), tok("ぇわ", "名詞", undefined, "一般")])?.latin).toBe("Usseewa");
    expect(readJapanese([tok("だ", "助動詞", "ダ"), tok("ぁりんだぁりん", "名詞", undefined, "固有名詞")])?.latin).toBe("Daarindaarin");
    expect(readJapanese([tok("ウ", "感動詞", "ウ"), tok("ォ", "名詞")])?.latin).toBe("Wo");
  });

  it("a small kana after a space starts its own word", () => {
    expect(readJapanese([tok("うっせ", "動詞", "ウッセ", "自立"), tok(" ", "記号", undefined, "空白"), tok("ぇわ", "名詞")])?.latin).toBe("Usse Ewa");
  });

  it("a small tsu doubles the next consonant, and the particle って stays a word", () => {
    expect(readJapanese([tok("やっ", "動詞", "ヤッ", "自立"), tok("ちゃっ", "動詞", "チャッ", "非自立"), tok("た", "助動詞", "タ")])?.latin)
      .toBe("Yatchatta");
    expect(readJapanese([tok("好き", "名詞", "スキ", "形容動詞語幹"), tok("って", "助詞", "ッテ", "格助詞"), tok("言っ", "動詞", "イッ", "自立"),
                         tok("て", "助詞", "テ", "接続助詞")])?.latin).toBe("Suki tte Itte");
  });
});
