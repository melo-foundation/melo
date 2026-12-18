import { isIP } from "net";
import { lookup } from "dns/promises";
import { isPrivateAddress } from "../plugins/net-proxy";

export async function publicUrl(raw: string): Promise<boolean> {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  return (u.protocol === "https:" || u.protocol === "http:") && await publicHost(u.hostname);
}

export async function publicHost(host: string): Promise<boolean> {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return false;
  if (isIP(h)) return !isPrivateAddress(h);
  try { return (await lookup(h, { all: true })).every((a) => !isPrivateAddress(a.address)); }
  catch { return true; }
}

export function secretLink(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  if (h !== "soundcloud.com" && !h.endsWith(".soundcloud.com")) return false;
  return u.pathname.split("/").filter(Boolean).slice(2).some((p) => /^s-[A-Za-z0-9_-]+$/.test(p));
}

const MAX_REDIRECTS = 10;

export async function fetchPublic(url: string, isPublic: (u: string) => Promise<boolean>,
                                  signal: AbortSignal, headers?: Record<string, string>): Promise<{ res: Response; url: string }> {
  for (let hop = 0; ; hop++) {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`melo: refused a ${u.protocol} stream url`);
    if (!(await isPublic(u.href))) throw new Error(`melo: refused a local or private address: ${u.hostname}`);
    const res = await fetch(u.href, { redirect: "manual", signal, headers });
    const to = res.headers.get("location");
    if (res.status < 300 || res.status > 399 || !to) return { res, url: u.href };
    await res.body?.cancel().catch(() => {});
    if (hop >= MAX_REDIRECTS) throw new Error("too many redirects");
    url = new URL(to, u.href).href;
  }
}
