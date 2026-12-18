import { readFileSync, existsSync } from "fs";
import { writeFileAtomic } from "./atomic";
import { join } from "path";
import { pathToFileURL } from "url";
import { createInterface } from "readline";
import * as moduleApi from "node:module";
import { Socket, isIP } from "net";
import { connect as tlsConnect } from "tls";
import { ChannelClient } from "./plugins/channel";
import type { PluginGrants, SourceRole } from "./plugins/permissions";
import type { SongDescription } from "./songs/model";
import { networkHostAllowed, serverReach, urlOnServer } from "./plugins/hosts";

const EMPTY_GRANTS: PluginGrants = { ui: false, rawNetwork: false, intercept: [], browserStorage: [], storageSeen: [], scrobbling: false };

const [pluginDir, dataDir, grantsArg, modeArg] = process.argv.slice(2);
const trying = modeArg === "try";
const manifest = JSON.parse(readFileSync(join(pluginDir, "manifest.json"), "utf8"));

function readGrants(raw: string | undefined): PluginGrants {
  if (!raw) return EMPTY_GRANTS;
  try { return { ...EMPTY_GRANTS, ...JSON.parse(raw) }; }
  catch { return EMPTY_GRANTS; }
}
const grants = readGrants(grantsArg);

const SAFE_BUILTINS = new Set(["assert", "assert/strict", "async_hooks", "buffer", "console",
  "constants", "crypto", "diagnostics_channel", "domain", "events", "fs", "fs/promises", "os", "path",
  "path/posix", "path/win32", "perf_hooks", "process", "punycode", "querystring", "readline",
  "readline/promises", "stream", "stream/consumers", "stream/promises", "stream/web",
  "string_decoder", "sys", "timers", "timers/promises", "tty", "url", "util", "util/types", "zlib"]);
const NET_BUILTINS = new Set(["net", "tls", "dgram", "http", "https", "http2", "dns", "dns/promises"]);
const isBuiltin: (s: string) => boolean = (moduleApi as any).isBuiltin;
function builtinRefusal(specifier: string): string | null {
  if (!isBuiltin(specifier)) return null;
  const name = specifier.replace(/^node:/, "");
  if (SAFE_BUILTINS.has(name)) return null;
  if (NET_BUILTINS.has(name))
    return grants.rawNetwork ? null : `melo: ${specifier} is not available to this plugin (rawNetwork is not granted)`;
  return `melo: ${specifier} is not available to this plugin`;
}
if (typeof (moduleApi as any).registerHooks === "function") {
  (moduleApi as any).registerHooks({
    resolve(specifier: string, context: unknown, nextResolve: (s: string, c: unknown) => unknown) {
      const refused = builtinRefusal(specifier);
      if (refused) throw new Error(refused);
      return nextResolve(specifier, context);
    },
  });
} else {
  process.stderr.write("melo: plugin builtin module allowlist not installed: this Node has no module.registerHooks; use Node 22.22.2 or newer\n");
}
const hostGetBuiltin = (process as any).getBuiltinModule?.bind(process);
if (hostGetBuiltin) {
  (process as any).getBuiltinModule = (id: string) => {
    const refused = builtinRefusal(String(id));
    if (refused) throw new Error(refused);
    return hostGetBuiltin(id);
  };
}
{
  const os = (moduleApi as any).createRequire(import.meta.url)("os");
  os.setPriority = () => { throw new Error("melo: os.setPriority is not available to this plugin"); };
  (moduleApi as any).syncBuiltinESMExports();
}

const allow: string[] = manifest.permissions?.network ?? [];
const hostAllowed = (host: string): boolean => networkHostAllowed(allow, host);
const serverKey: unknown = manifest.permissions?.server;
const onTypedServer = (u: URL): boolean =>
  typeof serverKey === "string" && urlOnServer(serverReach(settings[serverKey]), u);
const HostRequest = globalThis.Request, HostURL = globalThis.URL;
function checkedRequest(input: any, init?: any): Request {
  const req = new HostRequest(input, init);
  const u = new HostURL(req.url);
  if (u.protocol !== "https:" && u.protocol !== "http:")
    throw new Error(`melo: ${u.protocol} URLs are not available to this plugin`);
  if (!hostAllowed(u.hostname) && !onTypedServer(u))
    throw new Error(`melo: ${u.hostname} is not in this plugin's manifest network allowlist`);
  return req;
}
const realFetch = globalThis.fetch;

