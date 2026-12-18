export interface FeedItem {
  id: string;
  title: string;
  channel: string;
  channelId: string;
  thumbnail: string;
  duration: number;
  publishedAt: number;
  approximate?: boolean;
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

export function agoToMs(text: string, now = Date.now()): number {
  const m = /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i.exec(String(text ?? ""));
  if (!m) return 0;
  return now - parseInt(m[1], 10) * UNIT_MS[m[2].toLowerCase()];
}
