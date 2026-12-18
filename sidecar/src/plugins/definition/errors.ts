import type { Cond, ErrorRule } from "./format";
import { firstText, readPath, type Reader } from "./path";
import type { Answer } from "./request";

export type Outcome =
  | { kind: "fail" | "signedOut" | "missing" | "rejected"; message: string; status: number }
  | { kind: "retryAfter"; message: string; status: number; seconds?: number };

const same = (a: unknown, b: unknown, reader: Reader): boolean =>
  a === b || (reader.text(a) !== undefined && reader.text(a) === (typeof b === "string" ? b : JSON.stringify(b)));

function holds(c: true | Cond | undefined, a: Answer, reader: Reader): boolean {
  if (c === undefined) return false;
  if (c === true) return true;
  const vals = a.body === undefined ? [] : readPath(reader, a.body, c.path);
  if (c.in) return vals.some((v) => c.in!.some((x) => same(v, x, reader)));
  if ("is" in c) return vals.some((v) => same(v, c.is, reader));
  return vals.length > 0;
}

function matches(w: ErrorRule["when"], a: Answer, reader: Reader): boolean {
  if (w.status && !w.status.includes(a.status)) return false;
  if (w.header !== undefined) {
    const h = a.headers.get(w.header);
    if (w.missing) return h === null;
    if ("is" in w) return h !== null && h === String(w.is);
    return h !== null;
  }
  if (w.path !== undefined) {
    const vals = a.body === undefined ? [] : readPath(reader, a.body, w.path);
    if (w.missing) return vals.length === 0;
    if ("is" in w) return vals.some((v) => same(v, w.is, reader));
    return vals.length > 0;
  }
  return true;
}

const DEFAULTS: Record<Outcome["kind"], string> = {
  fail: "", signedOut: "the sign-in was refused", missing: "the server has no such song",
  rejected: "the server refused it", retryAfter: "the server asks to wait",
};

function secondsOf(a: Answer, r: ErrorRule["retryAfter"], reader: Reader): number | undefined {
  const raw = r?.header ? a.headers.get(r.header) : r?.path && a.body !== undefined ? firstText(reader, a.body, r.path) : undefined;
  if (raw === null || raw === undefined) return undefined;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return n;
  const when = Date.parse(raw);
  return Number.isFinite(when) ? Math.max(0, Math.round((when - Date.now()) / 1000)) : undefined;
}

export function judge(rules: ErrorRule[], a: Answer, reader: Reader, name: string): Outcome | null {
  const kindLabel = a.kind === "json" ? "JSON" : a.kind.toUpperCase();
  for (const rule of rules) {
    if (!matches(rule.when, a, reader)) continue;
    const kind: Outcome["kind"] = holds(rule.signedOut, a, reader) ? "signedOut" : holds(rule.missing, a, reader) ? "missing"
      : holds(rule.rejected, a, reader) ? "rejected" : rule.retryAfter ? "retryAfter" : "fail";
    const said = rule.message && a.body !== undefined ? firstText(reader, a.body, rule.message)?.trim() : undefined;
    const message = `${name}: ${said || DEFAULTS[kind] || `the server answered ${a.status}`}`;
    if (kind === "retryAfter") {
      const seconds = secondsOf(a, rule.retryAfter, reader);
      return { kind, message, status: a.status, ...(seconds !== undefined ? { seconds } : {}) };
    }
    return { kind, message, status: a.status };
  }
  if (a.status < 200 || a.status > 299) return { kind: "fail", message: `${name}: the server answered ${a.status}`, status: a.status };
  if (a.unreadable) return { kind: "fail", message: `${name}: the answer is not ${kindLabel}`, status: a.status };
  return null;
}
