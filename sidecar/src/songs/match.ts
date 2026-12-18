import { normText, credits, baseTitle, channelOf, sameArtistByName, artistsToCompare, isLiveTake, LIVE, RENDITION } from "../tag-match";
import { cleanChannelAsArtist, isVoiceSynth, parseTopicChannel } from "../metadata-heuristic";
import type { Aka } from "./model";
import { trustedHow, type StoredKey, type SongKeyKind } from "./keys";
import { judge } from "./judge";

export const LIKELY_LENGTH_S = 3;
export const TITLE_SIMILARITY = 0.9;
export const TITLE_EDITS = 2;
export const MATCH_RULES = 14;
export const MV_EXTRA_S = 60;
const MAX_TITLE_CP = 300;

export interface MatchSide {
  title: string;
  artists?: string[];
  channel?: string;
  duration?: number;
  videoType?: "atv" | "omv" | "ugc";
  artistsMayBeUploaders?: boolean;
  keysByUploader?: boolean;
  mv?: boolean;
  aka?: Aka[];
  album?: string;
  keys: StoredKey[];
  names?: Array<{ title?: string; artists?: string[] }>;
  artistAka?: string[][];
}

export interface MbAlias { name: string; locale?: string; primary: boolean; type?: string; ended: boolean }

export type Recording = MatchSide & {
  mbid?: string;
  disambiguation?: string;
  aliases: MbAlias[];
  credits: Array<{ mbid: string; name: string; credited?: string; sortName?: string; type?: string; country?: string;
                   aliases: MbAlias[] }>;
  workLanguage?: string;
  work?: string;
  videos?: string[];
  artistAliases?: string[][];
};

const RECORDING_ALIASES = 4;
export const recordingAliasTitles = (rec: Pick<Recording, "title" | "aliases">): string[] =>
  [...new Set(rec.aliases.map((a) => a.name).filter((n) => n && n !== rec.title))].slice(0, RECORDING_ALIASES);

export interface Normalized {
  title: string;
  artists: string[];
  aka?: string[];
  akaAll?: string[];
  titles?: string[];
  akaNames?: string[];
  versions: string[];
  edits: string[];
  english?: string;
  uploader?: string[];
  featured?: boolean;
  feats?: string[];
  tails?: string[];
  heads?: string[];
  featEnd?: boolean;
  reading?: Normalized;
  duration?: number;
  omv: boolean;
  mv?: true;
  keys: StoredKey[];
}

export type Verdict = { level: "exact" | "likely" | "none"; why: string; names?: true; offer?: true; held?: true };

const VIDEO_MARK = /[(\[【]\s*(?:official\s+(?:music\s+)?video|music\s+video|official\s+mv|m\/?v|pv)\s*[)\]】]|\bofficial\s+(?:music\s+)?video\b/i;
export const officialVideo = (s: { title?: string; videoType?: string }): boolean =>
  s.videoType === "omv" || (typeof s.title === "string" && VIDEO_MARK.test(s.title));

const MV_TITLE = /(?<![A-Za-z0-9])MV(?![A-Za-z0-9])|\bmusic\s+video\b/i;
export const musicVideoTitle = (title: unknown): boolean => typeof title === "string" && MV_TITLE.test(title);

export type Part =
  | { kind: "feat"; artists: string[] }
  | { kind: "version"; tokens: string[] }
  | { kind: "drop"; noise?: boolean; edits?: string[] }
  | { kind: "unknown" };

const RENDITION_ALL = new RegExp(RENDITION.source, "gi");
const CONFLICT_MORE = /\b(session|demo|a ?cappella|acapella|radio edit|single edit|extended|re ?recorded|s version|mono|stereo|bass ?boost(?:ed)?|tv ?size|inst|orgel|rehearsal|encore|alternate|alt (?:version|ver|take))\b|tvサイズ|現場版|ライヴ/gi;
const TOKEN_ALIAS: Record<string, string> = {
  acapella: "acappella", sversion: "rerecorded", bassboost: "bassboosted", "tvサイズ": "tvsize", inst: "instrumental",
  altversion: "alternate", altver: "alternate", alttake: "alternate", "現場版": "live", "ライヴ": "live",
};
const LANGUAGES = ["english", "japanese", "korean", "chinese", "mandarin", "cantonese", "spanish", "french", "german",
  "italian", "portuguese", "russian", "thai"];
const STRONG_EDIT = new Set(["ver", "version", "arrange", "arranged", "arrangement", "arrangements", "edit", "size", "cut",
  "take", "taken", "part", "pt", "mix", "inst", "instrumental", "budokan", "dome", "arena", "duet", "medley", "mashup",
  "practice", "cm", "dub", "tutorial", "lesson", "quartet", "trio", "ensemble", "orchestra", "orchestral", "choir",
  "lullaby", "lofi", "cover", "covers", "karaoke", "nightcore", "8bit", "chiptune", "jazz",
  "snippet", "unreleased", "leaked", "bootleg", "preview", "rough", "studio", "outtake", "tape",
  "hikigatari", "utattemita", "odottemita", "ensou", "gassou", "midi"]);
const STRONG_PHRASE = /\b(lo fi|music box|8 bit|(male|female|original) key)\b/;
const WEAK_EDIT = new Set(["short", "long", "tv", "op", "ed", "opening", "ending", "theme", "solo", "male", "female",
  "anime", "game", "movie", "film", "dance", "intro", "outro", "self", "season", "reprise", "piano", "guitar",
  "strings", "string", "violin", "cello", "band", "bass", "drum", "drums", "synth", "music", "box", "ukulele", "harp",
  "flute", "sax", "brass", "rock", "chill", "edm", "ballad", "two", "three", "interlude", "prologue", "epilogue", "skit",
  ...LANGUAGES]);
const VERSION_KANA: Record<string, string[]> = {
  live: ["ライブ", "ライヴ"], cover: ["カバー"], remix: ["リミックス"], demo: ["デモ"], inst: ["インスト"],
  instrumental: ["インスト", "インストゥルメンタル"], short: ["ショート"], session: ["セッション"], solo: ["ソロ"],
  encore: ["アンコール"], acoustic: ["アコースティック"], medley: ["メドレー"], karaoke: ["カラオケ"], piano: ["ピアノ"],
  guitar: ["ギター"], orgel: ["オルゴール"], rehearsal: ["リハーサル"], arena: ["アリーナ"], lullaby: ["ララバイ"],
  trio: ["トリオ"], lesson: ["レッスン"],
};
const KANA_VERSION: Record<string, string> = {};
for (const [en, list] of Object.entries(VERSION_KANA)) for (const k of list) KANA_VERSION[k] ??= en;
const PART_WORDS = new Set(["only", "vocal", "vocals", "backing", "without", "off"]);
const VERSION_MARKS = new Set(["original", "raw", "full", "new"]);
const COUNTRY = new Set(("AD AE AF AG AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR " +
  "BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DK DM DO DZ EC EE EG EH ER ES ET FI " +
  "FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS " +
  "IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO " +
  "MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA " +
  "RE RO RS RU RW SA SB SC SD SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT " +
  "TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW UK").split(" "));
