import { describe, expect, it } from "vitest";
import { canDecode, decodableFormats, formatOf, transcodeFor } from "./decodable";

describe("the formats melo decodes", () => {
  it("are the ones Qt names", () => {
    expect([...decodableFormats({ MELO_DECODES: "flac,mp3,mpc" })].sort()).toEqual(["flac", "mp3", "mpc"]);
    expect(decodableFormats({ MELO_DECODES: " flac , ,MP3" })).toEqual(new Set(["flac", "mp3"]));
  });

  it("from a file are the ones Qt names for files", () => {
    expect(decodableFormats({ MELO_DECODES: "flac", MELO_DECODES_FILES: "flac,ape" }, "file")).toEqual(new Set(["flac", "ape"]));
    expect(decodableFormats({ MELO_DECODES: "flac", MELO_DECODES_FILES: "flac,ape" })).toEqual(new Set(["flac"]));
  });

  it("are melo's own decoders' when Qt names none", () => {
    const own = decodableFormats({}, "file");
    for (const f of ["flac", "mp3", "aac", "alac", "opus", "vorbis", "wav", "aiff", "wavpack", "wma", "ac3", "eac3", "dts", "ape", "dsf", "dff"])
      expect(own.has(f), f).toBe(true);
    for (const f of ["tak", "mpc", "tta", "truehd"]) expect(own.has(f), f).toBe(false);
  });

  it("streamed leave out APE and DFF", () => {
    const own = decodableFormats({});
    for (const f of ["flac", "mp3", "dsf", "wma"]) expect(own.has(f), f).toBe(true);
    for (const f of ["ape", "dff", "tak", "mpc"]) expect(own.has(f), f).toBe(false);
  });
});

describe("a stream's format", () => {
  it.each([
    [{ codec: "tak" }, "tak"], [{ codec: "musepack8" }, "mpc"], [{ codec: "musepack7" }, "mpc"], [{ codec: "musepack" }, "mpc"],
    [{ ext: "mpc" }, "mpc"], [{ ext: "tak" }, "tak"], [{ codec: "flac" }, "flac"], [{ codec: "aac", ext: "m4a" }, "aac"],
    [{ codec: "alac", ext: "m4a" }, "alac"], [{ ext: "m4a" }, "aac"], [{ codec: "wmav2" }, "wma"], [{ codec: "wmalossless" }, "wma"],
    [{ ext: "wma" }, "wma"], [{ codec: "pcm_s16le", ext: "wav" }, "wav"], [{ codec: "pcm_s16be", ext: "aiff" }, "aiff"],
    [{ codec: "dsd_lsbf_planar", ext: "dff" }, "dff"], [{ codec: "dsd_lsbf" }, "dsf"], [{ codec: "dca" }, "dts"],
    [{ codec: "mp3" }, "mp3"], [{ codec: "vorbis", ext: "ogg" }, "vorbis"], [{ codec: "opus" }, "opus"], [{ ext: "wv" }, "wavpack"],
    [{ mime: "audio/flac" }, "flac"], [{ mime: "audio/x-musepack" }, "mpc"], [{ mime: "audio/x-tak; charset=binary" }, "tak"],
    [{ codec: "flac", ext: "tak" }, "flac"], [{ codec: "weird", ext: "tak" }, "tak"],
  ])("%j is %s", (s, f) => expect(formatOf(s)).toBe(f));

  it("is unknown without a codec, extension or type melo knows", () => {
    expect(formatOf({})).toBeUndefined();
    expect(formatOf({ codec: "weird", ext: "xyz", mime: "application/octet-stream" })).toBeUndefined();
  });

  it("reads the codec from the quality", () => {
    expect(formatOf({ quality: { codec: "tak" } })).toBe("tak");
    expect(formatOf({ ext: "m4a", quality: { codec: "alac" } })).toBe("alac");
  });
});

describe("whether melo decodes a stream", () => {
  const own = decodableFormats({});
  it("refuses TAK and Musepack on melo's own decoders", () => {
    expect(canDecode({ ext: "tak" }, own)).toBe(false);
    expect(canDecode({ quality: { codec: "musepack8" } }, own)).toBe(false);
  });
  it("takes Musepack where the system decodes it", () => {
    expect(canDecode({ ext: "mpc" }, decodableFormats({ MELO_DECODES: "flac,mpc" }))).toBe(true);
  });
  it("takes the formats it decodes and a format it cannot name", () => {
    expect(canDecode({ ext: "flac" }, own)).toBe(true);
    expect(canDecode({ ext: "dsf" }, own)).toBe(true);
    expect(canDecode({ ext: "ape" }, own)).toBe(false);
    expect(canDecode({ ext: "ape" }, decodableFormats({}, "file"))).toBe(true);
    expect(canDecode({}, own)).toBe(true);
    expect(canDecode({ codec: "weird" }, own)).toBe(true);
  });
});

describe("what the server converts to", () => {
  it("is FLAC from a lossless original", () => {
    expect(transcodeFor({ ext: "tak" })).toEqual({ codec: "flac" });
    expect(transcodeFor({ quality: { codec: "wmalossless" } })).toEqual({ codec: "flac" });
    expect(transcodeFor({ ext: "wma", quality: { codec: "wma", lossless: true } })).toEqual({ codec: "flac" });
  });
  it("is Opus at 192 kbps from a lossy one", () => {
    expect(transcodeFor({ ext: "mpc" })).toEqual({ codec: "opus", bitrate: 192 });
    expect(transcodeFor({ quality: { codec: "wmav2", lossless: false } })).toEqual({ codec: "opus", bitrate: 192 });
  });
  it("is Opus when nothing says lossless", () => {
    expect(transcodeFor({ codec: "weird" })).toEqual({ codec: "opus", bitrate: 192 });
  });
});
