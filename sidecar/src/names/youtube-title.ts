import { meloUserAgent } from "../acoustid";
import { youtubeWatchUrl } from "../youtube-url";

export interface VideoTitle { title: string; author: string }

const TIMEOUT_MS = 15_000;
const NO_VIDEO = new Set([401, 404]);

export async function videoTitle(videoId: string, d: { fetch: typeof fetch; slot(): Promise<void> }): Promise<VideoTitle | null> {
  const watch = youtubeWatchUrl(videoId);
  if (!watch) return null;
  await d.slot();
  const res = await d.fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`,
                            { headers: { "User-Agent": meloUserAgent() }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (NO_VIDEO.has(res.status)) return null;
  if (!res.ok) throw new Error(`oEmbed HTTP ${res.status}`);
  const j = await res.json() as { title?: unknown; author_name?: unknown };
  if (typeof j?.title !== "string" || !j.title.trim()) throw new Error("oEmbed answered without a title");
  return { title: j.title, author: typeof j.author_name === "string" ? j.author_name : "" };
}

export function paced(ms: number): () => Promise<void> {
  let gate: Promise<void> = Promise.resolve();
  return () => {
    const mine = gate.then(() => new Promise<void>((ok) => setTimeout(ok, ms).unref?.()));
    gate = mine.catch(() => {});
    return mine;
  };
}
