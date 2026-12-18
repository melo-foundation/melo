export type Job = "scan" | "downloadAll";

export interface JobsState { scan: boolean; downloadAll: boolean; scanDone: number; scanTotal: number; downloadsLeft: number }

export interface JobsDeps {
  open(): boolean;
  scan: { running(): boolean; done(): number; total(): number; start(): boolean; stop(): void };
  scanWasRunning(): boolean;
  noteScanRunning(on: boolean): void;
  downloadsRunning(): boolean;
  downloadsLeft(): number;
  pending(): string[] | null;
  notePending(ids: string[] | null): void;
  downloadAll(ids: string[]): void;
  notify(s: JobsState): void;
}

export class Jobs {
  private ids: string[] | null = null;
  private queuing = 0;
  private told = "";

  constructor(private d: JobsDeps) {}

  private allRunning(): boolean { return this.ids !== null && (this.queuing > 0 || this.d.downloadsRunning()); }

  state(): JobsState {
    const scan = this.d.scan.running();
    return { scan, downloadAll: this.allRunning(), scanDone: scan ? this.d.scan.done() : 0,
             scanTotal: scan ? this.d.scan.total() : 0, downloadsLeft: this.allRunning() ? this.d.downloadsLeft() : 0 };
  }

  changed(): void {
    if (this.ids !== null && !this.allRunning()) { this.ids = null; this.d.notePending(null); }
    const s = this.state(), key = JSON.stringify(s);
    if (key === this.told) return;
    this.told = key;
    this.d.notify(s);
  }

  downloadAllStarted(ids: string[]): () => void {
    const all = new Set(this.allRunning() ? this.ids : []);
    for (const id of ids) all.add(id);
    this.ids = [...all];
    this.queuing++;
    this.d.notePending(this.ids);
    this.changed();
    let once = false;
    return () => { if (once) return; once = true; this.queuing--; this.changed(); };
  }

  unfinished(): Record<Job, boolean> {
    if (!this.d.open()) return { scan: false, downloadAll: false };
    return { scan: !this.d.scan.running() && this.d.scanWasRunning(),
             downloadAll: !this.allRunning() && (this.d.pending()?.length ?? 0) > 0 };
  }

  resume(job: Job): boolean {
    if (job === "scan") return this.d.scan.start();
    const ids = this.d.pending();
    if (!ids?.length) return false;
    this.d.downloadAll(ids);
    return true;
  }

  forget(job: Job): void {
    if (job === "scan") { if (!this.d.scan.running()) this.d.noteScanRunning(false); }
    else if (!this.allRunning()) this.d.notePending(null);
  }

  stop(): void {
    this.d.scan.stop();
    this.d.noteScanRunning(false);
    this.ids = null;
    this.d.notePending(null);
    this.changed();
  }
}
