import type { AnswerKind, AuthDef, BrowserKind, Definition, ErrorRule, RequestDef } from "./format";
import { fillText, fillUrl, type Lookup } from "./template";
import { jsonReader, firstText, type Reader } from "./path";
import { buildRequest, DefinitionError, redact, send, type Answer, type Built, type Markup, type SendEnv } from "./request";
import { judge } from "./errors";
import { authSettingKeys, basicHeader, keepLogin, loginKey, sendToken, settingOf, storedLogin, subsonicPairs,
         UNSIGNED, type Signed } from "./auth";

export interface SettingRow { key: string; type: string; label?: string; required?: unknown; perProfile?: unknown }

export interface CoreEnv {
  id: string;
  name: string;
  fetch: typeof fetch;
  settings: { get(key: string, account?: string): unknown };
  rows: SettingRow[];
  serverKey?: string;
  network?: string[];
  storage: { get(k: string): unknown; set(k: string, v: unknown): void };
  markup?: () => Promise<Markup>;
  observe?: (o: Observed) => void;
  maxAnswer?: number;
  cutAnswer?: boolean;
  browser?: (o: { origin: string; key: string; kind: BrowserKind }) => Promise<string | null>;
}

export interface ShownRequest { method: string; url: string; headers: Record<string, string>; body?: string }
export interface Observed { request: ShownRequest; answer: Answer; ms: number }

export type Values = Record<string, unknown>;
export interface CallOptions { errors?: ErrorRule[]; account?: string; kind?: AnswerKind; init?: RequestInit }
export interface Called { answer: Answer; reader: Reader }

const MAX_NOTED = 64;

export class Core {
  readonly def: Definition;
  readonly env: CoreEnv;
  private refused: { tried: string; message: string; setting?: string } | null = null;
  private noted: string[] = [];
  private login: { key: string; token: string } | null = null;
  private signingIn: Promise<string> | null = null;
  private readonly secretKeys: Set<string>;

  constructor(def: Definition, env: CoreEnv) {
    this.def = def;
    this.env = env;
    this.secretKeys = new Set(env.rows.filter((r) => r.type === "secret").map((r) => r.key));
  }

  get name() { return this.env.name; }

  note(secret: string) {
    if (!secret || secret.length < 3 || this.noted.includes(secret)) return;
    this.noted.push(secret);
    if (this.noted.length > MAX_NOTED) this.noted.shift();
  }

  redact(message: string, account?: string): string {
    const secrets = [...this.noted];
    for (const k of this.secretKeys) {
      const v = this.value(k, account);
      if (typeof v === "string") secrets.push(v);
    }
    return redact(message, secrets);
  }

  private row(key: string) { return this.env.rows.find((r) => r.key === key); }

  private value(key: string, account?: string): unknown {
    return this.env.settings.get(key, this.row(key)?.perProfile === true ? account : undefined);
  }

  private needs(key: string, what: string): DefinitionError {
    return new DefinitionError(`${this.name}: ${what}`, { setting: key });
  }

  setting(key: string, account?: string, soft?: { pending: boolean }): string {
    const raw = this.value(key, account);
    if (raw === undefined && this.secretKeys.has(key)) {
      if (soft) { soft.pending = true; return ""; }
      throw new DefinitionError(`${this.name}: the keyring has not answered yet. Unlock it, then try again.`);
    }
    const v = raw === undefined || raw === null ? "" : typeof raw === "string" ? raw : String(raw);
    const text = this.secretKeys.has(key) ? v : v.trim();
    if (!text && this.row(key)?.required === true && !soft) throw this.needs(key, `no ${this.row(key)?.label ?? key} set.`);
    return text;
  }

