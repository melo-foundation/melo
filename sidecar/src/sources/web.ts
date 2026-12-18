import { createHash, randomBytes } from "crypto";
import { closeSync, existsSync, ftruncateSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "url";
import type { BuiltinSource } from "../plugins/manager";
import type { ReadTags } from "../file-tags";
import { fetchPublic, publicUrl } from "../songs/urls";
import { entriesOf, folderRows, count, type EntryState } from "./folder";
import { arrivesLive, icyHead, liveMark, looksLive } from "../live-stream";
import { LIST_EXT, LIST_TYPE, parseList } from "./radio-list";
import { AUDIO_EXT, AUDIO_TYPE, fileOn, fileTitle, fileUrl, MAX_TRACKS, parsePage, robotsAllows, robotsRules, sameSite,
         wikiFile, type Page, type PageTrack } from "./web-page";

const MAX_PAGE = 4 * 1024 * 1024;
const MAX_ROBOTS = 512 * 1024;
const MAX_PICTURE = 2 * 1024 * 1024;
const FETCH_MS = 20000;
const FRESH_MS = 2 * 60_000;
const ROBOTS_MS = 60 * 60_000;
const HEAD_BYTES = 64 * 1024, TAIL_BYTES = 32 * 1024;
const SPARSE_MAX = 64 * 1024 * 1024;
const API_BATCH = 50, API_FILES = 1000;
const LIST_PAGE = 500;
const MAX_LIST = 256 * 1024, STATION_SNIFF = 4096, STATION_PICTURE_MS = 5000;

export interface WebOptions {
  userAgent: string;
  dataDir: () => string;
  readTags: (file: string) => Promise<ReadTags>;
  isPublic?: (url: string) => Promise<boolean>;
}

export interface WebRow { id: string; source: "web"; title: string; channel: string; artists: string[]; album?: string;
                          duration: number; thumbnail: string; pageUrl: string; live?: true }

interface Read { key: string; address: string; site: string; title: string; tracks: PageTrack[]; picture: string; song?: WebRow }

export interface PastedPage { address: string; site: string; title: string; picture: string; rows: WebRow[] }

const str = (v: unknown) => typeof v === "string" ? v.trim() : "";
const headerText = (v: string | null) => {
  const s = (v ?? "").trim();
  const u = Buffer.from(s, "latin1").toString("utf8");
  return u.includes("\uFFFD") ? s : u.trim();
};
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
export const idOf = (url: string) => `web:${createHash("sha1").update(url).digest("hex").slice(0, 24)}`;
const tagId = (kind: string, ...parts: string[]) => kind + createHash("sha1").update(parts.join("\0")).digest("hex").slice(0, 20);

export function pastedLine(error: string): string {
  if (/does not allow melo|HTTP (401|403|429)\b/.test(error)) return "This site does not allow melo to read the page.";
  if (/did not answer/.test(error)) return "The site did not answer.";
  return "No music found on this page.";
}

export function httpAddress(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  return u.protocol === "http:" || u.protocol === "https:" ? u : null;
}

async function readCapped(res: Response, cap: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      n += value.byteLength;
      if (n >= cap) break;
    }
  } catch { }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).subarray(0, cap);
}

