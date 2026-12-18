export const PROBE_MS = 5000;
export const PROBE_MAX = 2 * 1024 * 1024;
export const API_PATHS = ["/openapi.json", "/swagger.json", "/swagger/v1/swagger.json", "/api-docs", "/api-docs/openapi.json",
                          "/v3/api-docs", "/api/openapi.json", "/docs/openapi.json", "/.well-known/openapi.json"];
const MAX_OPS = 40;

export interface ProbeOp { label: string; url: string }
export interface ProbeAnswer {
  status?: number;
  scheme?: string;
  signIn?: "password" | "token";
  api?: string;
  gets?: number;
  search: ProbeOp[];
  stream: ProbeOp[];
  error?: string;
}

export function signInOf(header: string | null | undefined): { scheme?: string; signIn?: "password" | "token" } {
  const m = /^\s*([A-Za-z][\w!#$%&'*+.^`|~-]*)/.exec(header ?? "");
  if (!m) return {};
  const scheme = m[1];
  const s = scheme.toLowerCase();
  return { scheme, ...(s === "basic" ? { signIn: "password" as const } : s === "bearer" ? { signIn: "token" as const } : {}) };
}

const SEARCH_NAMES = ["query", "q", "search", "searchterm", "term", "keyword", "keywords", "text", "searchquery", "searchstring"];
const ID_NAMES = ["id", "itemid", "trackid", "songid", "mediaid", "fileid", "audioid", "ratingkey", "uuid", "guid", "key"];
const idLike = (n: string) => ID_NAMES.includes(n.toLowerCase()) || /id$/i.test(n);
const STREAMY = /\/(stream|audio|download|play|file|media|universal)(?=[/.?]|$)/i;

type Param = { name: string; in: string };

function param(doc: any, p: any): Param | null {
  if (p && typeof p.$ref === "string") {
    const m = /^#\/(components\/parameters|parameters)\/(.+)$/.exec(p.$ref);
    const parts = m ? m[1].split("/") : [];
    let at: any = doc;
    for (const k of parts) at = at?.[k];
    p = m ? at?.[decodeURIComponent(m[2]).replace(/~1/g, "/").replace(/~0/g, "~")] : null;
  }
  return p && typeof p.name === "string" && typeof p.in === "string" ? { name: p.name, in: p.in } : null;
}

function basePath(doc: any, docUrl: string): string {
  let raw = "";
  if (typeof doc.swagger === "string") raw = typeof doc.basePath === "string" ? doc.basePath : "";
  else if (Array.isArray(doc.servers) && typeof doc.servers[0]?.url === "string" && !/[{}]/.test(doc.servers[0].url)) {
    try {
      const u = new URL(doc.servers[0].url, docUrl);
      if (u.origin !== new URL(docUrl).origin) return "";
      raw = u.pathname;
    } catch { raw = ""; }
  }
  return raw.replace(/\/+$/, "");
}

export function apiOperations(doc: unknown, docUrl: string, address: string): { gets: number; search: ProbeOp[]; stream: ProbeOp[] } {
  const d = doc as any;
  const out = { gets: 0, search: [] as ProbeOp[], stream: [] as ProbeOp[] };
  if (!d || typeof d !== "object" || !d.paths || typeof d.paths !== "object") return out;
  const origin = new URL(docUrl).origin;
  const server = address.replace(/\/+$/, "");
  const base = basePath(d, docUrl);
  for (const [path, item] of Object.entries(d.paths as Record<string, any>)) {
    const get = item?.get;
    if (!get || typeof get !== "object" || !path.startsWith("/")) continue;
    out.gets++;
    const full = origin + base + path;
    if (full.toLowerCase().indexOf(server.toLowerCase()) !== 0) continue;
    const rest = full.slice(server.length);
    if (rest && !rest.startsWith("/")) continue;
    const params = new Map<string, Param>();
    for (const p of [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(get.parameters) ? get.parameters : [])]) {
      const q = param(d, p);
      if (q) params.set(`${q.in}:${q.name}`, q);
    }
    const inPath = [...rest.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]);
    const query = [...params.values()].filter((p) => p.in === "query").map((p) => p.name);
    const search = query.find((n) => SEARCH_NAMES.includes(n.toLowerCase()));
    if (!inPath.length && search) {
      const tail = `${rest}?${encodeURIComponent(search)}={query}`;
      out.search.push({ label: rest, url: `{server}${tail}` });
    }
    if (inPath.length === 1 && idLike(inPath[0])) {
      const tail = rest.replace(`{${inPath[0]}}`, "{id}");
      out.stream.push({ label: tail, url: `{server}${tail}` });
    } else if (!inPath.length) {
      const id = query.find(idLike);
      if (id) {
        const tail = `${rest}?${encodeURIComponent(id)}={id}`;
        out.stream.push({ label: rest, url: `{server}${tail}` });
      }
    }
  }
  const path = (o: ProbeOp) => o.label.split("?")[0];
  const first = (re: RegExp) => (a: ProbeOp, b: ProbeOp) => Number(re.test(path(b))) - Number(re.test(path(a)));
  out.search = out.search.sort(first(/search/i)).slice(0, MAX_OPS);
  out.stream = out.stream.sort(first(STREAMY)).slice(0, MAX_OPS);
  return out;
}

