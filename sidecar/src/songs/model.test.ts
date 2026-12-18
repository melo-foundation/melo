import { describe, it, expect, vi } from "vitest";
import { normalizeDescription, normalizeQuality, sameQuality, MAX_ROWS } from "./model";

vi.mock("dns/promises", () => ({ lookup: async () => [{ address: "93.184.216.34", family: 4 }] }));

const MBID = "b1a9c0e9-d987-4042-ae91-78d6a3267d69";

describe("normalizeDescription", () => {
  it("keeps a copy's listed quality, checked", async () => {
    const d = await normalizeDescription({ id: "1", title: "T", quality: { codec: "tak", lossless: true, sampleRate: 96000, estimated: false } }, "jf");
    expect(d?.copy?.quality).toEqual({ codec: "tak", lossless: true, sampleRate: 96000, estimated: false });
    expect((await normalizeDescription({ id: "1", title: "T", quality: "flac" }, "jf"))?.copy).not.toHaveProperty("quality");
  });

  it("keeps a full row", async () => {
    const row = { id: "123", title: "T", artists: ["A"], duration: 200, thumbnail: "https://x/a.jpg",
                  pageUrl: "https://soundcloud.com/a/t", isrc: "USRC17607839" };
    expect(await normalizeDescription(row, "soundcloud")).toEqual({
      title: "T", artists: ["A"], duration: 200, thumbnail: "https://x/a.jpg",
      keys: [{ kind: "isrc", value: "USRC17607839" }],
      copy: { source: "soundcloud", id: "123", pageUrl: "https://soundcloud.com/a/t", media: "sound" },
    });
  });

  it("keeps a private link's mark on its copy", async () => {
    const d = await normalizeDescription({ id: "1", title: "T", pageUrl: "https://soundcloud.com/a/t", privateLink: true }, "soundcloud");
    expect(d?.copy).toEqual({ source: "soundcloud", id: "1", pageUrl: "https://soundcloud.com/a/t", privateLink: true, media: "sound" });
    expect((await normalizeDescription({ id: "1", title: "T", privateLink: "yes" }, "s"))?.copy).not.toHaveProperty("privateLink");
  });

  it("drops unsafe fields", async () => {
    const d = await normalizeDescription({ id: "1", title: "T", thumbnail: "http://x",
      pageUrl: "https://192.168.1.1/x", isrc: "nope", mbid: "not-a-uuid", acoustid: 7 }, "s");
    expect(d).toEqual({ title: "T", artists: [], keys: [], copy: { source: "s", id: "1", media: "sound" } });
    const page = async (pageUrl: string) => (await normalizeDescription({ id: "1", title: "T", pageUrl }, "s"))?.copy?.pageUrl;
    expect(await page("http://soundcloud.com/a")).toBeUndefined();
    expect(await page("file:///etc/passwd")).toBeUndefined();
    expect(await page("https://localhost/x")).toBeUndefined();
    expect((await normalizeDescription({ title: "T", thumbnail: "https://" }, null))?.thumbnail).toBeUndefined();
  });

  it("keeps each valid key", async () => {
    const d = await normalizeDescription({ title: "T", isrc: "us-rc1-76-07839", mbid: MBID.toUpperCase(), acoustid: MBID }, null);
    expect(d?.keys).toEqual([
      { kind: "isrc", value: "USRC17607839" },
      { kind: "mbid", value: MBID },
      { kind: "acoustid", value: MBID },
    ]);
  });

  it("refuses rows without a title or, for a source row, an id", async () => {
    expect(await normalizeDescription({ id: "1" }, "s")).toBeNull();
    expect(await normalizeDescription({ id: "1", title: "   " }, "s")).toBeNull();
    expect(await normalizeDescription({ id: "1", title: 5 }, "s")).toBeNull();
    expect(await normalizeDescription({ title: "T" }, "s")).toBeNull();
    expect(await normalizeDescription({ id: "", title: "T" }, "s")).toBeNull();
    expect(await normalizeDescription({ id: 12, title: "T" }, "s")).toBeNull();
    for (const raw of [null, undefined, "T", 3, []]) expect(await normalizeDescription(raw, "s")).toBeNull();
  });

  it("a video row is both", async () => {
    expect((await normalizeDescription({ id: "1", title: "T", video: true }, "s"))?.copy?.media).toBe("both");
    expect((await normalizeDescription({ id: "1", title: "T" }, "s"))?.copy?.media).toBe("sound");
    expect((await normalizeDescription({ id: "1", title: "T", video: "yes" }, "s"))?.copy?.media).toBe("sound");
  });

  it("a recommender row without a source has no copy", async () => {
    const d = await normalizeDescription({ id: "9", title: "T", artists: ["A"], mbid: MBID,
                                           pageUrl: "https://www.last.fm/music/A/_/T" }, null);
    expect(d).toEqual({ title: "T", artists: ["A"], keys: [{ kind: "mbid", value: MBID }] });
    expect(d?.copy).toBeUndefined();
  });

  it("keeps only sound metadata", async () => {
    const d = await normalizeDescription({ title: " T ", artists: ["A", 3, " ", "B"], album: "Al",
      duration: -4, source: "youtube", youtubeId: "x", extra: { a: 1 } }, null);
    expect(d).toEqual({ title: "T", artists: ["A", "B"], album: "Al", keys: [] });
    expect((await normalizeDescription({ title: "T", duration: NaN }, null))?.duration).toBeUndefined();
    expect((await normalizeDescription({ title: "T", artists: "A" }, null))?.artists).toEqual([]);
  });

  it("bounds what a row can carry", async () => {
    const d = await normalizeDescription({ title: "t".repeat(5000), album: "a".repeat(5000),
      artists: Array.from({ length: 500 }, (_, i) => "n".repeat(5000) + i) }, null);
    expect(d?.title.length).toBe(500);
    expect(d?.album?.length).toBe(500);
    expect(d?.artists.length).toBe(50);
    expect(d?.artists[0].length).toBe(500);
    expect(await normalizeDescription({ id: "i".repeat(5000), title: "T" }, "s")).toBeNull();
    expect((await normalizeDescription({ id: "1", title: "T", thumbnail: "https://x/" + "a".repeat(5000) }, "s"))?.thumbnail).toBeUndefined();
  });

  it("caps a page of rows at 100", () => { expect(MAX_ROWS).toBe(100); });
});

