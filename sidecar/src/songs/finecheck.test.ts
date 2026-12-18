import { describe, expect, it } from "vitest";
import { bandSignature, bandSignatureSliced, fineScore, fineSame, FINE_RATE, FINE_HOP, fft, BAND_EDGES, BIN_BAND } from "./finecheck";

const SR = FINE_RATE;
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
}
function song(o: { seconds: number; melody?: number; intro?: number; seed?: number }): Float32Array {
  const lead = o.intro ?? 0, n = Math.round((o.seconds + lead) * SR), out = new Float32Array(n), noise = rng(o.seed ?? 21);
  const roots = [0, 7, 9, 5];
  for (let i = 0; i < n; i++) {
    const t = i / SR - lead;
    if (t < 0) { out[i] = 0.3 * Math.sin(2 * Math.PI * 97 * t) * Math.sin(2 * Math.PI * 0.5 * t) + 0.05 * noise(); continue; }
    const bar = Math.floor(t / 2) % 4, f = 130.81 * 2 ** (roots[bar] / 12);
    const chord = 0.08 * (Math.sin(2 * Math.PI * f * t) + Math.sin(2 * Math.PI * f * 2 ** (4 / 12) * t) + Math.sin(2 * Math.PI * f * 1.5 * t));
    const beat = t % 0.5, kick = 0.6 * Math.exp(-18 * beat) * Math.sin(2 * Math.PI * 55 * beat);
    const hat = 0.15 * Math.exp(-60 * (t % 0.25)) * noise();
    let mel = 0;
    if (o.melody) {
      const k = Math.floor(2 * t), semi = [0, 2, 4, 7, 9][Math.floor(5 * Math.abs(Math.sin(k * 12.9898 + o.melody * 78.233) * 43758.5453) % 5)];
      const fm = 523.25 * 2 ** (semi / 12);
      mel = 0.16 * (0.6 + 0.4 * Math.exp(-4 * (t % 0.5))) * (Math.sin(2 * Math.PI * fm * t) + 0.4 * Math.sin(4 * Math.PI * fm * t));
    }
    out[i] = chord + kick + hat + mel;
  }
  return out;
}
const tweak = (x: Float32Array, gain: number, noiseLevel: number) => {
  const r = rng(99), out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] * gain + noiseLevel * r();
  return out;
};

describe("fft", () => {
  it("a sine lands in its bin", () => {
    const n = 64, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos(2 * Math.PI * 5 * i / n);
    fft(re, im);
    expect(re[5]).toBeCloseTo(n / 2, 6);
    expect(Math.abs(re[4]) + Math.abs(im[4])).toBeLessThan(1e-9);
  });
});

describe("the finer check", () => {
  const a = song({ seconds: 60, melody: 11 });

  it("is 16 bands at a 93 ms hop, 0.5 dB steps under the loudest", () => {
    const s = bandSignature(a);
    expect(s.length).toBe(16);
    expect(s[0].length).toBe(1 + Math.floor((a.length - 2048) / FINE_HOP));
    expect(Math.min(...s.map((b) => Math.min(...b)))).toBe(0);
  });

  it("a slice at a time gives the same signature", async () => {
    expect(await bandSignatureSliced(a, 50)).toEqual(bandSignature(a));
  });

  it("two copies of one recording are the same", () => {
    const r = fineScore(bandSignature(a), bandSignature(tweak(a, 0.8, 0.002)), 0);
    expect(r.mean).toBeGreaterThan(0.95);
    expect(fineSame(r)).toBe(true);
  });

  it("another melody or none over the same backing is different", () => {
    const sa = bandSignature(a);
    for (const other of [song({ seconds: 60, melody: 12 }), song({ seconds: 60 })]) {
      const r = fineScore(sa, bandSignature(other), 0);
      expect(r.mean).toBeLessThan(0.86);
      expect(r.p10).toBeLessThan(0.66);
      expect(fineSame(r)).toBe(false);
    }
  });

  it("an intro ahead of one copy is passed by the offset, searched 3 frames either way", () => {
    const late = song({ seconds: 60, melody: 11, intro: 30 });
    const at = Math.round(30 * SR / FINE_HOP);
    expect(fineSame(fineScore(bandSignature(a), bandSignature(late), at + 2))).toBe(true);
    expect(fineSame(fineScore(bandSignature(late), bandSignature(a), -at))).toBe(true);
    expect(fineSame(fineScore(bandSignature(a), bandSignature(late), 0))).toBe(false);
  });

  it("silence is not the same as anything", () => {
    const quiet = new Float32Array(a.length);
    expect(fineSame(fineScore(bandSignature(quiet), bandSignature(quiet), 0))).toBe(false);
  });
});

