import { fpcalc } from "../acoustid";
import { MV_EXTRA_S } from "./match";

export const SAME_SOUND = 0.85;
export const DIFFERENT_SOUND = 0.65;
const LENGTH_WEIGHTS: Array<[number, number]> = [[3, 0], [8, 0.05], [20, 0.15], [Infinity, 0.3]];
const LENGTH_UNKNOWN = 0.1;
export const STRICT_EXACT = 0.9;
export const MAX_OFFSET = 80;
export const FRAMES_PER_SECOND = 11025 / (4096 / 3);
export const MIN_OVERLAP = 240;
export const STRICT_BLOCK = 161;
export const STRICT_BLOCK_SAME = 0.90;
export const STRICT_MIN_S = 30;

export interface Print { duration: number; raw: number[]; compressed: string; head?: true; from?: number; skipEnd?: number }

const BITS = new Uint8Array(1 << 16);
for (let i = 1; i < BITS.length; i++) BITS[i] = BITS[i >> 1] + (i & 1);

function bitSim(a: number[], b: number[], from: number, to: number, off: number): number {
  let errors = 0;
  for (let i = from; i < to; i++) {
    const x = a[i] ^ b[i + off];
    errors += BITS[x & 0xffff] + BITS[(x >>> 16) & 0xffff];
  }
  return 1 - errors / (32 * (to - from));
}

function simAt(a: number[], b: number[], off: number): number | undefined {
  const from = Math.max(0, -off), to = Math.min(a.length, b.length - off);
  const n = to - from;
  if (n < MIN_OVERLAP) return undefined;
  return bitSim(a, b, from, to, off);
}

export function bestOffset(a: number[], b: number[], shift = 0): { similarity: number; offset: number; compared: boolean } {
  let best = { similarity: 0, offset: 0, compared: false };
  for (let off = shift - MAX_OFFSET; off <= shift + MAX_OFFSET; off++) {
    const sim = simAt(a, b, off);
    if (sim !== undefined && (!best.compared || sim > best.similarity)) best = { similarity: sim, offset: off, compared: true };
  }
  return best;
}

export function similarity(a: number[], b: number[]): number { return bestOffset(a, b).similarity; }

const ALIKE = 0.01;

export function alignedOffset(a: number[], b: number[], offsets: number[], shift = 0): { similarity: number; offset: number; compared: boolean } {
  const sims = new Map<number, number>();
  for (const at of offsets)
    for (let off = at - MAX_OFFSET; off <= at + MAX_OFFSET; off++) {
      if (sims.has(off)) continue;
      const sim = simAt(a, b, off);
      if (sim !== undefined) sims.set(off, sim);
    }
  if (!sims.size) return { similarity: 0, offset: 0, compared: false };
  const top = Math.max(...sims.values());
  let best = { similarity: 0, offset: 0, compared: false };
  for (const [off, sim] of sims) {
    if (sim <= top - ALIKE) continue;
    const nearer = Math.abs(off - shift) - Math.abs(best.offset - shift);
    if (!best.compared || nearer < 0 || (nearer === 0 && sim > best.similarity)) best = { similarity: sim, offset: off, compared: true };
  }
  return best;
}

const shiftOf = (a: Print, b: Print) => Math.round(((a.from ?? 0) - (b.from ?? 0)) * FRAMES_PER_SECOND);

export function copyLead(a: Print, b: Print, offsets: number[] = []): number | undefined {
  const shift = shiftOf(a, b);
  const at = alignedOffset(a.raw, b.raw, offsets.length ? offsets : [shift], shift);
  if (!at.compared || at.similarity < SAME_SOUND) return undefined;
  return (b.from ?? 0) - (a.from ?? 0) + at.offset / FRAMES_PER_SECOND;
}

const endOf = (p: Print) => (p.skipEnd && p.skipEnd > 0 ? p.skipEnd : p.duration);

function lengthWeight(apart: number | undefined): number {
  if (apart === undefined) return LENGTH_UNKNOWN;
  return LENGTH_WEIGHTS.find(([s]) => Math.abs(apart) <= s)![1];
}
export interface Videos { a?: boolean; b?: boolean }
const graced = (apart: number, mv?: Videos) =>
  (mv?.a && apart >= 0 && apart <= MV_EXTRA_S) || (mv?.b && apart <= 0 && -apart <= MV_EXTRA_S) ? 0 : apart;