const RE_PLAIN = new Set(["rebirth", "remember", "return"]);
const LYRIC_CORE = new Set(["lyric", "lyrics", "sub", "subs", "subtitle", "subtitles", "subtitled", "translation",
  "translated", "romaji", "romanized", "romanised", "歌詞付き", "歌詞", "字幕"]);
const LYRIC_WORDS = new Set([...LYRIC_CORE, ...LANGUAGES, "kan", "rom", "eng", "video", "color", "colour", "coded", "and",
  "with", "official"]);
const RE_WORD = /^re(make|made|cord|corded|cording|recorded|recording|record|sing|sung|vocal|orchestrated|produce|produced|prise|load|loaded|arrange|arranged|edit|edited|mix|mixed|take|issue|release|work|worked|imagined|vision)$/;
const LEADS = [LIVE, RENDITION, CONFLICT_MORE].map((r) => new RegExp(`^(?:${r.source})`, "i"));
const NAMED_END = /\b(remix|mix|edit|version|ver|remaster(ed)?)$/;

const NEUTRAL_PHRASE = /^(original mix|single version|full (ver|version|size)|フルサイズ|フルバージョン)$/;
const LEAD_IN = /^(?:(?:from|recorded|the)\s+)+/;
const NEUTRAL_WORDS = new Set(["remaster", "remastered", "digital", "digitally", "explicit", "clean", "album",
  "version", "edition", "deluxe", "expanded", "bonus", "track", "anniversary", "hi", "res", "hires"]);
const NEUTRAL_ANCHORS = new Set(["remaster", "remastered", "explicit", "clean", "album", "deluxe", "bonus",
  "anniversary", "res", "hires"]);
const EDIT_ALIAS: Record<string, string> = { remastered: "remaster", res: "hires" };
const PLAIN_ONE = new Set(["original", "album", "mix", "edit", "ver", "version"]);
const PLAIN_ONE_ANCHORS = new Set(["original", "album"]);
const NOISE_WORDS = new Set(["official", "officiel", "oficial", "music", "video", "audio", "visualizer", "visualiser",
  "lyric", "lyrics", "hd", "hq", "4k", "8k", "uhd", "1080p", "720p", "mv", "clip", "videoclip"]);
const NUMBER = /^\d+(st|nd|rd|th)?$/;
const FEAT = /^(?:feat\.?|ft\.?|featuring|with)\s+(.+)$/i;
const FEAT_WORD = /\b(?:feat|ft)\b\.?|\bfeaturing\b/i;
const TAIL_FEAT = /\s(?:feat|ft|featuring)\s.*$/;
const TRAILING_FEAT = /\s+(?:feat\.?|ft\.?|featuring)\s+(.+)$/i;
const FROM_QUOTED = /^from\s*["“”'‘’「『]/i;
const DASH_SEP = String.raw`(?:\s+|[。！？])[-–—]\s+`;
const ARTIST_SPLIT = new RegExp(String.raw`^(.*?\S)${DASH_SEP}(.+)$`);
const SONG_SLASH = /^(\S(?:.*?\S)?)(?:\s+[/／]\s+|(?<=[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}])[/／])(\S.*)$/u;
const SUFFIX = new RegExp(String.raw`^(.*\S)(?:${DASH_SEP}|\s+[/／]\s+|\s*[:：]\s+)(.+)$`);
const SLASH = /^(.*\S)\s+[/／]\s+(.+)$/;

function creditsOf(s: string): string[] {
  return credits(s.replace(/\bfeaturing\b/gi, "feat."));
}

function splitCredit(text: string): [string[], string[]] {
  const at = text.search(FEAT_WORD);
  return at < 0 ? [creditsOf(text), []] : [creditsOf(text.slice(0, at)), creditsOf(text.slice(at))];
}

function conflictTokens(seg: string, song: string, named: boolean): string[] {
  const n = normText(seg);
  const rest = song ? ` ${n} `.replace(` ${song} `, " ").trim() : n;
  const out: string[] = [];
  if (isLiveTake(seg, song)) out.push("live");
  for (const re of [RENDITION_ALL, CONFLICT_MORE]) {
    for (const m of rest.matchAll(re)) {
      const t = m[0].toLowerCase().replace(/[\s-]/g, "");
      out.push(named && (t === "remix" || t === "mix") ? n : TOKEN_ALIAS[t] ?? t);
    }
  }
  return out;
}

export function classify(seg: string, song: string): Part {
  const feat = FEAT.exec(seg.trim());
  if (feat) return { kind: "feat", artists: creditsOf(feat[1]) };
  if (/^(?:feat\.?|ft\.?|featuring)$/i.test(seg.trim())) return { kind: "drop" };
  const n = normText(seg);
  if (!n || FROM_QUOTED.test(seg.trim())) return { kind: "drop" };
  if (NEUTRAL_PHRASE.test(n)) return { kind: "drop", edits: [n.replace(/\bversion\b/, "ver")] };
  const tokens = conflictTokens(seg, song, true);
  if (tokens.length) return { kind: "version", tokens };
  const kv = KANA_VERSION[n];
  if (kv) return { kind: "version", tokens: conflictTokens(kv, "", false).length ? conflictTokens(kv, "", false) : [kv] };
  const words = n.split(" ");
  if (words.every((w) => NEUTRAL_WORDS.has(w) || NUMBER.test(w)) && words.some((w) => NEUTRAL_ANCHORS.has(w)))
    return { kind: "drop", edits: words.filter((w) => NEUTRAL_ANCHORS.has(w)).map((w) => EDIT_ALIAS[w] ?? w) };
  if (words.every((w) => PLAIN_ONE.has(w)) && words.some((w) => PLAIN_ONE_ANCHORS.has(w)))
    return { kind: "drop", edits: words.filter((w) => PLAIN_ONE_ANCHORS.has(w)) };
  if (words.every((w) => NOISE_WORDS.has(w) || NUMBER.test(w)) && words.some((w) => NOISE_WORDS.has(w)))
    return { kind: "drop", noise: true };
  if (words.every((w) => LYRIC_WORDS.has(w)) && words.some((w) => LYRIC_CORE.has(w))) return { kind: "drop", noise: true };
  if (n === "alt") return { kind: "version", tokens: ["alternate"] };
  if (/\bver(sion)?\b/.test(n)) return { kind: "version", tokens: [n.replace(/\bversion\b/g, "ver")] };
  return { kind: "unknown" };
}

