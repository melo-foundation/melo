import type { LinkData, Segment } from "./model";

export const MAPPER = 2;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const open = (s: Segment) => s.to <= s.from;

function segmentOf(raw: unknown): Segment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!finite(r.from) || !finite(r.to) || !finite(r.videoAt)) return null;
  const s: Segment = { from: r.from, to: r.to, videoAt: r.videoAt };
  if (r.user === true) s.user = true;
  if (finite(r.score) && r.score >= 0 && r.score <= 1) s.score = r.score;
  return s;
}

const end = (s: Segment) => open(s) ? Infinity : s.to;
const startAt = (s: Segment, at: number): Segment => ({ ...s, from: at, videoAt: s.videoAt + (at - s.from) });

function earlierWins(segs: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of [...segs].sort((a, b) => a.from - b.from || Number(open(a)) - Number(open(b)))) {
    const before = out.length ? end(out[out.length - 1]) : -Infinity;
    if (before <= s.from) out.push(s);
    else if (end(s) > before) out.push(startAt(s, before));
  }
  return out;
}

function cutOut(s: Segment, u: Segment): Segment[] {
  if (end(u) <= s.from || u.from >= end(s)) return [s];
  return [...(u.from > s.from ? [{ ...s, to: u.from }] : []), ...(end(u) < end(s) ? [startAt(s, end(u))] : [])];
}

export function normalizeMap(raw: unknown, duration?: number): Segment[] {
  const segs = (Array.isArray(raw) ? raw : []).map(segmentOf).filter((s): s is Segment => !!s)
    .map((s) => open(s) && duration !== undefined && duration > s.from ? { ...s, to: duration } : s);
  const users = earlierWins(segs.filter((s) => s.user));
  const autos = earlierWins(segs.filter((s) => !s.user).map((s) => {
    const next = open(s) ? users.find((u) => u.from > s.from) : undefined;
    return next ? { ...s, to: next.from } : s;
  })).flatMap((s) => users.reduce((parts, u) => parts.flatMap((p) => cutOut(p, u)), [s]));
  return [...users, ...autos].sort((a, b) => a.from - b.from);
}

export function coverage(map: Segment[], duration: number): number {
  if (!(duration > 0)) return 0;
  const covered = normalizeMap(map, duration)
    .reduce((n, s) => n + Math.max(0, Math.min(open(s) ? duration : s.to, duration) - Math.max(s.from, 0)), 0);
  return Math.min(1, covered / duration);
}

const shifted = (map: Segment[], by: number): Segment[] => map.map((s) => ({ ...s, from: s.from + by, to: s.to + by }));

export function inSoundTime(map: Segment[], leadOfSound: number): Segment[] {
  const out = shifted(map, leadOfSound);
  if (!map.length || map[0].from > 0 || leadOfSound <= 0) return out;
  const head = out[0];
  out[0] = { ...head, from: 0, to: open(head) ? 0 : head.to, videoAt: head.videoAt - head.from };
  return out;
}

export const toRecording = (map: Segment[], leadOfSound: number): Segment[] => shifted(map, -leadOfSound);

export function tailShifted<D extends LinkData>(data: D, by: number): D {
  const { unmatchedFrom, ...rest } = data;
  return (unmatchedFrom === undefined ? rest : { ...rest, unmatchedFrom: unmatchedFrom + by }) as D;
}

export const isBuilt = (map: Segment[]): boolean => map.some((s) => s.score !== undefined) && !map.some((s) => s.user);

export function headToStart(map: Segment[]): Segment[] {
  if (!map.length || !isBuilt(map)) return map;
  const [head, ...rest] = map, back = Math.max(0, Math.min(head.from, head.videoAt));
  return [{ ...head, from: head.from - back, videoAt: head.videoAt - back }, ...rest];
}

export function copyMap(leadOfSound: number, leadOfPicture: number): Segment[] {
  return [{ from: 0, to: 0, videoAt: leadOfPicture - leadOfSound }];
}

const mine = (s: Segment): Segment => ({ ...s, user: true });

export function nudge(map: Segment[], index: number, seconds: number): Segment[] {
  return map.map((s, i) => i === index ? mine({ ...s, videoAt: s.videoAt + seconds }) : s);
}

export function split(map: Segment[], index: number, at: number): Segment[] {
  const s = map[index];
  if (!s || at <= s.from || (!open(s) && at >= s.to)) return map;
  return [...map.slice(0, index), mine({ ...s, to: at }), mine({ ...s, from: at, videoAt: s.videoAt + (at - s.from) }),
          ...map.slice(index + 1)];
}

export function join(map: Segment[], index: number): Segment[] {
  const a = map[index], b = map[index + 1];
  if (!a || !b) return map;
  const { score: _, ...first } = a;
  return [...map.slice(0, index), mine({ ...first, to: open(b) ? a.from : b.to }), ...map.slice(index + 2)];
}

export function shiftAll(map: Segment[], seconds: number): Segment[] {
  return map.map((s) => mine({ ...s, videoAt: s.videoAt + seconds }));
}

export function leadFromWindow(map: Segment[], soundAt: number, videoOffset: number): number | undefined {
  const v = soundAt + videoOffset;
  let best: number | undefined;
  for (const s of map) {
    if (v < s.videoAt || (!open(s) && v >= s.videoAt + (s.to - s.from))) continue;
    const lead = soundAt - (s.from + (v - s.videoAt));
    if (best === undefined || Math.abs(lead) < Math.abs(best)) best = lead;
  }
  return best;
}

const ZERO = 1e-6;

export function oneSegmentOffsetMs(map: Segment[], leadOfTrack: number): number | undefined {
  if (map.length !== 1) return undefined;
  const s = inSoundTime(map, leadOfTrack)[0];
  if (s.from > ZERO || (!open(s) && s.to <= 0)) return undefined;
  return Math.round((s.videoAt - Math.min(s.from, 0)) * 1000) || 0;
}
