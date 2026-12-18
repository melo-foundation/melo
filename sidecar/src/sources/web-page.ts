import { createHash } from "crypto";
import { getDomain } from "tldts";

export const AUDIO_EXT = /\.(mp3|ogg|oga|opus|flac|m4a|aac|wav|weba)$/i;
export const AUDIO_TYPE = /^(audio\/|application\/ogg\b)/i;
export const CDNS = ["upload.wikimedia.org", "static.wikia.nocookie.net", "archive.org"];
export const MAX_TRACKS = 5000;

export interface PageTrack { url: string; title: string }
export interface PageFile { name: string; title: string }
export interface Page {
  site: string; title: string; tracks: PageTrack[]; files: PageFile[];
  api?: string;
  upload?: Upload;
  image?: string;
  icons: string[];
}
export interface Upload { base: string; hashed: boolean; suffix: string }

interface Row { cells: string[]; open: boolean }
interface Found { href: string; text: string; attrTitle: string; row: Row | null; cell: number }

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

export function fileTitle(name: string): string {
  let s = name;
  try { s = decodeURIComponent(s); } catch { }
  return clean(s.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/_/g, " "));
}

const TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const isLength = (t: string) => TIME.test(t);

export function wikiFile(u: URL): string | null {
  const raw = u.searchParams.get("title") ?? u.pathname.split("/").pop() ?? "";
  let s = raw;
  try { s = decodeURIComponent(raw); } catch { }
  const m = /^(?:File|Image|Media):(.+)$/i.exec(s);
  if (!m || !AUDIO_EXT.test(m[1])) return null;
  const name = m[1].replace(/ /g, "_");
  return name[0].toUpperCase() + name.slice(1);
}

const ALLOWED_SCHEMES = new Set(["http:", "https:"]);

export function sameSite(url: string, page: string): boolean {
  let u: URL, p: URL;
  try { u = new URL(url); p = new URL(page); } catch { return false; }
  if (!ALLOWED_SCHEMES.has(u.protocol)) return false;
  const h = u.hostname.toLowerCase();
  if (h === p.hostname.toLowerCase()) return true;
  const d = getDomain(h);
  if (d && d === getDomain(p.hostname)) return true;
  return CDNS.some((c) => h === c || h.endsWith(`.${c}`));
}

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

export function uploadOf(src: string, pageUrl: string): Upload | null {
  let u: URL;
  try { u = new URL(src, pageUrl); } catch { return null; }
  const path = u.pathname;
  const hashed = /^(.*?\/)(?:thumb\/)?([0-9a-f])\/\2([0-9a-f])\/([^/]+)(\/revision\/latest)?/.exec(path);
  if (hashed) {
    let name = hashed[4];
    try { name = decodeURIComponent(name); } catch { return null; }
    if (md5(name).slice(0, 2) === hashed[2] + hashed[3])
      return { base: `${u.origin}${hashed[1]}`, hashed: true, suffix: hashed[5] ?? "" };
  }
  const flat = /^(.*\/images\/)[^/]+\.(png|jpe?g|gif|svg|webp)$/i.exec(path);
  return flat ? { base: `${u.origin}${flat[1]}`, hashed: false, suffix: "" } : null;
}

export function fileUrl(up: Upload, name: string): string {
  const enc = encodeURIComponent(name).replace(/%2F/gi, "/");
  if (!up.hashed) return `${up.base}${enc}`;
  const h = md5(name);
  return `${up.base}${h[0]}/${h.slice(0, 2)}/${enc}${up.suffix}`;
}

