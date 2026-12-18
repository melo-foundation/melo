import type { MusicWords } from "../library-db";
import type { LibraryTrack } from "../library";
import { classify } from "../songs/match";
import { baseTitle, isRendition, normText } from "../tag-match";
import { fold, langOf, scriptOf, splitTwoScripts, type StoredName } from "./model";
import { ownCopyOf } from "./sources";

const TRACK_TYPES = new Set(["ATV", "OMV", "OFFICIAL_SOURCE_MUSIC"]);
const VIDEO_MARKS = /\s*[([【][^)\]】]*(official|video|audio|remaster|4k|hd|m\/v|mv)[^)\]】]*[)\]】]/gi;
const PAIRED = /^\s*(.*?\S)\s+-\s+(\S.*?)\s*$/;

export interface TrackWords { title?: string; translation?: string; romanized?: string; artist: string }

export interface VideoText { raw: string; title: string; channel: string }

function occurs(needle: string, hays: string[]): boolean {
  const n = normText(needle);
  if (!n) return false;
  if (/^[\x00-\x7f]*$/.test(n)) return hays.some((h) => ` ${h} `.includes(` ${n} `));
  const squash = n.replace(/\s+/g, "");
  return hays.some((h) => h.replace(/\s+/g, "").includes(squash));
}

export function trackWords(type: string | undefined, w: MusicWords | undefined, video?: VideoText): TrackWords | undefined {
  if (!w || !TRACK_TYPES.has(type ?? "")) return undefined;
  const whole = w.title.replace(VIDEO_MARKS, "").trim();
  const artist = (w.artist || (w.artists ?? []).join(", ")).trim();
  if (!whole || !artist) return undefined;
  const people = new Set([artist, ...(w.artists ?? []), video?.channel ?? ""].map(fold).filter(Boolean));
  const said = video ? [video.raw, video.title].map(fold).filter(Boolean) : [];
  if (said.includes(fold(whole)) || said.includes(fold(w.title)) || people.has(fold(whole))) return { artist };
  let out: TrackWords = { title: whole, artist };
  const m = PAIRED.exec(whole);
  if (m) {
    const [a, b] = [m[1], m[2]], sa = scriptOf(a), sb = scriptOf(b);
    if (sa !== "Zyyy" && sb !== "Zyyy" && (sa === "Latn") !== (sb === "Latn") && !people.has(fold(a)) && !people.has(fold(b))
        && classify(a, "").kind === "unknown" && classify(b, "").kind === "unknown") {
      const reading = splitTwoScripts(`${a} (${b})`).find((x) => x.reading)?.value;
      out = { title: a, ...(reading === b ? { romanized: b } : { translation: b }), artist };
    }
  }
  if (!video) return out;
  if (isRendition(whole) && !isRendition(video.raw) && !isRendition(video.title)) return undefined;
  const hays = [video.raw, video.title].map(baseTitle).filter(Boolean);
  const titles = [out.title!, out.translation, out.romanized].filter((x): x is string => !!x);
  if (!titles.some((x) => occurs(baseTitle(x), hays))) return undefined;
  if (!out.translation && !out.romanized && scriptOf(out.title!) === "Latn" && scriptOf(video.raw) !== "Latn"
      && scriptOf(video.raw) !== "Zyyy" && !occurs(baseTitle(out.title!), [baseTitle(video.raw)]))
    return { translation: out.title, artist };
  return out;
}

export function musicNames(t: Pick<LibraryTrack, "id" | "source">, w: TrackWords, appLang: string, at: number): StoredName[] {
  const copy = ownCopyOf(t), out: StoredName[] = [];
  const add = (field: StoredName["field"], value: string, lang: string, role: StoredName["role"], origin: StoredName["origin"] = "youtube") => {
    if (value && !out.some((n) => n.field === field && n.origin === origin && fold(n.value) === fold(value)))
      out.push({ field, value, lang, origin, role, copy, at });
  };
  if (w.title) add("title", w.title, langOf(w.title), "original");
  if (w.translation) add("title", w.translation, langOf(w.translation, { declared: appLang }), "translation");
  if (w.romanized && w.title)
    add("title", w.romanized, splitTwoScripts(`${w.title} (${w.romanized})`).find((x) => x.reading)?.lang ?? langOf(w.romanized), "", "split");
  const byline = w.title && scriptOf(w.title) !== "Latn" && scriptOf(w.artist) === "Latn" ? "" : "original";
  add("artist", w.artist, langOf(w.artist, { declared: appLang }), byline);
  for (const [field, v] of [["title", w.title ?? ""], ["artist", w.artist]] as const)
    for (const s of splitTwoScripts(v)) add(field, s.value, s.lang, "", "split");
  return out;
}
