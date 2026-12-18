export const SKIP_MS = 30_000;
const KEPT = 64;

export class Skips {
  private current: { track: string; keys: string[]; at: number } | undefined;
  private stops = new Map<string, AbortController>();

  constructor(private now: () => number = Date.now) {}

  played(track: string, songs: string[] = []): string[] {
    const was = this.current, at = this.now();
    const keys = [...new Set([track, ...songs])];
    if (was?.track === track) { this.current = { ...was, keys: [...new Set([...was.keys, ...keys])] }; return []; }
    this.current = { track, keys, at };
    if (!was || at - was.at >= SKIP_MS) return [];
    const gone = was.keys.filter((k) => !keys.includes(k));
    for (const k of gone) { this.stops.get(k)?.abort(); this.stops.delete(k); }
    return gone;
  }

  signal(key: string): AbortSignal {
    const c = this.stops.get(key) ?? new AbortController();
    this.stops.delete(key);
    this.stops.set(key, c);
    while (this.stops.size > KEPT) this.stops.delete(this.stops.keys().next().value as string);
    return c.signal;
  }
}
