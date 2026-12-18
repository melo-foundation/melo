import { declaredScripts, fold, kindOf, readsAsName, scriptOf, spellsKana, type NameField, type StoredName } from "./model";
import type { NameEntry } from "../settings";
import { DETAILS_DEFAULT, rankOf, sourceIdOf } from "../claims/rank";

const SEARCH_ONLY = new Set(["hint", "reading", "sort"]);

export interface NameOrder { rank(n: Pick<StoredName, "origin" | "copy">): number }

const WITHIN: string[] = ["file", "mb", "ytm", "youtube", "deezer", "lastfm", "split", "source"];

export function nameRank(order: readonly string[], identifiers: Iterable<string> = []): (n: Pick<StoredName, "origin" | "copy">) => number {
  const rank = rankOf(order, identifiers);
  return (n) => n.origin === "user" ? -1 : n.origin === "generated" ? 1e6
    : rank(sourceIdOf(n.origin, n.copy)) + ((WITHIN.indexOf(n.origin) + 1) || WITHIN.length) / 100;
}
export const DEFAULT_ORDER: NameOrder = { rank: nameRank(DETAILS_DEFAULT) };

const primary = (tag: string) => tag.split(/[-_]/)[0].toLowerCase();
const scriptSubtag = (tag: string) => /^[a-z]{4}$/i.test(tag.split(/[-_]/)[1] ?? "") ? tag.split(/[-_]/)[1] : "";

function best(names: StoredName[], o: NameOrder): StoredName | undefined {
  let out: StoredName | undefined, rank = Infinity;
  for (const n of names) {
    const r = o.rank(n);
    if (r < rank) [out, rank] = [n, r];
  }
  return out;
}

function lastEdit(shown: StoredName[]): StoredName | undefined {
  let out: StoredName | undefined;
  for (const n of shown) if (n.origin === "user" && (!out || n.at >= out.at)) out = n;
  return out;
}

function inAppLanguage(n: StoredName, appLang: string): boolean {
  const usual = declaredScripts(appLang);
  const lang = primary(n.lang), sub = scriptSubtag(n.lang);
  if (lang === "und") return !!sub && usual.includes(declaredScripts(n.lang)[0]);
  return lang === primary(appLang) && (!sub || usual.includes(declaredScripts(n.lang)[0]));
}

const readingTag = (tag: string) => scriptSubtag(tag) === "Latn" && primary(tag) !== "und";

const whole = (n: StoredName) => n.origin !== "generated" && n.origin !== "split" && n.role !== "romanised";

export function topOriginal(names: StoredName[], field: NameField, o: NameOrder = DEFAULT_ORDER): StoredName | undefined {
  return best(names.filter((n) => n.field === field && whole(n) && n.role === "original"), o);
}

const TOLD = new Set(["Kana", "Hani"]);

export function translatesTitle(names: StoredName[], o: NameOrder = DEFAULT_ORDER): (n: StoredName) => boolean {
  const top = topOriginal(names, "title", o);
  if (!top || !TOLD.has(scriptOf(top.value))) return () => false;
  const words = ` ${fold(top.value)} `;
  return (n) => n.field === "title" && n !== top && n.role !== "romanised" && n.origin !== "generated"
    && scriptOf(n.value) === "Latn" && !words.includes(` ${fold(n.value)} `) && kindOf({ ...n, role: "" }, [top]) === "translation";
}

function latin(names: StoredName[], field: NameField, generated: boolean, o: NameOrder): StoredName | undefined {
  const translates = field === "title" ? translatesTitle(names, o) : () => false;
  const real = names.filter((n) => n.origin !== "generated" && scriptOf(n.value) === "Latn" && n.role !== "translation"
    && !translates(n));
  const named = real.filter((n) => n.role !== "romanised");
  const own = best(named.filter((n) => n.role === "original"), o)
    ?? (field === "artist" ? best(named, o) : best(named.filter((n) => readingTag(n.lang)), o));
  return own ?? best(real.filter((n) => n.role === "romanised"), o) ?? best(named, o)
    ?? (generated ? best(names.filter((n) => n.origin === "generated" && scriptOf(n.value) === "Latn"), o) : undefined);
}

const NATIVE_SCRIPTS = new Set(["Kana", "Hani", "Hang"]);
const SEVERAL = /[,&×、／/]|\s(?:feat\.?|ft\.?|x|with)\s/i;
const OWN_WORD = new Set(["mb", "file", "user"]);

