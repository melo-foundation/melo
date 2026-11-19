// A read-only LevelDB reader, enough to pull a browser's Session Storage and
// Local Storage out of a copied `leveldb` folder. It parses the write-ahead
// log (.log) and the sorted tables (.ldb/.sst), never writes, and never needs
// the live DB — the folder is copied first.
//
// Why the .log matters: while a Chromium browser runs, its newest writes sit
// in the .log, not the .ldb tables, so a reader that skips the log returns
// stale values. Every entry carries its LevelDB sequence number; a higher
// sequence is newer, across files, which is how newest-wins is decided.
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

export interface LevelEntry {
  key: Buffer;          // the LevelDB user key (Chromium's own key bytes)
  value: Buffer | null; // null = a deletion tombstone
  seq: number;          // global sequence; higher is newer
}

// --- varints (LevelDB uses LEB128) ---
function varint(buf: Buffer, at: number): { value: number; next: number } {
  let result = 0, shift = 0, i = at;
  for (; i < buf.length; i++) {
    const b = buf[i];
    result += (b & 0x7f) * 2 ** shift;   // * not << : stays exact past 31 bits
    shift += 7;
    if ((b & 0x80) === 0) { i++; break; }
  }
  return { value: result, next: i };
}

// --- the write-ahead log ---
const LOG_BLOCK = 32768;
const HEADER = 7;                 // crc(4) + length(2) + type(1)
// record types
const FULL = 1, FIRST = 2, MIDDLE = 3, LAST = 4;

/** Reassembled log records (each a write batch), in file order. */
function logRecords(buf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let frag: Buffer[] = [];
  for (let block = 0; block < buf.length; block += LOG_BLOCK) {
    const end = Math.min(block + LOG_BLOCK, buf.length);
    let p = block;
    while (p + HEADER <= end) {
      const len = buf.readUInt16LE(p + 4);
      const type = buf[p + 6];
      const dataAt = p + HEADER;
      if (type === 0 && len === 0) break;          // zero padding to block end
      if (dataAt + len > end) break;               // truncated: next block
      const data = buf.subarray(dataAt, dataAt + len);
      if (type === FULL) { out.push(Buffer.from(data)); }
      else if (type === FIRST) { frag = [Buffer.from(data)]; }
      else if (type === MIDDLE) { frag.push(Buffer.from(data)); }
      else if (type === LAST) { frag.push(Buffer.from(data)); out.push(Buffer.concat(frag)); frag = []; }
      p = dataAt + len;
    }
  }
  return out;
}

/** A batch: seq(8 LE) + count(4 LE), then count records of
 *  tag(1) + key(varint len + bytes) [+ value(varint len + bytes) when a put]. */
function batchEntries(batch: Buffer): LevelEntry[] {
  if (batch.length < 12) return [];
  const seq = Number(batch.readBigUInt64LE(0));
  const count = batch.readUInt32LE(8);
  const out: LevelEntry[] = [];
  let p = 12;
  for (let i = 0; i < count && p < batch.length; i++) {
    const tag = batch[p++];
    const kl = varint(batch, p); p = kl.next;
    const key = batch.subarray(p, p + kl.value); p += kl.value;
    if (tag === 1) {               // put
      const vl = varint(batch, p); p = vl.next;
      const value = batch.subarray(p, p + vl.value); p += vl.value;
      out.push({ key: Buffer.from(key), value: Buffer.from(value), seq: seq + i });
    } else {                       // delete
      out.push({ key: Buffer.from(key), value: null, seq: seq + i });
    }
  }
  return out;
}

function readLog(buf: Buffer): LevelEntry[] {
  return logRecords(buf).flatMap(batchEntries);
}

// --- the sorted tables (.ldb / .sst) ---
const TABLE_MAGIC_LO = 0x8b80fb57, TABLE_MAGIC_HI = 0xdb477524;   // 0xdb4775248b80fb57

function blockHandle(buf: Buffer, at: number): { offset: number; size: number; next: number } {
  const o = varint(buf, at); const s = varint(buf, o.next);
  return { offset: o.value, size: s.value, next: s.next };
}

