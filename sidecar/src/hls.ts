import type http from "node:http";
import { randomUUID } from "node:crypto";
import { fetchPublic, publicUrl } from "./songs/urls";
import { relayOrigin, relayRoute } from "./stream-relay";

const HLS_TYPE = /^(application\/(vnd\.apple\.mpegurl|x-mpegurl)|audio\/(x-)?mpegurl)$/i;

export function isHlsType(type: string | null | undefined): boolean {
  return HLS_TYPE.test((type ?? "").split(";")[0].trim());
}

export function isHlsUrl(url: string): boolean {
  try { return new URL(url).pathname.toLowerCase().endsWith(".m3u8"); } catch { return false; }
}

let publicCheck: (url: string) => Promise<boolean> = publicUrl;

export function setHlsPublicCheckForTest(f: ((url: string) => Promise<boolean>) | null): void {
  publicCheck = f ?? publicUrl;
}

const streamTypes = new Map<string, string | null>();

export function noteStreamType(url: string, mime?: unknown): void {
  streamTypes.delete(url);
  streamTypes.set(url, typeof mime === "string" && mime ? mime : null);
  if (streamTypes.size > 256) streamTypes.delete(streamTypes.keys().next().value as string);
}

export async function isHlsSource(url: string, isPublic: (u: string) => Promise<boolean> = publicCheck): Promise<boolean> {
  const known = streamTypes.get(url);
  if (known !== undefined && isHlsType(known)) return true;
  if (isHlsUrl(url)) return true;
  if (known !== null) return false;
  try {
    const { res } = await fetchPublic(url, isPublic, AbortSignal.timeout(10_000));
    await res.body?.cancel().catch(() => {});
    const type = res.headers.get("content-type");
    if (res.ok) streamTypes.set(url, type ?? "");
    return res.ok && isHlsType(type);
  } catch { return false; }
}

export interface Segment {
  uri: string;
  tags: string[];
  dur: number;
  seq: number;
  key?: string;
  map?: string;
}
export interface Media { kind: "media"; header: string[]; segments: Segment[]; ended: boolean }

const attrs = (line: string) => {
  const out: Record<string, string> = {};
  for (const m of line.slice(line.indexOf(":") + 1).matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g))
    out[m[1]] = m[2].replace(/^"|"$/g, "");
  return out;
};
const withUri = (line: string, uri: string) => line.replace(/URI="[^"]*"/, `URI="${uri}"`);
const VIDEO = /\b(avc|hvc|hev|vp0?9|vp8|av01|dvh|mp4v)/i;

export function parsePlaylist(text: string, base: string): Media | { kind: "master"; variant: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines[0] !== "#EXTM3U") throw new Error("not an HLS playlist");
  const abs = (u: string) => new URL(u, base).href;

  if (lines.some((l) => l.startsWith("#EXT-X-STREAM-INF"))) {
    const audio = lines.filter((l) => l.startsWith("#EXT-X-MEDIA:")).map(attrs).filter((a) => a.TYPE === "AUDIO" && a.URI);
    const rendition = audio.find((a) => a.DEFAULT === "YES") ?? audio[0];
    if (rendition) return { kind: "master", variant: abs(rendition.URI) };
    const variants: { uri: string; bw: number; video: boolean }[] = [];
    lines.forEach((l, i) => {
      const next = lines[i + 1];
      if (!l.startsWith("#EXT-X-STREAM-INF") || !next || next.startsWith("#")) return;
      const a = attrs(l);
      variants.push({ uri: abs(next), bw: Number(a.BANDWIDTH) || Infinity, video: !a.CODECS || VIDEO.test(a.CODECS) });
    });
    const pool = variants.some((v) => !v.video) ? variants.filter((v) => !v.video) : variants;
    const pick = pool.reduce<typeof pool[number] | undefined>((b, v) => (!b || v.bw < b.bw ? v : b), undefined);
    if (!pick) throw new Error("HLS master playlist with no variants");
    return { kind: "master", variant: pick.uri };
  }

  const m: Media = { kind: "media", header: [], segments: [], ended: false };
  let seq = 0, key: string | undefined, map: string | undefined, tags: string[] = [], dur = 0;
  const rangeEnd = new Map<string, number>();
  let range: [number, number | undefined] | undefined;
  for (const l of lines.slice(1)) {
    if (/^#EXT-X-(VERSION|TARGETDURATION|INDEPENDENT-SEGMENTS)\b/.test(l)) m.header.push(l);
    else if (l.startsWith("#EXT-X-MEDIA-SEQUENCE:")) seq = parseInt(l.slice(22), 10) || 0;
    else if (l === "#EXT-X-ENDLIST") m.ended = true;
    else if (l.startsWith("#EXT-X-KEY:")) {
      const a = attrs(l);
      if (a.METHOD === "NONE") key = undefined;
      else if (a.KEYFORMAT && a.KEYFORMAT !== "identity") throw new Error("DRM-protected HLS");
      else key = a.URI ? withUri(l, abs(a.URI)) : l;
    } else if (l.startsWith("#EXT-X-MAP:")) {
      const a = attrs(l);
      map = a.URI ? withUri(l, abs(a.URI)) : undefined;
    } else if (l.startsWith("#EXTINF:")) { tags.push(l); dur = parseFloat(l.slice(8)) || 0; }
    else if (l.startsWith("#EXT-X-BYTERANGE:")) {
      const [n, o] = l.slice(17).split("@");
      range = [Number(n), o === undefined ? undefined : Number(o)];
    } else if (l === "#EXT-X-DISCONTINUITY") tags.push(l);
    else if (!l.startsWith("#")) {
      const uri = abs(l);
      if (range) {
        const at = range[1] ?? rangeEnd.get(uri) ?? 0;
        tags.push(`#EXT-X-BYTERANGE:${range[0]}@${at}`);
        rangeEnd.set(uri, at + range[0]);
        range = undefined;
      }
      m.segments.push({ uri, tags, dur, seq: seq++, key, map });
      tags = []; dur = 0;
    }
  }
  if (!m.segments.length) throw new Error("HLS playlist with no segments");
  return m;
}

