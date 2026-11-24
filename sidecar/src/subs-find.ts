// Add channel: what was pasted or typed, as channels to choose from. A UC id
// or a channel URL is that channel; an @handle or a /c/ or /user/ URL goes
// through YouTube's resolve_url; anything else is a channel search. Read
// without cookies: no identity is involved.
import { buildHeaders, textOf, pickThumb } from "./innertube";
import { localePref } from "./settings";
import { USER_AGENT } from "./platform";
import { webClientVersion } from "./client-version";

const WEB_ORIGIN = "https://www.youtube.com";
const CHANNEL_ID = /(UC[\w-]{22})/;
// YouTube search, Channels filter
const CHANNELS_PARAMS = "EgIQAg%3D%3D";

export interface FoundChannel { id: string; name: string; avatar: string; subtitle: string }

export type WebPost = (endpoint: string, body: Record<string, unknown>) => Promise<any>;

async function webPost(endpoint: string, body: Record<string, unknown>): Promise<any> {
  const headers = await buildHeaders(WEB_ORIGIN, "none", "", "");
  headers["User-Agent"] = USER_AGENT;
  const res = await fetch(`${WEB_ORIGIN}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST", headers,
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: webClientVersion(),
                                               hl: localePref().hl, gl: localePref().gl } }, ...body }),
  });
  if (!res.ok) throw new Error(`YouTube ${endpoint} failed: ${res.status}`);
  return res.json();
}

/** The handle or path a text names, as a youtube.com URL; "" when it is not one. */
export function handleUrl(text: string): string {
  const t = text.trim();
  if (/^@[\w.-]{2,}$/.test(t)) return `${WEB_ORIGIN}/${t}`;
  const m = /^(?:https?:\/\/)?(?:www\.|m\.|music\.)?youtube\.com\/(@[\w.-]+|c\/[^/?#\s]+|user\/[^/?#\s]+)/i.exec(t);
  return m ? `${WEB_ORIGIN}/${m[1]}` : "";
}

/** Every channelRenderer a search page holds, in order. */
export function parseChannelSearch(data: any): FoundChannel[] {
  const out: FoundChannel[] = [];
  const walk = (o: any, d: number) => {
    if (!o || typeof o !== "object" || d > 24) return;
    const r = o.channelRenderer;
    if (r && /^UC[\w-]{22}$/.test(String(r.channelId ?? ""))) {
      if (!out.some((c) => c.id === r.channelId)) {
        const thumb = pickThumb(r.thumbnail?.thumbnails, 88);
        out.push({ id: r.channelId, name: textOf(r.title), avatar: thumb.startsWith("//") ? "https:" + thumb : thumb,
                   subtitle: [textOf(r.subscriberCountText), textOf(r.videoCountText)].filter((s) => s).join(" · ") });
      }
      return;
    }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, d + 1);
  };
  walk(data?.contents ?? data, 0);
  return out;
}

/** Channels for what was entered: one for an id or handle, up to eight for a search. */
export async function findChannels(text: string, post: WebPost = webPost): Promise<FoundChannel[]> {
  const t = String(text ?? "").trim();
  if (!t) return [];
  const direct = CHANNEL_ID.exec(t);
  if (direct) return [{ id: direct[1], name: "", avatar: "", subtitle: "" }];
  const url = handleUrl(t);
  if (url) {
    const r = await post("navigation/resolve_url", { url });
    const id = String(r?.endpoint?.browseEndpoint?.browseId ?? "");
    return /^UC[\w-]{22}$/.test(id) ? [{ id, name: "", avatar: "", subtitle: "" }] : [];
  }
  return parseChannelSearch(await post("search", { query: t, params: decodeURIComponent(CHANNELS_PARAMS) })).slice(0, 8);
}
