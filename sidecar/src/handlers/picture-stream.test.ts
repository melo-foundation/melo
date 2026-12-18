import { describe, it, expect, vi, beforeEach } from "vitest";

const resolve = vi.fn(async () => ({ url: "https://93.184.216.34/v.m3u8", mime: "application/vnd.apple.mpegurl" }));
const askAgain = vi.fn();
const noteStreamType = vi.fn();
vi.mock("../plugins/manager", async (orig) => ({
  ...(await orig<typeof import("../plugins/manager")>()),
  pluginResolveStream: (...a: unknown[]) => (resolve as (...x: unknown[]) => unknown)(...a),
  sourceStatus: () => ({ pluginId: "vid" }),
  sourceCapabilities: () => ({ running: true, download: true, video: true, name: "Vid" }),
  listPlugins: () => [{ id: "vid", settings: [{ type: "secret" }] }],
}));
vi.mock("../plugins/secrets", async (orig) => ({ ...(await orig<typeof import("../plugins/secrets")>()), askAgain: () => askAgain() }));
vi.mock("../hls", async (orig) => ({ ...(await orig<typeof import("../hls")>()), noteStreamType: (...a: unknown[]) => noteStreamType(...a) }));

beforeEach(() => { resolve.mockClear(); askAgain.mockClear(); noteStreamType.mockClear(); });

describe("a plugin's picture stream", () => {
  it("is resolved for \"picture\", asks the keyring and notes its stream type", async () => {
    const H = await import("./index");
    expect(await H.pluginStream("vid", "v1", { picture: true })).toMatchObject({ ok: true, url: "https://93.184.216.34/v.m3u8" });
    expect(resolve).toHaveBeenCalledWith("vid", "v1", { for: "picture" });
    expect(askAgain).toHaveBeenCalledTimes(1);
    expect(noteStreamType).toHaveBeenCalledWith("https://93.184.216.34/v.m3u8", "application/vnd.apple.mpegurl");
  });

  it("asks nothing for the next track's picture", async () => {
    const H = await import("./index");
    await H.pluginStream("vid", "v1", { picture: true, prefetch: true });
    expect(resolve).toHaveBeenCalledWith("vid", "v1", { for: "picture" });
    expect(askAgain).not.toHaveBeenCalled();
  });
});
