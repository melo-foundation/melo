// Reading a browser's localStorage / sessionStorage for one origin, as melo
// reads a browser's cookies: read-only, from a copy of the
// browser's files, without disturbing the running browser. Values never reach
// a log — only their presence does.
//
// Firefox:
//   sessionStorage lives in the profile's session-restore files
//   (sessionstore-backups/recovery.jsonlz4 and recovery.baklz4, Mozilla's
//   "mozLz40\0" + LZ4 block format, rewritten ~every 15s while a tab is open).
//   localStorage lives in storage/default/<origin>/ls/data.sqlite (SQLite).
// Chromium family:
//   sessionStorage in "<profile>/Session Storage" (LevelDB), localStorage in
//   "<profile>/Local Storage/leveldb" (LevelDB). The newest writes are in the
//   LevelDB .log, not the .ldb tables, so the log is parsed too.
//
// A private window keeps nothing on disk, so it reads as null, as does a
// missing or unreadable store.
import { existsSync, readFileSync, readdirSync, statSync, cpSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { readLevelDB, collapse, snappy } from "./leveldb";
import { browserStoreDirs, isChromium } from "./browsers";
import { browserAllowed } from "./browser-access";
import { makeTempDir, removeTempDir } from "./ytdlp-proc";

// A value and when it was last touched (ms since epoch, best effort). The
// newest `when` across every store wins.
interface Hit { value: string; when: number }

/** Canonical "scheme://host[:port]" for an origin string, or null if it does
 *  not parse. localhost/loopback are kept — a browser can hold storage there. */
export function normalizeOrigin(origin: string): string | null {
  try { return new URL(origin).origin.toLowerCase(); } catch { return null; }
}

function mtimeMs(path: string): number {
  try { return statSync(path).mtimeMs; } catch { return 0; }
}

// ---------------- Firefox: mozLz4 + LZ4 block ----------------

const MOZ_MAGIC = Buffer.from("mozLz40\0", "latin1");

/** Decompress a Mozilla "mozLz40\0" file (magic + u32 LE size + LZ4 block). */
export function decodeMozLz4(buf: Buffer): Buffer | null {
  if (buf.length < 12 || !buf.subarray(0, 8).equals(MOZ_MAGIC)) return null;
  const size = buf.readUInt32LE(8);
  return lz4Block(buf.subarray(12), size);
}

/** Decode a raw LZ4 block of known output length. */
export function lz4Block(src: Buffer, outLen: number): Buffer {
  const out = Buffer.allocUnsafe(outLen);
  let s = 0, o = 0;
  const extend = (): number => { let v = 0, b = 255; while (b === 255 && s < src.length) { b = src[s++]; v += b; } return v; };
  while (s < src.length) {
    const token = src[s++];
    let litLen = token >> 4;
    if (litLen === 15) litLen += extend();
    src.copy(out, o, s, s + litLen); o += litLen; s += litLen;
    if (s >= src.length) break;                 // last sequence is literals only
    const offset = src[s] | (src[s + 1] << 8); s += 2;
    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) matchLen += extend();
    let m = o - offset;
    for (let i = 0; i < matchLen; i++) out[o++] = out[m++];
  }
  return out.subarray(0, o);
}

/** The sessionStorage value for origin+key in a session-restore JSON, or null.
 *  Firefox keeps it under window.tabs[].storage[origin][key]. */
export function sessionValueFromJson(text: string, origin: string, key: string): string | null {
  let root: any;
  try { root = JSON.parse(text); } catch { return null; }
  // Several tabs may hold the same origin+key with different values (two tabs
  // on one site). The most recently used tab wins (`lastAccessed`, ms), so a
  // stale tab never shadows the live one.
  let best: string | null = null, bestAt = -1;
  const scan = (wins: any[]) => {
    for (const win of wins ?? []) {
      for (const tab of win?.tabs ?? []) {
        const v = tab?.storage?.[origin]?.[key];
        if (typeof v !== "string") continue;
        const at = typeof tab?.lastAccessed === "number" ? tab.lastAccessed : 0;
        if (at >= bestAt) { best = v; bestAt = at; }
      }
    }
  };
  scan(root?.windows);
  scan(root?._closedWindows);   // closed windows are kept apart from open ones
  return best;
}

