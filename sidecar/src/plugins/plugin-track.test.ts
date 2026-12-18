import { describe, expect, it } from "vitest";
import { pluginTrack } from "./manager";

describe("a plugin's track", () => {
  it("keeps its listed quality, checked", async () => {
    const t = await pluginTrack({ id: "jellyfin:1", title: "Song", quality: { codec: "tak", lossless: true, bitDepth: 24, sampleRate: 96000, estimated: false } }, "jellyfin");
    expect(t.quality).toEqual({ codec: "tak", lossless: true, bitDepth: 24, sampleRate: 96000, estimated: false });
    expect(await pluginTrack({ id: "jellyfin:1", title: "Song", quality: { sampleRate: "fast" } }, "jellyfin")).not.toHaveProperty("quality");
    expect(await pluginTrack({ id: "jellyfin:1", title: "Song", quality: "lossless" }, "jellyfin")).not.toHaveProperty("quality");
  });
});
