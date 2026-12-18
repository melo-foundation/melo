import { createInterface } from "readline";
import { show } from "./show";
import { failureDetail, netCause } from "./net-error";

type Handler = (params: any) => Promise<unknown> | unknown;

const handlers = new Map<string, Handler>();

export function method(name: string, fn: Handler): void {
  handlers.set(name, fn);
}

let requestHook: ((name: string, params: unknown) => void) | null = null;
export function onRequest(fn: (name: string, params: unknown) => void): void {
  requestHook = fn;
}

export function notify(methodName: string, params: unknown): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: methodName, params }) + "\n");
}

export function log(...args: unknown[]): void {
  process.stderr.write(args.map(String).join(" ") + "\n");
}

export class RpcError extends Error {
  constructor(public code: number, message: string, public data?: unknown) {
    super(message);
  }
}

type Write = (line: string) => void;

function respond(write: Write, id: unknown, body: object): void {
  write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
}

function failureLine(e: any): string {
  if (!(e instanceof RpcError) && e?.name !== "PluginCallError") return e?.stack ?? String(e);
  const named = e.plugin && !String(e.message ?? "").startsWith(`${e.plugin}: `);
  return `${named ? `${e.plugin}: ` : ""}${e.message}`;
}

export async function handleLine(line: string, write: Write): Promise<void> {
  if (!line.trim()) return;
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    respond(write, null, { error: { code: -32700, message: "parse error" } });
    return;
  }
  if (msg === null || typeof msg !== "object" || Array.isArray(msg)) {
    respond(write, null, { error: { code: -32600, message: "invalid request" } });
    return;
  }
  const { id, method: name, params } = msg;
  const fn = handlers.get(name);
  try { requestHook?.(name, params); } catch { }
  if (!fn) {
    if (id !== undefined) respond(write, id, { error: { code: -32601, message: `unknown method ${show(name)}` } });
    return;
  }
  try {
    const result = await fn(params ?? {});
    if (id !== undefined) respond(write, id, { result: result ?? null });
  } catch (e: any) {
    const net = !(e instanceof RpcError) && netCause(e) !== "";
    const message = net ? failureDetail(e) : String(e?.message ?? e);
    log(`[rpc] ${name} failed:`, net ? message : failureLine(e));
    if (id !== undefined) {
      const code = e instanceof RpcError ? e.code : -32000;
      respond(write, id, { error: { code, message, data: e?.data } });
    }
  }
}

const DRAIN_MS = 2000;

export function run(o: { input?: NodeJS.ReadableStream; write?: Write; exit?: (code: number) => void; drainMs?: number } = {}): void {
  const write: Write = o.write ?? ((out) => process.stdout.write(out));
  const exit = o.exit ?? ((code: number) => process.exit(code));
  let gone = false;
  const leave = () => { if (!gone) { gone = true; exit(0); } };
  if (!o.input) {
    process.stdout.on("error", leave);
    process.stderr.on("error", leave);
    for (const sig of ["SIGTERM", "SIGHUP"] as const) process.on(sig, leave);
  }
  const report = (what: string) => { if (!gone) process.stderr.write(`[sidecar] ${what}\n`); };
  process.on("unhandledRejection", (reason) => {
    report(`unhandled rejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
  });
  process.on("uncaughtException", (err) => {
    report(`uncaught exception: ${err?.stack ?? String(err)}`);
  });

  const running = new Set<Promise<void>>();
  const rl = createInterface({ input: o.input ?? process.stdin, terminal: false });
  rl.on("line", (line) => {
    const p = handleLine(line, write).finally(() => running.delete(p));
    running.add(p);
  });
  rl.on("close", () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<void>((ok) => { timer = setTimeout(ok, o.drainMs ?? DRAIN_MS); });
    void Promise.race([Promise.allSettled([...running]), cap]).then(() => { clearTimeout(timer); exit(0); });
  });
}
