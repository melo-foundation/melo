// melo plugin host: runs one third-party plugin in an isolated Node child
// process. The sidecar launches it with Node's --permission flags, so the
// plugin's filesystem reach is its own folder + data dir, with no child
// processes or native addons. On top of that:
//   1. network reaches the plugin only through an allowlisted fetch (the
//      manifest's `network` domains), tunnelled to the sidecar over fd 3;
//      socket modules are withheld unless the user grants `rawNetwork`
//      (declaring it is not enough).
//   2. everything the plugin does reaches melo only through the `melo` API
//      object below.
// stdout carries JSON-RPC to the sidecar; plugin logging goes to stderr, which
// the parent forwards prefixed.
import { readFileSync, existsSync } from "fs";
import { writeFileAtomic } from "./atomic";
import { join } from "path";
import { pathToFileURL } from "url";
import { createInterface } from "readline";
import * as moduleApi from "node:module";
import { Socket, isIP } from "net";
import { connect as tlsConnect } from "tls";
import { ChannelClient } from "./plugins/channel";
import type { PluginGrants } from "./plugins/permissions";
import { networkHostAllowed } from "./plugins/hosts";

const EMPTY_GRANTS: PluginGrants = { ui: false, rawNetwork: false, intercept: [], browserStorage: [], storageSeen: [] };

const [pluginDir, dataDir, grantsArg] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(join(pluginDir, "manifest.json"), "utf8"));

function readGrants(raw: string | undefined): PluginGrants {
  if (!raw) return EMPTY_GRANTS;
  try { return { ...EMPTY_GRANTS, ...JSON.parse(raw) }; }
  catch { return EMPTY_GRANTS; }
}
const grants = readGrants(grantsArg);

// --- builtin modules ---
// A plugin may load only these builtins; rawNetwork adds the socket modules.
// Everything else (child_process, module, vm, v8, inspector, worker_threads,
// internals such as _http_client) reaches processes, the network or the
// loader, and is refused.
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
  // module.registerHooks needs Node 22.15 or 23.5; without it the builtin
  // allowlist can't install.
  process.stderr.write("melo: plugin builtin module allowlist not installed: this Node has no module.registerHooks; use Node 22.22.2 or newer\n");
}
// process.getBuiltinModule() skips resolve hooks, so it gets the same allowlist.
const hostGetBuiltin = (process as any).getBuiltinModule?.bind(process);
if (hostGetBuiltin) {
  (process as any).getBuiltinModule = (id: string) => {
    const refused = builtinRefusal(String(id));
    if (refused) throw new Error(refused);
    return hostGetBuiltin(id);
  };
}
// os is allowed for its constants and platform facts; setPriority reaches other processes.
{
  const os = (moduleApi as any).createRequire(import.meta.url)("os");
  os.setPriority = () => { throw new Error("melo: os.setPriority is not available to this plugin"); };
  (moduleApi as any).syncBuiltinESMExports();
}

// allowlisted fetch: the manifest's `network` domains are the only hosts a
// plugin may reach through fetch (subdomain wildcards supported).
const allow: string[] = manifest.permissions?.network ?? [];
const hostAllowed = (host: string): boolean => networkHostAllowed(allow, host);
// One Request is built from the caller's arguments and that same object is
// fetched, so the URL checked is the URL fetched. The constructors are held
// from before the plugin loads, which could replace the globals.
const HostRequest = globalThis.Request, HostURL = globalThis.URL;
function checkedRequest(input: any, init?: any): Request {
  const req = new HostRequest(input, init);
  const u = new HostURL(req.url);
  if (u.protocol !== "https:" && u.protocol !== "http:")
    throw new Error(`melo: ${u.protocol} URLs are not available to this plugin`);
  if (!hostAllowed(u.hostname))
    throw new Error(`melo: ${u.hostname} is not in this plugin's manifest network allowlist`);
  return req;
}
const realFetch = globalThis.fetch;