/** Every distinct sessionStorage value for origin+key across all tabs (open and
 *  closed) in a session-restore JSON, in no particular order. A second tab on
 *  the same site can hold a different value; the caller chooses among them. */
export function sessionValuesFromJson(text: string, origin: string, key: string): string[] {
  let root: any;
  try { root = JSON.parse(text); } catch { return []; }
  const out: string[] = [];
  const scan = (wins: any[]) => {
    for (const win of wins ?? []) {
      for (const tab of win?.tabs ?? []) {
        const v = tab?.storage?.[origin]?.[key];
        if (typeof v === "string" && !out.includes(v)) out.push(v);
      }
    }
  };
  scan(root?.windows);
  scan(root?._closedWindows);
  return out;
}

/** Firefox sessionStorage: the value from the newer of recovery/baklz4 that
 *  holds it. `dir` is the profile's sessionstore-backups folder. */
export function firefoxSessionStorage(dir: string, origin: string, key: string): Hit | null {
  let best: Hit | null = null;
  for (const name of ["recovery.jsonlz4", "recovery.baklz4"]) {
    const path = join(dir, name);
    if (!existsSync(path)) continue;
    const raw = decodeMozLz4(readFileSync(path));
    if (!raw) continue;
    const value = sessionValueFromJson(raw.toString("utf-8"), origin, key);
    if (value === null) continue;
    const when = mtimeMs(path);
    if (!best || when > best.when) best = { value, when };
  }
  return best;
}

/** Every distinct Firefox sessionStorage value for origin+key across both
 *  session-restore files (recovery + bak) and all their tabs. */
export function firefoxSessionStorageAll(dir: string, origin: string, key: string): string[] {
  const out: string[] = [];
  for (const name of ["recovery.jsonlz4", "recovery.baklz4"]) {
    const path = join(dir, name);
    if (!existsSync(path)) continue;
    const raw = decodeMozLz4(readFileSync(path));
    if (!raw) continue;
    for (const v of sessionValuesFromJson(raw.toString("utf-8"), origin, key))
      if (!out.includes(v)) out.push(v);
  }
  return out;
}

// Firefox's storage/default origin folder name: ':' and '/' become '+', so
// https://example.com -> https+++example.com, with the port kept as +<port>.
function firefoxOriginDir(origin: string): string {
  return origin.replace(/[:/]/g, "+");
}

/** Firefox localStorage from a copied data.sqlite, or null. compression_type
 *  1 = snappy; conversion_type 1 = UTF-8, else UTF-16-LE. */
export function firefoxLocalStorageFile(dataSqlite: string, key: string): Hit | null {
  if (!existsSync(dataSqlite)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dataSqlite, { readOnly: true });
    const row = db.prepare(
      "SELECT value, conversion_type, compression_type, last_access_time FROM data WHERE key = ?").get(key) as any;
    if (!row || row.value == null) return null;
    let bytes: Buffer = Buffer.from(row.value as Uint8Array);
    if (Number(row.compression_type) === 1) bytes = snappy(bytes);
    const value = Number(row.conversion_type) === 1 ? bytes.toString("utf-8") : bytes.toString("utf-16le");
    // last_access_time is PRTime (microseconds since 1970)
    const when = Number(row.last_access_time) > 0 ? Number(row.last_access_time) / 1000 : mtimeMs(dataSqlite);
    return { value, when };
  } catch { return null; }
  finally { try { db?.close(); } catch { /* already gone */ } }
}

