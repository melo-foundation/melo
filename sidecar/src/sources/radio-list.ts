export const LIST_EXT = /\.(pls|m3u|m3u8|xspf)$/i;
export const LIST_TYPE = /^(audio\/(x-)?scpls|audio\/(x-)?mpegurl|application\/(vnd\.apple\.mpegurl|x-mpegurl|xspf\+xml|pls\+xml))$/i;

export interface ListEntry { url: string; title: string }
export interface HlsList { kind: "hls"; live: boolean; variants: string[] }
export interface StreamList { kind: "list"; title: string; entries: ListEntry[] }

const MAX_ENTRIES = 20;

const web = (raw: string, base: string): string => {
  try { const u = new URL(raw.trim(), base); return u.protocol === "http:" || u.protocol === "https:" ? u.href : ""; }
  catch { return ""; }
};
const xmlText = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, "&").trim();

export function parseList(text: string, base: string): HlsList | StreamList | null {
  const t = text.replace(/^﻿/, "");
  if (/^\s*\[playlist\]/i.test(t)) {
    const files = new Map<number, string>(), titles = new Map<number, string>();
    for (const line of t.split(/\r?\n/)) {
      const m = /^\s*(file|title)(\d+)\s*=\s*(.*)$/i.exec(line);
      if (!m) continue;
      (m[1].toLowerCase() === "file" ? files : titles).set(Number(m[2]), m[3].trim());
    }
    const entries = [...files.keys()].sort((a, b) => a - b)
      .map((n) => ({ url: web(files.get(n)!, base), title: titles.get(n) ?? "" })).filter((e) => e.url);
    return entries.length ? { kind: "list", title: "", entries: entries.slice(0, MAX_ENTRIES) } : null;
  }
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<playlist\b/i.test(t)) {
    const entries: ListEntry[] = [];
    for (const m of t.matchAll(/<track\b[^>]*>([\s\S]*?)<\/track>/gi)) {
      const loc = /<location>([\s\S]*?)<\/location>/i.exec(m[1]);
      const url = loc ? web(xmlText(loc[1]), base) : "";
      if (url) entries.push({ url, title: xmlText(/<title>([\s\S]*?)<\/title>/i.exec(m[1])?.[1] ?? "") });
      if (entries.length >= MAX_ENTRIES) break;
    }
    const head = t.replace(/<trackList\b[\s\S]*$/i, "");
    const title = xmlText(/<title>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? "");
    return entries.length ? { kind: "list", title, entries } : null;
  }
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.some((l) => /^#EXT-X-/i.test(l))) {
    const variants: string[] = [];
    for (let i = 0; i < lines.length; i++)
      if (/^#EXT-X-STREAM-INF/i.test(lines[i])) {
        const next = lines.slice(i + 1).find((l) => !l.startsWith("#"));
        const u = next ? web(next, base) : "";
        if (u) variants.push(u);
      }
    return { kind: "hls", live: !variants.length && !lines.some((l) => /^#EXT-X-ENDLIST/i.test(l)), variants };
  }
  const entries: ListEntry[] = [];
  let title = "";
  for (const l of lines) {
    const inf = /^#EXTINF:[^,]*,(.*)$/i.exec(l);
    if (inf) { title = inf[1].trim(); continue; }
    if (l.startsWith("#")) continue;
    if (l.startsWith("<")) return null;
    const url = /\s/.test(l) ? "" : web(l, base);
    if (!url) continue;
    entries.push({ url, title });
    title = "";
    if (entries.length >= MAX_ENTRIES) break;
  }
  return entries.length ? { kind: "list", title: "", entries } : null;
}
