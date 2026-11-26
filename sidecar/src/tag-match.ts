// How well a lookup's answer matches the track it was asked about: title,
// artist credits, rendition markers and length, folded into one score.

/** Lower-case words and digits only; accents dropped from Latin letters, "&" read as "and". */
export function normText(s: string): string {
  const out: string[] = [];
  let prev = "";
  for (const ch of (s || "").normalize("NFKD")) {
    if (/\p{M}/u.test(ch) && prev && prev.codePointAt(0)! < 0x250) continue;
    out.push(ch);
    prev = ch;
  }
  return out.join("").normalize("NFKC").toLowerCase().replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

/** A title without its brackets, version suffix or featured artists. */
export function baseTitle(s: string): string {
  return normText((s || "")
    .replace(/[(\[（【「『][^)\]）】」』]*[)\]）】」』]/g, " ")
    .replace(/\s+[-–—]\s+(\d{4}\s+)?(remaster(ed)?|radio edit|single version|from the first take).*$/i, "")
    .replace(/\s+(feat\.?|ft\.?)\s+.*$/i, ""));
}

/** The artists a credit names: "A & B feat. C" is A, B and C. */
export function credits(s: string): string[] {
  return (s || "").split(/\s*(?:,|&|、|\bx\b|\bfeat\.?|\bft\.?|\band\b|\bwith\b|\/)\s*/i)
    .map(normText).filter(Boolean);
}

/** Whether two credits share an artist. */
export function artistMatch(a: string, b: string): boolean {
  if (!normText(a) || !normText(b)) return false;
  if (normText(a) === normText(b)) return true;
  const theirs = new Set(credits(b));
  return credits(a).some((c) => theirs.has(c));
}

// A performance, not the studio recording: a live clip gets no album
const LIVE = /\b(live|unplugged|concert|festival|first take|home take|tiny desk)\b|ライブ|라이브|演唱会|演唱會/i;
// A different rendition of a song than its studio recording
const RENDITION = /\b(8[- ]?bit|chiptune|cover|remix|karaoke|instrumental|acoustic|nightcore|sped ?up|slowed|reverb|8d|loop|mix|playlist|full album|off ?vocal)\b|カラオケ|オフボーカル|歌ってみた/i;

export function isLive(title: string): boolean {
  return LIVE.test(title || "");
}

/** A video title that marks a live take outside the song's own name: "Live Forever" is a studio song. */
export function isLiveTake(videoTitle: string, songTitle: string): boolean {
  const song = baseTitle(songTitle);
  const rest = song ? ` ${normText(videoTitle)} `.replace(` ${song} `, " ") : normText(videoTitle);
  return isLive(rest);
}

export function isRendition(title: string): boolean {
  return RENDITION.test(title || "") || isLive(title);
}

/** Both are renditions or both are not: a live clip never takes the studio track, nor a studio upload a remix. */
export function renditionAgrees(asked: string, found: string): boolean {
  return isRendition(asked) === isRendition(found);
}

// spotDL's length score, exp(-0.1·Δs), which drops a candidate under 0.25: about 14 s apart
export const LENGTH_TOLERANCE_S = 14;

/** spotDL's length score in [0, 1]; null when either length is unknown. */
export function lengthScore(a?: number, b?: number): number | null {
  if (!(a && a > 0) || !(b && b > 0)) return null;
  return Math.exp(-0.1 * Math.abs(a - b));
}

/** False only when both lengths are known and further apart than the tolerance. */
export function lengthAgrees(a?: number, b?: number, tolerance = LENGTH_TOLERANCE_S): boolean {
  if (!(a && a > 0) || !(b && b > 0)) return true;
  return Math.abs(a - b) <= tolerance;
}

export interface MatchSide { title: string; artist: string; duration?: number }

// Picard's order of weights (title, then length, then artist), normalised; an
// unknown length counts half. A wrong artist alone scores 0.65, under the bar.
const W_TITLE = 0.45, W_ARTIST = 0.35, W_LENGTH = 0.2;
export const MIN_CONFIDENCE = 0.7;

/** 0 to 1: how sure a found track is the one asked about. 0 for another song, rendition or length. */
export function matchScore(asked: MatchSide, found: MatchSide, renditionOf: string = asked.title): number {
  const a = baseTitle(asked.title), f = baseTitle(found.title);
  if (!a || !f) return 0;
  let title = 0;
  if (a === f) title = 1;
  else if ((a.includes(f) || f.includes(a)) && Math.min(a.length, f.length) / Math.max(a.length, f.length) >= 0.6) title = 0.8;
  if (!title) return 0;
  if (!renditionAgrees(renditionOf, found.title)) return 0;
  if (!lengthAgrees(asked.duration, found.duration)) return 0;
  const artist = artistMatch(asked.artist, found.artist) ? 1 : 0;
  const length = lengthScore(asked.duration, found.duration) ?? 0.5;
  return Math.round((W_TITLE * title + W_ARTIST * artist + W_LENGTH * length) * 1000) / 1000;
}

// --- MusicBrainz: which release a recording is credited to ---

export interface MbRelease {
  id?: string; title?: string; date?: string; status?: string;
  "release-group"?: { id?: string; "primary-type"?: string; "secondary-types"?: string[] };
  "artist-credit"?: { name?: string }[];
}

/**
 * 0 an official studio album, 1 a single or EP, 2 another official release;
 * null for a compilation, live album, DJ mix, bootleg or Various Artists release.
 */
export function releaseClass(r: MbRelease): number | null {
  const rg = r["release-group"] || {};
  if ((rg["secondary-types"] || []).length) return null;
  if (r.status !== "Official") return null;
  if ((r["artist-credit"] || []).some((a) => a.name === "Various Artists")) return null;
  const t = rg["primary-type"];
  return t === "Album" ? 0 : t === "Single" || t === "EP" ? 1 : 2;
}

/** Whether a release is the lead artist's own: one with no credit counts as theirs. */
export function leadsRelease(r: MbRelease, lead?: string): boolean {
  const credit = (r["artist-credit"] || []).map((a) => a.name || "").join(", ");
  return !lead || !credit || artistMatch(credit, lead);
}

/** The release to tag with: the lead artist's own, then the best class, then the earliest date. */
export function pickRelease(releases: MbRelease[], lead?: string): MbRelease | null {
  let best: MbRelease | null = null, bestKey = "";
  for (const r of releases || []) {
    const cls = releaseClass(r);
    if (cls === null) continue;
    const key = `${leadsRelease(r, lead) ? 0 : 1}${cls}${r.date || "9999"}`;
    if (!best || key < bestKey) { best = r; bestKey = key; }
  }
  return best;
}
