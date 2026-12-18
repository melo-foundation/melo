import type { LibraryTrack } from "../library";
import { suggestMetadata } from "../metadata-heuristic";
import { fold, langOf, splitTwoScripts, titleRole, type StoredName } from "./model";
import { namesOfTrack, ownCopyOf } from "./sources";
import type { VideoTitle } from "./youtube-title";
import { musicNames, type TrackWords } from "./music-words";

const CREDITS = /[/&×,]/;

export function cleanTitle(raw: string, author: string, channel: string): string | undefined {
  const clean = suggestMetadata(raw, channel || author, author).cleanTitle?.trim();
  if (!clean) return undefined;
  const f = fold(clean);
  const named = [channel, author].some((who) =>
    [fold(who), ...who.split(CREDITS).map(fold)].some((c) => ` ${c} `.includes(` ${f} `)));
  return named ? undefined : clean;
}

export function uploadedNames(t: LibraryTrack, a: VideoTitle, appLang: string, at: number, words?: TrackWords): StoredName[] | null {
  if (words?.title) return [...musicNames(t, words, appLang, at), ...uploaderHints(t, a, at, words.title)];
  const parsed = parsedNames(t, a, appLang, at);
  return words ? [...(parsed ?? []), ...musicNames(t, words, appLang, at)] : parsed;
}

function parsedNames(t: LibraryTrack, a: VideoTitle, appLang: string, at: number): StoredName[] | null {
  if (fold(a.title) === fold(t.title ?? "")) return null;
  const copy = ownCopyOf(t);
  const raw = a.title.trim(), clean = cleanTitle(raw, a.author, t.channel ?? "");
  const names: StoredName[] = [];
  const add = (value: string, lang: string, role: StoredName["role"], origin: StoredName["origin"] = "youtube") =>
    names.push({ field: "title", value, lang, origin, role, copy, at });
  if (clean) add(clean, langOf(clean), titleRole("youtube", langOf(clean), true));
  if (raw !== clean) add(raw, langOf(raw), "hint");
  for (const s of splitTwoScripts(clean ?? raw)) add(s.value, s.lang, "", "split");
  if (a.author.trim() && fold(a.author) !== fold(t.channel ?? ""))
    names.push({ field: "artist", value: a.author.trim(), lang: langOf(a.author), origin: "youtube", role: "hint", copy, at });
  if (clean) {
    const translated = cleanTitle(t.title ?? "", t.channel ?? "", t.channel ?? "");
    if (translated && fold(translated) !== fold(clean)) {
      add(translated, langOf(translated, { declared: appLang }), "translation");
    }
    names.push(...namesOfTrack(t, appLang, at, { uploaded: clean })
      .filter((n) => n.origin === "source" && n.field === "title" && n.role !== "original" && n.role !== "hint"));
  }
  return names;
}

function uploaderHints(t: LibraryTrack, a: VideoTitle, at: number, title: string): StoredName[] {
  const copy = ownCopyOf(t), raw = a.title.trim(), out: StoredName[] = [];
  if (raw && fold(raw) !== fold(title) && fold(raw) !== fold(t.title ?? ""))
    out.push({ field: "title", value: raw, lang: langOf(raw), origin: "youtube", role: "hint", copy, at });
  if (a.author.trim() && fold(a.author) !== fold(t.channel ?? ""))
    out.push({ field: "artist", value: a.author.trim(), lang: langOf(a.author), origin: "youtube", role: "hint", copy, at });
  return out;
}

export function uploadedOf(t: LibraryTrack, names: StoredName[]): VideoTitle | null {
  const copy = ownCopyOf(t), mine = names.filter((n) => n.copy === copy && n.origin === "youtube");
  const titles = mine.filter((n) => n.field === "title");
  const raw = titles.find((n) => n.role === "hint") ?? titles.find((n) => n.role !== "translation");
  if (!raw) return null;
  const author = mine.find((n) => n.field === "artist" && n.role === "hint")?.value ?? t.channel ?? "";
  return { title: raw.value, author };
}
