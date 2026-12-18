import type { AnswerKind, RequestDef } from "./format";
import { fillJson, fillText, fillUrl, type Lookup } from "./template";
import type { Reader } from "./path";
import type { MNode } from "./xpath";
import { parsePartialJson } from "./partial";

export const MAX_ANSWER = 8 * 1024 * 1024;

export class DefinitionError extends Error {
  setting?: string;
  kind?: "signedOut" | "missing" | "retryAfter" | "rejected";
  retryAfter?: number;
  status?: number;
  constructor(message: string, o: { setting?: string; kind?: DefinitionError["kind"]; retryAfter?: number; status?: number } = {}) {
    super(message);
    if (o.setting) this.setting = o.setting;
    if (o.kind) this.kind = o.kind;
    if (o.retryAfter !== undefined) this.retryAfter = o.retryAfter;
    if (o.status !== undefined) this.status = o.status;
  }
}

export interface Markup {
  parseMarkup(kind: "html" | "xml", text: string): MNode;
  readers: { html: Reader; xml: Reader };
}

export interface SendEnv {
  fetch: typeof fetch;
  name: string;
  markup?: () => Promise<Markup>;
  maxAnswer?: number;
  keepText?: boolean;
  cut?: boolean;
}

export interface Built { method: string; url: string; headers: Record<string, string>; body?: string }

export interface Answer {
  status: number;
  headers: Headers;
  url: string;
  kind: AnswerKind;
  body: unknown;
  unreadable?: true;
  bytes?: number;
  text?: string;
  cut?: true;
}

export interface Extra { query?: Array<[string, string]>; headers?: Record<string, string> }

export function buildRequest(def: RequestDef, look: Lookup, extra: Extra = {}): Built {
  const u = new URL(fillUrl(def.url, look));
  for (const [name, t] of Object.entries(def.query ?? {})) {
    for (const one of Array.isArray(t) ? t : [t]) {
      const v = fillText(one, look);
      if (v !== "") u.searchParams.append(name, v);
    }
  }
  for (const [k, v] of extra.query ?? []) u.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  for (const [name, t] of Object.entries(def.headers ?? {})) {
    const v = fillText(t, look);
    if (v !== "") headers[name] = v;
  }
  Object.assign(headers, extra.headers ?? {});
  let body: string | undefined;
  if (def.body !== undefined && def.body !== null) {
    const form = typeof def.body === "object" && !Array.isArray(def.body) && Object.keys(def.body as object).length === 1
      && (def.body as { form?: unknown }).form;
    if (form && typeof form === "object") {
      const f = new URLSearchParams();
      for (const [k, t] of Object.entries(form as Record<string, string>)) {
        const v = fillText(String(t), look);
        if (v !== "") f.append(k, v);
      }
      body = f.toString();
      headers["Content-Type"] ??= "application/x-www-form-urlencoded";
    } else {
      const each = (name: string) => {
        const list = look(name);
        return Array.isArray(list) ? list.map((item): Lookup => (n) =>
          item && typeof item === "object" && Object.prototype.hasOwnProperty.call(item, n) ? (item as Record<string, unknown>)[n] : look(n)) : [];
      };
      body = JSON.stringify(fillJson(def.body, look, each));
      headers["Content-Type"] ??= "application/json";
    }
  }
  return { method: def.method ?? "GET", url: u.href, headers, ...(body !== undefined ? { body } : {}) };
}

export function unanswered(name: string, e: unknown): DefinitionError {
  const cause = (e as { cause?: { code?: unknown } })?.cause?.code;
  const own = (e as Error)?.message ?? "";
  if (/^melo: /.test(own)) return new DefinitionError(`${name}: ${own.slice(6)}`);
  const code = typeof cause === "string" && /^[A-Z_]+$/.test(cause) ? ` (${cause})` : "";
  return new DefinitionError(`${name}: the server did not answer${code}`);
}

async function readCapped(res: Response, name: string, max = MAX_ANSWER, cut = false): Promise<{ text: string; cut: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { text: "", cut: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      try { await reader.cancel(); } catch { }
      if (!cut) throw new DefinitionError(`${name}: the answer is over ${max >= 1024 * 1024 ? `${max / 1024 / 1024} MB` : `${max / 1024} KB`}`);
      chunks.push(value.subarray(0, max - size));
      return { text: new TextDecoder().decode(Buffer.concat(chunks)), cut: true };
    }
    size += value.byteLength;
    chunks.push(value);
  }
  return { text: new TextDecoder().decode(Buffer.concat(chunks)), cut: false };
}

export async function send(req: Built, env: SendEnv, kind: AnswerKind = "json", init: RequestInit = {}): Promise<Answer> {
  let res: Response;
  try {
    res = await env.fetch(req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}),
                                     ...init });
  } catch (e) {
    throw unanswered(env.name, e);
  }
  return readAnswer(res, env, kind, req.url);
}

export async function readAnswer(res: Response, env: SendEnv, kind: AnswerKind, asked = ""): Promise<Answer> {
  const { text, cut } = await readCapped(res, env.name, env.maxAnswer, env.cut);
  const out: Answer = { status: res.status, headers: res.headers, url: res.url || asked, kind, body: undefined,
                        bytes: Buffer.byteLength(text), ...(env.keepText ? { text } : {}), ...(cut ? { cut: true as const } : {}) };
  if (kind === "json") {
    try { out.body = !text.trim() ? undefined : cut ? parsePartialJson(text) : JSON.parse(text); } catch { out.unreadable = true; }
    if (out.body === undefined && text.trim()) out.unreadable = true;
  } else {
    if (!env.markup) throw new DefinitionError(`${env.name}: this melo cannot read ${kind.toUpperCase()} answers`);
    out.body = (await env.markup()).parseMarkup(kind, text);
  }
  return out;
}

export function redact(message: string, secrets: Iterable<string>): string {
  const spellings = new Set<string>();
  for (const s of secrets) {
    if (!s || s.length < 3) continue;
    spellings.add(s);
    spellings.add(encodeURIComponent(s));
    spellings.add(new URLSearchParams({ k: s }).toString().slice(2));
  }
  return [...spellings].sort((a, b) => b.length - a.length).reduce((m, x) => m.split(x).join("…"), message);
}
