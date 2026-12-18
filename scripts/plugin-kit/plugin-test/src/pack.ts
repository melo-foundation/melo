// npm run pack: the plugin folder as <id>-<version>.meloplugin, with META-INF/checksums.json, under melo's limits.
import { createHash } from "crypto";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join, relative, resolve, sep } from "path";
import { deflateRawSync } from "zlib";
import { loadPluginDir, isSemver } from "../../../../sidecar/src/plugins/manifest";

const MAX_FILE = 32 << 20, MAX_TOTAL = 128 << 20, MAX_ENTRIES = 2048, MAX_DEPTH = 6;
// left out of the file: the author's own tooling
const SKIP = new Set(["node_modules", ".git", "META-INF", "test", ".gitignore", "package.json", "package-lock.json"]);

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: Array<[string, Buffer]>): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name, "utf8"), packed = deflateRawSync(data);
    const store = packed.length >= data.length, body = store ? data : packed, crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(store ? 0 : 8, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(store ? 0 : 8, 10); central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    parts.push(local, n, body);
    dir.push(central, n);
    offset += local.length + n.length + body.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** Writes `<id>-<version>.meloplugin` into `out` (default: the folder's parent... or cwd); returns its path. */
export function pack(dir: string, out = process.cwd()): string {
  const root = resolve(dir);
  const loaded = loadPluginDir(root);
  if (loaded.error || !loaded.manifest) throw new Error(loaded.error ?? "manifest.json missing");
  const m = loaded.manifest;
  if (!isSemver(m.version)) throw new Error(`version must look like 0.2.0, not ${m.version}`);
  if (!m.author) throw new Error("manifest.json needs an author");
  const files: Array<[string, Buffer]> = [];
  let total = 0;
  const walk = (d: string, depth: number) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (depth === 0 && SKIP.has(e.name)) continue;
      if (e.name.endsWith(".meloplugin")) continue;
      const abs = join(d, e.name), rel = relative(root, abs).split(sep).join("/");
      if (lstatSync(abs).isSymbolicLink()) throw new Error(`${rel} is a link`);
      if (e.isDirectory()) {
        if (depth + 1 > MAX_DEPTH) throw new Error(`${rel} is more than ${MAX_DEPTH} folders deep`);
        walk(abs, depth + 1);
        continue;
      }
      const data = readFileSync(abs);
      if (data.length > MAX_FILE) throw new Error(`${rel} is over 32 MB`);
      total += data.length;
      if (total > MAX_TOTAL) throw new Error("the files are over 128 MB together");
      files.push([rel, data]);
    }
  };
  walk(root, 0);
  if (files.length + 1 > MAX_ENTRIES) throw new Error(`more than ${MAX_ENTRIES} files`);
  const sums = { format: 1, id: m.id, version: m.version,
                 files: Object.fromEntries(files.map(([n, d]) => [n, createHash("sha256").update(d).digest("hex")])) };
  files.push(["META-INF/checksums.json", Buffer.from(JSON.stringify(sums, null, 2))]);
  const file = join(out, `${m.id}-${m.version}.meloplugin`);
  writeFileSync(file, zip(files));
  return file;
}