const apartOf = (a: Print, b: Print, mv?: Videos) => (a.duration > 0 && b.duration > 0 ? graced(endOf(a) - endOf(b), mv) : undefined);

export function soundVerdict(a: Print, b: Print, around?: number | number[], mv?: Videos): "same" | "different" | "unsure" {
  const { similarity: sim, compared, offset } = around === undefined ? bestOffset(a.raw, b.raw, shiftOf(a, b))
    : alignedOffset(a.raw, b.raw, typeof around === "number" ? [around] : around, shiftOf(a, b));
  if (!compared) return "unsure";
  if (sim <= DIFFERENT_SOUND) return "different";
  if (sim < SAME_SOUND) return "unsure";
  if (!(a.duration > 0) || !(b.duration > 0)) return "unsure";
  const lead = around === undefined ? 0 : (b.from ?? 0) - (a.from ?? 0) + offset / FRAMES_PER_SECOND;
  return 1 - lengthWeight(graced(endOf(a) + lead - endOf(b), mv)) >= STRICT_EXACT ? "same" : "unsure";
}

export function alikeVerdict(a: Print, b: Print): "same" | "different" | "unsure" {
  const { similarity, compared } = bestOffset(a.raw, b.raw, shiftOf(a, b));
  return !compared ? "unsure" : similarity >= SAME_SOUND ? "same" : "different";
}

export function bestSim(a: Print, b: Print): number {
  return bestOffset(a.raw, b.raw, shiftOf(a, b)).similarity;
}

function blockSims(a: Print, b: Print, lo: number, hi: number): number[] {
  const raw = a.raw, count = Math.max(1, Math.round(raw.length / STRICT_BLOCK)), len = Math.floor(raw.length / count);
  const start = a.from ?? 0, out: number[] = [];
  for (let k = 0; k < count; k++) {
    const at = k * len;
    if (Math.min(start + (at + len) / FRAMES_PER_SECOND, hi) - Math.max(start + at / FRAMES_PER_SECOND, lo) < len / FRAMES_PER_SECOND / 2) continue;
    let best = 0;
    for (let off = -at - (len >> 1); off <= b.raw.length - at - len + (len >> 1); off++) {
      const from = Math.max(at, -off), to = Math.min(at + len, b.raw.length - off);
      if (to - from >= (len >> 1)) best = Math.max(best, bitSim(raw, b.raw, from, to, off));
    }
    out.push(best);
  }
  return out;
}

export function strictVerdict(a: Print, b: Print): "same" | "different" | "unsure" {
  if (!a.raw.length || !b.raw.length) return "unsure";
  const end = (p: Print) => (p.from ?? 0) + p.raw.length / FRAMES_PER_SECOND;
  const lo = Math.max(a.from ?? 0, b.from ?? 0), hi = Math.min(end(a), end(b));
  if (hi - lo < STRICT_MIN_S) return "unsure";
  const sims = [...blockSims(a, b, lo, hi), ...blockSims(b, a, lo, hi)];
  return sims.filter((s) => s >= STRICT_BLOCK_SAME).length * 3 >= sims.length * 2 ? "same" : "different";
}

export function strictScore(a: Print, b: Print, mv?: Videos): number {
  return strictVerdict(a, b) === "same" ? 1 - lengthWeight(apartOf(a, b, mv)) : 0;
}

export async function printOf(file: string): Promise<Print | "missing" | null> {
  const raw = await fpcalc(["-json", "-length", "120", "-ignore-errors", "-raw", file]);
  if (raw === "missing" || raw === null) return raw;
  const compressed = await fpcalc(["-json", "-length", "120", "-ignore-errors", file]);
  if (compressed === "missing" || compressed === null) return compressed;
  try {
    const r = JSON.parse(raw), c = JSON.parse(compressed);
    if (!Array.isArray(r.fingerprint) || !r.fingerprint.length || typeof c.fingerprint !== "string" || !(r.duration > 0)) return null;
    return { duration: r.duration, raw: r.fingerprint.map(Number), compressed: c.fingerprint };
  } catch { return null; }
}
