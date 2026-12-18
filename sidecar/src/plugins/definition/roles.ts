import type { Definition, Field, FieldObj, ListDef, RequestDef, StreamDef } from "./format";
import { QUALITY_FIELDS, REQUEST_BLOCKS } from "./format";
import { firstText, listText, readPath, type Reader } from "./path";
import { fillText, fillUrl, isTemplate, type Lookup } from "./template";
import { DefinitionError, readAnswer, unanswered, type Answer } from "./request";
import { judge } from "./errors";
import { Core, type CoreEnv, type Values } from "./core";
import { networkHostAllowed } from "../hosts";
import { scoreRows } from "./score";

type Song = { title?: string; artists?: string[]; album?: string; duration?: number; keys?: Array<{ kind: string; value: string }>;
              copy?: { source?: string; id?: string } };
type Row = Record<string, unknown>;

export const DEFAULT_LIMIT = 50;
const MAX_CANDIDATES = 5;
const LOSSLESS = new Set(["flac", "alac", "wav", "aiff", "wavpack", "ape", "tak", "tta", "dsd"]);

const NOT_THE_PLAY = new Set([401, 403, 407, 408, 425, 429]);
export function refusesThePlay(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && !NOT_THE_PLAY.has(status);
}

export function songValues(song: Song | undefined): Values {
  const s = song ?? {};
  const key = (kind: string) => (Array.isArray(s.keys) ? s.keys.find((k) => k?.kind === kind)?.value : undefined);
  const artists = Array.isArray(s.artists) ? s.artists.filter((a) => typeof a === "string") : [];
  return {
    "song.title": typeof s.title === "string" ? s.title : "", "song.artist": artists[0] ?? "", "song.artists": artists,
    "song.album": typeof s.album === "string" ? s.album : "", "song.duration": typeof s.duration === "number" ? s.duration : undefined,
    "song.isrc": key("isrc"), "song.mbid": key("mbid"),
  };
}

export const playValues = (p: { song?: Song; at?: number; seconds?: number }): Values => ({
  ...songValues(p.song),
  "play.at": p.at, "play.atSeconds": typeof p.at === "number" ? Math.floor(p.at / 1000) : undefined, "play.seconds": p.seconds,
});

export function durationOf(v: string | undefined, unit: FieldObj["unit"] = "s"): number | undefined {
  if (v === undefined) return undefined;
  let n: number;
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(v.trim());
  if (clock && unit === "s") n = Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  else n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const s = unit === "ms" ? n / 1000 : unit === "ticks" ? n / 1e7 : n;
  return Math.round(s * 1000) / 1000;
}

const numberOf = (v: string | undefined, loose: boolean, raw: unknown): number | undefined => {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (!loose || v === undefined || !/^-?\d+(\.\d+)?$/.test(v.trim())) return undefined;
  return Number(v);
};

class Fields {
  constructor(private reader: Reader, private root: unknown, private look: Lookup, private pick?: unknown) {}
  private scope(path: string): [unknown, string] {
    return this.pick !== undefined && path.startsWith("pick.") ? [this.pick, path.slice(5)] : [this.root, path];
  }
  raw(f: Field | undefined): unknown {
    if (f === undefined || f === null) return undefined;
    const path = typeof f === "string" ? f : f.path;
    if (typeof f === "string" && isTemplate(f)) return undefined;
    const [ctx, p] = this.scope(path);
    return readPath(this.reader, ctx, p)[0];
  }
  private filled(t: string, fill: (t: string, look: Lookup) => string): string | undefined {
    let gap = false;
    const look: Lookup = (n) => {
      const v = this.look(n);
      if ((n.startsWith("row.") || n.startsWith("pick.")) && (v === undefined || v === "")) gap = true;
      return v;
    };
    const out = fill(t, look).trim();
    return gap || !out ? undefined : out;
  }
  text(f: Field | undefined): string | undefined {
    if (f === undefined || f === null) return undefined;
    if (typeof f === "string" && isTemplate(f)) return this.filled(f, fillText);
    const [ctx, p] = this.scope(typeof f === "string" ? f : f.path);
    const t = firstText(this.reader, ctx, p)?.trim();
    if (t === undefined || t === "") return undefined;
    if (typeof f === "object" && f.map) return Object.prototype.hasOwnProperty.call(f.map, t) ? f.map[t] : undefined;
    return t;
  }
  url(f: Field | undefined, against: string): string | undefined {
    if (f === undefined || f === null) return undefined;
    const t = typeof f === "string" && isTemplate(f) ? this.filled(f, fillUrl) : this.text(f);
    if (!t) return undefined;
    try { return new URL(t, against).href; } catch { return undefined; }
  }
  list(f: Field | undefined): string[] {
    if (f === undefined || f === null) return [];
    if (typeof f === "string" && isTemplate(f)) { const t = this.text(f); return t ? [t] : []; }
    const [ctx, p] = this.scope(typeof f === "string" ? f : f.path);
    return [...new Set(listText(this.reader, ctx, p).map((t) => t.trim()).filter(Boolean))];
  }
  duration(f: Field | undefined): number | undefined {
    const unit = f && typeof f === "object" ? f.unit : undefined;
    const raw = this.raw(f);
    if (typeof raw === "number") return durationOf(String(raw), unit);
    return durationOf(this.text(f), unit);
  }
  number(f: Field | undefined): number | undefined {
    return numberOf(this.text(f), !!(f && typeof f === "object" && f.number), this.raw(f));
  }
}

