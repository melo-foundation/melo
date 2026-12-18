import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pickAcoustid, lookupAcoustid, lookupPrint, acoustidKey, askAcoustid, DEFAULT_ACOUSTID_KEY, __setFpcalcForTest,
         __resetAcoustidForTest, __setAcoustidUrlForTest, __keepAcoustidAnswersForTest } from "./acoustid";
import { lookupMetadata } from "./metadata";
import { tempDir } from "./test-temp";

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

  it("takes a recording on no release with no album, after one on a release", () => {
    const bare = { title: "人生マタタビ", artists: [{ name: "ちくわちゃん" }] };
    expect(pickAcoustid({ results: [{ score: 0.95, recordings: [bare] }] }))
      .toEqual({ artist: "ちくわちゃん", cleanTitle: "人生マタタビ", source: "acoustid", confidence: 0.95 });
    const released = { title: "Song", artists: [{ name: "A" }], releasegroups: [{ id: "s", title: "Song", type: "Single", artists: [{ name: "A" }] }] };
    expect(pickAcoustid({ results: [{ score: 0.95, recordings: [bare, released] }] })).toMatchObject({ cleanTitle: "Song", album: "Song" });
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
    __setFpcalcForTest(async () => JSON.stringify({ duration: 342, fingerprint: "AQAD" }));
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
    __setFpcalcForTest(async () => JSON.stringify({ duration: 342.5, fingerprint: "AQADtFMm" }));
    const r = await lookupMetadata("r-906", "怪電話", undefined,
      { ytmusic: false, musicbrainz: true, deezer: true, acoustid: true }, undefined,
      { title: "r-906 - 怪電話 (ft. ROSE & POPY)", channel: "r-906", duration: 345, file: "/music/zh7ihYKaqYs.webm" });
    expect(r).toMatchObject({ source: "acoustid", album: "怪電話" });
    const last = sent.at(-1)!;
    expect(last.url).toBe("https://api.acoustid.org/v2/lookup");
    expect(last.body).toContain(`client=${DEFAULT_ACOUSTID_KEY}`);
    expect(last.body).toContain("duration=343");
    expect(last.ua).toMatch(/^melo\//);
  });
});

describe("AcoustID user key", () => {
  const print = { duration: 200.4, raw: [1, 2, 3], compressed: "AQADtFMm" };
  const slot = async () => {};
  afterEach(() => { __resetAcoustidForTest(); vi.restoreAllMocks(); });

  it("the user key is sent beside melo's", async () => {
    const bodies: string[] = [];
    globalThis.fetch = (async (_url: any, init: any) => {
      bodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ status: "ok", results: [] }), { status: 200 });
    }) as any;
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
    __setFpcalcForTest(async () => JSON.stringify({ duration: 342.5, fingerprint: "AQADtFMm" }));
    await lookupAcoustid("/x.webm", DEFAULT_ACOUSTID_KEY, slot, "ua", () => {}, "uk-secret");
    await lookupPrint(print, "uk-secret", slot);
    for (const b of bodies) {
      const q = new URLSearchParams(b);
      expect(q.get("client")).toBe(DEFAULT_ACOUSTID_KEY);
      expect(q.get("user")).toBe("uk-secret");
    }
    expect(bodies).toHaveLength(2);
    expect(new URLSearchParams(bodies[1]).get("fingerprint")).toBe("AQADtFMm");
    expect(new URLSearchParams(bodies[1]).get("duration")).toBe("200");
    await lookupAcoustid("/x.webm", DEFAULT_ACOUSTID_KEY, slot, "ua", () => {}, "");
    expect(new URLSearchParams(bodies[2]).has("user")).toBe(false);
    expect(logs.join("\n")).not.toContain("uk-secret");
  });

  it("tagging never asks with a key AcoustID refused", async () => {
    let asked = 0, printed = 0;
    globalThis.fetch = (async () => { asked++; return new Response(JSON.stringify({ status: "error", error: { code: 6, message: "invalid user API key" } }),
                                                                    { status: 400 }); }) as any;
    vi.spyOn(console, "log").mockImplementation(() => {});
    __setFpcalcForTest(async () => { printed++; return JSON.stringify({ duration: 342.5, fingerprint: "AQADtFMm" }); });
    expect(await lookupPrint(print, "bad", slot)).toBeNull();
    expect(await lookupAcoustid("/x.webm", DEFAULT_ACOUSTID_KEY, slot, "ua", () => {}, "bad")).toBeNull();
    expect([asked, printed]).toEqual([1, 0]);
    expect(await lookupAcoustid("/x.webm", DEFAULT_ACOUSTID_KEY, slot, "ua", () => {}, "bad2")).toBeNull();
    expect(await lookupPrint(print, "bad2", slot)).toBeNull();
    expect([asked, printed]).toEqual([2, 1]);
  });

  it("error 21 is logged once", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ status: "error", error: { code: 21, message: "user key required" } }),
                                                 { status: 400 })) as any;
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
    __setFpcalcForTest(async () => JSON.stringify({ duration: 342.5, fingerprint: "AQADtFMm" }));
    expect(await lookupPrint(print, "uk", slot)).toBeNull();
    expect(await lookupPrint(print, "uk", slot)).toBeNull();
    expect(await lookupAcoustid("/x.webm", DEFAULT_ACOUSTID_KEY, slot, "ua", () => {}, "")).toBeNull();
    expect(logs.filter((l) => l.includes("AcoustID needs a user key"))).toHaveLength(1);
  });
});

