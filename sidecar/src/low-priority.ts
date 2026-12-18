import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { constants, setPriority } from "node:os";

const scope = new AsyncLocalStorage<true>();

export function atLowPriority<T>(fn: () => T): T { return scope.run(true, fn); }

export function lowPriorityNow(): boolean { return scope.getStore() === true; }

export interface LowerDeps {
  platform: NodeJS.Platform;
  nice(pid: number): void;
  ioIdle(pid: number): void;
  idleGroup(pid: number): boolean;
}

const UNIT = `melo-background-${process.pid}.scope`;
let group: string | null | undefined;
let holder: ChildProcess | undefined;

function startGroup(): void {
  group = null;
  try {
    holder = spawn("systemd-run", ["--user", "--scope", "--quiet", "--collect", `--unit=${UNIT}`, "-p", "CPUWeight=idle",
                                   "-p", "IOWeight=1", "sh", "-c", 'while kill -0 "$1" 2>/dev/null; do sleep 20; done', "sh",
                                   String(process.pid)], { stdio: "ignore", windowsHide: true });
  } catch { return; }
  holder.on("error", () => { holder = undefined; });
  holder.unref();
  process.once("exit", () => { try { holder?.kill(); } catch { } });
}

function groupProcs(): string | null {
  if (process.env.VITEST) return null;
  if (group) return group;
  if (group === undefined) startGroup();
  if (!holder?.pid) return null;
  try {
    const line = readFileSync(`/proc/${holder.pid}/cgroup`, "utf8").split("\n").find((l) => l.startsWith("0::"));
    const path = line?.slice(3).trim();
    if (path?.endsWith(`/${UNIT}`)) group = `/sys/fs/cgroup${path}/cgroup.procs`;
  } catch { }
  return group ?? null;
}

const defaults: LowerDeps = {
  platform: process.platform,
  nice: (pid) => setPriority(pid, constants.priority.PRIORITY_LOW),
  ioIdle: (pid) => {
    try { spawn("ionice", ["-c", "3", "-p", String(pid)], { stdio: "ignore", windowsHide: true }).on("error", () => {}); }
    catch { }
  },
  idleGroup: (pid) => {
    const procs = groupProcs();
    if (!procs) return false;
    try { writeFileSync(procs, String(pid)); return true; } catch { return false; }
  },
};

export function lowerPriority(pid: number | undefined, d: LowerDeps = defaults): void {
  if (!pid) return;
  try { d.nice(pid); } catch { }
  if (d.platform !== "linux") return;
  d.ioIdle(pid);
  try { d.idleGroup(pid); } catch { }
}

export function lowerIfLow(pid: number | undefined, d: LowerDeps = defaults): void {
  if (lowPriorityNow()) lowerPriority(pid, d);
}

export function prepareIdleGroup(): void {
  if (process.platform === "linux") groupProcs();
}