// Snappy block decompression (the only block compression Chromium's LevelDB
// writes, and Firefox's localStorage data.sqlite). Format: varint uncompressed
// length, then literal/copy elements.
export function snappy(buf: Buffer): Buffer {
  const head = varint(buf, 0);
  const out = Buffer.allocUnsafe(head.value);
  let p = head.next, o = 0;
  while (p < buf.length) {
    const tag = buf[p];
    if ((tag & 3) === 0) {                 // literal
      let len = (tag >> 2) + 1; p++;
      if (len > 60) {
        const extra = len - 60;
        len = 0;
        for (let i = 0; i < extra; i++) len += buf[p + i] * 2 ** (8 * i);
        len += 1; p += extra;
      }
      buf.copy(out, o, p, p + len); o += len; p += len;
    } else {
      let len: number, offset: number;
      if ((tag & 3) === 1) { len = ((tag >> 2) & 7) + 4; offset = ((tag >> 5) << 8) | buf[p + 1]; p += 2; }
      else if ((tag & 3) === 2) { len = (tag >> 2) + 1; offset = buf.readUInt16LE(p + 1); p += 3; }
      else { len = (tag >> 2) + 1; offset = buf.readUInt32LE(p + 1); p += 5; }
      for (let i = 0; i < len; i++) { out[o] = out[o - offset]; o++; }
    }
  }
  return out;
}

/** The raw bytes of a block, snappy-decompressed when its trailer says so.
 *  The trailer is 1 compression byte + 4 crc bytes; the crc is not checked,
 *  the folder is a copy melo made this instant. */
function blockData(buf: Buffer, h: { offset: number; size: number }): Buffer {
  const raw = buf.subarray(h.offset, h.offset + h.size);
  const kind = buf[h.offset + h.size];       // compression type
  return kind === 1 ? snappy(raw) : Buffer.from(raw);
}

/** Entries of one data/index block (prefix-compressed keys + restart array). */
function blockEntries(block: Buffer): { key: Buffer; value: Buffer }[] {
  if (block.length < 4) return [];
  const numRestarts = block.readUInt32LE(block.length - 4);
  const restartStart = block.length - 4 - numRestarts * 4;
  const out: { key: Buffer; value: Buffer }[] = [];
  let p = 0, prev = Buffer.alloc(0);
  while (p < restartStart) {
    const sh = varint(block, p); p = sh.next;
    const nsh = varint(block, p); p = nsh.next;
    const vl = varint(block, p); p = vl.next;
    const key = Buffer.concat([prev.subarray(0, sh.value), block.subarray(p, p + nsh.value)]);
    p += nsh.value;
    const value = Buffer.from(block.subarray(p, p + vl.value)); p += vl.value;
    out.push({ key, value });
    prev = key;
  }
  return out;
}

// An internal key is the user key + an 8-byte trailer (seq<<8 | type), little
// endian: the low byte is the type (1 = value, 0 = deletion), the next 7 the
// sequence.
function splitInternal(internal: Buffer): { key: Buffer; seq: number; type: number } {
  const n = internal.length;
  const type = internal[n - 8];
  let seq = 0;
  for (let i = 1; i < 8; i++) seq += internal[n - 8 + i] * 2 ** (8 * (i - 1));
  return { key: internal.subarray(0, n - 8), seq, type };
}

function readTable(buf: Buffer): LevelEntry[] {
  if (buf.length < 48) return [];
  const footer = buf.length - 48;
  if (buf.readUInt32LE(buf.length - 8) !== TABLE_MAGIC_LO
      || buf.readUInt32LE(buf.length - 4) !== TABLE_MAGIC_HI) return [];
  const metaindex = blockHandle(buf, footer);        // skipped
  const index = blockHandle(buf, metaindex.next);
  const out: LevelEntry[] = [];
  for (const e of blockEntries(blockData(buf, index))) {
    const dh = blockHandle(e.value, 0);
    for (const kv of blockEntries(blockData(buf, dh))) {
      const { key, seq, type } = splitInternal(kv.key);
      out.push({ key: Buffer.from(key), value: type === 1 ? kv.value : null, seq });
    }
  }
  return out;
}

/** Every entry in a copied leveldb folder, logs and tables alike. A damaged
 *  file is skipped, not thrown: a half-written .log is normal in a live copy. */
export function readLevelDB(dir: string): LevelEntry[] {
  let files: string[] = [];
  try { files = readdirSync(dir); } catch { return []; }
  const out: LevelEntry[] = [];
  for (const f of files) {
    try {
      if (f.endsWith(".log")) out.push(...readLog(readFileSync(join(dir, f))));
      else if (f.endsWith(".ldb") || f.endsWith(".sst")) out.push(...readTable(readFileSync(join(dir, f))));
    } catch { /* skip a file that will not parse */ }
  }
  return out;
}

/** The live value per key: newest sequence wins, a deletion erases the key. */
export function collapse(entries: LevelEntry[]): Map<string, { value: Buffer; seq: number }> {
  const best = new Map<string, { value: Buffer | null; seq: number }>();
  for (const e of entries) {
    const k = e.key.toString("latin1");
    const cur = best.get(k);
    if (!cur || e.seq >= cur.seq) best.set(k, { value: e.value, seq: e.seq });
  }
  const live = new Map<string, { value: Buffer; seq: number }>();
  for (const [k, v] of best) if (v.value !== null) live.set(k, { value: v.value, seq: v.seq });
  return live;
}
