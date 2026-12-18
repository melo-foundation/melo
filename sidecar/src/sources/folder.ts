import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from "fs";
import { basename, extname, join, posix, relative, sep } from "path";
import { pathToFileURL } from "url";
import type { BuiltinSource } from "../plugins/manager";
import type { ReadTags } from "../file-tags";
import type { Quality } from "../songs/model";

export const AUDIO = new Set([".mp3", ".flac", ".ogg", ".opus", ".m4a", ".aac", ".wav", ".wv", ".aif", ".aiff", ".webm"]);
const SETTLE_MS = 2000;

interface Entry { size: number; mtime: number; title: string; artist: string; album: string; duration: number; isrc?: string; mbid?: string;
                 quality?: Quality;
                 pic?: string;
                 art?: string }
const INDEX_VERSION = 4;
type Index = Record<string, Entry>;

export interface FileTree {
  files(): Promise<{ rel: string; size: number; mtime: number }[]>;
  locate(rel: string): string | Promise<string>;
}

export interface Root { key: string; path: string; base: string; tree?: FileTree }

export interface Song { id: string; e: Entry; thumbnail: string }

export interface FolderOptions {
  dataDir: () => string;
  readTags: (file: string) => Promise<ReadTags>;
  probe?: (file: string) => Promise<Quality | undefined>;
  watch?: boolean;
  settleMs?: number;
  progress?: (done: number) => void;
  listPage?: number;
  added?: () => void;
}

export interface EntryState { key: string; value?: string; error?: string }
export type CheckResult = { ok: true; account: string; entries: EntryState[] };

function audioFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile() && AUDIO.has(extname(e.name).toLowerCase())) out.push(relative(dir, abs).split(sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

const FOLDER_ART = ["cover", "folder", "front"].flatMap((n) => [".jpg", ".jpeg", ".png"].map((e) => n + e));
function folderArt(dir: string): string | undefined {
  let names: string[];
  try { names = readdirSync(dir); } catch { return undefined; }
  const by = new Map(names.map((n) => [n.toLowerCase(), n]));
  const hit = FOLDER_ART.find((n) => by.has(n));
  return hit && by.get(hit);
}

export const count = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "song" : "songs"}`;

const absoluteId = (id: string) => id.startsWith("/") || /^[A-Za-z]:\//.test(id) || /^[a-z]+:\/\//i.test(id);
export const baseOf = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

export function folderIndex(o: FolderOptions, name: string, source: string) {
  const indexes = new Map<string, Index>();
  let loaded = false;
  let current: Root[] = [];
  const scanning = new Map<string, Promise<void>>();
  const watchers = new Map<string, FSWatcher>();
  const settles = new Map<string, NodeJS.Timeout>();
  const file = () => join(o.dataDir(), "index.json");
  const covers = () => join(o.dataDir(), "covers");

  function load(): void {
    if (loaded) return;
    loaded = true;
    try {
      const saved = JSON.parse(readFileSync(file(), "utf8"));
      if (saved?.version === INDEX_VERSION && saved.roots && typeof saved.roots === "object")
        for (const [p, f] of Object.entries(saved.roots)) if (f && typeof f === "object") indexes.set(p, f as Index);
    } catch { }
  }

  function use(roots: Root[]): void {
    load();
    current = roots;
    const keep = new Set(roots.map((r) => r.path));
    let dropped = false;
    for (const p of [...indexes.keys()]) if (!keep.has(p)) { indexes.delete(p); dropped = true; }
    if (dropped) save();
  }

  function save(): void {
    const roots: Record<string, Index> = {};
    for (const r of current) { const i = indexes.get(r.path); if (i) roots[r.path] = i; }
    mkdirSync(o.dataDir(), { recursive: true });
    writeFileSync(file(), JSON.stringify({ version: INDEX_VERSION, roots }));
  }

  const treeOf = (r: Root): FileTree => r.tree ?? {
    files: async () => audioFiles(r.path).flatMap((rel) => {
      try { const st = statSync(join(r.path, rel)); return [{ rel, size: st.size, mtime: st.mtimeMs }]; } catch { return []; }
    }),
    locate: (rel) => join(r.path, rel),
  };

  async function scan(r: Root): Promise<void> {
    const old = indexes.get(r.path) ?? {}, next: Index = {}, t0 = treeOf(r);
    const onDisk = !r.tree;
    const arts = new Map<string, string | undefined>();
    const artOf = (rel: string) => {
      const dir = posix.dirname(rel);
      if (!arts.has(dir)) arts.set(dir, folderArt(join(r.path, dir)));
      const a = arts.get(dir);
      return a && (dir === "." ? a : `${dir}/${a}`);
    };
    let done = 0;
    for (const st of await t0.files()) {
      const rel = st.rel;
      const had = old[rel];
      let e: Entry;
      if (had && had.size === st.size && had.mtime === st.mtime && (!had.pic || existsSync(join(covers(), had.pic)))) e = { ...had };
      else {
        const at = await Promise.resolve(t0.locate(rel));
        const t = await o.readTags(at).catch(() => ({} as ReadTags));
        const quality = await o.probe?.(at).catch(() => undefined);
        let pic: string | undefined;
        if (t.cover) {
          pic = createHash("sha1").update(`${r.base}/${rel}`).digest("hex").slice(0, 20) + "." + t.cover.ext;
          try { mkdirSync(covers(), { recursive: true }); writeFileSync(join(covers(), pic), t.cover.img); }
          catch { pic = undefined; }
        }
        e = { size: st.size, mtime: st.mtime, title: t.title || basename(rel, extname(rel)),
              artist: t.artist || "", album: t.album || "", duration: t.duration || 0,
              ...(t.isrc ? { isrc: t.isrc } : {}), ...(t.mbid ? { mbid: t.mbid } : {}), ...(quality ? { quality } : {}),
              ...(pic ? { pic } : {}) };
      }
      delete e.art;
      const art = onDisk && !e.pic ? artOf(rel) : undefined;
      next[rel] = art ? { ...e, art } : e;
      o.progress?.(++done);
    }
    indexes.set(r.path, next);
    if (current.some((c) => c.path === r.path)) save();
    if ([...scanning.keys()].some((p) => p !== r.path)) return;
    const kept = new Set([...indexes.values()].flatMap((i) => Object.values(i).flatMap((e) => e.pic ? [e.pic] : [])));
    let cached: string[] = [];
    try { cached = readdirSync(covers()); } catch { }
    for (const n of cached) if (!kept.has(n)) rmSync(join(covers(), n), { force: true });
  }

  function rescan(r: Root): Promise<void> {
    let p = scanning.get(r.path);
    if (!p) {
      p = scan(r).finally(() => scanning.delete(r.path));
      scanning.set(r.path, p);
    }
    return p;
  }

  const missing = (r: Root) => !r.tree && (!existsSync(r.path) || !statSync(r.path).isDirectory());

  function songs(roots: Root[]): Song[] {
    const seen = new Set<string>();
    const out: Song[] = [];
    for (const r of [...roots.filter((x) => x.key === ""), ...roots.filter((x) => x.key !== "")])
      for (const [rel, e] of Object.entries(indexes.get(r.path) ?? {})) {
        const full = `${r.base}/${rel}`;
        if (seen.has(full)) continue;
        seen.add(full);
        const thumbnail = e.pic ? pathToFileURL(join(covers(), e.pic)).href : e.art ? pathToFileURL(join(r.path, e.art)).href : "";
        out.push({ id: r.key === "" ? rel : full, e, thumbnail });
      }
    return out;
  }

  function rootOf(trackId: string, roots: Root[]): { root: Root; rel: string } {
    const id = trackId.startsWith(`${source}:`) ? trackId.slice(source.length + 1) : trackId;
    let root: Root | undefined, rel = id;
    if (absoluteId(id)) {
      for (const r of roots)
        if (id.startsWith(r.base + "/") && (!root || r.base.length > root.base.length)) root = r;
      if (root) rel = id.slice(root.base.length + 1);
    } else root = roots.find((r) => r.key === "");
    if (!root || !rel || rel.split("/").some((seg) => seg === ".." || seg === ".")) throw new Error(`No folder in ${name} holds this song.`);
    return { root, rel };
  }

  return {
    async check(roots: Root[], empty = "Choose a folder."): Promise<CheckResult> {
      if (!roots.length) throw new Error(empty);
      use(roots);
      const entries: EntryState[] = [];
      for (const r of roots) {
        if (missing(r)) { entries.push({ key: r.key, error: `No folder at ${r.path}.` }); continue; }
        try { await rescan(r); entries.push({ key: r.key, value: count(Object.keys(indexes.get(r.path) ?? {}).length) }); }
        catch (e) { entries.push({ key: r.key, error: (e as Error).message }); }
      }
      if (entries.every((e) => e.error)) throw Object.assign(new Error(entries[0].error), { entries });
      return { ok: true, account: count(songs(roots).length), entries };
    },

    async search(q: string, roots: Root[]) {
      use(roots);
      for (const r of roots) if (!indexes.get(r.path) && !missing(r)) await rescan(r).catch(() => {});
      const needle = q.trim().toLowerCase();
      return songs(roots)
        .filter(({ e }) => !needle || [e.title, e.artist, e.album].some((x) => x.toLowerCase().includes(needle)))
        .slice(0, 200);
    },

    async list(roots: Root[], offset: number, size: number): Promise<{ songs: Song[]; total: number }> {
      use(roots);
      for (const r of roots) if (!missing(r) && (offset === 0 || !indexes.get(r.path))) await rescan(r).catch(() => {});
      const all = songs(roots);
      return { songs: all.slice(offset, offset + size), total: all.length };
    },

    async indexed(roots: Root[]): Promise<Song[]> {
      use(roots);
      for (const r of roots) if (!indexes.get(r.path) && !missing(r)) await rescan(r).catch(() => {});
      return songs(roots);
    },

    async resolve(id: string, roots: Root[]): Promise<string> {
      const { root, rel } = rootOf(id, roots);
      return treeOf(root).locate(rel);
    },

    entry(id: string, roots: Root[]): Entry | undefined {
      const { root, rel } = rootOf(id, roots);
      return indexes.get(root.path)?.[rel];
    },

    rootOf: (id: string, roots: Root[]) => rootOf(id, roots).root,

    pictures: (roots: Root[]) => [covers(), ...roots.filter((r) => !r.tree).map((r) => r.path)],

    start(roots: Root[] | null): void {
      const list = roots ?? [];
      use(list);
      const watched = new Set(list.filter((r) => !r.tree).map((r) => r.path));
      for (const [p, w] of [...watchers]) if (!watched.has(p)) { w.close(); watchers.delete(p); }
      for (const r of list) {
        if (missing(r)) continue;
        void rescan(r).catch(() => {});
        if (o.watch === false || r.tree || watchers.has(r.path)) continue;
        try {
          watchers.set(r.path, watch(r.path, { recursive: true }, () => {
            clearTimeout(settles.get(r.path));
            settles.set(r.path, setTimeout(() => {
              settles.delete(r.path);
              const now = current.find((c) => c.path === r.path);
              if (!now) return;
              const had = new Set(Object.keys(indexes.get(r.path) ?? {}));
              void rescan(now).then(() => {
                if (Object.keys(indexes.get(r.path) ?? {}).some((rel) => !had.has(rel))) o.added?.();
              }, () => {});
            }, o.settleMs ?? SETTLE_MS));
          }));
        } catch { }
      }
    },
  };
}

const str = (v: unknown) => typeof v === "string" ? v.trim() : "";

export function entriesOf(s: Record<string, unknown> | null, key: string): Record<string, unknown>[] {
  const v = s?.[key];
  return Array.isArray(v) ? v.filter((e) => !!e && typeof e === "object") : [];
}

function localRoots(s: Record<string, unknown> | null): Root[] {
  return entriesOf(s, "folders").flatMap((e) => {
    const path = str(e.path);
    if (!path) return [];
    let real = path;
    try { real = realpathSync(path); } catch { }
    return [{ key: str(e.key), path, base: baseOf(real) }];
  });
}

export const folderRows = (key: string, label: string, add: string, items: BuiltinSource["settings"]): BuiltinSource["settings"] =>
  [{ key, type: "list", label, add, connect: true, items }];

export function trackOf({ id, e, thumbnail }: Song, source: string) {
  return { id: `${source}:${id}`, source, title: e.title, channel: e.artist, artists: e.artist ? [e.artist] : [],
           ...(e.album ? { album: e.album } : {}), duration: e.duration, thumbnail,
           ...(e.isrc ? { isrc: e.isrc } : {}), ...(e.mbid ? { mbid: e.mbid } : {}) };
}

const LIST_PAGE = 500;

export async function listOf(ix: ReturnType<typeof folderIndex>, roots: Root[], continuation: string | undefined, source: string,
                             size = LIST_PAGE) {
  const n = Number(continuation);
  const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
  const { songs, total } = await ix.list(roots, offset, size);
  const next = offset + songs.length;
  return { tracks: songs.map((x) => trackOf(x, source)), total, ...(next < total && songs.length ? { continuation: String(next) } : {}) };
}

const NO_ARTIST = "No artist", NO_ALBUM = "No album";
const tagId = (kind: string, ...tags: string[]) => kind + createHash("sha1").update(tags.join("\0")).digest("hex").slice(0, 20);
const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);

export async function browseOf(ix: ReturnType<typeof folderIndex>, roots: Root[],
                               o: { artist?: string; album?: string; continuation?: string }, source: string, size = LIST_PAGE) {
  const n = Number(o.continuation);
  const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
  const all = await ix.indexed(roots);
  const page = <T>(rows: T[], key: string) => {
    const next = offset + size;
    return { [key]: rows.slice(offset, next), total: rows.length, ...(next < rows.length ? { continuation: String(next) } : {}) };
  };
  if (o.album) return page(all.filter(({ e }) => tagId("al:", e.artist, e.album) === o.album).map((x) => trackOf(x, source)), "tracks");
  const groups = new Map<string, { id: string; title: string }>();
  if (o.artist) {
    for (const { e } of all)
      if (tagId("ar:", e.artist) === o.artist) groups.set(e.album, { id: tagId("al:", e.artist, e.album), title: e.album || NO_ALBUM });
    return page([...groups.values()].sort(byTitle), "albums");
  }
  for (const { e } of all) groups.set(e.artist, { id: tagId("ar:", e.artist), title: e.artist || NO_ARTIST });
  const rows = [...groups.entries()].sort(([a, x], [b, y]) => (a ? 0 : 1) - (b ? 0 : 1) || byTitle(x, y)).map(([, v]) => v);
  return page(rows, "artists");
}

export const stated = (e: Entry | undefined) =>
  ({ ...(e?.duration ? { duration: e.duration } : {}), ...(e?.quality ? { quality: e.quality } : {}) });

export function folderSource(o: FolderOptions): BuiltinSource {
  const ix = folderIndex(o, "Music folder", "folder");
  return {
    id: "folder", name: "Music folder", kind: "folder", locality: "here", roles: ["stream", "catalogue", "library"],
    settings: folderRows("folders", "Folders", "Add folder…", [{ key: "path", type: "text", label: "Folder", pick: "folder" }]),
    check: (s) => ix.check(localRoots(s)),
    search: async (q, s) => ({ tracks: (await ix.search(q, localRoots(s))).map((x) => trackOf(x, "folder")) }),
    list: (s, l) => listOf(ix, localRoots(s), l.continuation, "folder", o.listPage),
    browse: (s, b) => browseOf(ix, localRoots(s), b, "folder", o.listPage),
    resolveStream: async (trackId, s) =>
      ({ url: pathToFileURL(await ix.resolve(trackId, localRoots(s))).href, ...stated(ix.entry(trackId, localRoots(s))) }),
    roots: (s) => [...new Set(localRoots(s).map((r) => r.path))],
    pictures: (s) => ix.pictures(localRoots(s)),
    start: (s) => ix.start(s ? localRoots(s) : null),
  };
}
