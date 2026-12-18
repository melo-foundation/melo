import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { alikeVerdict, printOf, similarity, bestOffset, soundVerdict, strictScore, strictVerdict, copyLead, SAME_SOUND, DIFFERENT_SOUND,
         FRAMES_PER_SECOND, STRICT_EXACT, type Print } from "./fingerprint";
import { __setFpcalcForTest } from "../acoustid";

const fixture: Record<string, { duration: number; raw: number[] }> =
  JSON.parse(readFileSync(join(__dirname, "fixtures", "prints.json"), "utf-8"));
const print = (name: string, duration?: number): Print =>
  ({ duration: duration ?? fixture[name].duration, raw: fixture[name].raw, compressed: "" });
const opus1 = print("seed1-opus64"), mp31 = print("seed1-mp3-128-delayed");
const opus2 = print("seed2-opus64"), mp32 = print("seed2-mp3-128-delayed");

afterEach(() => __setFpcalcForTest(async () => null));

describe("fingerprint", () => {
  it("two encodings of one recording are the same", () => {
    expect(similarity(opus1.raw, mp31.raw)).toBeGreaterThanOrEqual(SAME_SOUND);
    expect(similarity(opus2.raw, mp32.raw)).toBeGreaterThanOrEqual(SAME_SOUND);
    expect(soundVerdict(opus1, mp31)).toBe("same");
    expect(soundVerdict(opus2, mp32)).toBe("same");
  });

  it("leading silence is found by the offset", () => {
    expect(Math.abs(bestOffset(opus1.raw, mp31.raw).offset)).toBeGreaterThanOrEqual(14);
    expect(Math.abs(bestOffset(opus1.raw, mp31.raw).offset)).toBeLessThanOrEqual(18);
    expect(soundVerdict(mp31, opus1)).toBe("same");
  });

  it("a copy's lead is where its music meets the other copy's", () => {
    expect(copyLead(opus1, mp31)).toBeCloseTo(2, 0);
    expect(copyLead(mp31, opus1)).toBeCloseTo(-2, 0);
    const late: Print = { ...mp31, raw: mp31.raw.slice(Math.round(30 * FRAMES_PER_SECOND)), from: 30 };
    expect(copyLead(opus1, late)).toBeCloseTo(2, 0);
    expect(copyLead(opus1, opus2)).toBeUndefined();
  });

  it("an intro past the searched window is found at the index's offset", () => {
    const intro: Print = { duration: 110, raw: [...opus2.raw.slice(0, 160), ...opus1.raw], compressed: "" };
    expect(copyLead(opus1, intro, [160])).toBeCloseTo(160 / FRAMES_PER_SECOND, 1);
    expect(copyLead(opus1, intro)).toBeUndefined();
  });

  it("two recordings are different", () => {
    for (const [a, b] of [[opus1, opus2], [opus1, mp32], [mp31, opus2], [mp31, mp32]]) {
      expect(similarity(a.raw, b.raw)).toBeLessThanOrEqual(DIFFERENT_SOUND);
      expect(soundVerdict(a, b)).toBe("different");
    }
  });

  it("the same opening with another length is not the same, nor different: length weighs, never refuses", () => {
    expect(soundVerdict(print("seed1-opus64", 90), print("seed1-mp3-128-delayed", 120))).toBe("unsure");
    expect(soundVerdict(print("seed1-opus64", 90), print("seed1-mp3-128-delayed", 97))).toBe("same");
  });

  it("sound alone: a longer video is its audio track, another recording another, too little compared unsure", () => {
    expect(alikeVerdict(print("seed1-opus64", 90), print("seed1-mp3-128-delayed", 120))).toBe("same");
    expect(alikeVerdict(mp31, opus1)).toBe("same");
    for (const [a, b] of [[opus1, opus2], [mp31, opus2]]) expect(alikeVerdict(a, b)).toBe("different");
    const clip: Print = { duration: 25, raw: opus1.raw.slice(0, 200), compressed: "" };
    expect(alikeVerdict(clip, opus1)).toBe("unsure");
  });

  it("a head heard while playing is measured by the copy's real length", () => {
    const head = (name: string, duration: number): Print => ({ ...print(name, duration), head: true });
    expect(soundVerdict(head("seed1-opus64", 216), print("seed1-mp3-128-delayed", 216))).toBe("same");
    expect(soundVerdict(print("seed1-mp3-128-delayed", 216), head("seed1-opus64", 216))).toBe("same");
    expect(soundVerdict(head("seed1-opus64", 180), print("seed1-mp3-128-delayed", 300))).toBe("unsure");
    expect(soundVerdict(head("seed1-opus64", 180), head("seed1-mp3-128-delayed", 300))).toBe("unsure");
    expect(soundVerdict(head("seed1-opus64", 216), head("seed1-mp3-128-delayed", 218))).toBe("same");
    expect(soundVerdict(head("seed1-opus64", 180), head("seed2-mp3-128-delayed", 180))).toBe("different");
    expect(soundVerdict(head("seed1-opus64", 0), print("seed1-mp3-128-delayed", 300))).toBe("unsure");
    expect(soundVerdict(head("seed1-opus64", 0), head("seed1-mp3-128-delayed", 216))).toBe("unsure");
    expect(soundVerdict(print("seed1-mp3-128-delayed", 216), head("seed1-opus64", 0))).toBe("unsure");
  });

  it("a head heard from inside the intro is aligned by where it starts", () => {
    const FRAMES_PER_SECOND = 11025 / (4096 / 3);
    const from = (name: string, at: number): Print =>
      ({ ...print(name, 92), raw: fixture[name].raw.slice(Math.round(at * FRAMES_PER_SECOND)), head: true, from: at });
    for (const at of [0, 8, 9.5, 10, 10.5])
      expect(soundVerdict(from("seed1-opus64", at), print("seed1-mp3-128-delayed", 92)), `from ${at}`).toBe("same");
    expect(soundVerdict(print("seed1-mp3-128-delayed", 92), from("seed1-opus64", 10.5))).toBe("same");
    expect(soundVerdict(from("seed1-opus64", 10), from("seed1-mp3-128-delayed", 3))).toBe("same");
    expect(soundVerdict(from("seed1-opus64", 2), from("seed1-mp3-128-delayed", 10.5))).toBe("same");
    expect(soundVerdict(from("seed1-opus64", 10), print("seed2-mp3-128-delayed", 92))).toBe("different");
    expect(soundVerdict(from("seed1-opus64", 10), from("seed2-mp3-128-delayed", 4))).toBe("different");
  });

  it("searched around an offset the index found, lengths are compared where the songs end", () => {
    const FRAMES_PER_SECOND = 11025 / (4096 / 3);
    const intro = (lead: number, duration: number): Print =>
      ({ duration, raw: [...fixture["seed2-opus64"].raw.slice(0, Math.round(lead * FRAMES_PER_SECOND)), ...fixture["seed1-mp3-128-delayed"].raw], compressed: "" });
    const at = Math.round(32 * FRAMES_PER_SECOND);
    expect(soundVerdict(print("seed1-opus64", 90), intro(30, 122), at)).toBe("same");
    expect(soundVerdict(intro(30, 122), print("seed1-opus64", 90), -at)).toBe("same");
    expect(soundVerdict(print("seed1-opus64", 90), intro(30, 152), at)).toBe("unsure");
    expect(soundVerdict(print("seed1-opus64", 90), intro(30, 122), 0)).not.toBe("same");
    expect(soundVerdict(print("seed2-opus64", 90), intro(30, 122), at)).toBe("different");
  });

  it("too little overlap scores 0", () => {
    expect(similarity(opus1.raw.slice(0, 100), opus1.raw)).toBe(0);
    expect(similarity(opus1.raw, opus1.raw)).toBe(1);
  });

  it("too little overlap is unsure, not different", () => {
    const clip: Print = { duration: 25, raw: opus1.raw.slice(0, 200), compressed: "" };
    expect(bestOffset(clip.raw, clip.raw).compared).toBe(false);
    expect(soundVerdict(clip, clip)).toBe("unsure");
    expect(soundVerdict(clip, opus2)).toBe("unsure");
  });

  const coverOf = (raw: number[], seed = 7): number[] => {
    let x = seed;
    const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
    return raw.map((v) => { let mask = 0; for (let i = 0; i < 4; i++) mask |= 1 << (next() % 32); return (v ^ mask) >>> 0; });
  };
  const withIntro = (p: Print): Print => ({ ...p, raw: [...opus2.raw.slice(0, Math.round(30 * FRAMES_PER_SECOND)), ...p.raw] });
  const from = (p: Print, at: number): Print => ({ ...p, raw: p.raw.slice(Math.round(at * FRAMES_PER_SECOND)), head: true, from: at });

  describe("a strict match", () => {
    it("two encodings of one recording are the same, two recordings are not", () => {
      for (const [a, b] of [[opus1, mp31], [mp31, opus1], [opus2, mp32]]) expect(strictVerdict(a, b)).toBe("same");
      for (const [a, b] of [[opus1, opus2], [opus1, mp32], [mp31, mp32]]) expect(strictVerdict(a, b)).toBe("different");
    });

    it("asks no length and no one offset of the copies", () => {
      expect(strictVerdict(opus1, withIntro(mp31))).toBe("same");
      expect(strictVerdict(withIntro(opus1), mp31)).toBe("same");
      expect(strictVerdict(opus1, { ...mp31, raw: mp31.raw.slice(40) })).toBe("same");
      expect(strictVerdict({ ...opus1, raw: opus1.raw.slice(Math.round(30 * FRAMES_PER_SECOND)) }, mp31)).toBe("same");
      expect(strictVerdict(print("seed1-opus64", 90), print("seed1-mp3-128-delayed", 300))).toBe("same");
    });

    it("a cover that keeps the backing is not strict, though it sounds alike", () => {
      const cover: Print = { ...opus1, raw: coverOf(opus1.raw) };
      expect(alikeVerdict(opus1, cover)).toBe("same");
      expect(strictVerdict(opus1, cover)).toBe("different");
      expect(strictVerdict(opus1, withIntro(cover))).toBe("different");
    });

    it("is weighed with the lengths: further apart scores lower, and only near ones are the same recording alone", () => {
      const at = (d: number): Print => ({ ...opus1, duration: d });
      const near = strictScore(at(200), { ...mp31, duration: 201 }), far = strictScore(at(200), { ...mp31, duration: 290 });
      expect(far).toBeLessThan(near);
      expect(near).toBeGreaterThanOrEqual(STRICT_EXACT);
      expect(far).toBeLessThan(STRICT_EXACT);
      expect(far).toBeGreaterThan(0);
      expect(strictScore(at(0), mp31)).toBeGreaterThanOrEqual(STRICT_EXACT);
      expect(strictScore(opus1, opus2)).toBe(0);
    });

    it("a copy up to 60 s shorter than a music video is its length", () => {
      const video: Print = { ...opus1, duration: 275 }, copy: Print = { ...mp31, duration: 261 };
      expect(strictScore(video, copy)).toBeLessThan(STRICT_EXACT);
      expect(strictScore(video, copy, { a: true })).toBeGreaterThanOrEqual(STRICT_EXACT);
      expect(strictScore(copy, video, { b: true })).toBeGreaterThanOrEqual(STRICT_EXACT);
      expect(strictScore({ ...video, duration: 247 }, copy, { a: true })).toBeLessThan(STRICT_EXACT);
      expect(strictScore(video, copy, { b: true })).toBeLessThan(STRICT_EXACT);
    });

    it("too little in common is unsure", () => {
      const clip: Print = { duration: 25, raw: opus1.raw.slice(0, 200), compressed: "" };
      expect(strictVerdict(clip, opus1)).toBe("unsure");
      expect(strictVerdict(from(opus1, 60), opus1)).toBe("unsure");
      expect(strictVerdict(from(opus1, 60), from(mp31, 30))).toBe("unsure");
      expect(strictVerdict({ duration: 45, raw: opus1.raw.slice(0, 363), compressed: "" }, mp31)).toBe("same");
    });
  });

  it("printOf reads both outputs", async () => {
    const asked: string[][] = [];
    __setFpcalcForTest(async (args) => {
      asked.push(args);
      return args.includes("-raw") ? JSON.stringify({ duration: 91.2, fingerprint: [1, 2, 3] })
                                   : JSON.stringify({ duration: 91.2, fingerprint: "AQADtFMm" });
    });
    expect(await printOf("/music/a.opus")).toEqual({ duration: 91.2, raw: [1, 2, 3], compressed: "AQADtFMm" });
    expect(asked).toContainEqual(["-json", "-length", "120", "-ignore-errors", "-raw", "/music/a.opus"]);
    expect(asked).toContainEqual(["-json", "-length", "120", "-ignore-errors", "/music/a.opus"]);
    __setFpcalcForTest(async () => "missing");
    expect(await printOf("/music/a.opus")).toBe("missing");
    let runs = 0;
    __setFpcalcForTest(async () => { runs++; return null; });
    expect(await printOf("/music/a.opus")).toBeNull();
    expect(runs).toBe(1);
    __setFpcalcForTest(async () => "not json");
    expect(await printOf("/music/a.opus")).toBeNull();
  });
});
