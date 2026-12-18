import type { IdentityStore } from "../songs/identity";
import type { LibraryTrack } from "../library";
import { fold, langOf, spellsKana, type NameField, type StoredName } from "./model";
import { topOriginal } from "./choose";
import { ownCopyOf } from "./sources";
import { uploadedNames } from "./uploaded";
import type { TrackWords } from "./music-words";
import type { VideoTitle } from "./youtube-title";
import { cleanTitle } from "./uploaded";
export { cleanTitle };
import { hanLanguage, needsReading, readingNames, readLangOf } from "../readings/readings";
import type { ReadItem, ReadLang, Reading } from "../readings/other";

export const NAMES_YOUTUBE = "names:youtube";
const GAP_MS = 2000;
const DAILY_CAP = 1000;
const DAY_MS = 86_400_000;
const BUSY_MS = 250;
const IDLE_MS = 3_600_000;
const PRUNE_MS = 3_600_000;
const REST_AFTER = 3;
const NO_VIDEO_MS = 30 * 86_400_000;

export interface NamesLibrary {
  tracks(): LibraryTrack[];
  track(id: string): LibraryTrack | undefined;
  songOf(t: LibraryTrack): string;
  appLang(): string;
  musicWords?(t: LibraryTrack): TrackWords | undefined;
}

export interface NamesQueueDeps {
  library: NamesLibrary;
  names: { land(songId: string, names: StoredName[]): void };
  videoTitle(videoId: string): Promise<VideoTitle | null>;
  busy(): boolean;
  checks: Pick<IdentityStore, "checkOf" | "noteCheck" | "noteFailed" | "noteRequest" | "requestsSince" | "pruneRequests">;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(m: string): void;
}

type Outcome = "stored" | "answered" | "none" | "failed";

const message = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0];
const isYoutube = (t: LibraryTrack) => (!t.source || t.source === "youtube") && !t.id.startsWith("local-");

export class NamesQueue {
  private sent: number[] = [];
  private seeded = false;
  private pruned = 0;
  private asking = new Map<string, Promise<Outcome>>();
  private gen = 0;
  private walking = false;
  private wake: (() => void) | undefined;

  constructor(private d: NamesQueueDeps) {}

  added(trackId: string): void {
    const t = this.d.library.track(trackId);
    if (!t || !isYoutube(t) || this.answered(ownCopyOf(t))) return;
    void this.ask(t);
  }

  async recheck(copyKey: string): Promise<boolean> {
    const at = copyKey.indexOf(":");
    const t = this.d.library.track(copyKey.slice(at + 1));
    if (!t || !isYoutube(t) || ownCopyOf(t) !== copyKey) return false;
    if (this.answered(copyKey)) return false;
    return (await this.ask(t)) === "stored";
  }

  startBackground(): void {
    if (this.walking) { this.wake?.(); return; }
    this.walking = true;
    const gen = this.gen;
    void this.background(gen)
      .catch((e) => this.d.log(`[names] background: ${message(e)}`))
      .finally(() => { if (gen === this.gen) this.walking = false; });
  }

  stop(): void {
    this.gen++;
    this.walking = false;
    this.wake?.();
  }

  private ask(t: LibraryTrack, hold = false): Promise<Outcome> {
    const copy = ownCopyOf(t);
    let run = this.asking.get(copy);
    if (!run) {
      run = this.askNow(t, copy, hold).finally(() => this.asking.delete(copy));
      this.asking.set(copy, run);
    }
    return run;
  }

  private async askNow(t: LibraryTrack, copy: string, hold: boolean): Promise<Outcome> {
    this.count();
    let answer: VideoTitle | null;
    try {
      answer = await this.d.videoTitle(t.id);
    } catch (e) {
      this.noteFailed(copy);
      this.d.log(`[names] ${t.id}: ${message(e)}`);
      return "failed";
    }
    if (!answer && hold) return "none";
    try {
      this.d.checks.noteCheck(copy, NAMES_YOUTUBE, answer !== null, this.d.now());
      if (!answer) return "none";
      const now = this.d.library.track(t.id);
      return now && this.store(now, answer) ? "stored" : "answered";
    } catch (e) {
      this.d.log(`[names] ${t.id}: ${message(e)}`);
      return "failed";
    }
  }

  private store(t: LibraryTrack, a: VideoTitle): boolean {
    const names = uploadedNames(t, a, this.d.library.appLang(), this.d.now(), this.d.library.musicWords?.(t));
    if (!names) return false;
    this.d.names.land(this.d.library.songOf(t), names);
    return true;
  }