describe("fpcalc", () => {
  it("is melo's own beside its ffmpeg, else MELO_FPCALC's, else PATH's", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { setEnv } = await import("./env");
    const { fpcalcBin } = await import("./acoustid");
    const dir = tempDir("melo-fp-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "t", ffmpegPath: join(dir, "ffmpeg") } as any);
    expect(fpcalcBin()).toBe("fpcalc");
    writeFileSync(join(dir, process.platform === "win32" ? "fpcalc.exe" : "fpcalc"), "");
    expect(fpcalcBin()).toBe(join(dir, process.platform === "win32" ? "fpcalc.exe" : "fpcalc"));
    vi.stubEnv("MELO_FPCALC", "/opt/fpcalc");
    expect(fpcalcBin()).toBe("/opt/fpcalc");
  });
});

describe("Look up's AcoustID, against a fake AcoustID server", () => {
  let server: Server | undefined;
  async function serve(reply: (res: ServerResponse) => void): Promise<URLSearchParams[]> {
    const got: URLSearchParams[] = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => { got.push(new URLSearchParams(body)); reply(res); });
    });
    await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
    __setAcoustidUrlForTest(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v2/lookup`);
    return got;
  }
  const json = (status: number, body: unknown) => (res: ServerResponse) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const fp = { duration: 222.4, fingerprint: "AQADtFMm" };
  afterEach(async () => {
    __setAcoustidUrlForTest();
    __resetAcoustidForTest();
    if (server) await new Promise((ok) => server!.close(ok));
    server = undefined;
  });

  it("sends the print with melo's key and the user's, and gives the tags and the ids it names", async () => {
    const got = await serve(json(200, answer));
    const r = await askAcoustid(fp, "", "user-key", async () => {});
    expect(got).toHaveLength(1);
    expect(Object.fromEntries(got[0])).toMatchObject({ client: DEFAULT_ACOUSTID_KEY, user: "user-key", duration: "222",
                                                      fingerprint: "AQADtFMm", meta: expect.stringContaining("recordings") });
    expect(r).toMatchObject({ hit: { cleanTitle: "怪電話", source: "acoustid" },
                              ids: { acoustid: "29739e18-afe0-42a1-867a-cafb66ec5960", mbid: "1b301bd5-923b-4cfd-a44e-07d727b5aec0" } });
  });

  it("a bare recording beside a titled one is one MusicBrainz no longer holds: the titled one is the recording", async () => {
    await serve(json(200, { status: "ok", results: [{ id: "5c146b4d-b715-4805-ad32-79f92f037651", score: 0.972, recordings: [
      { id: "16980792-d42e-41a2-a6da-0c968deb8345" },
      { id: "d5e41e79-e2d1-4330-9d3d-e37fa38196a4", title: "クローンクローン", artists: [{ name: "Atena" }],
        releasegroups: [{ id: "b4475393-522b-43d5-af96-8c3da79eb1d9", title: "クローンクローン", type: "Single", artists: [{ name: "Atena" }] }] }] }] }));
    expect(await askAcoustid(fp, "", "", async () => {})).toMatchObject({ hit: { cleanTitle: "クローンクローン", album: "クローンクローン" },
      ids: { acoustid: "5c146b4d-b715-4805-ad32-79f92f037651", mbid: "d5e41e79-e2d1-4330-9d3d-e37fa38196a4" } });
  });

  it("asks about a print once: merging's lookup and Look up share the answer; no answer is asked again", async () => {
    __keepAcoustidAnswersForTest(true);
    try {
      let status = 503;
      const got = await serve((res) => json(status, status === 200 ? answer : { status: "error" })(res));
      expect(await askAcoustid(fp, "", "user-key", async () => {})).toEqual({ unanswered: true });
      status = 200;
      const ids = await lookupPrint({ duration: fp.duration, raw: [1], compressed: fp.fingerprint }, "user-key", async () => {});
      expect(ids).toMatchObject({ acoustid: "29739e18-afe0-42a1-867a-cafb66ec5960", mbid: "1b301bd5-923b-4cfd-a44e-07d727b5aec0" });
      expect(await askAcoustid(fp, "", "user-key", async () => {})).toMatchObject({ hit: { cleanTitle: "怪電話" }, ids });
      expect(got).toHaveLength(2);
    } finally { __keepAcoustidAnswersForTest(false); }
  });

  it("sends no user key when there is none", async () => {
    const got = await serve(json(200, { status: "ok", results: [] }));
    expect(await askAcoustid(fp, "", "", async () => {})).toEqual({ hit: null, ids: { score: 0 } });
    expect(got[0].has("user")).toBe(false);
  });

  it("a 5xx, a 429 or a dropped connection is no answer, never an empty one", async () => {
    await serve(json(503, { status: "error", error: { code: 5, message: "service unavailable" } }));
    expect(await askAcoustid(fp, "", "", async () => {})).toEqual({ unanswered: true });
    await new Promise((ok) => server!.close(ok));
    await serve(json(429, {}));
    expect(await askAcoustid(fp, "", "", async () => {})).toEqual({ unanswered: true });
    await new Promise((ok) => server!.close(ok));
    await serve((res) => res.socket?.destroy());
    expect(await askAcoustid(fp, "", "", async () => {})).toEqual({ unanswered: true });
  });

  it("a print AcoustID cannot read is no match", async () => {
    await serve(json(400, { status: "error", error: { code: 3, message: "invalid fingerprint" } }));
    expect(await askAcoustid(fp, "", "", async () => {})).toEqual({ hit: null, ids: { score: 0 } });
  });

  it("a key AcoustID turns down is refused, and not sent again this session", async () => {
    const got = await serve(json(400, { status: "error", error: { code: 6, message: "invalid user API key" } }));
    expect(await askAcoustid(fp, "", "bad", async () => {})).toEqual({ refused: true });
    expect(await askAcoustid(fp, "", "bad", async () => {})).toEqual({ refused: true });
    expect(got).toHaveLength(1);
  });
});
