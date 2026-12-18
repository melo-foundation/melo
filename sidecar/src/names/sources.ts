import type { LibraryTrack } from "../library";
import type { MbAlias, Recording } from "../songs/match";
import type { MbArtist } from "../metadata";
import { suggestMetadata, type NameSet } from "../metadata-heuristic";
import { creditLine, type Identity, type IdentityName } from "../songs/model";
import { declaredScripts, fold, langOf, readsAsName, scriptLanguage, scriptOf, splitTwoScripts, titleRole, type NameField, type NameOrigin, type NameRole, type StoredName } from "./model";

export interface LearnedNames { song: StoredName[]; artists: Array<{ owner: string; names: StoredName[] }>; workLanguage?: string }
export interface PagePair { channelId: string; app: string; original: string; lang: string }

const ORIGIN_OF: Record<string, NameOrigin> = {
  ytmusic: "ytm", musicbrainz: "mb", acoustid: "mb", deezer: "deezer", lastfm: "lastfm", file: "file", manual: "user",
  heuristic: "source",
};
const FIELDS: Array<[NameField, keyof NameSet]> = [["title", "cleanTitle"], ["artist", "artist"], ["album", "album"]];
const primary = (tag: string) => tag.split(/[-_]/)[0].toLowerCase();
const HL_TAG: Record<string, string> = { "zh-TW": "zh-Hant", iw: "he" };

export const ownCopyOf = (t: Pick<LibraryTrack, "id" | "source">) => `${t.source || "youtube"}:${t.id}`;

export interface TrackNamesOptions {
  previous?: StoredName[];
  uploaded?: string;
  words?: { title?: string; artist: string };
}

export function editedFields(t: LibraryTrack, previous: StoredName[] = [], words?: { title?: string; artist: string }): Set<NameField> {
  const m = t.metadata, out = new Set<NameField>();
  if (!m) return out;
  const guess = suggestMetadata(t.title ?? "", t.channel ?? "");
  const youtube: Record<NameField, Array<string | undefined>> = {
    title: [t.title, guess.cleanTitle, words?.title], artist: [t.channel, guess.artist, words?.artist], album: [],
  };
  for (const [field, key] of FIELDS) {
    const v = m[key];
    if (typeof v !== "string" || !v.trim()) continue;
    if (youtube[field].some((y) => y?.trim() === v.trim())) continue;
    if (previous.some((p) => p.origin !== "user" && p.field === field && p.value === v.trim())) continue;
    out.add(field);
  }
  return out;
}