export function filedArtists(names: StoredName[]): StoredName[] {
  const originals = names.filter((n) => n.field === "artist" && n.role === "original" && !SEVERAL.test(n.value));
  const native = originals.filter((n) => NATIVE_SCRIPTS.has(scriptOf(n.value)));
  const latin = originals.filter((n) => !OWN_WORD.has(n.origin) && scriptOf(n.value) === "Latn");
  if (!native.length || !latin.length || originals.some((n) => n.origin === "mb" && scriptOf(n.value) === "Latn")) return names;
  const uploader = names.filter((n) => (n.origin === "source" || n.origin === "youtube") && n.role === "hint").map((n) => fold(n.value));
  const writes = (v: string) => uploader.filter((u) => ` ${u} `.includes(` ${fold(v)} `) || (!/^[\x00-\x7f]*$/.test(v) && u.includes(fold(v))));
  const sameArtist = (l: StoredName, n: StoredName) => readsAsName(n.value, l.value)
    || writes(n.value).some((u) => writes(l.value).includes(u));
  const ofNative = native.filter((n) => n.origin === "mb" || writes(n.value).length);
  const refile = new Set(latin.filter((l) => ofNative.some((n) => sameArtist(l, n))));
  return refile.size ? names.map((n) => (refile.has(n) ? { ...n, role: "" } : n)) : names;
}

const shownOf = (names: StoredName[], field: NameField, generated: boolean) =>
  (field === "artist" ? filedArtists(names) : names)
    .filter((n) => n.field === field && !SEARCH_ONLY.has(n.role) && (generated || n.origin !== "generated"));

function atEntry(shown: StoredName[], field: NameField, entry: NameEntry, list: NameEntry[], appLang: string, generated: boolean, o: NameOrder) {
  const real = shown.filter(whole);
  const inApp = entry === "app" ? real.filter((n) => inAppLanguage(n, appLang)) : [];
  return entry === "app" ? best(inApp.filter((n) => primary(n.lang) === primary(appLang)), o) ?? best(inApp, o)
    : entry === "latin" ? latin(shown, field, generated && usesGenerated(list), o)
    : best(real.filter((n) => n.role === "original"), o);
}

export interface Picked { name: StoredName; entry?: NameEntry }

function byKind(shown: StoredName[], field: NameField, list: NameEntry[], appLang: string, generated: boolean, o: NameOrder): Picked | undefined {
  for (const entry of list) {
    const hit = atEntry(shown, field, entry, list, appLang, generated, o);
    if (hit) return { name: hit, entry };
  }
  const rest = best(shown.filter(whole), o), entry = rest && ENTRY_OF[kindOf(rest, shown)];
  return rest && { name: rest, ...(entry ? { entry } : {}) };
}
const ENTRY_OF: Record<string, NameEntry> = { original: "original", romanization: "latin", translation: "app" };

function choose(names: StoredName[], field: NameField, list: NameEntry[], appLang: string, generated: boolean,
                o: NameOrder): Picked | undefined {
  const shown = shownOf(names, field, generated);
  const user = lastEdit(shown);
  if (user) return { name: user };
  return byKind(shown, field, list, appLang, generated, o);
}

export function pick(names: StoredName[], field: NameField, list: NameEntry[], appLang: string,
                     o: NameOrder = DEFAULT_ORDER): StoredName | undefined {
  return choose(names, field, list, appLang, true, o)?.name;
}

export function pickWithEntry(names: StoredName[], field: NameField, list: NameEntry[], appLang: string,
                              o: NameOrder = DEFAULT_ORDER): Picked | undefined {
  return choose(names, field, list, appLang, true, o);
}

export function pickAt(names: StoredName[], field: NameField, entry: NameEntry, list: NameEntry[], appLang: string,
                       generated = true, o: NameOrder = DEFAULT_ORDER): StoredName | undefined {
  const shown = shownOf(names, field, generated);
  return lastEdit(shown) ?? atEntry(shown, field, entry, list, appLang, generated, o);
}

export function pickReal(names: StoredName[], field: NameField, list: NameEntry[], appLang: string,
                         o: NameOrder = DEFAULT_ORDER): StoredName | undefined {
  return choose(names, field, list, appLang, false, o)?.name;
}

function readingOf(shown: StoredName, names: StoredName[]): StoredName | undefined {
  const spells = names.filter((n) => n.field === shown.field && n.lang === "ja-Hira" && !!n.value && spellsKana(n.value, shown.value));
  return spells.find((n) => n.copy === shown.copy) ?? spells[0];
}

export function sortKey(shown: StoredName | undefined, names: StoredName[], fallback: string): string {
  const reading = shown && primary(shown.lang) === "ja" && scriptOf(shown.value) !== "Latn" ? readingOf(shown, names) : undefined;
  return fold(reading?.value ?? shown?.value ?? fallback);
}

export function usesGenerated(list: NameEntry[]): boolean {
  return list.indexOf("latin") < list.indexOf("original");
}
