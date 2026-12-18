import type { AnswerKind, Definition, RequestDef } from "./format";
import { definitionRuntime, playValues, songValues } from "./roles";
import { validateDefinition } from "./validate";
import { DefinitionError } from "./request";
import { answerTree, type TreeNode } from "./tree";
import type { CoreEnv, Observed, ShownRequest } from "./core";
import { manifestFilterKeys } from "../search-filters";

export const TRY_STEPS = ["search", "stream", "check", "played", "liked", "related"] as const;
export type TryStep = typeof TRY_STEPS[number];

export const TRY_MS = 60_000;
export const TRY_ANSWER = 256 * 1024;
export const TRY_LIMIT = 5;

type Song = { title?: string; artists?: string[]; album?: string; duration?: number; copy?: { source?: string; id?: string } };
export interface TryAsk { step: TryStep; query?: string; id?: string; song?: Song; send?: boolean; reread?: boolean;
                         wait?: number;
                         also?: Song[] }
export interface Kept { url: string; status: number; headers: [string, string][]; text: string }

export interface TryAnswer {
  request?: ShownRequest;
  status?: number;
  ms?: number;
  took?: number;
  late?: number;
  bytes?: number;
  type?: string;
  kind?: AnswerKind;
  cut?: true;
  tree?: TreeNode | null;
  rows?: Record<string, unknown>[];
  more?: boolean;
  stream?: Record<string, unknown>;
  account?: string;
  server?: string;
  result?: Record<string, unknown>;
  prepared?: true;
  also?: ShownRequest[];
  error?: string;
  setting?: string;
  host?: string;
  answerIs?: AnswerKind;
}

