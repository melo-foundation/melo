import { normText } from "../tag-match";
import { classify, foldKana, kanaRomaji, readsAsRomaji, readsKanji, spelled } from "../songs/match";

export type NameField = "title" | "artist" | "album";
export type NameOrigin = "source" | "youtube" | "ytm" | "mb" | "deezer" | "lastfm" | "file" | "split" | "generated" | "user" | (string & {});
export type NameRole = "original" | "translation" | "sort" | "hint" | "reading" | "romanised" | "";

export interface StoredName {
  field: NameField;
  value: string;
  lang: string;
  origin: NameOrigin;
  role: NameRole;
  copy: string;
  at: number;
}

export type Script = "Latn" | "Kana" | "Hani" | "Hang" | "Cyrl" | "Grek" | "Arab" | "Hebr" | "Thai" | "Deva" | "Zyyy"
  | (string & {});

export function titleRole(origin: NameOrigin, declared: string, original: boolean): NameRole {
  if (original) return "original";
  const youtube = origin === "source" || origin === "youtube" || origin === "ytm";
  return youtube && !!declared && !/^und\b/i.test(declared) ? "translation" : "";
}

const SCRIPT_CODES = ("Latn Hira Kana Hani Hang Cyrl Grek Arab Hebr Thai Deva Adlm Aghb Ahom Armi Armn Avst Bali " +
  "Bamu Bass Batk Beng Bhks Bopo Brah Brai Bugi Buhd Cakm Cans Cari Cham Cher Chrs Copt Cpmn Cprt Diak Dogr Dsrt " +
  "Dupl Egyp Elba Elym Ethi Gara Geor Glag Gong Gonm Goth Gran Gujr Gukh Guru Hano Hatr Hluw Hmng Hmnp Hung Ital " +
  "Java Kali Kawi Khar Khmr Khoj Kits Knda Krai Kthi Lana Laoo Lepc Limb Lina Linb Lisu Lyci Lydi Mahj Maka Mand " +
  "Mani Marc Medf Mend Merc Mero Mlym Modi Mong Mroo Mtei Mult Mymr Nagm Nand Narb Nbat Newa Nkoo Nshu Ogam Olck " +
  "Onao Orkh Orya Osge Osma Ougr Palm Pauc Perm Phag Phli Phlp Phnx Plrd Prti Rjng Rohg Runr Samr Sarb Saur Sgnw " +
  "Shaw Shrd Sidd Sind Sinh Sogd Sogo Sora Soyo Sund Sunu Sylo Syrc Tagb Takr Tale Talu Taml Tang Tavt Tayo Telu " +
  "Tfng Tglg Thaa Tibt Tirh Tnsa Todr Toto Tutg Ugar Vaii Vith Wara Wcho Xpeo Xsux Yezi Yiii Zanb").split(" ");
const SCRIPT_TESTS: Array<[string, RegExp]> = SCRIPT_CODES.flatMap((code) => {
  try {
    return [[code === "Hira" ? "Kana" : code, new RegExp(`^\\p{sc=${code}}$`, "u")] as [string, RegExp]];
  } catch {
    return [];
  }
});
const scriptCache = new Map<string, string>();

function letterScript(ch: string): string {
  let s = scriptCache.get(ch);
  if (s === undefined) {
    s = SCRIPT_TESTS.find(([, re]) => re.test(ch))?.[0] ?? "Zyyy";
    scriptCache.set(ch, s);
  }
  return s;
}

