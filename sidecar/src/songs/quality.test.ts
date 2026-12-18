import { describe, it, expect } from "vitest";
import { bestQuality, codecFamily, qualityLabel, qualityScore, rankByQuality, youtubeQuality, YOUTUBE_QUALITIES } from "./quality";
import type { Quality } from "./model";

interface Item { key: string; q?: Quality; at: number }

function rank(items: Item[]): string[] {
  return rankByQuality(items, (t) => t.q, (t) => t.at).map((t) => t.key);
}
function lossy(codec: string, bitrate: number): Quality {
  return { codec, bitrate, estimated: false };
}
function flac(sampleRate: number, codec = "flac"): Quality {
  return { codec, sampleRate, estimated: false };
}

describe("rankByQuality", () => {
  it("AAC 160 beats Opus 130", () => {
    const yt = lossy("opus", 130), sc = lossy("aac", 160);
    expect(qualityScore(yt)).toBe(195);
    expect(qualityScore(sc)).toBeCloseTo(208);
    expect(rank([{ key: "youtube", q: yt, at: 0 }, { key: "soundcloud", q: sc, at: 1 }])).toEqual(["soundcloud", "youtube"]);
    expect(rank([{ key: "youtube", q: yt, at: 1 }, { key: "soundcloud", q: sc, at: 0 }])).toEqual(["soundcloud", "youtube"]);
  });

  it("a bitrate well ahead wins over the order", () => {
    expect(rank([{ key: "opus64", q: lossy("opus", 64), at: 0 }, { key: "opus130", q: lossy("opus", 130), at: 1 }]))
      .toEqual(["opus130", "opus64"]);
  });

  it("lossless beats any lossy copy", () => {
    const opus = lossy("opus", 256), file = flac(44100);
    expect(qualityScore(opus)).toBe(320);
    expect(qualityScore(file)).toBe(1000);
    expect(rank([{ key: "opus", q: opus, at: 0 }, { key: "flac", q: file, at: 1 }])).toEqual(["flac", "opus"]);
  });

  it("the higher sample rate wins between lossless copies", () => {
    expect(rank([{ key: "cd", q: flac(44100), at: 0 }, { key: "hires", q: flac(96000), at: 1 }])).toEqual(["hires", "cd"]);
    expect(rank([{ key: "cd", q: flac(44100), at: 1 }, { key: "hires", q: flac(96000), at: 0 }])).toEqual(["hires", "cd"]);
    expect(qualityScore(flac(48000, "alac"))).toBeCloseTo(1088.4, 1);
    expect(rank([{ key: "cd", q: flac(44100), at: 0 }, { key: "alac48", q: flac(48000, "alac"), at: 1 }]))
      .toEqual(["alac48", "cd"]);
  });

  it("equal scores follow the order; past 320 scores equal", () => {
    const aac = lossy("aac", 256), mp3 = lossy("mp3", 320);
    expect(qualityScore(aac)).toBe(320);
    expect(qualityScore(mp3)).toBe(320);
    expect(rank([{ key: "aac", q: aac, at: 1 }, { key: "mp3", q: mp3, at: 0 }])).toEqual(["mp3", "aac"]);
    expect(rank([{ key: "aac", q: aac, at: 0 }, { key: "mp3", q: mp3, at: 1 }])).toEqual(["aac", "mp3"]);
  });

  it("lossless off with no bitrate is unscored; the user's Off scores as lossy 320 kbps", () => {
    expect(qualityScore({ codec: "mp3", lossless: false, estimated: true })).toBeNull();
    expect(qualityScore({ codec: "flac", lossless: false, estimated: true })).toBeNull();
    expect(qualityScore({ codec: "flac", lossless: false, lossyBest: true, estimated: true })).toBe(320);
    expect(qualityLabel({ codec: "flac", lossless: false, lossyBest: true, estimated: true })).toBe("~FLAC");
  });

  it("a score a little ahead wins over the order", () => {
    expect(rank([{ key: "opus128", q: lossy("opus", 128), at: 0 }, { key: "opus130", q: lossy("opus", 130), at: 1 }]))
      .toEqual(["opus130", "opus128"]);
  });

  it("a copy with no figures follows every scored one", () => {
    expect(rank([
      { key: "none", q: undefined, at: 0 },
      { key: "mp3", q: lossy("mp3", 64), at: 1 },
      { key: "opus", q: { codec: "opus", estimated: false }, at: 2 },
    ])).toEqual(["mp3", "none", "opus"]);
  });

  it("estimated and measured figures count the same", () => {
    expect(rank([
      { key: "estimated", q: { codec: "opus", bitrate: 130, estimated: true }, at: 1 },
      { key: "measured", q: { codec: "opus", bitrate: 130, estimated: false }, at: 0 },
    ])).toEqual(["measured", "estimated"]);
  });
});