// Without rawNetwork every connection is a tunnel over fd 3 (plugins/channel.ts):
// the sidecar checks each host and address and makes the connection. TLS ends here.
const dispatcher = grants.rawNetwork ? undefined : channelDispatcher();
function channelDispatcher(): object | null {
  const k1 = Symbol.for("undici.globalDispatcher.1"), k2 = Symbol.for("undici.globalDispatcher.2");
  new HostRequest("http://melo.invalid/");   // loads Node's undici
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
  // fetch without the dispatcher option, and Node's other clients, go the same way;
  // Node 26 keeps the old interface in slot 1 as a wrapper around slot 2
  if (g[k2] !== undefined) {
    g[k2] = agent;
    const Wrapper = g[k1]?.constructor;
    g[k1] = typeof Wrapper === "function" && Wrapper !== Agent ? new Wrapper(agent) : agent;
  } else g[k1] = agent;
  return agent;
}
// Redirects are followed here, one checked hop at a time, at most 20 as in fetch.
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
// WebSocket bypasses the fetch allowlist, so withhold the global unless the
// plugin granted rawNetwork (same policy as the low-level socket modules).
if (!grants.rawNetwork) {
  (globalThis as any).WebSocket = function () {
    throw new Error("melo: WebSocket is not available to this plugin (rawNetwork is not granted)");
  };
  // In-realm patching like this and the fetch wrapper only stops honest
  // mistakes: the plugin can reach anything this realm can. The --permission
  // flags on the child are what stop fs, child_process and process.binding;
  // anything that must hold belongs behind a flag or in the parent process.
}

// A plugin may signal only its own process.
{
  const hostKill = process.kill.bind(process);
  process.kill = ((pid: number, signal?: string | number) => {
    if (Number(pid) !== process.pid) throw new Error("melo: a plugin may signal only its own process");
    return hostKill(pid, signal);
  }) as typeof process.kill;
  // process.kill's binding; it skips the wrapper above
  const hostRawKill = (process as any)._kill.bind(process);
  (process as any)._kill = (pid: number, signal: number) => {
    if (Number(pid) !== process.pid) throw new Error("melo: a plugin may signal only its own process");
    return hostRawKill(pid, signal);
  };
}

// --- NDJSON JSON-RPC bridge to the sidecar parent ---
function send(msg: object) { process.stdout.write(JSON.stringify(msg) + "\n"); }
function notifyParent(method: string, params: unknown) { send({ jsonrpc: "2.0", method, params }); }

// Requests the plugin makes of the parent (e.g. reading a browser's storage,
// which this sandboxed child cannot reach itself). The parent replies on stdin
// with the matching id and no method; parent-initiated requests always carry a
// method, so the two never collide.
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

// A plugin that console.log()s (well-meant debugging) would otherwise corrupt
// the NDJSON protocol on stdout — route all console output to the parent as a
// log message. (The parent also ignores any non-JSON stdout line defensively.)
for (const k of ["log", "info", "warn", "error", "debug"] as const)
  (console as any)[k] = (...a: unknown[]) => notifyParent("log", { msg: a.map(String).join(" ") });

// One misbehaving async listener must not take down the whole plugin host —
// forward the failure to the parent instead of letting Node abort the process.
process.on("unhandledRejection", (reason) =>
  notifyParent("log", { msg: "unhandled rejection: " + String(reason) }));

// --- the `melo` API handed to the plugin's activate() ---
type SourceDef = {
  id: string; name: string;
  search: (q: string, o: { continuation?: string }) => Promise<unknown>;
  resolveStream: (trackId: string) => Promise<unknown>;
};
const caps: string[] = Array.isArray(manifest.capabilities) ? manifest.capabilities : [];
const sources = new Map<string, SourceDef>();
const listeners = new Map<string, ((p: unknown) => void)[]>();
const storagePath = join(dataDir, "storage.json");
let storage: Record<string, unknown> = {};
try { if (existsSync(storagePath)) storage = JSON.parse(readFileSync(storagePath, "utf8")); } catch {}

// The plugin's own settings values (plugins.settings.<id>): the sidecar's first
// stdin line is a `settings` notification, read before activate(), and it sends
// another after every write.
let settings: Record<string, unknown> = {};
const settingsListeners: ((key: string, value: unknown) => void)[] = [];
function applySettings(values: unknown) {
  const next = values && typeof values === "object" && !Array.isArray(values)
    ? values as Record<string, unknown> : {};
  const keys = new Set([...Object.keys(settings), ...Object.keys(next)]);
  const prev = settings;
  settings = { ...next };
  for (const k of keys) {
    if (JSON.stringify(prev[k]) === JSON.stringify(next[k])) continue;
    for (const cb of settingsListeners) {
      try { cb(k, next[k]); } catch (e) { notifyParent("log", { msg: "settings handler error: " + String(e) }); }
    }
  }
}

