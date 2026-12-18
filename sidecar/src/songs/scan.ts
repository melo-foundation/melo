import type { LastLookup, LibraryTrack, PrintResult } from "../library";
import { ownSong } from "../library-db";
import type { Copy } from "./copies";
import { streamKey } from "./copies";
import { bandSignatureSliced, fineScore, fineSame, FINE_HOP, FINE_RATE } from "./finecheck";
import { alignedOffset, FRAMES_PER_SECOND, MIN_OVERLAP, soundVerdict, type Print } from "./fingerprint";
import type { Identity, IdentitySettings, IdentityStore, SoundWatch } from "./identity";
import { HeadLog, LISTEN_DAILY, type HeadFault } from "./listen-ahead";
import { BACKGROUND_GAP_MS, BROWSE_CAP, MISS_TTL_BACKGROUND_MS, REST_AFTER, REST_MS, type MatchQueue } from "./matching";
import type { Levels } from "./model";
import { atLowPriority, prepareIdleGroup } from "../low-priority";
export { LOUDEST_TARGET_LUFS, wantsLevel } from "./model";

const BUSY_MS = 250;
const FILE_GAP_MS = 2000;
const WAIT_MS = 60_000;
export const SCAN_SHARE = BROWSE_CAP / 2;
export const ADD_SHARE = LISTEN_DAILY / 2;
const ADD_HEADS = "+added";
export const LEVEL_ADD_SHARE = LISTEN_DAILY / 4;
const LEVEL_HEADS = "+levels";
const BACKFILL = "levels";
const DAY_MS = 86_400_000;
const LISTEN = "listen";

export interface ScanState {
  running: boolean; done: number; total: number; pass: ScanPass; passDone: number; passTotal: number; waiting: string;
  printed: number; skipped: number; merged: number; suggested: number;
  lookedUp: number; found: number; notFound: number; unanswered: number;
}
export type ScanPass = "" | "merge" | "lookup" | "levels";

const HOLD_SHOWN_MS = 2000;

export const LOOKUP_STALE_MS = 180 * 86_400_000;
export const LOOKUP_MISS_WAIT_MS = [86_400_000, 7 * 86_400_000, 30 * 86_400_000];
export const LOOKUP_FAILED_WAIT_MS = [3_600_000, 6 * 3_600_000, 86_400_000];
const waitOf = (waits: number[], n: number) => waits[Math.min(Math.max(n, 1), waits.length) - 1];

export interface SongLookups {
  last(t: LibraryTrack): LastLookup;
  run(t: LibraryTrack): Promise<"found" | "none" | "unanswered">;
  pace?(on: boolean): void;
}

export function lookupDue(l: LastLookup, now: number): boolean {
  if (l.found !== undefined && now - l.found < LOOKUP_STALE_MS) return false;
  if (l.failed !== undefined && now - l.failed < waitOf(LOOKUP_FAILED_WAIT_MS, l.fails ?? 1)) return false;
  return l.missed === undefined || now - l.missed >= waitOf(LOOKUP_MISS_WAIT_MS, l.misses ?? 1);
}
export type FetchedHead = { file: string; duration: number } | { fault: HeadFault; why: string };

const YOUTUBE = "youtube";

export interface ScanLevels {
  wanting(t: LibraryTrack): Copy[];
  fetchWhole(c: Copy, request: () => void, signal: AbortSignal): Promise<FetchedHead>;
  measure(file: string, signal: AbortSignal): Promise<Required<Levels> | undefined>;
  keep(c: Copy, levels: Required<Levels>): void;
  tags?(c: Copy, request: () => void, signal: AbortSignal): Promise<{ levels?: Required<Levels>; local: boolean } | undefined>;
  levelless?(t: LibraryTrack): Copy[];
}

export interface ScanDeps {
  identity: Identity;
  store: Pick<IdentityStore, "storedPrint" | "soundCandidates" | "trackById" | "tracksOfSong" | "libraryTracks" | "noteCheck"
    | "checksSince" | "checkOf" | "noteRequest" | "requestsSince" | "putPairing" | "pairings" | "dropPairing" | "storedCopy"
    | "suggestionsCappedBy" | "dropSuggestion">;
  settings(): IdentitySettings;
  heads?: HeadLog;
  ask(): boolean;
  open(): boolean;
  fileOf(t: LibraryTrack): string | undefined;
  printFile(t: LibraryTrack): Promise<PrintResult>;
  levels?: ScanLevels;
  songLookup?: SongLookups;
  queue: Pick<MatchQueue, "requests" | "working">;
  plays(source: string): boolean;
  fetchHead(c: Copy, request: () => void, signal: AbortSignal): Promise<FetchedHead>;
  printOf(file: string): Promise<Print | "missing" | null>;
  headLevels?(key: string, file: string, duration: number): Promise<void>;
  decode(file: string): Promise<Float32Array | null>;
  drop(file: string): void;
  settle?(): Promise<void>;
  lookup?(copyKey: string, p: Print): Promise<void>;
  busy(): boolean;
  busyWhy?(): string;
  downloading(): boolean;
  metered(): boolean;
  changed(songIds: string[]): void;
  progress(s: ScanState): void;
  checking?(ids: string[], on: boolean): void;
  finished(s: ScanState & { stopped: boolean }): void;
  remember(running: boolean): void;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(m: string): void;
}

const scrub = (s: string) => s.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>");
const said = (e: unknown) => scrub(String((e as Error)?.message ?? e).split("\n")[0]);
const songOf = (t: LibraryTrack) => t.songId || ownSong(t.id);
const fileKey = (t: LibraryTrack) => `downloaded:${t.id}`;
const splitKey = (key: string): [string, string] => {
  const at = key.indexOf(":");
  return at < 0 ? [key, ""] : [key.slice(0, at), key.slice(at + 1)];
};

type Step = "printed" | "scanned" | "skipped" | "wait" | "stop";
type Signature = Promise<Uint8Array[] | null>;
interface Run { tag: string; why: string; merged(): void; suggested(): void; fetch: { abort?: AbortController } }
interface Heard { p: Print; q: Print; mine: string; theirs: string; offsets: number[]; head?: string }
interface Pairing { key?: string; holders: Map<string, string | undefined> }
type Verdict = "same" | "different" | "unsure" | undefined;

