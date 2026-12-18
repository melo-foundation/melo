import { loadSettings, saveSettings, refreshSettingsBackup } from "../settings";
import { hasSecret, type SettingsField } from "./ui-manifest";
import { accountSlot, retireAccountSlots } from "./accounts";
import { accountOf, askKeyring, heldAccounts, heldSecret, holdSecret, keyringAnswered, keyringAsked, receiveKeyring,
         type KeyringState } from "./secrets";

function stored(id: string): Record<string, unknown> {
  const s = loadSettings();
  return s.plugins?.settings?.[id] ?? {};
}

const SLOT = /^[0-9a-z]{1,64}$/i;
const slotKey = (key: string, slot: string) => `${key}@${slot}`;

function blankOf(f: SettingsField): unknown {
  if (f.type === "secret") return keyringAnswered() ? (typeof f.default === "string" ? f.default : "") : undefined;
  return f.default;
}

function slotValue(id: string, f: SettingsField, slot: string, have: Record<string, unknown>): unknown {
  const k = slotKey(f.key, slot);
  const kept = f.type === "secret" ? heldSecret(accountOf(id, k)) : undefined;
  if (kept !== undefined) return kept;
  return Object.prototype.hasOwnProperty.call(have, k) ? have[k] : blankOf(f);
}

const entryAccount = (id: string, item: string, key: string) => accountOf(id, key ? `${item}@${key}` : item);
const isEntry = (e: unknown): e is Record<string, unknown> => !!e && typeof e === "object" && !Array.isArray(e);
const MAX_ENTRIES = 64;

function listValue(id: string, f: SettingsField, have: Record<string, unknown>): Record<string, unknown>[] {
  const items = f.items ?? [];
  let entries: Record<string, unknown>[] = [];
  if (Array.isArray(have[f.key])) entries = (have[f.key] as unknown[]).filter(isEntry);
  else if (items.some((i) => i.type !== "secret" && typeof have[i.key] === "string" && have[i.key] !== ""))
    entries = [{ key: "", ...Object.fromEntries(items.filter((i) => i.type !== "secret").map((i) => [i.key, have[i.key]])) }];
  return entries.map((e) => {
    const key = typeof e.key === "string" ? e.key : "";
    const out: Record<string, unknown> = { key };
    for (const i of items) {
      if (i.type === "secret") {
        const v = heldSecret(entryAccount(id, i.key, key));
        if (v !== undefined) out[i.key] = v;
        else if (keyringAnswered()) out[i.key] = "";
      } else out[i.key] = typeof e[i.key] === "string" ? e[i.key] : typeof i.default === "string" ? i.default : "";
    }
    return out;
  });
}

function listFits(f: SettingsField, v: unknown, platform: NodeJS.Platform): boolean {
  if (!Array.isArray(v) || v.length > MAX_ENTRIES) return false;
  const keys = new Set<string>();
  for (const e of v) {
    if (!isEntry(e)) return false;
    if (e.key !== undefined) {
      if (typeof e.key !== "string" || (e.key !== "" && !SLOT.test(e.key)) || keys.has(e.key)) return false;
      keys.add(e.key);
    }
    for (const i of f.items ?? []) if (e[i.key] !== undefined && !fitsField(i, e[i.key], platform)) return false;
  }
  return true;
}

function newKey(taken: Set<string>): string {
  for (;;) {
    const k = Math.random().toString(36).slice(2, 10);
    if (k && SLOT.test(k) && !taken.has(k)) return k;
  }
}

