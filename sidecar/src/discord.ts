import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { parse as parseHost } from "tldts";
import { secretLink } from "./songs/urls";
import { youtubeWatchUrl } from "./youtube-url";

export const CLIENT_ID = "1561226911336894464";
const MIN_INTERVAL_MS = 4000;
const PROBE_BACKOFF_MS = 15000;
const READY_TIMEOUT_MS = 10000;
const MAX_FRAME_LEN = 1048576;
const APP_ID = /^\d{17,20}$/;
const LABEL_MAX = 32, URL_MAX = 512;

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const INVALID_CLIENT_ID = 4000;

export interface Track {
  id?: string; title?: string; channel?: string; duration?: number; source?: string;
  thumbnail?: string; album?: string; albumArt?: string; youtubeId?: string; pageUrl?: string;
  shownTitle?: string; shownArtist?: string;
  privateLink?: boolean;
  streamTitle?: string;
  copy?: { source?: string; id?: string; pageUrl?: string; privateLink?: boolean };
}
export type Activity = Record<string, unknown> | null;

function frame(op: number, obj: unknown): Buffer {
  const data = Buffer.from(JSON.stringify(obj));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(data.length, 4);
  return Buffer.concat([head, data]);
}

export function socketPaths(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string[] {
  if (platform === "win32") return Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  const { join } = path.posix;
  const dirs: string[] = [];
  if (env.XDG_RUNTIME_DIR) {
    dirs.push(env.XDG_RUNTIME_DIR,
      join(env.XDG_RUNTIME_DIR, "app", "com.discordapp.Discord"),
      join(env.XDG_RUNTIME_DIR, "snap.discord"));
  }
  for (const k of ["TMPDIR", "TMP", "TEMP"]) if (env[k]) dirs.push(env[k]!);
  dirs.push("/tmp");
  const out: string[] = [];
  for (const d of [...new Set(dirs)]) for (let i = 0; i < 10; i++) out.push(join(d, `discord-ipc-${i}`));
  return out;
}

export function trustedSocket(p: string, st: { uid: number; isSocket(): boolean } | null | undefined,
                              uid: number, runtimeDir?: string): boolean {
  const run = runtimeDir?.replace(/\/+$/, "");
  if (run && p.startsWith(run + "/")) return true;
  return !!st && st.isSocket() && st.uid === uid;
}

const LOG_MAX = 200;
export function oneLine(s: string): string {
  const t = s.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, (c) =>
    c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" : "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  return t.length > LOG_MAX ? t.slice(0, LOG_MAX - 1) + "…" : t;
}

const text = (s: unknown, fallback: string) => {
  const t = String(s || fallback).slice(0, 128);
  return t.length >= 2 ? t : t.padEnd(2, "⠀");
};
export type UrlCheck = (t: Track, url: string) => boolean;
function publicUrl(raw: string | undefined, https = false): boolean {
  let u: URL;
  try { u = new URL(raw || ""); } catch { return false; }
  if (u.protocol !== "https:" && (https || u.protocol !== "http:")) return false;
  if (u.username || u.password || u.search || u.hash) return false;
  const name = u.hostname.toLowerCase().replace(/\.$/, "");
  if (LOCAL_NAMES.some((s) => name.endsWith(s))) return false;
  const h = parseHost(name, { allowPrivateDomains: true });
  return !h.isIp && h.domain !== null && (h.isIcann === true || h.isPrivate === true);
}
const LOCAL_NAMES = [".home.arpa", ".local", ".internal", ".lan"];
const isWeb = (u?: string) => /^https?:\/\//.test(u || "");
const fromPlugin = (t: Track) => !!t.source && t.source !== "youtube";
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
function videoOf(t: Track): string {
  if (t.source && t.source !== "youtube") return "";
  if (t.id && VIDEO_ID.test(t.id)) return t.id;
  return t.youtubeId && VIDEO_ID.test(t.youtubeId) ? t.youtubeId : "";
}

function artwork(t: Track, allowed: UrlCheck): string | undefined {
  for (const u of [t.thumbnail, t.albumArt])
    if ((fromPlugin(t) ? publicUrl(u) : isWeb(u)) && allowed(t, u!)) return u;
  const v = videoOf(t);
  return v ? `https://i.ytimg.com/vi/${encodeURIComponent(v)}/hqdefault.jpg` : undefined;
}

export interface ActivityOptions {
  allowed?: UrlCheck;
  button?: boolean;
  whilePaused?: boolean;
  sourceName?: (source: string) => string;
}

function linkOf(t: Track, o: ActivityOptions): { url: string; label: string } | null {
  const c = t.copy;
  return (c && pageOf({ id: c.id, source: c.source, pageUrl: c.pageUrl, privateLink: c.privateLink }, o)) || pageOf(t, o);
}
function pageOf(t: Track, o: ActivityOptions): { url: string; label: string } | null {
  const v = videoOf(t);
  const watch = youtubeWatchUrl(v);
  if (watch) return { url: watch, label: "Open on YouTube" };
  const raw = typeof t.pageUrl === "string" ? t.pageUrl.trim() : "";
  if (!fromPlugin(t) || t.privateLink === true || !publicUrl(raw, true) || !(o.allowed ?? (() => true))(t, raw)) return null;
  const page = new URL(raw).href;
  if (page.length > URL_MAX || secretLink(page)) return null;
  const label = `Open on ${o.sourceName?.(t.source!) ?? ""}`;
  return { url: page, label: label.length > "Open on ".length && label.length <= LABEL_MAX ? label : "Open track" };
}

export function activityFor(t: Track | null, playing: boolean, position: number, now = Date.now(),
                            o: ActivityOptions = {}): Activity {
  if (!t || (!playing && !o.whilePaused)) return null;
  const a: Record<string, unknown> = {
    type: 2,
    status_display_type: 2,
    details: t.streamTitle ? text(t.streamTitle, "Unknown track") : text(t.shownTitle || t.title, "Unknown track"),
    state: t.streamTitle ? text(t.shownTitle || t.title, "melo") : text(t.shownArtist || t.channel, "melo"),
  };
  if (playing) {
    const start = now - Math.max(0, position || 0) * 1000;
    const timestamps: Record<string, number> = { start: Math.round(start) };
    if ((t.duration ?? 0) > 0) timestamps.end = Math.round(start + t.duration! * 1000);
    a.timestamps = timestamps;
  }
  const page = linkOf(t, o);
  const link = page?.url ?? "";
  if (link) a.details_url = link;
  const art = artwork(t, o.allowed ?? (() => true));
  if (art) {
    const assets: Record<string, string> = { large_image: art };
    if (t.album) assets.large_text = text(t.album, "");
    if (link) assets.large_url = link;
    a.assets = assets;
  }
  if (page && o.button !== false) a.buttons = [page];
  return a;
}

export interface Prefs { clientId: string; button: boolean; whilePaused: boolean }

export function prefsOf(ui: Record<string, unknown> | undefined): Prefs {
  const id = typeof ui?.discordAppId === "string" ? ui.discordAppId.trim() : "";
  return { clientId: id || CLIENT_ID, button: ui?.discordLinkButton !== false, whilePaused: ui?.discordWhilePaused === "show" };
}

export function drainFrames(inbox: Buffer, onFrame: (op: number, msg: any) => void,
                            maxLen = MAX_FRAME_LEN): { rest: Buffer; error: string | null } {
  let buf = inbox;
  while (buf.length >= 8) {
    const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
    if (len < 0 || len > maxLen) return { rest: Buffer.alloc(0), error: `invalid frame length ${len}` };
    if (buf.length < 8 + len) break;
    let msg: unknown = {};
    try { msg = JSON.parse(buf.subarray(8, 8 + len).toString()); } catch { }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) msg = {};
    buf = buf.subarray(8 + len);
    onFrame(op, msg);
  }
  return { rest: buf, error: null };
}

