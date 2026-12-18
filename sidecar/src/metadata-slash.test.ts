import { describe, expect, it } from "vitest";
import { isVoiceSynth, suggestMetadata } from "./metadata-heuristic";
import { cleanTitle } from "./names/uploaded";

const read = (title: string, channel: string, uploader = "") => {
  const g = suggestMetadata(title, channel, uploader);
  return [g.cleanTitle, g.artist];
};

describe("slash uploads", () => {
  it("a title before its singers is the title, and the uploader the artist", () => {
    expect(read("クローンクローン / GUMI, 鏡音リン", "Atena")).toEqual(["クローンクローン", "Atena"]);
    expect(read("Clone Clone / GUMI, Kagamine Rin", "Atena")).toEqual(["Clone Clone", "Atena"]);
    expect(read("スプリットダンス / 初音ミク・重音テト", "えいぷ")).toEqual(["スプリットダンス", "えいぷ"]);
    expect(read("踊っチャイナ / 初音ミク, 重音テトSV", "Atena")).toEqual(["踊っチャイナ", "Atena"]);
    expect(read("ノウナイディスコ / IA [CeVIO AI]", "r-906")).toEqual(["ノウナイディスコ", "r-906"]);
    expect(read("潜熱、この呼吸が止まるまでの余白 / ナースロボ＿タイプT", "inumanju")[0]).toBe("潜熱、この呼吸が止まるまでの余白");
    expect(read("うつつと空の放送 ／ ナースロボ＿タイプT", "凍傷のエト")[0]).toBe("うつつと空の放送");
  });

  it("a featuring or vocal credit after the slash is the credit", () => {
    expect(read("君みたいになりたい / モ葛 feat.可不", "mokuz")).toEqual(["君みたいになりたい", "mokuz"]);
    expect(read("洄游してる / 歌愛ユキfeat.ワカナ", "sato noco")[0]).toBe("洄游してる");
    expect(read("白日夢 / Islet feat.倚水", "tayori")[0]).toBe("白日夢");
    expect(read("幸福刑 / 25時、ナイトコードで。 × MEIKO", "プロジェクトセカイ")[0]).toBe("幸福刑");
  });

  it("a credit's bracketed translation stays with the title", () => {
    expect(read("チープなプロパティ／重音テト（Cheap Properties / Kasane Teto）", "フロクロ")[0]).toBe("チープなプロパティ (Cheap Properties)");
    expect(read("熱異常 / いよわ feat.足立レイ（Heat abnormal / Iyowa feat.Adachi Rei）", "いよわ/ iyowa")[0]).toBe("熱異常 (Heat abnormal)");
  });

  it("Artist / Title by that artist stays the right way round", () => {
    expect(read("YOASOBI / 夜に駆ける", "YOASOBI")).toEqual(["夜に駆ける", "YOASOBI"]);
    expect(read("Daft Punk / One More Time", "Daft Punk")).toEqual(["One More Time", "Daft Punk"]);
    expect(read("YOASOBI / Racing Into The Night", "Ayase / YOASOBI")).toEqual(["Racing Into The Night", "YOASOBI"]);
    expect(read("GUMI, 鏡音リン / クローンクローン", "Atena")).toEqual(["クローンクローン", "Atena"]);
    expect(read("夜に駆ける / YOASOBI", "YOASOBI")).toEqual(["夜に駆ける", "YOASOBI"]);
  });

  it("a side named after the uploader is read as the uploader, emoji and width aside", () => {
    expect(read("ビジネスバタ / ゆーり", "ゆーり🍎🐥")[0]).toBe("ビジネスバタ");
    expect(read("mosi mosi? / saba cover", "saba")[0]).toBe("mosi mosi?");
  });

  it("with no side crediting anyone the text stands whole", () => {
    const whole = (title: string, channel: string) => suggestMetadata(title, channel).cleanTitle ?? title;
    expect(whole("青に響いて / 天馬手毬", "もくろ")).toBe("青に響いて / 天馬手毬");
    expect(whole("Some Song / Another Name", "Reuploads")).toBe("Some Song / Another Name");
    expect(whole("炉心融解 feat.鏡音リン / Meltdown feat.Kagamine Rin", "iroha(sasaki)")).toBe("炉心融解 feat.鏡音リン / Meltdown feat.Kagamine Rin");
    expect(whole("幾望の月 feat. 結月ゆかり / Kibou no tsuki", "なきゃむりゃ")).toBe("幾望の月 feat. 結月ゆかり / Kibou no tsuki");
    expect(read("[MV] 青に響いて / 天馬手毬", "もくろ")).toEqual(["青に響いて / 天馬手毬", "もくろ"]);
    expect(cleanTitle("青に響いて / 天馬手毬", "もくろ", "もくろ")).toBeUndefined();
  });

  it("a bare slash splits only before singers or the uploader", () => {
    expect(read("memeしい/重音テト", "Aoris")).toEqual(["memeしい", "Aoris"]);
    expect(read("置き論破/音街ウナSV・重音テトSV", "ぱりぱりさらうどん")[0]).toBe("置き論破");
    expect(read("ディペンダンサー/青栗鼠 (feat.足立レイ・唄音ウタ)", "青栗鼠")[0]).toBe("ディペンダンサー");
    expect(read("AC/DC", "AC/DC").at(0) ?? "AC/DC").toBe("AC/DC");
    expect(read("rollback/Q", "ariiol").at(0) ?? "rollback/Q").toBe("rollback/Q");
  });

  it("Title / singers - uploader reads its title from the left", () => {
    expect(read("おくすり飲んで寝よう / 初音ミク - もちうつね", "mochiutsune", "もちうつね")[0]).toBe("おくすり飲んで寝よう");
    expect(read("天国までおいで / 初音ミク - Aliey:S", "Aliey:S")[0]).toBe("天国までおいで");
  });

  it("dash uploads keep their reading", () => {
    expect(read("全部夢だった！ - 重音テトSV", "黒うさぎ")).toEqual(["全部夢だった！", "黒うさぎ"]);
    expect(read("Kikuo - イイコと妖狐", "RANDOM MANIAC")).toEqual(["イイコと妖狐", "Kikuo"]);
    expect(read("フォニイ / phony - kafu [オリジナル]", "ツミキ / NOMELON NOLEMON")[0]).toBe("フォニイ / phony");
    expect(read("Anamanaguchi - Miku", "Anamanaguchi")).toEqual(["Miku", "Anamanaguchi"]);
    expect(read("Anamanaguchi - Flower", "Anamanaguchi")).toEqual(["Flower", "Anamanaguchi"]);
  });

  it("a title before its uploader and an English title is the title", () => {
    const raw = "色恋沙汰は全て作図で解決可能であることの証明 - 家の裏でマンボウが死んでるP / Proof Geometric Construction Can Solve All Love Affairs";
    expect(read(raw, "manbo-p", "家の裏でマンボウが死んでるP / manbo-p"))
      .toEqual(["色恋沙汰は全て作図で解決可能であることの証明", "家の裏でマンボウが死んでるP"]);
    expect(cleanTitle(raw, "家の裏でマンボウが死んでるP / manbo-p", "manbo-p")).toBe("色恋沙汰は全て作図で解決可能であることの証明");
  });

  it("the uploader's title the names queue stores keeps the song's title", () => {
    expect(cleanTitle("クローンクローン / GUMI, 鏡音リン", "Atena", "Atena")).toBe("クローンクローン");
    expect(cleanTitle("夜に駆ける (Yoru ni Kakeru) / YOASOBI", "YOASOBI", "YOASOBI")).toBe("夜に駆ける (Yoru ni Kakeru)");
  });

  it("voice synths are known with their version or engine", () => {
    for (const n of ["初音ミク", "鏡音リン", "GUMI", "重音テトSV", "Kasane Teto", "IA [CeVIO AI]", "ナースロボ＿タイプT", "可不"])
      expect(isVoiceSynth(n)).toBe(true);
    for (const n of ["初音ミクの消失", "Atena", "YOASOBI", "クローンクローン"]) expect(isVoiceSynth(n)).toBe(false);
  });
});