function suffixPart(seg: string, song: string): Part | null {
  const p = classify(seg, song);
  if (p.kind === "unknown") return null;
  if (p.kind !== "version") return p;
  const n = normText(seg);
  const head = n.replace(LEAD_IN, "");
  return LEADS.some((re) => re.test(head)) || NAMED_END.test(n) ? p : null;
}

const squash = (s: string) => s.replace(/\s/g, "");
const HELD = 0xe000;
const HELD_MARK = /[\ue000-\ue0ff]/g;

const JAPANESE = /[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u;
const LATIN_ONLY = /^(?=.*\p{sc=Latin})[\p{sc=Latin}\d\s'’.,!?&-]+$/u;
const KANA_DASH = /(?<=[\p{sc=Hiragana}\p{sc=Katakana}])[-－‐‑―—](?=[\p{sc=Hiragana}\p{sc=Katakana}])/gu;
const VU: Record<string, string> = { ア: "バ", イ: "ビ", ウ: "ブ", エ: "ベ", オ: "ボ" };
const SMALL_KANA: Record<string, string> = {
  ぁ: "あ", ぃ: "い", ぅ: "う", ぇ: "え", ぉ: "お", ゎ: "わ",
  ァ: "ア", ィ: "イ", ゥ: "ウ", ェ: "エ", ォ: "オ", ヮ: "ワ", ヵ: "カ", ヶ: "ケ",
};

function plainLatin(text: string): boolean {
  if (!LATIN_ONLY.test(text) || /\d/.test(text)) return false;
  const n = normText(text);
  const words = n.split(" ");
  if (/^at /.test(n) || STRONG_PHRASE.test(n) || words.some((w) => STRONG_EDIT.has(w) || RE_WORD.test(w))) return false;
  for (let i = 0; i < words.length; i++)
    if (words[i] === "re" && !RE_PLAIN.has(`re${words[i + 1] ?? ""}`)) return false;
  return !words.every((w) => WEAK_EDIT.has(w)) && !conflictTokens(text, "", false).length;
}

const ROMAJI_WORD = /^(?:(?:[kgsztdnhbpmr]y|ch|sh|ts|[kgsztdnhbpmrwyfjv])?[aiueo]|n(?![aiueoy])|([kgsztdbpfjc])(?=\1)|t(?=ch)|m(?=[bpm]))+$/;

export function readsAsRomaji(text: string): boolean {
  const n = normText(text);
  return !!n && n.split(" ").every((w) => ROMAJI_WORD.test(w));
}

function readingOf(text: string): boolean {
  if (readsAsRomaji(text)) return true;
  const words = normText(text).split(" ");
  return words.length >= 2 && words[0] !== "no" && !words.some((w) => NEUTRAL_WORDS.has(w) || PART_WORDS.has(w))
    && words.filter((w) => WEAK_EDIT.has(w)).length * 2 < words.length;
}

const KANA_ONLY = /^[\p{sc=Hiragana}\p{sc=Katakana}ー\s]+$/u;
const LATIN_WORDS = /^[a-z\s]+$/;
const KANA_ROMAJI: Record<string, string> = Object.fromEntries(
  ("a i u e o ka ki ku ke ko ga gi gu ge go sa shi su se so za ji zu ze zo ta chi tsu te to da ji zu de do " +
   "na ni nu ne no ha hi fu he ho ba bi bu be bo pa pi pu pe po ma mi mu me mo ya yu yo ra ri ru re ro wa i e o n bu")
    .split(" ").map((r, i) => ["アイウエオカキクケコガギグゲゴサシスセソザジズゼゾタチツテトダヂヅデドナニヌネノハヒフヘホバビブベボパピプペポマミムメモヤユヨラリルレロワヰヱヲンヴ"[i], r]));
const SMALL_VOWEL: Record<string, string> = { ァ: "a", ィ: "i", ゥ: "u", ェ: "e", ォ: "o", ヮ: "wa", ヵ: "ka", ヶ: "ke" };
const SMALL_Y: Record<string, string> = { ャ: "a", ュ: "u", ョ: "o" };

export function kanaRomaji(s: string): string {
  const out: string[] = [];
  for (const ch of s) {
    const c = ch >= "ぁ" && ch <= "ゖ" ? String.fromCharCode(ch.charCodeAt(0) + 0x60) : ch;
    const last = out[out.length - 1] ?? "";
    if (SMALL_Y[c] && /[^aeiou]i$/.test(last))
      out[out.length - 1] = last.replace(/(sh|ch|j)?i$/, (_m, d?: string) => d ?? "y") + SMALL_Y[c];
    else if ("ァィゥェォ".includes(c) && /[^aeiou][aeiou]$/.test(last))
      out[out.length - 1] = last.slice(0, -1) + SMALL_VOWEL[c];
    else out.push(KANA_ROMAJI[c] ?? SMALL_VOWEL[c] ?? (SMALL_Y[c] ? `y${SMALL_Y[c]}` : ""));
  }
  return out.join("");
}

function outline(x: string): string {
  return x.replace(/\bgh/g, "g").replace(/(?<=[aeiou]{2})gh/g, "f").replace(/gh/g, "").replace(/[^a-z]/g, "")
    .replace(/ph/g, "f").replace(/ck/g, "k").replace(/qu/g, "kw").replace(/x/g, "ks").replace(/tch/g, "ch")
    .replace(/sh|ch|th|ts|c(?=[eiy])|[zjs]/g, "S").replace(/[cqgk]/g, "K").replace(/[td]/g, "T")
    .replace(/l/g, "r").replace(/[bv]/g, "B").replace(/[mn]/g, "N").replace(/p/g, "P").replace(/f/g, "F")
    .replace(/h/g, "H").replace(/[aeiouwy]/g, "").replace(/r/g, "R").replace(/(.)\1+/g, "$1");
}

const SYLLABLE = /(?:[kgnhbpmr]y|sh|ch|ts|[kgsztdnhbpmrwyfjv])?[aiueo]|n/g;
const LONG_VOWEL = new Set(["ai", "ei", "ou", "aa", "ii", "uu", "ee", "oo"]);
const VOWEL_FIT: Record<string, string[]> = { a: ["a", "e", "ei", "aa", "ee"], e: ["e", "i", "a", "ei", "ee", "ii"],
  i: ["i", "ai", "ii"], o: ["o", "a", "oo", "ou"], u: ["u", "a", "uu", "aa"], y: ["i", "ai"] };

function firstVowelFits(romaji: string, english: string): boolean {
  const e = english.replace(/[^a-z]/g, "");
  const lead = /^(?:y(?=[aeiou])|sh|ch|th|ph|gh|ck|ts|[^aeiouy])*/.exec(e)?.[0] ?? "";
  const units = lead.match(/sh|ch|th|ph|gh|ck|ts|./g)?.length ?? 0;
  const ev = /^[aeiouy]+/.exec(e.slice(lead.length))?.[0] ?? "";
  const syl: string[] = [...romaji.matchAll(SYLLABLE)].map((x) => x[0]);
  if (!syl.length || (units > 0) === /^[aiueo]$/.test(syl[0])) return false;
  let i = 0;
  for (let k = 1; k < units && i < syl.length - 1 && /^[^aiueo]+[uo]$/.test(syl[i]); k++) i++;
  let jv = syl[i].replace(/^[^aiueo]+/, "");
  if (/^[aiueo]$/.test(syl[i + 1] ?? "") && LONG_VOWEL.has(jv + syl[i + 1])) jv += syl[i + 1];
  return !!ev && jv !== "n" && [...ev].some((v) => VOWEL_FIT[v]?.includes(jv));
}

function transliterates(kana: string, english: string): boolean {
  const romaji = kanaRomaji(kana), j = outline(romaji);
  if (j.length < 2) return false;
  const e = english.toLowerCase().replace(/ti(?=[aeiou])/g, "sh");
  if (!firstVowelFits(romaji, e)) return false;
  for (const w of [e, e.replace(/(?<=[a-z])(?:[dts]|(?<=n)g)\b/g, ""), e.replace(/(?<=[a-z])ing\b/g, "")])
    for (const r of [w, w.replace(/r(?![aeiouy])/g, "")])
      for (const g of [r, r.replace(/g(?=[eiy])/g, "j")])
        for (const t of [g, g.replace(/th/g, "t")]) if (outline(t) === j) return true;
  return false;
}

export function spelled(a: string, b: string): boolean {
  const x = normText(a), y = normText(b);
  const [kana, latin] = KANA_ONLY.test(x) && LATIN_WORDS.test(y) ? [x, y]
    : LATIN_WORDS.test(x) && KANA_ONLY.test(y) ? [y, x] : [];
  if (!kana || !latin) return false;
  if (KANA_VERSION[kana] || !plainLatin(latin) || classify(latin, "").kind === "version")
    return !!VERSION_KANA[latin]?.includes(kana);
  return transliterates(kana, latin);
}

const JAPANESE_ONLY = /^[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}ー・\s]+$/u;
const KANA_RUN = /[\p{sc=Hiragana}\p{sc=Katakana}ー]+/gu;

export function readsKanji(name: string, latin: string): boolean {
  const chars = (name.match(/\p{sc=Han}/gu) ?? []).length;
  if (!chars || !readsAsRomaji(latin) || !latin.includes(" ")) return false;
  let rest = squash(latin), from = 0;
  for (const run of name.match(KANA_RUN) ?? []) {
    const r = kanaRomaji(run), at = r ? rest.indexOf(r, from) : -1;
    if (at < 0) return false;
    rest = `${rest.slice(0, at)} ${rest.slice(at + r.length)}`;
    from = at + 1;
  }
  const syllables = rest.match(SYLLABLE)?.length ?? 0;
  return syllables >= chars && syllables <= 3 * chars;
}

function namePair(s: string): [string, string] | null {
  const m = /^\s*([^()（）]+?)\s*[(（]([^()（）]+)[)）]\s*$/.exec(s);
  if (!m) return null;
  const [x, y] = [m[1], m[2]];
  const jp = JAPANESE_ONLY.test(x) && LATIN_ONLY.test(y) ? x : JAPANESE_ONLY.test(y) && LATIN_ONLY.test(x) ? y : "";
  if (!jp) return null;
  const nj = normText(jp), nl = normText(jp === x ? y : x);
  const ok = KANA_ONLY.test(nj) ? transliterates(nj, nl) : readsKanji(nj, nl);
  return ok ? [normText(x), normText(y)] : null;
}

export function foldKana(s: string): string {
  return s.replace(/ゔ/g, "ヴ")
    .replace(/ヴ([ァィゥェォ])/g, (_m, v: string) => VU[SMALL_KANA[v]])
    .replace(/ヴ/g, "ブ")
    .replace(/[ぁぃぅぇぉゎァィゥェォヮヵヶ]/g, (c) => SMALL_KANA[c]);
}

const ANY_BRACKET = /【[^【】]*】|[(\[（［][^()\[\]（）［］]*[)\]）］]|〈[^〈〉]*〉|「[^「」]*」|[～〜~][^～〜~]+[～〜~]/g;
const LEAD_NAME = /^([^()（）]+?)\s*[(（]([^()（）]+)[)）](?=\s+[-–—]\s)/;
const TAIL_SEP = /\s{2,}|\u3000|\s[-–—]\s|\s+[/／]\s+/g;
const MAX_CUTS = 6;
const KEPT = "\ue1ff";
const HEAD_SEP = /\s[-–—]\s/g;
const END_WORDS = 3;
const isCode = (s: string) => /^[A-Z]{2}$/.test(s) && COUNTRY.has(s);

const TAIL_SPLIT = /^(.*\S)\s+(?:[-–—]|[/／])\s+(.+)$/;

function uploadedReading(s: MatchSide): Normalized | null {
  const given = Array.isArray(s.artists) ? s.artists.filter((a): a is string => typeof a === "string" && !!a.trim()) : [];
  const raw = (typeof s.title === "string" ? s.title : "").split(/[|｜]/)[0].trim();
  if (!given.length || !raw) return null;
  const words = ` ${normText(raw)} `;
  if (given.some((a) => creditsOf(a).some((c) => words.includes(` ${c} `)))) return null;
  const tail = TAIL_SPLIT.exec(raw), head = ARTIST_SPLIT.exec(raw);
  const cuts: Array<[string, string]> = [...(tail ? [[tail[2], tail[1]] as [string, string]] : []),
                                         ...(head ? [[head[1], head[2]] as [string, string]] : [])];
  if (tail && !FEAT_WORD.test(tail[2])) cuts.reverse();
  const out: Normalized[] = [];
  for (const [cut, rest] of cuts) {
    if (classify(cut, "").kind !== "unknown" || classify(rest, "").kind !== "unknown") continue;
    const named = creditsOf(cut.replace(ANY_BRACKET, " "));
    if (!named.length) continue;
    const n = readSide({ ...s, artists: named, channel: given.join(", "), videoType: undefined });
    if (n.title && named.every((a) => !` ${n.title} `.includes(` ${a} `))) out.push(n);
  }
  return out.length ? { ...out[0], ...(out[1] ? { reading: out[1] } : {}) } : null;
}

export const uploaderOnly = (s: MatchSide): boolean => s.artistsMayBeUploaders === true && uploadedReading(s) !== null;

const LAST_BRACKET = /^(.*\S)\s*[(（]([^()（）]+)[)）]\s*$/;
const CREDIT_MARK = /\s[-–—]\s|\s[/／]\s|\b(?:feat|ft)\b\.?|\bfeaturing\b/i;

function latinWhole(title: string): [string, string] | null {
  const m = LAST_BRACKET.exec(title);
  if (!m || !JAPANESE.test(m[1]) || JAPANESE.test(m[2]) || !/\p{sc=Latin}/u.test(m[2])) return null;
  if (!CREDIT_MARK.test(m[1]) || !CREDIT_MARK.test(m[2]) || classify(m[2], "").kind !== "unknown") return null;
  return [m[1], m[2]];
}

export function normalizeSide(s: MatchSide): Normalized {
  if (s.mv !== true && musicVideoTitle(s.title)) s = { ...s, mv: true };
  const whole = typeof s.title === "string" ? latinWhole(s.title) : null;
  if (!whole) return readOnce(s);
  const main = readOnce({ ...s, title: whole[0] }), latin = readOnce({ ...s, title: whole[1] });
  return { ...main, reading: main.reading ? { ...main.reading, reading: latin } : latin };
}

function readOnce(s: MatchSide): Normalized {
  return (s.artistsMayBeUploaders === true ? uploadedReading(s) : null) ?? readSide(s);
}

function readSide(s: MatchSide): Normalized {
  const artists: string[] = [];
  const aka = new Map<string, string>();
  let led = false;
  const feats = new Set<string>();
  const add = (list: string[], feat = false) => {
    for (const a of list) {
      if (a && feat) feats.add(a);
      if (a && !artists.includes(a)) { artists.push(a); led ||= !feat; }
    }
  };
  const given = Array.isArray(s.artists) ? s.artists.filter((a): a is string => typeof a === "string") : [];
  for (const a of given) {
    const pair = namePair(a);
    if (pair) { add([pair[0]]); aka.set(pair[0], pair[1]); } else add(creditsOf(a));
  }

  const channel = typeof s.channel === "string" ? s.channel.trim() : "";
  const topic = channel.replace(/\s+-\s+topic$/i, "").replace(/vevo$/i, "").trim();
  const channelArtists = topic ? creditsOf(topic) : [];
  const credited = !!channel && (topic !== channel || s.videoType === "atv" || s.videoType === "omv");
  if (credited) add(channelArtists);

  const raw = typeof s.title === "string" ? s.title : String(s.title ?? "");
  let t = raw.replace(/\bm\s*\/\s*v\b/gi, "MV").replace(KANA_DASH, "ー").replace(/\bre-(mastered)\b/gi, "re$1");
  const [piped, ...barred] = t.split(/[|｜]/);
  if (normText(piped)) t = piped; else barred.length = 0;
  const short = codePoints(t).length < MAX_TITLE_CP;
  const cutAt = (re: RegExp, after: boolean) => {
    if (!short) return new Set<string>();
    const all = [...t.matchAll(re)], ms = after ? all.slice(-MAX_CUTS) : all.slice(0, MAX_CUTS);
    return new Set(ms.map((m) => foldKana(normText((after ? t.slice(m.index + m[0].length) : t.slice(0, m.index))
      .replace(ANY_BRACKET, " ")))).filter(Boolean));
  };
  const tails = cutAt(TAIL_SEP, true), heads = cutAt(HEAD_SEP, false);
  const lead = LEAD_NAME.exec(t), leadPair = lead ? namePair(lead[0]) : null;
  if (lead && leadPair) { t = `${leadPair[0]}${t.slice(lead[0].length)}`; aka.set(leadPair[0], leadPair[1]); }
  const song = baseTitle(t);

  const versions = new Set<string>(), edits = new Set<string>();
  for (const seg of barred) {
    const p = classify(seg, song);
    if (p.kind === "version") for (const v of p.tokens) versions.add(v);
  }
  let noisy = false, uploader = false;
  const apply = (p: Part) => {
    if (p.kind === "feat") add(p.artists, true);
    else if (p.kind === "version") for (const v of p.tokens) versions.add(v);
    else if (p.kind === "drop") {
      if (p.noise) noisy = true;
      for (const e of p.edits ?? []) edits.add(e);
    }
  };
  const held: { text: string; year: boolean }[] = [];
  const heldOf = (c: string) => held[c.charCodeAt(0) - HELD];
  const release = (str: string, artist = false) => {
    const rest = str.replace(HELD_MARK, " ");
    const japanese = JAPANESE.test(rest);
    return str.replace(HELD_MARK, (c) => {
      const h = heldOf(c);
      const reading = japanese && (readsAsRomaji(h.text) || spelled(rest, h.text));
      const drop = h.year ? noisy || uploader
        : artist ? reading || squash(normText(h.text)) === squash(normText(rest))
        : japanese && readingOf(h.text);
      return drop ? " " : ` ${h.text} `;
    });
  };
  const brackets = (re: RegExp, unknown: "keep" | "drop" | "romaji", lead = false) => {
    const beside = normText(t.replace(re, lead ? "$1 " : " ").replace(ANY_BRACKET, " ").split(/\s[-–—]\s/).pop() ?? "");
    t = t.replace(re, (...m: string[]) => {
      const inner = lead ? m[2] : m[1];
      if (beside.length <= MAX_TITLE_CP && spelled(beside, inner)) return `${lead ? m[1] : ""} `;
      const p = classify(inner, song);
      apply(p);
      let body = "";
      if (p.kind === "unknown" && unknown !== "drop") {
        const year = /^(19|20)\d\d$/.test(normText(inner));
        if (unknown === "romaji" && (year || plainLatin(inner)) && held.length < 0x100)
          body = String.fromCharCode(HELD + held.push({ text: inner, year }) - 1);
        else body = inner && `${KEPT}${inner}`;
      }
      return `${lead ? m[1] : ""} ${body} `;
    });
  };
  brackets(/【([^【】]*)】/g, "drop");
  brackets(/[(\[（［]([^()\[\]（）［］]*)[)\]）］]/g, "romaji");
  brackets(/〈([^〈〉]*)〉/g, "romaji");
  brackets(/「([^「」]*)」/g, "keep");
  brackets(/[～〜~]([^～〜~]+)[～〜~]/g, "romaji");
  brackets(/(^|\s)-(\S(?:[^-]*\S)?)-(?=\s|$)/g, "romaji", true);
  t = t.replace(/(^|\s)mv(?=\s|$)/gi, " ");

  const isKnown = (a: string | undefined) => {
    if (!a) return false;
    const known = new Set(artists.flatMap((x) => [x, aka.get(x) ?? x]).map(squash));
    return known.has(squash(a)) || known.has(squash(aka.get(a) ?? a));
  };

  const split = ARTIST_SPLIT.exec(t);
  if (split) {
    const at = split[1].search(FEAT_WORD), head = at < 0 ? split[1] : split[1].slice(0, at);
    const left = creditsOf(release(head, true)), bare = creditsOf(head);
    const feats = at < 0 ? [] : creditsOf(release(split[1].slice(at), true));
    const own = creditsOf(release(split[2], true));
    const named = !!own.length && own.every(isKnown);
    const tail = suffixPart(split[2], song);
    const pair = (!tail || tail.kind === "feat") ? SONG_SLASH.exec(head) : null;
    const channelNamed = !!pair && [pair[1], ...creditsOf(pair[2])].some((c) => channelArtists.includes(foldKana(normText(c))));
    if (isKnown(left[0]) || isKnown(bare[0])) { t = split[2]; uploader = true; }
    else if (pair && !channelNamed) {
      const [lead, leadFeats] = splitCredit(release(split[2], true)), [vocal, vocalFeats] = splitCredit(release(pair[2], true));
      add(lead); add(leadFeats, true); add(vocal); add(vocalFeats, true); add(feats, true);
      t = pair[1]; uploader = true;
    }
    else if (left.length && (!artists.length || (feats.length && !named))) {
      if (!tail || tail.kind === "version") { add(left); add(feats, true); t = split[2]; uploader = true; }
    }
  }

  for (let m = SUFFIX.exec(t); m; m = SUFFIX.exec(t)) {
    if (spelled(m[1], m[2])) { t = m[1]; continue; }
    const p = suffixPart(m[2], song);
    if (p) { apply(p); t = m[1]; continue; }
    const by = creditsOf(release(m[2], true));
    if (!by.length || !by.every(isKnown)) break;
    t = m[1];
  }

  const creditOf = (text: string) => {
    const stop = text.indexOf(KEPT);
    let names = stop < 0 ? text : text.slice(0, stop), rest = stop < 0 ? "" : text.slice(stop);
    names = names.replace(HELD_MARK, (c) => {
      const words = normText(heldOf(c).text).split(" ");
      if (!words.some((w) => VERSION_MARKS.has(w) || STRONG_EDIT.has(w)) && !words.every((w) => WEAK_EDIT.has(w))) return c;
      rest = `${c} ${rest}`;
      return " ";
    });
    return { names, rest };
  };

  const slash = SLASH.exec(t);
  if (slash && !conflictTokens(slash[2], song, false).length) {
    const { names, rest } = creditOf(slash[2]);
    const right = creditsOf(release(names, true)), bare = creditsOf(names);
    const pool = new Set([...artists, ...channelArtists].map(squash));
    const codes = [...names.matchAll(HELD_MARK)].every((c) => isCode(heldOf(c[0]).text.trim()));
    const inPool = (a?: string) => !!a && pool.has(squash(a));
    if (inPool(right[0]) || (codes && inPool(bare[0]))) {
      const at = names.search(FEAT_WORD);
      add(at < 0 ? right : creditsOf(release(names.slice(0, at), true)));
      if (at >= 0) add(creditsOf(release(names.slice(at), true)), true);
      t = `${slash[1]} ${rest}`;
    }
  }

  const feat = TRAILING_FEAT.exec(t);
  let featEnd = false;
  if (feat) {
    const { names, rest } = creditOf(feat[1]);
    add(creditsOf(release(names, true)), true);
    if (/[\ue000-\ue0ff]/.test(names)) led = true;
    t = `${t.slice(0, feat.index)} ${rest}`;
    featEnd = !rest.trim();
  }
  const one = /^\s*([^\ue000-\ue0ff]+?)\s*([\ue000-\ue0ff])\s*$/u.exec(t), alone = one ? heldOf(one[2]) : undefined;
  const english = one && alone && !alone.year && JAPANESE_ONLY.test(one[1])
    && !normText(alone.text).split(" ").some((w) => VERSION_MARKS.has(w)) ? normText(alone.text) : "";
  t = release(t);

  const duration = typeof s.duration === "number" && Number.isFinite(s.duration) && s.duration > 0 ? s.duration : undefined;
  const title = foldKana(normText(t)), sorted = [...versions].sort();
  const other = artists.length ? aka.get(artists[0]) : undefined;
  const akaList = other ? [foldKana(other)] : [];
  const fold = (x: unknown) => typeof x === "string" ? foldKana(normText(x)) : "";
  const akas = Array.isArray(s.artistAka) ? s.artistAka.map((l) => Array.isArray(l) ? l.map(fold).filter(Boolean) : []) : [];
  akaList.push(...akas[0] ?? []);
  const akaAll = [...new Set(akas.slice(1).flat())];
  const titles: string[] = [], named: string[] = [];
  for (const o of Array.isArray(s.names) ? s.names : []) {
    if (!o || typeof o !== "object") continue;
    const n = normalizeSide({ title: typeof o.title === "string" ? o.title : "", artists: o.artists, channel: s.channel,
                              videoType: s.videoType, keys: [] });
    if (n.artists[0]) named.push(n.artists[0]);
    if (n.title && n.title !== title && !titles.includes(n.title) && (!n.versions.length || n.versions.join(",") === sorted.join(",")))
      titles.push(n.title);
  }
  const first = artists.length ? foldKana(artists[0]) : "";
  const akaOut = [...new Set(akaList)].filter((x) => x && x !== first);
  const akaNames = [...new Set(named)].filter((x) => x !== first && !akaOut.includes(x));
  return {
    title,
    artists: [...new Set(artists.map(foldKana))],
    ...(akaOut.length ? { aka: akaOut } : {}),
    ...(akaAll.length ? { akaAll } : {}),
    ...(akaNames.length ? { akaNames } : {}),
    ...(titles.length ? { titles } : {}),
    versions: sorted,
    edits: [...edits].sort(),
    ...(english ? { english } : {}),
    ...(!credited && channelArtists.length ? { uploader: channelArtists.map(foldKana) } : {}),
    ...(tails.size ? { tails: [...tails] } : {}),
    ...(heads.size ? { heads: [...heads] } : {}),
    ...(featEnd ? { featEnd: true } : {}),
    ...(artists.length && !led ? { featured: true } : {}),
    ...(feats.size ? { feats: [...feats].map(foldKana) } : {}),
    ...(duration !== undefined ? { duration } : {}),
    omv: s.videoType === "omv",
    ...(s.mv === true ? { mv: true as const } : {}),
    keys: Array.isArray(s.keys) ? s.keys : [],
  };
}

function distances(x: string[], y: string[]): { edits: number; indel: number } {
  let pl = Array.from({ length: y.length + 1 }, (_v, j) => j), pi = [...pl];
  for (let i = 1; i <= x.length; i++) {
    const cl = [i], ci = [i];
    for (let j = 1; j <= y.length; j++) {
      const same = x[i - 1] === y[j - 1];
      cl[j] = Math.min(pl[j] + 1, cl[j - 1] + 1, pl[j - 1] + (same ? 0 : 1));
      ci[j] = Math.min(pi[j] + 1, ci[j - 1] + 1, pi[j - 1] + (same ? 0 : 2));
    }
    pl = cl; pi = ci;
  }
  return { edits: pl[y.length], indel: pi[y.length] };
}

const codePoints = (s: string) => Array.from(s).slice(0, MAX_TITLE_CP);

export function titleSimilarity(a: string, b: string): number {
  const x = codePoints(a), y = codePoints(b);
  if (!x.length && !y.length) return 1;
  return 1 - distances(x, y).indel / (x.length + y.length);
}

const numbers = (s: string) => (s.match(/\p{N}+/gu) || []).join(" ");
const bodyVersions = (s: string) => [...new Set(conflictTokens(s, "", false))].sort().join(",");

function titlesAgree(a: string, b: string, names: string[] = []): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (numbers(a) !== numbers(b) || bodyVersions(a) !== bodyVersions(b)) return false;
  if (spelled(a, b) || readingBeside(a, b, names) || readingBeside(b, a, names)) return true;
  const x = codePoints(a), y = codePoints(b);
  if (distances(codePoints(squash(a)), codePoints(squash(b))).edits > TITLE_EDITS) return false;
  return 1 - distances(x, y).indel / (x.length + y.length) >= TITLE_SIMILARITY;
}

