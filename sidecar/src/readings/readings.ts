import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { scriptOf, type NameField, type StoredName } from "../names/model";
import { translatesTitle } from "../names/choose";
import { readJapanese, runsOf } from "./japanese";
import { Mecab, type SpawnHelper } from "./mecab";
import type { ReadItem, ReadLang, Reading } from "./other";

export type MemoryLevel = "smooth" | "balanced" | "low";
export interface ReadingsDeps {
  level(): MemoryLevel;
  mecab(): { bin: string; dictDir: string } | undefined;
  load?: () => OtherReader;
  spawnHelper?: SpawnHelper;
  log(m: string): void;
}

export interface OtherReader { readItem(item: ReadItem): Reading | null }

const IDLE_MS: Record<MemoryLevel, number> = { smooth: 600_000, balanced: 60_000, low: 0 };
const RETRY_MS = 600_000;
const SLICE_MS = 4;

export function loadReader(file = fileURLToPath(new URL("./melo-readings.cjs", import.meta.url))): OtherReader {
  const module = { exports: {} as OtherReader };
  compileFunction(readFileSync(file, "utf8"), ["exports", "require", "module"], { filename: file })(
    module.exports, createRequire(file), module);
  return module.exports;
}

export function bundledDictDir(): string {
  return fileURLToPath(new URL("./readings/ja", import.meta.url));
}

export class Readings {
  private other?: OtherReader;
  private idle?: ReturnType<typeof setTimeout>;
  private failedAt = -Infinity;
  private mecab?: Mecab;
  private mecabFailedAt = -Infinity;
  private reading = 0;
  private holds = 0;

  constructor(private d: ReadingsDeps) {}

  async read(items: ReadItem[]): Promise<Array<Reading | null> | undefined> {
    if (!items.length) return [];
    clearTimeout(this.idle);
    const ja: number[] = [], rest: number[] = [];
    items.forEach((it, i) => (it.lang === "ja" ? ja : rest).push(i));
    this.reading++;
    try {
      const [jaOut, restOut] = await Promise.all([
        this.readJapanese(ja.map((i) => items[i].text)),
        rest.length ? this.readOther(rest.map((i) => items[i])) : Promise.resolve([]),
      ]);
      if (!restOut) return undefined;
      const out: Array<Reading | null> = new Array(items.length).fill(null);
      ja.forEach((i, k) => { out[i] = jaOut[k]; });
      rest.forEach((i, k) => { out[i] = restOut[k]; });
      return out;
    } finally {
      this.reading--;
      if (!this.busy()) this.idleSoon();
    }
  }

  warm(): boolean {
    return !!this.other || !!this.mecab?.running;
  }

  stop(): void {
    clearTimeout(this.idle);
    this.other = undefined;
    this.mecab?.stop();
  }

  hold(): void {
    this.holds++;
    clearTimeout(this.idle);
  }

  release(): void {
    if (this.holds > 0) this.holds--;
    if (!this.holds && this.warm() && !this.busy()) this.idleSoon();
  }

  levelChanged(): void {
    if (this.warm() && !this.busy() && !this.holds) this.idleSoon();
  }

  private busy(): boolean {
    return this.reading > 0 || !!this.mecab?.busy;
  }

  private async readJapanese(texts: string[]): Promise<Array<Reading | null>> {
    if (!texts.length) return [];
    const none = () => texts.map(() => null);
    const where = this.d.mecab();
    if (!where?.bin || Date.now() - this.mecabFailedAt < RETRY_MS) return none();
    this.mecab ??= new Mecab(where.bin, where.dictDir, (why, first) => {
      if (!first) { this.d.log(`[readings] MeCab stopped: ${why}`); return; }
      this.mecabFailedAt = Date.now();
      this.d.log(`[readings] dictionary: ${why}`);
    }, this.d.spawnHelper);
    const split = texts.map(runsOf);
    const words = await this.mecab.parse(split.flatMap((s) => s.runs));
    if (!words) return none();
    let at = 0;
    return split.map((s) => {
      const mine = words.slice(at, at += s.runs.length);
      try { return readJapanese(s.join(mine)); }
      catch { return null; }
    });
  }

  private async readOther(items: ReadItem[]): Promise<Array<Reading | null> | undefined> {
    const reader = this.other ?? this.loadOther();
    if (!reader) return undefined;
    const out: Array<Reading | null> = [];
    let slice = performance.now();
    for (const it of items) {
      if (performance.now() - slice > SLICE_MS) {
        await new Promise((ok) => setImmediate(ok));
        slice = performance.now();
      }
      try { out.push(reader.readItem(it)); }
      catch { out.push(null); }
    }
    return out;
  }

