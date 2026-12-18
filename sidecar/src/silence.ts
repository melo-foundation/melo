import { execFile } from "child_process";
import { promisify } from "util";
import { fileURLToPath } from "url";
import { getEnv } from "./env";
import { trackChild } from "./ytdlp-proc";
import { relayOrigin, relayUrl } from "./stream-relay";
import { isHlsSource, openHls } from "./hls";

const execFileAsync = promisify(execFile);

export interface SilenceResult {
  skipStart: number;
  skipEnd: number;
}

const cache = new Map<string, SilenceResult>();

export function forgetSilence(videoId: string): void {
  cache.delete(videoId);
}

export function getCachedSilence(videoId: string): SilenceResult | undefined {
  return cache.get(videoId);
}

function rms(buf: Float32Array, start: number, length: number): number {
  let sum = 0;
  const end = Math.min(start + length, buf.length);
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / (end - start));
}

const pending = new Map<string, Promise<SilenceResult>>();

export function detectSilence(
  source: string,
  duration: number,
  thresholdDb: number,
  scanStart: number,
  scanEnd: number,
  videoId?: string,
  opts: { quiet?: boolean } = {},
): Promise<SilenceResult> {
  if (videoId) {
    const cached = cache.get(videoId);
    if (cached) return Promise.resolve(cached);
    const inflight = pending.get(videoId);
    if (inflight) return inflight;
  }
  const work = detectSilenceUncached(source, duration, thresholdDb, scanStart, scanEnd, videoId, opts.quiet === true);
  if (videoId) {
    pending.set(videoId, work);
    work.finally(() => pending.delete(videoId));
  }
  return work;
}

let remoteScanDelayMs = 3000;

export function setRemoteScanDelayForTest(ms: number | null): void {
  remoteScanDelayMs = ms ?? 3000;
}

const INPUT_PROTOCOLS = ["-protocol_whitelist", "file,http,tcp"];
const HLS_INPUT = ["-protocol_whitelist", "http,tcp,crypto", "-f", "hls", "-extension_picky", "0", "-i"];

const isRemote = (source: string) => /^https?:/i.test(source);

const fileInput = (source: string) => /^file:/i.test(source) ? `file:${fileURLToPath(source)}` : source;

function failureReason(err: unknown): string {
  const e = err as { stderr?: Buffer | string; killed?: boolean; signal?: string | null; code?: unknown;
                     message?: string; cause?: { code?: string } };
  if (e?.killed) return "ffmpeg timed out";
  const first = String(e?.stderr ?? "").split("\n").map((l) => l.replace(/^\[[^\]]*@ 0x[0-9a-f]+\]\s*/i, "").trim()).find(Boolean);
  if (first) return first.slice(0, 200);
  if (e?.signal) return `ffmpeg stopped by ${e.signal}`;
  if (typeof e?.code === "number") return `ffmpeg exited with ${e.code}`;
  const msg = String(e?.message ?? err).split("\n")[0];
  return (e?.cause?.code ? `${msg} (${e.cause.code})` : msg).slice(0, 200);
}

async function pcm(ffmpeg: string, args: string[], timeout: number): Promise<Buffer> {
  const run = execFileAsync(ffmpeg, args, { timeout, maxBuffer: 10 * 1024 * 1024, encoding: "buffer", windowsHide: true });
  trackChild(run.child);
  return (await run).stdout as unknown as Buffer;
}

async function detectSilenceUncached(
  source: string,
  duration: number,
  thresholdDb: number,
  scanStart: number,
  scanEnd: number,
  videoId?: string,
  quiet = false,
): Promise<SilenceResult> {
  const fallback: SilenceResult = { skipStart: 0, skipEnd: duration };

  try {
    const sampleRate = 16000;
    if (isRemote(source) && remoteScanDelayMs > 0) await new Promise((r) => setTimeout(r, remoteScanDelayMs));
    const ffmpeg = getEnv().ffmpegPath || "ffmpeg";
    const ffmpegBase = ["-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", String(sampleRate), "-v", "error", "-"];
    const threshold = Math.pow(10, thresholdDb / 20);
    const windowSamples = Math.floor(sampleRate * 50 / 1000);

    let headBuf: Buffer, tailBuf: Buffer | undefined;
    if (isRemote(source) && await isHlsSource(source)) {
      const scan = await openHls(source, scanStart, scanEnd);
      try {
        [headBuf, tailBuf] = await Promise.all([
          pcm(ffmpeg, [...HLS_INPUT, scan.head, "-t", String(scanStart), ...ffmpegBase], 10000 + scanStart * 500),
          scan.tail ? pcm(ffmpeg, [...HLS_INPUT, scan.tail, ...ffmpegBase], 10000 + scanEnd * 500) : undefined,
        ]);
      } catch (e) {
        throw scan.error() ? new Error(scan.error()) : e;
      } finally { scan.close(); }
      if (scan.error()) throw new Error(scan.error());
      const keep = Math.round(scanEnd * sampleRate) * 4;
      if (tailBuf && tailBuf.byteLength > keep) tailBuf = tailBuf.subarray(tailBuf.byteLength - keep);
    } else {
      const input = isRemote(source) && !source.startsWith(await relayOrigin() + "/")
        ? await relayUrl(source, undefined, undefined, videoId) : fileInput(source);
      [headBuf, tailBuf] = await Promise.all([
        pcm(ffmpeg, [...INPUT_PROTOCOLS, "-i", input, "-t", String(scanStart), ...ffmpegBase], 10000 + scanStart * 500),
        pcm(ffmpeg, ["-sseof", `-${scanEnd}`, ...INPUT_PROTOCOLS, "-i", input, ...ffmpegBase], 10000 + scanEnd * 500),
      ]);
    }

    const headSamples = new Float32Array(headBuf.buffer, headBuf.byteOffset, headBuf.byteLength / 4);

    let leadingSamples = 0;
    for (let i = 0; i < headSamples.length; i += windowSamples) {
      if (rms(headSamples, i, windowSamples) >= threshold) break;
      leadingSamples = i + windowSamples;
    }
    if (leadingSamples >= headSamples.length && headSamples.length < scanStart * sampleRate) {
      if (videoId) cache.set(videoId, fallback);
      return fallback;
    }
    const skipStart = leadingSamples / sampleRate;

    if (!tailBuf) {
      const live: SilenceResult = { skipStart, skipEnd: duration };
      if (!quiet) console.log(`[silence] ${videoId ?? "?"}: skipStart=${skipStart.toFixed(2)}s, live HLS: start only (threshold=${thresholdDb}dB)`);
      if (videoId) cache.set(videoId, live);
      return live;
    }
    const tailSamples = new Float32Array(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength / 4);

    let trailingSamples = 0;
    for (let i = tailSamples.length - windowSamples; i >= 0; i -= windowSamples) {
      if (rms(tailSamples, i, windowSamples) >= threshold) break;
      trailingSamples = tailSamples.length - i;
    }
    const found = duration > 0 ? duration - trailingSamples / sampleRate : 0;
    const skipEnd = found > skipStart ? found : 0;

    const result: SilenceResult = { skipStart, skipEnd };
    if (!quiet) console.log(`[silence] ${videoId ?? "?"}: skipStart=${skipStart.toFixed(2)}s skipEnd=${skipEnd.toFixed(2)}s (threshold=${thresholdDb}dB)`);
    if (videoId) cache.set(videoId, result);
    return result;
  } catch (err) {
    console.error(`[silence] ${videoId ?? "?"}: ${failureReason(err)}`);
    return fallback;
  }
}
