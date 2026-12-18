import { execFile } from "node:child_process";
import { getEnv } from "../env";
import { trackChild } from "../ytdlp-proc";
import { lowerPriority } from "../low-priority";

export const FINE_RATE = 11025;
const WINDOW = 2048;
export const FINE_HOP = 1024;
const BANDS = 16;
const LOW_HZ = 300, HIGH_HZ = 4000;
const LIVE_DB = -60;
const FLOOR_DB = 40;
const SEARCH = 3;
export const SAME_MEAN = 0.86;
export const SAME_P10 = 0.66;

const HANN = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW));
const HANN_SUM = HANN.reduce((a, b) => a + b, 0);
export const BAND_EDGES = Array.from({ length: BANDS + 1 }, (_, i) => LOW_HZ * (HIGH_HZ / LOW_HZ) ** (i / BANDS));
export const BIN_BAND = Int8Array.from({ length: WINDOW / 2 + 1 }, (_, k) => {
  const f = k * FINE_RATE / WINDOW;
  for (let b = 0; b < BANDS; b++) if (f >= BAND_EDGES[b] && f < BAND_EDGES[b + 1]) return b;
  return -1;
});

export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export function bandSignature(pcm: Float32Array): Uint8Array[] {
  const s = new Signer(pcm);
  s.frames(s.count);
  return s.done();
}

export async function bandSignatureSliced(pcm: Float32Array, slice = 128): Promise<Uint8Array[]> {
  const s = new Signer(pcm);
  while (s.at < s.count) {
    s.frames(slice);
    await new Promise((ok) => setImmediate(ok));
  }
  return s.done();
}

class Signer {
  readonly count: number;
  at = 0;
  private db: Float64Array[];
  private top = -Infinity;
  private re = new Float64Array(WINDOW);
  private im = new Float64Array(WINDOW);
  private power = new Float64Array(BANDS);
  constructor(private pcm: Float32Array) {
    this.count = pcm.length < WINDOW ? 0 : 1 + Math.floor((pcm.length - WINDOW) / FINE_HOP);
    this.db = Array.from({ length: BANDS }, () => new Float64Array(this.count));
  }
  frames(n: number): void {
    const { re, im, power, pcm } = this;
    for (const end = Math.min(this.count, this.at + n); this.at < end; this.at++) {
      const at = this.at * FINE_HOP;
      for (let i = 0; i < WINDOW; i++) { re[i] = pcm[at + i] * HANN[i] / HANN_SUM; im[i] = 0; }
      fft(re, im);
      power.fill(0);
      for (let k = 0; k <= WINDOW / 2; k++) if (BIN_BAND[k] >= 0) power[BIN_BAND[k]] += re[k] * re[k] + im[k] * im[k];
      for (let b = 0; b < BANDS; b++) {
        const v = 10 * Math.log10(power[b] + 1e-12);
        this.db[b][this.at] = v;
        if (v > this.top) this.top = v;
      }
    }
  }
  done(): Uint8Array[] {
    return this.db.map((row) => Uint8Array.from(row, (v) => Math.max(0, Math.min(255, Math.trunc((v - this.top) * -2)))));
  }
}

function p10(xs: Float64Array): number {
  const s = Float64Array.from(xs).sort(), at = (s.length - 1) * 0.1, lo = Math.floor(at);
  return lo + 1 < s.length ? s[lo] + (s[lo + 1] - s[lo]) * (at - lo) : s[lo];
}

export function fineScore(a: Uint8Array[], b: Uint8Array[], offset: number): { mean: number; p10: number } {
  let best = { mean: 0, p10: 0 }, any = false;
  const na = a[0]?.length ?? 0, nb = b[0]?.length ?? 0;
  const la = new Float64Array(BANDS), lb = new Float64Array(BANDS);
  for (let o = offset - SEARCH; o <= offset + SEARCH; o++) {
    const lo = Math.max(0, -o), hi = Math.min(na, nb - o);
    if (hi - lo <= 0) continue;
    const rs: number[] = [];
    for (let t = lo; t < hi; t++) {
      let ta = -Infinity, tb = -Infinity;
      for (let k = 0; k < BANDS; k++) {
        la[k] = -a[k][t] / 2; lb[k] = -b[k][t + o] / 2;
        if (la[k] > ta) ta = la[k];
        if (lb[k] > tb) tb = lb[k];
      }
      if (!(ta > LIVE_DB || tb > LIVE_DB)) continue;
      const floor = Math.max(ta, tb) - FLOOR_DB;
      let ma = 0, mb = 0;
      for (let k = 0; k < BANDS; k++) { la[k] = Math.max(la[k], floor); lb[k] = Math.max(lb[k], floor); ma += la[k]; mb += lb[k]; }
      ma /= BANDS; mb /= BANDS;
      let sab = 0, saa = 0, sbb = 0;
      for (let k = 0; k < BANDS; k++) {
        const x = la[k] - ma, y = lb[k] - mb;
        sab += x * y; saa += x * x; sbb += y * y;
      }
      rs.push(sab / Math.sqrt(saa * sbb + 1e-12));
    }
    if (!rs.length) continue;
    const r = Float64Array.from(rs), mean = r.reduce((s, v) => s + v, 0) / r.length;
    if (!any || mean > best.mean) best = { mean, p10: p10(r) };
    any = true;
  }
  return best;
}

export const fineSame = (r: { mean: number; p10: number }) => r.mean >= SAME_MEAN || r.p10 >= SAME_P10;

export function decodeHead(file: string, seconds = 120): Promise<Float32Array | null> {
  const ffmpeg = getEnv().ffmpegPath || "ffmpeg";
  const args = ["-v", "error", "-protocol_whitelist", "file", "-i", file, "-t", String(seconds), "-ac", "1",
                "-ar", String(FINE_RATE), "-f", "f32le", "-acodec", "pcm_f32le", "-"];
  return new Promise((ok) => {
    const child = execFile(ffmpeg, args, { encoding: "buffer", maxBuffer: (seconds + 5) * FINE_RATE * 4, timeout: 60_000, windowsHide: true },
      (err, out) => {
        if (err || !out?.byteLength) { ok(null); return; }
        const copy = new Uint8Array(out.byteLength - (out.byteLength % 4));
        copy.set(out.subarray(0, copy.byteLength));
        ok(new Float32Array(copy.buffer));
      });
    trackChild(child);
    lowerPriority(child.pid);
  });
}
