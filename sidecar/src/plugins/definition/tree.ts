import type { AnswerKind } from "./format";
import type { MNode } from "./xpath";

export const LIST_SHOWN = 100;
export const TEXT_SHOWN = 200;
export const MAX_NODES = 6000;

export interface TreeNode { k: string; t: string; v?: string; p: string; n?: number; more?: number; c?: TreeNode[] }

const cut = (s: string) => (s.length > TEXT_SHOWN ? `${s.slice(0, TEXT_SHOWN)}…` : s);
const plainKey = (k: string) => k !== "" && !/[.[\]|]/.test(k);

export function answerTree(body: unknown, kind: AnswerKind): TreeNode | null {
  if (body === undefined) return null;
  const budget = { left: MAX_NODES };
  return kind === "json" ? jsonNode("", body, "", budget) : markupRoot(body as MNode, kind, budget);
}

function jsonNode(k: string, v: unknown, p: string, budget: { left: number }): TreeNode {
  budget.left--;
  if (Array.isArray(v)) {
    const node: TreeNode = { k, t: "list", p, n: v.length, c: [] };
    for (let i = 0; i < Math.min(v.length, LIST_SHOWN) && budget.left > 0; i++) node.c!.push(jsonNode(String(i), v[i], `${p}[${i}]`, budget));
    if (v.length > node.c!.length) node.more = v.length - node.c!.length;
    return node;
  }
  if (v !== null && typeof v === "object") {
    const node: TreeNode = { k, t: "object", p, c: [] };
    const keys = Object.keys(v as object);
    let shown = 0;
    for (const key of keys) {
      if (budget.left <= 0) break;
      if (!plainKey(key)) continue;
      node.c!.push(jsonNode(key, (v as Record<string, unknown>)[key], p ? `${p}.${key}` : key, budget));
      shown++;
    }
    if (keys.length > shown) node.more = keys.length - shown;
    return node;
  }
  if (typeof v === "string") return { k, t: "string", v: cut(v), p };
  if (typeof v === "number") return { k, t: "number", v: String(v), p };
  if (typeof v === "boolean") return { k, t: "bool", v: String(v), p };
  return { k, t: "null", v: "null", p };
}

const isElement = (n: MNode) => n.type === "tag" || n.type === "script" || n.type === "style";
const ownText = (n: MNode) => (n.children ?? []).filter((c) => c.type === "text").map((c) => c.data ?? "").join("").replace(/\s+/g, " ").trim();

function markupRoot(doc: MNode, kind: AnswerKind, budget: { left: number }): TreeNode {
  return { k: "", t: "element", p: "", c: markupChildren(doc, kind, "", budget) };
}

function markupChildren(n: MNode, kind: AnswerKind, p: string, budget: { left: number }): TreeNode[] {
  const out: TreeNode[] = [];
  const kids = (n.children ?? []).filter(isElement);
  const seen = new Map<string, number>();
  const total = new Map<string, number>();
  for (const c of kids) total.set(c.name ?? "", (total.get(c.name ?? "") ?? 0) + 1);
  const keys = kind === "xml" ? keyAttributes(kids, total) : new Map<string, string>();
  for (const c of kids) {
    if (budget.left <= 0) break;
    const name = c.name ?? "";
    const i = (seen.get(name) ?? 0) + 1;
    seen.set(name, i);
    if (i > LIST_SHOWN) continue;
    const many = (total.get(name) ?? 0) > 1;
    const key = keys.get(name);
    const keyed = key !== undefined ? c.attribs![key] : undefined;
    const step = kind === "xml" ? (keyed !== undefined ? `${name}[@${key}='${keyed}']` : many ? `${name}[${i}]` : name)
      : (many ? `${name}:nth-of-type(${i})` : name);
    const path = kind === "xml" ? (p ? `${p}/${step}` : `/${step}`) : (p ? `${p} > ${step}` : step);
    budget.left--;
    const node: TreeNode = { k: keyed !== undefined ? `${name} ${keyed}` : many ? `${name} ${i}` : name, t: "element", p: path, c: [] };
    for (const [a, v] of Object.entries(c.attribs ?? {})) {
      if (budget.left-- <= 0) break;
      node.c!.push({ k: `@${a}`, t: "string", v: cut(v), p: kind === "xml" ? `${path}/@${a}` : `${path}@${a}` });
    }
    const text = ownText(c);
    if (text) node.v = cut(text);
    node.c!.push(...markupChildren(c, kind, path, budget));
    if (!node.c!.length) delete node.c;
    out.push(node);
  }
  for (const [name, count] of total) if (count > LIST_SHOWN) {
    const last = out.filter((x) => x.k.startsWith(`${name} `)).pop();
    if (last) last.more = count - LIST_SHOWN;
  }
  return out;
}

const KEY_ATTRS = ["name", "key", "field"];
function keyAttributes(kids: MNode[], total: Map<string, number>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, count] of total) {
    if (count < 2) continue;
    const same = kids.filter((c) => (c.name ?? "") === name);
    for (const a of KEY_ATTRS) {
      const vals = same.map((c) => c.attribs?.[a]);
      if (vals.every((v) => typeof v === "string" && v !== "" && !/['"]/.test(v)) && new Set(vals).size === vals.length) { out.set(name, a); break; }
    }
  }
  return out;
}