// ---------------- Chromium: LevelDB value decoding ----------------

/** A Chromium type-prefixed string: byte 0 = 0 → UTF-16-LE, 1 → Latin-1. */
export function decodeChromiumString(buf: Buffer): string {
  if (buf.length === 0) return "";
  const body = buf.subarray(1);
  return buf[0] === 0 ? body.toString("utf-16le") : body.toString("latin1");
}

/** Chromium Local Storage from a copied leveldb folder. Keys are
 *  "_" + origin + "\0" + <type-prefixed script key>; values are type-prefixed. */
export function chromiumLocalStorage(leveldbDir: string, origin: string, key: string): Hit | null {
  const live = collapse(readLevelDB(leveldbDir));
  const prefix = Buffer.concat([Buffer.from("_" + origin, "latin1"), Buffer.from([0])]);
  for (const [k, v] of live) {
    const kb = Buffer.from(k, "latin1");
    if (!kb.subarray(0, prefix.length).equals(prefix)) continue;
    if (decodeChromiumString(kb.subarray(prefix.length)) !== key) continue;
    return { value: decodeChromiumString(v.value), when: v.seq };
  }
  return null;
}

/** Chromium Session Storage from a copied leveldb folder. A
 *  "namespace-<36-char guid>-<origin>" record points at a map id; the value is
 *  then "map-<id>-<script key>" (UTF-8 key, UTF-16-LE value). Newest map wins. */
export function chromiumSessionStorage(leveldbDir: string, origin: string, key: string): Hit | null {
  const live = collapse(readLevelDB(leveldbDir));
  const mapIds = new Set<string>();
  for (const [k, v] of live) {
    if (!k.startsWith("namespace-") || k === "namespace-") continue;
    const rest = k.slice("namespace-".length);
    if (rest.length < 37 || rest[36] !== "-") continue;    // 36-char GUID, then '-'
    if (rest.slice(37) === origin) mapIds.add(v.value.toString("utf-8"));
  }
  let best: Hit | null = null;
  for (const [k, v] of live) {
    if (!k.startsWith("map-")) continue;
    const rest = k.slice("map-".length);
    const dash = rest.indexOf("-");
    if (dash < 0) continue;
    if (!mapIds.has(rest.slice(0, dash)) || rest.slice(dash + 1) !== key) continue;
    if (!best || v.seq > best.when) best = { value: v.value.toString("utf-16le"), when: v.seq };
  }
  return best;
}

/** Every distinct Chromium sessionStorage value for origin+key across all of
 *  the origin's namespaces/maps (one per tab). */
export function chromiumSessionStorageAll(leveldbDir: string, origin: string, key: string): string[] {
  const live = collapse(readLevelDB(leveldbDir));
  const mapIds = new Set<string>();
  for (const [k, v] of live) {
    if (!k.startsWith("namespace-") || k === "namespace-") continue;
    const rest = k.slice("namespace-".length);
    if (rest.length < 37 || rest[36] !== "-") continue;    // 36-char GUID, then '-'
    if (rest.slice(37) === origin) mapIds.add(v.value.toString("utf-8"));
  }
  const out: string[] = [];
  for (const [k, v] of live) {
    if (!k.startsWith("map-")) continue;
    const rest = k.slice("map-".length);
    const dash = rest.indexOf("-");
    if (dash < 0) continue;
    if (!mapIds.has(rest.slice(0, dash)) || rest.slice(dash + 1) !== key) continue;
    const val = v.value.toString("utf-16le");
    if (!out.includes(val)) out.push(val);
  }
  return out;
}

// ---------------- profile resolution ----------------

/** The Firefox profile folder melo would read: the install's default, else a
 *  *.default-release / *.default, else the most recently used. */
