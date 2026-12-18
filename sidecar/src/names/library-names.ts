import type { LibraryDb } from "../library-db";
import type { LibraryTrack } from "../library";
import type { NameEntry } from "../settings";
import type { TrackMetadata } from "../metadata-heuristic";
import { albumOwner, fold, langOf, type NameField, type StoredName } from "./model";
import { DEFAULT_ORDER, nameRank, pick, pickAt, pickReal, pickWithEntry, sortKey, type NameOrder, type Picked } from "./choose";

export interface NamesSettings { list: NameEntry[]; appLang: string; sources?: string[]; artSources?: string[] }
export const namesGen = (s: NamesSettings) => `${s.list.join(",")}|${s.appLang}|${(s.sources ?? []).join(",")}|kind`;

const orders = new Map<string, NameOrder>();
export function nameOrderOf(s: NamesSettings): NameOrder {
  if (!s.sources) return DEFAULT_ORDER;
  const key = s.sources.join(",");
  let o = orders.get(key);
  if (!o) {
    o = { rank: nameRank(s.sources) };
    if (orders.size > 8) orders.clear();
    orders.set(key, o);
  }
  return o;
}
export interface ShownNames { title: string; artist: string; album: string }
export interface ShownRow { id: string; shownTitle: string; shownArtist: string; shownAlbum: string }

const SHOWN_MS = 2000;
const JOINER = /(\s*(?:,|&|\u3001|\u00d7|\bx\b|\b(?:feat|ft)\b\.?|\band\b|\bwith\b|\/)\s*)/i;
const FIELDS: NameField[] = ["title", "artist", "album"];

const songOf = (t: LibraryTrack) => t.songId || `song:${t.id}`;
const tagTitle = (t: LibraryTrack) => t.metadata?.cleanTitle || t.title || "";
const tagArtist = (t: LibraryTrack) => t.metadata?.artist || t.channel || "";
export const serverAlbum = (t: LibraryTrack) => (t.metadata ? "" : (t as LibraryTrack & { album?: string }).album ?? "");
const ownCopies = (t: LibraryTrack) => [`${t.source || "youtube"}:${t.id}`, `downloaded:${t.id}`];

export interface AutoName { value: string; name?: StoredName; origin?: string; entry?: NameEntry }
interface Resolved { names: StoredName[]; title?: StoredName; artist?: StoredName; shown: ShownNames; line: string }
interface Picks { gen: string; title?: Picked; album?: StoredName; line?: StoredName; artistAt: Array<StoredName | undefined> }
interface SongNames { names: StoredName[]; picks?: Picks }

function picksOf(names: StoredName[], s: NamesSettings, gen: string): Picks {
  const o = nameOrderOf(s);
  return { gen, title: pickWithEntry(names, "title", s.list, s.appLang, o), album: pick(names, "album", s.list, s.appLang, o),
           line: pickReal(names, "artist", s.list, s.appLang, o),
           artistAt: s.list.map((e) => pickAt(names, "artist", e, s.list, s.appLang, true, o)) };
}
type Db = Pick<LibraryDb, "namesOf" | "putNames" | "ownersNamed"> &
  Partial<Pick<LibraryDb, "watchNames" | "namesOfOwners" | "hasArtistNames" | "dropNames" | "linkedOwners">>;

export class LibraryNames {
  private changed = new Set<string>();
  private pending = new Map<string, ShownRow>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private songs = new Map<string, SongNames>();
  private credits = new Map<string, StoredName[][] | null>();
  private lineCredits = new Map<string, string[]>();
  private composed = new Map<string, Array<AutoName | undefined>>();
  private artistNames: boolean | undefined;
  private gen = "";
  private sent = new Map<string, ShownNames>();

  constructor(private d: {
    db: Db;
    settings(): NamesSettings;
    now(): number;
    tracksOf?(songId: string): LibraryTrack[];
    allTracks?(): LibraryTrack[];
    onShown?(rows: ShownRow[]): void;
  }) {
    d.db.watchNames?.((owner) => this.forget(owner));
  }

  forget(owner: string | null): void {
    if (owner === null) this.songs.clear();
    else if (!owner.startsWith("artist:")) { this.songs.delete(owner); return; }
    this.credits.clear();
    this.composed.clear();
    this.artistNames = undefined;
  }

