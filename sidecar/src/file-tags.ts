// Tags inside audio files, through ffmpeg: a download carries melo's tags and
// cover (WebM's Opus moved into .opus by stream copy, m4a as MP4 atoms), and an
// imported file's own tags and cover are read.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, join, dirname, basename } from "node:path";
import { getEnv } from "./env";
import type { TrackMetadata } from "./metadata-heuristic";

// MELO_FFMPEG: another build, for a test run against a melo whose own ffmpeg predates these muxers
function ffmpegBin(): string {
  if (process.env.MELO_FFMPEG) return process.env.MELO_FFMPEG;
  try { return getEnv().ffmpegPath || "ffmpeg"; } catch { return "ffmpeg"; }
}

interface Run { code: number; stdout: Buffer; stderr: string }
let runFfmpeg = (args: string[]): Promise<Run> => new Promise((ok) => {
  execFile(ffmpegBin(), ["-hide_banner", "-nostdin", ...args],
           { encoding: "buffer", timeout: 120000, maxBuffer: 64 << 20, windowsHide: true }, (err, stdout, stderr) => {
    ok({ code: err ? (typeof (err as any).code === "number" ? (err as any).code : 1) : 0,
         stdout: stdout as Buffer, stderr: String(stderr ?? "") });
  });
});
/** @internal test seam for ffmpeg. */
export function __setFfmpegForTest(fn: (args: string[]) => Promise<Run>): void { runFfmpeg = fn; }

// --- writing ---

/** One ffmetadata value: = ; # \ and newlines escaped. */
export function ffmetaEscape(v: string): string {
  return v.replace(/[=;#\\\n]/g, (c) => "\\" + c);
}

/** The picture's MIME type by its first bytes; only JPEG and PNG go into files. */
export function pictureMime(img: Buffer): string | null {
  if (img.length > 3 && img[0] === 0xff && img[1] === 0xd8 && img[2] === 0xff) return "image/jpeg";
  if (img.length > 8 && img.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

/** A FLAC picture block (front cover), as Opus carries it in METADATA_BLOCK_PICTURE. */
export function pictureBlock(img: Buffer, mime: string): Buffer {
  const m = Buffer.from(mime, "ascii");
  const head = Buffer.alloc(8 + m.length + 4 + 20);
  let o = 0;
  head.writeUInt32BE(3, o); o += 4;                 // front cover
  head.writeUInt32BE(m.length, o); o += 4; m.copy(head, o); o += m.length;
  head.writeUInt32BE(0, o); o += 4;                 // no description
  for (let i = 0; i < 4; i++) { head.writeUInt32BE(0, o); o += 4; }   // size and depth unknown
  head.writeUInt32BE(img.length, o);
  return Buffer.concat([head, img]);
}

export interface FileTags { title?: string; artist?: string; album?: string; year?: number; genre?: string }

/** melo's tags for a track, as file tags. */
export function fileTagsOf(track: { title: string; channel: string; metadata?: TrackMetadata }): FileTags {
  const m = track.metadata || {};
  return { title: m.cleanTitle || track.title, artist: m.artist || track.channel, album: m.album, year: m.year, genre: m.genre };
}

export function ffmetadata(tags: FileTags, picture?: { img: Buffer; mime: string }): string {
  const lines = [";FFMETADATA1"];
  const put = (k: string, v: unknown) => { if (v !== undefined && v !== null && String(v) !== "") lines.push(`${k}=${ffmetaEscape(String(v))}`); };
  put("title", tags.title); put("artist", tags.artist); put("album", tags.album);
  if (tags.album) put("album_artist", tags.artist);
  put("date", tags.year); put("genre", tags.genre);
  if (picture) put("METADATA_BLOCK_PICTURE", pictureBlock(picture.img, picture.mime).toString("base64"));
  return lines.join("\n") + "\n";
}

/** The file name a download ends up with: WebM audio becomes .opus; m4a and opus stay; anything else is not tagged. */
export function taggedName(fileName: string): string | null {
  const ext = extname(fileName).toLowerCase();
  if (ext === ".webm" || ext === ".opus") return fileName.slice(0, -ext.length) + ".opus";
  if (ext === ".m4a") return fileName;
  return null;
}

/**
 * Writes tags and cover into a downloaded file by stream copy, never
 * re-encoding: WebM goes to .opus with the cover as METADATA_BLOCK_PICTURE,
 * m4a gets MP4 atoms and a covr picture. Returns the new file's path, or null
 * when the file was left as it was.
 */
export async function writeFileTags(file: string, tags: FileTags, cover?: string): Promise<string | null> {
  // a cover this ffmpeg cannot place (a PNG in m4a, with melo's own build) leaves the tags still written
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
  writeFileSync(metaFile, ffmetadata(tags, opus && img && mime ? { img, mime } : undefined));
  const args = ["-v", "error", "-y", "-i", file, "-f", "ffmetadata", "-i", metaFile];
  if (!opus && img && mime) args.push("-i", cover!);
  args.push("-map", "0:a:0");
  if (!opus && img && mime) args.push("-map", "2:0", "-disposition:v:0", "attached_pic");
  args.push("-map_metadata", "1");
  // Ogg keeps tags on the stream: the old ones would win over the new
  if (opus) args.push("-map_metadata:s:a:0", "1:g");
  args.push("-c", "copy", "-f", opus ? "opus" : "ipod", tmp);
  try {
    const r = await runFfmpeg(args);
    if (r.code !== 0 || !existsSync(tmp)) {
      console.log(`[tags] ${basename(file)}: ffmpeg failed: ${r.stderr.trim().split("\n").slice(-2).join(" ")}`);
      try { unlinkSync(tmp); } catch { /* none */ }
      return null;
    }
    try { renameSync(tmp, out); }
    catch (e) {   // the file is open elsewhere (Windows): the next change tries again
      console.log(`[tags] ${basename(out)}: ${String(e).split("\n")[0]}`);
      try { unlinkSync(tmp); } catch { /* none */ }
      return null;
    }
    if (out !== file) { try { unlinkSync(file); } catch { /* gone already, or open: left behind */ } }
    return out;
  } finally {
    try { unlinkSync(metaFile); } catch { /* none */ }
  }
}

// --- reading ---

/** ffmetadata text as key → value, keys lower-case. */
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

export interface ReadTags extends FileTags { duration?: number; cover?: { img: Buffer; ext: string } }

/** An audio file's own tags, length and embedded cover; undefined fields where it has none. */
export async function readFileTags(file: string): Promise<ReadTags> {
  const global = await runFfmpeg(["-i", file, "-f", "ffmetadata", "-"]);
  const stream = await runFfmpeg(["-v", "error", "-i", file, "-map_metadata", "0:s:a:0", "-f", "ffmetadata", "-"]);
  // Ogg keeps its tags on the stream, the rest globally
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
  const d = global.stderr.match(/Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/);
  if (d) out.duration = Math.round(+d[1] * 3600 + +d[2] * 60 + parseFloat(d[3]));
  const pic = await runFfmpeg(["-v", "error", "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "image2pipe", "-"]);
  const mime = pic.code === 0 ? pictureMime(pic.stdout) : null;
  if (mime) out.cover = { img: pic.stdout, ext: mime === "image/png" ? "png" : "jpg" };
  return out;
}
