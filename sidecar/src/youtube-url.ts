const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export const isYouTubeVideoId = (id: unknown): id is string => typeof id === "string" && VIDEO_ID.test(id);

export function youtubeWatchUrl(id: unknown, extra?: Record<string, string>): string {
  if (!isYouTubeVideoId(id)) return "";
  const q = new URLSearchParams({ v: id, ...extra });
  return `https://www.youtube.com/watch?${q.toString()}`;
}

export function youtubeWatchUrlFor(id: unknown, what: string, extra?: Record<string, string>): string {
  const url = youtubeWatchUrl(id, extra);
  if (url) return url;
  console.error(`[youtube] ${what}: ${JSON.stringify(String(id)).slice(0, 80)} is not a YouTube video, skipped`);
  throw new Error("not a YouTube video");
}
