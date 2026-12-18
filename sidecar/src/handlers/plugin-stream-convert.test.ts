import { describe, it, expect, vi, beforeEach } from "vitest";

const asked: unknown[] = [];
let convert: (t: { codec: string }) => Record<string, unknown> = (t) => ({ url: `https://jf/1.${t.codec}`, ext: t.codec });
vi.mock("../plugins/manager", async (orig) => {
  const real = await orig<typeof import("../plugins/manager")>();
  return {
    ...real,
    pluginResolveStream: async (_s: string, _id: string, o: { transcode?: { codec: string } } = {}) => {
      asked.push(o.transcode ?? null);
      return o.transcode ? convert(o.transcode) : { url: "https://jf/1.tak", ext: "tak", quality: { codec: "tak", lossless: true } };
    },
    sourceStatus: () => ({ pluginId: "jf" }),
    sourceCapabilities: () => ({ running: true, download: true, video: false, name: "Jellyfin" }),
    listPlugins: () => [],
  };
});

describe("a plugin's stream melo cannot play", () => {
  beforeEach(() => { asked.length = 0; });

  it("comes converted", async () => {
    const H = await import("./index");
    expect(await H.pluginStream("jf", "1")).toMatchObject({ ok: true, url: "https://jf/1.flac", ext: "flac" });
    expect(asked).toEqual([null, { codec: "flac" }]);
  });

  it("comes as it is when the caller picks the copies", async () => {
    const H = await import("./index");
    expect(await H.pluginStream("jf", "1", { convert: false })).toMatchObject({ url: "https://jf/1.tak" });
    expect(asked).toEqual([null]);
  });

  it("is refused when the server does not convert it", async () => {
    convert = () => ({ url: "https://jf/1.tak", ext: "tak" });
    const H = await import("./index");
    await expect(H.pluginStream("jf", "1")).rejects.toMatchObject({ message: "melo can't play TAK, and Jellyfin didn't convert this song" });
  });
});