async function capped(res: Response): Promise<string | null> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > PROBE_MAX) { try { await reader.cancel(); } catch { } return null; }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export function serviceDesc(linkHeader: string | null | undefined, html: string, base: string): string {
  const abs = (href: string) => { try { return new URL(href, base).href; } catch { return ""; } };
  for (const part of String(linkHeader ?? "").split(/,(?=\s*<)/)) {
    const m = /^\s*<([^>]*)>(.*)$/.exec(part);
    if (m && /;\s*rel\s*=\s*"?(?:[^";]*\s)?service-desc(?:\s[^";]*)?"?/i.test(m[2])) return abs(m[1]);
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/\brel\s*=\s*["']?[^"'>]*\bservice-desc\b/i.test(tag)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    if (href) return abs(href[1] ?? href[2] ?? href[3]);
  }
  return "";
}

export async function probeServer(address: string, fetcher: typeof fetch): Promise<ProbeAnswer> {
  const out: ProbeAnswer = { search: [], stream: [] };
  let u: URL;
  try { u = new URL(address); } catch { return { ...out, error: "Not an address." }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ...out, error: "Not an address." };
  const signal = AbortSignal.timeout(PROBE_MS);
  const get = (url: string) => fetcher(url, { method: "GET", headers: { Accept: "application/json" }, signal });
  const root = address.replace(/[?#].*$/, "").replace(/\/+$/, "");
  let desc = "";
  try {
    const res = await get(root + "/");
    out.status = res.status;
    if (res.status === 401) Object.assign(out, signInOf(res.headers.get("www-authenticate")));
    const html = res.status >= 200 && res.status < 300 && /html/i.test(res.headers.get("content-type") ?? "") ? await capped(res) ?? "" : "";
    if (!html) { try { await res.body?.cancel(); } catch { } }
    desc = serviceDesc(res.headers.get("link"), html, root + "/");
  } catch (e) {
    const said = String((e as Error)?.message ?? "");
    out.error = /^melo: /.test(said) ? said.slice(6) : "No answer.";
    return out;
  }
  const places = [...new Set([...(desc ? [desc] : []), ...API_PATHS.map((p) => root + p), ...API_PATHS.map((p) => u.origin + p)])];
  for (const url of places) {
    if (signal.aborted) break;
    try {
      const res = await get(url);
      if (res.status < 200 || res.status > 299) { try { await res.body?.cancel(); } catch { } continue; }
      const text = await capped(res);
      if (!text) continue;
      const doc = JSON.parse(text);
      if (!doc || typeof doc !== "object" || (typeof doc.openapi !== "string" && typeof doc.swagger !== "string") || !doc.paths) continue;
      const ops = apiOperations(doc, url, root);
      out.api = new URL(url).pathname;
      out.gets = ops.gets;
      out.search = ops.search;
      out.stream = ops.stream;
      break;
    } catch { if (signal.aborted) break; }
  }
  return out;
}
