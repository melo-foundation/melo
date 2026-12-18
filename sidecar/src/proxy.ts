import { createRequire } from "module";
import { BlockList, isIP } from "net";

const maxHeaderSize = 64 * 1024;

export type ProxyMode = "system" | "none" | "custom";

export interface ProxyPlan {
  from: string;
  http?: string;
  https?: string;
  socks?: string;
  bypass: string[];
}

const DIRECT: ProxyPlan = { from: "direct", bypass: [] };

export function proxyUrl(raw: string | undefined): string {
  let s = String(raw ?? "").trim();
  if (!s) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "http://" + s;
  try {
    const u = new URL(s);
    const scheme = u.protocol.toLowerCase();
    if (scheme === "socks5h:" || scheme === "socks:" || scheme === "socks4:" || scheme === "socks4a:") s = "socks5:" + s.slice(u.protocol.length);
    else if (scheme !== "http:" && scheme !== "https:" && scheme !== "socks5:") return "";
    return new URL(s).hostname ? s.replace(/\/+$/, "") : "";
  } catch { return ""; }
}

const isSocks = (u: string) => u.startsWith("socks5:");
const list = (v: string | undefined) => String(v ?? "").split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);

export function planFor(mode: ProxyMode | string | undefined, custom: string | undefined, env: NodeJS.ProcessEnv = process.env): ProxyPlan {
  if (mode === "none") return { from: "none", bypass: [] };
  if (mode === "custom") {
    const u = proxyUrl(custom);
    if (!u) return { from: "custom (no valid URL)", bypass: [] };
    return isSocks(u) ? { from: "custom", socks: u, bypass: [] } : { from: "custom", http: u, https: u, bypass: [] };
  }
  const http = proxyUrl(env.HTTP_PROXY || env.http_proxy), https = proxyUrl(env.HTTPS_PROXY || env.https_proxy);
  const all = proxyUrl(env.ALL_PROXY || env.all_proxy);
  if (http || https || all) {
    const socks = all && isSocks(all) ? all : undefined, plain = all && !isSocks(all) ? all : undefined;
    const h = http && !isSocks(http) ? http : plain, s = https && !isSocks(https) ? https : (h ?? plain);
    return { from: "env", http: h, https: s, socks: socks ?? [http, https].find((u) => u && isSocks(u)),
             bypass: list(env.NO_PROXY || env.no_proxy) };
  }
  const sh = proxyUrl(env.MELO_PROXY_HTTP), ss = proxyUrl(env.MELO_PROXY_HTTPS), sk = proxyUrl(env.MELO_PROXY_SOCKS);
  if (sh || ss || sk)
    return { from: env.MELO_PROXY_FROM || "system", http: sh || undefined, https: ss || undefined, socks: sk || undefined,
             bypass: list(env.MELO_PROXY_BYPASS) };
  return DIRECT;
}

const LOCAL = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
                           ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) LOCAL.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10]] as const) LOCAL.addSubnet(net, bits, "ipv6");
function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) return LOCAL.check(mapped[1], "ipv4");
  }
  return v === 4 ? LOCAL.check(ip, "ipv4") : LOCAL.check(ip, "ipv6");
}

const LOOPBACK_NAMES = new Set(["localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"]);

