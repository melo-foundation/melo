import type { BuiltinSource } from "../plugins/manager";

export const RADIO_BROWSER = "https://all.api.radio-browser.info";
const PROBE_MS = 10000;
const MAX_PLAYLIST = 64 * 1024;
const SEARCH_LIMIT = 20;

export function firstEntry(text: string): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const pls = /^File\d+=(.+)$/i.exec(line);
    if (pls) return pls[1].trim();
    if (/^https?:\/\//i.test(line)) return line;
  }
  return null;
}

const PLAYLIST = /mpegurl|x-scpls|pls\+xml/i;
const HLS = /vnd\.apple\.mpegurl|application\/x-mpegurl/i;
const str = (v: unknown) => typeof v === "string" ? v.trim() : "";

interface Probe { url: string; name?: string; hls?: boolean }

async function probe(address: string, ua: string, depth = 0): Promise<Probe> {
  let u: URL;
  try { u = new URL(address); } catch { throw new Error("No radio station at that address."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("No radio station at that address.");
  if (/\.m3u8$/i.test(u.pathname)) return { url: u.href, hls: true };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), PROBE_MS);
  try {
    let r: Response;
    try { r = await fetch(u, { headers: { "Icy-MetaData": "1", "User-Agent": ua }, signal: ac.signal }); }
    catch { throw new Error("Radio: the server did not answer"); }
    if (!r.ok) throw new Error(`Radio: HTTP ${r.status}`);
    const type = r.headers.get("content-type") ?? "";
    if (HLS.test(type) && !/x-mpegurl/i.test(type)) return { url: u.href, hls: true };
    if (PLAYLIST.test(type) || /\.(pls|m3u)$/i.test(u.pathname)) {
      const text = (await r.text()).slice(0, MAX_PLAYLIST);
      if (/#EXT-X-/.test(text)) return { url: u.href, hls: true };
      const next = firstEntry(text);
      if (!next || depth > 2) throw new Error("No radio station at that address.");
      return probe(next, ua, depth + 1);
    }
    if (!/^audio\/|application\/ogg|video\/mp2t/i.test(type)) throw new Error("No radio station at that address.");
    const name = r.headers.get("icy-name")?.trim();
    return { url: u.href, ...(name ? { name } : {}) };
  } finally {
    clearTimeout(timer);
    ac.abort();
  }
}

export interface RadioOptions { directory?: () => string; userAgent: string }

export function makeRadioSource(o: RadioOptions): BuiltinSource {
  const directory = o.directory ?? (() => RADIO_BROWSER);
  const found = new Map<string, { url: string; name: string }>();

  return {
    id: "radio", name: "Radio", kind: "station", roles: ["stream", "catalogue"],
    settings: [
      { key: "address", type: "text", label: "Address", placeholder: "https://radio.example.com/stream", connect: true },
      { key: "name", type: "text", label: "Name" },
    ],
    check: async (s) => {
      if (!str(s.address)) return { ok: true };
      const p = await probe(str(s.address), o.userAgent);
      const name = str(s.name) || p.name;
      return name ? { ok: true, account: name } : { ok: true };
    },
    search: async (q, s) => {
      const tracks: unknown[] = [];
      const query = q.trim();
      if (str(s.address)) {
        const name = str(s.name) || str(s.address);
        if (!query || name.toLowerCase().includes(query.toLowerCase()))
          tracks.push({ id: "saved", source: "radio", title: name, channel: "", thumbnail: "", live: true });
      }
      if (!query) return { tracks };
      const params = new URLSearchParams({ name: query, limit: String(SEARCH_LIMIT), order: "votes", reverse: "true",
                                           hidebroken: "true" });
      let list: any[] = [];
      try {
        const r = await fetch(`${directory()}/json/stations/search?${params}`, { headers: { "User-Agent": o.userAgent } });
        if (r.ok) list = await r.json();
      } catch { }
      for (const x of Array.isArray(list) ? list : []) {
        const url = str(x?.url_resolved) || str(x?.url);
        if (!url || !str(x?.stationuuid)) continue;
        const id = `rb:${x.stationuuid}`, title = str(x.name);
        found.set(id, { url, name: title });
        const where = [str(x.country), str(x.tags).split(",").map((t: string) => t.trim()).filter(Boolean).slice(0, 3).join(", ")]
          .filter(Boolean).join(" · ");
        tracks.push({ id, source: "radio", title, channel: where, thumbnail: "", live: true });
      }
      return { tracks };
    },
    resolveStream: async (id, s) => {
      if (id === "saved") {
        const p = await probe(str(s.address), o.userAgent);
        const name = str(s.name) || p.name;
        return p.hls ? { url: p.url, live: true } : { url: p.url, live: true, ...(name ? { title: name } : {}) };
      }
      const hit = found.get(id);
      if (!hit) throw new Error("Radio: search for the station again");
      const p = await probe(hit.url, o.userAgent);
      return { url: p.url, title: hit.name, live: true };
    },
    roots: () => [],
  };
}