  server(account?: string): string {
    const key = this.env.serverKey;
    if (!key) throw new DefinitionError(`${this.name}: the manifest names no server row`);
    const raw = this.setting(key, account);
    if (!raw) throw this.needs(key, "no server set.");
    let u: URL | null = null;
    try { u = new URL(raw); } catch { u = null; }
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname) throw this.needs(key, "not a server address.");
    if (u.username || u.password) throw this.needs(key, "put the user and password in their own fields.");
    u.search = "";
    u.hash = "";
    return u.href.replace(/\/+$/, "");
  }

  lookup(values: Values = {}, account?: string, soft?: { pending: boolean }): Lookup {
    const look: Lookup = (name) => {
      if (Object.prototype.hasOwnProperty.call(values, name)) return values[name];
      if (name === "server") return this.server(account);
      if (name === "base") return this.def.base ? fillUrl(this.def.base, (n) => (n === "base" ? "" : look(n))) : "";
      if (name.startsWith("setting.")) return this.setting(name.slice(8), account, soft);
      return undefined;
    };
    return look;
  }

  async reader(kind: AnswerKind): Promise<Reader> {
    if (kind === "json") return jsonReader;
    if (!this.env.markup) throw new DefinitionError(`${this.name}: this melo cannot read ${kind.toUpperCase()} answers`);
    return (await this.env.markup()).readers[kind];
  }

  kindOf(req: RequestDef): AnswerKind { return req.answer ?? this.def.answer ?? "json"; }

  private sendEnv(): SendEnv {
    return { fetch: this.env.fetch, name: this.name, markup: this.env.markup,
             ...(this.env.maxAnswer ? { maxAnswer: this.env.maxAnswer } : {}), ...(this.env.observe ? { keepText: true } : {}),
             ...(this.env.cutAnswer ? { cut: true } : {}) };
  }

  shown(b: Built, account?: string): ShownRequest {
    const r = (t: string) => this.redact(t, account);
    return { method: b.method, url: r(b.url), headers: Object.fromEntries(Object.entries(b.headers).map(([k, v]) => [k, r(v)])),
             ...(b.body !== undefined ? { body: r(b.body) } : {}) };
  }

  async prepare(req: RequestDef, values: Values, o: CallOptions = {}): Promise<ShownRequest> {
    const look = this.lookup(values, o.account);
    const bare = buildRequest(req, look);
    const signed = await this.sign(bare.url, look, o.account, o.kind ?? this.kindOf(req));
    return this.shown(buildRequest(req, look, signed), o.account);
  }

  private attempt(account?: string): string {
    return JSON.stringify(this.env.rows.map((r) => this.value(r.key, account) ?? null));
  }

  unlessRefused(account?: string) {
    if (this.refused && this.refused.tried === this.attempt(account))
      throw new DefinitionError(this.refused.message, { kind: "signedOut", ...(this.refused.setting ? { setting: this.refused.setting } : {}) });
  }

  private refusedSetting(mode?: "apiKey" | "token", account?: string): string | undefined {
    const a = this.def.auth;
    if (a?.type === "subsonic") return settingOf(mode === "apiKey" ? a.apiKey : a.password) ?? settingOf(a.apiKey);
    const keys = authSettingKeys(a);
    return keys.find((k) => this.secretKeys.has(k) && !!this.value(k, account)) ?? keys.find((k) => this.secretKeys.has(k)) ?? keys[0];
  }

  private refuse(message: string, account?: string, mode?: "apiKey" | "token"): DefinitionError {
    const setting = this.refusedSetting(mode, account);
    if (this.def.auth?.type !== "browser") this.refused = { tried: this.attempt(account), message, ...(setting ? { setting } : {}) };
    return new DefinitionError(message, { kind: "signedOut", ...(setting ? { setting } : {}) });
  }

  private loginOrigin(look: Lookup): string | null {
    const a = this.def.auth;
    if (a?.type !== "login") return null;
    try { return new URL(fillUrl(a.request.url, look)).origin; } catch { return null; }
  }

  private async token(look: Lookup, account?: string): Promise<string> {
    const a = this.def.auth as Extract<AuthDef, { type: "login" }>;
    const filled = buildRequest(a.request, look);
    const key = loginKey(new URL(filled.url).origin, filled);
    if (this.login?.key === key) return this.login.token;
    const kept = storedLogin(this.env.storage, key);
    if (kept) { this.login = { key, token: kept }; this.note(kept); return kept; }
    if (!this.signingIn) {
      this.signingIn = (async () => {
        this.unlessRefused(account);
        const kind = this.kindOf(a.request);
        const answer = await send(filled, this.sendEnv(), kind);
        const reader = await this.reader(kind);
        const out = judge(this.def.errors ?? [], answer, reader, this.name);
        if (out?.kind === "signedOut" || answer.status === 401 || answer.status === 403)
          throw this.refuse(out?.kind === "signedOut" ? out.message : `${this.name}: the sign-in was refused`, account);
        if (out) throw new DefinitionError(out.message);
        const token = answer.body === undefined ? undefined : firstText(reader, answer.body, a.token);
        if (!token) throw new DefinitionError(`${this.name}: the sign-in answered no token`);
        this.note(token);
        this.login = { key, token };
        keepLogin(this.env.storage, { key, token });
        return token;
      })().finally(() => { this.signingIn = null; });
    }
    return this.signingIn;
  }

  private forgetToken() {
    this.login = null;
    keepLogin(this.env.storage, null);
  }

  async sign(url: string, look: Lookup, account?: string, kind: AnswerKind = "json"): Promise<Signed & { mode?: "apiKey" | "token" }> {
    const a = this.def.auth;
    if (!a || a.type === "none") return UNSIGNED;
    if (a.type === "query" || a.type === "header") {
      const v = fillText(a.value, look);
      this.note(v);
      return a.type === "query" ? { query: [[a.name, v]], headers: {} } : { query: [], headers: { [a.name]: v } };
    }
    if (a.type === "basic") {
      const user = fillText(a.user, look), pw = fillText(a.password, look);
      const h = basicHeader(user, pw);
      this.note(pw); this.note(h.slice(6));
      return { query: [], headers: { Authorization: h } };
    }
    if (a.type === "subsonic") {
      const soft = (t: string) => {
        const flag = { pending: false };
        const text = fillText(t, this.lookup({}, account, flag));
        return { text, pending: flag.pending };
      };
      return subsonicPairs(a, soft, this.name, kind === "json", (s) => this.note(s));
    }
    if (a.type === "browser") return this.browserSigned(a, url);
    if (new URL(url).origin !== this.loginOrigin(look)) return UNSIGNED;
    return sendToken(a.send, await this.token(look, account), look);
  }

  private async browserSigned(a: Extract<AuthDef, { type: "browser" }>, url: string): Promise<Signed> {
    const host = new URL(url).hostname.toLowerCase();
    if (host !== a.site && !host.endsWith("." + a.site)) return UNSIGNED;
    if (!this.env.browser) throw new DefinitionError(`${this.name}: this melo cannot read the browser`);
    let value: string | null;
    try { value = await this.env.browser({ origin: `https://${a.site}`, key: a.key, kind: a.kind }); }
    catch (e) { throw new DefinitionError(`${this.name}: ${String((e as Error)?.message ?? e).replace(/^melo: /, "")}`); }
    if (!value) throw new DefinitionError(`${this.name}: not signed in to ${a.site} in your browser.`, { kind: "signedOut" });
    this.note(value);
    if (a.send.type === "cookie") return { query: [], headers: { Cookie: `${a.key}=${value}` } };
    return { query: [], headers: { [a.send.name]: `${a.send.prefix ?? ""}${value}` } };
  }

  async signedUrl(url: string, account?: string): Promise<string> {
    const look = this.lookup({}, account);
    this.unlessRefused(account);
    const s = await this.sign(url, look, account);
    const u = new URL(url);
    for (const [k, v] of s.query) u.searchParams.set(k, v);
    return u.href;
  }

  async call(req: RequestDef, values: Values, o: CallOptions = {}): Promise<Called> {
    try {
      return await this.callOnce(req, values, o, false);
    } catch (e) {
      if (e instanceof DefinitionError) { e.message = this.redact(e.message, o.account); throw e; }
      throw new DefinitionError(this.redact(String((e as Error)?.message ?? e), o.account));
    }
  }

  private async callOnce(req: RequestDef, values: Values, o: CallOptions, again: boolean): Promise<Called> {
    this.unlessRefused(o.account);
    const look = this.lookup(values, o.account);
    const kind = o.kind ?? this.kindOf(req);
    const bare = buildRequest(req, look);
    const signed = await this.sign(bare.url, look, o.account, kind);
    const built = buildRequest(req, look, signed);
    const t0 = Date.now();
    const answer = await send(built, this.sendEnv(), kind, o.init);
    this.env.observe?.({ request: this.shown(built, o.account), answer, ms: Date.now() - t0 });
    if (this.def.auth?.type === "login" && answer.status === 401 && signed !== UNSIGNED) {
      this.forgetToken();
      if (!again) return this.callOnce(req, values, o, true);
    }
    const reader = await this.reader(kind);
    const out = judge([...(this.def.errors ?? []), ...(o.errors ?? [])], answer, reader, this.name);
    if (!out) return { answer, reader };
    if (out.kind === "signedOut") throw this.refuse(out.message, o.account, signed.mode);
    throw new DefinitionError(out.message, { ...(out.kind !== "fail" ? { kind: out.kind } : {}), status: out.status,
                                             ...(out.kind === "retryAfter" && out.seconds !== undefined ? { retryAfter: out.seconds } : {}) });
  }
}
