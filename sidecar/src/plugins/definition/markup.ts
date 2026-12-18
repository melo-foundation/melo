import { parseDocument } from "htmlparser2";
import { compile, selectAll } from "css-select";
import { evalXPath, nodeText, parseXPath, type MNode, type XPath } from "./xpath";
import { PathError, type Reader } from "./path";

export type MarkupKind = "html" | "xml";

export function parseMarkup(kind: MarkupKind, text: string): MNode {
  return parseDocument(text, kind === "xml" ? { xmlMode: true } : {}) as unknown as MNode;
}

const isNode = (v: unknown): v is MNode => v !== null && typeof v === "object" && typeof (v as MNode).type === "string";

interface HtmlPath { selector: string; attr?: string }
const ATTR = /@([A-Za-z_:][\w:.-]*)$/;

function splitHtml(path: string): HtmlPath {
  const p = path.trim();
  const m = ATTR.exec(p);
  const selector = (m ? p.slice(0, m.index) : p).trim();
  return { selector: selector === "." ? "" : selector, ...(m ? { attr: m[1] } : {}) };
}

const scoped = (sel: string) => (/^[>+~]/.test(sel) ? `:scope ${sel}` : sel);

const htmlCache = new Map<string, HtmlPath>();
function htmlPath(path: string): HtmlPath {
  let c = htmlCache.get(path);
  if (!c) {
    c = splitHtml(path);
    if (c.selector) {
      try { compile(scoped(c.selector)); } catch (e) { throw new PathError(`${path}: ${(e as Error).message}`); }
    } else if (!c.attr && path.trim() !== ".") throw new PathError(`${path}: not a selector`);
    if (htmlCache.size > 2000) htmlCache.clear();
    htmlCache.set(path, c);
  }
  return c;
}

export const htmlReader: Reader = {
  read(ctx, path) {
    if (!isNode(ctx)) return [];
    const p = htmlPath(path);
    const nodes: MNode[] = p.selector ? selectAll(scoped(p.selector), ctx as any) as unknown as MNode[] : [ctx];
    if (!p.attr) return nodes;
    return nodes.map((n) => n.attribs?.[p.attr!]).filter((v): v is string => typeof v === "string");
  },
  text: (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim()
    : isNode(v) ? nodeText(v).replace(/\s+/g, " ").trim() : undefined),
  check: (path) => { htmlPath(path); },
};

const xmlCache = new Map<string, XPath>();
function xpath(path: string): XPath {
  let c = xmlCache.get(path);
  if (!c) {
    try { c = parseXPath(path); } catch (e) { throw new PathError((e as Error).message); }
    if (xmlCache.size > 2000) xmlCache.clear();
    xmlCache.set(path, c);
  }
  return c;
}

export const xmlReader: Reader = {
  read: (ctx, path) => (isNode(ctx) ? evalXPath(xpath(path), ctx) : []),
  text: (v) => (typeof v === "string" ? v.trim() : isNode(v) ? nodeText(v).trim() : undefined),
  check: (path) => { xpath(path); },
};

export const readers = { html: htmlReader, xml: xmlReader };