  preload(songIds: Iterable<string>): void {
    if (!this.d.db.namesOfOwners) return;
    const missing = [...new Set(songIds)].filter((s) => !this.songs.has(s));
    if (!missing.length) return;
    for (const [song, names] of this.d.db.namesOfOwners(missing)) this.songs.set(song, { names });
  }

  shown(t: LibraryTrack, s = this.d.settings()): ShownNames {
    return this.resolve(t, s).shown;
  }

  shownNames(t: LibraryTrack, s = this.d.settings()): { title?: StoredName; artist?: StoredName; album?: StoredName } {
    const r = this.resolve(t, s), owner = albumOwner(t.metadata?.album, t.metadata?.albumArtist || t.metadata?.artist);
    const album = owner ? this.albumPick(owner, r.names, s, namesGen(s)) : this.song(songOf(t)).picks?.album;
    return { title: r.title, artist: r.artist && r.artist.value === r.shown.artist ? r.artist : undefined,
             album: album && album.value === r.shown.album ? album : undefined };
  }

  autoNames(t: LibraryTrack, s = this.d.settings()): { title?: AutoName; artist?: AutoName; album?: AutoName } {
    const names = this.song(songOf(t)).names.filter((n) => n.origin !== "user");
    const p = picksOf(names, s, ""), o = nameOrderOf(s), out: { title?: AutoName; artist?: AutoName; album?: AutoName } = {};
    if (p.title) out.title = { value: p.title.name.value, name: p.title.name, ...(p.title.entry ? { entry: p.title.entry } : {}) };
    const artist = this.artistOf(p, p.line?.value ?? tagArtist(t), s);
    if (artist.name || artist.origin) out.artist = artist;
    const owner = albumOwner(t.metadata?.album, t.metadata?.albumArtist || t.metadata?.artist);
    const albums = owner ? [...names.filter((n) => n.field === "album"), ...this.song(owner).names.filter((n) => n.origin !== "user")] : names;
    const album = pickWithEntry(albums, "album", s.list, s.appLang, o);
    if (album) out.album = { value: album.name.value, name: album.name, ...(album.entry ? { entry: album.entry } : {}) };
    return out;
  }

  sortKeys(t: LibraryTrack, s = this.d.settings()): { title: string; artist: string } {
    const r = this.resolve(t, s);
    return { title: sortKey(r.title, r.names, r.shown.title),
             artist: r.artist ? sortKey(r.artist, r.names, r.shown.artist) : fold(r.shown.artist) };
  }

  real(t: LibraryTrack, s = this.d.settings()): { title?: string; artist?: string; album?: string } {
    const own = ownCopies(t);
    const names = this.song(songOf(t)).names.filter((n) => n.origin !== "user" || own.includes(n.copy));
    const out: { title?: string; artist?: string; album?: string } = {};
    for (const f of FIELDS) {
      const v = pickReal(names, f, s.list, s.appLang, nameOrderOf(s))?.value;
      if (v) out[f] = v;
    }
    return out;
  }

  fileNames(t: LibraryTrack): { title?: string; artist?: string; album?: string } {
    const s = this.d.settings(), own = ownCopies(t);
    const names = this.song(songOf(t)).names.filter((n) => n.origin !== "user" || own.includes(n.copy));
    const out: { title?: string; artist?: string; album?: string } = {};
    for (const f of FIELDS) {
      const v = pickAt(names, f, "original", s.list, s.appLang, false, nameOrderOf(s))?.value;
      if (v) out[f] = v;
    }
    return out;
  }

  original(songId: string): { title?: string; artist?: string; album?: string } {
    const s = this.d.settings();
    const names = this.song(songId).names.filter((n) => n.origin !== "user");
    const out: { title?: string; artist?: string; album?: string } = {};
    for (const f of FIELDS) {
      const v = pickAt(names, f, "original", s.list, s.appLang, false, nameOrderOf(s))?.value;
      if (v) out[f] = v;
    }
    return out;
  }

  land(songId: string, names: StoredName[], drop: string[] = [], asked = false): void {
    const at = this.d.now(), once = asked || !this.changed.has(songId);
    const tracks = once ? this.d.tracksOf?.(songId) ?? [] : [];
    const s = this.d.settings();
    const before = tracks.map((t) => this.shown(t, s));
    for (const copy of drop) this.d.db.dropNames?.(songId, "generated", copy);
    this.d.db.putNames(songId, names.map((n) => ({ ...n, at: n.at || at })));
    this.forget(songId);
    if (!once) return;
    this.send(tracks, before, s);
    if (asked) this.flush();
  }

