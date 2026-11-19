// One upload in a subscriptions feed, whichever way it was read.
export interface FeedItem {
  id: string;            // video id
  title: string;
  channel: string;
  channelId: string;     // the channel it came from (the subscription's id when known)
  thumbnail: string;
  duration: number;      // seconds; 0 until known
  publishedAt: number;   // ms since epoch
  approximate?: boolean; // publishedAt read from "3 days ago", not a timestamp
  views?: string;
  short?: boolean;
  live?: boolean;
  upcoming?: boolean;
  membersOnly?: boolean;
  source: "rss" | "youtube" | "tab";
}

const UNIT_MS: Record<string, number> = {
  second: 1000, minute: 60_000, hour: 3600_000, day: 86400_000, week: 7 * 86400_000,
  month: 30 * 86400_000, year: 365 * 86400_000,
};

/** "3 hours ago", "Streamed 2 days ago" as a time before now; 0 when it says no age. */
export function agoToMs(text: string, now = Date.now()): number {
  const m = /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i.exec(String(text ?? ""));
  if (!m) return 0;
  return now - parseInt(m[1], 10) * UNIT_MS[m[2].toLowerCase()];
}