export async function parsePage(html: string, pageUrl: string): Promise<Page> {
  const { Parser } = await import("htmlparser2");
  const meta: Record<string, string> = {};
  let base = pageUrl, docTitle = "", h1 = "", wikiHeading = "", api = "", mediawiki = false;
  const found: Found[] = [];
  const rows: Row[] = [];
  const imgs: string[] = [];
  const icons: { href: string; px: number }[] = [];
  let inTitle = false, inH1 = 0, h1Done = false, wikiH1 = false, skip = 0, audioDepth = 0, audioTitle = "", audioHas = false;
  let link: Found | null = null;
  const row = () => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].open) return rows[i]; return null; };
  const cellOpen: boolean[] = [];
  const add = (href: string | undefined, text: string, attrTitle = "") => {
    if (!href || found.length >= MAX_TRACKS * 2) return null;
    const r = row();
    const f: Found = { href, text, attrTitle, row: r, cell: r && cellOpen[rows.indexOf(r)] ? r.cells.length - 1 : -1 };
    found.push(f);
    return f;
  };
  const parser = new Parser({
    onopentag(name, a) {
      switch (name) {
        case "script": case "style": case "noscript": case "template": skip++; return;
        case "title": inTitle = true; return;
        case "h1": if (!h1Done) { inH1++; wikiH1 = a.id === "firstHeading"; } return;
        case "base": if (a.href) { try { base = new URL(a.href, pageUrl).href; } catch { } } return;
        case "meta": {
          const key = (a.property || a.name || "").toLowerCase();
          if (key && a.content !== undefined) meta[key] = a.content;
          if (key === "generator" && /^MediaWiki\b/.test(a.content ?? "")) mediawiki = true;
          return;
        }
        case "link": {
          const rel = (a.rel || "").toLowerCase().split(/\s+/);
          if (rel.includes("edituri") && a.href) api = a.href;
          else if (a.href && rel.some((r) => r === "icon" || r.startsWith("apple-touch-icon")) && icons.length < 40) {
            const sizes = (a.sizes || "").toLowerCase();
            const px = sizes === "any" ? 512 : Math.max(0, ...[...sizes.matchAll(/(\d+)x(\d+)/g)].map((m) => Number(m[1])));
            icons.push({ href: a.href, px: px || (rel.includes("icon") ? 16 : 180) });
          }
          return;
        }
        case "img": if (a.src && imgs.length < 400) imgs.push(a.src); return;
        case "tr": rows.push({ cells: [], open: true }); cellOpen.push(false); return;
        case "td": case "th": {
          const r = row();
          if (r) { r.cells.push(""); cellOpen[rows.indexOf(r)] = true; }
          return;
        }
        case "audio":
          audioDepth++;
          audioTitle = a.title || a["aria-label"] || "";
          audioHas = !!add(a.src, "", audioTitle);
          return;
        case "source":
          if (audioDepth > 0 ? !audioHas : /^audio\//i.test(a.type ?? "")) audioHas = !!add(a.src, "", a.title || audioTitle) || audioHas;
          return;
        case "a": {
          if (!a.href) return;
          let u: URL;
          try { u = new URL(a.href, base); } catch { return; }
          if (AUDIO_EXT.test(u.pathname) || wikiFile(u)) link = add(a.href, "", a.title || "");
          return;
        }
      }
    },
    ontext(t) {
      if (skip) return;
      if (inTitle) docTitle += t;
      if (inH1) h1 += t;
      if (link) link.text += t;
      const r = row();
      if (r && cellOpen[rows.indexOf(r)] && r.cells.length) r.cells[r.cells.length - 1] += t;
    },
    onclosetag(name) {
      switch (name) {
        case "script": case "style": case "noscript": case "template": if (skip) skip--; return;
        case "title": inTitle = false; return;
        case "h1": if (inH1) { inH1--; if (!inH1) { h1Done = true; if (wikiH1) wikiHeading = h1; } } return;
        case "a": link = null; return;
        case "audio": if (audioDepth) audioDepth--; return;
        case "td": case "th": { const r = row(); if (r) cellOpen[rows.indexOf(r)] = false; return; }
        case "tr": { const r = row(); if (r) { r.open = false; cellOpen[rows.indexOf(r)] = false; } return; }
      }
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
  parser.write(html);
  parser.end();
  const og = meta["og:audio:secure_url"] || meta["og:audio:url"] || meta["og:audio"];
  if (og) found.unshift({ href: og, text: "", attrTitle: "", row: null, cell: -1 });

  const siteName = clean(meta["og:site_name"] || meta["application-name"] || "")
    || (() => { try { return new URL(pageUrl).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const site = mediawiki ? siteName.replace(/\s+wiki$/i, "") || siteName : siteName;
  const fromTitle = (t: string) => {
    const parts = clean(t).split(/\s+[-|–—]\s+/).filter(Boolean);
    const named = (x: string) => [siteName, site].some((n) => n && x.toLowerCase() === n.toLowerCase());
    return parts.find((x) => !named(x)) ?? parts[0] ?? "";
  };
  const title = clean(wikiHeading) || fromTitle(meta["og:title"] || "") || fromTitle(docTitle) || clean(h1) || site;

  const tracks: PageTrack[] = [], files: PageFile[] = [];
  const seen = new Set<string>();
  let up: Upload | null = null;
  if (mediawiki) for (const s of imgs) if ((up = uploadOf(s, base))) break;
  for (const f of found) {
    let u: URL;
    try { u = new URL(f.href, base); } catch { continue; }
    if (!ALLOWED_SCHEMES.has(u.protocol)) continue;
    u.hash = "";
    const file = wikiFile(u);
    const own = clean(f.text) || clean(f.attrTitle);
    const name = file ?? u.pathname.split("/").pop() ?? "";
    let rowTitle = "";
    if (f.row) {
      for (let i = 0; i < f.row.cells.length; i++) {
        const c = clean(f.row.cells[i]);
        if (!rowTitle && i !== f.cell && /\p{L}/u.test(c) && !isLength(c)) rowTitle = c;
      }
    }
    const ownName = !own || fileTitle(own) === fileTitle(name) || /^(?:File|Image|Media):/i.test(own);
    const title = (f.row && f.cell !== 0 && rowTitle) || (!ownName ? own : "") || rowTitle || fileTitle(name);
    if (file) {
      const key = `file:${file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (up) {
        const url = fileUrl(up, file);
        if (seen.has(url)) continue;
        seen.add(url);
        tracks.push({ url, title });
      } else files.push({ name: file, title });
    } else {
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      tracks.push({ url: u.href, title });
    }
    if (tracks.length + files.length >= MAX_TRACKS) break;
  }
  let apiUrl: string | undefined;
  if (mediawiki && api) {
    try { const a = new URL(api, base); a.search = ""; apiUrl = a.href; } catch { }
  }
  const web = (h: string) => { if (!h.trim()) return ""; try { const u = new URL(h, base); return ALLOWED_SCHEMES.has(u.protocol) ? u.href : ""; } catch { return ""; } };
  const ogImage = web(meta["og:image"] ?? "");
  const ogPath = ogImage ? new URL(ogImage).pathname : "";
  const image = ogImage && !AUDIO_EXT.test(ogPath) && !/\/file-type-icons\//.test(ogPath) ? ogImage : "";
  const iconList = [...new Set(icons.sort((x, y) => y.px - x.px).map((i) => web(i.href)).filter(Boolean))];
  return { site, title, tracks: tracks.filter((t) => sameSite(t.url, pageUrl)), files, icons: iconList,
           ...(apiUrl ? { api: apiUrl } : {}), ...(up ? { upload: up } : {}), ...(image ? { image } : {}) };
}

function nameIn(url: string): string {
  let path: string;
  try { path = new URL(url).pathname; } catch { return ""; }
  const seg = path.replace(/\/revision\/latest.*$/, "").split("/").pop() ?? "";
  try { return decodeURIComponent(seg).replace(/ /g, "_"); } catch { return seg; }
}
const sameName = (a: string, b: string) => a.length > 0 && a.slice(1) === b.slice(1) && a[0].toUpperCase() === b[0].toUpperCase();

export function fileOn(page: Page, name: string): string | null {
  const own = page.tracks.filter((t) => !/\/(archive|transcoded|thumb)\//.test(t.url) && sameName(nameIn(t.url), name));
  const made = page.upload ? fileUrl(page.upload, name) : "";
  return (own.find((t) => t.url !== made) ?? own[0])?.url ?? null;
}

interface Rule { allow: boolean; path: string }

export function robotsRules(text: string, agent: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let cur: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && cur) {
      lastWasAgent = false;
      if (val) cur.rules.push({ allow: key === "allow", path: val });
    } else lastWasAgent = false;
  }
  const a = agent.toLowerCase();
  const own = groups.filter((g) => g.agents.some((x) => x !== "*" && a.includes(x)));
  return (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
}

const ruleRe = (p: string) => new RegExp("^" + p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")
  .replace(/\\\$$/, "$"));

export function robotsAllows(rules: Rule[], pathAndQuery: string): boolean {
  let best: Rule | null = null;
  for (const r of rules) {
    if (!ruleRe(r.path).test(pathAndQuery)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return !best || best.allow;
}