function readingBeside(a: string, b: string, names: string[]): boolean {
  const rest = b.startsWith(`${a} `) ? b.slice(a.length + 1) : b.endsWith(` ${a}`) ? b.slice(0, -a.length - 1) : "";
  if (!rest || names.some((n) => n && ` ${rest} `.includes(` ${n} `))) return false;
  if (spelled(a, rest)) return true;
  if (rest.split(" ").some((w) => WEAK_EDIT.has(w) || VERSION_MARKS.has(w) || w === "alt")) return false;
  if (!JAPANESE.test(a) || /\p{sc=Latin}/u.test(a)) return false;
  const p = classify(rest, "");
  return (p.kind === "drop" && !!p.noise) || (plainLatin(rest) && readingOf(rest));
}

export function trusted(n: Normalized, kind: SongKeyKind): Set<string> {
  return new Set(n.keys.filter((k) => k && k.kind === kind && trustedHow(k.how)).map((k) => k.value));
}
export const shares = (a: Set<string>, b: Set<string>) => [...a].some((v) => b.has(v));
export const known = (d?: number) => d !== undefined && d > 0;
export const matchable = (side: Pick<MatchSide, "duration" | "keys">): boolean =>
  known(side.duration) || (side.keys ?? []).some((k) => k && trustedHow(k.how));