export function namesOfTrack(t: LibraryTrack, appLang: string, at = 0, o: TrackNamesOptions = {}): StoredName[] {
  const own = ownCopyOf(t);
  const out = new Map<string, StoredName>();
  const add = (field: NameField, value: string | undefined, origin: NameOrigin, lang: string, role: NameRole, copy = own) => {
    const v = (value ?? "").trim(), key = `${field}\n${v}\n${origin}`;
    if (v && !(origin === "source" && out.get(key)?.role === "hint")) out.set(key, { field, value: v, lang, origin, role, copy, at });
  };
  add("title", t.title, "source", langOf(t.title ?? ""), "hint");
  if (!t.id.startsWith("local-")) add("artist", t.channel, "source", langOf(t.channel ?? ""), "hint");
  const m = t.metadata;
  if (m) {
    const origin = ORIGIN_OF[m.source ?? "heuristic"] ?? m.source ?? "source";
    const copy = origin === "file" ? `downloaded:${t.id}` : own;
    const edited = origin === "user" ? editedFields(t, o.previous, o.words) : undefined;
    const uploaded = o.uploaded ? fold(o.uploaded) : "";
    for (const [field, key] of FIELDS) {
      const v = m[key];
      if (typeof v !== "string") continue;
      const from: NameOrigin = edited && !edited.has(field) ? "source" : origin;
      if (from === "user") add(field, v, from, langOf(v), "", copy);
      else if (from === "ytm") add(field, v, from, langOf(v, { declared: appLang }), "original", copy);
      else if (from === "source" && field === "title" && uploaded && fold(v) !== uploaded)
        add(field, v, from, langOf(v, { declared: appLang }), "translation", copy);
      else add(field, v, from, langOf(v), "original", copy);
    }
    if (m.names) {
      const o = m.names.original ?? {}, a = m.names.app ?? {};
      const hl = scriptLanguage(`${t.title ?? ""} ${t.channel ?? ""} ${a.artist ?? ""} ${a.cleanTitle ?? ""}`);
      const asked = hl ? HL_TAG[hl] ?? hl : undefined;
      for (const [field, key] of FIELDS) {
        const ov = o[key], av = a[key];
        const resolved = av ? langOf(av, { declared: appLang }) : "";
        const same = !!av && !!ov && fold(av) === fold(ov);
        const inApp = primary(resolved) === primary(appLang);
        if (ov) add(field, ov, "ytm", same && inApp ? resolved : langOf(ov, { declared: asked }), "original");
        if (!av || same) continue;
        add(field, av, "ytm", appLang, field === "title" ? titleRole("ytm", resolved, false) : "");
      }
    }
  }
  for (const n of [...out.values()]) {
    if (n.field === "album" || (n.field === "title" && n.origin === "source" && n.role === "hint")) continue;
    for (const s of splitTwoScripts(n.value)) add(n.field, s.value, "split", s.lang, "", n.copy);
  }
  return [...out.values()];
}

function aliasRole(a: any, primaryScripts: Set<string>): NameRole {
  if (a.type === "Search hint" || a.type === "Legal name") return "hint";
  if (a.locale && a.primary !== true && romanisedIn(a.name, a.locale)) return "romanised";
  if (a.locale) return a.primary === true ? "" : "hint";
  return a.type === "Artist name" && !primaryScripts.has(scriptOf(a.name)) ? "" : "hint";
}

function romanisedIn(value: string, locale: string): boolean {
  return scriptOf(value) === "Latn" && !declaredScripts(locale.replace(/_/g, "-")).includes("Latn");
}

const liveAliases = (list: unknown): any[] => (Array.isArray(list) ? list : []).filter((a) => typeof a?.name === "string"
  && a.name.trim() && a.ended !== true && !a.end && !a["end-date"]);

function aliasesOf(list: unknown, field: NameField, at: number, japanese = false): StoredName[] {
  const out: StoredName[] = [];
  const live = liveAliases(list);
  const primaryScripts = new Set(live.filter((a) => a.locale && a.primary === true).map((a) => scriptOf(a.name)));
  for (const a of live) {
    const value = a.name.trim();
    const locale = typeof a.locale === "string" ? a.locale.replace(/_/g, "-") : "";
    const role = aliasRole(a, primaryScripts);
    const lang = role === "romanised" ? `${primary(locale)}-Latn` : langOf(value, locale ? { declared: locale } : { japanese });
    out.push({ field, value, lang, origin: "mb", role, copy: "", at });
  }
  return out;
}

const WORK_LANG: Record<string, string> = {
  jpn: "ja", zho: "zh", cmn: "zh", yue: "yue", kor: "ko", eng: "en", rus: "ru", ukr: "uk", ell: "el", ara: "ar",
  heb: "he", tha: "th", hin: "hi", spa: "es", fra: "fr", deu: "de", ita: "it", por: "pt",
};

