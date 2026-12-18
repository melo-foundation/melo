import { LISTEN_SECONDS } from "./listen-ahead";
import type { Measure } from "./model";
import { replacesLevels, type LevelStore } from "./play";

const WINDOW = { from: 30, to: 90 };
const WHOLE_SLACK_S = 1;

export type Meter = (file: string, signal?: AbortSignal, window?: { from: number; to: number }) =>
  Promise<{ loudness: number; peak: number; until?: number } | undefined>;

export async function headLevels(file: string, duration: number, measure: Meter, signal?: AbortSignal): Promise<Measure | undefined> {
  if (duration > 0 && duration <= LISTEN_SECONDS) {
    const m = await measure(file, signal);
    return m && (m.until ?? 0) >= duration - WHOLE_SLACK_S ? { loudness: m.loudness, peak: m.peak } : undefined;
  }
  const m = await measure(file, signal, WINDOW);
  return m && (m.until ?? 0) >= WINDOW.to - 0.5 ? { loudness: m.loudness, peak: m.peak, estimate: true, seconds: WINDOW.to } : undefined;
}

export async function keepHeadLevels(key: string, file: string, duration: number,
                                     d: { measure: Meter; levels: LevelStore; log(m: string): void }): Promise<Measure | undefined> {
  const m = await headLevels(file, duration, d.measure);
  if (!m || !replacesLevels(m, d.levels.get(key))) return undefined;
  d.levels.put(key, m);
  d.log(`[levels] ${key}: ${m.loudness.toFixed(2)} LUFS from its head${m.estimate ? ", an estimate" : ""}`);
  return m;
}