export const sameVersions = (a: Normalized, b: Normalized) => a.versions.join(",") === b.versions.join(",");

export function lengthGap(a: { duration?: number; mv?: boolean }, b: { duration?: number; mv?: boolean }): number | undefined {
  if (!known(a.duration) || !known(b.duration)) return undefined;
  const d = a.duration! - b.duration!;
  if ((a.mv && d >= 0 && d <= MV_EXTRA_S) || (b.mv && d <= 0 && -d <= MV_EXTRA_S)) return 0;
  return Math.abs(d);
}

export const lengthApart = (a: Normalized, b: Normalized): boolean => (lengthGap(a, b) ?? 0) > LIKELY_LENGTH_S;

function namesIn(text: string, pool: string[]): string[] | null {
  const out: string[] = [];
  let rest = text;
  while (rest) {
    const joint = /^(feat|ft|featuring|and|with|x)(?: |$)/.exec(rest);
    if (joint && out.length) { rest = rest.slice(joint[0].length); continue; }
    const n = pool.find((p) => rest === p || rest.startsWith(`${p} `));
    if (!n) return null;
    out.push(n);
    rest = rest.slice(n.length).trim();
  }
  return out;
}

function creditsBeside(x: Normalized, y: Normalized): Array<[Normalized, Normalized]> {
  const pool = [...new Set([x, y].flatMap((n) => [...n.artists, ...(n.aka ?? []), ...(n.uploader ?? [])]))]
    .filter(Boolean).sort((p, q) => q.length - p.length);
  const own = new Set(y.artists.length ? [] : x.uploader ?? []), tailPool = pool.filter((p) => !own.has(p));
  const theirs = new Set([...y.artists, ...(y.aka ?? []), ...(y.uploader ?? [])]);
  const featsCredited = !!x.featEnd && (x.feats ?? []).every((f) => [...theirs].some((t) => ` ${t} `.includes(` ${f} `)));
  const tails = [...(x.tails ?? []), ...(featsCredited ? (x.tails ?? []).map((c) => c.replace(TAIL_FEAT, "")) : [])];
  const cuts = [...[...new Set(tails)].filter((c) => c && x.title.endsWith(` ${c}`)).map((c) => [c, x.title.slice(0, -c.length - 1), tailPool]),
                ...(x.heads ?? []).filter((c) => x.title.startsWith(`${c} `)).map((c) => [c, x.title.slice(c.length + 1), pool])];
  if (featsCredited) {
    const mine = new Set([...x.artists, ...(x.aka ?? []), ...(x.uploader ?? [])]);
    for (const p of pool)
      if (theirs.has(p) && !mine.has(p) && p.split(" ").length <= END_WORDS && x.title.endsWith(` ${p}`))
        cuts.push([p, x.title.slice(0, -p.length - 1), [p]]);
  }
  const out: Array<[Normalized, Normalized]> = [];
  for (const [credit, title, from] of cuts as Array<[string, string, string[]]>) {
    if (conflictTokens(credit, "", false).length) continue;
    const names = namesIn(credit.replace(/(?<=\S)(?=(feat|ft)\b)/g, " "), from);
    if (!names || !titlesAgree(title, y.title, from)) continue;
    out.push([{ ...x, title, artists: [...new Set([...names, ...x.artists])], featured: false }, y]);
  }
  return out;
}

