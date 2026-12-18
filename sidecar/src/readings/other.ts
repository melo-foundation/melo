import anyAscii from "any-ascii";
import { pinyin } from "pinyin-pro";
import { tidyLatin } from "./tidy";
import { romanize } from "@romanize/korean";

function hangulLatin(run: string): string {
  try { return romanize(run).toLowerCase().replace(/lr/g, "ll"); } catch { return anyAscii(run).toLowerCase(); }
}

export type ReadLang = "ja" | "zh" | "ko" | "other";
export interface ReadItem { text: string; lang: ReadLang }
export interface Reading { kana?: string; latin?: string }

const HAN = /\p{sc=Han}/u;
const cap = (s: string) => s.replace(/^([^\p{L}\p{N}]*)([a-z])/u, (_, p, c) => p + c.toUpperCase());

const SYLLABLE_RUNS = /(\p{sc=Han}+)|([^\p{sc=Han}]+)/gu;

export function readChinese(text: string): Reading | null {
  const parts: string[] = [];
  for (const m of text.matchAll(SYLLABLE_RUNS)) {
    if (m[2]) { parts.push(m[2]); continue; }
    const syllables = pinyin(m[1], { toneType: "none", type: "array" });
    if (syllables.some((s) => !s || HAN.test(s))) return null;
    const run = syllables.map(cap).join(" ");
    const prev = parts[parts.length - 1];
    parts.push(prev && /[\p{L}\p{N}]$/u.test(prev) ? ` ${run}` : run);
    const after = text.slice((m.index ?? 0) + m[1].length);
    if (/^[\p{L}\p{N}]/u.test(after) && !HAN.test(after[0])) parts.push(" ");
  }
  const latin = tidyLatin(parts.join(""));
  return latin ? { latin } : null;
}

export function readOther(text: string): Reading | null {
  if (HAN.test(text)) return null;
  const latin = text.replace(/\p{sc=Hangul}+/gu, (run) => cap(hangulLatin(run)));
  const out = anyAscii(latin).replace(/\s+/g, " ").trim();
  return out ? { latin: out } : null;
}

export function readItem(item: ReadItem): Reading | null {
  if (item.lang === "ja") return null;
  return item.lang === "zh" ? readChinese(item.text) : readOther(item.text);
}