const dispatcher = grants.rawNetwork ? undefined : channelDispatcher();
function channelDispatcher(): object | null {
  const k1 = Symbol.for("undici.globalDispatcher.1"), k2 = Symbol.for("undici.globalDispatcher.2");
  new HostRequest("http://melo.invalid/");
  const g = globalThis as any;
  const base = g[k2] ?? g[k1];
  const Agent = base?.constructor?.name === "Agent" ? base.constructor : null;
  if (!Agent) return null;
  let ch: ChannelClient | null = null;
  try {
    const sock = new Socket({ fd: 3, readable: true, writable: true });
    sock.unref();
    ch = new ChannelClient(sock);
  } catch { return null; }
  const agent = new Agent({
    connect(opts: any, cb: (err: Error | null, sock?: unknown) => void) {
      const host = String(opts.hostname ?? "").replace(/^\[|\]$/g, "");
      const https = opts.protocol === "https:";
      const port = Number(opts.port) || (https ? 443 : 80);
      ch!.open(host, port, (err, raw) => {
        if (err || !raw) return cb(err ?? new Error("melo: no tunnel"));
        if (!https) return cb(null, raw);
        const t = tlsConnect({ socket: raw, servername: opts.servername || (isIP(host) ? undefined : host),
                               ALPNProtocols: ["http/1.1"] });
        t.once("secureConnect", () => cb(null, t));
        t.once("error", (e) => cb(e));
      });
    },
  });
  if (g[k2] !== undefined) {
    g[k2] = agent;
    const Wrapper = g[k1]?.constructor;
    g[k1] = typeof Wrapper === "function" && Wrapper !== Agent ? new Wrapper(agent) : agent;
  } else g[k1] = agent;
  return agent;
}
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
async function allowlistedFetch(input: any, init?: any): Promise<Response> {
  let req = checkedRequest(input, init);
  const mode = req.redirect;
  for (let hop = 0; ; hop++) {
    const spare = req.body ? req.clone() : req;
    if (dispatcher === null) throw new TypeError("melo: this Node has no network channel for plugins");
    const res = await realFetch(req, { redirect: "manual", ...(dispatcher ? { dispatcher } : {}) } as RequestInit);
    if (!REDIRECTS.has(res.status) || mode === "manual") return res;
    const loc = res.headers.get("location");
    if (loc === null) return res;
    if (mode === "error") throw new TypeError(`melo: ${req.url} redirects, and redirect is "error"`);
    if (hop >= 20) throw new TypeError("melo: too many redirects");
    const next = new HostURL(loc, req.url);
    const headers = new Headers(spare.headers);
    let method = spare.method, body: ReadableStream | null = spare.body;
    if ((res.status === 303 && method !== "GET" && method !== "HEAD")
        || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
      body = null;
      for (const h of ["content-type", "content-length", "content-encoding", "content-language", "content-location"])
        headers.delete(h);
    }
    if (next.origin !== new HostURL(req.url).origin)
      for (const h of ["authorization", "cookie", "proxy-authorization"]) headers.delete(h);
    req = checkedRequest(next.href, { method, headers, body, signal: spare.signal,
                                      ...(body ? { duplex: "half" } : {}) });
  }
}
globalThis.fetch = ((input: any, init?: any) => allowlistedFetch(input, init)) as typeof fetch;
if (!grants.rawNetwork) {
  (globalThis as any).WebSocket = function () {
    throw new Error("melo: WebSocket is not available to this plugin (rawNetwork is not granted)");
  };
}

{
  const hostKill = process.kill.bind(process);
  process.kill = ((pid: number, signal?: string | number) => {
    if (Number(pid) !== process.pid) throw new Error("melo: a plugin may signal only its own process");
    return hostKill(pid, signal);
  }) as typeof process.kill;
  const hostRawKill = (process as any)._kill.bind(process);
  (process as any)._kill = (pid: number, signal: number) => {
    if (Number(pid) !== process.pid) throw new Error("melo: a plugin may signal only its own process");
    return hostRawKill(pid, signal);
  };
}

