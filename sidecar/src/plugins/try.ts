import { looksLive } from "../live-stream";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { createInterface } from "readline";
import type { ChildProcess } from "child_process";
import { scaffold, type ScaffoldOptions } from "../../../scripts/plugin-kit/create-melo-plugin/template.mjs";
import { checkStreamUrl, pluginTrack, spawnTryHost, tryRoot } from "./manager";
import { fetchPublic } from "../songs/urls";
import { serverReach, type ServerReach } from "./hosts";
import type { ChannelHandle } from "./net-proxy";
import type { TryAnswer, TryAsk } from "./definition/trial";
import type { ProbeAnswer } from "./definition/probe";
import { storageSiteOf, validatePermissions } from "./permissions";

const REPLY_MS = 75_000;
const PROBE_REPLY_MS = 8_000;
const PROBE_MS = 10_000;
export const SHOWN_ROWS = 3;
export const TRY_SOURCE = "_try";

export interface StreamProbe { status?: number; type?: string; bytes?: number; error?: string; live?: true }

export interface ShownRow { row: Record<string, unknown>; dropped: string[] }
export interface TryResult extends TryAnswer {
  shown?: ShownRow[];
  probe?: StreamProbe;
}

interface Host { proc: ChildProcess; closeChannel?: ChannelHandle; manifest: string; settings: string; dir: string; sites: string[] }

export interface BrowserReads {
  cookie(origin: string, name: string): Promise<string | null>;
  storage(origin: string, key: string): Promise<string | null>;
  storageAll(origin: string, key: string): Promise<string[]>;
}

export function droppedFields(raw: Record<string, unknown>, shown: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof raw.thumbnail === "string" && raw.thumbnail && !shown.thumbnail) out.push("thumbnail: not https or on the server");
  if (typeof raw.pageUrl === "string" && raw.pageUrl && !shown.pageUrl) out.push("pageUrl: not a public https page");
  if (raw.quality !== undefined && shown.quality === undefined) out.push("quality: not a quality");
  return out;
}

export class TryHost {
  private host: Host | null = null;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private seq = 1;
  private running = false;
  private stream: { id: string; name: string; answer: Record<string, unknown> } | null = null;
  private reach: ServerReach | null = null;
  private probing: Promise<unknown> | null = null;
  private listed = new Set<string>();

  constructor(private log: (m: string) => void = () => {}, private reads: BrowserReads | null = null) {}

  get busy() { return this.running; }

  allowSite(site: string): void { this.listed.add(site.toLowerCase()); }

  async run(options: ScaffoldOptions, settings: Record<string, unknown>, ask: TryAsk): Promise<TryResult> {
    if (this.probing) await this.probing.catch(() => {});
    if (this.running) return { error: "A Try is running." };
    this.running = true;
    try {
      let manifest: any;
      try { manifest = this.manifestOf(options); }
      catch (e) { return { error: (e as Error).message }; }
      const values = this.values(manifest, settings);
      const server = serverReach(manifest.permissions?.server ? values[manifest.permissions.server] : undefined);
      try { this.ensure(manifest, values, server); }
      catch (e) { return { error: (e as Error).message }; }
      const out: TryResult = await this.call("try/run", { definition: options.definition, ask });
      if (typeof out.took === "number") this.log(`[plugins] Try ${ask.step}: ${out.took} ms`);
      if (Array.isArray(out.rows)) {
        const rows = out.rows.slice(0, SHOWN_ROWS);
        out.shown = await Promise.all(rows.map(async (r) => {
          const shown = await pluginTrack(r, String(manifest.id), server);
          return { row: shown, dropped: droppedFields(r, shown) };
        }));
      }
      if (out.stream && typeof out.stream.url === "string") {
        this.stream = { id: String(ask.id ?? ""), name: String(manifest.name ?? manifest.id), answer: out.stream };
        const reach = async (u: string) => { try { await checkStreamUrl(u, [], server); return true; } catch { return false; } };
        if (!ask.reread) out.probe = await probe(out.stream.url, reach);
        else if (!(await reach(out.stream.url))) out.probe = { error: refusedHost(out.stream.url) };
        if (out.probe?.error) { this.stream = null; out.error = out.probe.error; }
        else if (out.probe?.live && out.stream.live === undefined) out.stream.live = true;
      }
      return out;
    } finally {
      this.running = false;
    }
  }

  async probe(options: ScaffoldOptions, settings: Record<string, unknown>, address: string): Promise<ProbeAnswer> {
    const none: ProbeAnswer = { search: [], stream: [] };
    while (this.probing) await this.probing.catch(() => {});
    if (this.running) return { ...none, error: "A Try is running." };
    this.running = true;
    const run = (async (): Promise<ProbeAnswer> => {
      let manifest: any;
      try { manifest = this.manifestOf(options); }
      catch (e) { return { ...none, error: (e as Error).message }; }
      const key = manifest.permissions?.server;
      if (!key) return { ...none, error: "No server." };
      const values = this.values(manifest, { ...settings, [key]: address });
      try { this.ensure(manifest, values, serverReach(address)); }
      catch (e) { return { ...none, error: (e as Error).message }; }
      const out = await this.call("try/probe", { address }, PROBE_REPLY_MS);
      return { ...none, ...out };
    })();
    this.probing = run;
    try { return await run; }
    finally { this.probing = null; this.running = false; }
  }

