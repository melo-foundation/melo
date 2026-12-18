import type { Readable, Writable } from "stream";

export function cdpFrames(buf: string): { messages: string[]; rest: string } {
  const parts = buf.split("\0");
  return { messages: parts.slice(0, -1), rest: parts[parts.length - 1]! };
}

interface Pending { method: string; resolve(v: any): void; reject(e: Error): void; timer: NodeJS.Timeout }

const DEFAULT_TIMEOUT_MS = 30000;

export class CdpPipe {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, ((params: any) => void)[]>();
  private buf = "";
  private closed = false;
  private readonly closeFns: (() => void)[] = [];

  constructor(private readonly toBrowser: Writable, private readonly fromBrowser: Readable) {
    toBrowser.on("error", () => this.failAll());
    fromBrowser.on("error", () => this.failAll());
    fromBrowser.on("close", () => this.failAll());
    fromBrowser.on("end", () => this.failAll());
    fromBrowser.setEncoding("utf8");
    fromBrowser.on("data", this.onData);
  }

  call<T = any>(method: string, params: object = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    if (this.closed) return Promise.reject(new Error(`cdp ${method} failed`));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`cdp ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      try { this.toBrowser.write(JSON.stringify({ id, method, params }) + "\0"); }
      catch { this.settle(id, undefined, true); }
    });
  }

  on(event: string, fn: (params: any) => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]);
  }

  onClose(fn: () => void): void {
    if (this.closed) queueMicrotask(fn);
    else this.closeFns.push(fn);
  }

  dispose(): void {
    this.listeners.clear();
    this.closeFns.length = 0;
    this.fromBrowser.off("data", this.onData);
    this.failAll();
  }

  private readonly onData = (chunk: string): void => {
    const { messages, rest } = cdpFrames(this.buf + chunk);
    this.buf = rest;
    for (const m of messages) {
      let msg: any;
      try { msg = JSON.parse(m); } catch { continue; }
      if (typeof msg?.id === "number") this.settle(msg.id, msg.result, msg.error !== undefined || msg.result === undefined);
      else if (typeof msg?.method === "string") {
        for (const fn of this.listeners.get(msg.method) ?? []) {
          try { fn(msg.params ?? {}); } catch { }
        }
      }
    }
  };

  private settle(id: number, result: unknown, failed: boolean): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    if (failed) p.reject(new Error(`cdp ${p.method} failed`));
    else p.resolve(result);
  }

  private failAll(): void {
    const first = !this.closed;
    this.closed = true;
    for (const id of [...this.pending.keys()]) this.settle(id, undefined, true);
    if (first) for (const fn of this.closeFns.splice(0)) { try { fn(); } catch { } }
  }
}
