// The parent end of a plugin's network channel (channel.ts). It runs in the
// sidecar, out of the plugin's reach, and checks each OPEN: the host against
// the manifest's `network` list, and every address the host resolves to. A
// host that resolves to a loopback, private or link-local address is refused
// unless the manifest names that exact host.
import { connect, isIP, type Socket } from "net";
import { lookup as dnsLookup } from "dns/promises";
import type { Duplex } from "stream";
import { networkHostAllowed } from "./hosts";
import { CLOSE, DATA, FAIL, FrameReader, INITIAL_WINDOW, MAX_PAYLOAD, MAX_STREAMS, OK, OPEN, WINDOW,
         frame, parseTarget, windowFrame } from "./channel";

export type Lookup = (host: string) => Promise<string[]>;
const systemLookup: Lookup = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

export interface ProxyRoute {
  network: string[];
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

/** Loopback, private, link-local, CGNAT, multicast, reserved or unspecified. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4Private(ip);
  if (isIP(ip) !== 6) return true;
  const v6 = ip.toLowerCase();
  const mapped = /^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6) ?? /^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped) return v4Private(mapped[1]);
  if (v6 === "::" || v6 === "::1") return true;
  const first = parseInt(v6.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00      // fc00::/7 unique local
      || (first & 0xffc0) === 0xfe80      // fe80::/10 link-local
      || (first & 0xff00) === 0xff00      // ff00::/8 multicast
      || v6.startsWith("::ffff:") || v6.startsWith("::");
}

export type TargetCheck = { address: string } | { refuse: string; refused?: boolean };

/** The address a plugin may reach for host, or why not. */
export async function checkTarget(route: ProxyRoute, host: string, lookup: Lookup): Promise<TargetCheck> {
  if (!networkHostAllowed(route.network, host)) return { refuse: "not in the manifest network allowlist", refused: true };
  let addrs: string[];
  try { addrs = isIP(host) ? [host] : await lookup(host); }
  catch { return { refuse: "lookup failed" }; }
  if (addrs.length === 0) return { refuse: "lookup failed" };
  const named = route.network.some((p) => p.toLowerCase() === host);
  if (!named && addrs.some(isPrivateAddress)) return { refuse: "resolves to a local or private address", refused: true };
  return { address: addrs[0] };
}

interface Upstream {
  sock: Socket | null;
  open: boolean;
  closed: boolean;
  credit: number;        // bytes the plugin still accepts
  queue: Buffer[];       // upstream bytes waiting for credit
  ended: boolean;        // upstream finished; CLOSE once the queue drains
  recvLeft: number;      // bytes the plugin may still send
  consumed: number;      // written upstream since the last WINDOW
}

/** Serves one plugin's channel until it closes. Returns a function that closes it. */
export function serveChannel(ch: Duplex, route: ProxyRoute, lookup: Lookup = systemLookup): () => void {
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
    if (id <= lastId) return;                  // ids only grow; a replay is ignored
    lastId = id;
    if (streams.size >= MAX_STREAMS) { send(frame(id, FAIL, Buffer.from("too many streams"))); return; }
    const raw = payload.toString();
    const target = parseTarget(raw);
    if (!target) { send(frame(id, FAIL, Buffer.from("bad target"))); return; }
    const st: Upstream = { sock: null, open: false, closed: false, credit: INITIAL_WINDOW, queue: [],
                           ended: false, recvLeft: INITIAL_WINDOW, consumed: 0 };
    streams.set(id, st);
    const check = await checkTarget(route, target.host, lookup);
    if (st.closed || dead) return;
    if ("refuse" in check) {
      if (check.refused) route.onRefuse?.(raw, check.refuse);
      st.closed = true;
      streams.delete(id);
      send(frame(id, FAIL, Buffer.from(check.refuse)));
      return;
    }
    const sock = st.sock = connect({ host: check.address, port: target.port });
    sock.on("connect", () => { if (!st.closed) { st.open = true; send(frame(id, OK)); } });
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
    // OK and FAIL from the plugin mean nothing
  }, close);
  ch.on("data", (b: Buffer) => reader.push(b));
  ch.on("error", close);
  ch.on("close", close);
  return close;
}
