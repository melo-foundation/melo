// How often the in-process stream path played a track, why it declined the rest,
// and how often a PO token could not be had. This run only; shown in Settings and
// written into every Report… file.

import { notify } from "./rpc";

const DECLINES: Array<[RegExp, string]> = [
  [/no PO token/i, "no token"],
  [/decipher|nsig|signature/i, "decipher"],
  [/^playability/i, "unplayable"],
  [/no audio-only format/i, "no audio"],
  [/no clen/i, "no length"],
  [/walled/i, "walled"],
];

/** A decline's reason, as one short word or two. */
export function declineReason(why: string): string {
  return DECLINES.find(([re]) => re.test(why))?.[1] ?? "error";
}

let played = 0;
const declined = new Map<string, number>();
const tokenFailed = new Map<string, number>();

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
const byCount = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`);

/** "12 of 15 · walled 2 · no token 1 · token errors 1", or "" before the first track. */
export function streamStatsLine(): string {
  const tries = played + sum(declined), tokens = sum(tokenFailed);
  if (!tries && !tokens) return "";
  return [`${played} of ${tries}`, ...byCount(declined), ...(tokens ? [`token errors ${tokens}`] : [])].join(" · ");
}

export function streamStats() {
  return { line: streamStatsLine(), played, declined: Object.fromEntries(declined), token: Object.fromEntries(tokenFailed) };
}

function changed(): void { notify("streams/stats", { line: streamStatsLine() }); }

/** The fast path played a track, or declined it with `why`. */
export function noteFast(why?: string): void {
  if (why === undefined) played++;
  else bump(declined, declineReason(why));
  changed();
}

/** No PO token: the BotGuard session could not be built, or a mint failed. */
export function noteTokenFailure(kind: "session" | "mint"): void {
  bump(tokenFailed, kind);
  changed();
}

/** @internal */
export function resetStreamStatsForTest(): void {
  played = 0;
  declined.clear();
  tokenFailed.clear();
}