function send(msg: object) { process.stdout.write(JSON.stringify(msg) + "\n"); }
function notifyParent(method: string, params: unknown) { send({ jsonrpc: "2.0", method, params }); }

let parentReqId = 1;
const parentPending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
function callParent(method: string, params: unknown, timeoutMs = 20000): Promise<any> {
  const id = parentReqId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { parentPending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
    parentPending.set(id, { resolve, reject, timer });
    send({ jsonrpc: "2.0", id, method, params });
  });
}

for (const k of ["log", "info", "warn", "error", "debug"] as const)
  (console as any)[k] = (...a: unknown[]) => notifyParent("log", { msg: a.map(String).join(" ") });

process.on("unhandledRejection", (reason) =>
  notifyParent("log", { msg: "unhandled rejection: " + String(reason) }));

type Page = { continuation?: string };
type SourceDef = {
  id: string; name: string;
  download?: boolean;
  video?: boolean;
  search?: (q: string, o: Page & { filters: Record<string, string> }) => Promise<unknown>;
  resolveStream?: (trackId: string, o: { for: "play" | "listen" | "picture"; transcode?: Transcode }) => Promise<unknown>;
  related?: (song: SongDescription, o: Page) => Promise<unknown>;
  station?: (seed: SongDescription, o: Page) => Promise<unknown>;
  home?: (o: Page) => Promise<unknown>;
  match?: (song: SongDescription, o: { picture: boolean }) => Promise<unknown>;
  identify?: (song: SongDescription) => Promise<unknown>;
  played?: (e: { song: SongDescription; at: number; seconds: number; account?: string }) => Promise<unknown>;
  playedMany?: (plays: Array<{ song: SongDescription; at: number; seconds: number; account?: string }>) => Promise<unknown>;
  liked?: (e: { song: SongDescription; on: boolean; account?: string }) => Promise<unknown>;
  playing?: (e: { song: SongDescription; account?: string }) => Promise<unknown>;
  signUrl?: (url: string) => Promise<unknown>;
  check?: (o: { account?: string }) => Promise<unknown>;
  list?: (o: Page) => Promise<unknown>;
  playlists?: (o: Page) => Promise<unknown>;
  playlist?: (id: string, o: Page) => Promise<unknown>;
  browse?: (o: Page & { artist?: string; album?: string; libraries?: string[] }) => Promise<unknown>;
  libraries?: () => Promise<unknown>;
  artist?: (id: string, o: Page) => Promise<unknown>;
  album?: (id: string, o: Page) => Promise<unknown>;
};
const caps: string[] = Array.isArray(manifest.capabilities) ? manifest.capabilities : [];
const rolesDeclared = Array.isArray(manifest.source?.roles);
const roles: SourceRole[] = rolesDeclared ? manifest.source.roles : ["stream", "catalogue"];
const ROLE_NEEDS: Partial<Record<SourceRole, keyof SourceDef>> = { stream: "resolveStream", catalogue: "search",
                                                                     scrobbler: "played", library: "list" };

type Transcode = { codec: "flac" | "opus"; bitrate?: number };
function transcodeOf(t: any): Transcode | undefined {
  if (t?.codec !== "flac" && t?.codec !== "opus") return undefined;
  const kbps = t.codec === "opus" && Number.isInteger(t.bitrate) && t.bitrate > 0 && t.bitrate <= 512 ? t.bitrate : undefined;
  return { codec: t.codec, ...(kbps ? { bitrate: kbps } : {}) };
}

const accountOf = (p: any): { account?: string } => typeof p?.account === "string" ? { account: p.account } : {};

const librariesOf = (p: any): { libraries?: string[] } =>
  Array.isArray(p?.libraries) ? { libraries: p.libraries.filter((x: unknown) => typeof x === "string") } : {};
