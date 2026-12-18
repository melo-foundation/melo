import { existsSync } from "fs";
import { show } from "../show";
import { resolve, join, sep } from "path";

export interface UiWindow {
  id: string; qml: string; width: number; height: number;
  primary?: boolean; snapTo?: string; initial?: "shown" | "hidden";
  backing?: "menu" | "window";
  shade?: { height: number };
  resize?: { axes: "v" | "h" | "vh"; stepH?: number; stepW?: number;
             minHeight?: number; minWidth?: number };
}
export const SLOT_IDS = ["playerBar", "titleBar", "searchBar", "tabBar",
                         "queuePanel", "home", "library", "search",
                         "visualizer", "background", "eq"] as const;
export type SlotId = typeof SLOT_IDS[number];
const SLOT_SET = new Set<string>(SLOT_IDS);

export const BUTTON_BARS = ["player", "title"] as const;
export type ButtonBar = typeof BUTTON_BARS[number];
const BAR_SET = new Set<string>(BUTTON_BARS);

export interface UiButton {
  id: string; bar: ButtonBar; command: string; icon: string; label: string;
}

export interface UiFill {
  id: string; name: string; shader: string; colours: 0 | 1 | 2 | 3; base: boolean; palette: boolean; shaped: boolean;
}

export interface UiBlock {
  snap?: { distance: number };
  windows: UiWindow[];
  buttons?: UiButton[];
  fills?: UiFill[];
  slots?: Partial<Record<SlotId, string>>;
}
export type SettingsFieldType = "toggle" | "select" | "slider" | "text" | "secret" | "url" | "action" | "file" | "list";
export interface SettingsField {
  key: string; type: SettingsFieldType; label: string;
  default?: unknown;
  options?: { label: string; value: string }[];
  from?: number; to?: number; step?: number;
  placeholder?: string;
  dir?: string; extensions?: string[];
  perProfile?: boolean;
  connect?: boolean;
  required?: true | { unless: string };
  prefill?: string;
  pick?: "folder";
  when?: { key: string; value: string };
  items?: SettingsField[];
  add?: string;
}

export const hasSecret = (rows: SettingsField[]): boolean =>
  rows.some((f) => f.type === "secret" || (f.items ?? []).some((i) => i.type === "secret"));

const FIELD_TYPES: SettingsFieldType[] = ["toggle", "select", "slider", "text", "secret", "url", "action", "file"];

const INT_MAX = 2147483647;
const isPixels = (n: unknown): boolean =>
  typeof n === "number" && Number.isInteger(n) && Math.abs(n) <= INT_MAX;
const pos = (n: unknown): boolean => isPixels(n) && (n as number) > 0;
const MAX_WINDOW_EDGE = 16384;
const edgePx = (n: unknown): boolean => pos(n) && (n as number) <= MAX_WINDOW_EDGE;

function within(dir: string, rel: unknown): "ok" | "escapes" | "missing" | "bad" {
  if (typeof rel !== "string" || rel.length === 0) return "bad";
  const root = resolve(dir);
  const abs = resolve(join(dir, rel));
  if (abs !== root && !abs.startsWith(root + sep)) return "escapes";
  return existsSync(abs) ? "ok" : "missing";
}

