import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pickAcoustid, lookupAcoustid, acoustidKey, DEFAULT_ACOUSTID_KEY, __setFpcalcForTest } from "./acoustid";
import { lookupMetadata } from "./metadata";

// lookup-r906.json: a real answer for r-906 "怪電話" (zh7ihYKaqYs), fingerprinted by fpcalc
const answer = JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "acoustid", "lookup-r906.json"), "utf-8"));
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; vi.unstubAllEnvs(); });

describe("AcoustID", () => {
  it("takes the recording on its own artist's release, with AcoustID's score", () => {
    expect(pickAcoustid(answer)).toMatchObject({ cleanTitle: "怪電話", album: "怪電話", year: 2023, source: "acoustid",
      artist: "r‐906 feat. 夢ノ結唱 ROSE & POPY", albumArt: expect.stringMatching(/^https:\/\/coverartarchive\.org\/release-group\//) });
    expect(pickAcoustid(answer)!.confidence).toBeGreaterThan(0.99);
  });

  it("never takes a compilation or live album", () => {
    const rec = { title: "Song", artists: [{ name: "A" }], releasegroups: [
      { id: "c", title: "Hits", type: "Album", secondarytypes: ["Compilation"], artists: [{ name: "A" }] },
      { id: "l", title: "Live", type: "Album", secondarytypes: ["Live"], artists: [{ name: "A" }] }] };
    expect(pickAcoustid({ results: [{ score: 0.95, recordings: [rec] }] })).toBeNull();
  });

  it("uses melo's key unless a setting or MELO_ACOUSTID_KEY names another", () => {
    expect(acoustidKey("")).toBe(DEFAULT_ACOUSTID_KEY);
    expect(acoustidKey("mine")).toBe("mine");
    vi.stubEnv("MELO_ACOUSTID_KEY", "env");
    expect(acoustidKey("")).toBe("env");
  });

  it("asks nothing without a key, a file or fpcalc", async () => {
    let asked = 0;
    globalThis.fetch = (async () => { asked++; return new Response("{}"); }) as any;
    const slot = async () => {};
    __setFpcalcForTest(async () => ({ duration: 342, fingerprint: "AQAD" }));
    expect(await lookupAcoustid("/x.webm", "", slot, "ua", () => {})).toBeNull();
    expect(await lookupAcoustid("", "k", slot, "ua", () => {})).toBeNull();
    __setFpcalcForTest(async () => null);
    expect(await lookupAcoustid("/x.webm", "k", slot, "ua", () => {})).toBeNull();
    expect(asked).toBe(0);
  });

  it("is asked last, by the audio file, when nothing else knew the track", { timeout: 20000 }, async () => {
    const sent: { url: string; body: string; ua: string }[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      const u = String(url);
      sent.push({ url: u, body: String(init?.body ?? ""), ua: init?.headers?.["User-Agent"] ?? "" });
      if (u.includes("acoustid.org")) return new Response(JSON.stringify(answer), { status: 200 });
      return new Response(JSON.stringify({ recordings: [], artists: [], data: [] }), { status: 200 });
    }) as any;
    __setFpcalcForTest(async () => ({ duration: 342.5, fingerprint: "AQADtFMm" }));
    const r = await lookupMetadata("r-906", "怪電話", undefined, undefined,
      { ytmusic: false, lastfm: false, musicbrainz: true, deezer: true, acoustid: true }, undefined,
      { title: "r-906 - 怪電話 (ft. ROSE & POPY)", channel: "r-906", duration: 345, file: "/music/zh7ihYKaqYs.webm" });
    expect(r).toMatchObject({ source: "acoustid", album: "怪電話" });
    const last = sent.at(-1)!;
    expect(last.url).toBe("https://api.acoustid.org/v2/lookup");
    expect(last.body).toContain(`client=${DEFAULT_ACOUSTID_KEY}`);
    expect(last.body).toContain("duration=343");
    expect(last.ua).toMatch(/^melo\//);
  });
});

describe("fpcalc", () => {
  it("is melo's own beside its ffmpeg, else MELO_FPCALC's, else PATH's", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { setEnv } = await import("./env");
    const { fpcalcBin } = await import("./acoustid");
    const dir = mkdtempSync(join(tmpdir(), "melo-fp-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "t", ffmpegPath: join(dir, "ffmpeg") } as any);
    expect(fpcalcBin()).toBe("fpcalc");
    writeFileSync(join(dir, process.platform === "win32" ? "fpcalc.exe" : "fpcalc"), "");
    expect(fpcalcBin()).toBe(join(dir, process.platform === "win32" ? "fpcalc.exe" : "fpcalc"));
    vi.stubEnv("MELO_FPCALC", "/opt/fpcalc");
    expect(fpcalcBin()).toBe("/opt/fpcalc");
  });
});
