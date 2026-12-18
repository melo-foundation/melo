import { currentPlan, describePlan, proxyFor } from "./proxy";

const DNS = new Set(["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL", "EAI_NONAME", "EAI_NODATA"]);
const TIMEOUT = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ESOCKETTIMEDOUT"]);
const TLS = /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|EPROTO$|ERR_SSL)/;

function chain(e: unknown): any[] {
  const out: any[] = [];
  for (let c: any = e; c && typeof c === "object" && out.length < 6; c = c.cause) {
    out.push(c);
    if (c instanceof AggregateError) for (const x of c.errors ?? []) if (out.length < 6) out.push(x);
  }
  return out;
}

const where = (c: any) => c.hostname ?? (c.address ? `${c.address}${c.port ? ":" + c.port : ""}` : "");

export function netCause(e: unknown): string {
  const all = chain(e);
  for (const c of all) {
    const code = String(c.code ?? ""), msg = String(c.message ?? "");
    if (/socks5|proxy/i.test(msg) || c.name === "SecureProxyConnectionError") {
      const line = msg.split("\n").find((l) => /socks5|proxy/i.test(l)) ?? msg.split("\n")[0];
      return `proxy: ${line.trim().slice(0, 200)}`;
    }
    if (DNS.has(code)) return `DNS: no address for ${c.hostname || where(c) || "the host"} (${code})`;
    if (code === "ECONNREFUSED") return `connection refused by ${where(c)}`;
    if (code === "ECONNRESET" || code === "UND_ERR_SOCKET" || code === "EPIPE")
      return `connection reset${where(c) ? ` by ${where(c)}` : ""} (${code})`;
    if (code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "ENETDOWN") return `no route to ${where(c)} (${code})`;
    if (TIMEOUT.has(code)) return `timed out: ${msg.split("\n")[0]}`;
    if (TLS.test(code)) return `TLS: ${msg.split("\n")[0]} (${code})`;
  }
  for (const c of all) {
    const m = /status code (\d{3})|HTTP Error (\d{3})|\b(\d{3}) (Too Many Requests|Forbidden)/.exec(String(c.message ?? ""));
    if (m) return `HTTP ${m[1] ?? m[2] ?? m[3]}`;
  }
  return "";
}

export function failureDetail(e: unknown): string {
  const msg = String((e as any)?.message ?? e).split("\n")[0];
  const cause = netCause(e);
  if (!cause || msg.includes(cause)) return msg;
  const plan = currentPlan();
  const via = proxyFor("https://www.youtube.com/", plan);
  const proxyHost = (u: string) => { try { const x = new URL(u); return `${x.hostname}:${x.port}`; } catch { return "-"; } };
  const atProxy = !cause.startsWith("proxy: ") && [plan.http, plan.https, plan.socks]
    .some((u) => u && cause.includes(proxyHost(u)));
  return `${msg}: ${atProxy ? "proxy: " : ""}${cause} [${via ? describePlan(plan) : `direct (${plan.from})`}]`;
}
