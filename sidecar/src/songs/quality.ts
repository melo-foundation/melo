import type { Quality, SourceQualities } from "./model";

export type CodecFamily = "opus" | "aac" | "vorbis" | "mp3" | "lossless" | "other";

const FAMILIES: [CodecFamily, RegExp][] = [
  ["opus", /opus/],
  ["aac", /aac|mp4a|m4a|mpeg4-generic/],
  ["vorbis", /vorbis/],
  ["mp3", /mp3|mpeg/],
  ["lossless", /flac|alac|pcm|wav|aiff|wavpack|ape|tta|truehd/],
];

export function codecFamily(codec?: string): CodecFamily {
  const c = (codec ?? "").toLowerCase();
  for (const [family, re] of FAMILIES) if (re.test(c)) return family;
  return "other";
}

const WEIGHT: Partial<Record<CodecFamily, number>> = { opus: 1.5, aac: 1.3, vorbis: 1.3 };
const MAX_LOSSY = 320;
const LOSSLESS = 1000;
const CD_RATE = 44100;

function positive(v?: number): number | undefined {
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : undefined;
}

export const MAX_CODEC = 32;
const MAX_KBPS = 12300;
const inRange = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const CHECKS = {
  codec: (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= MAX_CODEC,
  bitrate: (v: unknown) => inRange(v, Number.MIN_VALUE, MAX_KBPS),
  sampleRate: (v: unknown) => inRange(v, 8000, 768000),
  bitDepth: (v: unknown) => Number.isInteger(v) && (inRange(v, 8, 32) || v === 64),
  lossless: (v: unknown) => typeof v === "boolean",
};
const LOSSY = /opus|aac|mp4a|vorbis|mp3/;
export const lossyCodec = (codec: string) => LOSSY.test(codec.toLowerCase());

export function checkQuality(r: Record<string, unknown>): { fields: Omit<Quality, "estimated">; bad: string[] } {
  const fields: Record<string, unknown> = {};
  const bad: string[] = [];
  for (const [k, ok] of Object.entries(CHECKS)) {
    if (r[k] === undefined) continue;
    if (ok(r[k])) fields[k] = r[k]; else bad.push(k);
  }
  if (fields.lossless === true && typeof fields.codec === "string" && lossyCodec(fields.codec)) {
    delete fields.lossless;
    bad.push("lossless");
  }
  return { fields: fields as Omit<Quality, "estimated">, bad };
}

export function qualityScore(q?: Quality): number | null {
  if (!q) return null;
  const family = codecFamily(q.codec);
  if (q.lossless ?? family === "lossless")
    return LOSSLESS * (positive(q.sampleRate) ?? CD_RATE) / CD_RATE;
  const kbps = positive(q.bitrate);
  if (kbps === undefined) return q.lossyBest ? MAX_LOSSY : null;
  return Math.min(MAX_LOSSY, kbps * (WEIGHT[family] ?? 1));
}

export function rankByQuality<T>(items: T[], quality: (t: T) => Quality | undefined,
                                 orderIndex: (t: T) => number): T[] {
  return items.map((item) => ({ item, at: orderIndex(item), score: qualityScore(quality(item)) }))
    .sort((a, b) => a.score === b.score ? a.at - b.at
      : a.score === null ? 1 : b.score === null ? -1 : b.score - a.score)
    .map((e) => e.item);
}

const YOUTUBE_ITAGS: Record<number, [string, number, number]> = {
  249: ["opus", 50, 48000],
  250: ["opus", 70, 48000],
  251: ["opus", 130, 48000],
  774: ["opus", 256, 48000],
  139: ["aac", 48, 44100],
  140: ["aac", 128, 44100],
  141: ["aac", 256, 44100],
  18: ["aac", 96, 44100],
  22: ["aac", 192, 44100],
};

export function youtubeQuality(itag: number | string): Quality | undefined {
  const f = YOUTUBE_ITAGS[Number(itag)];
  return f ? { codec: f[0], bitrate: f[1], sampleRate: f[2], estimated: true } : undefined;
}

const YOUTUBE_STREAMS = [251, 250, 249, 140, 139];
export const YOUTUBE_QUALITIES: SourceQualities = {
  typical: youtubeQuality(251), streams: YOUTUBE_STREAMS.map((itag) => youtubeQuality(itag)!),
};

export function bestQuality(qs: (Quality | undefined)[]): Quality | undefined {
  let best: Quality | undefined, top = -Infinity;
  for (const q of qs) {
    const score = qualityScore(q);
    if (score !== null && score > top) { best = q; top = score; }
  }
  return best;
}

const WHOLE: Record<string, string> = {
  opus: "Opus", aac: "AAC", vorbis: "Vorbis", mp3: "MP3", flac: "FLAC", alac: "ALAC", wav: "WAV",
  pcm: "PCM", aiff: "PCM", w64: "PCM",
};
const LABELS: [string, RegExp][] = [
  ["Opus", /opus/], ["AAC", /aac|mp4a|m4a|mpeg4-generic/], ["Vorbis", /vorbis/], ["MP3", /mp3|mpeg/],
  ["FLAC", /flac/], ["ALAC", /alac/], ["WAV", /pcm|wav/],
];

function codecName(c: string): string {
  if (Object.hasOwn(WHOLE, c)) return WHOLE[c];
  if (c.includes("adpcm")) return "";
  return LABELS.find(([, re]) => re.test(c))?.[0] ?? "";
}

export function qualityLabel(q?: Quality): string {
  if (!q) return "";
  let name = codecName((q.codec ?? "").toLowerCase());
  const est = q.estimated ? "~" : "";
  const lossless = q.lossless ?? ["FLAC", "ALAC", "WAV", "PCM"].includes(name);
  if (!name && lossless) name = "Lossless";
  const rate = (q.sampleRate ?? 0) > 0 ? `${est}${Math.round(q.sampleRate! / 100) / 10} kHz` : "";
  const figure = lossless || !((q.bitrate ?? 0) > 0) ? rate : `${est}${Math.round(q.bitrate!)} kbps`;
  const parts = [figure || !name ? name : est + name];
  if (lossless) parts.push((q.bitDepth ?? 0) > 0 ? `${q.bitDepth}-bit` : "");
  parts.push(figure, q.channels === 1 ? "mono" : (q.channels ?? 0) > 2 ? `${q.channels} ch` : "");
  return parts.filter((s) => s.length > 0).join(" ");
}
