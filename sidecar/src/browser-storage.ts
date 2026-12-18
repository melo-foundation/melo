import { existsSync, readFileSync, readdirSync, statSync, cpSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { readLevelDB, collapse, snappy } from "./leveldb";
import { browserStoreDirs, isChromium } from "./browsers";
import { browserAllowed } from "./browser-access";
import { makeTempDir, removeTempDir } from "./ytdlp-proc";
import { assertNotRealProfile } from "./real-home-guard";

interface Hit { value: string; when: number }

export function normalizeOrigin(origin: string): string | null {
  try { return new URL(origin).origin.toLowerCase(); } catch { return null; }
}

function mtimeMs(path: string): number {
  try { return statSync(path).mtimeMs; } catch { return 0; }
}

const MOZ_MAGIC = Buffer.from("mozLz40\0", "latin1");

export function decodeMozLz4(buf: Buffer): Buffer | null {
  if (buf.length < 12 || !buf.subarray(0, 8).equals(MOZ_MAGIC)) return null;
  const size = buf.readUInt32LE(8);
  return lz4Block(buf.subarray(12), size);
}

export function lz4Block(src: Buffer, outLen: number): Buffer {
  const out = Buffer.allocUnsafe(outLen);
  let s = 0, o = 0;
  const extend = (): number => { let v = 0, b = 255; while (b === 255 && s < src.length) { b = src[s++]; v += b; } return v; };
  while (s < src.length) {
    const token = src[s++];
    let litLen = token >> 4;
    if (litLen === 15) litLen += extend();
    src.copy(out, o, s, s + litLen); o += litLen; s += litLen;
    if (s >= src.length) break;
    const offset = src[s] | (src[s + 1] << 8); s += 2;
    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) matchLen += extend();
    let m = o - offset;
    for (let i = 0; i < matchLen; i++) out[o++] = out[m++];
  }
  return out.subarray(0, o);
}

export function sessionValueFromJson(text: string, origin: string, key: string): string | null {
  let root: any;
  try { root = JSON.parse(text); } catch { return null; }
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
  scan(root?._closedWindows);
  return best;
}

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