const melo = {
  registerSource(def: SourceDef) {
    if (!caps.includes("source")) throw new Error('melo: registerSource needs "source" in capabilities');
    sources.set(String(def.id), def);
  },
  settings: {
    get: (k: string) => settings[k],
    all: (): Record<string, unknown> => ({ ...settings }),
    // Write one of the plugin's own settings (plugins.settings.<id>.<key>): the
    // parent persists it against the manifest schema and pushes the bag back, so
    // this plugin's `changed` listeners and QML's MeloUi.settings.values follow.
    set: (k: string, v: unknown): Promise<void> =>
      callParent("settings/set", { key: k, value: v }).then(() => undefined),
    on(type: string, cb: (key: string, value: unknown) => void) {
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
      // written whole then renamed, the user's alone: it may hold a sign-in
      writeFileAtomic(storagePath, JSON.stringify(storage));
    },
  },
  auth: {
    // The newest value the user's browser holds for one origin's localStorage
    // or sessionStorage under `key`, or null. Read-only, from a copy of the
    // browser's files. Only sites the user granted for this plugin resolve;
    // any other rejects. Private windows and unreadable stores read as null.
    // Prefer the site's own API sign-in (a token in a `text` setting); use this
    // only where the site has none.
    browserStorage: (origin: string, key: string): Promise<string | null> =>
      callParent("auth/browserStorage", { origin, key }).then((r) => (r?.value ?? null) as string | null),
    // Every distinct value the browser holds for origin+key across all tabs and
    // stores (the single-value call returns only the newest tab's). The plugin
    // chooses — e.g. the unexpired token when another tab's has gone stale.
    browserStorageAll: (origin: string, key: string): Promise<string[]> =>
      callParent("auth/browserStorageAll", { origin, key }).then((r) => (r?.values ?? []) as string[]),
  },
  log: (...a: unknown[]) => notifyParent("log", { msg: a.map(String).join(" ") }),
};

// --- boot the plugin, then serve requests from the parent ---
// stdin is read from the start: replies to calls activate() makes of the parent
// arrive while it runs. Exit with the sidecar: a plugin holding a timer would
// keep this running.
let firstLine: (() => void) | null = null;
const settingsReady = new Promise<void>((r) => { firstLine = r; });
const input = createInterface({ input: process.stdin });
input.on("close", () => process.exit(0));
input.on("line", (line) => {
  const done = firstLine;
  firstLine = null;
  void onLine(line);   // a `settings` line applies synchronously
  done?.();
});
await settingsReady;

// A load failure (bad entry, syntax error, throwing activate()) is reported
// as a structured `fatal` message so the parent can mark the plugin failed,
// rather than dying with a bare stack trace.
const entry = pathToFileURL(join(pluginDir, manifest.entry.sidecar)).href;
try {
  const mod = await import(entry);
  if (typeof mod.default !== "function")
    throw new Error("plugin has no default-exported activate(melo) function");
  await mod.default(melo);
} catch (e) {
  // the settings row shows one line; the stack goes to the log
  const err = e as Error;
  if (err?.stack) notifyParent("log", { msg: err.stack });
  notifyParent("fatal", { error: String(err?.message || e).split("\n")[0] });
  process.exit(1);
}
notifyParent("registered", {
  sources: [...sources.values()].map((s) => ({ id: s.id, name: s.name })),
  events: [...listeners.keys()],
});

async function onLine(line: string) {
  if (!line.trim()) return;
  let msg: any;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "settings" && msg.id === undefined) { applySettings(msg.params?.values); return; }
  // a reply to a request this plugin made of the parent (no method, our id)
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
    if (msg.method === "source/search") {
      const s = sources.get(msg.params.sourceId);
      if (!s) throw new Error(`unknown source ${msg.params.sourceId}`);
      reply({ result: await s.search(msg.params.query, { continuation: msg.params.continuation }) });
    } else if (msg.method === "source/resolveStream") {
      const s = sources.get(msg.params.sourceId);
      if (!s) throw new Error(`unknown source ${msg.params.sourceId}`);
      reply({ result: await s.resolveStream(msg.params.trackId) });
    } else if (msg.method === "event") {
      // await each handler so an async throw is caught here, not as a
      // process-killing unhandled rejection
      for (const cb of listeners.get(msg.params.type) ?? []) {
        try { await cb(msg.params.payload); } catch (e) { melo.log("event handler error:", String(e)); }
      }
      reply({ result: {} });
    } else {
      reply({ error: { code: -32601, message: `unknown method ${msg.method}` } });
    }
  } catch (e) {
    reply({ error: { code: -32000, message: String(e) } });
  }
}
