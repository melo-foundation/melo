import { AsyncLocalStorage } from "node:async_hooks";

const urgentStore = new AsyncLocalStorage<true>();
let inFlight = 0;
const gates = new Set<RateGate>();
const calmWaiters = new Set<() => void>();

export const YIELD_MAX_MS = 20_000;

export async function urgently<T>(fn: () => Promise<T>): Promise<T> {
  inFlight++;
  try { return await urgentStore.run(true, fn); }
  finally {
    inFlight--;
    if (!inFlight) {
      for (const g of gates) g.pump();
      for (const ok of [...calmWaiters]) ok();
      calmWaiters.clear();
    }
  }
}

export function isUrgent(): boolean { return urgentStore.getStore() === true; }

export function urgentActive(): boolean { return inFlight > 0; }

export function whenCalm(maxMs = YIELD_MAX_MS): Promise<void> {
  if (!inFlight || isUrgent()) return Promise.resolve();
  return new Promise((ok) => {
    const done = () => { clearTimeout(t); calmWaiters.delete(done); ok(); };
    const t = setTimeout(done, maxMs);
    t.unref?.();
    calmWaiters.add(done);
  });
}

export interface GateOptions {
  gap: number;
  backgroundGap?: () => number;
  hold?: number;
  holdMax?: number;
  serial?: boolean;
  now?: () => number;
}

interface Waiter { urgent: boolean; gap: number; since: number; go: () => void }

export class RateGate {
  private last = -Infinity;
  private heldUntil = 0;
  private holdMs = 0;
  private waiting: Waiter[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private timerAt = 0;
  private busy = false;

  constructor(private o: GateOptions) { gates.add(this); }

  private now(): number { return (this.o.now ?? Date.now)(); }

  turn(gap = this.o.gap): Promise<void> {
    return new Promise((go) => {
      this.waiting.push({ urgent: isUrgent(), gap, since: this.now(), go });
      this.pump();
    });
  }

  async run<T>(fn: () => Promise<T>, gap?: number): Promise<T> {
    await this.turn(gap);
    if (!this.o.serial) return fn();
    this.busy = true;
    try { return await fn(); }
    finally { this.busy = false; this.pump(); }
  }

  get queued(): number { return this.waiting.length; }

  private pick(): number {
    const u = this.waiting.findIndex((w) => w.urgent);
    if (u >= 0) return u;
    if (!this.waiting.length) return -1;
    if (!inFlight) return 0;
    const t = this.now();
    return this.waiting.findIndex((w) => t - w.since >= YIELD_MAX_MS);
  }

  pump(): void {
    for (;;) {
      if (this.busy) return;
      const i = this.pick();
      if (i < 0) {
        if (this.waiting.length) this.wake(Math.min(...this.waiting.map((w) => w.since + YIELD_MAX_MS)) - this.now());
        return;
      }
      const w = this.waiting[i];
      const gap = w.urgent ? w.gap : Math.max(w.gap, this.o.backgroundGap?.() ?? 0);
      const wait = Math.max(this.last + gap, this.heldUntil) - this.now();
      if (wait > 0) { this.wake(wait); return; }
      this.waiting.splice(i, 1);
      this.last = this.now();
      if (this.o.serial) this.busy = true;
      w.go();
      if (this.o.serial) return;
    }
  }

  private wake(ms: number): void {
    const at = this.now() + Math.max(0, ms);
    if (this.timer && this.timerAt <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = setTimeout(() => { this.timer = undefined; this.pump(); }, Math.max(0, ms));
    this.timer.unref?.();
  }

  refused(retryAfterMs?: number): number {
    const base = this.o.hold ?? 5000, max = this.o.holdMax ?? 60_000;
    this.holdMs = this.holdMs ? Math.min(this.holdMs * 2, max) : base;
    const hold = Math.min(Math.max(retryAfterMs ?? 0, this.holdMs), max);
    this.heldUntil = Math.max(this.heldUntil, this.now() + hold);
    this.wake(hold);
    return hold;
  }

  answered(): void { this.holdMs = 0; }

  get holding(): boolean { return this.holdMs > 0; }

  reset(): void { this.holdMs = 0; this.heldUntil = 0; this.last = -Infinity; }
}