export function validateUi(raw: unknown, dir: string, apiVersion: number):
    { ui: UiBlock | null; error: string | null } {
  if (raw === undefined) return { ui: null, error: null };
  if (apiVersion < 3)
    return { ui: null, error: "the ui capability requires apiVersion 3 (v2 ui.kind is not supported)" };
  if (typeof raw !== "object" || raw === null)
    return { ui: null, error: "ui must be an object" };
  const u = raw as Record<string, any>;
  if ("kind" in u)
    return { ui: null, error: "ui.kind is not part of apiVersion 3" };
  const hasWindows = Array.isArray(u.windows) && u.windows.length > 0;
  const hasSlots = typeof u.slots === "object" && u.slots !== null
                   && Object.keys(u.slots).length > 0;
  const hasButtons = Array.isArray(u.buttons) && u.buttons.length > 0;
  const hasFills = Array.isArray(u.fills) && u.fills.length > 0;
  if (!hasWindows && !hasSlots && !hasButtons && !hasFills)
    return { ui: null, error: "ui declares nothing: needs windows, slots, buttons or fills" };
  if ("windows" in u && !Array.isArray(u.windows))
    return { ui: null, error: "ui.windows must be an array" };

  const ids = new Set<string>();
  const windows: UiWindow[] = [];
  for (const w of (u.windows ?? [])) {
    if (typeof w !== "object" || w === null) return { ui: null, error: "ui.windows entries must be objects" };
    if (typeof w.id !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(w.id))
      return { ui: null, error: `ui window id must be a slug: ${show(w.id)}` };
    if (ids.has(w.id)) return { ui: null, error: `duplicate ui window id: ${w.id}` };
    ids.add(w.id);
    const chk = within(dir, w.qml);
    if (chk === "bad")     return { ui: null, error: `window ${w.id}: qml must be a non-empty string` };
    if (chk === "escapes") return { ui: null, error: `window ${w.id}: qml escapes the plugin directory: ${w.qml}` };
    if (chk === "missing") return { ui: null, error: `window ${w.id}: qml file not found: ${w.qml}` };
    if (!edgePx(w.width) || !edgePx(w.height))
      return { ui: null,
               error: `window ${w.id}: width and height must be whole pixels from 1 to ${MAX_WINDOW_EDGE}` };
    const out: UiWindow = { id: w.id, qml: w.qml, width: w.width, height: w.height };
    if (w.primary === true) out.primary = true;
    if (typeof w.snapTo === "string") out.snapTo = w.snapTo;
    if (w.initial === "shown" || w.initial === "hidden") out.initial = w.initial;
    if (w.backing !== undefined) {
      if (!["none", "menu", "window"].includes(w.backing))
        return { ui: null, error: `window ${w.id}: backing must be one of: none, menu, window` };
      if (w.backing !== "none") out.backing = w.backing;
    }
    if (w.shade !== undefined) {
      if (typeof w.shade !== "object" || w.shade === null || !edgePx(w.shade.height))
        return { ui: null, error: `window ${w.id}: shade.height must be a whole pixel count from 1 to ${MAX_WINDOW_EDGE}` };
      out.shade = { height: w.shade.height };
    }
    if (w.resize !== undefined) {
      if (typeof w.resize !== "object" || w.resize === null || !["v", "h", "vh"].includes(w.resize.axes))
        return { ui: null, error: `window ${w.id}: resize.axes must be one of: v, h, vh` };
      out.resize = { axes: w.resize.axes };
      for (const k of ["stepH", "stepW", "minHeight", "minWidth"] as const) {
        if (w.resize[k] === undefined) continue;
        if (!edgePx(w.resize[k]))
          return { ui: null, error: `window ${w.id}: resize.${k} must be a whole pixel count from 1 to ${MAX_WINDOW_EDGE}` };
        out.resize[k] = w.resize[k];
      }
    }
    windows.push(out);
  }
  const primaries = windows.filter((w) => w.primary);
  if (hasWindows && primaries.length !== 1)
    return { ui: null, error: `ui.windows needs exactly one primary window (found ${primaries.length})` };
  for (const w of windows)
    if (w.snapTo !== undefined && !ids.has(w.snapTo))
      return { ui: null, error: `window ${w.id}: snapTo names an unknown window: ${w.snapTo}` };
  const byId = new Map(windows.map((w) => [w.id, w]));
  const acyclic = new Set<string>();
  for (const start of windows) {
    if (acyclic.has(start.id)) continue;
    const path: string[] = [];
    let cur: UiWindow | undefined = start;
    while (cur?.snapTo !== undefined && !acyclic.has(cur.id)) {
      path.push(cur.id);
      const next: string = cur.snapTo;
      const loop = path.indexOf(next);
      if (loop !== -1)
        return { ui: null, error: `ui.windows: snapTo forms a cycle: ${[...path.slice(loop), next].join(" -> ")}` };
      cur = byId.get(next);
    }
    for (const id of path) acyclic.add(id);
  }

  const ui: UiBlock = { windows };
  if (u.buttons !== undefined) {
    if (!Array.isArray(u.buttons))
      return { ui: null, error: "ui.buttons must be an array" };
    const seen = new Set<string>();
    const buttons: UiButton[] = [];
    for (const b of u.buttons as unknown[]) {
      if (typeof b !== "object" || b === null)
        return { ui: null, error: "ui.buttons entries must be objects" };
      const e = b as Record<string, unknown>;
      if (typeof e.id !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(e.id))
        return { ui: null, error: `ui button id must be a slug: ${show(e.id)}` };
      if (seen.has(e.id)) return { ui: null, error: `duplicate ui button id: ${e.id}` };
      seen.add(e.id);
      if (typeof e.bar !== "string" || !BAR_SET.has(e.bar))
        return { ui: null, error: `button ${e.id}: unknown bar: ${show(e.bar)}` };
      if (typeof e.command !== "string" || e.command.length === 0)
        return { ui: null, error: `button ${e.id}: command must be a non-empty string` };
      if (typeof e.label !== "string" || e.label.length === 0)
        return { ui: null, error: `button ${e.id}: label must be a non-empty string` };
      const chk = within(dir, e.icon);
      if (chk === "bad")     return { ui: null, error: `button ${e.id}: icon must be a non-empty string` };
      if (chk === "escapes") return { ui: null, error: `button ${e.id}: icon escapes the plugin directory: ${String(e.icon)}` };
      if (chk === "missing") return { ui: null, error: `button ${e.id}: icon file not found: ${String(e.icon)}` };
      buttons.push({ id: e.id, bar: e.bar as ButtonBar, command: e.command,
                     icon: e.icon as string, label: e.label });
    }
    if (buttons.length > 0) ui.buttons = buttons;
  }
  if (u.fills !== undefined) {
    if (!Array.isArray(u.fills))
      return { ui: null, error: "ui.fills must be an array" };
    const seen = new Set<string>();
    const fills: UiFill[] = [];
    for (const f of u.fills as unknown[]) {
      if (typeof f !== "object" || f === null)
        return { ui: null, error: "ui.fills entries must be objects" };
      const e = f as Record<string, unknown>;
      if (typeof e.id !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(e.id))
        return { ui: null, error: `ui fill id must be a slug: ${show(e.id)}` };
      if (seen.has(e.id)) return { ui: null, error: `duplicate ui fill id: ${e.id}` };
      seen.add(e.id);
      if (typeof e.name !== "string" || e.name.length === 0)
        return { ui: null, error: `fill ${e.id}: name must be a non-empty string` };
      const chk = within(dir, e.shader);
      if (chk === "bad")     return { ui: null, error: `fill ${e.id}: shader must be a non-empty string` };
      if (chk === "escapes") return { ui: null, error: `fill ${e.id}: shader escapes the plugin directory: ${String(e.shader)}` };
      if (chk === "missing") return { ui: null, error: `fill ${e.id}: shader file not found: ${String(e.shader)}` };
      if (!(e.shader as string).endsWith(".qsb"))
        return { ui: null, error: `fill ${e.id}: shader must be a .qsb (run qsb on your .frag): ${String(e.shader)}` };
      const colours = e.colours === undefined ? 1 : e.colours;
      if (colours !== 0 && colours !== 1 && colours !== 2 && colours !== 3)
        return { ui: null, error: `fill ${e.id}: colours must be 0, 1, 2 or 3` };
      fills.push({ id: e.id, name: e.name, shader: e.shader as string,
                   colours: colours as 0 | 1 | 2 | 3,
                   base: e.base === undefined ? colours >= 1 : e.base === true,
                   palette: e.palette === undefined ? colours >= 2 : e.palette === true,
                   shaped: e.shaped === true });
    }
    if (fills.length > 0) ui.fills = fills;
  }
  if (u.slots !== undefined) {
    if (typeof u.slots !== "object" || u.slots === null || Array.isArray(u.slots))
      return { ui: null, error: "ui.slots must be an object of slot id -> qml path" };
    const slots: Partial<Record<SlotId, string>> = {};
    for (const [id, rel] of Object.entries(u.slots as Record<string, unknown>)) {
      if (!SLOT_SET.has(id))
        return { ui: null, error: `ui.slots: unknown slot id: ${id}` };
      const chk = within(dir, rel);
      if (chk === "bad")     return { ui: null, error: `slot ${id}: qml must be a non-empty string` };
      if (chk === "escapes") return { ui: null, error: `slot ${id}: qml escapes the plugin directory: ${String(rel)}` };
      if (chk === "missing") return { ui: null, error: `slot ${id}: qml file not found: ${String(rel)}` };
      slots[id as SlotId] = rel as string;
    }
    if (Object.keys(slots).length > 0) ui.slots = slots;
  }
  if (u.snap !== undefined) {
    if (typeof u.snap !== "object" || u.snap === null ||
        !isPixels(u.snap.distance) || u.snap.distance < 0)
      return { ui: null, error: "ui.snap.distance must be a non-negative whole pixel count" };
    ui.snap = { distance: u.snap.distance };
  }
  return { ui, error: null };
}

