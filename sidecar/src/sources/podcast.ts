import type { BuiltinSource } from "../plugins/manager";

const MAX_FEED = 16 * 1024 * 1024;
const FETCH_MS = 15000;
const FRESH_MS = 30 * 60 * 1000;

export interface Episode { id: string; title: string; url: string; duration: number; image?: string; at?: number }
export interface Feed { title: string; image?: string; episodes: Episode[] }

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function text(raw: string | undefined): string {
  if (!raw) return "";
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw);
  const s = cdata ? cdata[1] : raw.replace(/<[^>]+>/g, "");
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    : ENTITIES[e.toLowerCase()] ?? m).trim();
}
const tag = (xml: string, name: string) => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1];
const attr = (xml: string, name: string, a: string) =>
  new RegExp(`<${name}\\b[^>]*\\b${a}\\s*=\\s*"([^"]*)"`, "i").exec(xml)?.[1];

function seconds(raw: string): number {
  const parts = raw.trim().split(":").map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((t, n) => t * 60 + n, 0);
}

export function parseFeed(xml: string): Feed | null {
  const channel = tag(xml, "channel");
  if (!channel) return null;
  const head = channel.split(/<item\b/i)[0];
  const image = attr(head, "itunes:image", "href") ?? text(tag(tag(head, "image") ?? "", "url"));
  const episodes: Episode[] = [];
  for (const m of channel.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const item = m[1];
    const url = attr(item, "enclosure", "url");
    if (!url) continue;
    const date = Date.parse(text(tag(item, "pubDate")));
    const own = attr(item, "itunes:image", "href");
    episodes.push({
      id: text(tag(item, "guid")) || url, title: text(tag(item, "title")) || url, url,
      duration: seconds(text(tag(item, "itunes:duration"))),
      ...(own || image ? { image: own || image } : {}),
      ...(Number.isFinite(date) ? { at: date } : {}),
    });
  }
  episodes.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return { title: text(tag(head, "title")), ...(image ? { image } : {}), episodes };
}

const str = (v: unknown) => typeof v === "string" ? v.trim() : "";

export function makePodcastSource(o: { userAgent: string }): BuiltinSource {
  let cached: { feed: string; at: number; data: Feed } | null = null;

  async function read(feed: string): Promise<Feed> {
    if (!feed) throw new Error("Enter the feed's address.");
    if (cached?.feed === feed && Date.now() - cached.at < FRESH_MS) return cached.data;
    let u: URL;
    try { u = new URL(feed); } catch { throw new Error("No podcast at that address."); }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("No podcast at that address.");
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), FETCH_MS);
    let body: string;
    try {
      const r = await fetch(u, { headers: { "User-Agent": o.userAgent }, signal: ac.signal });
      if (!r.ok) throw new Error(`Podcast: HTTP ${r.status}`);
      body = (await r.text()).slice(0, MAX_FEED);
    } catch (e) {
      if ((e as Error).message.startsWith("Podcast:")) throw e;
      throw new Error("Podcast: the server did not answer");
    } finally { clearTimeout(timer); }
    const data = parseFeed(body);
    if (!data) throw new Error("No podcast at that address.");
    cached = { feed, at: Date.now(), data };
    return data;
  }

  return {
    id: "podcast", name: "Podcast", kind: "feed", roles: ["stream", "catalogue"],
    settings: [{ key: "feed", type: "text", label: "Feed", placeholder: "https://example.com/feed.xml", connect: true }],
    check: async (s) => {
      const f = await read(str(s.feed));
      const n = f.episodes.length;
      return { ok: true, account: `${f.title} · ${n.toLocaleString("en-US")} ${n === 1 ? "episode" : "episodes"}` };
    },
    search: async (q, s) => {
      const f = await read(str(s.feed));
      const needle = q.trim().toLowerCase();
      const tracks = f.episodes.filter((e) => !needle || e.title.toLowerCase().includes(needle)).slice(0, 200)
        .map((e) => ({ id: e.id, source: "podcast", title: e.title, channel: f.title, duration: e.duration,
                       thumbnail: e.image ?? "" }));
      return { tracks };
    },
    resolveStream: async (id, s) => {
      const e = (await read(str(s.feed))).episodes.find((x) => x.id === id);
      if (!e) throw new Error("Podcast: the episode is no longer in the feed");
      return { url: e.url };
    },
    roots: () => [],
  };
}
