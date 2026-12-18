import type { Copy } from "./copies";
import { hasPair, type Levels, type Measure } from "./model";

export const LONGEST_MEASURE_S = 20 * 60;
const WHOLE_SLACK_S = 1;

export interface PairDeps {
  input(url: string): Promise<string>;
  tags(url: string): Promise<Levels | undefined>;
  measure(url: string): Promise<(Required<Levels> & { until?: number }) | undefined>;
  keep(c: Copy, m: Measure): void;
  metered(): boolean;
  log(m: string): void;
}

export type StreamPair = (c: Copy, url: string, o: { budgetMs: number; duration?: number }) => Promise<void>;

export function streamPairs(d: PairDeps): StreamPair {
  const running = new Map<string, Promise<void>>();
  const none = new Set<string>();

  async function read(c: Copy, url: string, duration: number | undefined): Promise<void> {
    const t0 = Date.now();
    try {
      url = await d.input(url);
      const tagged = await d.tags(url);
      if (hasPair(tagged)) {
        d.keep(c, { loudness: tagged!.loudness!, peak: tagged!.peak! });
        d.log(`[level] ${c.key}: ${tagged!.loudness!.toFixed(2)} LUFS, peak ${tagged!.peak!.toFixed(4)}, from its tags in ${Date.now() - t0} ms`);
        return;
      }
      if (d.metered()) return;
      if (!duration || duration > LONGEST_MEASURE_S) { none.add(c.key); return; }
      const m = await d.measure(url);
      if (!m || (m.until ?? 0) < duration - WHOLE_SLACK_S) { none.add(c.key); return; }
      d.keep(c, { loudness: m.loudness, peak: m.peak });
      d.log(`[level] ${c.key}: ${m.loudness.toFixed(2)} LUFS, peak ${m.peak.toFixed(4)}, measured in ${Date.now() - t0} ms`);
    } catch (e: any) {
      none.add(c.key);
      d.log(`[level] ${c.key}: not read: ${String(e?.message ?? e).split("\n")[0]}`);
    }
  }

  return (c, url, o) => {
    if (none.has(c.key)) return Promise.resolve();
    let p = running.get(c.key);
    if (!p) {
      p = read(c, url, o.duration).finally(() => running.delete(c.key));
      running.set(c.key, p);
    }
    return new Promise<void>((ok) => {
      const timer = setTimeout(ok, o.budgetMs);
      void p!.then(() => { clearTimeout(timer); ok(); });
    });
  };
}
