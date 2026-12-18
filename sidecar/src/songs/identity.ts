import type { LibrarySongStore, LibraryTrack } from "../library";
import { langOf, type StoredName } from "../names/model";
import { ownSong, type CopyData, type StoredCopy } from "../library-db";
import type { IdentitySettings } from "../settings";
import { normText } from "../tag-match";
import { suggestMetadata } from "../metadata-heuristic";
import { streamKey } from "./copies";
import { alikeVerdict, soundVerdict, strictScore, strictVerdict, STRICT_EXACT, type Print } from "./fingerprint";
import { againstSides, compareSongs, lengthApart, MATCH_RULES, musicVideoTitle, normalizeSide, officialVideo, recordingAliasTitles, songReadings, titlesMeetOf,
         uploaderName, wordsVerdict, type MatchSide, type Normalized, type Reading, type Verdict } from "./match";
import { MISS_TTL_MS } from "./matching";
import { readingsOf } from "./identifiers";
import { mergeSongs, separateCopy } from "./merge";
import { judge, rejudge, type Fact } from "./judge";
import { DEEZER, MAX_AKA, trustedHow, type Aka, type CopyRef, type LinkKind, type LinkedSound, type Recording, type SongKey, type SongLink, type StoredKey } from "./model";

export { identitySettingsOf, type IdentitySettings } from "../settings";

export interface Found { source: string; copy: CopyRef; side: MatchSide; linkKey?: true }
export interface MatchCall { signal?: AbortSignal; request?(): void }
export interface Matcher { source: string; usesKeys?: boolean; timeoutMs?: number; canary?(call?: MatchCall): Promise<boolean>; match(side: MatchSide, call?: MatchCall): Promise<Found[]> }

export type IdentityStore = LibrarySongStore;
export interface Considered { result: "merged" | "offered" | "apart" | "none"; songId: string }

export interface SoundPair { checked: boolean; verdict?: "same" | "different" | "unsure"; songId?: string; from?: string; suggested?: string }

export interface MatchTarget { side: MatchSide; copy?: string; held: Set<string> }
export interface LibrarySong { songId: string; copy: string; held: Set<string> }
export interface Shown { sources: string[]; video?: string }

export interface ScanPair {
  apart: boolean;
  vetoed: boolean;
  bothUser: boolean;
  recordingsDiffer: boolean;
  titlesAgree: boolean;
  suggested: boolean;
  video: boolean;
}

export interface IdentityDeps {
  store: IdentityStore; settings(): IdentitySettings; now(): number; log(m: string): void;
  privatePage?(url: string): boolean;
  hear?(songId: string): void;
  matchers?(): string[];
  renamed?(songId: string): void;
  judged?(songId: string): void;
  joined?(songId: string, copyKey: string): void;
  wordsOf?(songId: string, row: StoredCopy): { title: string; artist: string } | undefined;
}

export interface SoundWatch {
  soundPrinted(copyKey: string): void;
  soundShared(copyKey: string, holder: string, holderCopy?: string): void;
  soundLinked?(copyKey: string): void;
}

interface Member { key: string; track?: LibraryTrack; row?: StoredCopy; link: SongLink | null; offered: boolean; side: MatchSide; official: boolean }

const SOUND_LINKS_JUDGED = "soundLinksJudged";
const PAIRS = 1000;
const ownKey = (t: LibraryTrack) => `${t.source || "youtube"}:${t.id}`;
const streamSource = (t: LibraryTrack) => t.id.startsWith("local-") ? (t.youtubeId ? "youtube" : undefined) : t.source || "youtube";
const earliest = (ts: LibraryTrack[]) => ts.reduce((a, b) => (b.addedAt < a.addedAt ? b : a));
const fileKey = (t: LibraryTrack) => `downloaded:${t.id}`;
const keyOf = (f: { source: string; copy: { id: string } }) => `${f.source}:${f.copy.id}`;
export const splitKey = (key: string): [string, string] => {
  const at = key.indexOf(":");
  return at < 0 ? [key, ""] : [key.slice(0, at), key.slice(at + 1)];
};
function bracketed(title: string, english: string): string | undefined {
  for (const m of title.matchAll(/[(（]([^()（）]+)[)）]/g)) if (normText(m[1]) === english) return m[1];
  return undefined;
}

const splittable = (l: SongLink | null) => l?.kind === "own" || l?.kind === "key" || l?.kind === "likely";
const STRENGTH: Record<LinkKind, number> = { likely: 1, own: 2, key: 2, sound: 2, user: 3 };
const unproven = (l: SongLink | null) => l?.kind === "user" && l.sound !== "exact" && l.sound !== "likely";
const anchored = (m: Member) => !m.offered && (m.link ? m.link.kind !== "likely" && !(m.link.kind === "user" && m.link.sound === "different") : !!m.track);
const CHECKING = "checking";
const heldForPrint = (m: Member) => m.offered && m.row?.link.why === CHECKING;

type Track = { id: string; source?: string; title?: string; artists?: string[]; channel?: string; duration?: number; metadata?: LibraryTrack["metadata"] };

const OWN_TAGS = new Set<string | undefined>([undefined, "file", "manual", "heuristic", "ytmusic"]);
const ownTags = (t: Track) => t.metadata && OWN_TAGS.has(t.metadata.source) ? t.metadata : undefined;

function trackSide(t: Track, keys: StoredKey[] = []): MatchSide {
  const m = ownTags(t);
  const artists = m?.artist ? [m.artist] : Array.isArray(t.artists) ? t.artists : [];
  const duration = m?.duration ?? t.duration, mv = duration === t.duration && musicVideoTitle(t.title);
  return { title: m?.cleanTitle || t.title || "", artists, channel: t.channel, duration, ...(mv ? { mv } : {}), keys };
}
type Filed = { cleanTitle?: string; title: string; artist?: string; artists?: string[]; channel: string; key: string; lead: string };
const sameFields = (t: LibraryTrack, f: Filed) => f.title === t.title && f.channel === t.channel && f.artists === t.artists
  && f.cleanTitle === t.metadata?.cleanTitle && f.artist === t.metadata?.artist;
const rowSide = (c: StoredCopy, keys: StoredKey[] = c.data.keys ?? []): MatchSide =>
  ({ title: c.data.title, artists: c.data.artists, ...(c.data.channel ? { channel: c.data.channel } : {}),
     duration: c.data.duration, videoType: c.data.videoType, ...(musicVideoTitle(c.data.title) ? { mv: true } : {}),
     ...(c.data.artistsMayBeUploaders ? { artistsMayBeUploaders: true } : {}), keys });
const dataOf = (f: Found, offered: boolean, privatePage?: (url: string) => boolean): CopyData => ({
  title: f.side.title, artists: f.side.artists ?? [], ...(f.side.channel ? { channel: f.side.channel } : {}),
  ...(f.side.duration !== undefined ? { duration: f.side.duration } : {}),
  ...(f.side.album ? { album: f.side.album } : {}),
  ...(f.copy.pageUrl ? { pageUrl: f.copy.pageUrl } : {}),
  ...(f.copy.pageUrl && (f.copy.privateLink || privatePage?.(f.copy.pageUrl)) ? { privateLink: true } : {}),
  ...(f.copy.thumbnail ? { thumbnail: f.copy.thumbnail } : {}),
  ...(f.copy.quality ? { listedQuality: f.copy.quality } : {}),
  ...(f.side.videoType ? { videoType: f.side.videoType } : {}),
  ...(f.side.artistsMayBeUploaders ? { artistsMayBeUploaders: true } : {}),
  ...(offered && f.side.keys?.length ? { keys: f.side.keys } : {}),
});
const looseKey = (n: Normalized) => n.title && n.artists[0] ? `${n.title}|${n.artists[0]}` : "";
const leadKey = (n: Normalized) => !n.title ? "" : (n.featured ? n.uploader?.[0] : undefined) ?? n.artists[0] ?? n.uploader?.[0] ?? "";
const LEAD_CAP = 200;
const versionsOf = (s: MatchSide) => normalizeSide(s).versions.join(",");
const withNames = (side: MatchSide, names: NonNullable<MatchSide["names"]>): MatchSide => names.length ? { ...side, names } : side;
const withAka = (side: MatchSide, aka: string[][]): MatchSide => aka.length ? { ...side, artistAka: aka } : side;
const recordingIds = (keys: StoredKey[]) => new Set(keys.filter((k) => k.kind === "mbid" && trustedHow(k.how)).map((k) => k.value));
const foundedAt = (s: IdentityStore, songId: string) => Math.min(...s.tracksOfSong(songId).map((t) => t.addedAt));