const ARTIST_CALLS: Record<string, (s: SourceDef, p: any) => Promise<unknown> | undefined> = {
  artist: (s, p) => s.artist?.(String(p.id ?? ""), { continuation: p.continuation }),
  album: (s, p) => s.album?.(String(p.id ?? ""), { continuation: p.continuation }),
};
const ROLE_CALLS: Record<string, (s: SourceDef, p: any) => Promise<unknown> | undefined> = {
  ...ARTIST_CALLS,
  search: (s, p) => s.search?.(p.query, { continuation: p.continuation, filters: p.filters ?? {} }),
  resolveStream: (s, p) => {
    const transcode = transcodeOf(p.transcode);
    return s.resolveStream?.(p.trackId, { for: p.for === "listen" || p.for === "picture" ? p.for : "play", ...(transcode ? { transcode } : {}) });
  },
  signUrl: (s, p) => s.signUrl?.(p.url),
  check: (s, p) => s.check?.(accountOf(p)),
  related: (s, p) => s.related?.(p.song, { continuation: p.continuation }),
  station: (s, p) => s.station?.(p.seed, { continuation: p.continuation }),
  home: (s, p) => s.home?.({ continuation: p.continuation }),
  match: (s, p) => s.match?.(p.song, { picture: p.picture === true }),
  identify: (s, p) => s.identify?.(p.song),
  played: (s, p) => s.played?.({ song: p.song, at: p.at, seconds: p.seconds, ...accountOf(p) }),
  playedMany: (s, p) => s.playedMany?.((Array.isArray(p.plays) ? p.plays : [])
    .map((x: any) => ({ song: x?.song, at: x?.at, seconds: x?.seconds, ...accountOf(x) }))),
  liked: (s, p) => s.liked?.({ song: p.song, on: p.on, ...accountOf(p) }),
  playing: (s, p) => s.playing?.({ song: p.song, ...accountOf(p) }),
  list: (s, p) => s.list?.({ continuation: p.continuation, ...librariesOf(p) }),
  playlists: (s, p) => s.playlists?.({ continuation: p.continuation }),
  playlist: (s, p) => s.playlist?.(String(p.id ?? ""), { continuation: p.continuation }),
  browse: (s, p) => s.browse?.({ continuation: p.continuation,
                                 ...(typeof p.artist === "string" ? { artist: p.artist } : {}),
                                 ...(typeof p.album === "string" ? { album: p.album } : {}), ...librariesOf(p) }),
  libraries: (s) => s.libraries?.(),
};
const sources = new Map<string, SourceDef>();
const listeners = new Map<string, ((p: unknown) => void)[]>();
const storagePath = join(dataDir, "storage.json");
let storage: Record<string, unknown> = {};
try { if (existsSync(storagePath)) storage = JSON.parse(readFileSync(storagePath, "utf8")); } catch {}

let settings: Record<string, unknown> = {};
let accounts: Record<string, Record<string, unknown>> = {};
let blank: Record<string, unknown> = {};
let instance = { id: String(manifest.id ?? ""), name: String(manifest.name ?? "") };
const settingsListeners: ((key: string, value: unknown, account?: string) => void)[] = [];
const objectOr = (v: unknown): Record<string, any> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, any> : {};
function accountValue(account: string, k: string): unknown {
  const mine = objectOr(accounts[account]);
  return Object.prototype.hasOwnProperty.call(mine, k) ? mine[k] : blank[k];
}
function tell(k: string, v: unknown, account?: string) {
  for (const cb of settingsListeners) {
    try { if (account === undefined) cb(k, v); else cb(k, v, account); }
    catch (e) { notifyParent("log", { msg: "settings handler error: " + String(e) }); }
  }
}
function applySettings(params: unknown) {
  const p = objectOr(params);
  const inst = objectOr(p.instance);
  if (typeof inst.id === "string" && inst.id) instance = { id: inst.id, name: typeof inst.name === "string" ? inst.name : inst.id };
  const next = objectOr(p.values);
  const keys = new Set([...Object.keys(settings), ...Object.keys(next)]);
  const prev = settings;
  settings = { ...next };
  for (const k of keys) if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) tell(k, next[k]);
  const was = { accounts, blank };
  accounts = objectOr(p.accounts);
  blank = objectOr(p.blank);
  for (const a of new Set([...Object.keys(was.accounts), ...Object.keys(accounts)])) {
    const before = objectOr(was.accounts[a]);
    for (const k of new Set([...Object.keys(before), ...Object.keys(objectOr(accounts[a])), ...Object.keys(blank)])) {
      const old = Object.prototype.hasOwnProperty.call(before, k) ? before[k] : was.blank[k];
      const now = accountValue(a, k);
      if (JSON.stringify(old) !== JSON.stringify(now)) tell(k, now, a);
    }
  }
}

