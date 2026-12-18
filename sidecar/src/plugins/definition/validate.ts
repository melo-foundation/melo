import { ANSWER_KINDS, BROWSER_KINDS, METHODS, PAGE_TYPES, PAGE_PLACEHOLDERS, PLAY_PLACEHOLDERS, QUALITY_FIELDS, REQUEST_BLOCKS, ROW_FIELDS,
         SONG_PLACEHOLDERS, type AnswerKind } from "./format";
import { parseTemplate, TemplateError } from "./template";
import { checkPath, jsonReader } from "./path";
import { parseXPath } from "./xpath";
import { networkHostAllowed } from "../hosts";

export interface ManifestFacts {
  file: string;
  network: string[];
  serverKey?: string;
  settingKeys: string[];
  roles: string[];
  hasCode: boolean;
  capabilities?: string[];
  browserStorage?: string[];
  filterKeys?: string[];
  htmlCheck?: (path: string) => void;
}

export const MAX_DEFINITION = 256 * 1024;

class Fault extends Error {}

const obj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

interface Ctx { names: Set<string>; row?: boolean; pick?: boolean; token?: boolean }

const ROLE_BLOCK: Record<string, string> = { catalogue: "search", stream: "stream", scrobbler: "played", recommender: "related", matcher: "match" };

export function validateDefinition(def: unknown, m: ManifestFacts): string | null {
  try {
    check(def, m);
    return null;
  } catch (e) {
    if (e instanceof Fault) return e.message;
    return `${m.file}: ${(e as Error)?.message ?? String(e)}`;
  }
}

