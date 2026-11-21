// "Create profile from playlist": a new guest profile whose YouTube history is
// the playlist's tracks. Each track gets the reports a guest play sends
// (watchtime.ts) and a /next fetch under the profile's own cookies, without
// audio, three tracks at a time. Never into the profile in use.
export interface SeedTrack { id: string; duration: number }
export interface SeedProgress {
  profile: string; done: number; failed: number; total: number;
  state: "seeding" | "done" | "stopped";
}

export interface SeedNet {
  /** The playback report; its cpn. */
  playback(videoId: string, duration: number, profile: string): Promise<string>;
  /** True when the watch page gave tracking URLs for this cpn. */
  tracked(cpn: string): boolean;
  delayplay(videoId: string, cpn: string, duration: number, profile: string): Promise<void>;
  watchtime(videoId: string, cpn: string, st: number, et: number, duration: number, profile: string): Promise<void>;
  next(videoId: string, profile: string): Promise<unknown>;
}
export interface SeedDeps extends SeedNet {
  /** The guest profile in use, "" when melo is not speaking as a guest. */
  activeProfile(): string;
  progress(p: SeedProgress): void;
}

export const CONCURRENCY = 3;
export const WATCH_S = 30;
// a length the list did not give counts as 4 minutes
export const UNKNOWN_LENGTH_S = 240;
export const ACTIVE_PROFILE = "Switch to another profile first";

const VIDEO_ID = /^[\w-]{11}$/;

/** The list's YouTube tracks, each once, in order. */
export function seedTracks(raw: { id?: unknown; youtubeId?: unknown; duration?: unknown }[]): SeedTrack[] {
  const seen = new Set<string>();
  const out: SeedTrack[] = [];
  for (const t of raw ?? []) {
    const id = [t?.youtubeId, t?.id].find((v): v is string => typeof v === "string" && VIDEO_ID.test(v));
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const d = Number(t.duration);
    out.push({ id, duration: Number.isFinite(d) && d > 0 ? Math.round(d) : UNKNOWN_LENGTH_S });
  }
  return out;
}

/** `base`, or "base 2", "base 3"…: the first name no profile has, in any case. */
export function freeName(base: string, taken: string[]): string {
  const lower = new Set(taken.map((t) => t.normalize("NFC").toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const name = [...base].slice(0, 64 - suffix.length).join("").replace(/[. \-]+$/, "") + suffix;
    if (!lower.has(name.toLowerCase())) return name;
  }
}

export interface CreateDeps {
  profiles(): string[];
  create(name: string): Promise<void>;
  sanitize(name: string): string;
}

/** A new guest profile named after the list; returns its name. */
export async function createSeedProfile(title: string, c: CreateDeps): Promise<string> {
  const name = freeName(c.sanitize(title || "Playlist"), c.profiles());
  await c.create(name);
  return name;
}

export class SeedQueue {
  // profile -> its job; a rename moves the entry, a delete removes it
  private jobs = new Map<string, { total: number; done: number; failed: number }>();

  constructor(private deps: SeedDeps) {}

  list(): SeedProgress[] {
    return [...this.jobs].map(([profile, j]) => ({ profile, ...j, state: "seeding" as const }));
  }

  has(profile: string): boolean { return this.jobs.has(profile); }

  /** The profile is gone: its job ends after the batch in flight. */
  drop(profile: string): void { this.jobs.delete(profile); }

  renamed(oldName: string, newName: string): void {
    const j = this.jobs.get(oldName);
    if (!j) return;
    this.jobs.delete(oldName);
    this.jobs.set(newName, j);
  }

  private nameOf(job: object): string | null {
    for (const [p, j] of this.jobs) if (j === job) return p;
    return null;
  }

  /** One track: playback, delayplay, 30 s of watchtime, then /next. */
  private async one(t: SeedTrack, profile: string): Promise<boolean> {
    const d = this.deps;
    try {
      const cpn = await d.playback(t.id, t.duration, profile);
      if (!cpn || !d.tracked(cpn)) return false;
      await d.delayplay(t.id, cpn, t.duration, profile);
      await d.watchtime(t.id, cpn, 0, Math.min(WATCH_S, t.duration), t.duration, profile);
      await d.next(t.id, profile);
      return true;
    } catch {
      return false;
    }
  }

  /** Seeds `profile` with `tracks`; resolves with the last progress. */
  async run(profile: string, tracks: SeedTrack[]): Promise<SeedProgress> {
    const d = this.deps;
    if (d.activeProfile() === profile) throw new Error(ACTIVE_PROFILE);
    if (this.jobs.has(profile)) throw new Error(`${profile} is already being made`);
    const job = { total: tracks.length, done: 0, failed: 0 };
    this.jobs.set(profile, job);
    const report = (state: SeedProgress["state"]): SeedProgress => {
      const p = { profile: this.nameOf(job) ?? profile, ...job, state };
      d.progress(p);
      return p;
    };
    try {
      report("seeding");
      for (let i = 0; i < tracks.length; i += CONCURRENCY) {
        const name = this.nameOf(job);
        if (!name || d.activeProfile() === name) return report("stopped");
        const ok = await Promise.all(tracks.slice(i, i + CONCURRENCY).map((t) => this.one(t, name)));
        for (const o of ok) { job.done++; if (!o) job.failed++; }
        if (this.nameOf(job)) report("seeding");
      }
      return report(this.nameOf(job) ? "done" : "stopped");
    } finally {
      const name = this.nameOf(job);
      if (name) this.jobs.delete(name);
    }
  }
}