describe("normalizeQuality", () => {
  it("keeps known numbers", () => {
    expect(normalizeQuality({ codec: "opus", bitrate: 160, sampleRate: 48000, lossless: false, estimated: false }))
      .toEqual({ codec: "opus", bitrate: 160, sampleRate: 48000, lossless: false, estimated: false });
  });
  it("clamps negative or NaN out", () => {
    expect(normalizeQuality({ bitrate: -1, sampleRate: NaN })).toEqual({ estimated: true });
    expect(normalizeQuality({ bitrate: Infinity, sampleRate: "48000", codec: 5, lossless: "yes" })).toEqual({ estimated: true });
    expect(normalizeQuality({ bitrate: 0, codec: "x".repeat(200) })).toEqual({ estimated: true });
  });
  it("is estimated unless the source says otherwise", () => {
    expect(normalizeQuality({ bitrate: 128 })).toEqual({ bitrate: 128, estimated: true });
    expect(normalizeQuality({ bitrate: 128, estimated: "no" })).toEqual({ bitrate: 128, estimated: true });
  });
  it("keeps a bit depth and drops figures out of range", () => {
    expect(normalizeQuality({ codec: "flac", sampleRate: 96000, bitDepth: 24, lossless: true }))
      .toEqual({ codec: "flac", sampleRate: 96000, bitDepth: 24, lossless: true, estimated: true });
    expect(normalizeQuality({ codec: "pcm_f64le", bitDepth: 64 })).toEqual({ codec: "pcm_f64le", bitDepth: 64, estimated: true });
    expect(normalizeQuality({ sampleRate: 1e9, bitrate: 1e9, bitDepth: 24.5 })).toEqual({ estimated: true });
    expect(normalizeQuality({ sampleRate: 7999, bitDepth: 7, bitrate: 12301 })).toEqual({ estimated: true });
    expect(normalizeQuality({ sampleRate: 768000, bitDepth: 32, bitrate: 12300 }))
      .toEqual({ sampleRate: 768000, bitDepth: 32, bitrate: 12300, estimated: true });
    for (const bitDepth of [33, 48]) expect(normalizeQuality({ bitDepth })).toEqual({ estimated: true });
  });
  it("checks every field at once, and drops a song's levels only when asked", () => {
    const raw = { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, channels: 2, bitrate: 2800,
                  loudness: -9, peak: 0.9, albumLoudness: -8, albumPeak: 1, estimated: false };
    expect(normalizeQuality(raw)).toEqual(raw);
    expect(normalizeQuality(raw, { levels: false }))
      .toEqual({ codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, channels: 2, bitrate: 2800, estimated: false });
    expect(normalizeQuality({ ...raw, codec: "opus", sampleRate: 4000, bitDepth: 4, bitrate: 20000 }))
      .toEqual({ codec: "opus", channels: 2, loudness: -9, peak: 0.9, albumLoudness: -8, albumPeak: 1, estimated: false });
  });
  it("keeps a picture's height as a whole number up to 8640", () => {
    expect(normalizeQuality({ codec: "vp9", height: 1080 }, { levels: false })).toEqual({ codec: "vp9", height: 1080, estimated: true });
    for (const height of [0, 8641, 720.5, "720"]) expect(normalizeQuality({ height })).toEqual({ estimated: true });
  });
  it("is lossless only on a codec that can be", () => {
    for (const codec of ["mp3", "opus", "aac", "vorbis", "mp4a.40.2"])
      expect(normalizeQuality({ codec, bitrate: 320, lossless: true })).toEqual({ codec, bitrate: 320, estimated: true });
    expect(normalizeQuality({ codec: "dsd", lossless: true })).toEqual({ codec: "dsd", lossless: true, estimated: true });
    expect(normalizeQuality({ codec: "mp3", lossless: false })).toEqual({ codec: "mp3", lossless: false, estimated: true });
    for (const codec of ["m4a", "mpeg4-generic"])
      expect(normalizeQuality({ codec, lossless: true })).toEqual({ codec, lossless: true, estimated: true });
  });
  it("is absent for anything but an object", () => {
    for (const raw of [null, undefined, "flac", 320, []]) expect(normalizeQuality(raw)).toBeUndefined();
  });
});

describe("sameQuality", () => {
  const q = { codec: "flac", bitrate: 900, sampleRate: 44100, lossless: true, estimated: false, channels: 2, bitDepth: 16,
              loudness: -9, peak: 0.98, albumLoudness: -9.5, albumPeak: 1 };
  it("holds for the same figures, a missing field matching an undefined one", () => {
    expect(sameQuality(q, { ...q })).toBe(true);
    expect(sameQuality({ estimated: true }, { estimated: true, loudness: undefined })).toBe(true);
  });
  it("fails on any field that differs", () => {
    for (const k of Object.keys(q) as (keyof typeof q)[]) {
      const other: Record<string, unknown> = { ...q };
      delete other[k];
      expect(sameQuality(q, other as typeof q), k).toBe(false);
    }
  });
});