  landArtists(owners: Array<[string, StoredName[]]>, asked = false): LibraryTrack[] {
    const had = new Map(owners.map(([owner]) => [owner, this.d.db.namesOf(owner)]));
    const key = (n: StoredName) => `${n.field}\n${n.value}\n${n.origin}\n${n.lang}\n${n.role}`;
    owners = owners.filter(([owner, names]) => {
      const stored = new Set(had.get(owner)!.map(key));
      return names.some((n) => n.value && !stored.has(key(n)));
    });
    if (!owners.length) return [];
    const s = this.d.settings(), all = this.d.allTracks?.() ?? [];
    const named = new Set<string>();
    for (const [owner, names] of owners)
      for (const n of [...names, ...had.get(owner)!]) if (n.field === "artist") named.add(fold(n.value));
    this.preload(all.map(songOf));
    const crediting = all.filter((t) => this.creditsOf(this.lineOf(t, s)).some((c) => named.has(c)));
    const fresh = asked ? crediting : crediting.filter((t) => !this.changed.has(songOf(t)));
    const before = fresh.map((t) => this.shown(t, s));
    for (const [owner, names] of owners) {
      this.d.db.putNames(owner, names);
      this.forget(owner);
    }
    this.send(fresh, before, s);
    if (asked) this.flush();
    return crediting;
  }