describe("an uploader named by its channel without the channel words", () => {
  it("credits the side its channel is named for", () => {
    expect(read("人生マタタビ / ちくわ", "ちくわちゃんねる")).toEqual(["人生マタタビ", "ちくわちゃんねる"]);
    expect(read("ちくわ / 人生マタタビ", "ちくわちゃんねる")).toEqual(["人生マタタビ", "ちくわ"]);
    expect(read("Song / Ado", "Ado Official Channel")).toEqual(["Song", "Ado Official Channel"]);
  });

  it("is never a name the channel only starts with", () => {
    expect(read("人生マタタビ / ちくわぶ", "ちくわちゃんねる")[0]).toBeUndefined();
    expect(read("Song / Ri", "Rich")[0]).toBeUndefined();
  });
});

describe("quoted titles", () => {
  it("the quoted part is the title when the rest is the uploader or a video tag", () => {
    expect(read("Ado「うっせぇわ」", "Ado")).toEqual(["うっせぇわ", "Ado"]);
    expect(read("YOASOBI「夜に駆ける」 Official Music Video", "Ayase / YOASOBI")).toEqual(["夜に駆ける", "YOASOBI"]);
    expect(read("「うっせぇわ」MV", "Ado")).toEqual(["うっせぇわ", "Ado"]);
    expect(read("【MV】Ado『唱』", "Ado")).toEqual(["唱", "Ado"]);
  });

  it("stay whole when the rest names someone else or says more", () => {
    expect(read("岡崎体育『うっせぇわ』", "Ado")[0]).not.toBe("うっせぇわ");
    expect(read("Ado「うっせぇわ」歌ってみた by 誰か", "誰か")[0]).not.toBe("うっせぇわ");
  });
});

describe("video tags in brackets", () => {
  it("are stripped before the artist is read, and never become one", () => {
    const cases: Array<[string, string]> = [
      ["Backyard | バックヤード / Wisteria [Original Video]", "wisteriairoha"],
      ["succducc - me & u (Original Video)", "succducc"],
      ["Ado - うっせぇわ [Official Video]", "Ado"],
      ["【Lyric Video】 Song", "Uploader"],
      ["[MV] Song", "Uploader"],
      ["Song (Official Audio)", "Uploader"],
      ["Song [Official Visualizer]", "Uploader"],
      ["Song 【Original MV】", "Uploader"],
    ];
    for (const [title, channel] of cases) {
      const [t, a] = read(title, channel);
      expect(a, title).not.toMatch(/video|audio|\bmv\b|visuali[sz]er/i);
      expect(t, title).not.toMatch(/video|audio|\bmv\b|visuali[sz]er/i);
    }
    expect(read("Backyard | バックヤード / Wisteria [Original Video]", "wisteriairoha")[1]).toBe("wisteriairoha");
    expect(read("succducc - me & u (Original Video)", "succducc")).toEqual(["me & u", "succducc"]);
  });

  it("a bracket naming a band is still its artist", () => {
    expect(read("[IOSYS] Song Title", "Uploader")).toEqual(["Song Title", "IOSYS"]);
  });
});