function bypassEntry(host: string, entry: string): boolean {
  let e = entry.toLowerCase().replace(/^[a-z]+:\/\//, "");
  if (e === "*") return true;
  if (e === "<local>") return !host.includes(".") && !isIP(host);
  if (e.startsWith("<")) return false;
  if (e.includes("/")) {
    const [net, bits] = e.split("/");
    const family = isIP(net), ip = isIP(host);
    if (!family || family !== ip) return false;
    const b = new BlockList();
    try { b.addSubnet(net, Number(bits), family === 6 ? "ipv6" : "ipv4"); } catch { return false; }
    return b.check(host, ip === 6 ? "ipv6" : "ipv4");
  }
  if (!e.startsWith("[") && (e.match(/:/g) ?? []).length === 1) e = e.split(":")[0];
  e = e.replace(/^\[|\]$/g, "");
  if (e.includes("*")) {
    const re = new RegExp("^" + e.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
    return re.test(host);
  }
  if (e.startsWith(".")) return host.endsWith(e) || host === e.slice(1);
  return host === e || host.endsWith("." + e);
}

export function bypassed(hostname: string, plan: Pick<ProxyPlan, "bypass">): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || LOOPBACK_NAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (isIP(host)) { if (isPrivateAddress(host)) return true; }
  else if (!host.includes(".")) return true;
  return plan.bypass.some((e) => bypassEntry(host, e));
}

export function proxyFor(url: string | URL, plan: ProxyPlan): string | null {
  let u: URL;
  try { u = typeof url === "string" ? new URL(url) : url; } catch { return null; }
  if (bypassed(u.hostname, plan)) return null;
  const scheme = u.protocol === "https:" || u.protocol === "wss:" ? plan.https : plan.http;
  return scheme ?? plan.socks ?? null;
}

export function describePlan(plan: ProxyPlan): string {
  const hide = (u?: string) => u ? u.replace(/\/\/[^@/]*@/, "//***@") : "";
  const parts = [["http", plan.http], ["https", plan.https], ["socks", plan.socks]]
    .filter(([, u]) => u).map(([k, u]) => `${k} ${hide(u)}`);
  return parts.length ? `${plan.from}: ${parts.join(", ")}${plan.bypass.length ? `; direct: ${plan.bypass.join(",")}` : ""}`
                      : `${plan.from}: direct`;
}

type Undici = any;
function undici(): Undici {
  return createRequire(createRequire(import.meta.url).resolve("jsdom"))("undici");
}

function routeDispatcher(u: Undici, opts: Record<string, unknown>) {
  class Route extends u.Dispatcher {
    plan: ProxyPlan = DIRECT;
    direct = new u.Agent(opts);
    proxies = new Map<string, any>();
    dispatch(o: any, handler: any): boolean {
      const p = proxyFor(String(o.origin), this.plan);
      if (!p) return this.direct.dispatch(o, handler);
      let d = this.proxies.get(p);
      if (!d) this.proxies.set(p, d = new u.ProxyAgent({ ...opts, uri: p }));
      return d.dispatch(o, handler);
    }
    setPlan(plan: ProxyPlan): void {
      const old = [...this.proxies.values()];
      this.proxies = new Map();
      this.plan = plan;
      for (const d of old) d.close().catch(() => { });
    }
    async close(): Promise<void> { await Promise.all([this.direct, ...this.proxies.values()].map((d) => d.close())); }
    async destroy(err?: Error): Promise<void> {
      await Promise.all([this.direct, ...this.proxies.values()].map((d) => d.destroy(err ?? null)));
    }
  }
  return new Route();
}

let globalRoute: any = null;
let keptRoute: any = null;
let current: ProxyPlan = DIRECT;

export function currentPlan(): ProxyPlan { return current; }

export function setUpFetch(env: NodeJS.ProcessEnv = process.env, plan?: ProxyPlan): boolean {
  const p = plan ?? inheritedPlan(env) ?? planFor("system", undefined, env);
  try {
    const u = undici();
    if (!globalRoute) {
      globalRoute = routeDispatcher(u, { maxHeaderSize });
      u.setGlobalDispatcher(globalRoute);
    }
    applyPlan(p);
    return !!(p.http || p.https || p.socks);
  } catch (e) {
    console.error(`[proxy] not used: ${String(e).split("\n")[0]}`);
    return false;
  }
}

function inheritedPlan(env: NodeJS.ProcessEnv): ProxyPlan | null {
  if (!env.MELO_PROXY_PLAN) return null;
  try { const p = JSON.parse(env.MELO_PROXY_PLAN); return Array.isArray(p?.bypass) ? p : null; } catch { return null; }
}

export function applyPlan(plan: ProxyPlan): void {
  current = plan;
  globalRoute?.setPlan(plan);
  keptRoute?.setPlan(plan);
  process.env.MELO_PROXY_PLAN = JSON.stringify(plan);
}

const PROXY_VARS = ["http_proxy", "https_proxy", "all_proxy", "no_proxy"];

export function ytdlpProxyEnv(args: string[], env: NodeJS.ProcessEnv, plan: ProxyPlan = current): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const k of PROXY_VARS) { delete out[k]; delete out[k.toUpperCase()]; }
  const target = args.find((a) => /^https?:\/\//i.test(a)) ?? "https://www.youtube.com/";
  const p = proxyFor(target, plan);
  if (!p) { out.no_proxy = out.NO_PROXY = "*"; return out; }
  const u = p.replace(/^socks5:/, "socks5h:");
  out.http_proxy = out.HTTP_PROXY = u;
  out.https_proxy = out.HTTPS_PROXY = u;
  out.no_proxy = out.NO_PROXY = "localhost,127.0.0.1,::1";
  return out;
}

export function undiciVersion(): string {
  try { return String(createRequire(createRequire(import.meta.url).resolve("jsdom"))("undici/package.json").version); }
  catch { return ""; }
}

let kept: typeof fetch | null | undefined;
export function keptAliveFetch(): typeof fetch | null {
  if (kept !== undefined) return kept;
  try {
    const u = undici();
    keptRoute = routeDispatcher(u, { keepAliveTimeout: 120_000, keepAliveMaxTimeout: 600_000, maxHeaderSize });
    keptRoute.setPlan(current);
    const dispatcher = keptRoute;
    kept = ((url: any, init?: any) => u.fetch(url, { ...init, dispatcher })) as typeof fetch;
  } catch {
    kept = null;
  }
  return kept;
}
