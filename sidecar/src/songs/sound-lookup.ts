import type { SoundAnswer } from "../acoustid";
import type { LibraryTrack } from "../library";
import type { Copy } from "./copies";
import { FRAMES_PER_SECOND, type Print } from "./fingerprint";

export const SOUND_SECONDS = 120;
const SLACK_S = 5;
const STREAM_TRIES = 2;

export interface SoundLookupDeps {
  storedPrint(copy: string): Print | undefined;
  fileOf(t: LibraryTrack): string | undefined;
  streams(t: LibraryTrack): Copy[];
  printOf(file: string): Promise<Print | "missing" | null>;
  fetchHead(c: Copy, seconds: number, signal?: AbortSignal): Promise<{ file: string; duration: number; ended?: boolean } | { why: string }>;
  drop(file: string): void;
  held?(t: LibraryTrack): Promise<string | undefined>;
  keep?(copy: string, p: Print): void;
  ask(p: { duration: number; fingerprint: string }): Promise<SoundAnswer>;
  signal?: AbortSignal;
  log(m: string): void;
}

export type PrintHow = "stored" | "file" | "held" | "stream";
export type SoundResult = { how: PrintHow; copy: string; print: Print; answer: SoundAnswer } | { none: string };

export function opensCopy(p: Print | undefined, length = 0): p is Print {
  if (!p?.compressed || (p.from ?? 0) > 0) return false;
  const duration = p.duration > 0 ? p.duration : length;
  if (!(duration > 0)) return false;
  if (!p.raw.length) return !p.head;
  return p.raw.length / FRAMES_PER_SECOND >= Math.min(SOUND_SECONDS, duration) - SLACK_S;
}

const lengthOf = (p: Print, t: LibraryTrack) => (p.duration > 0 ? p.duration : t.duration > 0 ? t.duration : 0);

export async function soundPrint(t: LibraryTrack, d: SoundLookupDeps): Promise<{ how: PrintHow; copy: string; print: Print } | { none: string }> {
  const file = `downloaded:${t.id}`, own = `${t.source || "youtube"}:${t.id}`;
  const streams = d.streams(t);
  for (const copy of [...new Set([file, own, ...streams.map((c) => c.key)])]) {
    const p = d.storedPrint(copy);
    if (opensCopy(p, t.duration)) return { how: "stored", copy, print: p };
  }
  const path = d.fileOf(t);
  if (path) {
    const p = await d.printOf(path);
    if (p === "missing") return { none: "no fpcalc" };
    if (p) { d.keep?.(file, p); return { how: "file", copy: file, print: p }; }
    d.log(`[metadata] ${t.id}: fpcalc could not read the file`);
  }
  const held = await d.held?.(t);
  if (held) {
    let p: Print | "missing" | null;
    try { p = d.signal?.aborted ? null : await d.printOf(held); } finally { d.drop(held); }
    if (d.signal?.aborted) return { none: "skipped" };
    if (p === "missing") return { none: "no fpcalc" };
    if (p) { d.keep?.(own, p); return { how: "held", copy: own, print: p }; }
    d.log(`[metadata] ${own}: fpcalc could not read the held stream`);
  }
  let tried = 0;
  for (const c of streams) {
    if (tried++ >= STREAM_TRIES) break;
    if (d.signal?.aborted) return { none: "skipped" };
    const h = await d.fetchHead(c, SOUND_SECONDS, d.signal);
    if ("why" in h) { d.log(`[metadata] ${c.key}: no audio for AcoustID (${h.why})`); continue; }
    let p: Print | "missing" | null;
    try { p = d.signal?.aborted ? null : await d.printOf(h.file); } finally { d.drop(h.file); }
    if (d.signal?.aborted) return { none: "skipped" };
    if (p === "missing") return { none: "no fpcalc" };
    if (!p) { d.log(`[metadata] ${c.key}: fpcalc could not read the stream`); continue; }
    const print: Print = { ...p, duration: h.duration > 0 ? h.duration : h.ended ? p.duration : 0, head: true };
    d.keep?.(c.key, print);
    return { how: "stream", copy: c.key, print };
  }
  return { none: streams.length ? "no stream answered" : "no stream" };
}

export async function lookupSound(t: LibraryTrack, d: SoundLookupDeps): Promise<SoundResult> {
  const found = await soundPrint(t, d);
  if ("none" in found) { d.log(`[metadata] ${t.id}: no print for AcoustID (${found.none})`); return found; }
  const duration = lengthOf(found.print, t);
  if (!(duration > 0)) { d.log(`[metadata] ${t.id}: no length for AcoustID`); return { none: "no length" }; }
  if (d.signal?.aborted) return { none: "skipped" };
  d.log(`[metadata] ${t.id}: AcoustID print ${found.how} (${found.copy})`);
  const answer = await d.ask({ duration, fingerprint: found.print.compressed });
  return { ...found, answer };
}
