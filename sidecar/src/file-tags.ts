import { execFile } from "node:child_process";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, join, dirname, basename } from "node:path";
import { getEnv } from "./env";
import type { TrackMetadata } from "./metadata-heuristic";
import { normalizeIdentity, normalizeQuality, trustedHow, type Quality, type StoredKey } from "./songs/model";
import { codecFamily } from "./songs/quality";
import { trackChild } from "./ytdlp-proc";
import { lowerPriority } from "./low-priority";
import { renameReplacing } from "./atomic";
import { isSharedDownload } from "./shared-downloads";

function ffmpegBin(): string {
  if (process.env.MELO_FFMPEG) return process.env.MELO_FFMPEG;
  try { return getEnv().ffmpegPath || "ffmpeg"; } catch { return "ffmpeg"; }
}

interface Run { code: number; stdout: Buffer; stderr: string; failure?: string }
interface RunOptions { timeout?: number; maxBuffer?: number; low?: boolean; signal?: AbortSignal }

function failureOf(err: any): string | undefined {
  if (!err) return undefined;
  if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "wrote more than the limit";
  if (err.name === "AbortError") return "stopped";
  if (typeof err.code === "string") return `could not start: ${err.code}`;
  if (err.killed) return "timed out";
  if (err.signal) return `stopped by ${err.signal}`;
  return undefined;
}

const execRun = (bin: string, args: string[], o: RunOptions): Promise<Run> => new Promise((ok) => {
  const child = execFile(bin, args, { encoding: "buffer", timeout: o.timeout ?? 120000, maxBuffer: o.maxBuffer ?? 64 << 20,
                                      windowsHide: true, signal: o.signal }, (err, stdout, stderr) => {
    const failure = failureOf(err);
    ok({ code: err ? (typeof (err as any).code === "number" ? (err as any).code | 0 : 1) : 0,
         stdout: stdout as Buffer, stderr: String(stderr ?? ""), ...(failure ? { failure } : {}) });
  });
  if (o.low && child.pid) {
    trackChild(child);
    lowerPriority(child.pid);
  }
});
export const __execRunForTest = execRun;

let ionicePath: string | null | undefined;
function ionice(): string | null {
  if (ionicePath === undefined)
    ionicePath = ["/usr/bin/ionice", "/bin/ionice", "/usr/local/bin/ionice"].find((p) => existsSync(p)) ?? null;
  return ionicePath;
}

export function lowPriorityCommand(bin: string, args: string[], platform: string, ionicePath: string | null): [string, string[]] {
  return platform === "linux" && ionicePath ? [ionicePath, ["-t", "-c3", bin, ...args]] : [bin, args];
}

const IONICE_REFUSED = /^ionice: (?:invalid|unrecognized) option/m;
const ioniceRefused = new Set<string>();

export async function runLowPriority(bin: string, args: string[], o: RunOptions, ionicePath: string | null,
                                     platform = process.platform): Promise<Run> {
  const usable = ionicePath && !ioniceRefused.has(ionicePath) ? ionicePath : null;
  const [cmd, argv] = lowPriorityCommand(bin, args, platform, usable);
  const r = await execRun(cmd, argv, o);
  if (cmd === bin || r.code === 0 || !IONICE_REFUSED.test(r.stderr)) return r;
  ioniceRefused.add(cmd);
  console.error(`[file-tags] ${cmd} refuses -t: ffmpeg runs without it`);
  return execRun(bin, args, o);
}

const execFfmpeg = (args: string[], o: RunOptions = {}): Promise<Run> => {
  const full = ["-hide_banner", "-nostdin", ...args];
  return o.low ? runLowPriority(ffmpegBin(), full, o, ionice()) : execRun(ffmpegBin(), full, o);
};
let runFfmpeg: (args: string[], o?: RunOptions) => Promise<Run> = execFfmpeg;
export function __setFfmpegForTest(fn: ((args: string[]) => Promise<Run>) | null): void { runFfmpeg = fn ?? execFfmpeg; }