  private async background(gen: number): Promise<void> {
    const live = () => gen === this.gen;
    let last = -Infinity;
    while (live()) {
      let asked = 0, capped = 0, streak = 0, held: string[] = [];
      const noteHeld = () => {
        for (const c of held) this.d.checks.noteCheck(c, NAMES_YOUTUBE, false, this.d.now());
        held = [];
      };
      const due = this.d.library.tracks().filter((t) => isYoutube(t) && this.due(ownCopyOf(t)))
        .sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0));
      for (const t of due) {
        if (!live()) return;
        if (!this.open()) { capped = this.sent[0] + DAY_MS - this.d.now() + 1; break; }
        const wait = last + GAP_MS - this.d.now();
        if (wait > 0) await this.d.sleep(wait);
        while (live() && this.d.busy()) await this.d.sleep(BUSY_MS);
        if (!live()) return;
        const copy = ownCopyOf(t);
        if (!this.d.library.track(t.id) || !this.due(copy)) continue;
        last = this.d.now();
        asked++;
        const outcome = await this.ask(t, true);
        if (outcome === "none") held.push(copy);
        if (outcome === "none" || outcome === "failed") streak++;
        else { noteHeld(); streak = 0; }
        if (streak >= REST_AFTER) {
          for (const c of held) this.noteFailed(c);
          held = [];
          streak = 0;
          this.d.log(`[names] YouTube is not answering; the background rests for an hour`);
          await this.d.sleep(IDLE_MS);
        }
      }
      noteHeld();
      if (capped > 0 && live()) await this.d.sleep(Math.min(capped, IDLE_MS));
      else if (!asked && live()) {
        await Promise.race([this.d.sleep(IDLE_MS), new Promise<void>((ok) => { this.wake = ok; })]);
        this.wake = undefined;
      }
    }
  }

  private due(copy: string): boolean {
    if (this.asking.has(copy)) return false;
    const check = this.d.checks.checkOf(copy, NAMES_YOUTUBE);
    if (check?.fails) return this.d.now() - check.at >= DAY_MS;
    return !check || (!check.found && this.d.now() - check.at >= NO_VIDEO_MS);
  }

  private answered(copy: string): boolean {
    const check = this.d.checks.checkOf(copy, NAMES_YOUTUBE);
    return !!check && !check.fails;
  }

  private noteFailed(copy: string): void {
    try { this.d.checks.noteFailed(copy, NAMES_YOUTUBE, this.d.now()); }
    catch (e) { this.d.log(`[names] ${copy}: ${message(e)}`); }
  }

  private open(): boolean {
    this.seed();
    const now = this.d.now();
    while (this.sent.length && this.sent[0] <= now - DAY_MS) this.sent.shift();
    return this.sent.length < DAILY_CAP;
  }

  private count(): void {
    this.seed();
    const now = this.d.now();
    this.sent.push(now);
    try {
      this.d.checks.noteRequest(NAMES_YOUTUBE, now);
      if (now - this.pruned >= PRUNE_MS) { this.pruned = now; this.d.checks.pruneRequests(now - DAY_MS); }
    } catch (e) {
      this.d.log(`[names] requests: ${message(e)}`);
    }
  }

  private seed(): void {
    if (this.seeded) return;
    this.seeded = true;
    this.pruned = this.d.now();
    try {
      this.sent = this.d.checks.requestsSince(this.d.now() - DAY_MS).filter((r) => r.source === NAMES_YOUTUBE).map((r) => r.at);
    } catch (e) {
      this.d.log(`[names] requests: ${message(e)}`);
    }
  }
}

export interface Reader {
  read(items: ReadItem[]): Promise<Array<Reading | null> | undefined>;
  hold?(): void;
  release?(): void;
}

export interface ReadingsLibrary {
  tracks(): LibraryTrack[];
  tracksOfSong(song: string): LibraryTrack[];
  songOf(t: LibraryTrack): string;
  namesOf(songs: string[]): Map<string, StoredName[]>;
  creditNames(t: LibraryTrack): StoredName[];
  workLanguagesOf(song: string): string[];
  speechLanguagesOf(song: string): string[];
  landReadings(song: string, names: StoredName[], drop: string[]): void;
}

export interface ReadingQueueDeps {
  library: ReadingsLibrary;
  reader: Reader;
  busy(): boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(m: string): void;
}

const READ_BATCH = 50;
const SONG_CHUNK = 500;
const RETRY_MS = 600_000;
const READ_FIELDS: NameField[] = ["title", "artist"];
const SOURCE_SKIP = new Set(["hint", "reading", "sort", "translation"]);

interface ReadJob { song: string; drop: string[]; keep: StoredName[]; items: Array<{ of: StoredName; lang: ReadLang }> }