  playable(id: string): Record<string, unknown> | null {
    const s = this.stream;
    if (!s || s.id !== id) return null;
    return { ...s.answer, ok: true, url: String(s.answer.url),
             copy: { key: `${TRY_SOURCE}:${id}`, kind: "stream", source: TRY_SOURCE, id, name: s.name }, more: false, tried: [] };
  }

  end(): void { this.stop(); this.listed.clear(); }

  stop(): void {
    const h = this.host;
    this.host = null;
    this.stream = null;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error("the Try ended")); }
    this.pending.clear();
    if (!h) return;
    h.closeChannel?.();
    try { h.proc.kill(); } catch { }
    rmSync(h.dir, { recursive: true, force: true });
  }

  private values(manifest: any, given: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const r of Array.isArray(manifest.settings) ? manifest.settings : []) {
      if (r?.default !== undefined) out[r.key] = r.default;
      if (Object.prototype.hasOwnProperty.call(given ?? {}, r?.key) && (given[r.key] !== "" || out[r.key] === undefined)) out[r.key] = given[r.key];
      if (out[r.key] === undefined && r?.type === "secret") out[r.key] = "";
    }
    return out;
  }

  private manifestOf(options: ScaffoldOptions): any {
    const manifest = JSON.parse(scaffold(options)["plugin/manifest.json"]);
    const p = validatePermissions(manifest.permissions ?? {});
    if (p.error) throw new Error(p.error);
    return manifest;
  }

  private ensure(manifest: any, values: Record<string, unknown>, server: ServerReach | null) {
    const m = JSON.stringify(manifest), v = JSON.stringify(values);
    const h = this.host;
    this.reach = server;
    if (h && h.manifest === m && h.proc.exitCode === null && !h.proc.killed) {
      if (h.settings !== v) { this.writeSettings(h.proc, values, manifest); h.settings = v; }
      return;
    }
    this.stop();
    const root = tryRoot(), dir = join(root, "draft"), dataDir = join(root, "data");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "manifest.json"), m);
    const { proc, closeChannel } = spawnTryHost({ dir, dataDir, network: manifest.permissions?.network ?? [], server: () => this.reach });
    const sites = Array.isArray(manifest.permissions?.browserStorage) ? manifest.permissions.browserStorage.map(String) : [];
    const host: Host = { proc, ...(closeChannel ? { closeChannel } : {}), manifest: m, settings: v, dir: root, sites };
    this.host = host;
    proc.stdin!.on("error", () => {});
    createInterface({ input: proc.stdout! }).on("line", (line) => this.onLine(line));
    createInterface({ input: proc.stderr! }).on("line", (line) => this.log(`[plugin:try] ${line}`));
    proc.on("exit", () => {
      if (this.host !== host) return;
      this.host = null;
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error("the Try host stopped")); }
      this.pending.clear();
    });
    this.writeSettings(proc, values, manifest);
  }

  private writeSettings(proc: ChildProcess, values: Record<string, unknown>, manifest: any) {
    try {
      proc.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method: "settings",
                                         params: { values, instance: { id: manifest.id, name: manifest.name } } }) + "\n");
    } catch { }
  }

  private call(method: string, params: unknown, ms = REPLY_MS): Promise<any> {
    const h = this.host!;
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("no answer from the Try")); }, ms);
      this.pending.set(id, { resolve, reject, timer });
      h.proc.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    }).catch((e) => ({ error: String((e as Error)?.message ?? e) }));
  }

  private async browserRead(msg: any) {
    const h = this.host;
    const answer = (body: object) => { try { h?.proc.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...body }) + "\n"); } catch { } };
    if (!["auth/browserStorage", "auth/browserStorageAll", "auth/browserCookie"].includes(msg.method))
      return answer({ error: { code: -32601, message: `unknown method ${msg.method}` } });
    try { answer({ result: await readFor(h, this.listed, this.reads, this.log, msg.method, msg.params) }); }
    catch (e) { answer({ error: { code: -32000, message: String((e as Error)?.message ?? e) } }); }
  }

  private onLine(line: string) {
    let msg: any;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === "log") { this.log(`[plugin:try] ${String(msg.params?.msg ?? "")}`); return; }
    if (msg.method === "fatal") { this.log(`[plugin:try] ${String(msg.params?.error ?? "")}`); return; }
    if (typeof msg.method === "string" && msg.method.startsWith("auth/") && msg.id !== undefined) { void this.browserRead(msg); return; }
    if (msg.id === undefined || msg.method !== undefined) return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.resolve({ error: String(msg.error.message ?? "the Try failed") });
    else p.resolve(msg.result ?? {});
  }
}