  private loadOther(): OtherReader | undefined {
    if (Date.now() - this.failedAt < RETRY_MS) return undefined;
    try { this.other = (this.d.load ?? loadReader)(); }
    catch (e) {
      this.failedAt = Date.now();
      this.d.log(`[readings] reader did not load: ${String(e).split("\n")[0]}`);
    }
    return this.other;
  }

  private idleSoon(): void {
    clearTimeout(this.idle);
    if (this.holds) return;
    const ms = IDLE_MS[this.d.level()] ?? 0;
    if (!ms) { this.stop(); return; }
    this.idle = setTimeout(() => this.stop(), ms);
    this.idle.unref?.();
  }
}

const UNREAD_BASIC = new Set((
  "fhh fhu g2h g2j g2l g2m g2p g2r g3e ge9 gjg gla grf gt8 gtb gxk gyv h5h hlq ikc j0e k45 kdl kds kjx km3 " +
  "krr may mqo n3b n3d n3k n3l n3m n3s n3w n45 nrv nsj o5u ow7 q0r qis r54 r5x sfm tlb vcx vj9 vja vjb vjc " +
  "vjd vje vjf vjg vjh vji vjj vjk vjl vjm vjn vjo vjp vjq vjr vjs vjt vju vjv vjw vjx vjy vjz vk0 vk1 vk2 " +
  "vk3 vk4 vk5 vk6 vk7 vk8 vk9 vka vkb vkc vkg vkh vki vkj vkk vkl vkm vkn vko vkp vkq vkr vks vkt vku vkv " +
  "vkw vkx vky vkz vl0 vl1 vl2 vl3 vl4 vl5 vl6 vl7 vl8 vl9 vla vlb vlc vld vle vlf vlg vlh vli vlj vlk vll " +
  "vlm vln vlo vlp vlq vlr"
).split(" ").map((c) => parseInt(c, 36)));
const READ_OUTSIDE = new Set((
  "9hh 9hj abr abu ajy aoe aq5 aqg aqu atf au2 aux b0j b2f b2r ba0 bb8 bf4 bf5 bfj bn4 bnu bny boa bpq bpx " +
  "bsu buo c07 c0o c0q c2c c40 c48 c6q c92 c98 cck cfg ci7 cm8 cpi cry csl csu cwv da1 dc3 dcm del dep df6 " +
  "dfn dli dln dm0 dm3 dm4 drj dsm dsr dt6 dtg e1v e3d ed6 ed8 ee0 eil eir f4v f4w f4y f83 f84 f85 f86 f87 " +
  "f88 f89 fce 2tes 2ueu 2vo0 2x0a 2x3n 33rf 353r 353s 35er 37q3 37ul 37wp 39yq 3a02 3a20 3bvb 3cip 3czx 3ddi " +
  "3dks 3ecc 3eht 3iex 3j7s 3jp4 3jpx 3jz4 3knd 3kuf 3kun 3kup 3kus 3lax 3on2 3on7 3ong 3qal 3qij 3qjb 3qr4 " +
  "3qra 3qs8 3rtu 3s4n 3s4o 3s53 3s54 3sa5 3shs 3skj 3skv 3sky 3sl9 3sp0 3spc 3spf 3srl 3svb 3svj 3svq 3svt " +
  "3swd 3swe 3sxi 3t0u 3t0v 3t0z 3t2f 3t2s 3t3w 3t3x 3t46 3t47 3t48 3t4a 3t4c 3t79 3t7a 3t7x 3t9p 3tex 3tfp " +
  "3tgm 3th5 3th8 3thi 3thm 3ti4 3tmg 3u13 3u5b 3u5e 3u64 3u6b 3uaj 3uk7 3ukn 3unr 3up5 3v3d 3v3e 3v6x 3v7u " +
  "3vf9 3vfd 3vg9 3vjw 3vk8 3vl0 3vo7 3vq3 3vq9 3vqc 3vyg 3vys 3vyv 3w3m 3w9f 3w9k 3w9t 3wa1 3wa3 3wa4 3wa5 " +
  "3wa7 3waq 3way 3waz 3wh8 3whb 3wkf 3wld 3wn1 3wt5 3wta 3wtd 3wtv 3wuf 3wui 3wv1 3x1e 3x1q 3x4t 3x61 3x9l " +
  "3x9p 3x9q 3x9t 3xa0 3xa1 3xa3 3xa7 3xa9 3xai 3xam 3xay 3xaz 3xb8 3xbd 3xbg 3xbj 3xbn 3xbq 3xbs 3xbw 3xdd " +
  "3xdr 3xds 3xe6 3xhy 3xi7 3xmd 3xme 3xml 3xmn 3xmq 3xmr 3xmy 3xqj 3xql 3xqn 3xqo 3xr3 3xr4 3xrc 3xrh 3xri " +
  "3xsl 3xug 3xui 3xur 3xuu 3xuy 3xx8 3xxk 3xxv"
).split(" ").map((c) => parseInt(c, 36)));

