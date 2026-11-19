// Builders for the browser-storage tests: they write byte-faithful Firefox and
// Chromium store files from known values, so the tests read real formats with
// no real user data. Imported only by browser-storage.test.ts; never bundled.
import { DatabaseSync } from "node:sqlite";

// ---- Firefox mozLz4 (magic + u32 LE size + an all-literals LZ4 block) ----
export function mozLz4(text: string): Buffer {
  const data = Buffer.from(text, "utf-8");
  const head = Buffer.alloc(12);
  Buffer.from("mozLz40\0", "latin1").copy(head, 0);
  head.writeUInt32LE(data.length, 8);
  const token: number[] = [(data.length >= 15 ? 15 : data.length) << 4];
  if (data.length >= 15) { let r = data.length - 15; while (r >= 255) { token.push(255); r -= 255; } token.push(r); }
  return Buffer.concat([head, Buffer.from(token), data]);
}

/** A session-restore JSON holding one origin's sessionStorage key=value. */
export function sessionRestoreJson(origin: string, key: string, value: string): string {
  return JSON.stringify({ windows: [{ tabs: [{ entries: [{ url: origin + "/" }], storage: { [origin]: { [key]: value } } }] }] });
}

// ---- Firefox localStorage data.sqlite ----
/** conversionType 1 = UTF-8, else UTF-16-LE; compressionType left 0. */
export function writeFirefoxLocalStorage(path: string, key: string, value: string, conversionType = 1): void {
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE data (key TEXT PRIMARY KEY, utf16_length INTEGER, conversion_type INTEGER, compression_type INTEGER, last_access_time INTEGER DEFAULT 0, value BLOB)");
  const bytes = conversionType === 1 ? Buffer.from(value, "utf-8") : Buffer.from(value, "utf-16le");
  db.prepare("INSERT INTO data (key, utf16_length, conversion_type, compression_type, last_access_time, value) VALUES (?,?,?,?,?,?)")
    .run(key, value.length, conversionType, 0, 0, bytes);
  db.close();
}

// ---- Chromium LevelDB ----
export interface Kv { key: Buffer; value: Buffer | null; seq: number }

function putVarint(n: number): Buffer {
  const b: number[] = [];
  while (n >= 0x80) { b.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  b.push(n);
  return Buffer.from(b);
}

/** A .log file: one write batch (seq = the smallest entry seq), one FULL record. */
export function leveldbLog(entries: Kv[]): Buffer {
  const seq = Math.min(...entries.map((e) => e.seq));
  const head = Buffer.alloc(12);
  head.writeBigUInt64LE(BigInt(seq), 0);
  head.writeUInt32LE(entries.length, 8);
  const parts: Buffer[] = [head];
  // batch entries are numbered seq, seq+1, …; order them so each lands on its seq
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (e.value === null) parts.push(Buffer.from([0]), putVarint(e.key.length), e.key);
    else parts.push(Buffer.from([1]), putVarint(e.key.length), e.key, putVarint(e.value.length), e.value);
  }
  const batch = Buffer.concat(parts);
  const header = Buffer.alloc(7);
  header.writeUInt16LE(batch.length, 4);
  header[6] = 1;                 // FULL
  return Buffer.concat([header, batch]);
}

function internalKey(key: Buffer, seq: number, type: number): Buffer {
  const t = Buffer.alloc(8);
  t[0] = type;
  let s = seq;
  for (let i = 1; i < 8; i++) { t[i] = s & 0xff; s = Math.floor(s / 256); }
  return Buffer.concat([key, t]);
}
function block(entries: { ikey: Buffer; value: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) parts.push(putVarint(0), putVarint(e.ikey.length), putVarint(e.value.length), e.ikey, e.value);
  const tail = Buffer.alloc(8);
  tail.writeUInt32LE(0, 0);      // one restart at offset 0
  tail.writeUInt32LE(1, 4);
  return Buffer.concat([...parts, tail]);
}
const onDisk = (b: Buffer): Buffer => Buffer.concat([b, Buffer.from([0, 0, 0, 0, 0])]);  // compression 0 + crc 0
const handle = (offset: number, size: number): Buffer => Buffer.concat([putVarint(offset), putVarint(size)]);

/** A .ldb table with the given live entries, uncompressed blocks. */
export function leveldbTable(entries: Kv[]): Buffer {
  const ik = entries.map((e) => ({ ikey: internalKey(e.key, e.seq, e.value === null ? 0 : 1), value: e.value ?? Buffer.alloc(0) }))
    .sort((a, b) => Buffer.compare(a.ikey, b.ikey));
  const data = block(ik), dataOnDisk = onDisk(data);
  const empty = Buffer.alloc(4);                          // metaindex: num_restarts 0
  const metaOnDisk = onDisk(empty);
  const metaOff = dataOnDisk.length;
  const index = block([{ ikey: ik[ik.length - 1].ikey, value: handle(0, data.length) }]);
  const indexOnDisk = onDisk(index);
  const indexOff = metaOff + metaOnDisk.length;
  const footer = Buffer.alloc(48);
  Buffer.concat([handle(metaOff, empty.length), handle(indexOff, index.length)]).copy(footer, 0);
  footer.writeUInt32LE(0x8b80fb57, 40);
  footer.writeUInt32LE(0xdb477524, 44);
  return Buffer.concat([dataOnDisk, metaOnDisk, indexOnDisk, footer]);
}

// ---- Chromium key/value encodings ----
function chromeString(s: string, latin1 = true): Buffer {
  return latin1 ? Buffer.concat([Buffer.from([1]), Buffer.from(s, "latin1")])
                : Buffer.concat([Buffer.from([0]), Buffer.from(s, "utf16le")]);
}
export function chromeLocal(origin: string, key: string, value: string, seq: number): Kv {
  return { key: Buffer.concat([Buffer.from("_" + origin, "latin1"), Buffer.from([0]), chromeString(key)]),
           value: chromeString(value), seq };
}
export const CHROME_GUID = "11111111-2222-3333-4444-555555555555";   // a 36-char session guid
// Each open tab is its own namespace (its own 36-char GUID); pass `guid` to
// stand up a second tab on the same origin.
export function chromeSessionNamespace(origin: string, mapId: string, seq: number, guid = CHROME_GUID): Kv {
  return { key: Buffer.from("namespace-" + guid + "-" + origin, "utf8"), value: Buffer.from(mapId, "utf8"), seq };
}
export function chromeSessionMap(mapId: string, key: string, value: string, seq: number): Kv {
  return { key: Buffer.from("map-" + mapId + "-" + key, "utf8"), value: Buffer.from(value, "utf-16le"), seq };
}