export function ffmetaEscape(v: string): string {
  return v.replace(/[=;#\\\n]/g, (c) => "\\" + c);
}

export function pictureMime(img: Buffer): string | null {
  if (img.length > 3 && img[0] === 0xff && img[1] === 0xd8 && img[2] === 0xff) return "image/jpeg";
  if (img.length > 8 && img.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

export function pictureBlock(img: Buffer, mime: string): Buffer {
  const m = Buffer.from(mime, "ascii");
  const head = Buffer.alloc(8 + m.length + 4 + 20);
  let o = 0;
  head.writeUInt32BE(3, o); o += 4;
  head.writeUInt32BE(m.length, o); o += 4; m.copy(head, o); o += m.length;
  head.writeUInt32BE(0, o); o += 4;
  for (let i = 0; i < 4; i++) { head.writeUInt32BE(0, o); o += 4; }
  head.writeUInt32BE(img.length, o);
  return Buffer.concat([head, img]);
}

export interface FileTags {
  title?: string; artist?: string; album?: string; year?: number; genre?: string;
  albumArtist?: string; track?: number; disc?: number; isrc?: string; mbid?: string;
}

export function fileTagsOf(track: { title: string; channel: string; metadata?: TrackMetadata }, keys: StoredKey[] = []): FileTags {
  const m = track.metadata || {};
  const key = (kind: StoredKey["kind"]) => keys.find((k) => k.kind === kind && trustedHow(k.how))?.value;
  const isrc = key("isrc"), mbid = key("mbid");
  return { title: m.cleanTitle || track.title, artist: m.artist || track.channel, album: m.album, year: m.year, genre: m.genre,
           ...(m.albumArtist ? { albumArtist: m.albumArtist } : {}), ...(m.trackNumber ? { track: m.trackNumber } : {}),
           ...(m.discNumber ? { disc: m.discNumber } : {}), ...(isrc ? { isrc } : {}), ...(mbid ? { mbid } : {}) };
}

export function ffmetadata(tags: FileTags, picture?: { img: Buffer; mime: string }): string {
  const lines = [";FFMETADATA1"];
  const put = (k: string, v: unknown) => { if (v !== undefined && v !== null && String(v) !== "") lines.push(`${k}=${ffmetaEscape(String(v))}`); };
  put("title", tags.title); put("artist", tags.artist); put("album", tags.album);
  if (tags.album) put("album_artist", tags.albumArtist || tags.artist);
  put("date", tags.year); put("genre", tags.genre);
  put("track", tags.track); put("disc", tags.disc); put("isrc", tags.isrc); put("musicbrainz_trackid", tags.mbid);
  if (picture) put("METADATA_BLOCK_PICTURE", pictureBlock(picture.img, picture.mime).toString("base64"));
  return lines.join("\n") + "\n";
}

export function taggedName(fileName: string): string | null {
  const ext = extname(fileName).toLowerCase();
  if (ext === ".webm" || ext === ".opus") return fileName.slice(0, -ext.length) + ".opus";
  if (ext === ".m4a" || ext === ".mp3" || ext === ".flac") return fileName;
  return null;
}

/**
 * Writes tags and cover into a downloaded file by stream copy, never
 * re-encoding: WebM goes to .opus with the cover as METADATA_BLOCK_PICTURE,
 * m4a gets MP4 atoms and a covr picture, mp3 ID3v2.3 and an APIC front cover, FLAC Vorbis comments over its own and
 * a front-cover PICTURE block. Returns the new file's path, or null when the file was left as it was.
 */
export async function writeFileTags(file: string, tags: FileTags, cover?: string): Promise<string | null> {
  if (isSharedDownload(file)) return null;
  return (cover ? await writeOnce(file, tags, cover) : null) ?? writeOnce(file, tags);
}

async function writeOnce(file: string, tags: FileTags, cover?: string): Promise<string | null> {
  const target = taggedName(basename(file));
  if (!target || !existsSync(file)) return null;
  const out = join(dirname(file), target);
  const tmp = out + ".tagging";
  const metaFile = out + ".ffmeta";
  let img: Buffer | null = null;
  try { img = cover && existsSync(cover) ? readFileSync(cover) : null; } catch { img = null; }
  const mime = img ? pictureMime(img) : null;
  const opus = target.endsWith(".opus");
  const mp3 = target.toLowerCase().endsWith(".mp3");
  if (target.toLowerCase().endsWith(".flac")) return writeFlac(file, out, tmp, tags, img && mime ? cover! : undefined);
  writeFileSync(metaFile, ffmetadata(tags, opus && img && mime ? { img, mime } : undefined));
  const args = ["-v", "error", "-y", "-i", file, "-f", "ffmetadata", "-i", metaFile];
  if (!opus && img && mime) args.push("-i", cover!);
  args.push("-map", "0:a:0");
  if (!opus && img && mime) args.push("-map", "2:0", "-disposition:v:0", "attached_pic");
  if (mp3 && img && mime) args.push("-metadata:s:v:0", "comment=Cover (front)");
  args.push("-map_metadata", "1");
  if (opus) args.push("-map_metadata:s:a:0", "1:g");
  args.push("-c", "copy", ...(mp3 ? ["-id3v2_version", "3", "-f", "mp3"] : ["-f", opus ? "opus" : "ipod"]), tmp);
  try {
    const r = await runFfmpeg(args);
    if (r.code !== 0 || !existsSync(tmp)) {
      console.log(`[tags] ${basename(file)}: ffmpeg failed: ${r.stderr.trim().split("\n").slice(-2).join(" ")}`);
      try { unlinkSync(tmp); } catch { }
      return null;
    }
    try { flushFile(tmp); renameReplacing(tmp, out); }
    catch (e) {
      console.log(`[tags] ${basename(out)}: ${String(e).split("\n")[0]}`);
      try { unlinkSync(tmp); } catch { }
      return null;
    }
    if (out !== file) { try { unlinkSync(file); } catch { } }
    return out;
  } finally {
    try { unlinkSync(metaFile); } catch { }
  }
}

function flushFile(path: string): void {
  const fd = openSync(path, "r+");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

async function audioMd5(file: string): Promise<string | null> {
  const r = await runFfmpeg(["-v", "error", "-i", file, "-map", "0:a:0", "-c:a", "pcm_s32le", "-f", "md5", "-"]);
  const md5 = /^MD5=([0-9a-f]{32})\s*$/.exec(r.stdout.toString("utf8"))?.[1];
  return r.code === 0 && !r.failure && !r.stderr.trim() && md5 ? md5 : null;
}

async function writeFlac(file: string, out: string, tmp: string, tags: FileTags, cover?: string): Promise<string | null> {
  const own = parseFfmetadata((await runFfmpeg(["-v", "error", "-i", file, "-f", "ffmetadata", "-"])).stdout.toString("utf8"));
  const set: string[] = [];
  const put = (k: string, v: unknown) => { if (v !== undefined && v !== null && String(v) !== "") set.push("-metadata", `${k}=${v}`); };
  put("title", tags.title); put("artist", tags.artist); put("album", tags.album); put("genre", tags.genre);
  put("album_artist", tags.albumArtist); put("track", tags.track); put("disc", tags.disc);
  put("isrc", tags.isrc); put("musicbrainz_trackid", tags.mbid);
  if (tags.year && parseInt(own.date ?? "", 10) !== tags.year) put("date", tags.year);
  const args = ["-v", "error", "-y", "-i", file, ...(cover ? ["-i", cover] : []), "-map", "0:a:0",
                ...(cover ? ["-map", "1:0", "-disposition:v:0", "attached_pic", "-metadata:s:v:0", "comment=Cover (front)"]
                      : ["-map", "0:v?"]),
                "-map_metadata", "0", ...set, "-c", "copy", "-f", "flac", tmp];
  return await replaceChecked(file, out, tmp, await runFfmpeg(args)) ? out : null;
}

export type FileTagEdits = { [K in keyof FileTags]?: FileTags[K] | null };

const EDITABLE: Record<string, { format: string; stream: boolean; args?: string[] }> = {
  ".flac": { format: "flac", stream: false }, ".m4a": { format: "ipod", stream: false }, ".opus": { format: "opus", stream: true },
  ".mp3": { format: "mp3", stream: false, args: ["-id3v2_version", "3"] },
};

export const editsTags = (fileName: string): boolean => Object.hasOwn(EDITABLE, extname(fileName).toLowerCase());

const TAG_KEYS: Record<keyof FileTags, string> = { title: "title", artist: "artist", album: "album", year: "date", genre: "genre",
  albumArtist: "album_artist", track: "track", disc: "disc", isrc: "isrc", mbid: "musicbrainz_trackid" };

export async function writeEditedTags(file: string, edits: FileTagEdits): Promise<"written" | "unchanged" | "unsupported" | "failed"> {
  if (isSharedDownload(file)) return "unchanged";
  const kind = EDITABLE[extname(file).toLowerCase()];
  if (!kind) return "unsupported";
  if (!existsSync(file)) return "failed";
  const read = await runFfmpeg(["-v", "error", "-i", file, ...(kind.stream ? ["-map_metadata", "0:s:a:0"] : []), "-f", "ffmetadata", "-"]);
  if (read.code !== 0) return "failed";
  const own = parseFfmetadata(read.stdout.toString("utf8"));
  const set: string[] = [];
  for (const [field, value] of Object.entries(edits) as Array<[keyof FileTags, string | number | null | undefined]>) {
    const key = TAG_KEYS[field], was = own[key];
    if (!key || value === undefined) continue;
    const same = value === null ? was === undefined : field === "year" ? parseInt(was ?? "", 10) === value : was === String(value);
    if (!same) set.push(kind.stream ? "-metadata:s:a:0" : "-metadata", `${key}=${value ?? ""}`);
  }
  if (!set.length) return "unchanged";
  const tmp = file + ".tagging";
  const args = ["-v", "error", "-y", "-i", file, "-map", "0:a:0", "-map", "0:v?", "-map_metadata", "0",
                ...(kind.stream ? ["-map_metadata:s:a:0", "0:s:a:0"] : []), ...set, "-c", "copy", ...(kind.args ?? []), "-f", kind.format, tmp];
  return await replaceChecked(file, file, tmp, await runFfmpeg(args)) ? "written" : "failed";
}

async function replaceChecked(file: string, out: string, tmp: string, r: Run): Promise<boolean> {
  const drop = (why: string) => {
    console.log(`[tags] ${basename(file)}: ${why}`);
    try { unlinkSync(tmp); } catch { }
    return false;
  };
  if (r.code !== 0 || !existsSync(tmp)) return drop(`ffmpeg failed: ${r.stderr.trim().split("\n").slice(-2).join(" ")}`);
  const was = await audioMd5(file), now = await audioMd5(tmp);
  if (!now || now !== was) return drop(now ? "the rewritten audio differs; left as it was" : "the rewritten file does not decode; left as it was");
  try { flushFile(tmp); renameReplacing(tmp, out); }
  catch (e) { return drop(String(e).split("\n")[0]); }
  return true;
}

export function parseFfmetadata(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let section = "";
  for (const raw of text.split(/(?<!\\)\n/)) {
    const line = raw.replace(/\\\n/g, "\n");
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    if (/^\[.*\]$/.test(line)) { section = line; continue; }
    if (section) continue;
    const i = line.search(/(?<!\\)=/);
    if (i <= 0) continue;
    const unescape = (s: string) => s.replace(/\\(.)/g, "$1");
    out[unescape(line.slice(0, i)).toLowerCase()] = unescape(line.slice(i + 1));
  }
  return out;
}

export interface ReadTags extends FileTags {
  duration?: number; cover?: { img: Buffer; ext: string }; isrc?: string; mbid?: string;
  track?: number; disc?: number; albumArtist?: string;
  sort?: { title?: string; artist?: string; album?: string };
}

export async function readFileTags(file: string): Promise<ReadTags> {
  const global = await runFfmpeg(["-i", file, "-f", "ffmetadata", "-"]);
  const stream = await runFfmpeg(["-v", "error", "-i", file, "-map_metadata", "0:s:a:0", "-f", "ffmetadata", "-"]);
  const t = { ...parseFfmetadata(stream.stdout.toString("utf8")), ...parseFfmetadata(global.stdout.toString("utf8")) };
  const pick = (...keys: string[]) => keys.map((k) => t[k]).find((v) => v && v.trim())?.trim();
  const out: ReadTags = {};
  const title = pick("title"), artist = pick("artist", "album_artist"), album = pick("album"), genre = pick("genre");
  if (title) out.title = title;
  if (artist) out.artist = artist;
  if (album) out.album = album;
  if (genre) out.genre = genre;
  const year = parseInt(pick("date", "year", "originaldate") || "", 10);
  if (year > 0) out.year = year;
  const place = (key: string) => { const n = parseInt(pick(key) || "", 10); return n > 0 && n < 1000 ? n : undefined; };
  const track = place("track"), disc = place("disc"), albumArtist = pick("album_artist");
  if (track) out.track = track;
  if (disc) out.disc = disc;
  if (albumArtist) out.albumArtist = albumArtist;
  const sort = { title: pick("titlesort", "title-sort", "sort_name"), artist: pick("artistsort", "artist-sort", "sort_artist"),
                 album: pick("albumsort", "album-sort", "sort_album") };
  if (sort.title || sort.artist || sort.album)
    out.sort = Object.fromEntries(Object.entries(sort).filter(([, v]) => v)) as ReadTags["sort"];
  for (const k of normalizeIdentity({ isrc: pick("isrc", "tsrc"), mbid: pick("musicbrainz_trackid", "musicbrainz track id") })?.keys ?? [])
    if (k.kind === "isrc" || k.kind === "mbid") out[k.kind] = k.value;
  const d = global.stderr.match(/Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/);
  if (d) out.duration = Math.round(+d[1] * 3600 + +d[2] * 60 + parseFloat(d[3]));
  const pic = await runFfmpeg(["-v", "error", "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "image2pipe", "-"]);
  const mime = pic.code === 0 ? pictureMime(pic.stdout) : null;
  if (mime) out.cover = { img: pic.stdout, ext: mime === "image/png" ? "png" : "jpg" };
  return out;
}

export interface AlbumPlace { track?: number; disc?: number; albumArtist?: string }

export async function probeAudio(file: string, place?: (p: AlbumPlace) => void, length?: (seconds: number) => void): Promise<Quality | undefined> {
  let r: Run;
  try { r = await runFfmpeg(["-i", file]); } catch { return undefined; }
  place?.(placeTags(r.stderr));
  const d = /^\s*Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/m.exec(r.stderr);
  const seconds = d ? +d[1] * 3600 + +d[2] * 60 + parseFloat(d[3]) : 0;
  if (seconds > 0) length?.(seconds);
  const line = /^\s*Stream #\S+.*?: Audio: (.*)/m.exec(r.stderr)?.[1];
  const codec = line && /^[\w-]+/.exec(line)?.[0];
  if (!line || !codec) return undefined;
  const num = (re: RegExp, text: string) => { const n = Number(re.exec(text)?.[1]); return n > 0 ? n : undefined; };
  const bitrate = num(/(\d+) kb\/s/, line) ?? num(/^\s*Duration:.*?bitrate: (\d+) kb\/s/m, r.stderr);
  const sampleRate = num(/(\d+) Hz/, line);
  const lossless = codecFamily(codec) === "lossless";
  const [layout = "", format = ""] = /\d+ Hz, (.*)/.exec(line)?.[1].split(", ") ?? [];
  const channels = channelCount(layout.replace(/\s*\(.*\)$/, ""));
  const bitDepth = lossless ? num(/\((\d+) bit\)/, format) ?? num(/^[su](\d+)p?\b/, format) : undefined;
  return normalizeQuality({ codec, bitrate, sampleRate, channels, bitDepth, lossless, ...levelTags(r.stderr), estimated: false });
}

export async function probeVideo(file: string): Promise<Quality | null | undefined> {
  let r: Run;
  try { r = await runFfmpeg(["-i", file]); } catch { return undefined; }
  if (r.failure) return undefined;
  const line = [...r.stderr.matchAll(/^\s*Stream #\S+.*?: Video: (.*)/gm)].map((m) => m[1]).find((l) => !l.includes("(attached pic)"));
  const codec = line && /^[\w-]+/.exec(line)?.[0];
  if (!line || !codec) return null;
  const height = Number(/,\s*\d+x(\d+)\b/.exec(line)?.[1]);
  return normalizeQuality({ codec, height, estimated: false });
}

const LAYOUT_CHANNELS: Record<string, number> = {
  mono: 1, stereo: 2, downmix: 2, quad: 4, hexagonal: 6, octagonal: 8, cube: 8, hexadecagonal: 16,
};

function channelCount(layout: string): number | undefined {
  if (/^\d+(\.\d+){1,2}$/.test(layout)) return layout.split(".").reduce((n, d) => n + Number(d), 0);
  const n = LAYOUT_CHANNELS[layout] ?? Number(/^(\d+) channels$/.exec(layout)?.[1]);
  return n > 0 ? n : undefined;
}

function placeTags(stderr: string): AlbumPlace {
  const tag = (keys: string) => new RegExp(`^\\s*(?:${keys})\\s*: *(.*?)\\s*$`, "im").exec(stderr)?.[1];
  const number = (keys: string) => { const n = parseInt(tag(keys) || "", 10); return n > 0 && n < 1000 ? n : undefined; };
  const out: AlbumPlace = {};
  const track = number("track|tracknumber"), disc = number("disc|discnumber"), artist = tag("album_artist|albumartist|album artist");
  if (track) out.track = track;
  if (disc) out.disc = disc;
  if (artist) out.albumArtist = artist;
  return out;
}

function levelTags(stderr: string): Partial<Quality> {
  const tag = (key: string, value: string) =>
    new RegExp(`^\\s*${key}\\s*: *(${value})(?: ?dB)?\\s*$`, "im").exec(stderr)?.[1];
  const decimal = "[-+]?\\d+(?:\\.\\d+)?";
  const gain = (key: string): number | undefined => {
    const rg = tag(`REPLAYGAIN_${key}_GAIN`, decimal);
    if (rg !== undefined) return -18 - Number(rg);
    const r128 = tag(`R128_${key}_GAIN`, "[-+]?\\d+");
    return r128 !== undefined ? -23 - Number(r128) / 256 : undefined;
  };
  const peak = (key: string) => { const p = tag(`REPLAYGAIN_${key}_PEAK`, decimal); return p !== undefined ? Number(p) : undefined; };
  return { loudness: gain("TRACK"), peak: peak("TRACK"), albumLoudness: gain("ALBUM"), albumPeak: peak("ALBUM") };
}

export class LoudnessUnavailable extends Error {}

const MEASURE_TIMEOUT_MS = 600_000;
const NO_MEASURE = /No such filter: 'ebur128'|Requested output format 'null' is not known/;
const INPUT_FAULT = /Invalid data found when processing input|matches no streams|does not contain any stream/;
const GATE_LUFS = -70;

export async function measureLoudness(file: string, signal?: AbortSignal, window?: { from: number; to: number }, o: { low?: boolean } = {}):
    Promise<{ loudness: number; peak: number; until?: number } | undefined> {
  const meter = "ebur128=peak=sample:dualmono=true:framelog=quiet";
  const r = await runFfmpeg(["-nostats", "-progress", "pipe:2", "-i", file, "-map", "0:a:0",
                             "-filter:a", window ? `atrim=${window.from}:${window.to},${meter}` : meter,
                             "-c:a", "pcm_f32le", "-f", "null", "-"], { timeout: MEASURE_TIMEOUT_MS, low: o.low !== false, signal });
  if (r.failure) throw new Error(`ffmpeg ${r.failure}`);
  if (NO_MEASURE.test(r.stderr)) throw new LoudnessUnavailable(NO_MEASURE.exec(r.stderr)![0]);
  const value = (section: string, unit: string) => {
    const m = new RegExp(`^\\s*${section}:\\s*\\n\\s*\\w+:\\s*(-?\\d+(?:\\.\\d+)?) ${unit}\\s*$`, "m").exec(r.stderr);
    return m ? Number(m[1]) : undefined;
  };
  const loudness = value("Integrated loudness", "LUFS");
  const peakDb = value("Sample peak", "dBFS");
  const reached = [...r.stderr.matchAll(/^out_time_us=(\d+)\s*$/gm)].at(-1)?.[1];
  if (r.code === 0 && loudness !== undefined && loudness > GATE_LUFS && peakDb !== undefined)
    return { loudness, peak: 10 ** (peakDb / 20), ...(reached !== undefined ? { until: Number(reached) / 1e6 } : {}) };
  if (r.code === 0 || INPUT_FAULT.test(r.stderr)) return undefined;
  throw new Error(`ffmpeg exited with ${r.code}`);
}