export function addHooks(o: { onTracksAdded(fn: ((ids: string[]) => void) | null): void; listed(ids: string[]): void;
                              scan: Pick<LibraryScan, "added"> }): (ids: string[]) => void {
  o.onTracksAdded(o.listed);
  return (ids) => o.scan.added(ids);
}

export class LibraryScan implements SoundWatch {
  private st: ScanState = { running: false, done: 0, total: 0, pass: "", passDone: 0, passTotal: 0, waiting: "",
                            printed: 0, skipped: 0, merged: 0, suggested: 0, lookedUp: 0, found: 0, notFound: 0, unanswered: 0 };
  private holding = { why: "", since: 0 };
  private gen = 0;
  private walking: Run = { tag: "[scan]", why: "scan", merged: () => { this.st.merged++; }, suggested: () => { this.st.suggested++; },
                           fetch: {} };
  private pairs: Run = { tag: "[sound]", why: "print", merged: () => {}, suggested: () => {}, fetch: {} };
  private inHand: string | undefined;
  private hearing: string | undefined;
  private noPrinter = false;
  private pending = new Map<string, Pairing>();
  private checks = new Map<string, boolean>();
  private pairing: Promise<void> | undefined;
  private nudge: (() => void) | undefined;
  private lastDecode = -Infinity;
  private lastHead = -Infinity;
  private lastFile = -Infinity;
  private run: Promise<void> = Promise.resolve();
  private closed = false;
  private heads: HeadLog;
  private sent: Map<string, number[]> | undefined;
  private measured = 0;
  private levelsOnly = false;
  private restartMerge = false;
  private levelGen = 0;
  private addedLevels: string[] = [];
  private leveling: Promise<void> | undefined;
  private backfilling: Promise<void> | undefined;
  private levelRun: Run = { tag: "[level]", why: "level", merged: () => {}, suggested: () => {}, fetch: {} };
  private levelTried = new Set<string>();
  private tagsTried = new Map<string, "local" | "none">();
  private addTried = new Set<string>();
  private unanswered = new Map<string, number>();
  private rests = new Map<string, number>();
  private restUntil = new Map<string, number>();

  constructor(private d: ScanDeps) {
    this.heads = d.heads ?? new HeadLog({ checks: d.store, now: d.now, log: d.log });
  }

  state(): ScanState { return { ...this.st }; }

  start(): boolean {
    if (this.st.running || !this.d.open() || (this.d.settings().merge === "off" && !this.d.levels && !this.d.songLookup)) return false;
    this.levelsOnly = this.d.settings().merge === "off";
    const tracks = [...this.d.store.libraryTracks()].map((t) => t.id);
    const passes = (this.levelsOnly ? 0 : 1) + (this.d.songLookup ? 1 : 0) + (this.d.levels ? 1 : 0);
    this.st = { running: true, done: 0, total: tracks.length * passes,
                pass: this.levelsOnly ? (this.d.songLookup ? "lookup" : "levels") : "merge", passDone: 0, passTotal: tracks.length, waiting: "",
                printed: 0, skipped: 0, merged: 0, suggested: 0, lookedUp: 0, found: 0, notFound: 0, unanswered: 0 };
    this.holding = { why: "", since: 0 };
    this.measured = 0;
    this.levelTried.clear();
    const gen = ++this.gen;
    this.closed = false;
    this.d.remember(true);
    this.d.progress(this.state());
    prepareIdleGroup();
    this.run = atLowPriority(() => this.walk(tracks, gen)).catch((e) => this.d.log(`[scan] ${said(e)}`)).finally(() => {
      if (gen !== this.gen) return;
      this.st.running = false;
      if (this.restartMerge) {
        this.restartMerge = false;
        this.d.log("[scan] Merge turned on: the scan starts again with its merge work");
        this.start();
        return;
      }
      if (this.d.open()) this.d.remember(false);
      if (this.d.levels) this.d.log(`[scan] measured the loudness of ${this.measured} stream copies`);
      this.d.log(this.closed ? `[scan] the library closed: ${this.summary()}` : `[scan] ${this.summary()}`);
      this.d.finished({ ...this.state(), stopped: this.st.done < this.st.total });
    });
    return true;
  }

  stop(): void {
    if (!this.st.running) return;
    this.gen++;
    this.walking.fetch.abort?.abort();
    this.st.running = false;
    if (this.d.open()) this.d.remember(false);
    this.d.log(`[scan] stopped: ${this.summary()}`);
    this.d.finished({ ...this.state(), stopped: true });
  }

  soundPrinted(copyKey: string): void {
    const t = this.memberOf(copyKey);
    if (!t || t.id === this.inHand || t.id === this.hearing) return;
    this.queuePairing(t.id, (x) => { x.key = copyKey; });
  }

  added(trackIds: string[]): void {
    try { this.printAdded(trackIds); } finally { this.levelAdded(trackIds); }
  }

  private printAdded(trackIds: string[]): void {
    if (this.noPrinter || this.d.settings().merge === "off" || !this.d.open()) return;
    for (const id of trackIds) {
      let key: string | undefined;
      try {
        const t = this.d.store.trackById(id);
        key = t && !this.d.fileOf(t) ? streamKey(t) : undefined;
        if (!key || this.d.store.storedPrint(key)?.raw.length) continue;
      } catch (e) { this.d.log(`[sound] ${id}: ${said(e)}`); continue; }
      if (!this.checks.has(id)) this.checks.set(id, false);
      this.queuePairing(id, (x) => { x.key = key; });
    }
  }

  private levelAdded(ids: string[]): void {
    if (!this.d.levels || !this.d.open()) return;
    for (const id of ids) if (!this.addedLevels.includes(id)) this.addedLevels.push(id);
    this.leveling ??= this.levelAll().catch((e) => this.d.log(`[level] ${said(e)}`)).finally(() => { this.leveling = undefined; });
  }