export function firefoxSessionStorage(dir: string, origin: string, key: string): Hit | null {
  assertNotRealProfile(dir);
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

export function firefoxSessionStorageAll(dir: string, origin: string, key: string): string[] {
  assertNotRealProfile(dir);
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

function firefoxOriginDir(origin: string): string {
  return origin.replace(/[:/]/g, "+");
}

export function firefoxLocalStorageFile(dataSqlite: string, key: string): Hit | null {
  assertNotRealProfile(dataSqlite);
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
    const when = Number(row.last_access_time) > 0 ? Number(row.last_access_time) / 1000 : mtimeMs(dataSqlite);
    return { value, when };
  } catch { return null; }
  finally { try { db?.close(); } catch { } }
}

export function decodeChromiumString(buf: Buffer): string {
  if (buf.length === 0) return "";
  const body = buf.subarray(1);
  return buf[0] === 0 ? body.toString("utf-16le") : body.toString("latin1");
}

export function chromiumLocalStorage(leveldbDir: string, origin: string, key: string): Hit | null {
  assertNotRealProfile(leveldbDir);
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

export function chromiumSessionStorage(leveldbDir: string, origin: string, key: string): Hit | null {
  assertNotRealProfile(leveldbDir);
  const live = collapse(readLevelDB(leveldbDir));
  const mapIds = new Set<string>();
  for (const [k, v] of live) {
    if (!k.startsWith("namespace-") || k === "namespace-") continue;
    const rest = k.slice("namespace-".length);
    if (rest.length < 37 || rest[36] !== "-") continue;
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

export function chromiumSessionStorageAll(leveldbDir: string, origin: string, key: string): string[] {
  assertNotRealProfile(leveldbDir);
  const live = collapse(readLevelDB(leveldbDir));
  const mapIds = new Set<string>();
  for (const [k, v] of live) {
    if (!k.startsWith("namespace-") || k === "namespace-") continue;
    const rest = k.slice("namespace-".length);
    if (rest.length < 37 || rest[36] !== "-") continue;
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

export function firefoxProfileDir(base: string): string | null {
  assertNotRealProfile(base);
  const ini = join(base, "profiles.ini");
  let rel: string | null = null;
  if (existsSync(ini)) {
    const text = readFileSync(ini, "utf-8");
    const install = text.match(/\[Install[^\]]*\][^[]*?Default=([^\r\n]+)/);
    if (install) rel = install[1].trim();
    if (!rel) {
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
  try {
    const d = readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /\.default/.test(e.name))
      .map((e) => join(base, e.name));
    if (d.length) return d.sort((a, b) => mtimeMs(b) - mtimeMs(a))[0];
  } catch { }
  return null;
}

export function chromiumProfileDir(base: string): string | null {
  assertNotRealProfile(base);
  const def = join(base, "Default");
  return existsSync(def) ? def : (existsSync(base) ? base : null);
}

function withCopy<T>(sources: string[], run: (tmp: string) => T, plainNames = false): T {
  const tmp = makeTempDir("melo-storage-");
  try {
    for (const src of sources) {
      if (!existsSync(src)) continue;
      const dest = join(tmp, plainNames ? (src.split(/[/\\]/).pop() as string) : copiedName(src));
      try { cpSync(src, dest, { recursive: true, preserveTimestamps: true }); } catch { }
    }
    return run(tmp);
  } finally { removeTempDir(tmp); }
}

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
        if (h) hits.push(h);
      }, true);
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

export function readBrowserStorageKeys(browser: string, rawOrigin: string,
    probe?: Parameters<typeof browserStoreDirs>[1]): string[] {
  if (!browserAllowed(browser)) return [];
  const origin = normalizeOrigin(rawOrigin);
  if (!origin) return [];
  const bases = (probe ? browserStoreDirs(browser, probe) : browserStoreDirs(browser)).filter(existsSync);
  const out: string[] = [];
  const add = (ks: Iterable<string>) => { for (const k of ks) if (k && !out.includes(k)) out.push(k); };
  for (const base of bases) {
    if (isChromium(browser)) {
      const profile = chromiumProfileDir(base);
      if (!profile) continue;
      const localLdb = join(profile, "Local Storage", "leveldb");
      const sessionDir = join(profile, "Session Storage");
      withCopy([localLdb], (tmp) => { const d = onlyChild(tmp); if (d) add(chromiumLocalStorageKeys(d, origin)); });
      withCopy([sessionDir], (tmp) => { const d = onlyChild(tmp); if (d) add(chromiumSessionStorageKeys(d, origin)); });
    } else {
      const profile = firefoxProfileDir(base);
      if (!profile) continue;
      const backups = join(profile, "sessionstore-backups");
      withCopy([join(backups, "recovery.jsonlz4"), join(backups, "recovery.baklz4")], (tmp) => {
        for (const name of ["recovery.jsonlz4", "recovery.baklz4"]) {
          const path = join(tmp, name);
          if (!existsSync(path)) continue;
          const raw = decodeMozLz4(readFileSync(path));
          if (raw) add(sessionKeysFromJson(raw.toString("utf-8"), origin));
        }
      }, true);
      const dataSqlite = join(profile, "storage", "default", firefoxOriginDir(origin), "ls", "data.sqlite");
      withCopy([dataSqlite, dataSqlite + "-wal", dataSqlite + "-shm"], (tmp) => {
        add(firefoxLocalStorageKeys(join(tmp, copiedName(dataSqlite))));
      });
    }
  }
  return out;
}

export function sessionKeysFromJson(text: string, origin: string): string[] {
  let root: any;
  try { root = JSON.parse(text); } catch { return []; }
  const out: string[] = [];
  for (const wins of [root?.windows, root?._closedWindows])
    for (const win of wins ?? []) for (const tab of win?.tabs ?? []) {
      const st = tab?.storage?.[origin];
      if (st && typeof st === "object") for (const k of Object.keys(st)) if (!out.includes(k)) out.push(k);
    }
  return out;
}

export function firefoxLocalStorageKeys(dataSqlite: string): string[] {
  assertNotRealProfile(dataSqlite);
  if (!existsSync(dataSqlite)) return [];
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dataSqlite, { readOnly: true });
    return (db.prepare("SELECT key FROM data").all() as any[]).map((r) => String(r.key));
  } catch { return []; }
  finally { try { db?.close(); } catch { } }
}

export function chromiumLocalStorageKeys(leveldbDir: string, origin: string): string[] {
  assertNotRealProfile(leveldbDir);
  const prefix = Buffer.concat([Buffer.from("_" + origin, "latin1"), Buffer.from([0])]);
  const out: string[] = [];
  for (const [k] of collapse(readLevelDB(leveldbDir))) {
    const kb = Buffer.from(k, "latin1");
    if (!kb.subarray(0, prefix.length).equals(prefix)) continue;
    const key = decodeChromiumString(kb.subarray(prefix.length));
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

export function chromiumSessionStorageKeys(leveldbDir: string, origin: string): string[] {
  assertNotRealProfile(leveldbDir);
  const live = collapse(readLevelDB(leveldbDir));
  const mapIds = new Set<string>();
  for (const [k, v] of live) {
    if (!k.startsWith("namespace-") || k === "namespace-") continue;
    const rest = k.slice("namespace-".length);
    if (rest.length < 37 || rest[36] !== "-") continue;
    if (rest.slice(37) === origin) mapIds.add(v.value.toString("utf-8"));
  }
  const out: string[] = [];
  for (const [k] of live) {
    if (!k.startsWith("map-")) continue;
    const rest = k.slice("map-".length);
    const dash = rest.indexOf("-");
    if (dash < 0 || !mapIds.has(rest.slice(0, dash))) continue;
    const key = rest.slice(dash + 1);
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

function stamp(h: Hit, dir: string): Hit {
  let when = 0;
  try { for (const f of readdirSync(dir)) when = Math.max(when, mtimeMs(join(dir, f))); } catch { }
  return { value: h.value, when: when || h.when };
}

function copiedName(src: string): string {
  return Buffer.from(src).toString("hex").slice(0, 40) + "-" + src.split(/[/\\]/).pop();
}
function onlyChild(tmp: string): string | null {
  try { const e = readdirSync(tmp); return e.length ? join(tmp, e[0]) : null; } catch { return null; }
}

export { collapse, readLevelDB };
