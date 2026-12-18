import { beforeEach, describe, expect, it } from "vitest";
import * as lib from "./library";

const tak = { codec: "tak", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: false };
const row = (o: Record<string, unknown>) => ({ title: "Song", channel: "Artist", duration: 60, thumbnail: "", ...o }) as any;

describe("a listed quality", () => {
  beforeEach(() => lib.setLibraryForTest({ tracks: [], playlists: [] }));

  it("is kept from a server's row as the track's listed quality", () => {
    const t = lib.addTrack(row({ id: "jellyfin:1", source: "jellyfin", quality: tak }));
    expect(t.listedQuality).toEqual(tak);
    expect(t).not.toHaveProperty("quality");
    expect(t).not.toHaveProperty("streamQuality");
  });

  it("is refreshed by a re-add and dropped when malformed", () => {
    lib.addTrack(row({ id: "jellyfin:1", source: "jellyfin", quality: tak }));
    const again = lib.addTrack(row({ id: "jellyfin:1", source: "jellyfin", quality: { codec: "flac", lossless: true, estimated: false } }));
    expect(again.listedQuality).toMatchObject({ codec: "flac", lossless: true });
    const bad = lib.addTrack(row({ id: "jellyfin:2", source: "jellyfin", quality: { codec: 5, sampleRate: -1 } }));
    expect(bad).not.toHaveProperty("listedQuality");
    expect(bad).not.toHaveProperty("quality");
  });

  it("is not kept from a YouTube row", () => {
    const t = lib.addTrack(row({ id: "dQw4w9WgXcQ", quality: { codec: "opus", bitrate: 130 } }));
    expect(t).not.toHaveProperty("listedQuality");
    expect(t).not.toHaveProperty("quality");
  });
});