function setList(id: string, f: SettingsField, value: Record<string, unknown>[]): void {
  const items = f.items ?? [];
  const before = listValue(id, f, stored(id)).map((e) => e.key as string);
  const taken = new Set([...before, ...value.map((e) => e.key).filter((k): k is string => typeof k === "string")]);
  const plain = value.map((e) => {
    const key = typeof e.key === "string" ? e.key : newKey(taken);
    taken.add(key);
    const out: Record<string, unknown> = { key };
    for (const i of items) {
      if (i.type !== "secret") out[i.key] = typeof e[i.key] === "string" ? e[i.key] : "";
      else if (typeof e[i.key] === "string" && heldSecret(entryAccount(id, i.key, key)) !== e[i.key])
        holdSecret(entryAccount(id, i.key, key), e[i.key] as string);
    }
    return out;
  });
  const kept = new Set(plain.map((e) => e.key as string));
  for (const k of before) if (!kept.has(k)) for (const i of items) if (i.type === "secret") holdSecret(entryAccount(id, i.key, k), "");
  const s = loadSettings();
  const all = { ...(s.plugins?.settings ?? {}) };
  const mine = { ...(all[id] ?? {}) };
  for (const i of items) delete mine[i.key];
  all[id] = { ...mine, [f.key]: plain };
  saveSettings({ plugins: { ...(s.plugins ?? { enabled: {}, grants: {} }), settings: all } });
}

export function pluginSettings(id: string, schema: SettingsField[], slot?: string): Record<string, unknown> {
  const have = stored(id);
  const out: Record<string, unknown> = {};
  for (const f of schema) {
    if (f.type === "action") continue;
    if (f.type === "list") { out[f.key] = listValue(id, f, have); continue; }
    if (f.perProfile) {
      if (slot === undefined || !SLOT.test(slot)) continue;
      const v = slotValue(id, f, slot, have);
      if (v !== undefined) out[f.key] = v;
      continue;
    }
    const kept = f.type === "secret" ? heldSecret(accountOf(id, f.key)) : undefined;
    if (kept !== undefined) out[f.key] = kept;
    else if (Object.prototype.hasOwnProperty.call(have, f.key)) out[f.key] = have[f.key];
    else if (f.type === "secret") { if (keyringAnswered()) out[f.key] = typeof f.default === "string" ? f.default : ""; }
    else if (f.default !== undefined) out[f.key] = f.default;
  }
  return out;
}

export function profileSettings(id: string, schema: SettingsField[]):
    { accounts: Record<string, Record<string, unknown>>; blank: Record<string, unknown> } {
  const have = stored(id);
  const accounts: Record<string, Record<string, unknown>> = {};
  const blank: Record<string, unknown> = {};
  for (const f of schema) {
    if (!f.perProfile) continue;
    const b = blankOf(f);
    if (b !== undefined) blank[f.key] = b;
    const slots = new Set<string>();
    for (const k of Object.keys(have)) if (k.startsWith(`${f.key}@`)) slots.add(k.slice(f.key.length + 1));
    if (f.type === "secret") for (const a of heldAccounts(accountOf(id, `${f.key}@`))) slots.add(a);
    for (const slot of slots) {
      if (!SLOT.test(slot)) continue;
      const v = slotValue(id, f, slot, have);
      if (v !== undefined) (accounts[slot] ??= {})[f.key] = v;
    }
  }
  return { accounts, blank };
}

const MAX_TEXT = 4096;
export function isValidUrlSetting(v: unknown): boolean {
  if (typeof v !== "string" || v.length > MAX_TEXT) return false;
  if (v === "") return true;
  if (/[\s\0-\x1f]/.test(v)) return false;
  try {
    const u = new URL(v);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (!u.hostname || u.username || u.password) return false;
    return true;
  } catch { return false; }
}
const MAX_WIN_SECRET_BYTES = 2560;
export function fitsField(f: SettingsField, v: unknown, platform: NodeJS.Platform = process.platform): boolean {
  switch (f.type) {
    case "toggle": return typeof v === "boolean";
    case "select": return typeof v === "string" && (f.options ?? []).some((o) => o.value === v);
    case "slider": return typeof v === "number" && Number.isFinite(v)
      && (f.from === undefined || v >= f.from) && (f.to === undefined || v <= f.to);
    case "text": return typeof v === "string" && v.length <= MAX_TEXT;
    case "secret": return typeof v === "string" && v.length <= MAX_TEXT
      && (platform !== "win32" || Buffer.byteLength(v, "utf8") <= MAX_WIN_SECRET_BYTES);
    case "url": return isValidUrlSetting(v);
    case "file": return typeof v === "string" && v.length <= MAX_TEXT && !/[\\/]/.test(v);
    case "list": return listFits(f, v, platform);
    default: return false;
  }
}

