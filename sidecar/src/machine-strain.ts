import { cpus, loadavg } from "node:os";

export const STRAIN_MS = 30_000;
const SAMPLE_MS = 2_000;
const BUSY_STRAINED = 0.98;

export interface StrainDeps {
  load(): number;
  cores(): number;
  times(): { busy: number; total: number };
  now(): number;
}

const defaults: StrainDeps = {
  load: () => loadavg()[0],
  cores: () => Math.max(1, cpus().length),
  times: () => cpus().reduce((a, c) => {
    const t = c.times, total = t.user + t.nice + t.sys + t.idle + t.irq;
    return { busy: a.busy + total - t.idle, total: a.total + total };
  }, { busy: 0, total: 0 }),
  now: () => Date.now(),
};

export class MachineStrain {
  private since = -1;
  private at = -Infinity;
  private last: { busy: number; total: number } | undefined;
  private strainedNow = false;

  constructor(private d: StrainDeps = defaults) {}

  strained(): boolean {
    const now = this.d.now();
    if (now - this.at < SAMPLE_MS) return this.strainedNow;
    this.at = now;
    const over = this.over();
    if (!over) this.since = -1;
    else if (this.since < 0) this.since = now;
    this.strainedNow = over && now - this.since >= STRAIN_MS;
    return this.strainedNow;
  }

  private over(): boolean {
    const load = this.d.load();
    if (load > 0) return load > this.d.cores();
    const t = this.d.times(), was = this.last;
    this.last = t;
    if (!was || t.total <= was.total) return false;
    return (t.busy - was.busy) / (t.total - was.total) >= BUSY_STRAINED;
  }
}