function check(def: unknown, m: ManifestFacts) {
  const fail = (at: string, why: string): never => { throw new Fault(`${m.file}: ${at ? `${at}: ` : ""}${why}`); };
  if (!obj(def)) fail("", "must be an object");
  const d = def as Record<string, any>;
  if (d.format !== 1) fail("format", "must be 1");
  fields(d, ["format", "base", "answer", "auth", "errors", "pictures", "search", "related", "stream", "match", "played", "playedMany",
             "liked", "playing", "check", "requests"], "", fail);
  const kindOf = (v: unknown, at: string): AnswerKind => {
    if (v === undefined) return "json";
    if (!(ANSWER_KINDS as readonly unknown[]).includes(v)) fail(at, `must be one of ${ANSWER_KINDS.join(", ")}`);
    return v as AnswerKind;
  };
  const top = kindOf(d.answer, "answer");
  const settings = new Set(m.settingKeys);
  const GLOBAL = ["server", "base"];
  const ctx = (extra: string[], o: Omit<Ctx, "names"> = {}): Ctx => ({ names: new Set([...GLOBAL, ...extra]), ...o });

  const template = (t: unknown, at: string, c: Ctx) => {
    if (typeof t !== "string") fail(at, "must be text");
    let parts;
    try { parts = parseTemplate(t as string); } catch (e) { fail(at, (e as TemplateError).message); }
    for (const p of parts!) {
      if (typeof p === "string") continue;
      const n = p.ph;
      const known = c.names.has(n) || (n.startsWith("setting.") && settings.has(n.slice(8)))
        || (c.row && n.startsWith("row.") && n.length > 4) || (c.pick && n.startsWith("pick.") && n.length > 5)
        || (c.token && n === "token");
      if (!known) fail(at, `unknown placeholder {${n}}`);
      if (n === "server" && m.serverKey === undefined) fail(at, "{server} needs permissions.server in the manifest");
      if (n.startsWith("row.") || n.startsWith("pick.")) path(n.slice(n.indexOf(".") + 1), at, c.row ? rowKind : pickKind);
    }
  };
  let rowKind: AnswerKind = top, pickKind: AnswerKind = top;

  const url = (t: unknown, at: string, c: Ctx) => {
    template(t, at, c);
    const parts = parseTemplate(t as string);
    const first = parts[0];
    if (first === undefined) fail(at, "must be an address");
    if (typeof first !== "string") {
      if (first.ph !== "server" && first.ph !== "base") fail(at, "must start with http:// or https://, {server} or {base}");
      if (first.ph === "base" && d.base === undefined) fail(at, "uses {base}, but the definition has no base");
      return;
    }
    const s = /^(https?):\/\/([^/?#:]*)([/?#:]|$)/i.exec(first);
    if (!s) fail(at, "must start with http:// or https://, {server} or {base}");
    const host = s![2];
    if (!host || (!s![3] && parts.length > 1)) fail(at, "the host must be written out, or the address must start with {server}");
    if (!networkHostAllowed(m.network, host)) fail(at, `${host} is not in permissions.network`);
  };

  const path = (p: unknown, at: string, kind: AnswerKind) => {
    if (typeof p !== "string" || !p.trim()) fail(at, "must be a path");
    const s = (p as string).replace(/^pick\./, "");
    try {
      if (kind === "json") checkPath(jsonReader, s);
      else if (kind === "xml") for (const alt of s.split("|").map((x) => x.trim())) parseXPath(alt);
      else if (m.htmlCheck) m.htmlCheck(s);
      else if (/[{}]/.test(s)) throw new Error(`${s}: not a selector`);
    } catch (e) { fail(at, (e as Error).message); }
  };

  const request = (r: unknown, at: string, c: Ctx, o: { each?: boolean } = {}): AnswerKind => {
    if (!obj(r)) fail(at, "must be { url, … }");
    const q = r as Record<string, any>;
    fields(q, ["method", "url", "query", "headers", "body", "answer"], at, fail);
    if (q.method !== undefined && !(METHODS as readonly unknown[]).includes(q.method)) fail(`${at}.method`, `must be one of ${METHODS.join(", ")}`);
    url(q.url, `${at}.url`, c);
    if (q.query !== undefined) {
      if (!obj(q.query)) fail(`${at}.query`, "must be { name: value }");
      for (const [k, v] of Object.entries(q.query)) {
        if (Array.isArray(v)) v.forEach((x, i) => template(x, `${at}.query.${k}[${i}]`, c));
        else template(v, `${at}.query.${k}`, c);
      }
    }
    if (q.headers !== undefined) {
      if (!obj(q.headers)) fail(`${at}.headers`, "must be { name: value }");
      for (const [k, v] of Object.entries(q.headers)) {
        if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(k)) fail(`${at}.headers`, `${k} is not a header name`);
        template(v, `${at}.headers.${k}`, c);
      }
    }
    if (q.body !== undefined && q.body !== null) {
      if (q.method === undefined || q.method === "GET") fail(`${at}.body`, "needs method POST, PUT or DELETE");
      if (obj(q.body) && Object.keys(q.body).length === 1 && "form" in q.body) {
        if (!obj(q.body.form)) fail(`${at}.body.form`, "must be { name: value }");
        for (const [k, v] of Object.entries(q.body.form as Record<string, unknown>)) template(v, `${at}.body.form.${k}`, c);
      } else body(q.body, `${at}.body`, c, o.each === true);
    }
    return q.answer === undefined ? top : kindOf(q.answer, `${at}.answer`);
  };

  const body = (v: unknown, at: string, c: Ctx, each: boolean) => {
    const walk = (x: unknown, here: string, cx: Ctx, depth: number) => {
      if (depth > 20) fail(here, "nests too deep");
      if (typeof x === "string") return template(x, here, cx);
      if (Array.isArray(x)) return x.forEach((y, i) => walk(y, `${here}[${i}]`, cx, depth + 1));
      if (!obj(x)) return;
      const keys = Object.keys(x);
      if (keys.length === 2 && "each" in x && "as" in x) {
        if (!each || x.each !== "plays") fail(here, "each: plays is only for playedMany");
        return walk(x.as, `${here}.as`, { ...cx, names: new Set([...cx.names, ...SONG_PLACEHOLDERS, ...PLAY_PLACEHOLDERS]) }, depth + 1);
      }
      for (const k of keys) walk(x[k], `${here}.${k}`, cx, depth + 1);
    };
    walk(v, at, c, 0);
  };

  const field = (f: unknown, at: string, c: Ctx, kind: AnswerKind) => {
    if (f === null || f === undefined) return;
    if (typeof f === "string") {
      if (/[{}]/.test(f) && /\{[^{}]+\}/.test(f)) return template(f, at, c);
      return path(f, at, kind);
    }
    if (!obj(f)) fail(at, "must be a path, a template or { path, … }");
    const o = f as Record<string, any>;
    fields(o, ["path", "unit", "map", "number"], at, fail);
    path(o.path, `${at}.path`, kind);
    if (o.unit !== undefined && !["s", "ms", "ticks"].includes(o.unit)) fail(`${at}.unit`, "must be s, ms or ticks");
    if (o.map !== undefined && (!obj(o.map) || Object.values(o.map).some((x) => typeof x !== "string"))) fail(`${at}.map`, "must be { value: code }");
    if (o.number !== undefined && o.number !== true) fail(`${at}.number`, "must be true");
  };

  const errors = (v: unknown, at: string, kind: AnswerKind) => {
    if (v === undefined) return;
    if (!Array.isArray(v)) fail(at, "must be a list of rules");
    (v as unknown[]).forEach((r, i) => {
      const here = `${at}[${i}]`;
      if (!obj(r)) fail(here, "must be { when, … }");
      const rule = r as Record<string, any>;
      fields(rule, ["when", "message", "signedOut", "missing", "rejected", "retryAfter"], here, fail);
      if (!obj(rule.when)) fail(`${here}.when`, "must be { status, header or path }");
      const w = rule.when as Record<string, any>;
      fields(w, ["status", "header", "path", "is", "missing"], `${here}.when`, fail);
      if (w.status === undefined && w.header === undefined && w.path === undefined) fail(`${here}.when`, "needs status, header or path");
      if (w.header !== undefined && w.path !== undefined) fail(`${here}.when`, "takes a header or a path, not both");
      if (w.status !== undefined && (!Array.isArray(w.status) || !w.status.length
          || w.status.some((s: unknown) => !Number.isInteger(s) || (s as number) < 100 || (s as number) > 599)))
        fail(`${here}.when.status`, "must be a list of HTTP statuses");
      if (w.header !== undefined && (typeof w.header !== "string" || !w.header)) fail(`${here}.when.header`, "must be a header name");
      if (w.path !== undefined) path(w.path, `${here}.when.path`, kind);
      if (w.missing !== undefined && w.missing !== true) fail(`${here}.when.missing`, "must be true");
      if ("is" in w && (w.is === null || typeof w.is === "object")) fail(`${here}.when.is`, "must be text, a number or true/false");
      if (rule.message !== undefined) path(rule.message, `${here}.message`, kind);
      for (const k of ["signedOut", "missing", "rejected"]) {
        const c = rule[k];
        if (c === undefined || c === true) continue;
        if (!obj(c)) fail(`${here}.${k}`, "must be true or { path, in }");
        fields(c, ["path", "in", "is"], `${here}.${k}`, fail);
        path(c.path, `${here}.${k}.path`, kind);
        if (c.in !== undefined && (!Array.isArray(c.in) || c.in.some((x: unknown) => x === null || typeof x === "object")))
          fail(`${here}.${k}.in`, "must be a list of values");
      }
      if (rule.retryAfter !== undefined) {
        const ra = rule.retryAfter;
        if (!obj(ra)) fail(`${here}.retryAfter`, "must be { header } or { path }");
        fields(ra, ["header", "path"], `${here}.retryAfter`, fail);
        if (ra.path !== undefined) path(ra.path, `${here}.retryAfter.path`, kind);
        if (ra.header !== undefined && typeof ra.header !== "string") fail(`${here}.retryAfter.header`, "must be a header name");
      }
    });
  };

  if (d.base !== undefined) {
    template(d.base, "base", { names: new Set(["server"]) });
    url(d.base, "base", { names: new Set(["server"]) });
  }
  errors(d.errors, "errors", top);

  const auth = d.auth;
  if (auth !== undefined) {
    if (!obj(auth)) fail("auth", "must be { type, … }");
    const a = auth as Record<string, any>;
    const g = ctx([]);
    const want: Record<string, string[]> = { none: [], query: ["name", "value"], header: ["name", "value"], basic: ["user", "password"],
                                              login: ["request", "token", "send"], subsonic: ["user", "password", "apiKey"],
                                              browser: ["site", "key", "kind", "send"] };
    if (!Object.prototype.hasOwnProperty.call(want, a.type)) fail("auth.type", `must be one of ${Object.keys(want).join(", ")}`);
    fields(a, ["type", ...want[a.type]], "auth", fail);
    if (a.type === "query" || a.type === "header") {
      if (typeof a.name !== "string" || !a.name) fail("auth.name", "must be a name");
      template(a.value, "auth.value", g);
    }
    if (a.type === "basic") { template(a.user, "auth.user", g); template(a.password, "auth.password", g); }
    if (a.type === "subsonic") {
      for (const k of ["user", "password", "apiKey"]) if (a[k] !== undefined) template(a[k], `auth.${k}`, g);
      if (a.apiKey === undefined && (a.user === undefined || a.password === undefined)) fail("auth", "subsonic needs user and password, or apiKey");
    }
    if (a.type === "login") {
      const k = request(a.request, "auth.request", g);
      path(a.token, "auth.token", k);
      if (!obj(a.send)) fail("auth.send", "must be { type, name, value }");
      fields(a.send, ["type", "name", "value"], "auth.send", fail);
      if (a.send.type !== "query" && a.send.type !== "header") fail("auth.send.type", "must be query or header");
      if (typeof a.send.name !== "string" || !a.send.name) fail("auth.send.name", "must be a name");
      template(a.send.value, "auth.send.value", { ...g, token: true });
    }
    if (a.type === "browser") {
      if (typeof a.site !== "string" || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(a.site))
        fail("auth.site", "must be a host name");
      if (!(m.browserStorage ?? []).includes(a.site)) fail("auth.site", `${a.site} is not in permissions.browserStorage`);
      if (typeof a.key !== "string" || !a.key) fail("auth.key", "must be a name");
      if (!(BROWSER_KINDS as readonly unknown[]).includes(a.kind)) fail("auth.kind", `must be one of ${BROWSER_KINDS.join(", ")}`);
      if (!obj(a.send)) fail("auth.send", "must be { type: cookie } or { type: header, name, prefix }");
      if (a.send.type === "cookie") fields(a.send, ["type"], "auth.send", fail);
      else if (a.send.type === "header") {
        fields(a.send, ["type", "name", "prefix"], "auth.send", fail);
        if (typeof a.send.name !== "string" || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(a.send.name)) fail("auth.send.name", "must be a header name");
        if (a.send.prefix !== undefined && typeof a.send.prefix !== "string") fail("auth.send.prefix", "must be text");
      } else fail("auth.send.type", "must be cookie or header");
    }
  }
  const urlSigns = auth?.type === "query" || auth?.type === "subsonic" || (auth?.type === "login" && auth?.send?.type === "query");

  if (d.pictures !== undefined) {
    if (!obj(d.pictures)) fail("pictures", "must be { path }");
    fields(d.pictures, ["path"], "pictures", fail);
    url(d.pictures.path, "pictures.path", ctx([]));
  }

  const list = (b: unknown, at: string, names: string[]) => {
    if (!obj(b)) fail(at, "must be { request, rows, pages }");
    const l = b as Record<string, any>;
    fields(l, ["request", "rows", "pages", "errors"], at, fail);
    const kind = request(l.request, `${at}.request`, ctx([...names, ...PAGE_PLACEHOLDERS]));
    errors(l.errors, `${at}.errors`, kind);
    if (!obj(l.rows)) fail(`${at}.rows`, "must be { each, id, title, … }");
    fields(l.rows, ["each", ...ROW_FIELDS], `${at}.rows`, fail);
    path(l.rows.each, `${at}.rows.each`, kind);
    if (l.rows.id === undefined || l.rows.id === null) fail(`${at}.rows.id`, "is required");
    if (l.rows.title === undefined || l.rows.title === null) fail(`${at}.rows.title`, "is required");
    rowKind = kind;
    for (const f of ROW_FIELDS) field(l.rows[f], `${at}.rows.${f}`, ctx([...names, ...PAGE_PLACEHOLDERS], { row: true }), kind);
    rowKind = top;
    if (l.pages !== undefined) {
      if (!obj(l.pages)) fail(`${at}.pages`, "must be { type, … }");
      const p = l.pages as Record<string, any>;
      if (!(PAGE_TYPES as readonly unknown[]).includes(p.type)) fail(`${at}.pages.type`, `must be one of ${PAGE_TYPES.join(", ")}`);
      const allowed: Record<string, string[]> = { none: ["limit"], offset: ["limit", "total"], page: ["limit", "first", "total"],
                                                  cursor: ["limit", "next"], link: ["limit", "next"] };
      fields(p, ["type", ...allowed[p.type]], `${at}.pages`, fail);
      if (p.limit !== undefined && (!Number.isInteger(p.limit) || p.limit < 1 || p.limit > 100)) fail(`${at}.pages.limit`, "must be 1 to 100");
      if (p.first !== undefined && p.first !== 0 && p.first !== 1) fail(`${at}.pages.first`, "must be 0 or 1");
      if (p.total !== undefined) path(p.total, `${at}.pages.total`, kind);
      if (p.type === "cursor" || p.type === "link") path(p.next, `${at}.pages.next`, kind);
    }
  };

  if (d.search !== undefined) list(d.search, "search", ["query", ...(m.filterKeys ?? []).map((k) => `filter.${k}`)]);
  if (d.related !== undefined) list(d.related, "related", ["copy.id", ...SONG_PLACEHOLDERS]);

  if (d.stream !== undefined) {
    if (!obj(d.stream)) fail("stream", "must be { url, … }");
    const s = d.stream as Record<string, any>;
    fields(s, ["url", "signed", "check", "request", "pick", "smallest", "ext", "mime", "duration", "title", "artist", "pageUrl",
               "quality", "errors", "live"], "stream", fail);
    if (s.live !== undefined && typeof s.live !== "boolean") fail("stream.live", "must be true or false");
    const kind = s.request !== undefined ? request(s.request, "stream.request", ctx(["id"])) : top;
    pickKind = kind;
    errors(s.errors, "stream.errors", kind);
    if (s.pick !== undefined) path(s.pick, "stream.pick", kind);
    if (s.smallest !== undefined) path(s.smallest, "stream.smallest", kind);
    if ((s.pick !== undefined || s.smallest !== undefined) && s.request === undefined) fail("stream.pick", "needs stream.request");
    const c = ctx(["id"], { pick: s.pick !== undefined || s.smallest !== undefined });
    const taken = typeof s.url === "string" ? /^\{\s*(pick|row)\.([^{}]+)\}$/.exec(s.url.trim()) : null;
    if (taken?.[1] === "pick") {
      if (s.pick === undefined) fail("stream.url", "{pick.…} needs stream.pick");
      template(s.url, "stream.url", c);
    } else if (taken?.[1] === "row") {
      const lists = [d.search, d.related].filter((l) => obj(l) && obj((l as any).rows));
      if (!lists.length) fail("stream.url", "{row.…} needs search or related");
      rowKind = kindOf((lists[0] as any).request?.answer ?? d.answer, "stream.url");
      template(s.url, "stream.url", { ...c, row: true });
      rowKind = top;
      if (s.request !== undefined) fail("stream.request", "a {row.…} address takes no request");
    } else url(s.url, "stream.url", c);
    if (s.signed !== undefined && typeof s.signed !== "boolean") fail("stream.signed", "must be true or false");
    if (s.signed === true && !urlSigns) fail("stream.signed", "needs a sign-in that travels in the address: query, subsonic, or login sent as query");
    if (s.check !== undefined && s.check !== "range") fail("stream.check", "must be range");
    for (const k of ["ext", "mime", "duration", "title", "artist", "pageUrl"]) {
      if (s[k] !== undefined && s.request === undefined && typeof s[k] === "string" && !/\{[^{}]+\}/.test(s[k]))
        fail(`stream.${k}`, "a path needs stream.request");
      field(s[k], `stream.${k}`, c, kind);
    }
    if (s.quality !== undefined) {
      if (!obj(s.quality)) fail("stream.quality", "must be { codec, bitrate, … }");
      fields(s.quality, [...QUALITY_FIELDS], "stream.quality", fail);
      for (const k of QUALITY_FIELDS) field(s.quality[k], `stream.quality.${k}`, c, kind);
    }
    pickKind = top;
  }

  if (d.match !== undefined) {
    if (!obj(d.match)) fail("match", "must be { query }");
    fields(d.match, ["query"], "match", fail);
    if (d.match.query !== undefined) template(d.match.query, "match.query", ctx(SONG_PLACEHOLDERS));
    if (d.search === undefined) fail("match", "needs a search block");
  }

  const call = (b: unknown, at: string, names: string[], o: { each?: boolean } = {}) => {
    if (!obj(b)) fail(at, "must be { request, errors }");
    fields(b as Record<string, unknown>, ["request", "errors"], at, fail);
    const kind = request((b as any).request, `${at}.request`, ctx(names), o);
    errors((b as any).errors, `${at}.errors`, kind);
    return kind;
  };
  if (d.played !== undefined) call(d.played, "played", [...SONG_PLACEHOLDERS, ...PLAY_PLACEHOLDERS]);
  if (d.playedMany !== undefined) call(d.playedMany, "playedMany", [], { each: true });
  if (d.liked !== undefined) call(d.liked, "liked", [...SONG_PLACEHOLDERS, "liked.on"]);
  if (d.playing !== undefined) {
    call(d.playing, "playing", [...SONG_PLACEHOLDERS]);
    if (m.capabilities && !m.capabilities.includes("events")) fail("playing", 'needs "events" in the manifest\'s capabilities');
  }
  if (d.check !== undefined) {
    if (!obj(d.check)) fail("check", "must be { request, account, server }");
    fields(d.check, ["request", "errors", "account", "server"], "check", fail);
    const kind = request(d.check.request, "check.request", ctx([]));
    errors(d.check.errors, "check.errors", kind);
    field(d.check.account, "check.account", ctx([]), kind);
    field(d.check.server, "check.server", ctx([]), kind);
  }
  if (d.requests !== undefined) {
    if (!obj(d.requests)) fail("requests", "must be { name: { request, errors } }");
    for (const [name, b] of Object.entries(d.requests)) {
      if (!/^[A-Za-z][\w-]{0,63}$/.test(name)) fail("requests", `${name} is not a name: use letters, digits, - and _`);
      if ((REQUEST_BLOCKS as readonly string[]).includes(name)) fail(`requests.${name}`, "is the name of a block");
      call(b, `requests.${name}`, ["query", ...(m.filterKeys ?? []).map((k) => `filter.${k}`), "id", ...PAGE_PLACEHOLDERS, "copy.id", ...SONG_PLACEHOLDERS, ...PLAY_PLACEHOLDERS, "liked.on"]);
    }
  }

  if (!m.hasCode) {
    for (const r of m.roles) {
      const block = ROLE_BLOCK[r];
      if (!block) fail("", `a ${r} source needs code: give the manifest entry.sidecar`);
      if (d[block] === undefined) fail("", `a ${r} source needs ${block}`);
    }
  }
}

function fields(o: Record<string, unknown>, allowed: string[], at: string, fail: (at: string, why: string) => never) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(at, `unknown field ${k}`);
}