export function settingRefused(schema: SettingsField[], key: string, value: unknown): boolean {
  const field = schema.find((f) => f.key === key);
  return !!field && field.type !== "action" && !fitsField(field, value);
}

export function clearPluginSetting(id: string, key: string): void {
  const s = loadSettings();
  const mine = s.plugins?.settings?.[id];
  if (!mine || !Object.prototype.hasOwnProperty.call(mine, key)) return;
  const { [key]: _gone, ...rest } = mine;
  saveSettings({ plugins: { ...(s.plugins ?? { enabled: {}, grants: {} }), settings: { ...s.plugins!.settings, [id]: rest } } });
}

export function setPluginSetting(id: string, schema: SettingsField[],
                                 key: string, value: unknown, slot?: string): Record<string, unknown> {
  const field = schema.find((f) => f.key === key);
  if (!field || field.type === "action" || !fitsField(field, value)) return pluginSettings(id, schema, slot);
  if (field.perProfile && (slot === undefined || !SLOT.test(slot))) return pluginSettings(id, schema, slot);
  if (field.type === "list") { setList(id, field, value as Record<string, unknown>[]); return pluginSettings(id, schema, slot); }
  if (field.type === "secret") {
    const k = field.perProfile ? slotKey(key, slot!) : key;
    holdSecret(accountOf(id, k), value as string);
    dropPlain(id, k);
    return pluginSettings(id, schema, slot);
  }
  const s = loadSettings();
  const all = { ...(s.plugins?.settings ?? {}) };
  all[id] = { ...(all[id] ?? {}), [field.perProfile ? slotKey(key, slot!) : key]: value };
  saveSettings({ plugins: { ...(s.plugins ?? { enabled: {}, grants: {} }), settings: all } });
  return pluginSettings(id, schema, slot);
}

function dropPlain(id: string, key: string, only?: string): void {
  const mine = loadSettings().plugins?.settings?.[id];
  if (!mine || !Object.prototype.hasOwnProperty.call(mine, key)) return;
  if (only !== undefined && mine[key] !== only) return;
  clearPluginSetting(id, key);
  refreshSettingsBackup();
}

export function plainSecrets(plugins: { id: string; settings: SettingsField[] }[]): Record<string, string> {
  const out: Record<string, string> = {};
  const all = loadSettings().plugins?.settings ?? {};
  for (const p of plugins)
    for (const f of p.settings) {
      if (f.type !== "secret") continue;
      const mine = all[p.id] ?? {};
      for (const [k, v] of Object.entries(mine))
        if ((f.perProfile ? k.startsWith(`${f.key}@`) && SLOT.test(k.slice(f.key.length + 1)) : k === f.key)
            && typeof v === "string" && v)
          out[accountOf(p.id, k)] = v;
    }
  return out;
}

const offered = new Set<string>();
export function offerSecrets(plugins: { id: string; enabled: boolean; settings: SettingsField[] }[]): void {
  const fresh = plugins.filter((p) => p.enabled && !offered.has(p.id) && hasSecret(p.settings));
  if (!fresh.length) return;
  for (const p of fresh) offered.add(p.id);
  const plain = plainSecrets(fresh);
  if (!keyringAsked() || Object.keys(plain).length) askKeyring(plain);
}

export function takeKeyring(values: Record<string, unknown>, state: KeyringState, saved: string[]): void {
  receiveKeyring(values, state);
  for (const account of saved) {
    const at = account.indexOf("/");
    const value = heldSecret(account);
    if (at > 0 && value !== undefined) dropPlain(account.slice(0, at), account.slice(at + 1), value);
  }
}

export function accountSet(id: string, schema: SettingsField[], slot: string): boolean | undefined {
  const rows = schema.filter((f) => f.perProfile);
  if (!rows.length) return true;
  const have = stored(id);
  let unknown = false;
  for (const f of rows) {
    const k = slotKey(f.key, slot);
    const v = f.type === "secret" ? heldSecret(accountOf(id, k)) ?? have[k] : have[k];
    if (v !== undefined && v !== "" && v !== false) return true;
    if (f.type === "secret" && v === undefined && !keyringAnswered()) unknown = true;
  }
  return unknown ? undefined : false;
}