export function sniffKind(text: string): AnswerKind | undefined {
  const t = text.replace(/^\uFEFF/, "").trimStart();
  if (/^[{[]/.test(t)) return "json";
  if (/^<(!doctype\s+html|html[\s>]|head[\s>]|body[\s>])/i.test(t)) return "html";
  if (t.startsWith("<")) return "xml";
  return undefined;
}

const decodeXml = (s: string) => s.replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

export function serverMessage(text: string, kind: AnswerKind | undefined): string | undefined {
  if (kind === "json") {
    let v: any;
    try { v = JSON.parse(text); } catch { return undefined; }
    const said = (o: any): string | undefined => {
      if (typeof o === "string" && o.trim()) return o.trim();
      if (!o || typeof o !== "object") return undefined;
      return said(o.message) ?? said(o.error?.message) ?? said(o.error) ?? said(o.detail) ?? said(o.title) ?? said(o.errorMessage);
    };
    return said(v?.["subsonic-response"]?.error?.message) ?? said(v);
  }
  if (kind === "xml") {
    const m = /<error\b[^>]*\bmessage\s*=\s*("([^"]*)"|'([^']*)')/i.exec(text) ?? /<message>([^<]+)<\/message>/i.exec(text);
    const said = m ? (m[2] ?? m[3] ?? m[1]) : undefined;
    return said?.trim() ? decodeXml(said.trim()) : undefined;
  }
  if (kind === "html") {
    const m = /<title[^>]*>([^<]+)<\/title>/i.exec(text);
    return m?.[1].trim() ? decodeXml(m[1].trim()) : undefined;
  }
  return undefined;
}

const STATUS_CODES: Record<number, string> = { 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found",
  405: "Method Not Allowed", 408: "Request Timeout", 410: "Gone", 429: "Too Many Requests", 500: "Internal Server Error",
  501: "Not Implemented", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout" };
const KIND_LABEL: Record<AnswerKind, string> = { json: "JSON", xml: "XML", html: "HTML" };
const GENERIC = /: (the answer is not (JSON|XML|HTML)|the server answered \d+)$/;

export interface TryEnv extends Omit<CoreEnv, "observe" | "maxAnswer" | "cutAnswer"> {
  manifest: any;
  kept?: Map<string, Kept>;
  htmlCheck?: (path: string) => void;
}

const BLOCK: Record<TryStep, keyof Definition> = { search: "search", stream: "stream", check: "check", played: "played",
                                                  liked: "liked", related: "related" };
const ALONE = "tryIt";

function incomplete(def: Definition, step: TryStep): boolean {
  const b = (def as any)[BLOCK[step]];
  if (!b) return false;
  if (step === "search" || step === "related") return !b.rows?.each || !b.rows?.id || !b.rows?.title;
  if (step === "stream") return !b.url;
  return false;
}

const SHARED = ["format", "base", "answer", "auth", "errors", "pictures", "requests"];
export function onlyStep(def: Definition, step: TryStep): Definition {
  const out: Record<string, unknown> = {};
  const d = def as unknown as Record<string, unknown>;
  const keep = [...SHARED, BLOCK[step]];
  if (step === "search") keep.push("match");
  const fromRow = typeof def.stream?.url === "string" && /^\{\s*row\./.test(def.stream.url.trim());
  if (fromRow && step === "stream") keep.push("search", "related");
  if (fromRow && (step === "search" || step === "related")) keep.push("stream");
  for (const k of keep) if (d[k] !== undefined) out[k] = d[k];
  return out as unknown as Definition;
}

const REFUSED = /:\s*(\S+) is not in this plugin's manifest network allowlist/;

export async function tryDefinition(raw: unknown, ask: TryAsk, env: TryEnv): Promise<TryAnswer> {
  if (!(TRY_STEPS as readonly string[]).includes(ask?.step)) return { error: `no step ${String(ask?.step)}` };
  const m = env.manifest ?? {};
  let def = (raw ?? {}) as Definition;
  for (const k of ["search", "related"] as const) {
    const l = (def as any)[k];
    if (l?.pages && l.pages.type !== "none") def = { ...def, [k]: { ...l, pages: { ...l.pages, limit: Math.min(l.pages.limit ?? TRY_LIMIT, TRY_LIMIT) } } };
  }
  def = onlyStep(def, ask.step);
  const block = (def as any)[BLOCK[ask.step]];
  if (!block?.request && !(ask.step === "stream" && block?.url)) return { error: `${env.name}: no request for ${ask.step}` };
  const alone = incomplete(def, ask.step);
  if (alone) {
    const { [BLOCK[ask.step]]: _b, ...rest } = def as any;
    if (ask.step === "search") delete rest.match;
    def = { ...rest, requests: { ...(def.requests ?? {}), [ALONE]: { request: block.request, ...(block.errors ? { errors: block.errors } : {}) } } };
  }
  if (ask.reread && ask.step === "stream" && def.stream?.check) { const { check: _c, ...stream } = def.stream; def = { ...def, stream }; }
  const why = validateDefinition(def, {
    file: "source.json", network: Array.isArray(m.permissions?.network) ? m.permissions.network : [],
    serverKey: typeof m.permissions?.server === "string" ? m.permissions.server : undefined,
    browserStorage: Array.isArray(m.permissions?.browserStorage) ? m.permissions.browserStorage : [],
    settingKeys: env.rows.map((r) => r.key), roles: [], hasCode: true, filterKeys: manifestFilterKeys(m),
    ...(env.htmlCheck ? { htmlCheck: env.htmlCheck } : {}),
  });
  if (why) return { error: why };

  let seen: Observed | undefined;
  let timedOut = false;
  const wait = Math.max(1, Math.min(TRY_MS, Number(ask.wait) || TRY_MS));
  const deadline = AbortSignal.timeout(wait);
  deadline.addEventListener("abort", () => { timedOut = true; });
  const kept = env.kept?.get(ask.step);
  if (ask.reread && !kept) return { error: "Try first." };
  let replayed = false;
  const fetchCapped: typeof fetch = async (input, init) => {
    if (ask.reread) {
      if (replayed) throw new DefinitionError(`${env.name}: Try again to read further`);
      replayed = true;
      const res = new Response(kept!.text, { status: kept!.status, headers: kept!.headers });
      Object.defineProperty(res, "url", { value: kept!.url });
      return res;
    }
    return env.fetch(input, { ...init, signal: deadline });
  };
  const rt = definitionRuntime(def, { ...env, fetch: fetchCapped, observe: (o) => { seen = o; }, maxAnswer: TRY_ANSWER,
                                       cutAnswer: true });
  const h = rt.handlers() as Record<string, (...a: any[]) => Promise<any>>;
  const song: Song = ask.song?.copy ? { ...ask.song, copy: { ...ask.song.copy, source: env.id } } : ask.song ?? {};
  const out: TryAnswer = {};
  let t0 = Date.now();
  let timed = !ask.reread;
  try {
    if (alone) {
      const values = ask.step === "search" ? { query: ask.query ?? "", limit: block.pages && block.pages.type !== "none" ? block.pages.limit : 50,
                                       offset: 0, page: block.pages?.first ?? 1, cursor: "" }
        : ask.step === "stream" ? { id: ask.id ?? "" }
        : { ...songValues(song), "copy.id": song.copy?.id ?? "", limit: block.pages && block.pages.type !== "none" ? block.pages.limit : 50,
            offset: 0, page: block.pages?.first ?? 1, cursor: "" };
      await rt.request(ALONE, values);
    } else if (ask.step === "search") {
      const r = await h.search(ask.query ?? "", {});
      out.rows = r.tracks;
      out.more = !!r.continuation;
    } else if (ask.step === "related") {
      const r = await h.related(song, {});
      out.rows = r.songs;
      out.more = !!r.continuation;
    } else if (ask.step === "stream") {
      const rowForm = typeof def.stream?.url === "string" && /^\{\s*row\./.test(def.stream.url.trim());
      const known = env.storage.get("rowStreams") as Record<string, unknown> | undefined;
      if (rowForm && h.search && ask.query && !(known && typeof known === "object" && (known as any)[ask.id ?? ""])) {
        await h.search(ask.query, {});
        seen = undefined;
        t0 = Date.now();
      }
      out.stream = await h.resolveStream(ask.id ?? "", { for: "play" });
    } else if (ask.step === "check") {
      const r = await h.check({});
      if (r.account) out.account = r.account;
      if (r.server) out.server = r.server;
    } else {
      const valuesOf = (x: Song) => ask.step === "played" ? playValues({ song: x, at: Date.now(), seconds: Math.round(x.duration ?? 180) })
        : { ...songValues(x), "liked.on": true };
      if (!ask.send) {
        const req = (def as any)[ask.step].request as RequestDef;
        out.request = await rt.core.prepare(req, valuesOf(song));
        if (Array.isArray(ask.also) && ask.also.length) out.also = await Promise.all(ask.also.slice(0, 3).map((x) => rt.core.prepare(req, valuesOf(x ?? {}))));
        out.prepared = true;
        return out;
      }
      out.result = ask.step === "played" ? await h.played({ song, at: Date.now(), seconds: Math.round(song.duration ?? 180) })
        : await h.liked({ song, on: true });
    }
  } catch (e) {
    out.error = String((e as Error)?.message ?? e);
    const setting = (e as DefinitionError)?.setting;
    if (setting) out.setting = setting;
    const host = REFUSED.exec(out.error)?.[1];
    if (host) out.host = host;
    if (timedOut) { out.error = `No answer within ${Math.round(wait / 1000)} s.`; out.late = wait; timed = false; }
  }
  if (timed) out.took = Date.now() - t0;
  if (seen && !ask.reread && seen.answer.text !== undefined)
    env.kept?.set(ask.step, { url: seen.answer.url, status: seen.answer.status, headers: [...seen.answer.headers.entries()],
                              text: seen.answer.text });
  if (seen && seen.answer.text !== undefined) {
    const text = seen.answer.text;
    const is = sniffKind(text);
    if (is && is !== seen.answer.kind && !(seen.answer.kind === "html" && is === "xml")) out.answerIs = is;
    if (out.error && GENERIC.test(out.error)) {
      const said = serverMessage(text, is);
      if (said) out.error = `Server: ${rt.core.redact(said)}`;
      else if (out.answerIs) out.error = `The answer is ${KIND_LABEL[out.answerIs]}.`;
      else if (seen.answer.status < 200 || seen.answer.status > 299)
        out.error = `Server: ${seen.answer.status}${STATUS_CODES[seen.answer.status] ? ` ${STATUS_CODES[seen.answer.status]}` : ""}`;
    } else if (!out.error && out.answerIs) out.error = `The answer is ${KIND_LABEL[out.answerIs]}.`;
  }
  if (seen) {
    out.request = seen.request;
    out.status = seen.answer.status;
    out.ms = seen.ms;
    if (seen.answer.bytes !== undefined) out.bytes = seen.answer.bytes;
    const type = seen.answer.headers.get("content-type");
    if (type) out.type = type;
    out.kind = seen.answer.kind;
    if (seen.answer.cut) out.cut = true;
    out.tree = answerTree(seen.answer.body, seen.answer.kind);
    const hide = (n: TreeNode) => { if (n.v !== undefined) n.v = rt.core.redact(n.v); n.c?.forEach(hide); };
    if (out.tree) hide(out.tree);
  }
  return out;
}