function withShownText(names: StoredName[], field: NameField, t: LibraryTrack): StoredName[] {
  if (names.some((n) => n.field === field && n.origin !== "generated" && !SOURCE_SKIP.has(n.role))) return names;
  if (field === "artist") {
    const tag = t.metadata?.artist || t.channel || "";
    const own = names.find((n) => n.field === field && n.origin === "source" && n.role === "hint" && n.value === tag);
    return own ? [...names, { ...own, role: "" }] : names;
  }
  const raw = t.title ?? "", tag = (t.metadata?.cleanTitle || cleanTitle(raw, t.channel ?? "", t.channel ?? "") || "").trim();
  const own = names.find((n) => n.field === field && n.origin === "source" && n.role === "hint" && n.value === raw);
  return own && tag ? [...names, { ...own, value: tag, lang: langOf(tag), role: "" }] : names;
}

const latinLetters = (s: string) => fold(s).replace(/[^a-z]/g, "");
function readsOtherText(reading: string, name: string): boolean {
  const have = latinLetters(name);
  let i = 0;
  for (const ch of latinLetters(reading)) {
    i = have.indexOf(ch, i) + 1;
    if (!i) return true;
  }
  return false;
}

const latinTag = (lang: ReadLang, of: StoredName) => readingNames(of, { latin: "x" }, lang)[0].lang;

export class ReadingQueue {
  private due = new Set<string>();
  private all = false;
  private gen = 0;
  private walking = false;
  private unread = new Set<string>();
  private landing = false;
  private started = false;
  private soon = new Set<string>();
  private hurrying = false;

  constructor(private d: ReadingQueueDeps) {}

  want(song: string | null, now = false): void {
    if (this.landing) return;
    if (now && song?.startsWith("song:")) { this.soon.add(song); this.hurry(); return; }
    if (song === null) this.all = true;
    else if (song.startsWith("song:")) this.due.add(song);
    else return;
    if (this.started) this.kick();
  }

  startBackground(): void {
    this.started = true;
    this.want(null);
  }

  running(): boolean { return this.walking || this.hurrying; }

  stop(): void {
    this.gen++;
    this.walking = false;
    this.hurrying = false;
    this.due.clear();
    this.soon.clear();
    this.all = false;
  }

  private hurry(): void {
    if (this.hurrying) return;
    this.hurrying = true;
    const gen = this.gen;
    void this.runSoon(gen)
      .catch((e) => this.d.log(`[readings] ${message(e)}`))
      .finally(() => { if (gen === this.gen) this.hurrying = false; });
  }

  private async runSoon(gen: number): Promise<void> {
    const live = () => gen === this.gen;
    const hold = { held: false };
    try {
      while (live() && this.soon.size) {
        await this.d.sleep(0);
        const songs = [...this.soon];
        this.soon.clear();
        if (!await this.readSongs(songs, undefined, live, hold, false) && live()) {
          for (const s of songs) this.due.add(s);
          if (this.started) this.kick();
        }
      }
    } finally {
      if (hold.held) this.d.reader.release?.();
    }
  }

  private kick(): void {
    if (this.walking) return;
    this.walking = true;
    const gen = this.gen;
    void this.run(gen)
      .catch((e) => this.d.log(`[readings] ${message(e)}`))
      .finally(() => { if (gen === this.gen) this.walking = false; });
  }

  private async run(gen: number): Promise<void> {
    const live = () => gen === this.gen;
    const hold = { held: false };
    try {
      while (live() && (this.all || this.due.size)) {
        await this.d.sleep(0);
        let bySong: Map<string, LibraryTrack[]> | undefined;
        if (this.all) {
          bySong = new Map();
          for (const t of this.d.library.tracks()) {
            const s = this.d.library.songOf(t), at = bySong.get(s);
            if (at) at.push(t); else bySong.set(s, [t]);
          }
        }
        const all = this.all, songs = bySong ? [...bySong.keys()] : [...this.due];
        this.all = false;
        this.due.clear();
        const ok = await this.readSongs(songs, bySong, live, hold, true);
        if (ok || !live()) continue;
        if (all) this.all = true; else for (const s of songs) this.due.add(s);
        if (hold.held) { hold.held = false; this.d.reader.release?.(); }
        await this.d.sleep(RETRY_MS);
      }
    } finally {
      if (hold.held) this.d.reader.release?.();
    }
  }

