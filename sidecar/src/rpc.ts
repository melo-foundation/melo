// Newline-delimited JSON-RPC 2.0 over stdio.
// HARD RULE: stdout carries protocol only; all logging goes to stderr.

import { createInterface } from "readline";
import { show } from "./show";

type Handler = (params: any) => Promise<unknown> | unknown;

const handlers = new Map<string, Handler>();

export function method(name: string, fn: Handler): void {
  handlers.set(name, fn);
}

let requestHook: ((name: string, params: unknown) => void) | null = null;
/** Called with each request's method and params before its handler. */
export function onRequest(fn: (name: string, params: unknown) => void): void {
  requestHook = fn;
}

export function notify(methodName: string, params: unknown): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: methodName, params }) + "\n");
}

export function log(...args: unknown[]): void {
  process.stderr.write(args.map(String).join(" ") + "\n");
}

// Error codes melo's UI acts on: -32040 bot wall, -32041 bot wall with the browser's
// cookies too, -32042 not available in this country, -32030 network
// (PlayerState::failCauseFor).
export class RpcError extends Error {
  constructor(public code: number, message: string, public data?: unknown) {
    super(message);
  }
}

type Write = (line: string) => void;

function respond(write: Write, id: unknown, body: object): void {
  write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
}

/** One line of stdin: at most one reply through `write`, and a request with an id always gets one. */
export async function handleLine(line: string, write: Write): Promise<void> {
  if (!line.trim()) return;
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    respond(write, null, { error: { code: -32700, message: "parse error" } });
    return;
  }
  // valid JSON that is no request object ("null", "[]", "5") answers as JSON-RPC's invalid request
  if (msg === null || typeof msg !== "object" || Array.isArray(msg)) {
    respond(write, null, { error: { code: -32600, message: "invalid request" } });
    return;
  }
  const { id, method: name, params } = msg;
  const fn = handlers.get(name);
  try { requestHook?.(name, params); } catch { /* a hook never fails a request */ }
  if (!fn) {
    if (id !== undefined) respond(write, id, { error: { code: -32601, message: `unknown method ${show(name)}` } });
    return;
  }
  try {
    const result = await fn(params ?? {});
    if (id !== undefined) respond(write, id, { result: result ?? null });
  } catch (e: any) {
    log(`[rpc] ${name} failed:`, e?.stack ?? e);
    if (id !== undefined) {
      const code = e instanceof RpcError ? e.code : -32000;
      respond(write, id, { error: { code, message: String(e?.message ?? e), data: e?.data } });
    }
  }
}

export function run(): void {
  // Node exits on an unhandled rejection (since v15), so an async handler
  // throwing outside its try would kill the sidecar mid-playback. Report and
  // keep serving, on stderr only: stdout is the NDJSON protocol.
  process.on("unhandledRejection", (reason) => {
    process.stderr.write(`[sidecar] unhandled rejection: ${reason instanceof Error ? reason.stack : String(reason)}\n`);
  });
  process.on("uncaughtException", (err) => {
    process.stderr.write(`[sidecar] uncaught exception: ${err?.stack ?? String(err)}\n`);
  });

  const rl = createInterface({ input: process.stdin, terminal: false });
  rl.on("line", (line) => handleLine(line, (out) => process.stdout.write(out)));
  rl.on("close", () => process.exit(0));
}
