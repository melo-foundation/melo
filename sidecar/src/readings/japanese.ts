import { toRomaji } from "wanakana";
import type { Reading } from "./other";

import { tidyLatin } from "./tidy";

export interface JaToken { surface: string; pos: string; detail: string; reading: string }

const HAN = /\p{sc=Han}/u;
const KANA_ONLY = /^[\p{sc=Hiragana}\p{sc=Katakana}\u30fc]+$/u;
const SMALL_KANA = /^[ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶ]/u;
const KANA_DOTTED =/^[\p{sc=Hiragana}\p{sc=Katakana}\u30fc\u30fb]+$/u;
const SPACES = /([\x20\t\n\x0b\u00d0]+)/;

export function runsOf(text: string): { runs: string[]; join(read: JaToken[][]): JaToken[] } {
  const parts = text.split(SPACES).filter(Boolean);
  const runs = parts.filter((p) => !SPACES.test(p));
  return {
    runs,
    join(read) {
      let i = 0;
      return parts.flatMap((p) => SPACES.test(p) ? [{ surface: p, pos: "記号", detail: "空白", reading: "" }] : read[i++] ?? []);
    },
  };
}

const hiragana = (s: string) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const katakana = (s: string) => s.replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
const KANA_PAIRS: Record<string, string> = {
  ゔぁ: "va", ゔぃ: "vi", ゔぇ: "ve", ゔぉ: "vo", ゔゅ: "vyu", てぃ: "ti", でぃ: "di", とぅ: "tu", どぅ: "du", てゅ: "tyu",
  でゅ: "dyu", ふぁ: "fa", ふぃ: "fi", ふぇ: "fe", ふぉ: "fo", うぃ: "wi", うぇ: "we", うぉ: "wo", いぇ: "ye", つぁ: "tsa",
  つぃ: "tsi", つぇ: "tse", つぉ: "tso", くぁ: "kwa", ぐぁ: "gwa", ゎ: "wa",
};
const romaji = (kana: string) => toRomaji(katakana(kana), { customRomajiMapping: KANA_PAIRS });
const PARTICLE: Record<string, string> = { は: "wa", へ: "e", を: "o" };
const PUNCT: Record<string, string> = {
  "、": ",", "。": ".", "・": " ", "「": "\"", "」": "\"", "『": "\"", "』": "\"", "【": "[", "】": "]", "〜": "~",
};
const OPENING = /^[(["]$/;
const CLOSING = new Set(["」", "』", "】", "）", ")", "]", "〉", "》"]);
const cap = (s: string) => s.replace(/^([^\p{L}\p{N}]*)([a-z])/u, (_, p, c) => p + c.toUpperCase());

interface Word { text: string; kana: string; particle: boolean }
const spelled = (w: Word) => w.text + (w.kana ? romaji(w.kana) : "");
const CONJUGATES = new Set(["動詞", "形容詞", "助動詞"]);

function dotted(t: JaToken): JaToken[] {
  const s = t.surface;
  if (t.reading || !s.includes("\u30fb") || !KANA_DOTTED.test(s)) return [t];
  return s.split(/(\u30fb+)/).filter(Boolean)
    .map((part) => part[0] === "\u30fb" ? { ...t, surface: part, reading: "", pos: "記号" } : { ...t, surface: part });
}

export function readJapanese(tokens: JaToken[]): Reading | null {
  const words: Word[] = [];
  let kana = "", glue = false, spaced = true, open = "", before = "";
  const add = (part: { text?: string; kana?: string }, particle: boolean, join: boolean) => {
    const last = words[words.length - 1];
    if ((join || glue) && last) {
      if (part.text !== undefined) { last.text = spelled(last) + part.text; last.kana = ""; }
      else last.kana += part.kana;
    } else words.push({ text: open + (part.text ?? ""), kana: part.kana ?? "", particle });
    glue = false; open = ""; spaced = false;
  };
  for (const t of tokens.flatMap(dotted)) {
    const s = t.surface;
    if (!s.trim()) { kana += s; glue = false; spaced = true; before = ""; continue; }
    const reading = t.reading || (KANA_ONLY.test(s) ? s : undefined);
    if (!reading && HAN.test(s)) return null;
    kana += reading ? hiragana(reading) : s;
    const pos = t.pos, detail = t.detail;
    if (!reading || (pos === "記号" && !KANA_ONLY.test(s))) {
      const p = PUNCT[s] ?? s.normalize("NFKC");
      if (!p.trim()) { glue = false; spaced = true; }
      else if (pos === "記号") OPENING.test(p) && !CLOSING.has(s) && detail !== "括弧閉" ? open += p : add({ text: p }, false, true);
      else add({ text: p }, false, /^\d+$/.test(p) && !spaced);
      before = pos;
      continue;
    }
    if (/^\u30fc+$/.test(s)) { add({ kana: reading }, false, true); continue; }
    if (SMALL_KANA.test(s) && words.length && !spaced) { add({ kana: reading }, false, true); before = pos; continue; }
    if (pos === "記号") { add({ kana: reading }, true, false); before = pos; continue; }
    const auxiliary = pos === "助動詞" && !CONJUGATES.has(before);
    const particle = (pos === "助詞" && detail !== "接続助詞") || auxiliary;
    const joins = !particle && (pos === "助動詞" || detail === "接尾" || detail === "接続助詞"
      || (pos === "動詞" && detail === "非自立"));
    if (particle && PARTICLE[s]) add({ text: PARTICLE[s] }, true, false);
    else add({ kana: reading }, particle, joins);
    if (pos === "接頭詞") glue = true;
    before = pos;
  }
  const latin = tidyLatin(words.map((w, i) => (w.particle && i > 0 ? spelled(w) : cap(spelled(w)))).join(" "));
  return latin ? { kana, latin } : null;
}
