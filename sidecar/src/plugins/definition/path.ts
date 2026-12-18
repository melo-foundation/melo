export type Selector = { all: true } | { index: number } | { key: string[]; value: string };
export interface Step { name: string; selectors: Selector[] }
export type JsonPath = Step[];

export interface Reader {
  read(ctx: unknown, path: string): unknown[];
  text(v: unknown): string | undefined;
  check(path: string): void;
}

export class PathError extends Error {}

export const hasValue = (v: unknown): boolean =>
  v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);

export function splitAlternatives(path: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = "", start = 0;
  for (let i = 0; i < path.length; i++) {
    const c = path[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === "|" && depth === 0) { out.push(path.slice(start, i).trim()); start = i + 1; }
  }
  out.push(path.slice(start).trim());
  return out;
}

const NAME_STOP = /[.[\]|]/;

export function parseJsonPath(path: string): JsonPath {
  const fail = (why: string): never => { throw new PathError(`${path}: ${why}`); };
  const p = path.trim();
  if (!p) fail("empty path");
  const steps: JsonPath = [];
  let i = 0;
  while (i <= p.length) {
    let name = "";
    while (i < p.length && !NAME_STOP.test(p[i])) name += p[i++];
    name = name.trim();
    const selectors: Selector[] = [];
    while (i < p.length && p[i] === "[") {
      const close = p.indexOf("]", i);
      if (close < 0) fail("[ without ]");
      const inner = p.slice(i + 1, close);
      i = close + 1;
      if (inner === "") selectors.push({ all: true });
      else if (/^\d+$/.test(inner)) selectors.push({ index: Number(inner) });
      else {
        const eq = inner.indexOf("=");
        if (eq <= 0) fail(`[${inner}] is not [], [n] or [field=value]`);
        const key = inner.slice(0, eq).trim().split(".");
        if (key.some((k) => !k)) fail(`[${inner}]: empty field name`);
        selectors.push({ key, value: inner.slice(eq + 1).trim() });
      }
    }
    if (!name && !(steps.length === 0 && selectors.length)) fail("empty name");
    steps.push({ name, selectors });
    if (i >= p.length) break;
    if (p[i] !== ".") fail(`unexpected ${p[i]}`);
    i++;
    if (i >= p.length) fail("ends in .");
  }
  return steps;
}

const own = (o: unknown, k: string): unknown =>
  o !== null && typeof o === "object" && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, k)
    ? (o as Record<string, unknown>)[k] : undefined;
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);
const asText = (v: unknown): string | undefined =>
  typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "boolean" ? String(v) : undefined;

function fieldAt(v: unknown, key: string[]): unknown {
  let cur = v;
  for (const k of key) cur = own(cur, k);
  return cur;
}

export function readJson(root: unknown, path: JsonPath): unknown[] {
  let vals: unknown[] = [root];
  for (const step of path) {
    if (step.name) vals = vals.map((v) => own(v, step.name));
    vals = vals.filter((v) => v !== undefined && v !== null);
    for (const s of step.selectors) {
      if ("all" in s) vals = vals.flatMap(asList);
      else if ("index" in s) vals = vals.map((v) => asList(v)[s.index]);
      else vals = vals.flatMap(asList).filter((e) => asText(fieldAt(e, s.key)) === s.value);
      vals = vals.filter((v) => v !== undefined && v !== null);
    }
  }
  return vals;
}

const cache = new Map<string, JsonPath>();
function compiled(path: string): JsonPath {
  let c = cache.get(path);
  if (!c) {
    c = parseJsonPath(path);
    if (cache.size > 2000) cache.clear();
    cache.set(path, c);
  }
  return c;
}

export const jsonReader: Reader = {
  read: (ctx, path) => readJson(ctx, compiled(path)),
  text: asText,
  check: (path) => { compiled(path); },
};

export function readPath(reader: Reader, ctx: unknown, path: string): unknown[] {
  for (const alt of splitAlternatives(path)) {
    const vals = reader.read(ctx, alt).filter(hasValue);
    if (vals.length) return vals;
  }
  return [];
}

export function checkPath(reader: Reader, path: string): void {
  if (typeof path !== "string" || !path.trim()) throw new PathError("empty path");
  for (const alt of splitAlternatives(path)) {
    if (!alt) throw new PathError(`${path}: empty alternative`);
    reader.check(alt);
  }
}

export function firstText(reader: Reader, ctx: unknown, path: string): string | undefined {
  for (const v of readPath(reader, ctx, path)) {
    const t = reader.text(v);
    if (t !== undefined && t !== "") return t;
  }
  return undefined;
}

export function listText(reader: Reader, ctx: unknown, path: string): string[] {
  return readPath(reader, ctx, path).flatMap(asList).map((v) => reader.text(v)).filter((t): t is string => !!t);
}
