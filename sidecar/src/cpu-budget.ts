import { readFileSync } from "node:fs";

export const BACKGROUND_SHARE = 0.02;
const CREDIT_S = 1;
const DEBT_MAX_S = 5;

const TICKS = 100;

export function processCpuSeconds(): number {
  const u = process.cpuUsage();
  let children = 0;
  if (process.platform === "linux") {
    try {
      const stat = readFileSync("/proc/self/stat", "utf8");
      const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      children = (Number(f[13]) + Number(f[14])) / TICKS;
    } catch { }
  }
  return (u.user + u.system) / 1e6 + (Number.isFinite(children) ? children : 0);
}

export interface BudgetDeps { cpu(): number; now(): number; share?: number; credit?: number }

export class CpuBudget {
  private debt = 0;
  private lastCpu: number;
  private lastAt: number;

  constructor(private d: BudgetDeps) { this.lastCpu = d.cpu(); this.lastAt = d.now(); }

  private sample(): void {
    const cpu = this.d.cpu(), at = this.d.now();
    const used = Math.max(0, cpu - this.lastCpu), dt = Math.max(0, at - this.lastAt) / 1000;
    this.debt = Math.min(DEBT_MAX_S, Math.max(0, this.debt + used - (this.d.share ?? BACKGROUND_SHARE) * dt));
    this.lastCpu = cpu; this.lastAt = at;
  }

  over(): boolean {
    this.sample();
    return this.debt > (this.d.credit ?? CREDIT_S);
  }

  waitMs(): number {
    this.sample();
    const over = this.debt - (this.d.credit ?? CREDIT_S);
    return over > 0 ? Math.ceil(over / (this.d.share ?? BACKGROUND_SHARE) * 1000) : 0;
  }

  get owed(): number { this.sample(); return this.debt; }
}

export const background = new CpuBudget({ cpu: processCpuSeconds, now: () => Date.now() });

export async function backgroundTurn(sleep: (ms: number) => Promise<void>, live: () => boolean = () => true,
                                     budget: CpuBudget = background, stepMs = 5000): Promise<boolean> {
  while (budget.over()) {
    if (!live()) return false;
    await sleep(Math.min(stepMs, Math.max(250, budget.waitMs())));
  }
  return live();
}
