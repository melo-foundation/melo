import { createHash, randomBytes } from "crypto";
import type { AuthDef, RequestDef } from "./format";
import { fillText, placeholdersOf, type Lookup } from "./template";
import { DefinitionError } from "./request";

export const SUBSONIC_VERSION = "1.16.1";
export const SUBSONIC_CLIENT = "melo";

export interface Signed { query: Array<[string, string]>; headers: Record<string, string> }
export const UNSIGNED: Signed = { query: [], headers: {} };

export const md5 = (s: string) => createHash("md5").update(s, "utf8").digest("hex");
export const salt = () => randomBytes(6).toString("hex");

export function authSettingKeys(a: AuthDef | undefined): string[] {
  if (!a) return [];
  const texts: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string") texts.push(v);
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === "object") Object.values(v).forEach(add);
  };
  add(a);
  const keys = new Set<string>();
  for (const t of texts) {
    let phs: string[] = [];
    try { phs = placeholdersOf(t); } catch { }
    for (const p of phs) if (p.startsWith("setting.")) keys.add(p.slice(8));
  }
  return [...keys];
}

export function settingOf(t: string | undefined): string | undefined {
  const m = /^\{setting\.([^{}]+)\}$/.exec((t ?? "").trim());
  return m?.[1];
}

export type SoftFill = (t: string) => { text: string; pending: boolean };

export interface SubsonicSigned extends Signed { mode: "apiKey" | "token" }

export function subsonicPairs(a: Extract<AuthDef, { type: "subsonic" }>, soft: SoftFill, name: string, json: boolean,
                              note: (secret: string) => void): SubsonicSigned {
  const q: Array<[string, string]> = [["v", SUBSONIC_VERSION], ["c", SUBSONIC_CLIENT], ["f", json ? "json" : "xml"]];
  const key = a.apiKey ? soft(a.apiKey) : { text: "", pending: false };
  if (key.text) {
    note(key.text);
    return { query: [...q, ["apiKey", key.text]], headers: {}, mode: "apiKey" };
  }
  const pw = a.password ? soft(a.password) : { text: "", pending: false };
  if (!pw.text && (key.pending || pw.pending))
    throw new DefinitionError(`${name}: the keyring has not answered yet. Unlock it, then try again.`);
  const user = a.user ? soft(a.user).text.trim() : "";
  if (!user) throw new DefinitionError(`${name}: no user set.`, { setting: settingOf(a.user) ?? "user" });
  const s = salt(), t = md5(pw.text + s);
  note(pw.text); note(t); note(s);
  return { query: [...q, ["u", user], ["t", t], ["s", s]], headers: {}, mode: "token" };
}

export function basicHeader(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;
}

export interface LoginState { key: string; token: string }
const LOGIN_STORE = "definition.login";

export function loginKey(origin: string, filled: unknown): string {
  return createHash("sha256").update(JSON.stringify([origin, filled])).digest("hex");
}

export function storedLogin(storage: { get(k: string): unknown }, key: string): string | undefined {
  const s = storage.get(LOGIN_STORE) as LoginState | undefined;
  return s && typeof s === "object" && s.key === key && typeof s.token === "string" && s.token ? s.token : undefined;
}

export function keepLogin(storage: { set(k: string, v: unknown): void }, state: LoginState | null): void {
  storage.set(LOGIN_STORE, state);
}

export function sendToken(send: Extract<AuthDef, { type: "login" }>["send"], token: string, look: Lookup): Signed {
  const value = fillText(send.value, (n) => (n === "token" ? token : look(n)));
  return send.type === "query" ? { query: [[send.name, value]], headers: {} } : { query: [], headers: { [send.name]: value } };
}

export const loginRequest = (a: Extract<AuthDef, { type: "login" }>): RequestDef => a.request;