export function edgeSlices(m: Media, headSecs: number, tailSecs: number): { head: [number, number]; tail: [number, number] } {
  const n = m.segments.length;
  let h = 0, t = 0;
  for (let s = 0; h < n && s < headSecs; s += m.segments[h].dur, h++);
  for (let s = 0; t < n && s < tailSecs; s += m.segments[n - 1 - t].dur, t++);
  return { head: [0, h], tail: [n - t, n] };
}

export function renderSlice(m: Media, from: number, to: number, link: (abs: string) => string): string {
  const segs = m.segments.slice(from, to);
  const out = ["#EXTM3U", ...m.header, `#EXT-X-MEDIA-SEQUENCE:${segs[0]?.seq ?? 0}`, "#EXT-X-PLAYLIST-TYPE:VOD"];
  const relink = (line: string) => line.replace(/URI="([^"]*)"/, (_, u) => `URI="${link(u)}"`);
  let key: string | undefined, map: string | undefined;
  for (const s of segs) {
    if (s.key !== key) out.push(s.key ? relink(s.key) : "#EXT-X-KEY:METHOD=NONE");
    if (s.map !== map && s.map) out.push(relink(s.map));
    key = s.key; map = s.map;
    out.push(...s.tags, link(s.uri));
  }
  out.push("#EXT-X-ENDLIST");
  return out.join("\n");
}

const LIMITS = { totalMs: 30_000, bytes: 64 * 1024 * 1024, playlistBytes: 4 * 1024 * 1024 };

interface Scan {
  playlists: Map<string, string>;
  parts: string[];
  isPublic: (u: string) => Promise<boolean>;
  signal: AbortSignal;
  bytes: number;
  error?: string;
}
const scans = new Map<string, Scan>();
const upstream = (s: Pick<Scan, "isPublic" | "signal">): Fetcher => (u, headers) => fetchPublic(u, s.isPublic, s.signal, headers);

export interface HlsScan {
  head: string;
  tail?: string;
  error(): string | undefined;
  close(): void;
}

const why = (e: unknown) => {
  const err = e as { message?: string; cause?: { code?: string }; name?: string };
  if (err?.name === "TimeoutError") return "HLS fetch timed out";
  const msg = String(err?.message ?? e).split("\n")[0];
  return err?.cause?.code ? `${msg} (${err.cause.code})` : msg;
};

export type Fetcher = (url: string, headers?: Record<string, string>) => Promise<{ res: Response; url: string }>;

export async function fetchPart(get: Fetcher, uri: string, range?: string): Promise<{ res: Response; url: string }> {
  const got = await get(uri, range ? { Range: range } : undefined);
  if (!got.res.ok) { await got.res.body?.cancel().catch(() => {}); throw new Error(`HTTP ${got.res.status}`); }
  return got;
}

