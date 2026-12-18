import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { videoTitle } from "./youtube-title";

const fixture = (id: string) => readFileSync(join(__dirname, "fixtures", `oembed-${id}.json`), "utf8");
const answer = (status: number, body = "") => async () => new Response(body, { status });
const slot = async () => {};

describe("the video's own title", () => {
  it("reads the uploader's title", async () => {
    const urls: string[] = [], agents: string[] = [];
    const fetch = (async (url: string, init?: RequestInit) => {
      urls.push(url);
      agents.push(new Headers(init?.headers).get("user-agent") ?? "");
      return new Response(fixture(url.includes("sDxIrvjSbFg") ? "sDxIrvjSbFg" : "9bQmwjT-1mw"), { status: 200 });
    }) as typeof globalThis.fetch;
    expect(await videoTitle("sDxIrvjSbFg", { fetch, slot }))
      .toEqual({ title: "Kikuo - \u821e\u53f0\u6027\u30ca\u30cb\u30ab (Vocaloid ver.)", author: "Kikuo" });
    expect(await videoTitle("9bQmwjT-1mw", { fetch, slot })).toEqual({
      title: "\u6211\u611b\u4f60-\u4e0a\u6d77\u87f9- (Wo Ai Ni -Shanghai Crab-) / Nachoneko (cover)", author: "Nachoneko " });
    expect(urls[0]).toMatch(/^https:\/\/www\.youtube\.com\/oembed\?url=.*sDxIrvjSbFg.*&format=json$/);
    expect(agents[0]).toMatch(/^melo\//);
  });

  it("a removed video is no answer", async () => {
    for (const status of [401, 404])
      expect(await videoTitle("gone", { fetch: answer(status) as typeof fetch, slot })).toBeNull();
  });

  it("a refusal throws", async () => {
    await expect(videoTitle("dQw4w9WgXcQ", { fetch: answer(429) as typeof fetch, slot })).rejects.toThrow(/429/);
    await expect(videoTitle("dQw4w9WgXcQ", { fetch: answer(503) as typeof fetch, slot })).rejects.toThrow(/503/);
    await expect(videoTitle("dQw4w9WgXcQ", { fetch: answer(403) as typeof fetch, slot })).rejects.toThrow(/403/);
    await expect(videoTitle("dQw4w9WgXcQ", { fetch: answer(400) as typeof fetch, slot })).rejects.toThrow(/400/);
    await expect(videoTitle("dQw4w9WgXcQ", { fetch: (async () => { throw new Error("offline"); }) as typeof fetch, slot })).rejects.toThrow();
  });
});
