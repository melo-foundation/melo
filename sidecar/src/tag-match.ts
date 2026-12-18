import { isVoiceSynth } from "./metadata-heuristic";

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

export function baseTitle(s: string): string {
  return normText((s || "")
    .replace(/[(\[（【「『][^)\]）】」』]*[)\]）】」』]/g, " ")
    .replace(/\s+[-–—]\s+(\d{4}\s+)?(remaster(ed)?|radio edit|single version|from the first take).*$/i, "")
    .replace(/\s+(feat\.?|ft\.?)\s+.*$/i, ""));
}

export function credits(s: string): string[] {
  return (s || "").normalize("NFKC").split(/\s*(?:,|&|、|×|\bx\b|\b(?:feat|ft)\b\.?|\band\b|\bwith\b|\/)\s*/i)
    .map(normText).filter(Boolean);
}

export function artistMatch(a: string, b: string): boolean {
  if (!normText(a) || !normText(b)) return false;
  if (normText(a) === normText(b)) return true;
  const [mine, theirs] = artistsToCompare(credits(a), credits(b));
  return mine.some((c) => theirs.some((t) => t === c || channelOf(c, t) || channelOf(t, c) || sameArtistByName(c, t)));
}

export function artistsToCompare(a: string[], b: string[]): [string[], string[]] {
  const people = (xs: string[]) => xs.filter((x) => !isVoiceSynth(x));
  const pa = people(a), pb = people(b);
  return pa.length || pb.length ? [pa, pb] : [a, b];
}

let storedArtistNames: (name: string) => string[] = () => [];
export function setArtistNames(read: ((name: string) => string[]) | undefined): void { storedArtistNames = read ?? (() => []); }

export function sameArtistByName(a: string, b: string): boolean {
  const x = channelText(a), y = channelText(b);
  if (!x || !y) return false;
  return x === y || storedArtistNames(a).some((n) => channelText(n) === y);
}

const GLUED_TAILS = ["ちゃんねる", "チャンネル", "オフイシャル", "vevo"];
const WORD_TAILS = ["ch", "channel", "official", "topic"];
const MAX_TAILS = 3;
const largeKana = (s: string) => s.replace(/[ぁぃぅぇぉゎァィゥェォヮ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 1));
const channelText = (s: string) => largeKana(normText(s));
const squashed = (s: string) => s.replace(/\s/g, "");

function channelBases(channel: string): Array<{ base: string; glued: boolean }> {
  const out: Array<{ base: string; glued: boolean }> = [];
  let now = [channelText(channel)];
  for (let i = 0; i < MAX_TAILS && now.length; i++) {
    const next: string[] = [];
    for (const c of now) {
      for (const tail of [...GLUED_TAILS, ...WORD_TAILS]) {
        if (!c.endsWith(tail)) continue;
        const left = c.slice(0, -tail.length), glued = GLUED_TAILS.includes(tail);
        if (!glued && left && !/(\s|[^\p{sc=Latin}\p{N}])$/u.test(left)) continue;
        const base = left.trim();
        if (!base) continue;
        out.push({ base, glued });
        next.push(base);
      }
    }
    now = next;
  }
  return out;
}

export function channelArtistNames(channel: string): string[] {
  return [...new Set(channelBases(channel).map((b) => b.base))];
}

export function channelOf(channel: string, artist: string): boolean {
  const c = squashed(channelText(channel)), a = squashed(channelText(artist));
  if (!c || !a) return false;
  if (c === a) return true;
  return channelBases(channel).some(({ base, glued }) => {
    const b = squashed(base);
    return a === b || (glued && a.startsWith(b) && c.startsWith(a));
  });
}

export const LIVE = /\b(live|unplugged|concert|festival|first take|home take|one take|tiny desk)\b|一発撮り|ライブ|라이브|演唱会|演唱會/i;
export const RENDITION = /\b(8[- ]?bit|chiptune|cover|remix|karaoke|instrumental|acoustic|nightcore|sped ?up|slowed|reverb|8d|loop|mix|playlist|full album|off ?vocal)\b|カラオケ|オフボーカル|歌ってみた/i;

export function isLive(title: string): boolean {
  return LIVE.test(title || "");
}

export function isLiveTake(videoTitle: string, songTitle: string): boolean {
  const song = baseTitle(songTitle);
  const rest = song ? ` ${normText(videoTitle)} `.replace(` ${song} `, " ") : normText(videoTitle);
  return isLive(rest);
}

export function isRendition(title: string): boolean {
  return RENDITION.test(title || "") || isLive(title);
}

export function renditionAgrees(asked: string, found: string): boolean {
  return isRendition(asked) === isRendition(found);
}

export const LENGTH_TOLERANCE_S = 14;

export function lengthScore(a?: number, b?: number): number | null {
  if (!(a && a > 0) || !(b && b > 0)) return null;
  return Math.exp(-0.1 * Math.abs(a - b));
}

export function lengthAgrees(a?: number, b?: number, tolerance = LENGTH_TOLERANCE_S): boolean {
  if (!(a && a > 0) || !(b && b > 0)) return true;
  return Math.abs(a - b) <= tolerance;
}

export interface MatchSide { title: string; artist: string; duration?: number }

const W_TITLE = 0.45, W_ARTIST = 0.35, W_LENGTH = 0.2;
export const MIN_CONFIDENCE = 0.7;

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

export interface MbRelease {
  id?: string; title?: string; date?: string; status?: string;
  "release-group"?: { id?: string; "primary-type"?: string; "secondary-types"?: string[] };
  "artist-credit"?: { name?: string }[];
}

export function releaseClass(r: MbRelease): number | null {
  const rg = r["release-group"] || {};
  if ((rg["secondary-types"] || []).length) return null;
  if (r.status !== "Official") return null;
  if ((r["artist-credit"] || []).some((a) => a.name === "Various Artists")) return null;
  const t = rg["primary-type"];
  return t === "Album" ? 0 : t === "Single" || t === "EP" ? 1 : 2;
}

export function leadsRelease(r: MbRelease, lead?: string): boolean {
  const credit = (r["artist-credit"] || []).map((a) => a.name || "").join(", ");
  return !lead || !credit || artistMatch(credit, lead);
}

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