  private async levelAll(): Promise<void> {
    const gen = this.levelGen;
    const live = () => gen === this.levelGen && this.d.open();
    const until = new Map<string, number>();
    while (this.addedLevels.length) {
      while (this.checks.size && this.pairing) await this.pairing;
      if (!live()) { this.addedLevels = []; return; }
      const now = this.d.now();
      const i = this.addedLevels.findIndex((id) => (until.get(id) ?? 0) <= now);
      if (i < 0) {
        this.hold("daily download limit");
        await this.d.sleep(Math.max(BUSY_MS, Math.min(...this.addedLevels.map((id) => until.get(id) ?? now)) - now));
        continue;
      }
      const [id] = this.addedLevels.splice(i, 1);
      until.delete(id);
      const t = this.d.store.trackById(id);
      if (!t) continue;
      let frees: number | undefined;
      for (const c of this.wanting(t)) {
        if (this.addTried.has(c.key) || this.levelTried.has(c.key)) continue;
        const read = await this.tagPair(c, live, this.levelRun);
        if (read === "stop") { this.addedLevels = []; return; }
        if (read === "wait") { frees = Math.min(frees ?? Infinity, this.freesAt(c.source)); continue; }
        if (read !== "local") { this.addTried.add(c.key); continue; }
        const h = await this.head(c, live, this.levelRun, true, true, true);
        if (h === "stop") { this.addedLevels = []; return; }
        if (h === "wait") { frees = Math.min(frees ?? Infinity, this.freesAt(c.source)); continue; }
        this.addTried.add(c.key);
        if (h === "skip") continue;
        try { await this.measure(c, h.file, this.levelRun); } finally { this.d.drop(h.file); }
      }
      if (frees !== undefined) {
        until.set(id, frees);
        this.addedLevels.push(id);
      }
      await this.d.sleep(0);
    }
  }

  backfillLevels(): void {
    if (!this.d.levels?.levelless || !this.d.headLevels || !this.d.open()) return;
    this.backfilling ??= this.backfill().catch((e) => this.d.log(`[level] ${said(e)}`)).finally(() => { this.backfilling = undefined; });
  }

  async whenBackfilled(): Promise<void> {
    while (this.backfilling) await this.backfilling;
  }

  private backfillable(t: LibraryTrack, key: string): boolean {
    if (!this.d.store.storedPrint(key)?.raw.length) return false;
    const was = this.d.store.checkOf(key, BACKFILL);
    if (was && (was.found || this.d.now() - was.at < MISS_TTL_BACKGROUND_MS)) return false;
    return this.d.levels!.levelless!(t).some((c) => c.key === key);
  }

  private async backfill(): Promise<void> {
    const gen = this.levelGen;
    const live = () => gen === this.levelGen && this.d.open();
    const queue: Array<{ c: Copy; t: LibraryTrack }> = [], seen = new Set<string>();
    for (const t of this.d.store.libraryTracks()) {
      let copies: Copy[] = [];
      try { copies = this.d.levels!.levelless!(t); } catch (e) { this.d.log(`[level] ${t.id}: ${said(e)}`); }
      for (const c of copies) {
        if (seen.has(c.key) || !this.d.plays(c.source)) continue;
        seen.add(c.key);
        if (this.backfillable(t, c.key)) queue.push({ c, t });
      }
      await this.d.sleep(0);
    }
    if (queue.length) this.d.log(`[level] ${queue.length} printed copies with no level: their heads are fetched again`);
    const until = new Map<string, number>();
    while (queue.length) {
      if (!live()) return;
      const now = this.d.now();
      const i = queue.findIndex((x) => (until.get(x.c.key) ?? 0) <= now);
      if (i < 0) {
        await this.d.sleep(Math.max(BUSY_MS, Math.min(...queue.map((x) => until.get(x.c.key) ?? now)) - now));
        continue;
      }
      const [{ c, t }] = queue.splice(i, 1);
      if (!this.backfillable(t, c.key)) continue;
      const h = await this.head(c, live, this.levelRun);
      if (h === "stop") return;
      if (h === "wait") { until.set(c.key, this.freesAt(c.source, false)); queue.push({ c, t }); continue; }
      if (h !== "skip") {
        try { await this.d.headLevels!(c.key, h.file, h.duration); } finally { this.d.drop(h.file); }
      }
      try { this.d.store.noteCheck(c.key, BACKFILL, h !== "skip", this.d.now()); }
      catch (e) { this.d.log(`[level] checks: ${said(e)}`); }
      await this.d.sleep(0);
    }
  }

  stopLevels(): void {
    this.levelGen++;
    this.addedLevels = [];
  }

  private freesAt(source: string, levelAdd = true): number {
    const now = this.d.now(), at = [now + BUSY_MS];
    if (this.heads.today() >= LISTEN_DAILY) at.push(this.heads.frees());
    const mine = this.sentToday(LEVEL_HEADS), theirs = this.sentToday(source);
    if (levelAdd && mine.length >= LEVEL_ADD_SHARE) at.push(mine[mine.length - LEVEL_ADD_SHARE] + DAY_MS);
    if (theirs.length >= SCAN_SHARE) at.push(theirs[theirs.length - SCAN_SHARE] + DAY_MS);
    at.push(this.restUntil.get(source) ?? 0);
    const latest = Math.max(...at);
    return latest > now + BUSY_MS ? latest : now + WAIT_MS;
  }

  async whenLevelled(): Promise<void> {
    while (this.leveling) await this.leveling;
  }

  private announce(id: string): void {
    if (this.checks.get(id) !== false) return;
    this.checks.set(id, true);
    this.d.checking?.([id], true);
  }

  soundShared(copyKey: string, holder: string, holderCopy?: string): void {
    const t = this.memberOf(copyKey);
    if (!t || !this.d.store.tracksOfSong(holder).length) return;
    this.queuePairing(t.id, (x) => { x.holders.set(holder, holderCopy); });
  }

  soundLinked(copyKey: string): void {
    if (this.d.settings().merge === "off") return;
    try {
      const held = this.d.store.suggestionsCappedBy(copyKey);
      if (!held.length) return;
      for (const x of held) this.d.store.dropSuggestion(x.song, x.source, x.id);
    } catch (e) { this.d.log(`[sound] suggestions: ${said(e)}`); return; }
    const t = this.memberOf(copyKey);
    if (t && this.d.store.storedPrint(copyKey)?.raw.length) this.queuePairing(t.id, (x) => { x.key ??= copyKey; });
  }