function pageState(list: ListDef, continuation: unknown) {
  const p = list.pages ?? { type: "none" as const };
  const limit = p.limit ?? DEFAULT_LIMIT, first = p.first ?? 0;
  const c = typeof continuation === "string" ? continuation : "";
  const n = Number(c);
  const whole = Number.isSafeInteger(n) && n >= 0 && c !== "";
  if (p.type === "page") {
    const page = whole && n >= first ? n : first;
    return { p, limit, values: { page, offset: (page - first) * limit, limit, cursor: "" } as Values, link: "" };
  }
  if (p.type === "offset") {
    const offset = whole ? n : 0;
    return { p, limit, values: { offset, page: Math.floor(offset / limit) + first, limit, cursor: "" } as Values, link: "" };
  }
  if (p.type === "cursor") return { p, limit, values: { offset: 0, page: first, limit, cursor: c } as Values, link: "" };
  return { p, limit, values: { offset: 0, page: first, limit, cursor: "" } as Values, link: p.type === "link" ? c : "" };
}

const TAKEN = /^\{\s*(pick|row)\.([^{}]+)\}$/;
const ROW_STREAMS = "rowStreams";
const MAX_ROW_STREAMS = 2000;

export interface Runtime {
  handlers(): Record<string, unknown>;
  playing(track: { title?: unknown; channel?: unknown; artists?: unknown; album?: unknown; duration?: unknown }): Promise<boolean>;
  request(name: string, values?: Values): Promise<unknown>;
  core: Core;
}