  private send(tracks: LibraryTrack[], before: ShownNames[], s: NamesSettings): void {
    const rows: ShownRow[] = [];
    tracks.forEach((t, i) => {
      const now = this.shown(t, s), was = before[i];
      if (now.title !== was.title || now.artist !== was.artist || now.album !== was.album) {
        rows.push({ id: t.id, shownTitle: now.title, shownArtist: now.artist, shownAlbum: now.album });
        this.changed.add(songOf(t));
      }
    });
    if (!rows.length) return;
    for (const r of rows) this.pending.set(r.id, r);
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), SHOWN_MS);
      this.timer.unref?.();
    }
  }

  creditNames(t: LibraryTrack, s = this.d.settings()): StoredName[] {
    return this.creditsOf(this.lineOf(t, s)).flatMap((c) => (this.ownerNames(c) ?? []).flat());
  }

  private lineOf(t: LibraryTrack, s: NamesSettings): string {
    return this.resolve(t, s).line;
  }

  private creditsOf(line: string): string[] {
    let out = this.lineCredits.get(line);
    if (!out) {
      out = line.split(JOINER).filter((_, i) => i % 2 === 0).map(fold).filter(Boolean);
      this.lineCredits.set(line, out);
    }
    return out;
  }

  changedThisRun(songId: string): boolean {
    return this.changed.has(songId);
  }

  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.pending.size) return;
    const rows = [...this.pending.values()];
    this.pending.clear();
    for (const r of rows) this.noteSent(r.id, { title: r.shownTitle, artist: r.shownArtist, album: r.shownAlbum });
    this.d.onShown?.(rows);
  }

  noteSent(id: string, shown: ShownNames): void {
    this.sent.set(id, shown);
  }

  catchUp(tracks: LibraryTrack[], s = this.d.settings()): void {
    for (const t of tracks) {
      const was = this.sent.get(t.id);
      if (!was) continue;
      const now = this.shown(t, s);
      if (now.title !== was.title || now.artist !== was.artist || now.album !== was.album)
        this.pending.set(t.id, { id: t.id, shownTitle: now.title, shownArtist: now.artist, shownAlbum: now.album });
    }
    this.flush();
  }

  stop(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.pending.clear();
  }

  private song(songId: string): SongNames {
    let c = this.songs.get(songId);
    if (!c) this.songs.set(songId, c = { names: this.d.db.namesOf(songId) });
    return c;
  }

  private resolve(t: LibraryTrack, s: NamesSettings): Resolved {
    const gen = namesGen(s);
    if (gen !== this.gen) { this.gen = gen; this.composed.clear(); }
    const c = this.song(songOf(t)), names = c.names;
    if (c.picks?.gen !== gen) c.picks = picksOf(names, s, gen);
    const p = c.picks;
    const owner = albumOwner(t.metadata?.album, t.metadata?.albumArtist || t.metadata?.artist);
    const album = owner ? this.albumPick(owner, names, s, gen) : p.album;
    const fallback = p.line?.value ?? tagArtist(t);
    const artist = this.artistOf(p, fallback, s);
    return { names, title: p.title?.name, artist: artist.name, line: fallback,
             shown: { title: p.title?.name.value ?? tagTitle(t), artist: artist.value, album: album?.value ?? t.metadata?.album ?? serverAlbum(t) } };
  }

  private artistOf(p: Picks, fallback: string, s: NamesSettings): AutoName {
    for (let i = 0; i < s.list.length; i++) {
      const hit = p.artistAt[i], entry = s.list[i];
      if (hit && hit.origin !== "generated") return { value: hit.value, name: hit, entry };
      const composed = this.compose(fallback, i, s);
      if (composed) return composed;
      if (hit) return { value: hit.value, name: hit, entry };
    }
    return { value: fallback, ...(p.line ? { name: p.line } : {}) };
  }

  private albumPick(owner: string, names: StoredName[], s: NamesSettings, gen: string): StoredName | undefined {
    const o = this.song(owner);
    const key = `${gen}|${names.length}`;
    const memo = (o as SongNames & { albumFor?: Map<string, StoredName | undefined> });
    if (!memo.albumFor) memo.albumFor = new Map();
    const id = `${key}|${names.filter((n) => n.field === "album").map((n) => n.value).join("\n")}`;
    if (!memo.albumFor.has(id)) memo.albumFor.set(id, pick([...names.filter((n) => n.field === "album"), ...o.names], "album", s.list, s.appLang, nameOrderOf(s)));
    return memo.albumFor.get(id);
  }

  private compose(line: string, i: number, s: NamesSettings): AutoName | undefined {
    if (this.artistNames === undefined) this.artistNames = this.d.db.hasArtistNames?.() ?? true;
    if (!this.artistNames) return undefined;
    let at = this.composed.get(line);
    if (!at) {
      const parts = this.parts(line), o = nameOrderOf(s);
      at = s.list.map((entry) => {
        if (!parts) return undefined;
        let out = "", origin: string | undefined;
        for (const p of parts) {
          if (typeof p === "string") { out += p; continue; }
          const hits = p.map((names) => pickAt(names, "artist", entry, s.list, s.appLang, true, o));
          const hit = hits[0];
          if (!hit || hits.some((h) => !h || fold(h.value) !== fold(hit.value))) return undefined;
          out += hit.value;
          origin ??= hit.origin;
        }
        return { value: out, entry, ...(origin ? { origin } : {}) };
      });
      this.composed.set(line, at);
    }
    return at[i];
  }

  private parts(line: string): Array<string | StoredName[][]> | null {
    const parts: Array<string | StoredName[][]> = [];
    for (const [i, part] of line.split(JOINER).entries()) {
      if (i % 2) { parts.push(part); continue; }
      const own = this.ownerNames(part);
      if (!own) return null;
      parts.push(own);
    }
    return parts;
  }

  private ownerNames(credit: string): StoredName[][] | null {
    const memo = this.credits.get(credit);
    if (memo !== undefined) return memo;
    const folded = fold(credit);
    const owners = folded ? this.d.db.ownersNamed("artist", folded, "artist:") : [];
    const groups = new Map<string, string[]>();
    for (const o of owners) {
      const g = this.d.db.linkedOwners?.(o) ?? [o];
      groups.set(g.join("\n"), g);
    }
    const out = groups.size ? [...groups.values()].map((g) => g.flatMap((o) => this.d.db.namesOf(o))) : null;
    this.credits.set(credit, out);
    return out;
  }
}

export function chooseTags<T extends TrackMetadata>(m: T, s: NamesSettings): T {
  if (!m.names) return m;
  const names: StoredName[] = [];
  const add = (set: { artist?: string; cleanTitle?: string; album?: string } | undefined, original: boolean) => {
    for (const [field, value] of [["title", set?.cleanTitle], ["artist", set?.artist], ["album", set?.album]] as const)
      if (value) names.push({ field, value, lang: original ? langOf(value) : s.appLang, origin: "ytm",
                              role: original ? "original" : "", copy: "", at: 0 });
  };
  add(m.names.original, true);
  add(m.names.app, false);
  const out = { ...m };
  for (const [field, key] of [["title", "cleanTitle"], ["artist", "artist"], ["album", "album"]] as const) {
    const v = pickReal(names, field, s.list, s.appLang, nameOrderOf(s))?.value;
    if (v) out[key] = v;
  }
  return out;
}