export function firefoxProfileDir(base: string): string | null {
  const ini = join(base, "profiles.ini");
  let rel: string | null = null;
  if (existsSync(ini)) {
    const text = readFileSync(ini, "utf-8");
    // [Install...] Default=<relative path> names the one Firefox opens
    const install = text.match(/\[Install[^\]]*\][^[]*?Default=([^\r\n]+)/);
    if (install) rel = install[1].trim();
    if (!rel) {
      // else a [ProfileN] with Default=1, else one whose path looks default
      for (const block of text.split(/\[Profile\d+\]/).slice(1)) {
        const path = block.match(/Path=([^\r\n]+)/)?.[1]?.trim();
        if (!path) continue;
        if (/Default=1/.test(block)) { rel = path; break; }
        if (!rel && /\.default(-release)?$/.test(path)) rel = path;
      }
    }
  }
  if (rel) {
    const isRel = !/IsRelative=0/.test(readFileSync(ini, "utf-8"));
    const dir = isRel ? join(base, rel) : rel;
    if (existsSync(dir)) return dir;
  }
  // last resort: a *.default* directory under the base
  try {
    const d = readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /\.default/.test(e.name))
      .map((e) => join(base, e.name));
    if (d.length) return d.sort((a, b) => mtimeMs(b) - mtimeMs(a))[0];
  } catch { /* no base */ }
  return null;
}

/** The Chromium profile folder melo would read (the Default profile, as the
 *  cookie read does). */
export function chromiumProfileDir(base: string): string | null {
  const def = join(base, "Default");
  return existsSync(def) ? def : (existsSync(base) ? base : null);
}

// ---------------- orchestration ----------------

// Copy only what a read needs into a temp folder, mtimes preserved so the
// newer of two session-restore files is still decidable, then read the copy.
function withCopy<T>(sources: string[], run: (tmp: string) => T, plainNames = false): T {
  const tmp = makeTempDir("melo-storage-");
  try {
    for (const src of sources) {
      if (!existsSync(src)) continue;
      // plainNames keeps the basename (for readers that look it up by name, e.g.
      // recovery.jsonlz4); otherwise hash it so files from different dirs can't collide
      const dest = join(tmp, plainNames ? (src.split(/[/\\]/).pop() as string) : copiedName(src));
      try { cpSync(src, dest, { recursive: true, preserveTimestamps: true }); } catch { /* locked file: skip */ }
    }
    return run(tmp);
  } finally { removeTempDir(tmp); }
}

/** The newest localStorage/sessionStorage value a browser holds for origin+key,
 *  or null. `browser` is melo's saved browser id (firefox, chrome, …); the
 *  profile is resolved the same way the cookie read resolves it. Read-only. */