function badDataDir(v: string): string | null {
  if (v === "") return null;
  if (v.startsWith("/") || v.startsWith("\\") || /^[a-zA-Z]:/.test(v))
    return "must be a relative path, not an absolute one";
  if (v.split(/[\\/]/).some((seg) => seg === ".."))
    return "must not contain a .. segment";
  return null;
}

export function validateSettings(raw: unknown):
    { settings: SettingsField[]; error: string | null } {
  if (raw === undefined) return { settings: [], error: null };
  if (!Array.isArray(raw)) return { settings: [], error: "settings must be an array" };
  const keys = new Set<string>();
  const out: SettingsField[] = [];
  for (const f of raw) {
    if (typeof f !== "object" || f === null) return { settings: [], error: "settings entries must be objects" };
    if (typeof f.key !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(f.key))
      return { settings: [], error: `settings key must be a slug: ${show(f.key)}` };
    if (keys.has(f.key)) return { settings: [], error: `duplicate settings key: ${f.key}` };
    keys.add(f.key);
    if (!FIELD_TYPES.includes(f.type))
      return { settings: [], error: `settings ${f.key}: type must be one of ${FIELD_TYPES.join(", ")}` };
    if (typeof f.label !== "string" || f.label.length === 0)
      return { settings: [], error: `settings ${f.key}: label is required` };
    const g: SettingsField = { key: f.key, type: f.type, label: f.label };
    if (f.default !== undefined) g.default = f.default;
    if (f.perProfile === true && f.type !== "action" && f.type !== "file") g.perProfile = true;
    if (f.connect === true && f.type !== "action" && f.type !== "file") g.connect = true;
    if (f.type === "text" || f.type === "secret" || f.type === "url") {
      if (f.required === true) g.required = true;
      else if (typeof f.required?.unless === "string") g.required = { unless: f.required.unless };
    }
    if (f.type === "select") {
      if (!Array.isArray(f.options) || f.options.length === 0)
        return { settings: [], error: `settings ${f.key}: select needs a non-empty options array` };
      for (const o of f.options)
        if (typeof o !== "object" || o === null ||
            typeof o.label !== "string" || typeof o.value !== "string")
          return { settings: [], error: `settings ${f.key}: each select option needs a string label and value` };
      g.options = f.options.map((o: any) => ({ label: o.label, value: o.value }));
    }
    if (f.type === "slider") {
      for (const k of ["from", "to", "step"] as const)
        if (Number.isFinite(f[k])) g[k] = f[k];
    }
    if ((f.type === "text" || f.type === "secret" || f.type === "url") && typeof f.placeholder === "string") g.placeholder = f.placeholder;
    if (f.type === "url" && f.default !== undefined) {
      if (typeof f.default !== "string" || f.default.length > 4096)
        return { settings: [], error: `settings ${f.key}: url default must be a string` };
      if (f.default !== "") {
        if (/[\s\0-\x1f]/.test(f.default))
          return { settings: [], error: `settings ${f.key}: url default must be a valid http(s) URL` };
        let parsed: URL;
        try { parsed = new URL(f.default); }
        catch { return { settings: [], error: `settings ${f.key}: url default must be a valid http(s) URL` }; }
        if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname || parsed.username || parsed.password)
          return { settings: [], error: `settings ${f.key}: url default must be a valid http(s) URL` };
      }
    }
    if (f.when !== undefined) {
      const w = f.when;
      if (typeof w !== "object" || w === null || typeof w.key !== "string" || typeof w.value !== "string")
        return { settings: [], error: `settings ${f.key}: when must be { key, value }` };
      const on = out.find((x) => x.key === w.key && x.type === "select");
      if (!on) return { settings: [], error: `settings ${f.key}: when.key must name an earlier select row` };
      if (!on.options!.some((o) => o.value === w.value))
        return { settings: [], error: `settings ${f.key}: when.value must be one of ${w.key}'s options` };
      g.when = { key: w.key, value: w.value };
    }
    if (f.type === "file") {
      if (f.dir !== undefined && typeof f.dir !== "string")
        return { settings: [], error: `settings ${f.key}: dir must be a string` };
      const bad = badDataDir(f.dir ?? "");
      if (bad) return { settings: [], error: `settings ${f.key}: dir ${bad}` };
      g.dir = f.dir ?? "";
      g.extensions = Array.isArray(f.extensions) ? f.extensions.map(String) : [];
    }
    out.push(g);
  }
  for (const g of out)
    if (typeof g.required === "object" && (g.required.unless === g.key || !out.some((x) => x.key === (g.required as { unless: string }).unless)))
      return { settings: [], error: `settings ${g.key}: required.unless must name another settings row` };
  return { settings: out, error: null };
}