  resumePairings(): void {
    if (this.d.settings().merge === "off" || !this.d.open()) return;
    let waiting;
    try { waiting = this.d.store.pairings(); } catch (e) { this.d.log(`[sound] pairings: ${said(e)}`); return; }
    for (const w of waiting) {
      const x = this.pairingOf(w.track);
      if (w.copy) x.key ??= w.copy;
      for (const [song, copy] of Object.entries(w.holders)) if (!x.holders.has(song)) x.holders.set(song, copy || undefined);
    }
    if (waiting.length) this.kickPairs();
  }

  async whenPaired(): Promise<void> {
    while (this.pairing) await this.pairing;
  }

  whenDone(): Promise<void> { return this.run; }

  private summary(): string {
    const s = this.st;
    const looked = this.d.songLookup ? `; ${s.lookedUp} looked up: ${s.found} found, ${s.notFound} nothing found`
      + (s.unanswered ? `, ${s.unanswered} unanswered` : "") : "";
    return `${s.done} of ${s.total} tracks: ${s.printed} printed, ${s.skipped} skipped, ${s.merged} merged, ${s.suggested} suggested${looked}`;
  }

  private async walk(ids: string[], gen: number): Promise<void> {
    const live = () => gen === this.gen && (this.levelsOnly || this.d.settings().merge !== "off") && this.d.open();
    let pending = ids, waiting: string[] = [];
    if (!this.levelsOnly) void this.d.settle?.().catch((e) => this.d.log(`[scan] ${said(e)}`));
    if (!this.levelsOnly) this.enter("merge");
    while (!this.levelsOnly && (pending.length || waiting.length)) {
      if (gen !== this.gen) return;
      if (!this.d.open()) { this.closed = true; return; }
      if (!live()) return;
      if (!pending.length) {
        this.hold("sources resting");
        await this.d.sleep(WAIT_MS);
        [pending, waiting] = [waiting, []];
        continue;
      }
      const id = pending[0];
      pending = pending.slice(1);
      const t = this.d.store.trackById(id);
      let step: Step;
      this.inHand = id;
      try { step = t ? await this.scanTrack(t, live) : "skipped"; }
      catch (e) {
        if (!this.d.open()) { this.closed = true; return; }
        this.d.log(`[scan] ${id}: ${said(e)}`);
        step = "skipped";
      } finally { this.inHand = undefined; }
      if (!this.d.open()) { this.closed = true; return; }
      if (step === "stop" || !live()) return;
      if (step === "wait") { waiting.push(id); continue; }
      if (step !== "scanned") this.st[step]++;
      this.hold("");
      this.st.done++;
      this.st.passDone++;
      this.d.progress(this.state());
      await this.d.sleep(0);
    }
    await this.lookupPass(ids, gen);
    if (gen !== this.gen || this.closed) return;
    await this.levelPass(ids, gen);
  }

  private async lookupPass(ids: string[], gen: number): Promise<void> {
    const L = this.d.songLookup;
    if (!L) return;
    const live = () => gen === this.gen && this.d.open();
    const seen = new Set<string>();
    this.enter("lookup");
    L.pace?.(true);
    try {
      for (const id of ids) {
        if (this.mergeTurnedOn()) return;
        if (!this.d.open()) { this.closed = true; return; }
        if (!live()) return;
        const t = this.d.store.trackById(id), song = t && songOf(t);
        if (t && song && !seen.has(song)) {
          seen.add(song);
          let due = false;
          try { due = lookupDue(L.last(t), this.d.now()); } catch (e) { this.d.log(`[scan] ${id} lookup: ${said(e)}`); }
          if (due) {
            if (!await this.idle(live, () => -Infinity, 0, false, false, true)) return;
            this.inHand = id;
            let r: Awaited<ReturnType<SongLookups["run"]>>;
            try { r = await L.run(t); }
            catch (e) { this.d.log(`[scan] ${id} lookup: ${said(e)}`); r = "unanswered"; }
            finally { this.inHand = undefined; }
            if (!live()) return;
            this.st.lookedUp++;
            if (r === "found") this.st.found++;
            else if (r === "none") this.st.notFound++;
            else this.st.unanswered++;
          }
        }
        this.st.done++;
        this.st.passDone++;
        this.d.progress(this.state());
        await this.d.sleep(0);
      }
    } finally { L.pace?.(false); }
  }

  private async levelPass(ids: string[], gen: number): Promise<void> {
    if (!this.d.levels) return;
    const live = () => gen === this.gen && this.d.open();
    const pending = [...ids], until = new Map<string, number>();
    this.enter("levels");
    while (pending.length) {
      if (this.mergeTurnedOn()) return;
      if (!this.d.open()) { this.closed = true; return; }
      if (!live()) return;
      const now = this.d.now();
      const i = pending.findIndex((id) => (until.get(id) ?? 0) <= now);
      if (i < 0) {
        await this.d.sleep(Math.max(BUSY_MS, Math.min(...pending.map((id) => until.get(id)!)) - now));
        continue;
      }
      const [id] = pending.splice(i, 1);
      const t = this.d.store.trackById(id);
      let r: Awaited<ReturnType<LibraryScan["levelCopies"]>> = undefined;
      this.inHand = id;
      try { if (t) r = await this.levelCopies(t, live); }
      catch (e) { this.d.log(`[scan] ${id} levels: ${said(e)}`); }
      finally { this.inHand = undefined; }
      if (r === "stop") return;
      if (typeof r === "number") { until.set(id, r); pending.push(id); continue; }
      this.hold("");
      this.st.done++;
      this.st.passDone++;
      this.d.progress(this.state());
      await this.d.sleep(0);
    }
    this.mergeTurnedOn();
  }

  private mergeTurnedOn(): boolean {
    if (!this.levelsOnly || this.d.settings().merge === "off") return false;
    this.restartMerge = true;
    return true;
  }