export function scriptOf(text: string): Script {
  const counts = new Map<string, number>();
  for (const ch of text.match(/\p{L}/gu) ?? []) {
    const s = letterScript(ch);
    if (s === "Kana") return "Kana";
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let best = "Zyyy", most = 0;
  for (const [s, n] of counts) if (n > most) [best, most] = [s, n];
  return best;
}

const FROM_SCRIPT: Record<string, string> = {
  Kana: "ja", Hang: "ko", Hani: "zh-Hani", Cyrl: "und-Cyrl", Grek: "el", Arab: "und-Arab", Hebr: "he", Thai: "th",
  Deva: "und-Deva", Latn: "und-Latn", Zyyy: "und",
};

const LANG_SCRIPTS: Record<string, Script[]> = {
  ja: ["Kana", "Hani"], zh: ["Hani"], yue: ["Hani"], ko: ["Hang", "Hani"],
  ru: ["Cyrl"], uk: ["Cyrl"], be: ["Cyrl"], bg: ["Cyrl"], mk: ["Cyrl"], kk: ["Cyrl"], ky: ["Cyrl"], mn: ["Cyrl"],
  sr: ["Cyrl", "Latn"], el: ["Grek"], ar: ["Arab"], fa: ["Arab"], ur: ["Arab"], he: ["Hebr"], yi: ["Hebr"],
  th: ["Thai"], hi: ["Deva"], mr: ["Deva"], ne: ["Deva"],
};

export function declaredScripts(tag: string): Script[] {
  const [lang, sub] = tag.split(/[-_]/);
  if (sub && /^[A-Z][a-z]{3}$/i.test(sub)) {
    const s = sub[0].toUpperCase() + sub.slice(1).toLowerCase();
    return [s === "Hans" || s === "Hant" || s === "Jpan" ? "Hani" : s === "Kore" ? "Hang" : s as Script];
  }
  return LANG_SCRIPTS[lang.toLowerCase()] ?? ["Latn"];
}

export function langOf(text: string, hint: { declared?: string; japanese?: boolean } = {}): string {
  const script = scriptOf(text);
  if (hint.declared && (script === "Zyyy" || declaredScripts(hint.declared).includes(script))) return hint.declared;
  return script === "Hani" && hint.japanese ? "ja" : FROM_SCRIPT[script] ?? `und-${script}`;
}

const SCRIPTS: [RegExp, string][] = [
  [/[\u3040-\u30ff\u31f0-\u31ff]/, "ja"], [/[\uac00-\ud7af\u1100-\u11ff]/, "ko"], [/\p{sc=Han}/u, "zh-TW"],
  [/[ўЎ]/, "be"], [/[іїєґІЇЄҐ]/, "uk"], [/[ђјљњћџЂЈЉЊЋЏ]/, "sr"], [/[\u0400-\u04ff]/, "ru"], [/[\u0600-\u06ff]/, "ar"], [/[\u0590-\u05ff]/, "iw"], [/[\u0370-\u03ff]/, "el"],
  [/[\u0e00-\u0e7f]/, "th"], [/[\u0900-\u097f]/, "hi"],
];

export function scriptLanguage(text: string): string | undefined {
  for (const [re, hl] of SCRIPTS) if (re.test(text || "")) return hl;
  return undefined;
}

const MARKED = /([\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}\p{sc=Arabic}\p{sc=Hebrew}])\p{M}+/gu;
const LETTER_FOLD: Record<string, string> = { ø: "o", ł: "l", đ: "d", ß: "ss", æ: "ae", œ: "oe", ς: "σ" };

