import type { Quality } from "./songs/model";

export type Transcode = { codec: "flac" } | { codec: "opus"; bitrate: number };

export interface StreamFormat { codec?: unknown; ext?: unknown; mime?: unknown; quality?: { codec?: unknown; lossless?: unknown } }

const OWN = ["flac", "mp3", "aac", "alac", "opus", "vorbis", "wav", "aiff", "wavpack", "wma", "ac3", "eac3", "dts", "ape", "dsf", "dff"];
const FILE_ONLY = new Set(["ape", "dff"]);
export const OPUS_KBPS = 192;

const CODECS: Record<string, string> = {
  flac: "flac", mp3: "mp3", mp2: "mp3", aac: "aac", alac: "alac", opus: "opus", vorbis: "vorbis",
  wavpack: "wavpack", ac3: "ac3", eac3: "eac3", dts: "dts", dca: "dts", ape: "ape", tta: "tta", tak: "tak",
  musepack: "mpc", musepack7: "mpc", musepack8: "mpc", mpc: "mpc", truehd: "truehd", mlp: "mlp", shorten: "shorten",
  wma: "wma", wmav1: "wma", wmav2: "wma", wmapro: "wma", wmalossless: "wma", wmavoice: "wma", dsd: "dsd",
};
const EXTS: Record<string, string> = {
  flac: "flac", mp3: "mp3", m4a: "aac", mp4: "aac", aac: "aac", opus: "opus", ogg: "vorbis", oga: "vorbis",
  wav: "wav", aif: "aiff", aiff: "aiff", aifc: "aiff", wv: "wavpack", wma: "wma", ac3: "ac3", eac3: "eac3",
  dts: "dts", ape: "ape", dsf: "dsf", dff: "dff", tta: "tta", tak: "tak", mpc: "mpc", mpp: "mpc", "mp+": "mpc",
  shn: "shorten",
};
const MIMES: Record<string, string> = {
  "audio/flac": "flac", "audio/x-flac": "flac", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "aac",
  "audio/x-m4a": "aac", "audio/aac": "aac", "audio/opus": "opus", "audio/ogg": "vorbis", "audio/wav": "wav",
  "audio/x-wav": "wav", "audio/wave": "wav", "audio/aiff": "aiff", "audio/x-aiff": "aiff", "audio/x-wavpack": "wavpack",
  "audio/x-ms-wma": "wma", "audio/x-ape": "ape", "audio/ape": "ape", "audio/dsf": "dsf", "audio/x-dsf": "dsf",
  "audio/x-dff": "dff", "audio/x-tta": "tta", "audio/x-tak": "tak", "audio/tak": "tak", "audio/x-musepack": "mpc",
  "audio/musepack": "mpc",
};
const LOSSLESS_FORMATS = new Set(["flac", "alac", "wav", "aiff", "wavpack", "ape", "dsf", "dff", "tta", "tak", "truehd", "mlp", "shorten"]);
const LOSSLESS_CODECS = /^(wmalossless|pcm_\w+|dsd\w*)$/;

const word = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");

export function decodableFormats(env: NodeJS.ProcessEnv = process.env, from: "stream" | "file" = "stream"): Set<string> {
  const named = from === "file" ? env.MELO_DECODES_FILES : env.MELO_DECODES;
  if (typeof named !== "string") return new Set(from === "file" ? OWN : OWN.filter((f) => !FILE_ONLY.has(f)));
  return new Set(named.split(",").map(word).filter((x) => x));
}

let cached: Set<string> | undefined, cachedFiles: Set<string> | undefined;
const decodable = () => (cached ??= decodableFormats());
export const fileDecodable = (): Set<string> => (cachedFiles ??= decodableFormats(process.env, "file"));

export function formatOf(s: StreamFormat): string | undefined {
  const codec = word(s.codec) || word(s.quality?.codec), ext = word(s.ext).replace(/^\./, "");
  const mime = word(s.mime).split(";")[0].trim();
  let f = CODECS[codec] ?? (/^pcm_/.test(codec) ? "pcm" : /^dsd/.test(codec) ? "dsd" : undefined);
  if (f === "pcm") f = EXTS[ext] === "aiff" ? "aiff" : "wav";
  if (f === "dsd") f = EXTS[ext] === "dff" ? "dff" : "dsf";
  return f ?? EXTS[ext] ?? MIMES[mime];
}

export function canDecode(s: StreamFormat, formats: Set<string> = decodable()): boolean {
  const f = formatOf(s);
  return f === undefined || formats.has(f);
}

export function transcodeFor(s: StreamFormat): Transcode {
  const f = formatOf(s), codec = word(s.codec) || word(s.quality?.codec);
  const lossless = s.quality?.lossless === true || LOSSLESS_CODECS.test(codec) || (f !== undefined && LOSSLESS_FORMATS.has(f));
  return lossless ? { codec: "flac" } : { codec: "opus", bitrate: OPUS_KBPS };
}

const NAMES: Record<string, string> = {
  mpc: "Musepack", wavpack: "WavPack", vorbis: "Vorbis", opus: "Opus", truehd: "TrueHD", shorten: "Shorten", dsf: "DSD", dff: "DSD",
};
export const formatName = (format: string): string => NAMES[format] ?? format.toUpperCase();

export function deliveredQuality(q: Quality, decodes: (s: StreamFormat) => boolean = canDecode): Quality {
  if (decodes({ quality: q })) return q;
  const { codec: _c, bitrate: _b, lossless: _l, lossyBest: _lb, ...kept } = q;
  if (transcodeFor({ quality: q }).codec === "flac") return { ...kept, codec: "flac", lossless: true };
  const { bitDepth: _d, ...lossy } = kept;
  return { ...lossy, codec: "opus", bitrate: OPUS_KBPS, sampleRate: 48000 };
}