export function cutsOf(a: Normalized, b: Normalized): Array<[Normalized, Normalized]> {
  if (a.title === b.title) return [];
  return [...creditsBeside(a, b), ...creditsBeside(b, a).map(([cut, side]): [Normalized, Normalized] => [side, cut])];
}

export const readingsOf = (n: Normalized): Normalized[] => [n, ...(n.reading ? readingsOf(n.reading) : [])];

export function compareSongs(a: Normalized, b: Normalized): Verdict {
  return judge(a, b).verdict;
}

const RANK: Record<Verdict["level"], number> = { exact: 2, likely: 1, none: 0 };

export function againstSides(mine: Normalized[], theirs: Normalized): { me: Normalized; v: Verdict } {
  let best = { me: mine[0], v: compareSongs(mine[0], theirs) };
  for (const me of mine.slice(1)) {
    const v = compareSongs(me, theirs);
    if (RANK[v.level] > RANK[best.v.level]) best = { me, v };
  }
  return best;
}

export function wordsAgree(a: Normalized, b: Normalized): boolean {
  return wordsVerdict(a, b).level !== "none";
}

export function wordsVerdict(a: Normalized, b: Normalized): Verdict {
  return judge(a, b, { words: true }).verdict;
}

export const titlesMeetOf = (a: Normalized, b: Normalized): boolean => !!titlesMeet(a, b);