export function definitionRuntime(def: Definition, env: CoreEnv): Runtime {
  const core = new Core(def, env);
  const name = env.name;
  const blockErrors = (b: { errors?: unknown } | undefined) => (Array.isArray(b?.errors) ? b!.errors as any[] : []);

  const rowStream = def.stream && typeof def.stream.url === "string" ? TAKEN.exec(def.stream.url.trim()) : null;
  const rowStreamPath = rowStream?.[1] === "row" ? rowStream[2].trim() : null;
  const remembered = (): Record<string, string> => {
    const v = env.storage.get(ROW_STREAMS);
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, string> : {};
  };
  function remember(found: Array<[string, string]>) {
    if (!found.length) return;
    const all = { ...remembered() };
    for (const [id, url] of found) { delete all[id]; all[id] = url; }
    const ids = Object.keys(all);
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_ROW_STREAMS))) delete all[id];
    env.storage.set(ROW_STREAMS, all);
  }
  function answerHost(url: string, look: Lookup, signed: boolean): boolean {
    let u: URL;
    try { u = new URL(url); } catch { throw new DefinitionError(`${name}: the answer's stream address is not an address`); }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new DefinitionError(`${name}: the answer's stream address is not an address`);
    const host = u.hostname.toLowerCase();
    let server = "";
    try { server = env.serverKey ? new URL(String(look("server") ?? "")).hostname.toLowerCase() : ""; } catch { server = ""; }
    if (host === server || networkHostAllowed(env.network ?? [], host)) return true;
    if (signed) throw new DefinitionError(`${name}: ${host} is not in this plugin's manifest network allowlist`);
    return false;
  }

  async function listPage(list: ListDef, values: Values, continuation: unknown, account?: string) {
    const st = pageState(list, continuation);
    const req: RequestDef = st.link ? { url: "{link}", answer: list.request.answer } : list.request;
    const called = await core.call(req, { ...values, ...st.values, ...(st.link ? { link: st.link } : {}) },
                                   { errors: blockErrors(list), account });
    const look = core.lookup({ ...values, ...st.values }, account);
    const { answer, reader } = called;
    const entries = answer.body === undefined ? [] : readPath(reader, answer.body, list.rows.each);
    const rows: Row[] = [];
    const streams: Array<[string, string]> = [];
    for (const entry of entries) {
      const rowLook: Lookup = (n) => (n.startsWith("row.") ? firstText(reader, entry, n.slice(4)) : look(n));
      const f = new Fields(reader, entry, rowLook);
      const r = list.rows;
      const id = f.text(r.id), title = f.text(r.title);
      if (!id || !title) continue;
      const artists = f.list(r.artists);
      const row: Row = { id, title, artists, channel: f.text(r.channel) ?? artists.join(", ") };
      const album = f.text(r.album);
      if (album) row.album = album;
      const duration = f.duration(r.duration);
      if (duration !== undefined) row.duration = duration;
      const thumbnail = f.url(r.thumbnail, answer.url);
      if (thumbnail) row.thumbnail = thumbnail;
      const pageUrl = f.url(r.pageUrl, answer.url);
      if (pageUrl) row.pageUrl = pageUrl;
      const isrc = f.text(r.isrc), mbid = f.text(r.mbid);
      if (isrc) row.isrc = isrc;
      if (mbid) row.mbid = mbid;
      if (def.stream?.live === true) { row.live = true; delete row.duration; }
      if (rowStreamPath) {
        const at = f.url(rowStreamPath, answer.url);
        if (at && /^https?:/i.test(at)) streams.push([id, at]);
      }
      rows.push(row);
    }
    remember(streams);
    let next: string | null = null;
    const p = st.p;
    if (p.type === "offset" || p.type === "page") {
      const total = p.total && answer.body !== undefined ? Number(firstText(reader, answer.body, p.total)) : NaN;
      const offset = Number(st.values.offset);
      const more = entries.length >= st.limit && !(Number.isFinite(total) && offset + st.limit >= total);
      if (more) next = String(p.type === "offset" ? offset + st.limit : Number(st.values.page) + 1);
    } else if ((p.type === "cursor" || p.type === "link") && p.next && answer.body !== undefined) {
      const t = firstText(reader, answer.body, p.next);
      if (t) next = p.type === "link" ? new URL(t, answer.url).href : t;
    }
    return { rows, next };
  }

  async function streamOf(s: StreamDef, trackId: string, purpose: string) {
    const id = String(trackId ?? "");
    if (!id) throw new DefinitionError(`${name}: no track id`);
    let root: unknown, pick: unknown, reader: Reader = await core.reader("json");
    if (s.request) {
      const called = await core.call(s.request, { id }, { errors: blockErrors(s) });
      root = called.answer.body;
      reader = called.reader;
      const pickPath = (purpose === "listen" || purpose === "picture") && s.smallest ? s.smallest : s.pick;
      if (pickPath) {
        pick = root === undefined ? undefined : readPath(reader, root, pickPath)[0];
        if (pick === undefined) throw new DefinitionError(`${name}: the server has no such song`, { kind: "missing" });
      }
    }
    const base = core.lookup({ id });
    const look: Lookup = (n) => (n.startsWith("pick.") && pick !== undefined ? firstText(reader, pick, n.slice(5)) : base(n));
    const f = new Fields(reader, root, look, pick);
    const taken = TAKEN.exec(String(s.url).trim());
    let url: string;
    if (taken?.[1] === "row") {
      url = remembered()[id] ?? "";
      if (!url) throw new DefinitionError(`${name}: search for this song again to play it`, { kind: "missing" });
    } else url = fillUrl(s.url, look);
    let listed = true;
    if (taken) {
      if (!url) throw new DefinitionError(`${name}: the server has no such song`, { kind: "missing" });
      listed = answerHost(url, look, !!s.signed);
    }
    if (s.signed) url = await core.signedUrl(url);
    if (s.check === "range" && listed) await playable(s, url);
    const out: Row = { url };
    const duration = s.live === true ? undefined : f.duration(s.duration);
    if (duration !== undefined) out.duration = duration;
    if (s.live === true) out.live = true;
    const title = f.text(s.title), artist = f.text(s.artist), ext = f.text(s.ext)?.toLowerCase(), mime = f.text(s.mime);
    if (title) out.title = title;
    if (artist) out.channel = artist;
    if (ext && /^[a-z0-9]{1,8}$/.test(ext)) out.ext = ext;
    if (mime) out.mime = mime;
    const pageUrl = f.url(s.pageUrl, url);
    if (pageUrl) out.pageUrl = pageUrl;
    if (s.quality) {
      const q: Row = {};
      const codec = f.text(s.quality.codec)?.toLowerCase();
      if (codec) { q.codec = codec; q.lossless = LOSSLESS.has(codec); }
      for (const k of QUALITY_FIELDS) {
        if (k === "codec") continue;
        const n = f.number(s.quality[k]);
        if (k === "bitDepth" && !(codec && LOSSLESS.has(codec))) continue;
        if (n !== undefined && n > 0) q[k] = n;
      }
      if (Object.keys(q).length) out.quality = { ...q, estimated: false };
    }
    return out;
  }

  async function playable(s: StreamDef, url: string) {
    let res: Response;
    try { res = await env.fetch(url, { headers: { Range: "bytes=0-0" }, redirect: "manual" }); }
    catch (e) { throw unanswered(name, e); }
    const type = res.headers.get("content-type") ?? "";
    if ((res.status >= 300 && res.status < 400) || (res.ok && !/json|xml/i.test(type))) {
      try { await res.body?.cancel(); } catch { }
      return;
    }
    if (res.status === 404) throw new DefinitionError(`${name}: the server has no such song`, { kind: "missing" });
    const kind = /xml/i.test(type) && core.kindOf(s.request ?? { url }) === "xml" ? "xml" : "json";
    const answer: Answer = await readAnswer(res, { fetch: env.fetch, name, markup: env.markup }, kind, url);
    const reader = await core.reader(kind);
    const out = judge([...(def.errors ?? []), ...blockErrors(s)], answer, reader, name);
    if (out) throw new DefinitionError(core.redact(out.message), out.kind === "missing" || out.kind === "signedOut" ? { kind: out.kind } : {});
    if (!res.ok) throw new DefinitionError(`${name}: the server answered ${res.status}`);
    throw new DefinitionError(`${name}: the stream answered ${kind.toUpperCase()}, not sound`);
  }

  async function scrobble(block: { request: RequestDef; errors?: unknown }, values: Values, account?: string) {
    try {
      await core.call(block.request, values, { errors: blockErrors(block), account });
      return {};
    } catch (e) {
      const k = (e as DefinitionError)?.kind, status = (e as DefinitionError)?.status;
      if (k === "signedOut" || (!k && status === 401)) return { signedOut: true };
      if (k === "rejected" || (!k && refusesThePlay(status))) return { rejected: true };
      if (k === "retryAfter" || (!k && status === 429)) return { retryAfter: (e as DefinitionError).retryAfter ?? null };
      throw e;
    }
  }

  const usesCopy = (list: ListDef) => JSON.stringify(list.request).includes("{copy.id}");

  function handlers(): Record<string, unknown> {
    const h: Record<string, unknown> = { id: env.id, name };
    if (def.search) {
      const search = def.search;
      h.search = async (query: string, o: { continuation?: string; filters?: Record<string, unknown> } = {}) => {
        const filters = Object.fromEntries(Object.entries(o?.filters ?? {}).filter(([, v]) => typeof v === "string")
                                                                            .map(([k, v]) => [`filter.${k}`, v as string]));
        const { rows, next } = await listPage(search, { query: String(query ?? ""), ...filters }, o?.continuation);
        return { tracks: rows, continuation: next };
      };
    }
    if (def.related) {
      const related = def.related;
      h.related = async (song: Song, o: { continuation?: string } = {}) => {
        const copyId = song?.copy?.source === env.id && typeof song.copy.id === "string" ? song.copy.id : undefined;
        if (!copyId && usesCopy(related)) return { songs: [], continuation: "" };
        const { rows, next } = await listPage(related, { ...songValues(song), "copy.id": copyId }, o?.continuation);
        return { songs: rows, continuation: next ?? "" };
      };
    }
    if (def.stream) {
      const s = def.stream;
      h.resolveStream = (trackId: string, o: { for?: string } = {}) => streamOf(s, trackId, o?.for ?? "play");
    }
    if (def.match && def.search) {
      const search = def.search, query = def.match.query ?? "{song.artist} {song.title}";
      h.match = async (song: Song, o: { picture?: boolean } = {}) => {
        if (o?.picture) return { candidates: [] };
        const q = fillText(query, core.lookup(songValues(song))).replace(/\s+/g, " ").trim();
        if (!q) return { candidates: [] };
        const { rows } = await listPage(search, { query: q }, undefined);
        return { candidates: scoreRows(song, rows).slice(0, MAX_CANDIDATES) };
      };
    }
    if (def.played) {
      const b = def.played;
      h.played = (e: { song?: Song; at?: number; seconds?: number; account?: string }) => scrobble(b, playValues(e ?? {}), e?.account);
    }
    if (def.playedMany) {
      const b = def.playedMany;
      h.playedMany = (plays: Array<{ song?: Song; at?: number; seconds?: number; account?: string }>) => {
        const list = Array.isArray(plays) ? plays : [];
        return scrobble(b, { plays: list.map(playValues) }, list[0]?.account)
          .then((r: Record<string, unknown>) => (r.rejected === true ? { retry: true } : r));
      };
    }
    if (def.liked) {
      const b = def.liked;
      h.liked = (e: { song?: Song; on?: boolean; account?: string }) =>
        scrobble(b, { ...songValues(e?.song), "liked.on": e?.on === true }, e?.account);
    }
    if (def.check) {
      const c = def.check;
      h.check = async (o: { account?: string } = {}) => {
        const { answer, reader } = await core.call(c.request, {}, { errors: blockErrors(c), account: o?.account });
        const f = new Fields(reader, answer.body, core.lookup({}, o?.account));
        const account = f.text(c.account), server = f.text(c.server);
        return { ok: true, ...(account ? { account } : {}), ...(server ? { server } : {}) };
      };
    }
    const a = def.auth?.type;
    if (def.pictures && (a === "query" || a === "subsonic" || (def.auth?.type === "login" && def.auth.send.type === "query"))) {
      const pictures = def.pictures;
      h.signUrl = async (raw: string) => {
        let u: URL | null = null, at: URL | null = null;
        try { u = new URL(raw); at = new URL(fillUrl(pictures.path, core.lookup())); } catch { u = null; }
        if (!u || !at || u.origin !== at.origin || u.pathname !== at.pathname) throw new DefinitionError(`${name}: not a picture on this server`);
        return core.signedUrl(u.href);
      };
    }
    return h;
  }

  async function playing(track: { title?: unknown; channel?: unknown; artists?: unknown; album?: unknown; duration?: unknown }) {
    if (!def.playing || !track) return false;
    const artists = Array.isArray(track.artists) && track.artists.length ? track.artists.filter((a) => typeof a === "string")
      : typeof track.channel === "string" && track.channel ? [track.channel] : [];
    const song: Song = { title: typeof track.title === "string" ? track.title : "", artists,
                         ...(typeof track.album === "string" ? { album: track.album } : {}),
                         ...(typeof track.duration === "number" ? { duration: track.duration } : {}) };
    await core.call(def.playing.request, songValues(song), { errors: blockErrors(def.playing) });
    return true;
  }

  async function request(blockName: string, values: Values = {}): Promise<unknown> {
    const blocks = def as unknown as Record<string, { request?: RequestDef; errors?: unknown } | undefined>;
    const block = (REQUEST_BLOCKS as readonly string[]).includes(blockName) ? blocks[blockName]
      : def.requests && Object.prototype.hasOwnProperty.call(def.requests, blockName) ? def.requests[blockName] : undefined;
    if (!block?.request) throw new DefinitionError(`${name}: the definition has no request ${blockName}`);
    const { answer } = await core.call(block.request, values ?? {}, { errors: blockErrors(block) });
    return answer.body;
  }

  return { handlers, request, playing, core };
}