  private async idle(live: () => boolean, last: () => number, gap: number, stream: boolean,
                     downloads = true, mine = false): Promise<(() => void) | false> {
    for (;;) {
      if (!live()) return false;
      const wait = last() + gap - this.d.now();
      if (wait > 0) { await this.d.sleep(wait); continue; }
      const why = this.d.busy() ? (this.d.busyWhy?.() || "busy") : downloads && this.d.downloading() ? "downloads"
        : stream && this.d.metered() ? "metered network" : stream && this.d.queue.working() ? "finding copies" : "";
      const release = why ? undefined : stream ? this.heads.claim() : () => {};
      if (release) { if (mine) this.hold(""); return release; }
      if (mine) this.hold(why || "another download");
      await this.d.sleep(BUSY_MS);
    }
  }

  private enter(pass: ScanPass): void {
    this.hold("");
    if (this.st.pass === pass) return;
    this.st.pass = pass;
    this.st.passDone = 0;
    this.d.progress(this.state());
  }

  private hold(why: string): void {
    if (!this.st.running) return;
    const now = this.d.now();
    if (why !== this.holding.why) this.holding = { why, since: now };
    if (!why) {
      if (this.st.waiting) { this.st.waiting = ""; this.d.log("[scan] resuming"); this.d.progress(this.state()); }
      return;
    }
    if (this.st.waiting === why || now - this.holding.since < HOLD_SHOWN_MS) return;
    this.st.waiting = why;
    this.d.log(`[scan] waiting: ${why}`);
    this.d.progress(this.state());
  }

  private sentToday(source: string): number[] {
    const since = this.d.now() - DAY_MS;
    if (!this.sent) {
      this.sent = new Map();
      try {
        for (const r of this.d.store.requestsSince(since)) {
          if (!r.source.startsWith("scan:")) continue;
          const src = r.source.slice(5), list = this.sent.get(src) ?? [];
          list.push(r.at);
          this.sent.set(src, list);
        }
      } catch (e) { this.d.log(`[scan] requests: ${said(e)}`); }
    }
    const list = this.sent.get(source) ?? [];
    while (list.length && list[0] <= since) list.shift();
    this.sent.set(source, list);
    return list;
  }

  private noteUnanswered(source: string, run: Run): void {
    const n = (this.unanswered.get(source) ?? 0) + 1;
    this.unanswered.set(source, n);
    if (n < REST_AFTER) return;
    const level = this.rests.get(source) ?? 0, ms = REST_MS[Math.min(level, REST_MS.length - 1)];
    this.rests.set(source, level + 1);
    this.unanswered.delete(source);
    this.restUntil.set(source, this.d.now() + ms);
    this.d.log(`${run.tag} ${source} is not answering; its tracks wait ${ms / 3_600_000} h`);
  }

  private async head(copy: Copy | undefined, live: () => boolean, run: Run, add = false, whole = false,
                     levelAdd = false, counted = false): Promise<{ file: string; duration: number } | "skip" | "wait" | "stop"> {
    if (!copy) return "skip";
    const { key, source } = copy;
    if (!this.d.plays(source)) return "skip";
    if (this.d.now() < (this.restUntil.get(source) ?? 0)) return "wait";
    if (this.heads.today() >= LISTEN_DAILY || this.sentToday(source).length >= SCAN_SHARE) return "wait";
    if (add && !levelAdd && !counted && this.sentToday(ADD_HEADS).length >= ADD_SHARE) return "wait";
    if (levelAdd && this.sentToday(LEVEL_HEADS).length >= LEVEL_ADD_SHARE) return "wait";
    const release = await this.idle(live, () => this.lastHead, BACKGROUND_GAP_MS, true, true, run === this.walking);
    if (!release) return "stop";
    try { return await this.fetchOne(copy, live, run, add, whole, levelAdd, counted); }
    finally { release(); }
  }

  private async fetchOne(copy: Copy, live: () => boolean, run: Run, add: boolean, whole = false,
                         levelAdd = false, counted = false): Promise<{ file: string; duration: number } | "skip" | "wait" | "stop"> {
    const { key, source } = copy;
    const share = this.d.queue.requests(source);
    if (!share) return "wait";
    this.lastHead = this.d.now();
    this.heads.note(this.lastHead);
    if (add && !counted) {
      const book = levelAdd ? LEVEL_HEADS : ADD_HEADS;
      this.sentToday(book).push(this.lastHead);
      try { this.d.store.noteRequest(`scan:${book}`, this.lastHead); } catch (e) { this.d.log(`${run.tag} requests: ${said(e)}`); }
    }
    const request = this.requestOn(source, run, share);
    if (add && !levelAdd && copy.trackId) this.announce(copy.trackId);
    const abort = run.fetch.abort = new AbortController();
    const h = whole && this.d.levels ? await this.d.levels.fetchWhole(copy, request, abort.signal)
      : await this.d.fetchHead(copy, request, abort.signal);
    if (run.fetch.abort === abort) run.fetch.abort = undefined;
    if ("fault" in h) {
      if (h.fault === "stopped" || !live()) return "stop";
      this.d.log(`${run.tag} ${key}: ${h.why}`);
      if (h.fault === "source") { this.noteUnanswered(source, run); return "wait"; }
      this.unanswered.delete(source);
      this.rests.delete(source);
      return "skip";
    }
    this.unanswered.delete(source);
    this.rests.delete(source);
    try { this.d.store.noteCheck(key, LISTEN, h.duration > 0, this.d.now()); } catch (e) { this.d.log(`${run.tag} checks: ${said(e)}`); }
    return h;
  }

  private ownStream(t: LibraryTrack): Copy | undefined {
    const key = streamKey(t);
    if (!key) return undefined;
    const [source, id] = splitKey(key);
    return { key, kind: "stream", source, id, media: "sound", trackId: t.id, ...(t.pageUrl ? { pageUrl: t.pageUrl } : {}) };
  }

  private matchedStream(key: string, t: LibraryTrack): Copy | undefined {
    const [source, id] = splitKey(key), row = this.d.store.storedCopy(source, id);
    if (row?.state !== "merged") return undefined;
    return { key, kind: "stream", source, id, media: "sound", trackId: t.id, ...(row.data.pageUrl ? { pageUrl: row.data.pageUrl } : {}) };
  }