  private async readSongs(songs: string[], bySong: Map<string, LibraryTrack[]> | undefined, live: () => boolean,
                          hold: { held: boolean }, wait: boolean): Promise<boolean> {
    let jobs: ReadJob[] = [], texts = 0;
    for (let i = 0; i < songs.length && live(); i += SONG_CHUNK) {
      const part = songs.slice(i, i + SONG_CHUNK), names = this.d.library.namesOf(part);
      for (const s of part) {
        const tracks = bySong ? bySong.get(s)! : this.d.library.tracksOfSong(s);
        const job = tracks.length ? this.jobOf(s, tracks, names.get(s) ?? []) : null;
        if (!job) continue;
        if (texts && texts + job.items.length > READ_BATCH) {
          const ok = await this.batch(jobs, live, hold, wait);
          jobs = [];
          texts = 0;
          if (!ok) return false;
        }
        if (!live()) return true;
        jobs.push(job);
        texts += job.items.length;
      }
      if (i + SONG_CHUNK < songs.length) await this.d.sleep(0);
    }
    return jobs.length && live() ? this.batch(jobs, live, hold, wait) : true;
  }

  private jobOf(song: string, tracks: LibraryTrack[], names: StoredName[]): ReadJob | null {
    const t = tracks[0];
    let credit: StoredName[] | undefined, han: "ja" | "zh" | null | undefined;
    const creditNames = () => credit ??= this.d.library.creditNames(t).filter((n) => n.field === "artist");
    const items: ReadJob["items"] = [], stale = new Set<string>(), unfit = new Set<StoredName>();
    const generated = names.filter((n) => n.origin === "generated");
    for (const field of READ_FIELDS) {
      const pool = withShownText(names, field, t);
      if (!needsReading(pool, field)) continue;
      if (field === "artist" && !needsReading([...pool, ...creditNames()], field)) continue;
      const sources = pool.filter((n) => n.field === field && n.origin !== "generated" && !SOURCE_SKIP.has(n.role)
        && readLangOf(n.value, "zh") !== null);
      const of = topOriginal(sources, field) ?? sources[0];
      if (!of) continue;
      han ??= hanLanguage({ names, artistNames: creditNames(), channel: t.channel ?? "",
                            workLanguage: this.d.library.workLanguagesOf(song),
                            speechLanguage: this.d.library.speechLanguagesOf(song) });
      const lang = readLangOf(of.value, han);
      if (!lang) continue;
      const tag = latinTag(lang, of);
      const mine = generated.filter((g) => g.field === field);
      const misread = lang === "ja" && mine.some((g) => g.copy === of.copy && g.lang === "ja-Hira"
        && (!spellsKana(g.value, of.value) || readsOtherText(g.value, of.value)));
      const fits = (g: StoredName) => g.copy === of.copy && g.at >= of.at && !misread
        && (g.lang === tag || (lang === "ja" && g.lang === "ja-Hira"));
      for (const g of mine) if (!fits(g)) { stale.add(g.copy); unfit.add(g); }
      if (mine.some((g) => fits(g) && g.lang === tag)) continue;
      if (this.unread.has(`${song}\n${field}\n${of.value}\n${lang}`)) continue;
      items.push({ of, lang });
    }
    if (!items.length && !stale.size) return null;
    const keep = generated.filter((g) => stale.has(g.copy) && !unfit.has(g));
    return { song, drop: [...stale], keep, items };
  }

  private async batch(jobs: ReadJob[], live: () => boolean, hold: { held: boolean }, wait: boolean): Promise<boolean> {
    const items = jobs.flatMap((j) => j.items.map((x) => ({ text: x.of.value, lang: x.lang })));
    let out: Array<Reading | null> | undefined = [];
    if (items.length) {
      if (wait && this.d.busy()) {
        if (hold.held) { hold.held = false; this.d.reader.release?.(); }
        while (live() && this.d.busy()) await this.d.sleep(BUSY_MS);
      }
      if (!live()) return true;
      if (!hold.held) { hold.held = true; this.d.reader.hold?.(); }
      try { out = await this.d.reader.read(items); }
      catch (e) { this.d.log(`[readings] ${message(e)}`); out = undefined; }
      if (!live()) return true;
      if (!out) return false;
    }
    let k = 0;
    const at = this.d.now();
    for (const j of jobs) {
      const names = [...j.keep];
      for (const x of j.items) {
        const r = out[k++];
        if (r) names.push(...readingNames(x.of, r, x.lang, Math.max(at, x.of.at)));
        if (!r?.latin) this.unread.add(`${j.song}\n${x.of.field}\n${x.of.value}\n${x.lang}`);
      }
      if (!names.length && !j.drop.length) continue;
      this.landing = true;
      try { this.d.library.landReadings(j.song, names, j.drop); }
      catch (e) { this.d.log(`[readings] ${j.song}: ${message(e)}`); }
      finally { this.landing = false; }
    }
    return true;
  }
}