async function getText(url: string, get: Fetcher): Promise<{ text: string; url: string }> {
  const { res, url: final } = await fetchPart(get, url);
  const len = Number(res.headers.get("content-length"));
  if (len > LIMITS.playlistBytes) { await res.body?.cancel().catch(() => {}); throw new Error("HLS playlist too large"); }
  const b = Buffer.from(await res.arrayBuffer());
  if (b.byteLength > LIMITS.playlistBytes) throw new Error("HLS playlist too large");
  return { text: b.toString("utf8"), url: final };
}

export async function readMedia(url: string, get: Fetcher): Promise<Media> {
  let got = await getText(url, get);
  let parsed = parsePlaylist(got.text, got.url);
  if (parsed.kind === "master") {
    got = await getText(parsed.variant, get);
    parsed = parsePlaylist(got.text, got.url);
    if (parsed.kind === "master") throw new Error("nested HLS master playlists");
  }
  return parsed;
}

export function partRange(tags: string[] | string): string | undefined {
  const m = typeof tags === "string"
    ? /BYTERANGE="(\d+)(?:@(\d+))?"/.exec(tags)
    : tags.map((t) => /^#EXT-X-BYTERANGE:(\d+)@(\d+)$/.exec(t)).find(Boolean);
  if (!m) return undefined;
  const n = Number(m[1]), at = Number(m[2] ?? 0);
  return n > 0 ? `bytes=${at}-${at + n - 1}` : undefined;
}

export function mapUri(map: string): string | undefined {
  return attrs(map).URI || undefined;
}

export async function openHls(url: string, headSecs: number, tailSecs: number,
                              isPublic: (u: string) => Promise<boolean> = publicCheck): Promise<HlsScan> {
  const s: Scan = { playlists: new Map(), parts: [], isPublic, signal: AbortSignal.timeout(LIMITS.totalMs), bytes: 0 };
  const media = await readMedia(url, upstream(s));
  const id = randomUUID();
  const base = `${await relayOrigin()}/h/${id}/`;
  const index = new Map<string, number>();
  const link = (u: string) => {
    let n = index.get(u);
    if (n === undefined) { n = s.parts.push(u) - 1; index.set(u, n); }
    const ext = /\.[a-z0-9]{1,5}$/i.exec(new URL(u).pathname)?.[0] ?? "";
    return `${base}${n}${ext}`;
  };
  const edges = edgeSlices(media, headSecs, tailSecs);
  s.playlists.set("head.m3u8", renderSlice(media, ...edges.head, link));
  if (media.ended) s.playlists.set("tail.m3u8", renderSlice(media, ...edges.tail, link));
  scans.set(id, s);
  return {
    head: `${base}head.m3u8`,
    tail: media.ended ? `${base}tail.m3u8` : undefined,
    error: () => s.error,
    close: () => { scans.delete(id); },
  };
}

relayRoute("h", async (rest, req, res) => {
  const [id, name = ""] = rest.split("/");
  const s = scans.get(id);
  const text = s?.playlists.get(name);
  if (text !== undefined) {
    res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "content-length": Buffer.byteLength(text) });
    res.end(text);
    return;
  }
  const n = /^(\d+)/.exec(name)?.[1];
  const target = s && n !== undefined ? s.parts[Number(n)] : undefined;
  if (!s || !target) { res.writeHead(404); res.end(); return; }
  const fail = (reason: string, status = 502) => {
    s.error ??= reason;
    if (!res.headersSent) { res.writeHead(status); res.end(); } else res.destroy();
  };
  try {
    const { res: up } = await fetchPart(upstream(s), target, req.headers.range);
    const head: http.OutgoingHttpHeaders = {};
    for (const h of ["content-type", "content-length", "content-range"]) {
      const v = up.headers.get(h);
      if (v) head[h] = v;
    }
    res.writeHead(up.status, head);
    if (!up.body) { res.end(); return; }
    for await (const chunk of up.body as unknown as AsyncIterable<Uint8Array>) {
      s.bytes += chunk.byteLength;
      if (s.bytes > LIMITS.bytes) return fail("HLS segments too large");
      if (!res.write(chunk)) await new Promise<void>((r) => { res.once("drain", r); res.once("close", r); });
      if (res.destroyed) return;
    }
    res.end();
  } catch (e) {
    if (!res.destroyed) fail(why(e));
  }
});
