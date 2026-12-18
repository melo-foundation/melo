export interface MNode {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: MNode[];
  parent?: MNode | null;
  data?: string;
}

type Test = { kind: "name"; name: string } | { kind: "any" } | { kind: "text" } | { kind: "node" }
  | { kind: "self" } | { kind: "parent" } | { kind: "attr"; name: string };
type Pred = { index: number } | { path: XPath; value: string };
interface XStep { deep: boolean; test: Test; preds: Pred[] }
export interface XPath { absolute: boolean; steps: XStep[] }

export class XPathError extends Error {}

const NAME = /^[A-Za-z_][\w.\-]*(?::[A-Za-z_][\w.\-]*)?/;

export function parseXPath(expr: string): XPath {
  const s = String(expr ?? "").trim();
  const fail = (why: string): never => { throw new XPathError(`${s || "(empty)"}: ${why}`); };
  if (!s) fail("empty path");
  let i = 0;
  const steps: XStep[] = [];
  let absolute = false, deep = false;
  if (s.startsWith("//")) { absolute = true; deep = true; i = 2; }
  else if (s.startsWith("/")) { absolute = true; i = 1; }
  for (;;) {
    const { step, end } = parseStep(s, i, deep, fail);
    steps.push(step);
    i = end;
    if (i >= s.length) break;
    if (s.startsWith("//", i)) { deep = true; i += 2; }
    else if (s[i] === "/") { deep = false; i += 1; }
    else fail(`unexpected ${s[i]} (no arithmetic, logic or functions)`);
    if (i >= s.length) fail("ends in /");
  }
  return { absolute, steps };
}

function parseStep(s: string, i: number, deep: boolean, fail: (why: string) => never): { step: XStep; end: number } {
  let test: Test;
  const rest = s.slice(i);
  if (rest.startsWith("..")) { test = { kind: "parent" }; i += 2; }
  else if (rest.startsWith(".") && !NAME.test(rest.slice(1))) { test = { kind: "self" }; i += 1; }
  else if (rest.startsWith("@*")) { test = { kind: "attr", name: "*" }; i += 2; }
  else if (rest.startsWith("@")) {
    const m = NAME.exec(rest.slice(1));
    if (!m) fail("@ without a name");
    test = { kind: "attr", name: m![0] }; i += 1 + m![0].length;
  } else if (rest.startsWith("*")) { test = { kind: "any" }; i += 1; }
  else {
    const m = NAME.exec(rest);
    if (!m) fail(`a step must be a name, *, ., .., @name, text() or node(), not ${rest[0]}`);
    const name = m![0];
    i += name.length;
    if (s.startsWith("::", i)) fail("axes are not available");
    if (s[i] === "(") {
      if (s.startsWith("()", i) && (name === "text" || name === "node")) { test = { kind: name }; i += 2; }
      else fail(`${name}(): functions are not available; anything more is code`);
    } else test = { kind: "name", name };
  }
  const preds: Pred[] = [];
  while (s[i] === "[") {
    let j = i + 1, quote = "", depth = 0;
    for (; j < s.length; j++) {
      const c = s[j];
      if (quote) { if (c === quote) quote = ""; continue; }
      if (c === "'" || c === '"') quote = c;
      else if (c === "[") depth++;
      else if (c === "]") { if (depth === 0) break; depth--; }
    }
    if (j >= s.length) fail("[ without ]");
    preds.push(parsePred(s.slice(i + 1, j).trim(), fail));
    i = j + 1;
  }
  return { step: { deep, test: test!, preds }, end: i };
}

function parsePred(inner: string, fail: (why: string) => never): Pred {
  if (/^\d+$/.test(inner)) {
    const index = Number(inner);
    if (index < 1) fail("positions count from 1");
    return { index };
  }
  let eq = -1, quote = "";
  for (let k = 0; k < inner.length; k++) {
    const c = inner[k];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === "=") { eq = k; break; }
  }
  if (eq <= 0) fail(`[${inner}] must be [n] or [path='value']`);
  const left = inner.slice(0, eq).trim(), right = inner.slice(eq + 1).trim();
  if (left.endsWith("!") || left.endsWith("<") || left.endsWith(">")) fail(`[${inner}]: only = compares`);
  const lit = /^'([^']*)'$/.exec(right) ?? /^"([^"]*)"$/.exec(right) ?? /^(\d+(?:\.\d+)?)$/.exec(right);
  if (!lit) fail(`[${inner}]: the value must be quoted text or a number`);
  const path = parseXPath(left);
  if (path.absolute) fail(`[${inner}]: the path in [] reads from the entry`);
  return { path, value: lit![1] };
}

const isElement = (n: MNode) => n.type === "tag" || n.type === "script" || n.type === "style";
const isText = (n: MNode) => n.type === "text" || n.type === "cdata";

export function nodeText(n: MNode): string {
  if (n.type === "text") return n.data ?? "";
  return (n.children ?? []).map((c) => (isElement(c) || isText(c) ? nodeText(c) : "")).join("");
}

function descendantsOrSelf(n: MNode): MNode[] {
  const out: MNode[] = [n];
  for (let k = 0; k < out.length; k++) for (const c of out[k].children ?? []) if (isElement(c)) out.push(c);
  return out;
}

type Item = MNode | string;

function axis(test: Test, n: Item): Item[] {
  if (typeof n === "string") return test.kind === "self" ? [n] : [];
  const kids = n.children ?? [];
  switch (test.kind) {
    case "name": return kids.filter((c) => isElement(c) && c.name === test.name);
    case "any": return kids.filter(isElement);
    case "text": return kids.filter(isText).map(nodeText);
    case "node": return kids.flatMap((c): Item[] => (isElement(c) ? [c] : isText(c) ? [nodeText(c)] : []));
    case "self": return [n];
    case "parent": return n.parent ? [n.parent] : [];
    case "attr": {
      const a = n.attribs ?? {};
      return test.name === "*" ? Object.values(a) : Object.prototype.hasOwnProperty.call(a, test.name) ? [a[test.name]] : [];
    }
  }
}

const textOf = (v: Item): string => (typeof v === "string" ? v : nodeText(v)).trim();

export function evalXPath(p: XPath, ctx: MNode): Item[] {
  let start = ctx;
  if (p.absolute) while (start.parent) start = start.parent;
  let items: Item[] = [start];
  for (const step of p.steps) {
    const next: Item[] = [];
    const seen = new Set<Item>();
    for (const it of items) {
      const bases = step.deep && typeof it !== "string" ? descendantsOrSelf(it) : [it];
      for (const b of bases) {
        let found = axis(step.test, b);
        for (const pred of step.preds) {
          found = "index" in pred ? (found[pred.index - 1] !== undefined ? [found[pred.index - 1]] : [])
            : found.filter((f) => typeof f !== "string" && evalXPath(pred.path, f).some((v) => textOf(v) === pred.value));
        }
        for (const f of found) {
          if (typeof f !== "string" && seen.has(f)) continue;
          if (typeof f !== "string") seen.add(f);
          next.push(f);
        }
      }
    }
    items = next;
  }
  return items;
}