export function hanReadable(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return c >= 0x4e00 && c <= 0x9fff ? !UNREAD_BASIC.has(c) : READ_OUTSIDE.has(c);
}

export interface HanSong {
  names: StoredName[];
  artistNames: StoredName[];
  channel: string;
  workLanguage?: string | readonly string[];
  speechLanguage?: string | readonly string[];
}

const JAPANESE_ONLY = new Set("気駆広売読歩円図楽様沢戦鉄黒県駅闘発変桜険験剣検弾帰単拝経軽絵続縁転伝労営栄巣拡権歓観関薬対処価圧塩応涙隠稲悪圏鋭戻荘蔵臓斎斉歯粋酔砕雑捜挿焼暁渋獣縦従徳聴庁嬢譲醸壌錬恵渓継鶏頼覧竜両猟塁霊齢込畑峠匂辻働枠栃凪雫躾噺鰯籾麿");

const KANA = /[\p{sc=Hiragana}\p{sc=Katakana}]/u;
const HANGUL = /\p{sc=Hangul}/u;
const HAN = /\p{sc=Han}/gu;
const primary = (tag: string) => tag.split(/[-_]/)[0].toLowerCase();

const telling = (n: StoredName) => n.origin !== "generated" && n.role !== "translation"
  && (n.role !== "hint" || n.origin === "source" || n.origin === "youtube");

function declared(n: StoredName): "ja" | "zh" | "ko" | null {
  if ((n.origin !== "mb" && n.origin !== "split") || !telling(n)) return null;
  const lang = primary(n.lang);
  if (lang === "ja") return "ja";
  if (lang === "ko") return "ko";
  if (lang !== "zh" && lang !== "yue") return null;
  if (/^zh-Hani$/i.test(n.lang)) return null;
  if (/-pinyin$/i.test(n.lang)) return n.value.trim().split(/\s+/).length > 1 ? "zh" : null;
  return "zh";
}

const listOf = (x: string | readonly string[] | undefined) => (typeof x === "string" ? [x] : x ?? []);

export function hanLanguage(song: HanSong): "ja" | "zh" | null {
  const all = [...song.names, ...song.artistNames];
  const works = listOf(song.workLanguage);
  if (works.includes("jpn")) return "ja";
  if (works.includes("zho") || works.includes("yue")) return "zh";
  if (works.includes("kor")) return null;
  const texts = [song.channel, ...all.filter(telling).map((n) => n.value)];
  if (texts.some((t) => KANA.test(t))) return "ja";
  if (texts.some((t) => HANGUL.test(t))) return null;
  const heard = new Set(listOf(song.speechLanguage).map(primary).map((l) => (l === "yue" ? "zh" : l)).filter((l) => l === "ja" || l === "zh" || l === "ko"));
  if (heard.size === 1) {
    if (heard.has("ja")) return "ja";
    if (heard.has("zh")) return "zh";
    return null;
  }
  const said = new Set(all.map(declared));
  if (said.has("ko")) return null;
  if (said.has("ja")) return "ja";
  if (said.has("zh")) return "zh";
  for (const t of texts) for (const ch of t.match(HAN) ?? []) if (JAPANESE_ONLY.has(ch) || !hanReadable(ch)) return "ja";
  return null;
}

export function readLangOf(text: string, han: "ja" | "zh" | null): ReadLang | null {
  const s = scriptOf(text);
  if (s === "Kana") return "ja";
  if (s === "Hani") return han;
  if (s === "Hang") return "ko";
  return s === "Latn" || s === "Zyyy" ? null : "other";
}

const SEARCH_ONLY = new Set(["hint", "reading", "sort", "translation"]);

export function needsReading(names: StoredName[], field: NameField): boolean {
  const mine = names.filter((n) => n.field === field && n.origin !== "generated" && !SEARCH_ONLY.has(n.role));
  const translates = field === "title" ? translatesTitle(mine) : () => false;
  const latin = mine.some((n) => scriptOf(n.value) === "Latn" && !translates(n));
  return !latin && mine.some((n) => readLangOf(n.value, "zh") !== null);
}

export function readingNames(of: StoredName, r: Reading, lang: ReadLang, at = 0): StoredName[] {
  const base = { field: of.field, origin: "generated" as const, copy: of.copy, at };
  const out: StoredName[] = [];
  if (r.kana && lang === "ja") out.push({ ...base, value: r.kana, lang: "ja-Hira", role: "reading" });
  if (r.latin) {
    const tag = lang === "ja" ? "ja-Latn" : lang === "zh" ? "zh-Latn-pinyin" : lang === "ko" ? "ko-Latn"
      : `${primary(of.lang) || "und"}-Latn`;
    out.push({ ...base, value: r.latin, lang: tag, role: "" });
  }
  return out;
}
