import { MAX_OFFSET } from "./fingerprint";

export const PIECE_STEP = 8;
const PIECE_SHIFT = 12;
export const MIN_SHARED = 6;
const NEAR_BEST = 0.8;

const keyOf = (v: number) => v >>> PIECE_SHIFT;

export function piecesOf(raw: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < raw.length; i += PIECE_STEP) {
    const k = keyOf(raw[i]);
    if (i > 0 && k === keyOf(raw[i - 1])) continue;
    out.push([k, i]);
  }
  return out;
}

export function lookupKeys(raw: number[]): Map<number, number[]> {
  const keys = new Map<number, number[]>();
  for (let i = 0; i < raw.length; i++) {
    const k = keyOf(raw[i]);
    if (i > 0 && k === keyOf(raw[i - 1])) continue;
    const at = keys.get(k);
    if (at) at.push(i); else keys.set(k, [i]);
  }
  return keys;
}

export interface PieceHit { print: number; key: number; pos: number }
export interface Candidate { print: number; shared: number; offsets: number[] }

export function alignHits(keys: Map<number, number[]>, hits: Iterable<PieceHit>): Candidate[] {
  const byPrint = new Map<number, Map<number, number>>();
  for (const h of hits) {
    let diffs = byPrint.get(h.print);
    if (!diffs) byPrint.set(h.print, diffs = new Map());
    for (const at of keys.get(h.key) ?? []) diffs.set(h.pos - at, (diffs.get(h.pos - at) ?? 0) + 1);
  }
  const out: Candidate[] = [];
  for (const [print, diffs] of byPrint) {
    const scored: Array<{ d: number; shared: number; own: number }> = [];
    for (const [d, n] of diffs) {
      const shared = n + (diffs.get(d - 1) ?? 0) + (diffs.get(d + 1) ?? 0);
      if (shared >= MIN_SHARED) scored.push({ d, shared, own: n });
    }
    if (!scored.length) continue;
    scored.sort((x, y) => y.shared - x.shared || y.own - x.own || x.d - y.d);
    const offsets: number[] = [];
    for (const s of scored) {
      if (s.shared < scored[0].shared * NEAR_BEST) break;
      if (offsets.every((o) => Math.abs(o - s.d) > MAX_OFFSET)) offsets.push(s.d);
    }
    out.push({ print, shared: scored[0].shared, offsets });
  }
  return out.sort((a, b) => b.shared - a.shared || a.print - b.print);
}