function keysLess(s: IdentityStore, songId: string, copy: string): StoredKey[] {
  const out = new Map<string, StoredKey>();
  for (const k of s.keyClaimsOfSong(songId)) {
    const id = `${k.kind}\n${k.value}`, was = out.get(id);
    if (k.copy !== copy && (!was || (trustedHow(k.how) && !trustedHow(was.how)))) out.set(id, k);
  }
  return [...out.values()];
}

function recordingsDiffer(...sets: StoredKey[][]): boolean {
  const ids = sets.map(recordingIds).filter((x) => x.size);
  return ids.some((a, i) => ids.slice(i + 1).some((b) => ![...a].some((v) => b.has(v))));
}

export class Identity {
  private loose = new Map<string, Set<string>>();
  private byLead = new Map<string, Set<string>>();
  private filed = new Map<string, Filed>();
  private pairs = new Map<string, Found[]>();
  private watch: SoundWatch | undefined;

  constructor(private d: IdentityDeps) {}

  watchSound(w: SoundWatch): void {
    this.watch = w;
  }

  reindex(): void {
    this.loose.clear();
    this.byLead.clear();
    this.filed.clear();
  }

  songOf(source: string, id: string): string {
    const held = this.songHolding(source, id);
    if (held) return held;
    if (this.d.settings().merge === "off") return ownSong(id);
    return this.live(ownSong(id));
  }

  songsOf(copies: Array<{ source: string; id: string }>): string[] {
    return copies.map((c) => this.songOf(c.source, c.id));
  }

  added(trackId: string, keys: StoredKey[] = []): string {
    const s = this.d.store, t = s.trackById(trackId);
    if (!t) throw new Error(`${trackId} is not in the library`);
    const own = ownSong(t.id);
    let song = t.songId || own;
    if (this.d.settings().merge === "off") return song;
    const row = s.storedCopy(t.source || "youtube", t.id);
    const founder = row?.state === "merged" && row.songId === own;
    const alone = s.tracksOfSong(own).length === 1;
    const fresh = song === own && alone && !s.keysOfSong(own).length
      && !s.copiesOfSong(own).some((c) => !(founder && c.source === row!.source && c.id === row!.id));
    const elsewhere = song === own && row?.state === "merged" && row.songId !== own ? row.songId : undefined;
    const into = elsewhere ?? (fresh ? this.emptyHolder(keys, own, ownKey(t), trackSide(t, keys)) : undefined);
    s.tx(() => {
      if (row && (row.state === "offered" || founder || row.songId === into)) s.dropCopy(row.source, row.id);
      if (into) {
        s.setSongOf([t.id], into, row?.songId === into ? row.link : null);
        if (alone) s.dropSongData(own);
      }
    });
    if (into) song = into;
    song = this.joinKeyHolder(t, song, keys);
    return this.pairByKeys(song, this.addKeys(song, keys, ownKey(t)));
  }

  private joinKeyHolder(t: LibraryTrack, song: string, keys: StoredKey[]): string {
    const s = this.d.store, side = trackSide(t, keys), mine = normalizeSide(side);
    for (const k of keys)
      for (const holder of s.songsOfKey(k)) {
        if (holder === song || !s.tracksOfSong(holder).length) continue;
        if (compareSongs(normalizeSide(this.sideOf(holder)), mine).level !== "exact") continue;
        const source = t.source || "youtube";
        const r = this.consider(holder, { source, copy: { source, id: t.id, media: source === "youtube" ? "both" : "sound" }, side });
        if (r.result === "merged") return r.songId;
      }
    return song;
  }

  keysOf(songId: string): StoredKey[] {
    return this.d.store.keysOfSong(songId);
  }

  sideOf(songId: string): MatchSide {
    const s = this.d.store, keys = s.keysOfSong(songId);
    const tracks = s.tracksOfSong(songId);
    const first = tracks.length ? undefined : s.copiesOfSong(songId)[0];
    const side = tracks.length ? trackSide(earliest(tracks), keys) : first ? this.uploadSide(songId, first, keys) : { title: "", keys };
    return withAka(withNames(side, this.namesOfSong(songId)), this.artistAliases(keys, side.artists ?? []));
  }

  private uploadSide(songId: string, row: StoredCopy, keys: StoredKey[]): MatchSide {
    const side = rowSide(row, keys);
    if (side.artists?.length || !side.title || !this.d.wordsOf) return side;
    const w = this.d.wordsOf(songId, row);
    if (!w?.title || (normText(w.title) === normText(side.title) && !w.artist)) return side;
    return { ...side, title: w.title, artists: w.artist ? [w.artist] : [] };
  }

  private artistAliases(keys: StoredKey[], artists: string[]): string[][] {
    const mbids = keys.filter((k) => k.kind === "mbid" && trustedHow(k.how)).map((k) => k.value);
    if (!mbids.length || !artists.length) return [];
    const recs = this.d.store.recordingsOf(mbids).map((r) => r.names);
    const out = artists.map((a) => {
      const names = new Set<string>();
      for (const r of recs) {
        const i = (r.artists ?? []).findIndex((x) => normText(x) === normText(a));
        for (const n of i < 0 ? [] : r.artistAliases?.[i] ?? []) if (normText(n) !== normText(a)) names.add(n);
      }
      return [...names];
    });
    while (out.length && !out[out.length - 1].length) out.pop();
    return out;
  }