async function readFor(host: Host | null, listed: Set<string>, reads: BrowserReads | null, log: (m: string) => void,
                       method: string, params: any): Promise<unknown> {
  const origin = String(params?.origin ?? ""), key = String(params?.key ?? "");
  let name: string;
  try { name = new URL(origin).hostname; } catch { throw new Error(`melo: ${origin} is not an origin`); }
  const site = storageSiteOf(name, (host?.sites ?? []).filter((s) => listed.has(s)));
  if (!site) throw new Error(`melo: browser storage for ${name} is not granted`);
  if (!reads) return method === "auth/browserStorageAll" ? { values: [] } : { value: null };
  if (method === "auth/browserStorageAll") {
    const values = await reads.storageAll(origin, key);
    log(`[plugin:try] browser storage ${site}: ${values.length} value(s)`);
    return { values };
  }
  const value = method === "auth/browserCookie" ? await reads.cookie(origin, key) : await reads.storage(origin, key);
  log(`[plugin:try] browser ${method === "auth/browserCookie" ? "cookie" : "storage"} ${site}: ${value === null ? "miss" : "hit"}`);
  return { value };
}

const SNIFF_BYTES = 4096;
const MEDIA_TYPE = /^(audio|video)\/|^application\/(ogg|vnd\.apple\.mpegurl|x-mpegurl|dash\+xml)\b/i;

export function sniffMedia(head: Uint8Array): boolean {
  const s = (a: number, t: string) => t.split("").every((c, i) => head[a + i] === c.charCodeAt(0));
  if (s(0, "ID3") || s(0, "fLaC") || s(0, "OggS") || s(0, "FORM") || (s(0, "RIFF") && s(8, "WAVE")) || s(4, "ftyp")) return true;
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true;
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return true;
  const text = new TextDecoder().decode(head.subarray(0, 512)).trimStart();
  return text.startsWith("#EXTM3U") || /<MPD[\s>]/.test(text);
}
function kindWord(type: string, head: Uint8Array): string {
  const t = type.toLowerCase();
  const text = new TextDecoder().decode(head.subarray(0, 64)).trimStart();
  if (/json/.test(t) || (!t && /^[{[]/.test(text))) return "JSON";
  if (/html/.test(t) || /^<!doctype html|^<html/i.test(text)) return "HTML";
  if (/xml/.test(t) || text.startsWith("<")) return "XML";
  if (/^text\//.test(t)) return "text";
  return t ? t.split(";")[0] : "not audio";
}
export function serverWords(head: Uint8Array): string {
  const text = new TextDecoder().decode(head);
  const m = /"(?:message|error|detail|title)"\s*:\s*"((?:[^"\\]|\\.){1,200})"/i.exec(text)
         ?? /\bmessage="([^"]{1,200})"/i.exec(text);
  if (!m) return "";
  try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
}

function refusedHost(url: string): string {
  let host = url;
  try { host = new URL(url).hostname; } catch { }
  return `${host} is a local or private address.`;
}

async function probe(url: string, reach: (u: string) => Promise<boolean>): Promise<StreamProbe> {
  let res: Response;
  try {
    ({ res } = await fetchPublic(url, reach, AbortSignal.timeout(PROBE_MS), { Range: `bytes=0-${SNIFF_BYTES - 1}` }));
  } catch (e) {
    const refused = /^melo: refused a local or private address: (\S+)/.exec((e as Error)?.message ?? "");
    if (refused) return { error: `${refused[1]} is a local or private address.` };
    const cause = (e as { cause?: { code?: unknown } })?.cause?.code;
    return { error: typeof cause === "string" ? `The stream didn't answer (${cause}).` : "The stream didn't answer." };
  }
  const type = res.headers.get("content-type") ?? "";
  const head = await firstBytes(res, SNIFF_BYTES);
  const range = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "");
  const length = Number(res.headers.get("content-length"));
  const bytes = range ? Number(range[1]) : res.status === 200 && length > 0 ? length : undefined;
  const out: StreamProbe = { status: res.status, ...(type ? { type } : {}), ...(bytes !== undefined ? { bytes } : {}),
                            ...(looksLive(res.status, res.headers) ? { live: true as const } : {}) };
  const words = serverWords(head);
  if (res.status >= 400) return { ...out, error: `The stream answered ${res.status}.` + (words ? ` Server: ${words}` : "") };
  if (MEDIA_TYPE.test(type) || sniffMedia(head)) return out;
  return { ...out, error: `The answer is ${kindWord(type, head)}, not audio.` + (words ? ` Server: ${words}` : "") };
}
async function firstBytes(res: Response, n: number): Promise<Uint8Array> {
  const out = new Uint8Array(n);
  let got = 0;
  const reader = res.body?.getReader();
  if (!reader) return out.subarray(0, 0);
  try {
    while (got < n) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.length, n - got);
      out.set(value.subarray(0, take), got);
      got += take;
    }
  } catch { }
  void reader.cancel().catch(() => {});
  return out.subarray(0, got);
}
