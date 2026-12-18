import { notify } from "./rpc";

const DECLINES: Array<[RegExp, string]> = [
  [/no PO token/i, "no token"],
  [/decipher|nsig|signature/i, "decipher"],
  [/^playability/i, "unplayable"],
  [/no audio-only format/i, "no audio"],
  [/no clen/i, "no length"],
  [/walled/i, "walled"],
];

export function declineReason(why: string): string {
  return DECLINES.find(([re]) => re.test(why))?.[1] ?? "error";
}

let played = 0;
const declined = new Map<string, number>();
const tokenFailed = new Map<string, number>();

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
const byCount = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`);

export function streamStatsLine(): string {
  const tries = played + sum(declined), tokens = sum(tokenFailed);
  if (!tries && !tokens) return "";
  return [`${played} of ${tries}`, ...byCount(declined), ...(tokens ? [`token errors ${tokens}`] : [])].join(" · ");
}

export function streamStats() {
  return { line: streamStatsLine(), played, declined: Object.fromEntries(declined), token: Object.fromEntries(tokenFailed) };
}

function changed(): void { notify("streams/stats", { line: streamStatsLine() }); }

export function noteFast(why?: string): void {
  if (why === undefined) played++;
  else bump(declined, declineReason(why));
  changed();
}

export function noteTokenFailure(kind: "session" | "mint"): void {
  bump(tokenFailed, kind);
  changed();
}

export function resetStreamStatsForTest(): void {
  played = 0;
  declined.clear();
  tokenFailed.clear();
}