function titleAliasesOf(list: unknown, title: string, lang: string, at: number): StoredName[] {
  const live = liveAliases(list), own = primary(lang);
  const loc = (a: any) => typeof a.locale === "string" ? a.locale.replace(/_/g, "-") : "";
  const primaryLocales = new Set(live.filter((a) => loc(a) && a.primary === true).map((a) => primary(loc(a))));
  const latinPrimary = [...primaryLocales].some((l) => l !== own && declaredScripts(l).includes("Latn"));
  const readable = scriptOf(title) === "Kana" || scriptOf(title) === "Hani";
  const loanword = /^[\p{sc=Katakana}ー・\s\P{L}]+$/u.test(title);
  const out: StoredName[] = [];
  for (const a of live) {
    const value = a.name.trim(), locale = loc(a), latin = scriptOf(value) === "Latn";
    let role: NameRole = "hint", tag = langOf(value, locale ? { declared: locale } : { japanese: own === "ja" });
    if (a.type === "Search hint") role = "hint";
    else if (locale && romanisedIn(value, locale)) [role, tag] = ["romanised", `${primary(locale)}-Latn`];
    else if (locale && primary(locale) === own) role = a.primary === true ? "" : "hint";
    else if (locale && latin && readable && !loanword && readsAsName(title, value)) [role, tag] = ["romanised", `${own}-Latn`];
    else if (locale) role = a.primary === true || !primaryLocales.has(primary(locale)) ? "translation" : "hint";
    else if (latin && readable && readsAsName(title, value)) [role, tag] = ["romanised", `${own}-Latn`];
    else if (latin && readable && !latinPrimary) [role, tag] = ["translation", /^[\x00-\x7f]*$/.test(value) ? "en" : "und-Latn"];
    out.push({ field: "title", value, lang: tag, origin: "mb", role, copy: "", at });
  }
  return out;
}

const titleLang = (title: string, workLanguage?: string) =>
  (workLanguage && WORK_LANG[workLanguage]) || langOf(title, { japanese: workLanguage === "jpn" });

export function shownAliases(list: unknown): string[] {
  return aliasesOf(list, "title", 0).filter((n) => n.role !== "hint" && n.role !== "romanised").map((n) => n.value);
}

export interface ArtistKind { type?: string; country?: string }

const FAMILY_FIRST = new Set(["KR", "KP", "CN", "TW", "HK", "MO", "SG"]);

function unsorted(sort: string, own: string, kind: ArtistKind): string {
  const m = /^([^,]+), ([^,]+)$/.exec(sort);
  if (!m) return sort.includes(",") ? "" : sort;
  const [, head, tail] = m;
  if (kind.type === "Group") return /^(the|a|an)$/i.test(tail) ? `${tail} ${head}` : "";
  if (kind.type === "Character") return `${head} ${tail}`;
  if (kind.type !== "Person") return "";
  const script = scriptOf(own), lang = primary(langOf(own));
  const familyFirst = kind.country === "JP" || FAMILY_FIRST.has(kind.country ?? "") || lang === "ja" || lang === "ko"
    || script === "Kana" || script === "Hani" || script === "Hang";
  return familyFirst ? `${head} ${tail}` : `${tail} ${head}`;
}

const sameWords = (a: string, b: string) => fold(a).split(/\s+/).sort().join(" ") === fold(b).split(/\s+/).sort().join(" ");