export function titlesMeet(a: Normalized, b: Normalized): boolean | "names" {
  const inEnglish = !a.versions.length && !b.versions.length
    && ((!!a.english && a.english === b.title) || (!!b.english && b.english === a.title));
  const names = [...a.artists, ...b.artists, ...(a.aka ?? []), ...(b.aka ?? [])];
  if (inEnglish || titlesAgree(a.title, b.title, names)) return true;
  if (!a.titles?.length && !b.titles?.length) return false;
  const xs = [a.title, ...a.titles ?? []], ys = [b.title, ...b.titles ?? []];
  return xs.some((x) => ys.some((y) => titlesAgree(x, y, names))) ? "names" : false;
}

export const withAkaNames = (n: Normalized): Normalized => n.akaNames ? { ...n, aka: [...n.aka ?? [], ...n.akaNames] } : n;

export function creditsDiffer(a: Normalized, b: Normalized): string {
  if (!sameVersions(a, b)) return "version differs";
  if (a.feats?.length && b.feats?.length && !a.feats.some((f) => b.feats!.includes(f))) return "artist differs";
  const names = (n: Normalized) => {
    const lead = n.featured ? undefined : n.artists.find((a) => !isVoiceSynth(a));
    if (lead) return [lead, ...(lead === n.artists[0] ? n.aka ?? [] : [])];
    return n.uploader?.length ? n.uploader.slice(0, 1) : n.artists.length ? [n.artists[0], ...(n.aka ?? [])] : [];
  };
  const all = (n: Normalized) => new Set([...n.artists, ...(n.aka ?? []), ...(n.akaAll ?? []), ...(n.uploader ?? [])]);
  const inA = all(a), inB = all(b);
  const meets = (x: string, n: Normalized, other: Normalized, them: Set<string>) => {
    const [zs, ys] = artistsToCompare(n.uploader?.includes(x) ? n.uploader : [x], [...them]);
    return zs.some((z) => ys.includes(z) || ys.some((y) => sameArtistByName(z, y)
      || (n.uploader?.includes(z) ? channelOf(z, y) : !!other.uploader?.includes(y) && channelOf(y, z))));
  };
  if (((!a.artists.length || a.featured) && (!b.artists.length || b.featured)) || !names(a).some((x) => meets(x, a, b, inB))
      || !names(b).some((x) => meets(x, b, a, inA)))
    return "artist differs";
  return "";
}