describe("the finer check's golden values", () => {
  it("bands are 16 geometric steps from 300 Hz to 4 kHz", () => {
    const want = [300.0, 352.71987000396865, 414.704355652055, 487.58155471890797, 573.2656753226203, 674.0073149251062,
                  792.4525750070245, 931.7125641359593, 1095.4451150103325, 1287.9508618764228, 1514.2862019085037,
                  1780.3961076199023, 2093.2702787842118, 2461.1267353864605, 2893.6276738960128, 3402.1332565882917, 4000.0];
    BAND_EDGES.forEach((e, i) => expect(e).toBeCloseTo(want[i], 9));
    const bins = Array.from({ length: 16 }, (_, b) => BIN_BAND.filter((x) => x === b).length);
    expect(bins).toEqual([10, 12, 13, 16, 19, 22, 26, 30, 36, 42, 49, 58, 69, 80, 94, 112]);
  });

  it("scores crafted signatures as the spike did", () => {
    const sig = (rows: number[][]) => rows.map((r) => Uint8Array.from(r));
    const a = sig([[0, 13, 26, 130, 2, 15, 28, 41, 4, 17, 30, 43], [7, 20, 33, 130, 9, 22, 35, 48, 11, 24, 37, 0], [14, 27, 40, 130, 16, 29, 42, 5, 18, 31, 44, 7], [21, 34, 47, 130, 23, 36, 49, 12, 25, 38, 1, 14], [28, 41, 4, 130, 30, 43, 6, 19, 32, 45, 8, 21], [35, 48, 11, 130, 37, 0, 13, 26, 39, 2, 15, 28], [42, 5, 18, 130, 44, 7, 20, 33, 46, 9, 22, 35], [49, 12, 25, 130, 1, 14, 27, 40, 3, 16, 29, 42], [6, 19, 32, 130, 8, 200, 34, 47, 10, 23, 36, 49], [13, 26, 39, 130, 15, 200, 41, 4, 17, 30, 43, 6], [20, 33, 46, 130, 22, 200, 48, 11, 24, 37, 0, 13], [27, 40, 3, 130, 29, 200, 5, 18, 31, 44, 7, 20], [34, 47, 10, 130, 36, 200, 12, 25, 38, 1, 14, 27], [41, 4, 17, 130, 43, 200, 19, 32, 45, 8, 21, 34], [48, 11, 24, 130, 0, 200, 26, 39, 2, 15, 28, 41], [5, 18, 31, 130, 7, 200, 33, 46, 9, 22, 35, 48]]), b = sig([[0, 13, 26, 125, 2, 15, 28, 170, 4, 17, 30, 43], [7, 21, 35, 125, 13, 27, 41, 170, 19, 24, 38, 2], [14, 29, 44, 125, 24, 30, 45, 170, 25, 31, 46, 11], [21, 37, 3, 125, 26, 42, 49, 170, 31, 38, 4, 20], [28, 45, 12, 125, 37, 45, 12, 20, 37, 45, 12, 29], [35, 3, 12, 125, 39, 7, 16, 34, 43, 2, 20, 29], [42, 11, 21, 125, 0, 10, 20, 39, 49, 9, 28, 38], [49, 19, 30, 125, 2, 22, 33, 44, 5, 16, 36, 47], [6, 27, 39, 125, 13, 25, 37, 49, 11, 23, 44, 6], [13, 26, 39, 125, 15, 28, 41, 4, 17, 30, 43, 6], [20, 34, 48, 125, 26, 40, 4, 18, 32, 37, 1, 15], [27, 42, 7, 125, 37, 43, 8, 23, 38, 44, 9, 24], [34, 0, 16, 125, 39, 5, 12, 28, 44, 1, 17, 33], [41, 8, 25, 125, 0, 8, 25, 33, 0, 8, 25, 42], [48, 16, 25, 125, 2, 20, 29, 47, 6, 15, 33, 42], [5, 24, 34, 125, 13, 23, 33, 2, 12, 22, 41, 1]]);
    for (const off of [0, 1, -2]) {
      const r = fineScore(a, b, off);
      expect(r.mean).toBeCloseTo(0.5757731379242006, 12);
      expect(r.p10).toBeCloseTo(0.1914879614239071, 12);
    }
  });
});
