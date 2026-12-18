export interface SourceGroups { group: Readonly<Record<string, number>>; identifier: number; other: number }

export const DETAILS_DEFAULT = ["musicbrainz", "vocadb", "ytmusic", "deezer", "acoustid", "youtube", "file"];
const DETAILS: SourceGroups = { group: { musicbrainz: 0, vocadb: 1, ytmusic: 2, deezer: 3, acoustid: 4, lastfm: 5, youtube: 7, file: 8 },
                                identifier: 6, other: 9 };

export const ART_SOURCES_DEFAULT = ["file", "youtube", "deezer", "ytmusic", "musicbrainz", "vocadb", "acoustid"];
export const ART_SOURCES: SourceGroups = {
  group: { file: 0, youtube: 1, deezer: 2, ytmusic: 3, musicbrainz: 4, vocadb: 5, acoustid: 6, lastfm: 7, soundcloud: 10, web: 11 },
  identifier: 8, other: 9 };

const groupOf = (id: string, identifiers: ReadonlySet<string>, g: SourceGroups) =>
  g.group[id] ?? (identifiers.has(id) ? g.identifier : g.other);

export function sourceOrder(g: SourceGroups, base: readonly string[], stored: unknown, ids: readonly string[],
                            identifiers: Iterable<string>): string[] {
  const idf = new Set(identifiers);
  const out = Array.isArray(stored) ? [...new Set(stored.filter((x): x is string => typeof x === "string" && x !== ""))] : [];
  const missing = [...new Set([...base, ...ids])].filter((id) => !out.includes(id));
  for (const id of missing.sort((a, b) => groupOf(a, idf, g) - groupOf(b, idf, g))) out.splice(placeOf(out, id, idf, g), 0, id);
  return out;
}

export function detailsOrder(stored: unknown, ids: readonly string[] = DETAILS_DEFAULT, identifiers: Iterable<string> = []): string[] {
  return sourceOrder(DETAILS, DETAILS_DEFAULT, stored, ids, identifiers);
}

export function artSourcesOrder(stored: unknown, ids: readonly string[] = ART_SOURCES_DEFAULT, identifiers: Iterable<string> = []): string[] {
  return sourceOrder(ART_SOURCES, ART_SOURCES_DEFAULT, stored, ids, identifiers);
}

function placeOf(order: readonly string[], id: string, idf: ReadonlySet<string>, g: SourceGroups): number {
  const k = groupOf(id, idf, g);
  for (let i = order.length - 1; i >= 0; i--) if (groupOf(order[i], idf, g) <= k) return i + 1;
  return 0;
}

export function rankOf(order: readonly string[], identifiers: Iterable<string> = [], g: SourceGroups = DETAILS): (id: string) => number {
  const at = new Map(order.map((id, i) => [id, i])), idf = new Set(identifiers);
  return (id) => at.get(id) ?? placeOf(order, id, idf, g) - 1 + (groupOf(id, idf, g) + 1) / 100;
}

export function sourceOfCopy(copy: string): string {
  const i = copy.indexOf(":"), s = i < 0 ? "" : copy.slice(0, i);
  return s === "downloaded" || copy.slice(s.length + 1).startsWith("local-") ? "file" : s || "youtube";
}

const ID_OF: Record<string, string> = { mb: "musicbrainz", ytm: "ytmusic" };
const OWN_TEXT = new Set(["heuristic", "source", "split"]);

export function sourceIdOf(origin: string, copy: string): string {
  if (OWN_TEXT.has(origin)) return copy ? sourceOfCopy(copy) : "youtube";
  return ID_OF[origin] ?? origin;
}
