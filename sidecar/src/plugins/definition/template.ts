export type Part = string | { ph: string };
export type Lookup = (name: string) => unknown;

export class TemplateError extends Error {}

const parsed = new Map<string, Part[]>();

export function parseTemplate(t: string): Part[] {
  const hit = parsed.get(t);
  if (hit) return hit;
  const out: Part[] = [];
  let lit = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "{" && t[i + 1] === "{") { lit += "{"; i++; continue; }
    if (c === "}" && t[i + 1] === "}") { lit += "}"; i++; continue; }
    if (c === "}") throw new TemplateError(`${t}: } without {`);
    if (c !== "{") { lit += c; continue; }
    const close = t.indexOf("}", i + 1);
    if (close < 0) throw new TemplateError(`${t}: { without }`);
    const name = t.slice(i + 1, close).trim();
    if (!name) throw new TemplateError(`${t}: empty placeholder {}`);
    if (lit) out.push(lit);
    lit = "";
    out.push({ ph: name });
    i = close;
  }
  if (lit) out.push(lit);
  if (parsed.size > 2000) parsed.clear();
  parsed.set(t, out);
  return out;
}

export const placeholdersOf = (t: string): string[] =>
  parseTemplate(t).filter((p): p is { ph: string } => typeof p !== "string").map((p) => p.ph);

export function isTemplate(s: string): boolean {
  try { return placeholdersOf(s).length > 0; } catch { return /\{[^{}]+\}/.test(s); }
}

export function valueText(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.map(valueText).filter(Boolean).join(", ");
  if (typeof v === "object") return "";
  return String(v);
}

export function fillText(t: string, get: Lookup, encode: (s: string) => string = (s) => s): string {
  return parseTemplate(t).map((p) => (typeof p === "string" ? p : encode(valueText(get(p.ph))))).join("");
}

const RAW_AT_START = new Set(["server", "base", "link"]);

export function fillUrl(t: string, get: Lookup): string {
  return parseTemplate(t).map((p, i) => {
    if (typeof p === "string") return p;
    const v = valueText(get(p.ph));
    return i === 0 && (RAW_AT_START.has(p.ph) || /^(pick|row)\./.test(p.ph)) ? v : encodeURIComponent(v);
  }).join("");
}

const empty = (v: unknown) => v === undefined || v === null || v === "";

export function fillJson(body: unknown, get: Lookup, each?: (name: string) => Lookup[]): unknown {
  const walk = (v: unknown, look: Lookup): unknown => {
    if (typeof v === "string") {
      const parts = parseTemplate(v);
      if (parts.length === 1 && typeof parts[0] !== "string") return look(parts[0].ph);
      return fillText(v, look);
    }
    if (Array.isArray(v)) return v.map((x) => { const y = walk(x, look); return y === undefined ? null : y; });
    if (v !== null && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length === 2 && typeof o.each === "string" && "as" in o)
        return (each?.(o.each) ?? []).map((item) => walk(o.as, item));
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        const y = walk(o[k], look);
        if (!empty(y)) out[k] = y;
      }
      return out;
    }
    return v;
  };
  return walk(body, get);
}
