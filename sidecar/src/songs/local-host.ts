import { lookup as dnsLookup } from "dns/promises";
import { isIP } from "net";
import { embeddedV4, parseIPv6Bytes } from "../plugins/net-proxy";

export const LATENCY_SAMPLES = 5, LATENCY_MIN = 3, LATENCY_LOCAL_MS = 5;

function v4Local(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

export function isLocalAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4Local(ip);
  if (isIP(ip) !== 6) return false;
  const b = parseIPv6Bytes(ip);
  if (!b) return false;
  if (b.slice(0, 15).every((x) => x === 0) && b[15] === 1) return true;
  const v4 = embeddedV4(b);
  if (v4) return v4Local(v4.join("."));
  const w0 = (b[0] << 8) | b[1];
  return (w0 & 0xfe00) === 0xfc00 || (w0 & 0xffc0) === 0xfe80;
}

export function nearByLatency(samples: number[]): boolean {
  const last = samples.slice(-LATENCY_SAMPLES);
  if (last.length < LATENCY_MIN) return false;
  const sorted = [...last].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return median <= LATENCY_LOCAL_MS;
}

export type LookupAll = (host: string) => Promise<string[]>;

export interface LocalHosts {
  url(u: string): Promise<boolean>;
  noteConnect(host: string, ms: number): void;
}

const hostOf = (h: string) => h.toLowerCase().replace(/^\[(.*)\]$/, "$1");

export function localHosts(lookup: LookupAll): LocalHosts {
  const byAddress = new Map<string, Promise<boolean>>();
  const connects = new Map<string, number[]>();
  const addressLocal = (host: string) => {
    let p = byAddress.get(host);
    if (!p) {
      p = isIP(host) ? Promise.resolve(isLocalAddress(host))
        : lookup(host).then((a) => a.length > 0 && a.every(isLocalAddress), () => false);
      byAddress.set(host, p);
    }
    return p;
  };
  return {
    async url(u) {
      let parsed: URL;
      try { parsed = new URL(u); } catch { return false; }
      if (parsed.protocol === "file:") return true;
      if (!["http:", "https:", "smb:"].includes(parsed.protocol) || !parsed.hostname) return false;
      const host = hostOf(parsed.hostname);
      const times = connects.get(host) ?? [];
      return times.length >= LATENCY_MIN ? nearByLatency(times) : addressLocal(host);
    },
    noteConnect(host, ms) {
      const h = hostOf(host);
      const list = connects.get(h) ?? [];
      list.push(ms);
      if (list.length > LATENCY_SAMPLES) list.shift();
      connects.set(h, list);
    },
  };
}

export const sessionHosts = localHosts(async (host) => (await dnsLookup(host, { all: true })).map((a) => a.address));