export function readBrowserStorage(browser: string, rawOrigin: string, key: string,
    probe?: Parameters<typeof browserStoreDirs>[1]): string | null {
  if (!browserAllowed(browser)) return null;
  const origin = normalizeOrigin(rawOrigin);
  if (!origin || typeof key !== "string") return null;
  const bases = (probe ? browserStoreDirs(browser, probe) : browserStoreDirs(browser)).filter(existsSync);
  const hits: Hit[] = [];

  for (const base of bases) {
    if (isChromium(browser)) {
      const profile = chromiumProfileDir(base);
      if (!profile) continue;
      const localLdb = join(profile, "Local Storage", "leveldb");
      const sessionDir = join(profile, "Session Storage");
      withCopy([localLdb], (tmp) => {
        const d = onlyChild(tmp);
        if (d) { const h = chromiumLocalStorage(d, origin, key); if (h) hits.push(stamp(h, localLdb)); }
      });
      withCopy([sessionDir], (tmp) => {
        const d = onlyChild(tmp);
        if (d) { const h = chromiumSessionStorage(d, origin, key); if (h) hits.push(stamp(h, sessionDir)); }
      });
    } else {
      const profile = firefoxProfileDir(base);
      if (!profile) continue;
      const backups = join(profile, "sessionstore-backups");
      withCopy([join(backups, "recovery.jsonlz4"), join(backups, "recovery.baklz4")], (tmp) => {
        const h = firefoxSessionStorage(tmp, origin, key);
        if (h) hits.push(h);    // its `when` is already a real mtime
      }, true);   // firefoxSessionStorage looks these up by their real names
      const lsDir = join(profile, "storage", "default", firefoxOriginDir(origin), "ls");
      const dataSqlite = join(lsDir, "data.sqlite");
      withCopy([dataSqlite, dataSqlite + "-wal", dataSqlite + "-shm"], (tmp) => {
        const h = firefoxLocalStorageFile(join(tmp, copiedName(dataSqlite)), key);
        if (h) hits.push(h);
      });
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.when - a.when);
  return hits[0].value;
}

/** Every distinct localStorage/sessionStorage value the browser holds for
 *  origin+key, across every tab/window (open and closed), both session-restore
 *  files, and every store — deduplicated, in no particular order. Same read as
 *  readBrowserStorage, but it keeps every candidate instead of the newest one,
 *  so a caller can pick (e.g. the unexpired token when another tab's is stale).
 *  Read-only; values never reach a log. */
export function readBrowserStorageAll(browser: string, rawOrigin: string, key: string,
    probe?: Parameters<typeof browserStoreDirs>[1]): string[] {
  if (!browserAllowed(browser)) return [];
  const origin = normalizeOrigin(rawOrigin);
  if (!origin || typeof key !== "string") return [];
  const bases = (probe ? browserStoreDirs(browser, probe) : browserStoreDirs(browser)).filter(existsSync);
  const out: string[] = [];
  const add = (vs: string[]) => { for (const v of vs) if (!out.includes(v)) out.push(v); };

  for (const base of bases) {
    if (isChromium(browser)) {
      const profile = chromiumProfileDir(base);
      if (!profile) continue;
      const localLdb = join(profile, "Local Storage", "leveldb");
      const sessionDir = join(profile, "Session Storage");
      withCopy([localLdb], (tmp) => {
        const d = onlyChild(tmp);
        if (d) { const h = chromiumLocalStorage(d, origin, key); if (h) add([h.value]); }
      });
      withCopy([sessionDir], (tmp) => {
        const d = onlyChild(tmp);
        if (d) add(chromiumSessionStorageAll(d, origin, key));
      });
    } else {
      const profile = firefoxProfileDir(base);
      if (!profile) continue;
      const backups = join(profile, "sessionstore-backups");
      withCopy([join(backups, "recovery.jsonlz4"), join(backups, "recovery.baklz4")], (tmp) => {
        add(firefoxSessionStorageAll(tmp, origin, key));
      }, true);
      const lsDir = join(profile, "storage", "default", firefoxOriginDir(origin), "ls");
      const dataSqlite = join(lsDir, "data.sqlite");
      withCopy([dataSqlite, dataSqlite + "-wal", dataSqlite + "-shm"], (tmp) => {
        const h = firefoxLocalStorageFile(join(tmp, copiedName(dataSqlite)), key);
        if (h) add([h.value]);
      });
    }
  }
  return out;
}

// A LevelDB hit's `when` is a sequence number, not an epoch. Replace it with the
// store's newest file mtime so it compares against other stores.
function stamp(h: Hit, dir: string): Hit {
  let when = 0;
  try { for (const f of readdirSync(dir)) when = Math.max(when, mtimeMs(join(dir, f))); } catch { /* gone */ }
  return { value: h.value, when: when || h.when };
}

function copiedName(src: string): string {
  return Buffer.from(src).toString("hex").slice(0, 40) + "-" + src.split(/[/\\]/).pop();
}
function onlyChild(tmp: string): string | null {
  try { const e = readdirSync(tmp); return e.length ? join(tmp, e[0]) : null; } catch { return null; }
}

// re-exported for tests that build fixtures and read them back
export { collapse, readLevelDB };