  namesOfSong(songId: string, skip?: (n: StoredName) => boolean): NonNullable<MatchSide["names"]> {
    const out: NonNullable<MatchSide["names"]> = [], seen = new Set<string>();
    for (const n of this.d.store.namesOf(songId)) {
      if (n.origin === "generated" || n.role === "sort" || n.role === "reading" || skip?.(n)) continue;
      if (n.field === "album" || (n.field === "artist" && (n.role === "hint" || n.role === "romanised"))) continue;
      const k = `${n.field}\n${n.value}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(n.field === "title" ? { title: n.value } : { artists: [n.value] });
    }
    return out;
  }

  sidesOf(songId: string, except?: string): Normalized[] {
    const s = this.d.store, tracks = s.tracksOfSong(songId), rows = s.copiesOfSong(songId);
    const keys = except ? keysLess(s, songId, except) : s.keysOfSong(songId);
    const own = tracks.length ? ownKey(earliest(tracks)) : rows[0] && `${rows[0].source}:${rows[0].id}`;
    const sides: MatchSide[] = [{ ...this.sideOf(songId), keys }];
    for (const m of this.members(songId)) {
      if (!anchored(m) || m.key === own || m.key === except || (m.track && m.key !== ownKey(m.track))) continue;
      sides.push({ ...m.side, keys });
    }
    return sides.map(normalizeSide);
  }

  consider(asked: string, f: Found, o: { offerOnly?: boolean } = {}): Considered {
    const set = this.d.settings();
    if (set.merge === "off") return { result: "none", songId: asked };
    const s = this.d.store, key = keyOf(f), songId = this.live(asked);
    const done = (result: Considered["result"], song = songId): Considered => ({ result, songId: song });
    const here = this.members(songId), mine = here.find((m) => m.key === key);
    const held = mine && !mine.offered ? undefined : this.songHolding(f.source, f.copy.id);
    const other = held === songId ? undefined : held;
    const own = here.filter((m) => !m.offered).map((m) => m.key);
    const coming = other ? this.members(other).filter((m) => !m.offered).map((m) => m.key) : [key];
    if (coming.some((k) => s.apartOf(k).some((x) => own.includes(x)))) return done("apart");
    if (recordingsDiffer(s.keysOfSong(songId), other ? s.keysOfSong(other) : [], f.side.keys ?? [])) {
      this.d.log(`[identity] ${key} names another recording than ${songId}`);
      return done("none");
    }

    const sides = this.sidesOf(songId), theirs = normalizeSide(f.side);
    const { me } = againstSides(sides, theirs);
    const v: Verdict = this.verdictOf(songId, f, sides);
    this.noteEvidence(songId, key, me, theirs, v, f);
    if (v.level === "none") return done("none");
    const named = v.level === "likely" && (!!v.names || !!v.offer);
    let join = v.level === "exact" || (set.merge === "likely" && !named);
    let link: SongLink = v.why === "sound" && !v.offer ? { kind: "sound", why: "fingerprint", at: this.d.now() }
      : { kind: v.level === "exact" ? "key" : "likely", why: v.why, at: this.d.now() };
    let checking = false;
    if (v.held) join = false;
    if (o.offerOnly && !(mine && !mine.offered)) {
      if (other) return done("none");
      join = false;
      link = { kind: "likely", why: "tie", at: this.d.now() };
      s.putCopy({ songId, source: f.source, id: f.copy.id, state: "offered", link: mine?.offered ? mine.row!.link : link,
                  data: dataOf(f, true, this.d.privatePage), used: this.d.now() });
      return done("offered");
    }
    if (v.level === "likely" && !v.offer && (v.held || (set.merge === "likely" && lengthApart(me, theirs)))) {
      const sound = this.soundOf(songId, key, f.side);
      if (sound === "same") { link = { kind: "sound", why: "fingerprint", at: this.d.now() }; join = true; }
      else if (sound === "different") return this.refuse(songId, key, mine);
      else if (!named) { join = false; checking = true; link = { kind: "likely", why: CHECKING, at: this.d.now() }; }
    }

    if (mine && !mine.offered) {
      if (v.level === "exact" && mine.link?.kind === "likely") this.relink(songId, mine, link);
      if (v.level === "exact") this.confirmByKeys(songId, f.side, key);
      return done("merged");
    }
    if (other) {
      if ((!join && !checking) || (v.held && !join)) return done("none");
      const both = this.joined(songId, other);
      if (!both) return done("none");
      const [into, from] = both;
      const row = s.storedCopy(f.source, f.copy.id);
      const byWords: SongLink = { kind: "likely", why: "metadata", at: this.d.now() };
      s.tx(() => {
        if (mine?.offered) s.dropCopy(f.source, f.copy.id);
        this.merge(into, from, checking ? byWords : link);
        if (checking && row) this.hold(into, key, link);
      });
      this.addKeys(into, f.side.keys, key);
      if (checking) this.d.hear?.(into);
      return done(checking && row ? "offered" : "merged", into);
    }
    const kept = mine?.offered && !join ? mine.row!.link : link;
    s.tx(() => {
      s.putCopy({ songId, source: f.source, id: f.copy.id, state: join ? "merged" : "offered", link: kept,
                  data: dataOf(f, !join, this.d.privatePage), used: this.d.now() });
      if (join) this.addKeys(songId, f.side.keys, key);
    });
    if (join && link.kind !== "likely") this.confirmByKeys(songId, f.side, key);
    const byWords = kept.kind === "likely" && kept.why !== "sound";
    if (checking || (byWords && (join || set.merge === "exact"))) this.d.hear?.(songId);
    return done(join ? "merged" : "offered");
  }

  verdictOf(songId: string, f: Found, sides: Normalized[] = this.sidesOf(songId)): Verdict {
    const theirs = normalizeSide(f.side);
    const named = () => sides.some((me) => titlesMeetOf(me, theirs))
      || this.otherNames(songId).some((r) => titlesMeetOf(normalizeSide({ ...r, keys: [] }), theirs));
    if (f.linkKey) return named() ? { level: "exact", why: "isrc search" } : { level: "likely", why: "isrc search", held: true };
    let v = againstSides(sides, theirs).v;
    if (v.held && named()) v = { level: "exact", why: v.why };
    if (v.level === "exact" || officialVideo(f.side)) return v;
    const strict = this.strictSame(songId, keyOf(f), f.side);
    return strict === "same" ? { level: "exact", why: "sound" }
      : strict === "version" && v.level === "none" ? { level: "likely", why: "sound", offer: true } : v;
  }

  heard(copyKey: string, p: Print): "merged" | "split" | "none" {
    if (this.d.settings().merge === "off") return "none";
    const s = this.d.store;
    s.putPrint(copyKey, p, this.d.now());
    this.watch?.soundPrinted(copyKey);
    const song = s.songOfCopy(...splitKey(copyKey));
    if (!song) return "none";
    let result: "merged" | "split" | "none" = "none";
    for (const peer of this.members(song).map((m) => m.key)) {
      const now = this.members(song);
      const me = now.find((m) => m.key === copyKey), other = now.find((m) => m.key === peer);
      if (!me || !other || other.key === me.key || (me.track && me.track === other.track)) continue;
      if (heldForPrint(me) || heldForPrint(other) || me.official || other.official || unproven(me.link) || unproven(other.link)) continue;
      const q = s.storedPrint(other.key);
      if (!q) continue;
      const mv = { a: me.side.mv, b: other.side.mv };
      const strict = strictScore(p, q, mv) >= STRICT_EXACT;
      if (strict && versionsOf(me.side) !== versionsOf(other.side)) continue;
      const v = strict ? "same" : soundVerdict(p, q, undefined, mv);
      if (v === "same") {
        if (!strict && versionsOf(me.side) !== versionsOf(other.side)) continue;
        const sound: SongLink = { kind: "sound", why: "fingerprint", at: this.d.now() };
        for (const [x, y] of [[me, other], [other, me]]) {
          if (!anchored(y) || !(x.offered || x.link?.kind === "likely")) continue;
          if (x.offered && recordingsDiffer(s.keysOfSong(song), x.side.keys)) continue;
          this.relink(song, x, sound);
          result = "merged";
        }
      } else if (v === "different") {
        if (me.offered && other.offered) { s.setApart(me.key, other.key, this.d.now()); continue; }
        const victim = this.wrongOf(me, other);
        if (!victim) continue;
        this.separate(song, victim.key);
        result = "split";
        if (victim === me) break;
      }
    }
    const settled = this.settle(song);
    this.judgeLinked(song);
    return settled === "none" ? result : settled;
  }

  judgeLinked(song: string): boolean {
    const s = this.d.store;
    let any = false;
    const judged = new Set<string>();
    for (const m of this.members(song)) {
      if (m.link?.kind !== "user" || m.link.sound || (m.track && judged.has(m.track.id))) continue;
      const p = s.storedPrint(m.key);
      if (!p?.raw.length) continue;
      const v = this.linkedVerdict(song, m, p);
      if (!v) continue;
      this.d.log(`[identity] ${m.key} linked by the user sounds ${v} to ${song}`);
      const link: SongLink = { ...m.link, sound: v };
      if (m.track) s.setSongOf([m.track.id], song, link);
      else if (m.row) s.putCopy({ ...m.row, link });
      if (m.track) judged.add(m.track.id);
      any = true;
    }
    if (any) this.d.judged?.(song);
    return any;
  }

  private linkedVerdict(song: string, me: Member, p: Print): LinkedSound | undefined {
    const s = this.d.store;
    let best: LinkedSound | undefined, compared = false;
    const rank = { exact: 3, likely: 2, different: 1 } as const;
    for (const m of this.members(song)) {
      if (m.key === me.key || (me.track && m.track === me.track) || !anchored(m) || m.official || unproven(m.link)) continue;
      const q = s.storedPrint(m.key);
      if (!q?.raw.length) continue;
      const mv = { a: me.side.mv, b: m.side.mv };
      const strict = strictVerdict(p, q), loose = soundVerdict(p, q, undefined, mv), alike = alikeVerdict(p, q);
      const sameVersion = versionsOf(me.side) === versionsOf(m.side);
      const v: LinkedSound | undefined = (strictScore(p, q, mv) >= STRICT_EXACT || loose === "same") ? (sameVersion ? "exact" : "likely")
        : strict === "same" || alike === "same" ? "likely"
        : strict === "different" && loose === "different" ? "different" : undefined;
      if (strict !== "unsure" || loose !== "unsure") compared = true;
      if (v && (!best || rank[v] > rank[best])) best = v;
    }
    return compared ? best : undefined;
  }

  printSong(copyKey: string): string | undefined {
    const held = this.songHolding(...splitKey(copyKey));
    return held && this.live(held);
  }

  soundPair(a: string, b: string, o: { ask?: boolean } = {}): SoundPair {
    const none: SoundPair = { checked: false };
    if (this.d.settings().merge === "off") return none;
    const s = this.d.store, [pa, pb] = [s.storedPrint(a), s.storedPrint(b)];
    const [x, y] = [this.printSong(a), this.printSong(b)];
    if (!pa?.raw.length || !pb?.raw.length || !x || !y || x === y) return none;
    const own = (song: string) => this.members(song).filter((m) => !m.offered).map((m) => m.key);
    const mine = own(x), theirs = own(y);
    if (mine.some((k) => s.apartOf(k).some((o) => theirs.includes(o)))) return none;
    if (recordingsDiffer(s.keysOfSong(x), s.keysOfSong(y))) {
      this.d.log(`[identity] ${a} names another recording than ${y}`);
      s.soundChecked(a, b, this.d.now());
      return { checked: true };
    }
    const [asked, other] = foundedAt(s, x) <= foundedAt(s, y) ? [x, y] : [y, x];
    const both = this.joined(asked, other);
    if (!both) return none;
    const verdict = strictVerdict(pa, pb);
    s.soundChecked(a, b, this.d.now());
    if (verdict !== "same") return { checked: true, verdict };
    const ma = this.members(x).find((m) => m.key === a), mb = this.members(y).find((m) => m.key === b);
    if (!ma || !mb || ma.official || mb.official) return { checked: true, verdict };
    const words = wordsVerdict(normalizeSide(ma.side), normalizeSide(mb.side));
    const near = strictScore(pa, pb, { a: ma.side.mv, b: mb.side.mv }) >= STRICT_EXACT || (this.d.settings().merge === "likely" && words.level !== "none" && !words.names);
    if (o.ask || versionsOf(ma.side) !== versionsOf(mb.side) || !near) {
      const first = s.tracksOfSong(other).length ? earliest(s.tracksOfSong(other)) : undefined;
      return first && this.offerBySound(asked, first, "") ? { checked: true, verdict, suggested: asked } : { checked: true, verdict };
    }
    this.merge(both[0], both[1], { kind: "sound", why: "fingerprint", at: this.d.now() });
    return { checked: true, verdict, songId: both[0], from: both[1] };
  }

  rejudgeSoundLinks(): { moved: number; songs: string[] } {
    const s = this.d.store, songs = new Set<string>();
    if (this.d.settings().merge === "off" || Number(s.getMeta(SOUND_LINKS_JUDGED) ?? 0) >= MATCH_RULES) return { moved: 0, songs: [] };
    let moved = 0;
    for (const song of s.soundLinkedSongs()) {
      const own = versionsOf(this.sideOf(song));
      for (const m of this.members(song)) {
        if (m.link?.kind !== "sound" || (m.track && m.key !== ownKey(m.track))) continue;
        const why = m.official ? "music video" : versionsOf(m.side) !== own ? "version differs" : "";
        if (!why) continue;
        this.d.log(`[identity] ${m.key} no longer joins ${song} by sound: ${why}`);
        moved++;
        songs.add(song);
        if (m.row) { s.putCopy({ ...m.row, state: "offered", link: { kind: "likely", why: "sound", at: this.d.now() } }); continue; }
        songs.add(this.separate(song, m.key).songId);
        if (!m.official) this.offerBySound(song, s.trackById(m.track!.id)!, "");
      }
    }
    s.setMeta(SOUND_LINKS_JUDGED, String(MATCH_RULES));
    return { moved, songs: [...songs] };
  }

  rejudgeHeld(): string[] {
    if (this.d.settings().merge === "off") return [];
    return this.d.store.heldSongs().filter((song) => this.rejudgeCopies(song));
  }

  private rejudgeCopies(song: string): boolean {
    const s = this.d.store, likely = this.d.settings().merge === "likely";
    let changed = false;
    for (const x of this.members(song)) {
      const held = heldForPrint(x), guessed = !x.offered && x.row?.link.kind === "likely";
      if (!x.row || (!held && !guessed)) continue;
      const mine = held ? x.side : rowSide(x.row, s.keysOfSong(song).filter((k) => k.copy === x.key));
      const theirs = normalizeSide(mine), { me, v } = againstSides(this.sidesOf(song, x.key), theirs);
      if (v.level === "exact") {
        this.d.log(`[identity] ${x.key} joins ${song} by key: ${v.why}`);
        this.relink(song, x, { kind: "key", why: v.why, at: this.d.now() });
        changed = true;
      } else if (held && likely && v.level === "likely" && !v.names && !v.offer && !v.held && !lengthApart(me, theirs)) {
        this.d.log(`[identity] ${x.key} is used by its words: its length is its song's`);
        this.relink(song, x, { kind: "likely", why: "metadata", at: this.d.now() });
        this.d.hear?.(song);
        changed = true;
      }
    }
    return changed;
  }

  release(copyKey: string, why: string): string | undefined {
    if (this.d.settings().merge === "off") return undefined;
    const song = this.d.store.songOfCopy(...splitKey(copyKey));
    if (!song) return undefined;
    let any = false;
    for (const x of this.members(song)) {
      if (!heldForPrint(x)) continue;
      this.d.log(`[identity] ${x.key} is used by its words: ${why}`);
      this.relink(song, x, { kind: "likely", why: "metadata", at: this.d.now() });
      any = true;
    }
    return any ? song : undefined;
  }

  private noteEvidence(songId: string, key: string, me: Normalized, theirs: Normalized, v: Verdict, f: Found): void {
    const j = judge(me, theirs);
    const facts: Fact[] = [...j.facts, ...(j.veto ? [{ field: "veto", level: j.veto, weight: 0 }] : []),
                           ...(v.why === "sound" ? [{ field: "sound", level: v.offer ? "strict across a version" : "strict", weight: 0 }] : []),
                           ...(f.linkKey ? [{ field: "pairing", level: "isrc search", weight: 0 }] : [])];
    const level = v.level === "likely" && (v.names || v.offer) ? "offer" : v.held ? "held" : v.level;
    this.d.store.putEvidence({ a: songId, b: key, rules: MATCH_RULES, level, score: j.score, facts, at: this.d.now() });
  }

  rejudgeEvidence(): number {
    const s = this.d.store;
    let n = 0;
    for (const e of s.evidenceBefore(MATCH_RULES)) {
      if (!e.facts.some((f) => f.field !== "sound")) continue;
      const r = rejudge(e.facts);
      if (r.level !== e.level) this.d.log(`[identity] ${e.a} and ${e.b} judged again: ${e.level} is ${r.level}`);
      s.putEvidence({ ...e, rules: MATCH_RULES, level: r.level, score: r.score, facts: r.facts });
      n++;
    }
    return n;
  }

  unheardLinkSongs(): string[] {
    return this.d.settings().merge === "off" ? [] : this.d.store.unheardLinkSongs();
  }

  joinedByWords(copyKey: string): boolean {
    const row = this.d.store.storedCopy(...splitKey(copyKey));
    return !!row && row.state === "merged" && row.link.kind === "likely";
  }

  heldSongs(): string[] {
    return this.d.store.heldSongs();
  }

  guessedSongs(): string[] {
    return this.d.store.guessedSongs(this.d.settings().merge === "exact");
  }

  private strictSame(songId: string, key: string, side: MatchSide): "same" | "version" | undefined {
    const s = this.d.store, p = s.storedPrint(key);
    if (!p?.raw.length) return undefined;
    let out: "version" | undefined;
    for (const m of this.members(songId)) {
      const q = m.key !== key && anchored(m) && !m.official ? s.storedPrint(m.key) : undefined;
      if (!q?.raw.length || strictScore(p, q, { a: side.mv, b: m.side.mv }) < STRICT_EXACT) continue;
      if (versionsOf(m.side) === versionsOf(side)) return "same";
      out = "version";
    }
    return out;
  }

  private soundOf(songId: string, key: string, side: MatchSide): "same" | "different" | "unknown" {
    const s = this.d.store, p = s.storedPrint(key);
    if (!p?.raw.length || officialVideo(side)) return "unknown";
    if (this.strictSame(songId, key, side) === "same") return "same";
    let compared = false;
    for (const m of this.members(songId)) {
      if (m.key === key || !anchored(m) || m.official) continue;
      const q = s.storedPrint(m.key);
      if (!q?.raw.length || versionsOf(m.side) !== versionsOf(side)) continue;
      const v = alikeVerdict(p, q);
      if (v === "same") return "same";
      compared ||= v === "different";
    }
    return compared ? "different" : "unknown";
  }

  private refuse(songId: string, key: string, mine: Member | undefined): Considered {
    this.d.log(`[identity] ${key} sounds another recording than ${songId}: sound differs`);
    if (mine?.offered) { this.separate(songId, key); return { result: "none", songId }; }
    for (const x of this.members(songId)) if (!x.offered) this.d.store.setApart(key, x.key, this.d.now());
    return { result: "none", songId };
  }

  private hold(songId: string, key: string, link: SongLink): void {
    const row = this.d.store.storedCopy(...splitKey(key));
    if (row) this.d.store.putCopy({ ...row, songId, state: "offered", link });
  }

  private settle(song: string): "merged" | "split" | "none" {
    let result: "merged" | "split" | "none" = "none";
    for (const x of this.members(song)) {
      if (!heldForPrint(x) || !this.d.store.storedPrint(x.key)?.raw.length) continue;
      const v = this.soundOf(song, x.key, x.side);
      if (v === "unknown") continue;
      if (v === "same") { this.relink(song, x, { kind: "sound", why: "fingerprint", at: this.d.now() }); result = "merged"; }
      else { this.separate(song, x.key); result = "split"; }
    }
    return result;
  }

  learned(copyKey: string, keys: StoredKey[]): string | undefined {
    if (this.d.settings().merge === "off" || !keys.length) return undefined;
    const song = this.songHolding(...splitKey(copyKey));
    if (!song) return undefined;
    const was = this.readings(song);
    const ids = recordingIds(this.d.store.keysOfSong(song));
    const fits = (k: StoredKey) => k.kind !== "mbid" || k.how === "inferred" || !ids.size || ids.has(k.value);
    for (const k of keys.filter((k) => !fits(k))) this.d.log(`[identity] mbid ${k.value} from ${copyKey} names another recording than ${song}`);
    const sure = new Set(keys.filter((k) => k.kind === "isrc" && trustedHow(k.how)).map((k) => k.value));
    if (sure.size)
      for (const k of this.d.store.keysOfSong(song))
        if (k.kind === "isrc" && k.how === "deezer" && !sure.has(k.value)) {
          this.d.log(`[identity] isrc ${k.value} leaves ${song}: its ISRC by ${keys.find((x) => sure.has(x.value))!.how} differs`);
          this.d.store.dropKey(k, song);
        }
    const shared = this.addKeys(song, keys.filter(fits), copyKey);
    if (keys.some((k) => k.kind === "isrc" && k.how === "deezer") && this.sideOf(song).mv
        && this.d.store.keyClaimsOfSong(song).some((k) => k.how === "deezer"))
      this.rejudgeCopies(song);
    const now = this.pairByKeys(song, shared);
    if (now === song && this.readings(song) !== was) this.renamed(song);
    return now;
  }

  private pairByKeys(song: string, holders: string[]): string {
    const s = this.d.store;
    let now = song;
    for (const holder of holders) {
      const live = this.live(holder);
      if (live === now || !s.tracksOfSong(live).length || !s.tracksOfSong(now).length) continue;
      const own = (x: string) => this.members(x).filter((m) => !m.offered).map((m) => m.key);
      const mine = own(now), theirs = own(live);
      if (mine.some((k) => s.apartOf(k).some((x) => theirs.includes(x)))) continue;
      if (recordingsDiffer(s.keysOfSong(now), s.keysOfSong(live))) continue;
      if ([now, live].some((x) => this.members(x).some((m) => !m.offered && m.official))) continue;
      if (versionsOf(this.sideOf(now)) !== versionsOf(this.sideOf(live))) continue;
      const [first, later] = foundedAt(s, live) <= foundedAt(s, now) ? [live, now] : [now, live];
      const v = compareSongs(normalizeSide(this.sideOf(first)), normalizeSide(this.sideOf(later)));
      if (v.level === "exact") {
        const both = this.joined(first, later);
        if (!both) continue;
        this.d.log(`[identity] ${both[1]} joins ${both[0]}: a key both claim, ${v.why}`);
        this.merge(both[0], both[1], { kind: "key", why: v.why, at: this.d.now() });
        now = both[0];
        continue;
      }
      const t = earliest(s.tracksOfSong(later));
      if (this.offerBySound(first, t, "")) this.d.log(`[identity] ${later} is suggested to ${first}: a key both claim, ${v.why}`);
    }
    return now;
  }

  learnedRecording(mbid: string, rec: Recording): void {
    const holders = this.d.store.songsOfKey({ kind: "mbid", value: mbid }), was = holders.map((h) => this.readings(h));
    const { title, artists, duration, artistAliases } = rec, aliases = recordingAliasTitles(rec);
    this.d.store.putRecording(mbid, { title, artists, ...(duration !== undefined ? { duration } : {}), ...(aliases.length ? { aliases } : {}),
                                      ...(artistAliases ? { artistAliases } : {}) }, this.d.now());
    holders.forEach((h, i) => { if (this.readings(h) !== was[i]) this.renamed(h); });
    this.linkCredit(mbid, rec, holders);
  }

  private linkCredit(mbid: string, rec: Recording, holders: string[]): void {
    const credit = rec.credits?.length === 1 ? rec.credits[0] : undefined;
    if (!credit?.mbid) return;
    const s = this.d.store;
    for (const song of holders) {
      const heard = s.keyClaimsOfSong(song).filter((k) => k.kind === "mbid" && k.value === mbid && k.how === "sound");
      for (const t of s.tracksOfSong(song)) {
        if (!t.channelId || (t.artists?.length ?? 0) > 1) continue;
        if (!heard.some((k) => k.copy === ownKey(t) || k.copy === fileKey(t))) continue;
        s.linkArtists(`artist:mb:${credit.mbid}`, `artist:yt:${t.channelId}`, "sound", this.d.now());
      }
    }
  }

  tagged(t: LibraryTrack, change: () => void): void {
    const song = t.songId || ownSong(t.id), was = this.readings(song);
    change();
    if (this.readings(song) !== was) this.renamed(song);
  }

  private readings(songId: string): string {
    const side = this.sideOf(songId);
    return JSON.stringify([side.title, side.artists ?? [], this.readingsBeside(songId, side)]);
  }

  lookedUp(songId: string): void {
    this.renamed(songId, true);
  }

  private renamed(songId: string, lookup = false): void {
    if (this.d.settings().merge === "off" || !this.d.renamed) return;
    const s = this.d.store, t = this.matchTarget(songId);
    if (!t.copy) return;
    const again: string[] = [], matchers = this.d.matchers?.();
    for (const c of s.checksOf(t.copy)) {
      if (t.held.has(c.source) || (c.found && !lookup) || (matchers && !matchers.includes(c.source))) continue;
      s.noteCheck(t.copy, c.source, false, this.d.now() - MISS_TTL_MS, MATCH_RULES);
      again.push(c.source);
    }
    if (!again.length && !lookup) return;
    again.sort();
    this.d.log(`[identity] ${t.copy}: ${lookup ? "a lookup" : "a new name"} asks ${again.length ? again.join(", ") : "every matcher"} again`);
    this.d.renamed(songId);
  }

  otherNames(songId: string): Aka[] {
    return this.readingsBeside(songId, this.sideOf(songId));
  }

  matchNamesOf(t: Track): { aka: Aka[]; names: NonNullable<MatchSide["names"]> } {
    const asked = this.askedSideOf(t);
    return { aka: asked.aka ?? [], names: asked.names ?? [] };
  }

  searchReadingsOf(song: string | Track): Reading[] {
    const asked = typeof song === "string" ? this.askedSide(song) : this.askedSideOf(song);
    return songReadings({ ...asked, artists: asked.artists?.length ? asked.artists : [uploaderName(asked.channel)].filter(Boolean) });
  }

  private askedSideOf(t: Track): MatchSide {
    const s = this.d.store, own = s.trackById(t.id);
    const songId = own ? own.songId || ownSong(own.id) : this.songHolding(t.source || "youtube", t.id) ?? ownSong(t.id);
    return this.askedSide(songId, this.sideOf(songId).title ? undefined : trackSide(t));
  }

  private askedSide(songId: string, side: MatchSide = this.sideOf(songId)): MatchSide {
    const aka = this.readingsBeside(songId, side);
    return aka.length ? { ...side, aka } : side;
  }

  private readingsBeside(songId: string, side: MatchSide): Aka[] {
    const s = this.d.store, out: Aka[] = [], seen = new Set<string>();
    const add = (title: string | undefined, artists?: string[]): boolean => {
      const t = typeof title === "string" ? title.trim() : "";
      if (!t || seen.has(normText(t)) || out.length >= MAX_AKA) return false;
      seen.add(normText(t));
      out.push({ title: t, ...(artists?.some((a) => typeof a === "string" && a.trim()) ? { artists: artists.filter((a) => typeof a === "string" && a.trim()) } : {}) });
      return true;
    };
    if (side.title) seen.add(normText(side.title));
    const english = normalizeSide(side).english;
    if (english) add(bracketed(side.title, english) ?? english, side.artists);
    for (const t of s.tracksOfSong(songId)) {
      add(t.metadata?.cleanTitle, t.metadata?.artist ? [t.metadata.artist] : undefined);
      if (add(t.title)) {
        const own = normalizeSide({ title: t.title, artists: t.artists, channel: t.channel, keys: [] }).english;
        if (own) add(bracketed(t.title, own) ?? own, t.artists);
      }
    }
    for (const c of s.copiesOfSong(songId)) if (c.state === "merged") add(c.data.title, c.data.artists);
    const artistNames = this.namesOfSong(songId).filter((n) => n.artists).flatMap((n) => n.artists!);
    for (const n of this.namesOfSong(songId)) if (n.title) add(n.title, side.artists?.length ? side.artists : artistNames.slice(0, 1));
    const mbids = s.keysOfSong(songId).filter((k) => k.kind === "mbid" && trustedHow(k.how)).map((k) => k.value);
    for (const { names } of s.recordingsOf(mbids)) {
      const latin = names.artistAliases?.[0]?.[0];
      const artists = latin ? [latin, ...(names.artists ?? []).slice(1)] : names.artists ?? [];
      add(names.title, artists);
      for (const a of names.aliases ?? []) add(a, artists);
    }
    const by = side.artists?.length ? side.artists : [uploaderName(side.channel)].filter(Boolean);
    const uploader = uploaderName(side.channel);
    const names = new Set([...(side.artists ?? []), uploader, ...uploader.split(/[/&×,]/).map((c) => c.trim())].map(normText));
    for (const r of readingsOf(side).slice(1)) {
      const n = normalizeSide({ ...r, artists: [], channel: side.channel });
      if (!n.title || names.has(normText(r.title)) || (n.featured && n.featEnd)) continue;
      add(r.title, by);
    }
    if (!side.artists?.length && side.title) {
      const p = suggestMetadata(side.title, uploaderName(side.channel));
      if (p.cleanTitle && p.artist && !add(p.cleanTitle, [p.artist])) {
        const at = out.findIndex((a) => normText(a.title) === normText(p.cleanTitle!));
        const was = at < 0 ? undefined : out[at].artists;
        if (was?.length === 1 && by.length === 1 && normText(was[0]) === normText(by[0]) && normText(p.artist) !== normText(by[0]))
          out[at] = { title: out[at].title, artists: [p.artist] };
      }
    }
    return out;
  }

  sideOfCopy(copyKey: string): MatchSide | undefined {
    const [source, id] = splitKey(copyKey), t = this.d.store.trackById(id);
    if (t && (source === "downloaded" || streamKey(t) === copyKey)) return withNames(trackSide(t), this.namesOfSong(t.songId || ownSong(t.id)));
    const row = this.d.store.storedCopy(source, id);
    return row ? withNames(rowSide(row, []), this.namesOfSong(row.songId)) : undefined;
  }

  videoOfCopy(copyKey: string): string | undefined {
    const [source, id] = splitKey(copyKey), t = source === "downloaded" ? this.d.store.trackById(id) : undefined;
    const key = source === "youtube" ? copyKey : t ? streamKey(t) : undefined;
    return key?.startsWith("youtube:") ? key.slice("youtube:".length) : undefined;
  }

  namesAnotherRecording(songId: string, mbid: string): boolean {
    const ids = recordingIds(this.d.store.keysOfSong(songId));
    return ids.size > 0 && !ids.has(mbid);
  }

  link(asked: string, f: Found): string {
    const s = this.d.store, key = keyOf(f), songId = this.live(asked);
    const link: SongLink = { kind: "user", why: "linked", at: this.d.now() };
    const own = this.members(songId).filter((m) => !m.offered).map((m) => m.key);
    const other = this.songHolding(f.source, f.copy.id);
    if (other && other !== songId) {
      for (const k of this.members(other).filter((m) => !m.offered).map((m) => m.key))
        for (const x of own) s.clearApart(k, x);
      this.merge(songId, other, link);
      this.addKeys(songId, f.side.keys, key);
      this.linked(songId, key, f);
      return songId;
    }
    const mine = this.members(songId).find((m) => m.key === key);
    s.tx(() => {
      for (const x of own) s.clearApart(key, x);
      if (mine) this.relink(songId, mine, link);
      else s.putCopy({ songId, source: f.source, id: f.copy.id, state: "merged", link, data: dataOf(f, false, this.d.privatePage), used: this.d.now() });
      this.addKeys(songId, f.side.keys, key);
    });
    this.linked(songId, key, f);
    return songId;
  }

  private linked(songId: string, key: string, f: Found): void {
    const s = this.d.store;
    if (!s.trackById(splitKey(key)[1])) {
      const at = this.d.now(), names: StoredName[] = [];
      const add = (field: StoredName["field"], value: string | undefined) => {
        const v = (value ?? "").trim();
        if (v && !names.some((n) => n.field === field && n.value === v))
          names.push({ field, value: v, lang: langOf(v), origin: "source", role: "hint", copy: key, at });
      };
      add("title", f.side.title);
      for (const a of f.side.artists ?? []) add("artist", a);
      add("album", f.side.album);
      if (names.length) s.putNames(songId, names);
    }
    this.judgeLinked(songId);
    this.d.hear?.(songId);
  }

  scanPair(a: string, b: string): ScanPair {
    const s = this.d.store;
    const own = (song: string) => this.members(song).filter((m) => !m.offered).map((m) => m.key);
    const mine = own(a), theirs = own(b);
    const sa = this.sideOf(a), sb = this.sideOf(b), words = wordsVerdict(normalizeSide(sa), normalizeSide(sb));
    return {
      apart: mine.some((k) => s.apartOf(k).some((x) => theirs.includes(x))),
      vetoed: versionsOf(sa) !== versionsOf(sb),
      bothUser: this.userArranged(a) && this.userArranged(b),
      recordingsDiffer: recordingsDiffer(s.keysOfSong(a), s.keysOfSong(b)),
      titlesAgree: words.level !== "none" && !words.names,
      suggested: this.suggests(a, b) || this.suggests(b, a),
      video: [a, b].some((song) => this.members(song).some((m) => !m.offered && m.official)),
    };
  }

  mergeBySound(a: string, b: string, why = "scan"): string {
    const s = this.d.store;
    const [into, from] = this.userArranged(b) && !this.userArranged(a) ? [b, a] : foundedAt(s, b) < foundedAt(s, a) ? [b, a] : [a, b];
    this.merge(into, from, { kind: "sound", why, at: this.d.now() });
    return into;
  }

  offerBySound(songId: string, t: LibraryTrack, fine: "" | "same" | "different", cap?: string): boolean {
    const theirs = t.songId || ownSong(t.id);
    if (this.suggests(songId, theirs) || this.suggests(theirs, songId)) return false;
    const key = t.id.startsWith("local-") ? fileKey(t) : streamKey(t) ?? fileKey(t), [source, id] = splitKey(key);
    this.d.store.putSuggestion({ song: songId, track: t.id, source, id, fine, at: this.d.now(), ...(cap ? { cap } : {}) });
    return true;
  }

  private suggests(song: string, other: string): boolean {
    return this.d.store.suggestionsOf(song).some((x) => {
      const t = this.d.store.trackById(x.track);
      return !!t && (t.songId || ownSong(t.id)) === other;
    });
  }

  private dropHeldSuggestions(songId: string): void {
    const s = this.d.store;
    for (const x of s.suggestionsOf(songId)) {
      const t = s.trackById(x.track);
      if (!t || (t.songId || ownSong(t.id)) === songId) s.dropSuggestion(songId, x.source, x.id);
    }
  }

  played(f: Found, joined?: (songId: string) => void): string {
    const own = ownSong(f.copy.id);
    if (this.d.settings().merge === "off") return own;
    const held = this.songHolding(f.source, f.copy.id);
    if (held) {
      for (const c of this.d.store.copiesOfSong(held)) this.d.store.touchCopy(c.source, c.id, this.d.now());
    }
    return this.withPartners(f, (partners) => {
      let song = held, took = false;
      for (const p of song ? [] : partners) {
        const theirs = this.songHolding(p.source, p.copy.id);
        if (!theirs) continue;
        const r = this.consider(theirs, f);
        if (r.result === "merged") { song = r.songId; took = true; break; }
      }
      if (!song) {
        this.d.store.putCopy({ songId: own, source: f.source, id: f.copy.id, state: "merged",
                               link: { kind: "own", why: "played", at: this.d.now() }, data: dataOf(f, false, this.d.privatePage), used: this.d.now() });
        song = own;
      }
      for (const p of partners) {
        if (this.songHolding(p.source, p.copy.id)) continue;
        if (this.consider(song, p).result === "merged") took = true;
      }
      if (took) joined?.(song);
      return song;
    });
  }
  holding(source: string, id: string): string | undefined {
    return this.songHolding(source, id);
  }

  copyOfKeys(keys: SongKey[], plays: (source: string) => boolean = () => true): { copy: CopyRef; key: StoredKey } | undefined {
    if (this.d.settings().merge === "off") return undefined;
    for (const k of keys)
      for (const song of this.d.store.songsOfKey(k)) {
        const key = this.d.store.keysOfSong(song).find((x) => x.kind === k.kind && x.value === k.value);
        if (!key || key.how === "deezer") continue;
        const copies = this.streams(song).filter((c) => plays(c.source));
        const copy = copies.find((c) => `${c.source}:${c.id}` === key.copy) ?? copies[0];
        if (copy) return { copy, key };
      }
    return undefined;
  }

  copyIds(source: string, id: string): string[] {
    const song = this.d.settings().merge === "off" ? undefined : this.songHolding(source, id);
    return song ? [...new Set([id, ...this.streams(song).map((c) => c.id), ...this.d.store.tracksOfSong(song).map((t) => t.id)])] : [id];
  }

  videoOf(source: string, id: string): string | undefined {
    return this.copyOn("youtube", source, id)?.id;
  }

  copyOn(target: string, source: string, id: string): CopyRef | undefined {
    if (source === target || this.d.settings().merge === "off") return undefined;
    const song = this.songHolding(source, id);
    return song ? this.streams(song).find((c) => c.source === target) : undefined;
  }

  private streams(songId: string): CopyRef[] {
    const s = this.d.store, out: CopyRef[] = [];
    for (const t of [...s.tracksOfSong(songId)].sort((a, b) => a.addedAt - b.addedAt)) {
      const key = streamKey(t);
      if (!key) continue;
      const [source, id] = splitKey(key);
      out.push({ source, id, ...(t.pageUrl && source !== "youtube" ? { pageUrl: t.pageUrl } : {}),
                 ...(t.pageUrl && source !== "youtube" && t.privateLink === true ? { privateLink: true } : {}),
                 media: source === "youtube" ? "both" : "sound" });
    }
    for (const c of s.copiesOfSong(songId)) {
      if (c.state !== "merged") continue;
      out.push({ source: c.source, id: c.id, ...(c.data.pageUrl ? { pageUrl: c.data.pageUrl } : {}),
                 ...(c.data.pageUrl && c.data.privateLink === true ? { privateLink: true } : {}),
                 media: c.source === "youtube" ? "both" : "sound" });
    }
    return out;
  }

  apart(a: string, b: string): boolean {
    return this.d.store.isApart(a, b);
  }

  pairUnplayed(a: Found, b: Found): void {
    const add = (x: Found, y: Found) => {
      const k = keyOf(x), list = this.pairs.get(k) ?? [];
      if (!list.some((p) => keyOf(p) === keyOf(y))) list.push(y);
      this.pairs.delete(k);
      this.pairs.set(k, list);
    };
    add(a, b);
    add(b, a);
    while (this.pairs.size > PAIRS) this.pairs.delete(this.pairs.keys().next().value!);
  }

  private withPartners<T>(f: Found, join: (partners: Found[]) => T): T {
    const key = keyOf(f), partners = this.pairs.get(key) ?? [];
    const before = new Map([key, ...partners.map(keyOf)].map((k) => [k, this.pairs.get(k)]));
    this.pairs.delete(key);
    for (const p of partners) {
      const rest = this.pairs.get(keyOf(p))?.filter((x) => keyOf(x) !== key);
      if (rest?.length) this.pairs.set(keyOf(p), rest); else this.pairs.delete(keyOf(p));
    }
    try { return join(partners); }
    catch (e) {
      for (const [k, v] of before) if (v) this.pairs.set(k, v);
      throw e;
    }
  }

  separate(songId: string, copyKey: string): { songId: string } {
    const [source, id] = splitKey(copyKey), row = this.d.store.storedCopy(source, id);
    const founder = row?.songId === songId && songId === ownSong(id) && row.state === "merged" ? row : undefined;
    const r = separateCopy(songId, copyKey, this.d.store);
    if (founder && r.songId !== songId) this.d.store.putCopy({ ...founder, songId: r.songId });
    for (const song of new Set([songId, r.songId])) this.dropLostPlayFrom(song);
    return r;
  }

  matchTarget(songId: string): MatchTarget {
    const s = this.d.store, tracks = s.tracksOfSong(songId), rows = s.copiesOfSong(songId);
    const held = new Set<string>();
    for (const t of tracks) { const src = streamSource(t); if (src) held.add(src); }
    for (const c of rows) if (c.state === "merged") held.add(c.source);
    const copy = tracks.length ? ownKey(earliest(tracks)) : rows[0] && `${rows[0].source}:${rows[0].id}`;
    return { side: this.askedSide(songId), held, ...(copy ? { copy } : {}) };
  }

  shownOf(songIds: Iterable<string>): Map<string, Shown> {
    const want = new Set(songIds), out = new Map<string, Shown>();
    const add = (songId: string, source: string, id: string) => {
      let x = out.get(songId);
      if (!x) out.set(songId, x = { sources: [] });
      if (!x.sources.includes(source)) x.sources.push(source);
      if (x.video === undefined && source === "youtube") x.video = id;
    };
    for (const t of this.d.store.libraryTracks()) {
      const songId = t.songId || ownSong(t.id), key = want.has(songId) ? streamKey(t) : undefined;
      if (key) add(songId, ...splitKey(key));
    }
    for (const songId of want)
      for (const c of this.d.store.copiesOfSong(songId)) if (c.state === "merged") add(songId, c.source, c.id);
    return out;
  }

  librarySongs(): LibrarySong[] {
    const songs = new Map<string, { first: LibraryTrack; held: Set<string> }>();
    for (const t of this.d.store.libraryTracks()) {
      const id = t.songId || ownSong(t.id), src = streamSource(t);
      let x = songs.get(id);
      if (!x) songs.set(id, x = { first: t, held: new Set() });
      else if (t.addedAt < x.first.addedAt) x.first = t;
      if (src) x.held.add(src);
    }
    return [...songs].sort((a, b) => b[1].first.addedAt - a[1].first.addedAt)
      .map(([songId, x]) => ({ songId, copy: ownKey(x.first), held: x.held }));
  }

  unheard(songId: string): Array<{ key: string; source: string; id: string }> {
    if (this.d.settings().merge === "off") return [];
    const all = this.members(songId), s = this.d.store;
    const unsettled = (key: string) => { const p = s.storedPrint(key); return !p || (!!p.head && !(p.duration > 0)); };
    if (!all.some((m) => m.offered || m.link?.kind === "likely" || (m.link?.kind === "user" && !m.link.sound)
                         || ((m.link?.kind === "key" || m.link?.kind === "own") && unsettled(m.key)))) return [];
    const out: Member[] = [];
    for (const m of all) {
      if (m.track && (m.track.downloaded || m.track.id.startsWith("local-") || m.key !== ownKey(m.track))) continue;
      if (unsettled(m.key)) out.push(m);
    }
    if (all.length < 2 || !out.length) return [];
    return out.sort((a, b) => Number(anchored(b)) - Number(anchored(a))).map((m) => ({ key: m.key, source: splitKey(m.key)[0], id: splitKey(m.key)[1] }));
  }

  toConfirm(songId: string, key: string): Array<{ key: string; source: string; id: string }> {
    if (this.confirmed(songId, key) !== false) return [];
    const s = this.d.store, all = this.members(songId);
    const unsettled = (k: string) => { const p = s.storedPrint(k); return !p || (!!p.head && !(p.duration > 0)); };
    const heads = all.filter((m) => anchored(m) && !(m.track && (m.track.downloaded || m.track.id.startsWith("local-") || m.key !== ownKey(m.track))));
    const out = heads.some((m) => !unsettled(m.key)) ? [] : heads.slice(0, 1).map((m) => m.key);
    if (unsettled(key)) out.push(key);
    return out.map((k) => ({ key: k, source: splitKey(k)[0], id: splitKey(k)[1] }));
  }

  confirmed(songId: string, key: string): boolean | undefined {
    const m = this.members(this.live(songId)).find((x) => x.key === key);
    if (!m || m.offered) return undefined;
    return m.link?.kind !== "likely";
  }

  async prepare(chunk = 500): Promise<void> {
    const tracks = [...this.d.store.libraryTracks()];
    for (let i = 0; i < tracks.length; i += chunk) {
      await new Promise((ok) => setImmediate(ok));
      for (const t of tracks.slice(i, i + chunk)) this.file(t);
    }
  }

  looseCandidates(songId: string, o: { lead?: boolean } = {}): string[] {
    this.refile();
    const n = normalizeSide(this.sideOf(songId));
    const lead = o.lead ? this.byLead.get(leadKey(n)) ?? new Set<string>() : new Set<string>();
    const out = new Set<string>();
    for (const id of [...this.loose.get(looseKey(n)) ?? [], ...(lead.size <= LEAD_CAP ? lead : [])]) {
      const song = this.d.store.trackById(id)?.songId;
      if (song && song !== songId) out.add(song);
    }
    return [...out];
  }

  private refile(): void {
    for (const t of this.d.store.libraryTracks()) this.file(t);
  }

  private file(t: LibraryTrack): void {
    const was = this.filed.get(t.id);
    if (was && sameFields(t, was)) return;
    if (was) { this.loose.get(was.key)?.delete(t.id); this.byLead.get(was.lead)?.delete(t.id); }
    const n = normalizeSide(trackSide(t)), key = looseKey(n), lead = leadKey(n);
    this.filed.set(t.id, { cleanTitle: t.metadata?.cleanTitle, title: t.title, artist: t.metadata?.artist, artists: t.artists,
                           channel: t.channel, key, lead });
    for (const [map, k] of [[this.loose, key], [this.byLead, lead]] as const) {
      if (!k) continue;
      let ids = map.get(k);
      if (!ids) map.set(k, ids = new Set());
      ids.add(t.id);
    }
  }

  private members(songId: string): Member[] {
    const s = this.d.store, out: Member[] = [];
    for (const t of s.tracksOfSong(songId)) {
      const m = { track: t, link: t.songLink ?? null, offered: false, side: trackSide(t), official: officialVideo({ title: t.title }) };
      out.push({ key: ownKey(t), ...m });
      if (t.downloaded) out.push({ key: fileKey(t), ...m });
    }
    for (const c of s.copiesOfSong(songId))
      out.push({ key: `${c.source}:${c.id}`, row: c, link: c.link, offered: c.state === "offered", side: rowSide(c),
                 official: officialVideo({ title: c.data.title, videoType: c.data.videoType }) });
    return out;
  }

  private live(songId: string, seen = new Set<string>()): string {
    const s = this.d.store;
    if (seen.has(songId) || s.tracksOfSong(songId).length || s.copiesOfSong(songId).length) return songId;
    seen.add(songId);
    const m = s.lastMergeFrom(songId);
    if (!m) return songId;
    const into = this.live(m.into, seen);
    const stays = m.tracks.some((t) => s.trackById(t.id)?.songId === into)
      || m.copies.some((k) => s.songOfCopy(...splitKey(k)) === into);
    return stays ? into : songId;
  }

  private songHolding(source: string, id: string): string | undefined {
    const s = this.d.store, song = s.songOfCopy(source, id);
    if (!song) return undefined;
    const row = s.storedCopy(source, id);
    return row && row.songId === song && row.state === "offered" ? undefined : song;
  }

  private emptyHolder(keys: SongKey[], except: string, copy: string, side: MatchSide): string | undefined {
    const s = this.d.store, apart = s.apartOf(copy);
    for (const k of keys)
      for (const holder of s.songsOfKey(k)) {
        if (holder === except || s.tracksOfSong(holder).length) continue;
        const held = s.keysOfSong(holder).find((x) => x.kind === k.kind && x.value === k.value);
        if (!held || !trustedHow(held.how)) continue;
        if (this.members(holder).some((m) => apart.includes(m.key))) continue;
        if (s.copiesOfSong(holder).length && compareSongs(normalizeSide(this.sideOf(holder)), normalizeSide(side)).level !== "exact") continue;
        return holder;
      }
    return undefined;
  }

  private userArranged(songId: string): boolean {
    return this.d.store.tracksOfSong(songId).some((t) => t.songLink?.kind === "user");
  }

  private joined(asked: string, other: string): [string, string] | undefined {
    const userHere = this.userArranged(asked), userThere = this.userArranged(other);
    if (userHere && userThere) {
      this.d.log(`[identity] ${other} stays apart from ${asked}: both songs hold user links`);
      return undefined;
    }
    return userThere ? [other, asked] : [asked, other];
  }

  private merge(into: string, from: string, link: SongLink): void {
    const s = this.d.store;
    const setSongOf = (ids: string[], song: string, l: SongLink | null) => {
      const keep = ids.filter((id) => { const was = s.trackById(id)?.songLink; return !!was && !!l && STRENGTH[was.kind] >= STRENGTH[l.kind]; });
      const rest = ids.filter((id) => !keep.includes(id));
      for (const id of keep) s.setSongOf([id], song, s.trackById(id)!.songLink!);
      if (rest.length) s.setSongOf(rest, song, l);
    };
    s.tx(() => {
      mergeSongs(into, from, link, { ...s, setSongOf });
      s.moveSuggestions(from, into);
      this.dropHeldSuggestions(into);
    });
  }

  private wrongOf(a: Member, b: Member): Member | undefined {
    if (a.offered) return a;
    if (b.offered) return b;
    const wa = splittable(a.link), wb = splittable(b.link);
    if (wa && wb) return a.link!.at >= b.link!.at ? a : b;
    return wa ? a : wb ? b : undefined;
  }

  private relink(songId: string, m: Member, link: SongLink): void {
    const s = this.d.store;
    if (m.track) s.setSongOf([m.track.id], songId, link);
    else if (m.row) {
      const { keys, ...data } = m.row.data;
      s.tx(() => {
        s.putCopy({ ...m.row!, state: "merged", link, data });
        if (keys?.length) this.addKeys(songId, keys, m.key);
      });
      if (m.row.state === "merged" && (!m.row.link || m.row.link.kind === "likely") && link.kind !== "likely") this.watch?.soundLinked?.(m.key);
      if (m.row.state !== "merged") this.d.joined?.(songId, m.key);
    } else return;
    if (link.kind !== "likely") this.confirmByKeys(songId, { ...m.side, keys: s.keysOfSong(songId).filter((k) => k.copy === m.key) }, m.key);
  }

  private confirmByKeys(songId: string, side: MatchSide, except: string): void {
    const vouch = (side.keys ?? []).filter((k) => trustedHow(k.how));
    if (!vouch.length) return;
    const held = this.d.store.keysOfSong(songId), theirs = normalizeSide({ ...side, keys: vouch });
    for (const m of this.members(songId)) {
      if (m.offered || m.key === except || m.link?.kind !== "likely") continue;
      const own = held.filter((k) => k.copy === m.key && trustedHow(k.how));
      if (!own.some((k) => vouch.some((v) => v.kind === k.kind && v.value === k.value))) continue;
      const v = compareSongs(normalizeSide({ ...m.side, keys: own }), theirs);
      if (v.level === "exact") this.relink(songId, m, { kind: "key", why: v.why, at: this.d.now() });
    }
  }

  private addKeys(songId: string, keys: StoredKey[] | undefined, copy: string): string[] {
    const s = this.d.store, shared: string[] = [];
    for (const k of keys ?? []) {
      const holder = s.songsOfKey(k).find((x) => x !== songId);
      if (holder) {
        const held = s.keysOfSong(holder).find((x) => x.kind === k.kind && x.value === k.value);
        if (held?.how === "deezer" && trustedHow(k.how)) {
          this.d.log(`[identity] ${k.kind} ${k.value} leaves ${holder}'s Deezer guess for ${songId}`);
          s.dropKey(k, holder);
          if (held.copy) s.noteCheck(held.copy, DEEZER, true, this.d.now(), MATCH_RULES);
        } else if (k.kind !== "acoustid" && held && trustedHow(held.how) && trustedHow(k.how)) {
          shared.push(holder);
        } else {
          this.d.log(`[identity] ${k.kind} ${k.value} stays with ${holder}, not ${songId}`);
          if (k.kind === "acoustid") this.watch?.soundShared(k.copy || copy, holder, held?.copy);
          continue;
        }
      }
      s.addKey(songId, { ...k, copy: k.copy || copy });
    }
    return [...new Set(shared)];
  }

  private dropLostPlayFrom(songId: string): void {
    const s = this.d.store, { playFrom, ...rest } = s.songData(songId);
    if (typeof playFrom !== "string") return;
    if (!this.members(songId).some((m) => !m.offered && m.key === playFrom)) s.setSongData(songId, rest);
  }
}