export function uploaderName(channel?: string): string {
  const c = typeof channel === "string" ? channel.trim() : "";
  return c ? parseTopicChannel(c) ?? cleanChannelAsArtist(c) : "";
}

export interface Reading { title: string; artists: string[] }

export function songReadings(side: { title: string; artists?: string[]; aka?: Aka[] }): Reading[] {
  const out: Reading[] = [], seen = new Set<string>();
  const words = (as: string[] | undefined) => (as ?? []).map((a) => a.trim()).filter(Boolean);
  const own = words(side.artists);
  const add = (title: string, artists: string[]) => {
    const t = typeof title === "string" ? title.trim() : "";
    if (!t) return;
    const key = `${normText(t)}|${artists.map(normText).join("|")}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ title: t, artists });
  };
  add(side.title, own);
  for (const a of side.aka ?? []) {
    const as = words(a.artists);
    add(a.title, as.length ? as : own);
  }
  return out;
}

export function searchText(side: MatchSide): string {
  const title = typeof side.title === "string" ? side.title.trim() : "";
  const artist = side.artists?.find((a) => typeof a === "string" && a.trim())?.trim();
  const uploader = artist ? "" : uploaderName(side.channel);
  const named = !!uploader && ` ${normText(title)} `.includes(` ${normText(uploader)} `);
  return [artist || (named ? "" : uploader), title].filter(Boolean).join(" ");
}

export function searchesUploader(side: MatchSide): boolean {
  return searchText(side) !== searchText({ ...side, channel: undefined });
}

export function likelyKey(n: Normalized): string {
  return `${n.title}|${n.artists[0] ?? ""}|${n.versions.join(",")}`;
}

export function oneRecording(sides: Normalized[]): boolean {
  const [first, ...rest] = sides;
  return rest.every((x) => shares(trusted(first, "isrc"), trusted(x, "isrc"))
    || (known(first.duration) && known(x.duration) && Math.abs(first.duration! - x.duration!) <= 1
        && (() => { const v = wordsVerdict(first, x); return v.level !== "none" && !v.names; })()));
}

export function pickMatch<T>(c: Array<{ item: T; verdict: Verdict }>): { item: T; verdict: Verdict } | null {
  const best = Math.max(0, ...c.map((x) => RANK[x.verdict.level]));
  if (!best) return null;
  const top = c.filter((x) => RANK[x.verdict.level] === best);
  return top.length === 1 ? top[0] : null;
}