export function makeWebSource(o: WebOptions): BuiltinSource & {
  audioLink(raw: string, o?: { stations?: boolean }): Promise<WebRow | null>;
  pasted(raw: string): Promise<{ song: WebRow } | { page: PastedPage }>;
  hasPage(s: Record<string, unknown> | null, address: string): boolean;
  refresh(): void;
} {
  const isPublic = o.isPublic ?? publicUrl;
  const reads = new Map<string, { at: number; p: Promise<Read> }>();
  const robots = new Map<string, { at: number; rules: ReturnType<typeof robotsRules> | null }>();
  let index: Record<string, string> | null = null;
  const indexFile = () => join(o.dataDir(), "tracks.json");
  const known = (): Record<string, string> => {
    if (index) return index;
    try { index = JSON.parse(readFileSync(indexFile(), "utf8")) as Record<string, string>; }
    catch { index = {}; }
    if (!index || typeof index !== "object") index = {};
    return index;
  };
  const remember = (urls: string[]) => {
    const ix = known();
    let changed = false;
    for (const u of urls) { const id = idOf(u); if (ix[id] !== u) { ix[id] = u; changed = true; } }
    if (!changed) return;
    try { mkdirSync(o.dataDir(), { recursive: true }); writeFileSync(indexFile(), JSON.stringify(ix)); }
    catch { }
  };

  const get = async (url: string, accept: string, extra: Record<string, string> = {}) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), FETCH_MS);
    try {
      return { ...(await fetchPublic(url, isPublic, ac.signal, { "User-Agent": o.userAgent, Accept: accept, ...extra })), ac, timer };
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  };

  async function allowed(u: URL): Promise<boolean> {
    let r = robots.get(u.origin);
    if (!r || Date.now() - r.at > ROBOTS_MS) {
      let rules: ReturnType<typeof robotsRules> | null = [];
      try {
        const g = await get(`${u.origin}/robots.txt`, "text/plain");
        try {
          if (g.res.status >= 500) rules = null;
          else if (g.res.ok) rules = robotsRules((await readCapped(g.res, MAX_ROBOTS)).toString("utf8"), "melo");
        } finally { clearTimeout(g.timer); g.ac.abort(); }
      } catch { rules = []; }
      r = { at: Date.now(), rules };
      robots.set(u.origin, r);
    }
    return r.rules !== null && robotsAllows(r.rules, u.pathname + u.search);
  }

  async function wikiUrls(api: string, names: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const a = httpAddress(api);
    if (!a || !(await allowed(a))) return out;
    for (let i = 0; i < Math.min(names.length, API_FILES); i += API_BATCH) {
      const q = new URL(api);
      q.search = new URLSearchParams({ action: "query", format: "json", formatversion: "2", prop: "imageinfo", iiprop: "url",
                                       titles: names.slice(i, i + API_BATCH).map((n) => `File:${n}`).join("|") }).toString();
      try {
        const g = await get(q.href, "application/json");
        try {
          const j = JSON.parse((await readCapped(g.res, MAX_PAGE)).toString("utf8"));
          for (const p of j?.query?.pages ?? []) {
            const url = p?.imageinfo?.[0]?.url, title = str(p?.title).replace(/^[^:]+:/, "").replace(/ /g, "_");
            if (typeof url === "string" && title) out.set(title, url);
          }
        } finally { clearTimeout(g.timer); g.ac.abort(); }
      } catch { break; }
    }
    return out;
  }

  async function fetchPage(address: string): Promise<{ url: string; page: Page } | { url: string; audio: WebRow }> {
    const u = httpAddress(address);
    if (!u) throw new Error("Enter the page's address.");
    const mayRead = allowed(u);
    mayRead.catch(() => {});
    let g;
    try { g = await get(u.href, "text/html,application/xhtml+xml"); }
    catch (e) {
      if (/refused a local or private/.test(String((e as Error).message))) throw new Error("No music found on this page.");
      throw new Error("Web page: the site did not answer");
    }
    let body: Buffer, type: string;
    try {
      if (!g.res.ok) throw new Error(await mayRead ? `Web page: HTTP ${g.res.status}` : "This site does not allow melo to read the page.");
      type = g.res.headers.get("content-type") ?? "";
      const station = await stationFrom(g);
      if (station) return { url: g.url, audio: station };
      if (LIST_TYPE.test(type.split(";")[0].trim())) {
        const row = await listLink(g.url, (await readCapped(g.res, MAX_LIST)).toString("utf8"));
        if (!row) throw new Error("No music found on this page.");
        return { url: g.url, audio: row };
      }
      if (AUDIO_TYPE.test(type)) {
        const row = await audioLink(g.url);
        if (!row) throw new Error("No music found on this page.");
        return { url: g.url, audio: row };
      }
      if (!(await mayRead)) throw new Error("This site does not allow melo to read the page.");
      body = await readCapped(g.res, MAX_PAGE);
    } finally { clearTimeout(g.timer); g.ac.abort(); }
    if (!/html|xml/i.test(type) && !/^\s*</.test(body.subarray(0, 512).toString("utf8")))
      throw new Error("No music found on this page.");
    return { url: g.url, page: await parsePage(body.toString("utf8"), g.url) };
  }

  async function tracksOf(page: Page, url: string): Promise<PageTrack[]> {
    let tracks = page.tracks;
    if (page.files.length && page.api) {
      const urls = await wikiUrls(page.api, page.files.map((f) => f.name));
      tracks = tracks.concat(page.files.flatMap((f) => {
        const at = urls.get(f.name);
        return at && sameSite(at, url) ? [{ url: at, title: f.title }] : [];
      }));
    } else if (page.files.length && page.upload) {
      tracks = tracks.concat(page.files.map((f) => ({ url: fileUrl(page.upload!, f.name), title: f.title })));
    }
    return tracks.slice(0, MAX_TRACKS);
  }

  const pictures = new Map<string, Promise<string>>();
  const sniffPicture = (b: Buffer): string => {
    const s = b.subarray(0, 12).toString("latin1");
    if (s.startsWith("\x89PNG")) return "png";
    if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
    if (s.startsWith("GIF8")) return "gif";
    if (s.startsWith("RIFF") && s.slice(8, 12) === "WEBP") return "webp";
    if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return "ico";
    return /^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(b.subarray(0, 512).toString("utf8")) ? "svg" : "";
  };
  const savePicture = (url: string, pageUrl: string): Promise<string> => {
    let p = pictures.get(url);
    if (!p) pictures.set(url, p = (async () => {
      const u = httpAddress(url);
      if (!u || !sameSite(u.href, pageUrl) || !(await allowed(u))) return "";
      const dir = join(o.dataDir(), "pictures"), stem = createHash("sha1").update(u.href).digest("hex").slice(0, 24);
      for (const ext of ["png", "jpg", "gif", "webp", "ico", "svg"]) {
        const f = join(dir, `${stem}.${ext}`);
        if (existsSync(f)) return pathToFileURL(f).href;
      }
      let g;
      try { g = await get(u.href, "image/*"); } catch { return ""; }
      let body: Buffer;
      try {
        if (!g.res.ok || /^(text\/html|audio\/)/i.test(g.res.headers.get("content-type") ?? "")) return "";
        body = await readCapped(g.res, MAX_PICTURE + 1);
      } finally { clearTimeout(g.timer); g.ac.abort(); }
      const ext = body.length <= MAX_PICTURE ? sniffPicture(body) : "";
      if (!ext) return "";
      try { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${stem}.${ext}`), body); }
      catch { return ""; }
      return pathToFileURL(join(dir, `${stem}.${ext}`)).href;
    })().catch(() => ""));
    return p;
  };
  async function pictureOf(page: Page, pageUrl: string): Promise<string> {
    let ico = "";
    try { ico = new URL("/favicon.ico", pageUrl).href; } catch { }
    for (const c of [...new Set([page.image ?? "", ...page.icons, ico])].filter(Boolean)) {
      const f = await savePicture(c, pageUrl);
      if (f) return f;
    }
    return "";
  }

  const stationPictures = new Map<string, Promise<string>>();
  const stations = new Set<string>();
  const stationPicture = (site: string): Promise<string> => {
    const u = httpAddress(site);
    if (!u) return Promise.resolve("");
    let p = stationPictures.get(u.origin);
    if (!p) stationPictures.set(u.origin, p = (async () => {
      try {
        const f = await fetchPage(u.href);
        return "page" in f ? await pictureOf(f.page, f.url) : "";
      } catch { return ""; }
    })());
    return Promise.race([p, new Promise<string>((r) => setTimeout(() => r(""), STATION_PICTURE_MS).unref?.())]);
  };

  async function stationRow(url: string, h: { get(k: string): string | null }, o: { id?: string; listTitle?: string } = {}): Promise<WebRow> {
    const site = headerText(h.get("icy-url"));
    const siteName = hostOf(site) || hostOf(url);
    const title = headerText(h.get("icy-name")) || str(o.listTitle) || hostOf(url);
    const picture = site ? await stationPicture(site) : "";
    if (!o.id) remember([url]);
    stations.add(o.id ?? idOf(url));
    return { id: o.id ?? idOf(url), source: "web", title, channel: siteName, artists: siteName ? [siteName] : [], duration: 0,
             thumbnail: picture, pageUrl: url, live: true };
  }

  async function stationFrom(g: { res: Response; url: string }, o: { id?: string; listTitle?: string } = {}): Promise<WebRow | null> {
    const mark = liveMark(g.res.status, g.res.headers);
    if (mark === "file") return null;
    const type = g.res.headers.get("content-type") ?? "";
    if (mark === "live" && !AUDIO_TYPE.test(type)) {
      const head = await readCapped(g.res, STATION_SNIFF);
      if (!sniff(head)) return null;
    } else if (mark === "unknown") {
      const reader = g.res.body?.getReader();
      if (!reader) return null;
      try { if (!(await arrivesLive(reader))) return null; }
      finally { await reader.cancel().catch(() => {}); }
    }
    return stationRow(g.url, g.res.headers, o);
  }

  async function plainStation(url: string, o: { id?: string; listTitle?: string } = {}): Promise<WebRow | null> {
    let g;
    try { g = await get(url, "audio/*,*/*;q=0.5"); }
    catch (e) {
      if (!/HPE_INVALID_CONSTANT|HPE_INVALID_VERSION/.test(String((e as { cause?: { code?: string } })?.cause?.code ?? ""))) return null;
      const h = await icyHead(url);
      return h && looksLive(h.status, h.headers) ? stationRow(url, h.headers, o) : null;
    }
    try { return await stationFrom(g, o); }
    finally { clearTimeout(g.timer); g.ac.abort(); }
  }

  async function listLink(address: string, text?: string): Promise<WebRow | null> {
    if (text === undefined) {
      let g;
      try { g = await get(address, "audio/x-scpls,audio/x-mpegurl,application/vnd.apple.mpegurl,application/xspf+xml,*/*;q=0.5"); }
      catch { throw new Error("Web page: the site did not answer"); }
      try {
        if (!g.res.ok) throw new Error(`Web page: HTTP ${g.res.status}`);
        const st = await stationFrom(g);
        if (st) return st;
        text = (await readCapped(g.res, MAX_LIST)).toString("utf8");
        address = g.url;
      } finally { clearTimeout(g.timer); g.ac.abort(); }
    }
    const list = parseList(text, address);
    if (!list) return null;
    const id = idOf(address);
    if (list.kind === "hls") {
      let live = list.live;
      if (list.variants.length) live = (await hlsLive(list.variants[0])) ?? false;
      remember([address]);
      const host = hostOf(address);
      return { id, source: "web", title: host, channel: host, artists: host ? [host] : [], duration: 0, thumbnail: "",
               pageUrl: address, ...(live ? { live: true as const } : {}) };
    }
    for (const e of list.entries) {
      const row = await plainStation(e.url, { id, listTitle: e.title || list.title });
      if (row) { remember([address]); return { ...row, pageUrl: address }; }
      const song = await audioLink(e.url);
      if (song) return song;
    }
    throw new Error("Web page: the site did not answer");
  }

  async function hlsLive(url: string): Promise<boolean | null> {
    let g;
    try { g = await get(url, "application/vnd.apple.mpegurl,*/*;q=0.5"); } catch { return null; }
    try {
      if (!g.res.ok) return null;
      const l = parseList((await readCapped(g.res, MAX_LIST)).toString("utf8"), g.url);
      return l?.kind === "hls" ? l.live : null;
    } finally { clearTimeout(g.timer); g.ac.abort(); }
  }

  async function listStream(address: string): Promise<{ url: string; live?: true; mime?: string }> {
    let g;
    try { g = await get(address, "audio/x-scpls,audio/x-mpegurl,application/vnd.apple.mpegurl,application/xspf+xml,*/*;q=0.5"); }
    catch { throw new Error("Web page: the station did not answer"); }
    let text: string;
    try {
      if (!g.res.ok) throw new Error(`Web page: the station's list answered HTTP ${g.res.status}`);
      if (liveMark(g.res.status, g.res.headers) === "live") return { url: g.url, live: true };
      text = (await readCapped(g.res, MAX_LIST)).toString("utf8");
    } finally { clearTimeout(g.timer); g.ac.abort(); }
    const list = parseList(text, g.url);
    if (!list) throw new Error("Web page: the station's list names no stream");
    if (list.kind === "hls") {
      const live = list.variants.length ? await hlsLive(list.variants[0]) : list.live;
      return { url: g.url, mime: "application/vnd.apple.mpegurl", ...(live ? { live: true as const } : {}) };
    }
    for (const e of list.entries) {
      let s;
      try { s = await get(e.url, "audio/*,*/*;q=0.5"); } catch { continue; }
      try {
        if (s.res.ok) return { url: s.url, ...(looksLive(s.res.status, s.res.headers) ? { live: true as const } : {}) };
      } finally { clearTimeout(s.timer); s.ac.abort(); }
    }
    throw new Error("Web page: the station did not answer");
  }

  async function readPage(address: string, key: string): Promise<Read> {
    const f = await fetchPage(address);
    if ("audio" in f) {
      const row = f.audio;
      return { key, address, site: row.artists[0] ?? new URL(f.url).hostname, title: row.album ?? "",
               tracks: [{ url: f.url, title: row.title }], picture: "", song: row };
    }
    const tracks = await tracksOf(f.page, f.url);
    if (!tracks.length) throw new Error("No music found on this page.");
    remember(tracks.map((t) => t.url));
    return { key, address, site: f.page.site, title: f.page.title, tracks, picture: await pictureOf(f.page, f.url) };
  }

  async function wikiSong(address: string, name: string): Promise<WebRow> {
    const f = await fetchPage(address);
    if ("audio" in f) return f.audio;
    const page = f.page;
    let url = fileOn({ ...page, tracks: await tracksOf(page, f.url) }, name);
    if (!url && page.api) url = (await wikiUrls(page.api, [name])).get(name) ?? null;
    if (!url && page.upload) url = fileUrl(page.upload, name);
    const row = url && sameSite(url, f.url) ? await audioLink(url) : null;
    if (!row) throw new Error("No music found on this page.");
    const picture = await pictureOf(page, f.url);
    return { ...row, ...(row.artists.length ? {} : { channel: page.site, artists: page.site ? [page.site] : [] }),
             ...(picture ? { thumbnail: picture } : {}) };
  }

  async function pasted(raw: string): Promise<{ song: WebRow } | { page: PastedPage }> {
    const u = httpAddress(raw);
    if (!u) throw new Error("No music found on this page.");
    if (LIST_EXT.test(u.pathname)) {
      const r = await listLink(u.href);
      if (r) return { song: r };
      throw new Error("No music found on this page.");
    }
    if (AUDIO_EXT.test(u.pathname)) {
      const r = await audioLink(u.href, { stations: true });
      if (r) return { song: r };
    }
    const name = wikiFile(u);
    if (name) return { song: await wikiSong(u.href, name) };
    const p = await read({ address: u.href });
    if (p.song) return { song: p.song };
    return { page: { address: u.href, site: p.site, title: p.title, picture: p.picture, rows: rows([p]) } };
  }

  const read = (e: Record<string, unknown>): Promise<Read> => {
    const address = str(e.address), key = str(e.key) || address;
    const had = reads.get(address);
    if (had && Date.now() - had.at < FRESH_MS) return had.p;
    const p = readPage(address, key);
    reads.set(address, { at: Date.now(), p });
    p.catch(() => { if (reads.get(address)?.p === p) reads.delete(address); });
    return p;
  };
  const readAll = async (s: Record<string, unknown>) => {
    const pages: Read[] = [], failed: EntryState[] = [];
    for (const e of entriesOf(s, "pages")) {
      try { pages.push(await read(e)); } catch (err) { failed.push({ key: str(e.key), error: (err as Error).message }); }
    }
    return { pages, failed };
  };

  const rowOf = (p: Read, t: PageTrack): WebRow => ({
    id: idOf(t.url), source: "web", title: t.title, channel: p.site, artists: p.site ? [p.site] : [],
    ...(p.title ? { album: p.title } : {}), duration: 0, thumbnail: p.picture, pageUrl: t.url,
  });
  const rows = (pages: Read[]) => {
    const seen = new Set<string>(), out: WebRow[] = [];
    for (const p of pages) for (const t of p.tracks) {
      const r = rowOf(p, t);
      if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
    }
    return out;
  };
  const offsetOf = (c: string | undefined) => { const n = Number(c); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
  const paged = <T>(list: T[], c: string | undefined, key: string) => {
    const at = offsetOf(c), next = at + LIST_PAGE;
    return { [key]: list.slice(at, next), total: list.length, ...(next < list.length ? { continuation: String(next) } : {}) };
  };

  async function audioLink(raw: string, opt: { stations?: boolean } = {}): Promise<WebRow | null> {
    const u = httpAddress(raw);
    if (!u) return null;
    let g;
    try { g = await get(u.href, "audio/*,*/*;q=0.5", { Range: `bytes=0-${HEAD_BYTES - 1}` }); }
    catch { return opt.stations ? plainStation(u.href) : null; }
    if (!g.res.ok) {
      clearTimeout(g.timer); g.ac.abort();
      return opt.stations && g.res.status >= 400 && g.res.status < 500 ? plainStation(u.href) : null;
    }
    let head: Buffer, total = 0, type = "", tailRead: Promise<Buffer | null> = Promise.resolve(null);
    try {
      if (looksLive(g.res.status, g.res.headers)) return opt.stations ? await stationFrom(g) : null;
      type = g.res.headers.get("content-type") ?? "";
      const range = /\/(\d+)\s*$/.exec(g.res.headers.get("content-range") ?? "");
      total = range ? Number(range[1]) : g.res.status === 200 ? Number(g.res.headers.get("content-length")) || 0 : 0;
      if (g.res.status === 206 && total > HEAD_BYTES && total <= SPARSE_MAX && (AUDIO_TYPE.test(type) || AUDIO_EXT.test(u.pathname)))
        tailRead = get(g.url, "*/*", { Range: `bytes=${Math.max(HEAD_BYTES, total - TAIL_BYTES)}-${total - 1}` }).then(async (t) => {
          try { return t.res.status === 206 ? await readCapped(t.res, TAIL_BYTES) : null; }
          finally { clearTimeout(t.timer); t.ac.abort(); }
        }, () => null);
      head = await readCapped(g.res, HEAD_BYTES);
    } finally { clearTimeout(g.timer); g.ac.abort(); }
    const html = /^\s*</.test(head.subarray(0, 256).toString("latin1"));
    if (!AUDIO_TYPE.test(type) && (html || !(AUDIO_EXT.test(u.pathname) || sniff(head)))) { void tailRead; return null; }
    const got = await tailRead;
    const tail = got && got.length && head.length >= HEAD_BYTES ? got : null;
    let tags: ReadTags = {};
    const dir = join(tmpdir(), `melo-web-${randomBytes(6).toString("hex")}`);
    try {
      mkdirSync(dir, { recursive: true });
      const ext = (/\.[a-z0-9]{2,5}$/i.exec(u.pathname)?.[0] ?? ".audio").toLowerCase();
      const file = join(dir, `head${ext}`);
      const fd = openSync(file, "w");
      try {
        writeSync(fd, head, 0, head.length, 0);
        if (tail) { ftruncateSync(fd, total); writeSync(fd, tail, 0, tail.length, total - tail.length); }
      } finally { closeSync(fd); }
      tags = await o.readTags(file).catch(() => ({}));
    } catch { }
    finally { rmSync(dir, { recursive: true, force: true }); }
    const url = g.url;
    remember([url]);
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || u.hostname);
    const title = str(tags.title) || fileTitle(name) || u.hostname;
    const artist = str(tags.artist);
    const duration = tags.duration && (tail || total <= head.length) ? tags.duration : 0;
    return { id: idOf(url), source: "web", title, channel: artist, artists: artist ? [artist] : [],
             ...(str(tags.album) ? { album: str(tags.album) } : {}), duration, thumbnail: "", pageUrl: url };
  }

  return {
    id: "web", name: "Web page", kind: "page", roles: ["stream", "catalogue", "library"], download: true,
    settings: folderRows("pages", "Pages", "Add page", [
      { key: "address", type: "text", label: "Address", placeholder: "https://example.com/music" }]),
    check: async (s) => {
      const list = entriesOf(s, "pages");
      if (!list.length) throw new Error("Enter the page's address.");
      const { pages, failed } = await readAll(s);
      const entries: EntryState[] = list.map((e) => {
        const p = pages.find((x) => x.key === (str(e.key) || str(e.address)));
        return p ? { key: str(e.key), value: count(p.tracks.length) } : failed.find((f) => f.key === str(e.key)) ?? { key: str(e.key) };
      });
      if (!pages.length) throw Object.assign(new Error(failed[0]?.error ?? "No music found on this page."), { entries });
      const n = pages.reduce((t, p) => t + p.tracks.length, 0);
      return { ok: true, account: pages.length === 1 ? `${pages[0].title} · ${count(n)}` : count(n), entries } as { ok: true; account: string };
    },
    search: async (q, s) => {
      const query = q.trim();
      if (httpAddress(query)) return { tracks: [] };
      const needle = query.toLowerCase();
      const all = rows((await readAll(s)).pages);
      return { tracks: all.filter((t) => !needle || t.title.toLowerCase().includes(needle)).slice(0, 200) };
    },
    list: async (s, l) => paged(rows((await readAll(s)).pages), l.continuation, "tracks"),
    browse: async (s, b) => {
      const pages = (await readAll(s)).pages;
      if (b.album) return paged(rows(pages.filter((p) => tagId("al:", p.site, p.key) === b.album)), b.continuation, "tracks");
      const byTitle = (a: { title: string }, c: { title: string }) => a.title.localeCompare(c.title);
      if (b.artist) {
        const albums = pages.filter((p) => tagId("ar:", p.site) === b.artist)
          .map((p) => ({ id: tagId("al:", p.site, p.key), title: p.title || p.address }));
        return paged(albums.sort(byTitle), b.continuation, "albums");
      }
      const artists = new Map<string, { id: string; title: string }>();
      for (const p of pages) artists.set(p.site, { id: tagId("ar:", p.site), title: p.site || "No artist" });
      return paged([...artists.values()].sort(byTitle), b.continuation, "artists");
    },
    resolveStream: async (id, s) => {
      let url = known()[id];
      if (!url) {
        const hit = rows((await readAll(s)).pages).find((r) => r.id === id);
        url = hit?.pageUrl ?? "";
      }
      if (!url) throw new Error("Web page: the song is no longer on its page");
      if (LIST_EXT.test(httpAddress(url)?.pathname ?? "")) return listStream(url);
      return stations.has(id) ? { url, live: true } : { url };
    },
    roots: () => [],
    audioLink,
    pasted,
    hasPage: (s, address) => entriesOf(s, "pages").some((e) => samePage(str(e.address), address)),
    refresh: () => { reads.clear(); pictures.clear(); stationPictures.clear(); },
  };
}

function samePage(a: string, b: string): boolean {
  const k = (x: string) => { const u = httpAddress(x); if (!u) return ""; u.hash = ""; return `${u.host}${u.pathname.replace(/\/+$/, "")}${u.search}`; };
  return !!k(a) && k(a) === k(b);
}

function sniff(b: Buffer): boolean {
  if (b.length < 12) return false;
  const s4 = b.subarray(0, 4).toString("latin1");
  if (s4 === "ID3\u0003" || s4.startsWith("ID3") || s4 === "OggS" || s4 === "fLaC") return true;
  if (s4 === "RIFF" && b.subarray(8, 12).toString("latin1") === "WAVE") return true;
  if (b.subarray(4, 8).toString("latin1") === "ftyp") return true;
  return b[0] === 0xff && (b[1] & 0xe0) === 0xe0;
}