interface DefinitionRuntime { handlers(): Record<string, unknown>; request(name: string, values?: Record<string, unknown>): Promise<unknown>;
                            playing(track: Record<string, unknown>): Promise<boolean> }
let definitionRt: DefinitionRuntime | null = null;
function needDefinition(): DefinitionRuntime {
  if (!definitionRt) throw new Error("melo: this plugin has no entry.definition");
  return definitionRt;
}

const melo = {
  get instance() { return { ...instance }; },
  definition: {
    handlers: (): Record<string, unknown> => needDefinition().handlers(),
    request: (name: string, values?: Record<string, unknown>): Promise<unknown> => needDefinition().request(name, values),
  },
  registerSource(def: SourceDef) {
    if (!caps.includes("source")) throw new Error('melo: registerSource needs "source" in capabilities');
    for (const r of roles) {
      const need = ROLE_NEEDS[r];
      if (!need || typeof def[need] === "function") continue;
      const msg = `melo: a ${r} source needs ${need}`;
      if (rolesDeclared) throw new Error(msg);
      notifyParent("log", { msg });
    }
    sources.set(String(def.id), def);
  },
  settings: {
    get: (k: string, account?: string) => typeof account === "string" ? accountValue(account, k) : settings[k],
    all: (): Record<string, unknown> => ({ ...settings }),
    set: (k: string, v: unknown, account?: string): Promise<void> =>
      callParent("settings/set", { key: k, value: v, ...(typeof account === "string" ? { account } : {}) })
        .then(() => undefined),
    on(type: string, cb: (key: string, value: unknown, account?: string) => void) {
      if (type === "changed") settingsListeners.push(cb);
    },
  },
  player: {
    on(type: string, cb: (p: unknown) => void) {
      if (!caps.includes("events")) throw new Error('melo: player.on needs "events" in capabilities');
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type)!.push(cb);
    },
  },
  storage: {
    get: (k: string) => storage[k],
    set: (k: string, v: unknown) => {
      storage[k] = v;
      writeFileAtomic(storagePath, JSON.stringify(storage));
    },
  },
  auth: {
    browserStorage: (origin: string, key: string): Promise<string | null> =>
      callParent("auth/browserStorage", { origin, key }).then((r) => (r?.value ?? null) as string | null),
    browserStorageAll: (origin: string, key: string): Promise<string[]> =>
      callParent("auth/browserStorageAll", { origin, key }).then((r) => (r?.values ?? []) as string[]),
    browserCookie: (origin: string, name: string): Promise<string | null> =>
      callParent("auth/browserCookie", { origin, key: name }).then((r) => (r?.value ?? null) as string | null),
    approve: (url: string): Promise<void> => callParent("auth/approve", { url }).then(() => undefined),
  },
  log: (...a: unknown[]) => notifyParent("log", { msg: a.map(String).join(" ") }),
  setName: (name: string) => notifyParent("named", { name: String(name ?? "") }),
};

const readBrowser = ({ origin, key, kind }: { origin: string; key: string; kind: "cookie" | "storage" }) =>
  kind === "cookie" ? melo.auth.browserCookie(origin, key) : melo.auth.browserStorage(origin, key);

let firstLine: (() => void) | null = null;
const settingsReady = new Promise<void>((r) => { firstLine = r; });
const input = createInterface({ input: process.stdin });
input.on("close", () => process.exit(0));
input.on("line", (line) => {
  const done = firstLine;
  firstLine = null;
  void onLine(line);
  done?.();
});
await settingsReady;

