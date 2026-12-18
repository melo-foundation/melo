import { net as creatorNet, parseArtistIds, parseMusicArtistPage, namesLanguage } from "./creators";

export interface ArtistIds {
  header: string; subscribeId: string; topicId: string;
  name?: string;
  lang?: string;
}
export interface LinkItem { id: string; lazy: boolean; hint?: string; hl?: string }
export type Found = (asked: string, ids: ArtistIds | null, item: LinkItem) => { reask?: string } | void;
export interface LinkNet {
  lookup: (id: string, hl?: string) => Promise<ArtistIds | null>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  random: () => number;
}

export const GAP_MIN_MS = 5_000, GAP_MAX_MS = 10_000;
export const HOUR_MAX = 200;
export const BACKOFF_FIRST_MS = 2 * 60_000, BACKOFF_MAX_MS = 24 * 60 * 60_000;
const RETRY_MS = 60 * 60_000;
const HOUR_MS = 60 * 60_000;

export class Refused extends Error {}

export const lookupArtistIds = async (id: string, hl?: string): Promise<ArtistIds | null> => {
  let data: any;
  try { data = await creatorNet.music({ browseId: id }, ["none", "", ""], hl); }
  catch (e) {
    const status = Number(/failed: (\d{3})/.exec(String(e))?.[1] ?? 0);
    if (status === 429) throw new Refused(String(e));
    if (status >= 400 && status < 500) return null;
    throw e;
  }
  if (!data?.header && !data?.contents) throw new Refused("no page");
  const page = parseMusicArtistPage(data);
  return { ...parseArtistIds(data), name: page.name.trim(), lang: namesLanguage(page) };
};

const realNet: LinkNet = {
  lookup: lookupArtistIds,
  sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  now: () => Date.now(),
  random: () => Math.random(),
};


export class LinkQueue {
  private queue: LinkItem[] = [];
  private retryAt = new Map<string, number>();
  private asked = new Set<string>();
  private recent: number[] = [];
  private nextAt = 0;
  private backoff = 0;
  private pausedUntil = 0;
  private playing = false;
  private wake: (() => void) | null = null;
  private running: Promise<void> | null = null;

  constructor(private found: Found, private net: LinkNet = realNet) {}

  sweep(ids: string[], hints: Record<string, string> = {}): Promise<void> {
    const now = this.net.now();
    const todo = ids.filter((id) => (this.retryAt.get(id) ?? 0) <= now && !this.queue.some((q) => q.id === id));
    for (let i = todo.length - 1; i > 0; i--) {
      const j = Math.floor(this.net.random() * (i + 1));
      [todo[i], todo[j]] = [todo[j], todo[i]];
    }
    for (const id of todo) this.queue.push({ id, lazy: false, ...(hints[id] ? { hint: hints[id] } : {}) });
    return this.run();
  }

  learn(ids: string[]): Promise<void> {
    const fresh = ids.filter((id) => !this.asked.has(id));
    for (const id of fresh) {
      this.asked.add(id);
      this.queue = this.queue.filter((q) => q.id !== id);
      this.queue.unshift({ id, lazy: true });
    }
    this.poke();
    return this.run();
  }

  setPlaying(on: boolean): void { this.playing = on; this.poke(); }

  get pending(): string[] { return this.queue.map((q) => q.id); }

  private poke(): void { const w = this.wake; this.wake = null; w?.(); }

  private run(): Promise<void> {
    if (!this.running && this.queue.length)
      this.running = this.work().finally(() => { this.running = null; });
    return this.running ?? Promise.resolve();
  }

  private async work(): Promise<void> {
    while (this.queue.length) {
      const lazy = this.queue.findIndex((q) => q.lazy);
      if (lazy < 0 && this.playing) {
        await new Promise<void>((ok) => { this.wake = ok; });
        continue;
      }
      const now = this.net.now();
      this.recent = this.recent.filter((t) => now - t < HOUR_MS);
      const wait = Math.max(
        this.pausedUntil - now,
        this.recent.length >= HOUR_MAX ? this.recent[0] + HOUR_MS - now : 0,
        this.nextAt - now);
      if (wait > 0) { await this.net.sleep(wait); continue; }
      const [item] = this.queue.splice(lazy < 0 ? 0 : lazy, 1);
      const at = this.net.now();
      this.recent.push(at);
      this.nextAt = at + GAP_MIN_MS + Math.floor(this.net.random() * (GAP_MAX_MS - GAP_MIN_MS));
      try {
        const ids = await this.net.lookup(item.id, item.hl);
        this.backoff = 0;
        const next = this.found(item.id, ids, item);
        if (next?.reask && !item.hl) this.queue.unshift({ ...item, hl: next.reask });
      } catch (e) {
        if (e instanceof Refused) {
          this.backoff = this.backoff ? Math.min(this.backoff * 2, BACKOFF_MAX_MS) : BACKOFF_FIRST_MS;
          this.pausedUntil = this.net.now() + this.backoff;
          this.queue.unshift(item);
        } else {
          this.retryAt.set(item.id, this.net.now() + RETRY_MS + Math.floor(this.net.random() * RETRY_MS));
        }
      }
    }
  }
}

export function linksOf(asked: string, p: ArtistIds | null): { oac?: string; topic?: string; artist?: string } {
  if (!p || p.header !== "immersive") return {};
  const out: { oac?: string; topic?: string; artist?: string } = {};
  if (p.subscribeId && p.subscribeId !== p.topicId && p.subscribeId !== asked) out.oac = p.subscribeId;
  if (p.topicId && p.topicId !== asked) { out.topic = p.topicId; out.artist = p.topicId; }
  return out;
}