export function fold(text: string): string {
  const s = /^[\x00-\x7f]*$/.test(text) ? text.toLowerCase()
    : foldKana(text.normalize("NFKC").toLowerCase().normalize("NFD").replace(MARKED, "$1").normalize("NFC")
      .replace(/[øłđßæœς]/g, (c) => LETTER_FOLD[c]).replace(/[‘’ʼ]/g, "'"));
  return s
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[^\P{P}#']|[\p{Z}\s]/gu, " ")
    .replace(/(?<![\p{L}\p{N}])['#]+(?![\p{L}\p{N}])/gu, " ")
    .replace(/ +/g, " ").trim();
}

const LONG_VOWEL = /([aiueo])\1|ou/g;
export const shortVowels = (s: string): string => s.replace(LONG_VOWEL, (m) => m[0]);

export function searchForms(value: string, lang: string): string[] {
  const f = fold(value);
  const other = /^ja-Latn$/i.test(lang) ? shortVowels(f)
    : /^zh-Latn-pinyin$/i.test(lang) ? f.replace(/ /g, "") : f;
  return other === f ? [f] : [f, other];
}

export interface SplitName { value: string; lang: string; reading: boolean }

const PINYIN: Record<string, string> = {
  "": "a ai an ang ao e ei en eng er o ou",
  b: "a ai an ang ao ei en eng i ian iao ie in ing o u", p: "a ai an ang ao ei en eng i ian iao ie in ing o ou u",
  m: "a ai an ang ao e ei en eng i ian iao ie in ing iu o ou u", f: "a an ang ei en eng iao o ou u",
  d: "a ai an ang ao e ei en eng i ia ian iao ie ing iu ong ou u uan ui un uo",
  t: "a ai an ang ao e eng i ian iao ie ing ong ou u uan ui un uo",
  n: "a ai an ang ao e ei en eng i ian iang iao ie in ing iu ong ou u uan uo v ve",
  l: "a ai an ang ao e ei eng i ia ian iang iao ie in ing iu o ong ou u uan un uo v ve",
  g: "a ai an ang ao e ei en eng ong ou u ua uai uan uang ui un uo",
  k: "a ai an ang ao e ei en eng ong ou u ua uai uan uang ui un uo",
  h: "a ai an ang ao e ei en eng ong ou u ua uai uan uang ui un uo",
  j: "i ia ian iang iao ie in ing iong iu u uan ue un", q: "i ia ian iang iao ie in ing iong iu u uan ue un",
  x: "i ia ian iang iao ie in ing iong iu u uan ue un",
  zh: "a ai an ang ao e ei en eng i ong ou u ua uai uan uang ui un uo",
  ch: "a ai an ang ao e en eng i ong ou u ua uai uan uang ui un uo",
  sh: "a ai an ang ao e ei en eng i ou u ua uai uan uang ui un uo",
  r: "an ang ao e en eng i ong ou u ua uan ui un uo",
  z: "a ai an ang ao e ei en eng i ong ou u uan ui un uo", c: "a ai an ang ao e en eng i ong ou u uan ui un uo",
  s: "a ai an ang ao e en eng i ong ou u uan ui un uo",
  y: "a an ang ao e i in ing o ong ou u uan ue un", w: "a ai an ang ei en eng o u",
};
const PINYIN_SYLLABLES = new Set(Object.entries(PINYIN).flatMap(([i, fs]) => fs.split(" ").map((f) => i + f)));

function readsAsPinyin(han: string, latin: string): boolean {
  const words = latin.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ü/g, "v").split(/[\s'-]+/)
    .filter(Boolean);
  const chars = han.match(/\p{sc=Han}/gu) ?? [];
  return words.length === chars.length && chars.length === [...han.replace(/\s/g, "")].length
    && words.every((w) => PINYIN_SYLLABLES.has(w));
}

const SPLITS: Array<[RegExp, boolean]> = [
  [/^\s*([^()（）]+?)\s*[(（]([^()（）]+)[)）]\s*$/, true],
  [/^\s*(.*?\S)\s+[-–—－‐](\S.*?)[-–—－‐]\s*$/, true],
  [/^\s*(.*?\S)\s+[-–—]\s+(.+?)\s*$/, false],
  [/^\s*(.*?\S)\s*[/／]\s*(.+?)\s*$/, false],
];

export function splitTwoScripts(text: string): SplitName[] {
  for (const [re, bracket] of SPLITS) {
    const m = re.exec(text);
    if (!m) continue;
    const [a, b] = [m[1].trim(), m[2].trim()];
    const [sa, sb] = [scriptOf(a), scriptOf(b)];
    const latinFirst = sa === "Latn";
    const [latin, other, so] = latinFirst ? [a, b, sb] : [b, a, sa];
    if ((sa === "Latn") === (sb === "Latn") || so === "Zyyy") continue;
    if (classify(a, "").kind !== "unknown" || classify(b, "").kind !== "unknown") continue;
    const pinyin = so === "Hani" && readsAsPinyin(other, latin);
    const japanese = !pinyin && (so === "Kana" || so === "Hani");
    const nl = normText(latin), no = normText(other);
    const romaji = japanese && (/\p{sc=Han}/u.test(other) ? readsKanji(no, nl) : readsAsRomaji(nl));
    const reading = pinyin || romaji || (so === "Kana" && spelled(other, latin));
    if (!bracket && !reading) continue;
    const latinLang = pinyin ? "zh-Latn-pinyin" : romaji ? "ja-Latn" : langOf(latin);
    const latinName = { value: latin, lang: latinLang, reading };
    const otherName = { value: other, lang: langOf(other, { japanese: romaji }), reading: false };
    return latinFirst ? [latinName, otherName] : [otherName, latinName];
  }
  return [];
}

const romajiSound = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]/g, "")
  .replace(/tch/g, "ch").replace(/([^aeiou])\1+/g, "$1").replace(/m(?=[bp])/g, "n")
  .replace(/ou|oo/g, "o").replace(/uu/g, "u").replace(/ii/g, "i").replace(/aa/g, "a").replace(/ee|ei/g, "e");

const READ_RUNS = /([\p{sc=Hiragana}\p{sc=Katakana}ー]+)|(\p{sc=Han}+)|([a-zA-Z]+)/gu;

export function readsAsName(name: string, latin: string): boolean {
  if (scriptOf(latin) !== "Latn" || !/[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(name)) return false;
  if (!/[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(name) && readsAsPinyin(name, latin)) return true;
  const han = /\p{sc=Han}/u.test(name);
  if (han && !readsAsRomaji(normText(latin))) return false;
  let pattern = "";
  for (const [, kana, kanji, letters] of name.matchAll(READ_RUNS)) {
    if (kana) pattern += romajiSound(kanaRomaji(kana));
    else if (kanji) pattern += `[a-z]{${[...kanji].length},${8 * [...kanji].length}}`;
    else pattern += romajiSound(letters);
  }
  return !!pattern && new RegExp(`^${pattern}$`).test(romajiSound(latin));
}

export function spellsKana(reading: string, name: string): boolean {
  const kana = [...fold(name).replace(/[^\p{sc=Hiragana}]/gu, "")];
  let i = 0;
  for (const ch of fold(reading)) if (ch === kana[i]) i++;
  return i === kana.length;
}

export type NameKind = "original" | "translation" | "romanization" | "";

export function kindOf(n: Pick<StoredName, "field" | "value" | "role" | "origin">, all: Array<Pick<StoredName, "field" | "value" | "role">>): NameKind {
  if (n.role === "original") return "original";
  if (n.role === "translation") return "translation";
  if (n.role === "romanised") return "romanization";
  if (n.role !== "" || scriptOf(n.value) !== "Latn") return n.role === "" && scriptOf(n.value) !== "Latn" ? "original" : "";
  if (n.origin === "generated") return "romanization";
  const originals = all.filter((x) => x.field === n.field && x.value !== n.value && scriptOf(x.value) !== "Latn" && scriptOf(x.value) !== "Zyyy");
  if (!originals.length) return "";
  const latin = n.value.toLowerCase();
  return originals.some((o) => {
    const s = scriptOf(o.value);
    return s === "Hani" ? readsAsPinyin(o.value, n.value) || readsAsRomaji(latin)
      : s === "Kana" ? readsAsRomaji(latin) || spelled(o.value, latin) : false;
  }) ? "romanization" : "translation";
}

export function albumOwner(album: string | undefined, artist: string | undefined): string {
  const a = fold(album ?? "");
  return a ? `album:n:${a}|${fold(artist ?? "")}` : "";
}