  private async scanTrack(t: LibraryTrack, live: () => boolean): Promise<Step> {
    if (t.live) return "skipped";
    const file = this.d.fileOf(t);
    const key = file ? fileKey(t) : streamKey(t);
    if (!key) return "skipped";
    let p = this.d.store.storedPrint(key);
    let head: string | undefined, made = false;
    try {
      if (!p || !p.raw.length || (p.head && !(p.duration > 0))) {
        made = true;
        if (file) {
          if (!(await this.idle(live, () => this.lastFile, FILE_GAP_MS, false, true, true))) return "stop";
          this.lastFile = this.d.now();
          const r = await this.d.printFile(t);
          if (r === "missing") { this.d.log("[scan] fpcalc is missing"); return "stop"; }
        } else {
          const h = await this.printHead(t, key, live, this.walking);
          if (typeof h === "string") return h;
          head = h.head;
        }
        p = this.d.store.storedPrint(key);
        if (!p?.raw.length) return "skipped";
      }
      return !(await this.lookUp(t, key, p, head, live, this.walking)) ? "stop" : made ? "printed" : "scanned";
    } finally {
      if (head) this.d.drop(head);
    }
  }

  private wanting(t: LibraryTrack): Copy[] {
    if (!this.d.levels || t.live) return [];
    try { return this.d.levels.wanting(t); } catch (e) { this.d.log(`[scan] ${t.id} levels: ${said(e)}`); return []; }
  }

  private async measure(c: Copy, file: string, run: Run = this.walking): Promise<void> {
    this.levelTried.add(c.key);
    const abort = run.fetch.abort = new AbortController();
    try {
      const m = await this.d.levels!.measure(file, abort.signal);
      if (!m) { this.d.log(`${run.tag} ${c.key}: no loudness`); return; }
      this.d.levels!.keep(c, m);
      if (run === this.walking) this.measured++;
      this.d.log(`${run.tag} ${c.key}: ${m.loudness.toFixed(2)} LUFS, peak ${m.peak.toFixed(4)}`);
    } catch (e) {
      this.d.log(`${run.tag} ${c.key} loudness: ${said(e)}`);
    } finally {
      if (run.fetch.abort === abort) run.fetch.abort = undefined;
    }
  }

  private levelsFree(): boolean {
    return !this.d.metered() && !this.d.downloading();
  }

  private async levelCopies(t: LibraryTrack, live: () => boolean, run: Run = this.walking): Promise<"stop" | number | undefined> {
    let frees: number | undefined;
    const held = (at: number) => { frees = Math.min(frees ?? Infinity, at); };
    for (const c of this.wanting(t)) {
      if (this.levelTried.has(c.key)) continue;
      if (this.d.metered()) continue;
      if (this.d.downloading()) { held(this.d.now() + WAIT_MS); continue; }
      if (this.heads.today() >= LISTEN_DAILY || this.sentToday(c.source).length >= SCAN_SHARE
          || this.d.now() < (this.restUntil.get(c.source) ?? 0)) { held(this.freesAt(c.source, false)); continue; }
      const read = await this.tagPair(c, live, run);
      if (read === "stop") return "stop";
      if (read === "wait") { held(this.freesAt(c.source, false)); continue; }
      if (read === "kept") continue;
      const h = await this.head(c, live, run, false, true);
      if (h === "stop") return "stop";
      if (h === "wait") { held(this.freesAt(c.source, false)); continue; }
      if (h === "skip") { this.levelTried.add(c.key); continue; }
      try { await this.measure(c, h.file, run); } finally { this.d.drop(h.file); }
      if (!live()) return "stop";
    }
    return frees;
  }

  private async tagPair(c: Copy, live: () => boolean, run: Run): Promise<"kept" | "local" | "none" | "wait" | "stop"> {
    const known = this.tagsTried.get(c.key);
    if (known) return known;
    if (!this.d.levels?.tags || c.source === YOUTUBE || !this.d.plays(c.source)) return "none";
    if (this.d.now() < (this.restUntil.get(c.source) ?? 0) || this.sentToday(c.source).length >= SCAN_SHARE) return "wait";
    const release = await this.idle(live, () => this.lastHead, BACKGROUND_GAP_MS, true, true, run === this.walking);
    if (!release) return "stop";
    const abort = run.fetch.abort = new AbortController();
    try {
      const share = this.d.queue.requests(c.source);
      if (!share) return "wait";
      this.lastHead = this.d.now();
      this.tagsTried.set(c.key, "none");
      const read = await this.d.levels.tags(c, this.requestOn(c.source, run, share), abort.signal);
      if (!live()) return "stop";
      const pair = read?.levels;
      if (!pair) {
        const verdict = read?.local ? "local" : "none";
        this.tagsTried.set(c.key, verdict);
        return verdict;
      }
      this.levelTried.add(c.key);
      this.d.levels.keep(c, pair);
      if (run === this.walking) this.measured++;
      this.d.log(`${run.tag} ${c.key}: ${pair.loudness.toFixed(2)} LUFS, peak ${pair.peak.toFixed(4)}, from its tags`);
      return "kept";
    } catch (e) {
      this.d.log(`${run.tag} ${c.key} tags: ${said(e)}`);
      return "none";
    } finally {
      if (run.fetch.abort === abort) run.fetch.abort = undefined;
      release();
    }
  }

  private requestOn(source: string, run: Run, share: () => void): () => void {
    return () => {
      share();
      const at = this.d.now();
      this.sentToday(source).push(at);
      try { this.d.store.noteRequest(`scan:${source}`, at); } catch (e) { this.d.log(`${run.tag} requests: ${said(e)}`); }
    };
  }

