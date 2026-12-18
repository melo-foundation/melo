export type KeyringState = "ok" | "none" | "off" | "retry" | "waiting";
type Send = (method: string, params: Record<string, unknown>) => void;

const ANSWER_MS = 160_000;

const held = new Map<string, string>();
const writtenSinceAsk = new Set<string>();
let state: KeyringState = "none";
let send: Send | null = null;
let asked = false;
let timer: NodeJS.Timeout | null = null;
let asking: NodeJS.Timeout | null = null;
const RETRY_SPACING_MS = 60_000;
let retriedAt = 0;
const settled: (() => void)[] = [];

export const accountOf = (id: string, key: string): string => `${id}/${key}`;

export function connectKeyring(fn: Send | null): void {
  send = fn;
  held.clear();
  writtenSinceAsk.clear();
  state = fn ? "waiting" : "none";
  asked = false;
  if (timer) clearTimeout(timer);
  timer = null;
  if (asking) clearTimeout(asking);
  asking = null;
  retriedAt = 0;
  settled.length = 0;
}

export function keyringAsked(): boolean { return asked; }
export function keyringAnswered(): boolean { return state === "ok" || state === "none" || state === "off"; }
export function keyringState(): KeyringState { return state; }

export function onKeyringSettled(fn: () => void): void { settled.push(fn); }

function settle(s: KeyringState): void {
  const was = state;
  state = s;
  if (timer) clearTimeout(timer);
  timer = null;
  if (was === "waiting") for (const fn of settled) fn();
}

export function askKeyring(migrate: Record<string, string>): void {
  if (!send) return;
  asked = true;
  writtenSinceAsk.clear();
  send("secrets/load", { migrate });
  if (state === "waiting" && !timer) {
    timer = setTimeout(() => { if (state === "waiting") settle("retry"); }, ANSWER_MS);
    timer.unref?.();
  }
}

export function askAgain(o: { now?: boolean } = {}): void {
  if (state !== "retry" || asking) return;
  if (!o.now && Date.now() - retriedAt < RETRY_SPACING_MS) return;
  asking = setTimeout(() => { asking = null; }, ANSWER_MS);
  asking.unref?.();
  askKeyring({});
}

export function heldSecret(account: string): string | undefined { return held.get(account); }

export function heldAccounts(prefix: string): string[] {
  return [...held.keys()].filter((a) => a.startsWith(prefix)).map((a) => a.slice(prefix.length));
}

export function holdSecret(account: string, value: string): void {
  if (value) held.set(account, value); else held.delete(account);
  writtenSinceAsk.add(account);
  send?.("secrets/set", { account, value });
}

export function receiveKeyring(values: Record<string, unknown>, s: KeyringState): void {
  for (const [account, v] of Object.entries(values))
    if (typeof v === "string" && v && !writtenSinceAsk.has(account)) held.set(account, v);
  if (asking) clearTimeout(asking);
  asking = null;
  if (s === "retry") retriedAt = Date.now();
  settle(s);
}
