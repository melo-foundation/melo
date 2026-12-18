import { describe, it, expect, vi, beforeEach } from "vitest";
import { relayOrigin, relayedFrom } from "../stream-relay";

const asked: unknown[] = [];
let answer: Record<string, unknown> = {};
let holds = false;
vi.mock("../stream-relay", async (orig) => {
  const real = await orig<typeof import("../stream-relay")>();
  return { ...real, relayHolds: (url: string) => holds && url.startsWith("http://127.0.0.1:") };
});
vi.mock("../plugins/manager", async (orig) => {
  const real = await orig<typeof import("../plugins/manager")>();
  return {
    ...real,
    pluginResolveStream: async (_s: string, _id: string, o: Record<string, unknown> = {}) => {
      asked.push(o);
      return answer;
    },
    sourceStatus: () => ({ pluginId: "sc" }),
    sourceCapabilities: () => ({ running: true, download: true, video: true, name: "SoundCloud" }),
    listPlugins: () => [],
  };
});

const RAW = "https://cdn.example/a.opus?sig=1";

describe("a plugin's stream and the relay", () => {
  beforeEach(() => {
    asked.length = 0;
    holds = false;
    answer = { url: RAW, duration: 200, mime: "audio/ogg" };
  });

  it("a play's stream is relayed, held when its file is small", async () => {
    const H = await import("./index");
    const r = await H.pluginStream("sc", "1");
    expect(String(r.url).startsWith(`${await relayOrigin()}/s/`)).toBe(true);
    expect(relayedFrom(String(r.url))).toBe(RAW);
    expect(r).toMatchObject({ ok: true, duration: 200, mime: "audio/ogg" });
  });

  it("a head of the copy playing reads the held play without asking the plugin", async () => {
    const H = await import("./index");
    const play = await H.pluginStream("sc", "2", { prefetch: true });
    holds = true;
    expect(await H.pluginStream("sc", "2", { listen: true })).toEqual(play);
    expect(await H.pluginStream("sc", "2", { level: true })).toEqual(play);
    expect(asked).toHaveLength(1);
  });

  it("a head of a copy not held asks the plugin and reads its own stream", async () => {
    const H = await import("./index");
    await H.pluginStream("sc", "3");
    const head = await H.pluginStream("sc", "3", { listen: true });
    expect(head.url).toBe(RAW);
    expect(asked).toHaveLength(2);
  });

  it("a station, a stream with no length, a playlist, a picture and a local helper are not relayed", async () => {
    const H = await import("./index");
    answer = { url: RAW, live: true };
    expect((await H.pluginStream("sc", "4")).url).toBe(RAW);
    answer = { url: "https://cdn.example/a.m3u8", duration: 200 };
    expect((await H.pluginStream("sc", "5")).url).toBe("https://cdn.example/a.m3u8");
    answer = { url: RAW, duration: 200, mime: "application/vnd.apple.mpegurl" };
    expect((await H.pluginStream("sc", "6")).url).toBe(RAW);
    answer = { url: RAW, duration: 200 };
    expect((await H.pluginStream("sc", "7", { picture: true })).url).toBe(RAW);
    answer = { url: "http://127.0.0.1:4555/f/1", duration: 200 };
    expect((await H.pluginStream("sc", "8")).url).toBe("http://127.0.0.1:4555/f/1");
  });
});
