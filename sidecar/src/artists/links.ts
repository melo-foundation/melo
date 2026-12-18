import type { ArtistLinkRow, LibraryDb } from "../library-db";
import type { MbArtist } from "../metadata";
import { fold } from "../names/model";

export type LinkHow = "user" | "page" | "mb-url" | "plugin-mbid" | "file-mbid" | "sound";
const HOW_RANK: Record<string, number> = { user: 0, page: 1, "mb-url": 2, "plugin-mbid": 3, "file-mbid": 4, sound: 5 };

export const CHANNEL = /^UC[\w-]{22}$/;
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const ownerOf = (source: string, id: string): string => `artist:${source}:${id}`;
export const mbOwner = (mbid: string): string => MBID.test(mbid) ? `artist:mb:${mbid}` : "";
export const ytOwner = (channel: string): string => CHANNEL.test(channel) ? `artist:yt:${channel}` : "";
export function nameOwner(name: string): string {
  const f = fold(String(name ?? "")).trim();
  return f ? `artist:n:${f}` : "";
}

export function parseOwner(owner: string): { source: string; id: string } | null {
  const m = /^artist:([^:]+):(.+)$/s.exec(String(owner ?? ""));
  return m ? { source: m[1], id: m[2] } : null;
}

const kindRank = (owner: string): number => {
  const s = parseOwner(owner)?.source;
  return s === "mb" ? 0 : s === "yt" ? 1 : s === "n" ? 3 : 2;
};
const byStrength = (a: string, b: string) => kindRank(a) - kindRank(b) || (a < b ? -1 : a > b ? 1 : 0);

export function groupIdOf(owners: string[]): string {
  return [...owners].sort(byStrength)[0] ?? "";
}

const pair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);

const CHANNEL_URL = /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/channel\/(UC[\w-]{22})\/?(?:[?#].*)?$/;
const YT_RELATIONS = new Set(["youtube", "youtube music"]);

export function mbUrlLinks(a: MbArtist): Array<[string, string, Record<string, unknown>]> {
  const mb = mbOwner(a.mbid);
  if (!mb) return [];
  const out: Array<[string, string, Record<string, unknown>]> = [];
  for (const u of a.urls ?? []) {
    if (!YT_RELATIONS.has(u.type)) continue;
    const m = CHANNEL_URL.exec(u.url);
    if (m && !out.some(([, b]) => b === ytOwner(m[1]))) out.push([mb, ytOwner(m[1]), { url: u.url, type: u.type }]);
  }
  return out;
}

type Db = Pick<LibraryDb, "putArtistLink" | "dropArtistLinks" | "artistLinksOf" | "putArtistApart" | "dropArtistApart"
                          | "artistApartOf" | "mbArtists" | "mbArtistOf">;

export class ArtistLinks {
  constructor(private db: Db) {}

  link(x: string, y: string, how: LinkHow, evidence: Record<string, unknown>, at: number): boolean {
    if (!parseOwner(x) || !parseOwner(y) || x === y) return false;
    if (how !== "user" && (kindRank(x) === 3 || kindRank(y) === 3)) return false;
    const [a, b] = pair(x, y);
    if (how === "user") this.db.dropArtistApart(a, b);
    return this.db.putArtistLink({ a, b, how, evidence, at });
  }

  apart(x: string, y: string, at: number): void {
    if (x === y) return;
    const [a, b] = pair(x, y);
    this.db.dropArtistLinks(a, b, "user");
    this.db.putArtistApart(a, b, at);
  }

  isApart(x: string, y: string): boolean {
    const [a, b] = pair(x, y);
    return this.db.artistApartOf([a]).some((p) => p.a === a && p.b === b);
  }

  noteMbArtist(a: MbArtist, at: number): void {
    for (const [x, y, ev] of mbUrlLinks(a)) this.link(x, y, "mb-url", ev, at);
  }

  backfillMb(at: number): void {
    for (const a of this.db.mbArtists()) this.noteMbArtist(a, at);
  }

  group(owner: string): string[] {
    const seen = new Set([owner]);
    const rows = new Map<string, ArtistLinkRow>();
    let frontier = [owner];
    while (frontier.length && seen.size < 500) {
      const next: string[] = [];
      for (const r of this.db.artistLinksOf(frontier)) {
        rows.set(`${r.a}\n${r.b}\n${r.how}`, r);
        for (const o of [r.a, r.b]) if (!seen.has(o)) { seen.add(o); next.push(o); }
      }
      frontier = next;
    }
    if (seen.size === 1) return [owner];
    const apart = this.db.artistApartOf([...seen]).filter((p) => seen.has(p.a) && seen.has(p.b));
    const set = new Map<string, Set<string>>([...seen].map((o) => [o, new Set([o])]));
    const ordered = [...rows.values()].sort((p, q) => (HOW_RANK[p.how] ?? 9) - (HOW_RANK[q.how] ?? 9) || p.at - q.at);
    for (const r of ordered) {
      const sa = set.get(r.a)!, sb = set.get(r.b)!;
      if (sa === sb) continue;
      if (apart.some((p) => (sa.has(p.a) && sb.has(p.b)) || (sa.has(p.b) && sb.has(p.a)))) continue;
      for (const o of sb) { sa.add(o); set.set(o, sa); }
    }
    const mine = set.get(owner)!;
    return [owner, ...[...mine].filter((o) => o !== owner).sort(byStrength)];
  }
}