  private async printHead(t: LibraryTrack, key: string, live: () => boolean, run: Run,
                          add = false, whole = false): Promise<{ head: string; whole: boolean } | "skipped" | "wait" | "stop"> {
    const own = this.ownStream(t);
    let h = await this.head(own, live, run, add, whole);
    if (whole && (h === "skip" || h === "wait")) {
      const counted = h === "skip";
      if (counted && own) this.levelTried.add(own.key);
      whole = false;
      h = await this.head(own, live, run, add, false, false, counted);
    }
    if (h === "stop" || h === "wait") return h;
    if (h === "skip") return "skipped";
    let kept = false;
    try {
      const made = await this.d.printOf(h.file);
      if (made === "missing") { this.noPrinter = true; this.d.log(`${run.tag} fpcalc is missing`); return "stop"; }
      if (!live()) return "stop";
      if (!made) return "skipped";
      if (made.raw.length < MIN_OVERLAP && !(h.duration > 0 && h.duration * FRAMES_PER_SECOND < MIN_OVERLAP)) return "skipped";
      const heard = { ...made, duration: h.duration > 0 ? h.duration : 0, head: true as const };
      this.hearing = t.id;
      try { this.d.identity.heard(key, heard); } finally { this.hearing = undefined; }
      await this.d.lookup?.(key, heard);
      if (!whole) await this.d.headLevels?.(key, h.file, heard.duration);
      kept = true;
      return { head: h.file, whole };
    } finally {
      if (!kept) this.d.drop(h.file);
    }
  }

  private async lookUp(t: LibraryTrack, key: string, p: Print, head: string | undefined, live: () => boolean, run: Run): Promise<boolean> {
    const sigs = new Map<string, Signature>();
    for (const c of this.d.store.soundCandidates(p.raw, key)) {
      if (!live()) return false;
      const other = this.memberOf(c.copy), me = this.d.store.trackById(t.id);
      if (!other || !me) continue;
      if (songOf(me) === songOf(other)) continue;
      const q = this.d.store.storedPrint(c.copy);
      if (!q || soundVerdict(p, q, c.offsets) !== "same") continue;
      const heard = { p, q, mine: key, theirs: c.copy, offsets: c.offsets, head };
      const cap = this.likely(key) ? key : this.likely(c.copy) ? c.copy : undefined;
      if (!(await this.pair(me, other, heard, sigs, live, run, false, cap))) return false;
    }
    return true;
  }

  private async pair(me: LibraryTrack, other: LibraryTrack, heard: Heard | undefined, sigs: Map<string, Signature>,
                     live: () => boolean, run: Run, capped = false, cap?: string): Promise<boolean> {
    const mine = songOf(me), theirs = songOf(other);
    if (mine === theirs) return true;
    const pair = this.d.identity.scanPair(mine, theirs);
    if (pair.apart || pair.suggested || pair.video) return true;
    let fine: "" | "same" | "different" = "", sure = false;
    const free = !capped && !this.d.ask() && !pair.vetoed && !pair.bothUser && !pair.recordingsDiffer;
    if (free && !cap) {
      if (pair.titlesAgree) sure = true;
      else if (heard) {
        const r = await this.finer(me, heard, other, sigs, live, run);
        if (r === "stop") return false;
        fine = r;
        sure = r === "same";
        if (songOf(me) !== mine || songOf(other) !== theirs) return true;
        const now = this.d.identity.scanPair(mine, theirs);
        if (now.apart || now.suggested) return true;
      }
    }
    if (!live()) return false;
    if (sure) {
      const into = this.d.identity.mergeBySound(mine, theirs, run.why);
      run.merged();
      this.d.log(`${run.tag} merged "${scrub(me.title)}" and "${scrub(other.title)}"`);
      this.d.changed([into, mine, theirs]);
    } else if (this.d.identity.offerBySound(mine, other, fine, free ? cap : undefined)) {
      run.suggested();
      this.d.log(`${run.tag} suggested "${scrub(other.title)}" to "${scrub(me.title)}"`);
      this.d.changed([mine]);
    }
    return true;
  }

  private async finer(me: LibraryTrack, { p, q, mine, theirs, offsets, head }: Heard, other: LibraryTrack, sigs: Map<string, Signature>,
                      live: () => boolean, run: Run): Promise<"" | "same" | "different" | "stop"> {
    const shift = Math.round(((p.from ?? 0) - (q.from ?? 0)) * FRAMES_PER_SECOND);
    const at = alignedOffset(p.raw, q.raw, offsets, shift);
    if (!at.compared) return "";
    const lead = (q.from ?? 0) - (p.from ?? 0) + at.offset / FRAMES_PER_SECOND;
    const signature = (t: LibraryTrack, key: string, own?: string) => {
      const at = this.trackOfCopy(key)?.id === t.id ? t.id : key;
      let x = sigs.get(at);
      if (!x) sigs.set(at, x = this.signature(t, key, own, live, run));
      return x;
    };
    const a = await signature(me, mine, head);
    if (!live()) return "stop";
    const b = a && await signature(other, theirs);
    if (!live()) return "stop";
    if (!a || !b) return "";
    return fineSame(fineScore(a, b, Math.round(lead * FINE_RATE / FINE_HOP))) ? "same" : "different";
  }

  private async signature(t: LibraryTrack, key: string, head: string | undefined, live: () => boolean, run: Run): Signature {
    const own = this.trackOfCopy(key)?.id === t.id;
    const file = head ?? (own ? this.d.fileOf(t) : undefined);
    let pcm: Float32Array | null;
    if (file) {
      pcm = await this.d.decode(file);
      if (!head && run !== this.walking) this.lastDecode = this.d.now();
    }
    else {
      const h = await this.head(own ? this.ownStream(t) : this.matchedStream(key, t), live, run);
      if (typeof h === "string") return null;
      try { pcm = await this.d.decode(h.file); }
      finally { this.d.drop(h.file); }
    }
    return pcm && bandSignatureSliced(pcm);
  }

  private trackOfCopy(copyKey: string): LibraryTrack | undefined {
    const t = this.d.store.trackById(splitKey(copyKey)[1]);
    return t && ((t.downloaded && copyKey === fileKey(t)) || copyKey === streamKey(t)) ? t : undefined;
  }

  private likely(copyKey: string): boolean {
    if (this.trackOfCopy(copyKey)) return false;
    const row = this.d.store.storedCopy(...splitKey(copyKey));
    return !!row && (!row.link || row.link.kind === "likely");
  }