export interface PresenceOptions {
  clientId?: string; paths?: string[]; minIntervalMs?: number; probeBackoffMs?: number;
  allowed?: UrlCheck;
  sourceName?: (source: string) => string;
  log?: (msg: string) => void;
  onState?: (s: PresenceState) => void;
  readyTimeoutMs?: number;
  runtimeDir?: string;
}
export interface PresenceState { refused: string }

function ownKey(t: Track): string {
  if (fromPlugin(t)) return `${t.source}:${t.id}`;
  const v = videoOf(t);
  return v ? `youtube:${v}` : "";
}

export function createPresence(opts: PresenceOptions = {}) {
  let prefs: Prefs = { clientId: opts.clientId ?? CLIENT_ID, button: true, whilePaused: false };
  const minInterval = opts.minIntervalMs ?? MIN_INTERVAL_MS;
  const backoff = opts.probeBackoffMs ?? PROBE_BACKOFF_MS;
  const paths = opts.paths ?? socketPaths();
  const log = (m: string) => (opts.log ?? (() => {}))(oneLine(m));
  const readyTimeout = opts.readyTimeoutMs ?? READY_TIMEOUT_MS;
  const runtimeDir = opts.runtimeDir ?? process.env.XDG_RUNTIME_DIR;
  const shape = (): ActivityOptions => ({ allowed: opts.allowed, sourceName: opts.sourceName,
                                          button: prefs.button, whilePaused: prefs.whilePaused });
  const copies = new Map<string, NonNullable<Track["copy"]>>();
  const shown = (): Track | null => (last?.id && copies.has(last.id) ? { ...last, copy: copies.get(last.id) } : last);
  let refused = "";
  const setRefused = (id: string) => { if (id !== refused) { refused = id; opts.onState?.({ refused }); } };
  let readyTimer: NodeJS.Timeout | null = null;
  const stopReadyTimer = () => { if (readyTimer) { clearTimeout(readyTimer); readyTimer = null; } };

  let on = false;
  let sock: net.Socket | null = null, ready = false, probing = false, lastMiss = -Infinity;
  let inbox: Buffer = Buffer.alloc(0);
  let wanted: Activity | undefined, sent: Activity | undefined;
  let sentAt = -Infinity, timer: NodeJS.Timeout | null = null;
  let last: Track | null = null, playing = false, position = 0, positionAt = Date.now();
  const positionNow = () => position + (playing ? (Date.now() - positionAt) / 1000 : 0);

  function onFrame(op: number, msg: any) {
    if (op === OP.PING) { sock?.write(frame(OP.PONG, msg)); return; }
    if (op === OP.CLOSE) {
      log(`[discord] closed: ${msg.message || ""} (${msg.code ?? "?"})`);
      if (!ready && msg.code === INVALID_CLIENT_ID) setRefused(prefs.clientId);
      sock?.destroy();
      return;
    }
    if (op !== OP.FRAME) return;
    if (msg.evt === "READY") {
      ready = true;
      stopReadyTimer();
      setRefused("");
      log(`[discord] connected${msg.data?.user?.username ? " as " + msg.data.user.username : ""}`);
      flush();
    } else if (msg.evt === "ERROR") {
      log(`[discord] ${msg.cmd || "error"}: ${msg.data?.message || ""} (${msg.data?.code ?? "?"})`);
    }
  }

  function onData(chunk: Buffer) {
    inbox = Buffer.concat([inbox, chunk]);
    const { rest, error } = drainFrames(inbox, onFrame);
    inbox = rest;
    if (error) { log(`[discord] ${error}; closing`); sock?.destroy(); }
  }

  const trusted = (p: string) => {
    if (process.platform === "win32") return true;
    let st: fs.Stats | undefined;
    try { st = fs.lstatSync(p, { throwIfNoEntry: false }); } catch { st = undefined; }
    return trustedSocket(p, st, process.getuid?.() ?? -1, runtimeDir);
  };

  function connect(i = 0) {
    if (!on || !APP_ID.test(prefs.clientId) || refused === prefs.clientId) { probing = false; return; }
    while (i < paths.length && !trusted(paths[i])) i++;
    if (i >= paths.length) { probing = false; lastMiss = Date.now(); return; }
    probing = true;
    const s = net.createConnection(paths[i]);
    s.once("error", () => { if (sock !== s) connect(i + 1); });
    s.on("connect", () => {
      if (!on) { s.destroy(); probing = false; return; }
      probing = false; sock = s; inbox = Buffer.alloc(0);
      s.on("error", () => {});
      s.on("data", onData);
      s.write(frame(OP.HANDSHAKE, { v: 1, client_id: prefs.clientId }));
      stopReadyTimer();
      readyTimer = setTimeout(() => {
        readyTimer = null;
        if (sock === s && !ready) { log(`[discord] no READY in ${readyTimeout / 1000} s; closing`); s.destroy(); }
      }, readyTimeout);
    });
    s.on("close", () => {
      if (sock !== s) return;
      stopReadyTimer();
      if (!ready) lastMiss = Date.now();
      sock = null; ready = false; sent = undefined;
      if (on && wanted === undefined && last) wanted = activityFor(shown(), playing, positionNow(), Date.now(), shape());
    });
  }

  function flush() {
    if (!on || wanted === undefined) return;
    if (!sock || !ready) {
      if (!sock && !probing && Date.now() - lastMiss >= backoff) connect();
      return;
    }
    const wait = sentAt + minInterval - Date.now();
    if (wait > 0) { if (!timer) timer = setTimeout(() => { timer = null; flush(); }, wait); return; }
    const activity = wanted;
    wanted = undefined;
    if (JSON.stringify(activity) === JSON.stringify(sent)) return;
    sent = activity; sentAt = Date.now();
    sock.write(frame(OP.FRAME, { cmd: "SET_ACTIVITY", nonce: String(sentAt), args: { pid: process.pid, activity } }));
  }

  function update() { wanted = activityFor(shown(), playing, positionNow(), Date.now(), shape()); flush(); }
  function disconnect() {
    sent = undefined;
    if (timer) { clearTimeout(timer); timer = null; }
    stopReadyTimer();
    sock?.destroy(); sock = null; ready = false;
  }
  const badId = () => { if (!APP_ID.test(prefs.clientId)) log("[discord] the Discord app ID is not 17 to 20 digits; not connecting"); };
  const takeDuration = (e: any) => { if (last && e?.duration > 0) last = { ...last, duration: e.duration }; };

  return {
    event(type: string, e: any) {
      if (type === "trackChanged") { last = e?.track ?? null; position = 0; positionAt = Date.now(); }
      else if (type === "trackShown") { if (!e?.track) return; last = e.track; }
      else if (type === "stateChanged") { takeDuration(e); playing = !!e?.playing; position = e?.position || 0; positionAt = Date.now(); }
      else if (type === "seeked") { takeDuration(e); position = e?.position || 0; positionAt = Date.now(); }
      else if (type === "stopped") { last = null; playing = false; }
      else return;
      if (on) update();
    },
    setEnabled(v: boolean) {
      if (v === on) return;
      on = v;
      if (on) { badId(); setRefused(""); lastMiss = -Infinity; update(); return; }
      wanted = undefined;
      disconnect();
    },
    setPrefs(next: Prefs) {
      if (JSON.stringify(next) === JSON.stringify(prefs)) return;
      const moved = next.clientId !== prefs.clientId;
      prefs = { ...next };
      if (moved) {
        disconnect();
        setRefused("");
        lastMiss = -Infinity;
        if (on) badId();
      }
      if (on) update();
    },
    copyPlayed(t: Track | null | undefined, r: any) {
      try {
        if (!t?.id) return;
        const c = r?.copy, own = ownKey(t);
        const failed = own === "" || (Array.isArray(r?.tried) && r.tried.includes(own));
        copies.delete(t.id);
        if (c && typeof c.key === "string" && c.key !== own && c.kind !== "file" && failed) {
          copies.set(t.id, { source: c.source, id: c.id, pageUrl: c.pageUrl, privateLink: c.privateLink === true });
          while (copies.size > 8) copies.delete(copies.keys().next().value!);
        }
        if (on && last?.id === t.id) update();
      } catch (e) { log(`[discord] a play's answer: ${String((e as Error)?.message ?? e)}`); }
    },
    state: (): PresenceState => ({ refused }),
    close() { this.setEnabled(false); },
  };
}

type CopyTold = { copyPlayed(t: Track | null | undefined, r: any): void };
export function streamAnswered(d: CopyTold, t: Track | null | undefined, answer: unknown, from: unknown, log: (m: string) => void) {
  if (typeof from === "string" && from) return;
  try { d.copyPlayed(t, answer); } catch (e) { log(`[discord] ${String((e as Error)?.message ?? e)}`); }
}
export function songSwitched(d: CopyTold, t: Track | null | undefined, p: any, log: (m: string) => void) {
  const tried = Array.isArray(p?.tried) ? p.tried.filter((x: unknown): x is string => typeof x === "string") : [];
  try { d.copyPlayed(t, { copy: p?.copy, tried }); } catch (e) { log(`[discord] ${String((e as Error)?.message ?? e)}`); }
}