function creditNames(own: string, credited: string, aliases: unknown, at: number, sort = "",
                     kind: ArtistKind = {}): StoredName[] {
  const names: StoredName[] = [];
  if (own) names.push({ field: "artist", value: own, lang: langOf(own), origin: "mb", role: "original", copy: "", at });
  if (credited && fold(credited) !== fold(own))
    names.push({ field: "artist", value: credited, lang: langOf(credited), origin: "mb", role: "", copy: "", at });
  names.push(...aliasesOf(aliases, "artist", at).filter((n) => n.value !== own));
  const romanised = unsorted(sort.trim(), own, kind);
  if (own && romanised && scriptOf(own) !== "Latn" && scriptOf(romanised) === "Latn"
      && !names.some((n) => sameWords(n.value, romanised))) {
    const ownLang = primary(langOf(own));
    names.push({ field: "artist", value: romanised, lang: ownLang === "ja" || ownLang === "ko" ? `${ownLang}-Latn` : "und-Latn",
                 origin: "mb", role: "romanised", copy: "", at });
  }
  return names;
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function mbHitNames(rec: any, at = 0): LearnedNames {
  const artists: LearnedNames["artists"] = [];
  for (const c of Array.isArray(rec?.["artist-credit"]) ? rec["artist-credit"] : []) {
    const a = c?.artist, id = typeof a?.id === "string" ? a.id.toLowerCase() : "";
    if (!MBID.test(id)) continue;
    const own = typeof a.name === "string" ? a.name.trim() : "", credited = typeof c.name === "string" ? c.name.trim() : "";
    const sort = typeof a["sort-name"] === "string" ? a["sort-name"] : "";
    const kind = { type: typeof a.type === "string" ? a.type : undefined, country: typeof a.country === "string" ? a.country : undefined };
    artists.push({ owner: `artist:mb:${id}`, names: creditNames(own, credited, a.aliases, at, sort, kind) });
  }
  const title = typeof rec?.title === "string" ? rec.title.trim() : "";
  return { song: titleAliasesOf(rec?.aliases, title, titleLang(title), at), artists };
}

export function artistLookupNames(a: MbArtist, at = 0): { owner: string; names: StoredName[] } {
  return { owner: `artist:mb:${a.mbid}`, names: creditNames(a.name, "", a.aliases, at, a.sortName,
                                                            { type: a.type, country: a.country }) };
}

function recordingTitle(title: string, lang: string, work: string | undefined, song: StoredName[], at: number): StoredName[] {
  const japanese = work === "jpn", own = primary(lang);
  const tag = langOf(title, { declared: lang, japanese });
  const fits = (value: string) => scriptOf(value) === "Zyyy" || declaredScripts(lang).includes(scriptOf(value));
  const native = !work || !WORK_LANG[work] || fits(title) ? undefined
    : song.find((n) => n.role === "" && primary(n.lang) === own && fits(n.value));
  if (!native) return [{ field: "title", value: title, lang: tag, origin: "mb", role: "original", copy: "", at }];
  const read = scriptOf(title) === "Latn" && readsAsName(native.value, title);
  native.role = "original";
  return [{ field: "title", value: title, lang: read ? `${own}-Latn` : tag, origin: "mb", role: read ? "romanised" : "translation", copy: "", at }];
}

export function aliasNames(rec: Recording, copy: string, at = 0, workAliases: MbAlias[] = []): LearnedNames {
  const title = rec.title.trim(), lang = titleLang(title, rec.workLanguage);
  const seen = new Set<string>(title ? [fold(title)] : []);
  const song = [...titleAliasesOf(rec.aliases, title, lang, at), ...titleAliasesOf(workAliases, title, lang, at)]
    .filter((n) => !seen.has(fold(n.value)) && !!seen.add(fold(n.value))).map((n) => ({ ...n, copy }));
  if (title) song.push(...recordingTitle(title, lang, rec.workLanguage, song, at).map((n) => ({ ...n, copy })));
  const artists = rec.credits.filter((c) => MBID.test(c.mbid))
    .map((c) => ({ owner: `artist:mb:${c.mbid}`, names: creditNames(c.name, c.credited ?? "", c.aliases, at, c.sortName,
                                                                    { type: c.type, country: c.country }) }));
  return { song, artists, ...(rec.workLanguage ? { workLanguage: rec.workLanguage } : {}) };
}

const ROLE_OF: Record<string, NameRole> = { original: "original", translation: "translation", romanization: "romanised", alias: "hint" };

function latinOf(original: string): string {
  const own = primary(langOf(original, { japanese: true }));
  return own && own !== "und" && !declaredScripts(own).includes("Latn") ? `${own}-Latn` : "und-Latn";
}

function identityName(n: IdentityName, field: NameField, origin: string, at: number, original = ""): StoredName {
  const role = n.kind ? ROLE_OF[n.kind] : "";
  const lang = role === "romanised" ? n.lang ?? latinOf(original) : langOf(n.value, n.lang ? { declared: n.lang } : {});
  return { field, value: n.value, lang, origin, role, copy: "", at };
}

export function identityNames(a: Identity, origin: string, at = 0): LearnedNames {
  const title = a.names?.find((n) => n.field === "title" && n.kind === "original")?.value ?? a.title ?? "";
  const album = a.names?.find((n) => n.field === "album" && n.kind === "original")?.value ?? a.album ?? "";
  const song = (a.names ?? []).filter((n) => n.field !== "artist")
    .map((n) => identityName(n, n.field, origin, at, n.field === "album" ? album : title));
  const credits = a.credits ?? (a.artists ?? []).map((name) => ({ name, owner: "", names: [] }));
  const line = a.credit ?? credits.map((c) => c.name).join(", ");
  if (line) song.push({ field: "artist", value: line, lang: langOf(line), origin, role: "original", copy: "", at });
  const latin = credits.map((c) => scriptOf(c.name) === "Latn" || scriptOf(c.name) === "Zyyy" ? c.name
    : c.names.find((n) => n.kind === "romanization" && scriptOf(n.value) === "Latn")?.value);
  if (credits.length && latin.every(Boolean)) {
    const value = creditLine(credits.map((c, i) => ({ ...c, name: latin[i]! })));
    if (fold(value) !== fold(line)) song.push({ field: "artist", value, lang: latinOf(line), origin, role: "romanised", copy: "", at });
  }
  const artists = credits.filter((c) => c.owner).map((c) => ({
    owner: c.owner,
    names: [{ field: "artist" as const, value: c.name, lang: langOf(c.name, { japanese: true }), origin, role: "original" as NameRole, copy: "", at },
            ...c.names.map((n) => identityName(n, "artist", origin, at, c.name))],
  }));
  return { song, artists };
}

export function pageNames(name: string, original: string, appLang: string, at = 0): StoredName[] {
  const value = name.trim();
  return value ? [{ field: "artist", value, lang: langOf(value, { declared: original || appLang }), origin: "ytm",
                    role: original ? "original" : "", copy: "", at }] : [];
}

export function pairNames(p: PagePair, appLang: string, at = 0): StoredName[] {
  const out: StoredName[] = [];
  const original = p.original.trim(), app = p.app.trim();
  if (original) out.push({ field: "artist", value: original, lang: langOf(original, { declared: p.lang }), origin: "ytm", role: "original", copy: "", at });
  if (app && fold(app) !== fold(original))
    out.push({ field: "artist", value: app, lang: langOf(app, { declared: appLang }), origin: "ytm", role: "", copy: "", at });
  return out;
}

export function refiledMbTitles(stale: StoredName[], recordings: Array<{ copy: string; names: { title: string } }>,
                                workLangs: string[], at = 0): StoredName[] {
  const workLanguage = workLangs.length === 1 ? workLangs[0] : undefined;
  const aliases: MbAlias[] = stale.map((n) => ({ name: n.value, primary: true, ended: false,
                                                 ...(/^und\b/i.test(n.lang) || !n.lang ? {} : { locale: n.lang }) }));
  const copyOf = new Map(stale.map((n) => [fold(n.value), n.copy]));
  const own = workLanguage && WORK_LANG[workLanguage];
  const inWork = own ? stale.filter((n) => primary(n.lang) === own && declaredScripts(own).includes(scriptOf(n.value))) : [];
  if (!recordings.length && inWork.length === 1) recordings = [{ copy: inWork[0].copy, names: { title: inWork[0].value } }];
  return recordings.flatMap(({ copy, names }) => {
    const rec = { title: names.title, artists: [], keys: [], aliases, credits: [], ...(workLanguage ? { workLanguage } : {}) } as unknown as Recording;
    return aliasNames(rec, copy, at).song.map((n) => ({ ...n, copy: copyOf.get(fold(n.value)) ?? copy }));
  });
}