  private memberOf(copyKey: string): LibraryTrack | undefined {
    const own = this.trackOfCopy(copyKey);
    if (own) return own;
    const row = this.d.store.storedCopy(...splitKey(copyKey));
    if (row?.state !== "merged") return undefined;
    return [...this.d.store.tracksOfSong(row.songId)].sort((a, b) => a.addedAt - b.addedAt)[0];
  }

  private pairingOf(trackId: string): Pairing {
    let x = this.pending.get(trackId);
    if (!x) this.pending.set(trackId, x = { holders: new Map() });
    return x;
  }

  private queuePairing(trackId: string, add: (x: Pairing) => void): void {
    const x = this.pairingOf(trackId);
    add(x);
    try {
      this.d.store.putPairing({ track: trackId, copy: x.key ?? "",
                                holders: Object.fromEntries([...x.holders].map(([song, copy]) => [song, copy ?? ""])) }, this.d.now());
    } catch (e) { this.d.log(`[sound] pairings: ${said(e)}`); }
    this.kickPairs();
  }

  private kickPairs(): void {
    this.nudge?.();
    this.pairing ??= this.pairAll().catch((e) => this.d.log(`[sound] ${said(e)}`)).finally(() => {
      this.pairing = undefined;
      for (const id of [...this.checks.keys()]) if (!this.pending.has(id)) this.checked(id);
    });
  }

  private checked(id: string): void {
    const told = this.checks.get(id);
    if (this.checks.delete(id) && told) this.d.checking?.([id], false);
  }

  private async pairAll(): Promise<void> {
    const live = () => this.d.settings().merge !== "off" && this.d.open();
    await new Promise((ok) => setImmediate(ok));
    const later = new Map<string, Pairing>();
    let retry = 0;
    while (this.pending.size || later.size) {
      if (!this.pending.size) {
        const wait = retry - this.d.now();
        if (wait > 0) {
          await Promise.race([this.d.sleep(wait), new Promise<void>((ok) => { this.nudge = ok; })]);
          this.nudge = undefined;
          if (!live()) { this.pending.clear(); return; }
          continue;
        }
        for (const [id, job] of later) {
          const x = this.pairingOf(id);
          x.key ??= job.key;
          for (const [song, copy] of job.holders) if (!x.holders.has(song)) x.holders.set(song, copy);
        }
        later.clear();
        continue;
      }
      if (!(await this.idle(live, () => this.lastDecode, FILE_GAP_MS, false, false))) { this.pending.clear(); return; }
      const [id, job] = this.pending.entries().next().value!;
      this.pending.delete(id);
      let done: boolean | "wait" = true;
      try {
        const t = this.d.store.trackById(id);
        done = !t || await this.pairTrack(t, job, live);
      } catch (e) { this.d.log(`[sound] ${id}: ${said(e)}`); }
      if (done && !this.pending.has(id)) this.checked(id);
      if (!done) { this.pending.clear(); return; }
      if (done === "wait") {
        if (!later.size) retry = this.d.now() + WAIT_MS;
        later.set(id, job);
        continue;
      }
      if (!this.pending.has(id) && !later.has(id)) {
        try { this.d.store.dropPairing(id); } catch (e) { this.d.log(`[sound] pairings: ${said(e)}`); }
      }
      await this.d.sleep(0);
    }
  }

  private async pairTrack(t: LibraryTrack, job: Pairing, live: () => boolean): Promise<boolean | "wait"> {
    if (t.live) return true;
    let p = job.key ? this.d.store.storedPrint(job.key) : undefined, head: string | undefined;
    try {
      let whole = false;
      if (job.key && !p?.raw.length && job.key === streamKey(t) && !this.d.fileOf(t)) {
        const want = this.levelsFree() && !!this.wanting(t).find((c) => c.key === job.key);
        const h = await this.printHead(t, job.key, live, this.pairs, true, want);
        if (h === "wait") return "wait";
        if (h === "stop") return false;
        if (h !== "skipped") { head = h.head; whole = h.whole; p = this.d.store.storedPrint(job.key); }
      }
      const by = job.key ? this.memberOf(job.key) : undefined;
      const stands = !!by && songOf(by) === songOf(t);
      if (job.key && stands && p?.raw.length && !(await this.lookUp(t, job.key, p, head, live, this.pairs))) return false;
      const own = whole && head ? this.ownStream(t) : undefined;
      if (own && head) await this.measure(own, head, this.pairs);
    } finally {
      if (head) this.d.drop(head);
    }
    if (!job.holders.size) return true;
    const sigs = new Map<string, Signature>();
    for (const [holder, holderCopy] of job.holders) {
      const me = this.d.store.trackById(t.id), held = holderCopy ? this.memberOf(holderCopy) : undefined;
      if (!me) return true;
      const other = held && songOf(held) === holder ? held
        : [...this.d.store.tracksOfSong(holder)].sort((a, b) => a.addedAt - b.addedAt)[0];
      if (!other) continue;
      const { heard, verdict } = this.heardPair(me, other, holderCopy);
      const run = { ...this.pairs, why: "acoustid" };
      const cap = holderCopy && this.likely(holderCopy) ? holderCopy : undefined;
      if (!(await this.pair(me, other, heard, sigs, live, run, verdict !== undefined && verdict !== "same", cap))) return false;
    }
    return true;
  }

  private heardPair(me: LibraryTrack, other: LibraryTrack, otherCopy: string | undefined): { heard?: Heard; verdict: Verdict } {
    const own = (x: LibraryTrack) => (this.d.fileOf(x) ? fileKey(x) : streamKey(x));
    const mineKey = own(me), theirKey = otherCopy && this.memberOf(otherCopy)?.id === other.id ? otherCopy : own(other);
    const p = mineKey ? this.d.store.storedPrint(mineKey) : undefined, q = theirKey ? this.d.store.storedPrint(theirKey) : undefined;
    if (!p?.raw.length || !q?.raw.length) return { verdict: undefined };
    const offsets = this.d.store.soundCandidates(p.raw, mineKey).find((c) => c.copy === theirKey)?.offsets ?? [];
    const verdict = soundVerdict(p, q, offsets.length ? offsets : undefined);
    return { verdict, ...(verdict === "same" ? { heard: { p, q, mine: mineKey!, theirs: theirKey!, offsets } } : {}) };
  }
}
