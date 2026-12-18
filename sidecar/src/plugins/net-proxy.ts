import { connect, isIP, type LookupFunction, type Socket } from "net";
import { lookup as dnsLookup } from "dns/promises";
import type { Duplex } from "stream";
import { networkHostAllowed, onServer, type ServerReach } from "./hosts";
import { CLOSE, DATA, FAIL, FrameReader, INITIAL_WINDOW, MAX_PAYLOAD, MAX_STREAMS, OK, OPEN, WINDOW,
         frame, parseTarget, windowFrame } from "./channel";

export type Lookup = (host: string) => Promise<string[]>;
const systemLookup: Lookup = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

export interface ProxyRoute {
  network: string[];
  server?: () => ServerReach | null;
  onRefuse?: (target: string, why: string) => void;
}

function v4Private(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && ip.split(".")[2] === "0")
    || (a === 198 && (b === 18 || b === 19));
}

export function parseIPv6Bytes(ip: string): Uint8Array | null {
  const s = ip.toLowerCase().split("%")[0];
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const words: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (i === parts.length - 1 && p.includes(".")) {
        if (isIP(p) !== 4) return null;
        const oct = p.split(".").map(Number);
        words.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
        words.push(parseInt(p, 16));
      }
    }
    return words;
  };
  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) return null;
  const words = halves.length === 2 ? [...left, ...new Array(missing).fill(0), ...right] : left;
  if (words.length !== 8) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) { out[i * 2] = words[i] >> 8; out[i * 2 + 1] = words[i] & 0xff; }
  return out;
}

function isV4CloudMetadata(a: number, b: number, c: number, d: number): boolean {
  return (a === 169 && b === 254 && c === 169 && d === 254)
      || (a === 169 && b === 254 && c === 170 && d === 2)
      || (a === 100 && b === 100 && c === 100 && d === 200);
}

export function isCloudMetadataAddress(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").trim();
  if (isIP(clean) === 4) {
    const [a, b, c, d] = clean.split(".").map(Number);
    return isV4CloudMetadata(a, b, c, d);
  }
  if (isIP(clean) !== 6) return false;
  const bytes = parseIPv6Bytes(clean);
  if (!bytes) return false;
  if (bytes[0] === 0xfd && bytes[1] === 0x00 && bytes[2] === 0x0e && bytes[3] === 0xc2
      && bytes.slice(4, 14).every((x) => x === 0) && bytes[14] === 0x02 && bytes[15] === 0x54)
    return true;
  const v4 = embeddedV4(bytes);
  return v4 !== null && isV4CloudMetadata(...v4);
}

export function embeddedV4(b: Uint8Array): [number, number, number, number] | null {
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return [b[12], b[13], b[14], b[15]];
  if (zero(0, 12)) return [b[12], b[13], b[14], b[15]];
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return [b[12], b[13], b[14], b[15]];
  if (b[0] === 0x20 && b[1] === 0x02) return [b[2], b[3], b[4], b[5]];
  return null;
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4Private(ip);
  if (isIP(ip) !== 6) return true;
  const b = parseIPv6Bytes(ip);
  if (!b) return true;
  const v4 = embeddedV4(b);
  if (v4) return v4Private(v4.join("."));
  const w0 = (b[0] << 8) | b[1], w1 = (b[2] << 8) | b[3];
  return w0 === 0
      || (w0 & 0xfe00) === 0xfc00
      || (w0 & 0xffc0) === 0xfe80
      || (w0 & 0xffc0) === 0xfec0
      || (w0 & 0xff00) === 0xff00
      || (w0 === 0x0064 && w1 === 0xff9b)
      || (w0 === 0x0100 && b.slice(2, 8).every((x) => x === 0))
      || (w0 === 0x2001 && w1 === 0x0000)
      || (w0 === 0x2001 && w1 === 0x0db8);
}

export type TargetCheck = { address: string; addresses: string[]; server?: true } | { refuse: string; refused?: boolean };

export async function checkTarget(route: ProxyRoute, host: string, lookup: Lookup, port = 0): Promise<TargetCheck> {
  const typed = onServer(route.server?.() ?? null, host, port);
  const listed = networkHostAllowed(route.network, host);
  if (!typed && !listed) return { refuse: "not in the manifest network allowlist", refused: true };
  let addrs: string[];
  try { addrs = isIP(host) ? [host] : await lookup(host); }
  catch { return { refuse: "lookup failed" }; }
  if (addrs.length === 0) return { refuse: "lookup failed" };
  if (addrs.some(isCloudMetadataAddress)) return { refuse: "resolves to a local or private address", refused: true };
  const byList = listed && !addrs.some(isPrivateAddress);
  if (!typed && !byList) return { refuse: "resolves to a local or private address", refused: true };
  return { address: addrs[0], addresses: addrs, ...(byList ? {} : { server: true as const }) };
}