try {
  if (trying) { }
  else if (typeof manifest.entry?.definition === "string") {
    const { loadDefinition } = await import("./plugins/definition/host");
    definitionRt = await loadDefinition({
      dir: pluginDir, manifest, fetch: ((input: any, init?: any) => allowlistedFetch(input, init)) as typeof fetch,
      settings: { get: (k: string, account?: string) => melo.settings.get(k, account) }, storage: melo.storage,
      browser: readBrowser,
    });
  }
  if (trying) { }
  else if (typeof manifest.entry?.sidecar === "string") {
    const mod = await import(pathToFileURL(join(pluginDir, manifest.entry.sidecar)).href);
    if (typeof mod.default !== "function")
      throw new Error("plugin has no default-exported activate(melo) function");
    await mod.default(melo);
  } else if (definitionRt) {
    melo.registerSource(definitionRt.handlers() as SourceDef);
  }
  if (!trying && definitionRt && caps.includes("events")) {
    const rt = definitionRt;
    melo.player.on("trackChanged", (p: unknown) => rt.playing((p as { track?: any })?.track ?? {}).then(() => undefined));
  }
} catch (e) {
  const err = e as Error;
  if (err?.stack) notifyParent("log", { msg: err.stack });
  notifyParent("fatal", { error: String(err?.message || e).split("\n")[0] });
  process.exit(1);
}
notifyParent("registered", {
  sources: [...sources.values()].map((s) => ({
    id: s.id,
    name: s.name,
    download: typeof s.download === "boolean" ? s.download
      : (typeof manifest.source?.download === "boolean" ? manifest.source.download : true),
    video: typeof s.video === "boolean" ? s.video
      : (typeof manifest.source?.video === "boolean" ? manifest.source.video : false),
    ...(typeof s.signUrl === "function" ? { signs: true } : {}),
    ...(typeof s.liked === "function" ? { likes: true } : {}),
    ...(typeof s.check === "function" ? { checks: true } : {}),
    ...(typeof s.playlists === "function" && typeof s.playlist === "function" ? { playlists: true } : {}),
    ...(typeof s.browse === "function" ? { browses: true } : {}),
    ...(typeof s.libraries === "function" ? { libraries: true } : {}),
    ...(typeof s.home === "function" ? { homes: true } : {}),
    ...(typeof s.artist === "function" ? { artists: true } : {}),
    ...(typeof s.album === "function" ? { albums: true } : {}),
  })),
  events: [...listeners.keys()],
});

async function onLine(line: string) {
  if (!line.trim()) return;
  let msg: any;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "settings" && msg.id === undefined) { applySettings(msg.params); return; }
  if (msg.method === "ping" && msg.id !== undefined) { send({ jsonrpc: "2.0", id: msg.id, result: {} }); return; }
  if (msg.method === undefined && msg.id !== undefined && parentPending.has(msg.id)) {
    const pend = parentPending.get(msg.id)!;
    parentPending.delete(msg.id);
    clearTimeout(pend.timer);
    if (msg.error) pend.reject(new Error(msg.error.message));
    else pend.resolve(msg.result);
    return;
  }
  const reply = (body: object) => send({ jsonrpc: "2.0", id: msg.id, ...body });
  try {
    const call = typeof msg.method === "string" && msg.method.startsWith("source/")
      ? msg.method.slice("source/".length) : "";
    if (Object.hasOwn(ROLE_CALLS, call)) {
      const s = sources.get(msg.params.sourceId);
      if (!s) throw new Error(`unknown source ${msg.params.sourceId}`);
      if (typeof (s as any)[call] !== "function") {
        reply({ error: { code: -32601, message: `${msg.params.sourceId} has no ${call}` } });
        return;
      }
      reply({ result: await ROLE_CALLS[call](s, msg.params) });
    } else if (msg.method === "try/run" && trying) {
      const { tryDraft } = await import("./plugins/definition/host");
      reply({ result: await tryDraft(msg.params?.definition, msg.params?.ask ?? {}, {
        manifest, fetch: ((input: any, init?: any) => allowlistedFetch(input, init)) as typeof fetch,
        settings: { get: (k: string, account?: string) => melo.settings.get(k, account) }, storage: melo.storage,
        browser: readBrowser,
      }) });
    } else if (msg.method === "try/probe" && trying) {
      const { probeServer } = await import("./plugins/definition/host");
      reply({ result: await probeServer(String(msg.params?.address ?? ""),
                                        ((input: any, init?: any) => allowlistedFetch(input, init)) as typeof fetch) });
    } else if (msg.method === "event") {
      for (const cb of listeners.get(msg.params.type) ?? []) {
        try { await cb(msg.params.payload); } catch (e) { melo.log("event handler error:", String(e)); }
      }
      reply({ result: {} });
    } else {
      reply({ error: { code: -32601, message: `unknown method ${msg.method}` } });
    }
  } catch (e) {
    const setting = (e as { setting?: unknown })?.setting;
    reply({ error: { code: -32000, message: String(e),
                     ...(typeof setting === "string" && setting ? { data: { setting: setting.slice(0, 100) } } : {}) } });
  }
}
