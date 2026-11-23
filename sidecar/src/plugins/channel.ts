// The plugin network channel: multiplexed tunnels over the plugin process's
// inherited fd 3. Contract: docs/plugins.md, "Network channel".
// This file is bundled into the plugin host: framing and the child side only.
import { Duplex } from "stream";

export const OPEN = 0, DATA = 1, CLOSE = 2, OK = 3, FAIL = 4, WINDOW = 5;
export const MAX_PAYLOAD = 65536;
export const INITIAL_WINDOW = 262144;
export const MAX_STREAMS = 64;
const HEADER = 9;

export function frame(id: number, type: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const out = Buffer.allocUnsafe(HEADER + payload.length);
  out.writeUInt32BE(id, 0);
  out[4] = type;
  out.writeUInt32BE(payload.length, 5);
  payload.copy(out, HEADER);
  return out;
}

export function windowFrame(id: number, n: number): Buffer {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(n, 0);
  return frame(id, WINDOW, b);
}

/** Splits a byte stream into frames; a malformed frame calls onError once and stops. */
export class FrameReader {
  private chunks: Buffer[] = [];
  private size = 0;
  private dead = false;
  constructor(private onFrame: (id: number, type: number, payload: Buffer) => void,
              private onError: (why: string) => void) {}

  push(chunk: Buffer): void {
    if (this.dead) return;
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size >= HEADER) {
      const head = this.peek(HEADER);
      const len = head.readUInt32BE(5);
      if (len > MAX_PAYLOAD || head[4] > WINDOW) {
        this.dead = true;
        this.chunks = [];
        this.onError(len > MAX_PAYLOAD ? "frame too large" : "unknown frame type");
        return;
      }
      if (this.size < HEADER + len) return;
      const all = this.take(HEADER + len);
      this.onFrame(all.readUInt32BE(0), all[4], all.subarray(HEADER));
      if (this.dead) return;
    }
  }

  private peek(n: number): Buffer {
    if (this.chunks[0].length < n) this.chunks = [Buffer.concat(this.chunks)];
    return this.chunks[0];
  }

  private take(n: number): Buffer {
    const first = this.peek(n);
    const out = first.subarray(0, n);
    if (first.length === n) this.chunks.shift();
    else this.chunks[0] = first.subarray(n);
    this.size -= n;
    return out;
  }
}

/** `host:port`, with an IPv6 literal in brackets. */
export function formatTarget(host: string, port: number): string {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

export function parseTarget(raw: string): { host: string; port: number } | null {
  const m = /^(?:\[([0-9a-fA-F:.]+)\]|([^:\[\]\s]+)):(\d{1,5})$/.exec(raw);
  if (!m) return null;
  const port = Number(m[3]);
  if (port < 1 || port > 65535) return null;
  return { host: (m[1] ?? m[2]).toLowerCase(), port };
}

/** One tunnel as the plugin sees it: a Duplex that undici and tls accept as a socket. */
export class TunnelStream extends Duplex {
  credit = INITIAL_WINDOW;
  private unacked = 0;
  private pending: { chunk: Buffer; cb: (e?: Error | null) => void } | null = null;
  peerClosed = false;

  constructor(readonly id: number, private out: (b: Buffer) => void, private onGone: (id: number) => void) {
    super({ allowHalfOpen: false });
  }

  // undici and tls call these on sockets; a tunnel has nothing to set
  setNoDelay() { return this; }
  setKeepAlive() { return this; }
  setTimeout() { return this; }
  ref() { return this; }
  unref() { return this; }

  override _write(chunk: Buffer, _enc: BufferEncoding, cb: (e?: Error | null) => void): void {
    this.pending = { chunk, cb };
    this.pump();
  }

  private pump(): void {
    while (this.pending && this.credit > 0 && !this.peerClosed) {
      const { chunk, cb } = this.pending;
      const n = Math.min(this.credit, MAX_PAYLOAD, chunk.length);
      this.out(frame(this.id, DATA, chunk.subarray(0, n)));
      this.credit -= n;
      if (n === chunk.length) { this.pending = null; cb(); }
      else this.pending.chunk = chunk.subarray(n);
    }
  }

  override _read(): void {
    // credit goes back once the reader has taken a quarter window
    if (this.unacked >= INITIAL_WINDOW / 4 && !this.peerClosed) {
      this.out(windowFrame(this.id, this.unacked));
      this.unacked = 0;
    }
  }

  override _final(cb: (e?: Error | null) => void): void { cb(); }

  override _destroy(err: Error | null, cb: (e?: Error | null) => void): void {
    if (!this.peerClosed) this.out(frame(this.id, CLOSE));
    this.peerClosed = true;
    this.onGone(this.id);
    if (this.pending) { this.pending.cb(err ?? new Error("melo: tunnel closed")); this.pending = null; }
    cb(err);
  }

  onWindow(n: number): void { this.credit += n; this.pump(); }

  onData(payload: Buffer): void {
    this.unacked += payload.length;
    this.push(payload);
  }

  onClose(): void {
    this.peerClosed = true;
    this.push(null);
    if (this.pending) { this.pending.cb(new Error("melo: tunnel closed")); this.pending = null; }
  }
}

/** The plugin's end of the channel. */
export class ChannelClient {
  private streams = new Map<number, TunnelStream>();
  private opening = new Map<number, (err: Error | null) => void>();
  private nextId = 1;
  private dead: Error | null = null;

  constructor(private ch: Duplex) {
    const reader = new FrameReader((id, type, payload) => this.onFrame(id, type, payload),
                                   (why) => this.fail(new Error(`melo: network channel: ${why}`)));
    ch.on("data", (b: Buffer) => reader.push(b));
    ch.on("error", (e) => this.fail(e));
    ch.on("end", () => this.fail(new Error("melo: network channel closed")));
    ch.on("close", () => this.fail(new Error("melo: network channel closed")));
  }

  open(host: string, port: number, cb: (err: Error | null, s?: TunnelStream) => void): void {
    if (this.dead) { cb(this.dead); return; }
    const id = this.nextId++;
    const s = new TunnelStream(id, (b) => this.write(b), (gone) => this.streams.delete(gone));
    this.streams.set(id, s);
    this.opening.set(id, (err) => {
      if (err) { this.streams.delete(id); s.peerClosed = true; s.destroy(); cb(err); }
      else cb(null, s);
    });
    this.write(frame(id, OPEN, Buffer.from(formatTarget(host, port))));
  }

  private write(b: Buffer): void { if (!this.dead) this.ch.write(b); }

  private onFrame(id: number, type: number, payload: Buffer): void {
    const done = this.opening.get(id);
    if (done && (type === OK || type === FAIL)) {
      this.opening.delete(id);
      done(type === OK ? null : new Error(`melo: ${payload.toString()}`));
      return;
    }
    const s = this.streams.get(id);
    if (!s) return;
    if (type === DATA) s.onData(payload);
    else if (type === WINDOW && payload.length === 4) s.onWindow(payload.readUInt32BE(0));
    else if (type === CLOSE) { this.streams.delete(id); s.onClose(); }
  }

  private fail(e: Error): void {
    if (this.dead) return;
    this.dead = e;
    for (const [, done] of this.opening) done(e);
    this.opening.clear();
    for (const s of this.streams.values()) { s.peerClosed = true; s.destroy(e); }
    this.streams.clear();
  }
}