describe("codec names", () => {
  it("map to a family and a score", () => {
    expect(codecFamily("mp4a.40.2")).toBe("aac");
    expect(codecFamily("mpeg4-generic")).toBe("aac");
    expect(codecFamily("mpeg")).toBe("mp3");
    expect(codecFamily("OPUS")).toBe("opus");
    expect(qualityScore({ codec: "flac", estimated: false })).toBe(1000);
    expect(qualityScore({ codec: "flac", lossless: false, bitrate: 900, estimated: false })).toBe(320);
  });
});

describe("YouTube itags", () => {
  it("give the format's figures", () => {
    expect(youtubeQuality(251)).toEqual({ codec: "opus", bitrate: 130, sampleRate: 48000, estimated: true });
    expect(youtubeQuality("140")?.codec).toBe("aac");
    expect(youtubeQuality(18)).toEqual({ codec: "aac", bitrate: 96, sampleRate: 44100, estimated: true });
    expect(youtubeQuality(137)).toBeUndefined();
  });

  it("YouTube declares Opus 251 as typical and the five formats it streams", () => {
    expect(YOUTUBE_QUALITIES.typical).toEqual(youtubeQuality(251));
    expect(YOUTUBE_QUALITIES.streams).toEqual([251, 250, 249, 140, 139].map((i) => youtubeQuality(i)));
    expect(bestQuality(YOUTUBE_QUALITIES.streams)).toEqual(youtubeQuality(251));
  });
});

describe("bestQuality", () => {
  it("the highest score; nothing when none scores", () => {
    expect(bestQuality([lossy("mp3", 320), flac(44100), undefined])).toEqual(flac(44100));
    expect(bestQuality([undefined, { codec: "aac", estimated: true }])).toBeUndefined();
    expect(bestQuality([])).toBeUndefined();
  });
});

describe("qualityLabel", () => {
  it("reads as the copy menu: codec, then kbps or kHz, ~ when estimated", () => {
    expect(qualityLabel({ codec: "opus", bitrate: 130, estimated: false })).toBe("Opus 130 kbps");
    expect(qualityLabel({ codec: "mp4a.40.2", bitrate: 127.5, estimated: true })).toBe("AAC ~128 kbps");
    expect(qualityLabel({ codec: "FLAC", sampleRate: 44100, bitrate: 900, estimated: false })).toBe("FLAC 44.1 kHz");
    expect(qualityLabel({ sampleRate: 96000, lossless: true, estimated: false })).toBe("Lossless 96 kHz");
    expect(qualityLabel({ lossless: true, estimated: true })).toBe("~Lossless");
    expect(qualityLabel({ codec: "aac", bitrate: 160, lossless: true, estimated: true })).toBe("~AAC");
    expect(qualityLabel({ codec: "mp3", estimated: false })).toBe("MP3");
    expect(qualityLabel({ codec: "flac", lossless: true, estimated: true })).toBe("~FLAC");
    expect(qualityLabel({ estimated: true })).toBe("");
    expect(qualityLabel(undefined)).toBe("");
  });
  it("names a lossless depth, a lossy copy's rate without a bitrate, and one channel or more than two", () => {
    expect(qualityLabel({ codec: "flac", sampleRate: 96000, bitDepth: 24, estimated: false })).toBe("FLAC 24-bit 96 kHz");
    expect(qualityLabel({ codec: "opus", bitrate: 130, bitDepth: 16, estimated: false })).toBe("Opus 130 kbps");
    expect(qualityLabel({ codec: "flac", sampleRate: 44100, bitDepth: 16, channels: 1, estimated: false }))
      .toBe("FLAC 16-bit 44.1 kHz mono");
    expect(qualityLabel({ codec: "flac", sampleRate: 48000, channels: 6, estimated: false })).toBe("FLAC 48 kHz 6 ch");
    expect(qualityLabel({ codec: "aac", sampleRate: 44100, estimated: false })).toBe("AAC 44.1 kHz");
  });
  it("matches a decoder's name whole: ADPCM is not PCM, raw samples outside WAV are PCM", () => {
    expect(qualityLabel({ codec: "pcm", sampleRate: 44100, bitDepth: 16, estimated: false })).toBe("PCM 16-bit 44.1 kHz");
    expect(qualityLabel({ codec: "aiff", sampleRate: 44100, estimated: false })).toBe("PCM 44.1 kHz");
    expect(qualityLabel({ codec: "wav", sampleRate: 44100, estimated: false })).toBe("WAV 44.1 kHz");
    expect(qualityLabel({ codec: "adpcm_ima_wav", sampleRate: 8000, estimated: false })).toBe("8 kHz");
    expect(qualityLabel({ codec: "pcm_s16le", sampleRate: 96000, lossless: true, estimated: false })).toBe("WAV 96 kHz");
  });
});