function dropSlot(id: string, f: SettingsField, slot: string): void {
  const k = slotKey(f.key, slot);
  if (f.type === "secret") holdSecret(accountOf(id, k), "");
  dropPlain(id, k);
}

type Plugins = { id: string; settings: SettingsField[] }[];
type Move = { plugin: string; from: string; to: string | null };

function pendingMoves(): Move[] {
  const m = loadSettings().accountMoves;
  return Array.isArray(m) ? m.filter((x): x is Move => !!x && typeof x.plugin === "string" && typeof x.from === "string"
    && SLOT.test(x.from) && (x.to === null || (typeof x.to === "string" && SLOT.test(x.to)))) : [];
}

function moveRow(p: Plugins[number], f: SettingsField, old: string, neu: string): void {
  const have = stored(p.id);
  const k = slotKey(f.key, old);
  const v = slotValue(p.id, f, old, have);
  const set = f.type === "secret" ? heldSecret(accountOf(p.id, k)) !== undefined || typeof have[k] === "string"
    : Object.prototype.hasOwnProperty.call(have, k);
  if (set && v !== undefined) setPluginSetting(p.id, p.settings, f.key, v, neu);
  dropSlot(p.id, f, old);
}

const rowsOf = (p: Plugins[number]) => p.settings.filter((f) => f.perProfile);

function moveSlots(plugins: Plugins, from: string, to: string | null): void {
  const now = keyringAnswered();
  const moves: Move[] = [];
  for (const p of plugins) {
    const rows = rowsOf(p);
    if (!rows.length) continue;
    const old = accountSlot(p.id, from), neu = to === null ? null : accountSlot(p.id, to);
    for (const f of rows) {
      if (neu === null) dropSlot(p.id, f, old);
      else if (now || f.type !== "secret") moveRow(p, f, old, neu);
    }
    if (!now && rows.some((f) => f.type === "secret")) moves.push({ plugin: p.id, from: old, to: neu });
  }
  if (moves.length) saveSettings({ accountMoves: [...pendingMoves(), ...moves] });
  retireAccountSlots(from);
}

export function dropProfileSettings(plugins: Plugins, profile: string): void {
  moveSlots(plugins, profile, null);
}

export function moveProfileSettings(plugins: Plugins, from: string, to: string): void {
  moveSlots(plugins, from, to);
}

export function replayProfileMoves(plugins: Plugins): void {
  if (!keyringAnswered()) return;
  const moves = pendingMoves();
  if (!moves.length) return;
  saveSettings({ accountMoves: [] });
  for (const m of moves) {
    const p = plugins.find((x) => x.id === m.plugin);
    if (!p) continue;
    for (const f of rowsOf(p)) {
      if (f.type !== "secret") continue;
      if (m.to === null) dropSlot(p.id, f, m.from);
      else moveRow(p, f, m.from, m.to);
    }
  }
}

function accountKey(id: string, schema: SettingsField[], slot: string): string {
  const have = stored(id);
  return JSON.stringify(rowsOf({ id, settings: schema }).map((f) => slotValue(id, f, slot, have) ?? null));
}

export function accountProfiles(id: string, schema: SettingsField[], profiles: string[]): string[] {
  if (!schema.some((f) => f.perProfile)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of profiles) {
    const slot = accountSlot(id, p);
    if (accountSet(id, schema, slot) !== true) continue;
    const key = accountKey(id, schema, slot);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

export function copyProfileSettings(p: Plugins[number], from: string, to: string): void {
  const old = accountSlot(p.id, from), neu = accountSlot(p.id, to);
  const have = stored(p.id);
  for (const f of rowsOf(p)) {
    const v = slotValue(p.id, f, old, have);
    if (v !== undefined && v !== blankOf(f)) setPluginSetting(p.id, p.settings, f.key, v, neu);
  }
}