function pinnedLookup(addrs: string[]): LookupFunction {
  const all = addrs.map((address) => ({ address, family: isIP(address) }));
  return ((_host: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => {
    if (opts?.all) cb(null, all);
    else cb(null, all[0].address, all[0].family);
  }) as unknown as LookupFunction;
}

interface Upstream {
  sock: Socket | null;
  host: string;
  port: number;
  server: boolean;
  open: boolean;
  closed: boolean;
  credit: number;
  queue: Buffer[];
  ended: boolean;
  recvLeft: number;
  consumed: number;
}

export type ChannelHandle = (() => void) & { recheck: () => void };

let connectTime: ((host: string, ms: number) => void) | undefined;
export function onConnectTime(fn: ((host: string, ms: number) => void) | undefined): void { connectTime = fn; }

export function serveChannel(ch: Duplex, route: ProxyRoute, lookup: Lookup = systemLookup): ChannelHandle {
  const streams = new Map<number, Upstream>();
  let lastId = 0, dead = false;
  const send = (b: Buffer) => { if (!dead) ch.write(b); };

  const finish = (id: number, st: Upstream, notify: boolean) => {
    if (st.closed) return;
    st.closed = true;
    streams.delete(id);
    st.sock?.destroy();
    if (notify) send(frame(id, CLOSE));
  };
  const flush = (id: number, st: Upstream) => {
    while (st.queue.length && st.credit > 0 && !st.closed) {
      const head = st.queue[0];
      const n = Math.min(head.length, st.credit, MAX_PAYLOAD);
      send(frame(id, DATA, head.subarray(0, n)));
      st.credit -= n;
      if (n === head.length) st.queue.shift(); else st.queue[0] = head.subarray(n);
    }
    if (st.closed) return;
    if (st.queue.length) st.sock?.pause();
    else if (st.ended) finish(id, st, true);
    else st.sock?.resume();
  };

  const onOpen = async (id: number, payload: Buffer) => {
    if (id <= lastId) return;
    lastId = id;
    if (streams.size >= MAX_STREAMS) { send(frame(id, FAIL, Buffer.from("too many streams"))); return; }
    const raw = payload.toString();
    const target = parseTarget(raw);
    if (!target) { send(frame(id, FAIL, Buffer.from("bad target"))); return; }
    const st: Upstream = { sock: null, host: target.host, port: target.port, server: false, open: false, closed: false,
                           credit: INITIAL_WINDOW, queue: [], ended: false, recvLeft: INITIAL_WINDOW, consumed: 0 };
    streams.set(id, st);
    let check = await checkTarget(route, target.host, lookup, target.port);
    if (st.closed || dead) return;
    if (!("refuse" in check) && check.server && !onServer(route.server?.() ?? null, target.host, target.port))
      check = { refuse: "not in the manifest network allowlist", refused: true };
    if ("refuse" in check) {
      if (check.refused) route.onRefuse?.(raw, check.refuse);
      st.closed = true;
      streams.delete(id);
      send(frame(id, FAIL, Buffer.from(check.refuse)));
      return;
    }
    st.server = check.server === true;
    const began = performance.now();
    const sock = st.sock = connect({ host: target.host, port: target.port, autoSelectFamily: true,
                                     lookup: pinnedLookup(check.addresses) });
    sock.on("connect", () => {
      connectTime?.(target.host, performance.now() - began);
      if (!st.closed) { st.open = true; send(frame(id, OK)); }
    });
    sock.on("data", (b: Buffer) => { st.queue.push(b); flush(id, st); });
    sock.on("end", () => { st.ended = true; flush(id, st); });
    sock.on("error", () => {
      if (st.closed) return;
      if (!st.open) { st.closed = true; streams.delete(id); send(frame(id, FAIL, Buffer.from("connect failed"))); }
      else finish(id, st, true);
    });
    sock.on("close", () => { if (!st.ended && st.open) { st.ended = true; flush(id, st); } });
  };

  const onData = (id: number, payload: Buffer) => {
    const st = streams.get(id);
    if (!st?.open || !st.sock) return;
    if (payload.length > st.recvLeft) { finish(id, st, true); return; }
    st.recvLeft -= payload.length;
    st.sock.write(payload, () => {
      if (st.closed) return;
      st.consumed += payload.length;
      if (st.consumed >= INITIAL_WINDOW / 4) {
        st.recvLeft += st.consumed;
        send(windowFrame(id, st.consumed));
        st.consumed = 0;
      }
    });
  };

  const recheck = () => {
    const server = route.server?.() ?? null;
    for (const [id, st] of streams) if (st.server && !onServer(server, st.host, st.port)) finish(id, st, true);
  };
  const close = () => {
    if (dead) return;
    dead = true;
    for (const [id, st] of streams) finish(id, st, false);
    ch.end(() => ch.destroy());
    setTimeout(() => ch.destroy(), 1000).unref();
  };
  const reader = new FrameReader((id, type, payload) => {
    if (type === OPEN) void onOpen(id, payload);
    else if (type === DATA) onData(id, payload);
    else if (type === WINDOW) {
      const st = streams.get(id);
      if (st && payload.length === 4) { st.credit += payload.readUInt32BE(0); flush(id, st); }
    } else if (type === CLOSE) {
      const st = streams.get(id);
      if (st) finish(id, st, false);
    }
  }, close);
  ch.on("data", (b: Buffer) => reader.push(b));
  ch.on("error", close);
  ch.on("close", close);
  return Object.assign(close, { recheck });
}
