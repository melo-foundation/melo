import { bestSim, DIFFERENT_SOUND, type Print } from "./fingerprint";
import type { Identity, IdentitySettings, IdentityStore } from "./identity";
import { OPEN_GAP_MS } from "./matching";

const BUSY_MS = 250;
const SLICE_MS = 4;

export interface SweepDeps {
  identity: Pick<Identity, "soundPair" | "printSong">;
  store: Pick<IdentityStore, "storedPrint" | "soundCandidates" | "printedCopies" | "wasSoundChecked">;
  settings(): IdentitySettings;
  ask?(): boolean;
  busy(): boolean;
  open(): boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
  log(m: string): void;
  changed(songIds: string[]): void;
}

type Job = { copy: string } | { song: string; finish(): void };
type Pair = [string, string];

export class SoundSweep {
  private pending: Job[] = [];
  private queued = new Set<string>();
  private run: Promise<void> | undefined;
  private asked = new Map<string, number>();
  private turned = -Infinity;

  constructor(private d: SweepDeps) {}

  start(): void {
    if (!this.live()) return;
    for (const copy of [...this.d.store.printedCopies()].sort()) this.push({ copy });
    this.kick();
  }

  printed(copyKey: string): void {
    if (!this.live()) return;
    this.push({ copy: copyKey });
    this.kick();
  }

  ask(songId: string): Promise<void> | undefined {
    if (!this.live()) return undefined;
    const now = this.d.now();
    if (now - (this.asked.get(songId) ?? -Infinity) < OPEN_GAP_MS) return undefined;
    this.asked.set(songId, now);
    const done = new Promise<void>((ok) => { this.pending.push({ song: songId, finish: ok }); });
    this.kick();
    return done;
  }

  stop(): void {
    for (const j of this.pending.splice(0)) if ("finish" in j) j.finish();
    this.queued.clear();
  }

  async whenDone(): Promise<void> {
    while (this.run) await this.run;
  }

  private live(): boolean {
    return this.d.open() && this.d.settings().merge !== "off";
  }

  private push(job: { copy: string }): void {
    if (this.queued.has(job.copy)) return;
    this.queued.add(job.copy);
    this.pending.push(job);
  }

  private kick(): void {
    if (this.run) return;
    const run = this.run = this.walk()
      .catch((e) => this.d.log(`[sound] sweep: ${String((e as Error)?.message ?? e).split("\n")[0]}`))
      .finally(() => { if (this.run === run) { this.run = undefined; if (this.pending.length) this.kick(); } });
  }

  private async walk(): Promise<void> {
    while (this.pending.length) {
      if (!(await this.idle())) { this.stop(); return; }
      const job = this.pending.shift()!;
      if ("copy" in job) this.queued.delete(job.copy);
      try { await this.sweep(job); }
      catch (e) { this.d.log(`[sound] ${"copy" in job ? job.copy : job.song}: ${String((e as Error)?.message ?? e).split("\n")[0]}`); }
      finally { if ("finish" in job) job.finish(); }
    }
  }

  private async idle(): Promise<boolean> {
    while (this.live() && this.d.busy()) await this.d.sleep(BUSY_MS);
    return this.live();
  }

  private async breath(): Promise<void> {
    const now = this.d.now();
    if (now - this.turned < SLICE_MS) return;
    this.turned = this.d.now();
    await this.d.sleep(0);
  }

  private async sweep(job: Job): Promise<void> {
    const pairs = "copy" in job ? this.indexed(job.copy) : this.everything(job.song);
    for (const [a, b] of pairs) {
      await this.breath();
      if (!(await this.idle())) return;
      const r = this.d.identity.soundPair(a, b, { ask: !!this.d.ask?.() });
      if (r.songId && r.from) {
        this.d.log(`[identity] ${r.from} joins ${r.songId} by sound: ${[a, b].sort().join(" and ")}`);
        this.d.changed([r.songId, r.from]);
      } else if (r.suggested) {
        this.d.log(`[identity] ${[a, b].sort().join(" and ")} sound alike: suggested to ${r.suggested}`);
        this.d.changed([r.suggested]);
      }
    }
  }

  private indexed(copy: string): Pair[] {
    const p = this.d.store.storedPrint(copy);
    if (!p?.raw.length) return [];
    return this.d.store.soundCandidates(p.raw, copy)
      .filter((c) => !this.d.store.wasSoundChecked(copy, c.copy))
      .map((c): Pair => [copy, c.copy]);
  }

  private everything(song: string): Pair[] {
    const all = [...this.d.store.printedCopies()], prints = new Map<string, Print | undefined>();
    const print = (k: string) => { if (!prints.has(k)) prints.set(k, this.d.store.storedPrint(k)); return prints.get(k); };
    const of = new Map(all.map((k) => [k, this.d.identity.printSong(k)]));
    const mine = all.filter((k) => of.get(k) === song);
    return all.filter((k) => of.get(k) !== undefined && of.get(k) !== song)
      .flatMap((k) => mine.map((m): Pair => [m, k]))
      .filter(([a, b]) => !this.d.store.wasSoundChecked(a, b) && alike(print(a), print(b)));
  }
}

const alike = (a: Print | undefined, b: Print | undefined) => !!a?.raw.length && !!b?.raw.length && bestSim(a, b) > DIFFERENT_SOUND;
