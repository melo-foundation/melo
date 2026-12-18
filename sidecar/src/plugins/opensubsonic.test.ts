import { describe, it, expect, afterEach, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { execSync } from "child_process";
import { createHash } from "crypto";
import { createServer } from "http";
import { join, resolve } from "path";

vi.mock("../ytdlp", () => ({
  updateOnEvidence: async () => "skipped",
  ytdlp: vi.fn(async () => { throw new Error("yt-dlp is not for a Subsonic download"); }),
}));

import { loadPluginDir } from "./manifest";
import { initPlugins, listPlugins, sourceList, sourceCapabilities, pluginSearch, pluginResolveStream,
         downloadUrlAllowed, pluginSignPicture, pictureServers, _resetForTests } from "./manager";
import { EMPTY_GRANTS } from "./permissions";
import { normalizeQuality } from "../songs/model";
import { setEnv } from "../env";
import { initLibrary, closeLibrary, videoProbesSettled, addTrack, getLibrary, downloadTrack, downloadError,
         type PluginDownloadHooks } from "../library";
import { tempDir } from "../test-temp";

const PLUGIN_DIR = resolve(__dirname, "../../../plugins/opensubsonic");
const HAS_PLUGIN = existsSync(join(PLUGIN_DIR, "manifest.json"));
const origFetch = globalThis.fetch;

type SourceDef = {
  id: string; name: string; download?: boolean;
  search: (q: string, opts?: { continuation?: string }) => Promise<any>;
  resolveStream: (id: string, o?: { for?: string; transcode?: { codec: string; bitrate?: number } }) => Promise<any>;
  signUrl: (url: string) => Promise<string>;
};

const SERVER = "http://192.168.1.5:4533";
const PASSWORD = "open sesame";
const API_KEY = "k3y-0f-the-user";

async function loadSubsonic(settings: Record<string, string>) {
  const mod = await import(resolve(PLUGIN_DIR, "main.js"));
  let source: SourceDef | null = null;
  const logs: string[] = [];
  const melo = {
    registerSource(def: SourceDef) { source = def; },
    storage: { get: () => undefined, set: () => {} },
    settings: {
      get: (k: string) => settings[k],
      all: () => ({ ...settings }),
      set: async () => {},
      on: () => {},
    },
    log: (...a: unknown[]) => logs.push(a.map(String).join(" ")),
  };
  await mod.default(melo);
  return { source: source!, logs };
}

const calls: URL[] = [];
const inits: { url: string; method: string; range: string | null }[] = [];
function answers(answer: (method: string, u: URL) => unknown) {
  calls.length = 0;
  inits.length = 0;
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const u = new URL(String(input));
    calls.push(u);
    inits.push({ url: u.origin + u.pathname, method: init.method ?? "GET", range: new Headers(init.headers).get("range") });
    const body = answer(u.pathname.split("/").pop()!, u);
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as any;
}
const ok = (body: Record<string, unknown>) =>
  ({ "subsonic-response": { status: "ok", version: "1.16.1", type: "navidrome", openSubsonic: true, ...body } });

const md5hex = (s: string) => createHash("md5").update(s, "utf8").digest("hex");
const signed = { server: SERVER, user: "me", password: PASSWORD, apiKey: "" };

const SONG = {
  id: "tr-1", title: "Hello", artist: "Adele", album: "25", duration: 295, coverArt: "al-9",
  isrc: ["GBBKS1500214"], musicBrainzId: "0b7b9f5d-3a1e-4f1c-9c5e-1f2e3d4c5b6a",
  suffix: "flac", contentType: "audio/flac", bitRate: 1017, samplingRate: 96000, channelCount: 2, bitDepth: 24,
  replayGain: { trackGain: -7.5, trackPeak: 0.98, albumGain: -8.25, albumPeak: 1 },
};

afterEach(() => { globalThis.fetch = origFetch; });

describe.skipIf(!HAS_PLUGIN)("md5.js", () => {
  it.each([
    ["", "d41d8cd98f00b204e9800998ecf8427e"],
    ["a", "0cc175b9c0f1b6a831c399e269772661"],
    ["abc", "900150983cd24fb0d6963f7d28e17f72"],
    ["message digest", "f96b697d7cb7938d525a2f31aaf161d0"],
    ["abcdefghijklmnopqrstuvwxyz", "c3fcd3d76192e4007dfb496cca67e13b"],
    ["ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", "d174ab98d277d9f5a5611c2c9f419d9f"],
    ["12345678901234567890123456789012345678901234567890123456789012345678901234567890", "57edf4a22be3c955ac49da2e2107b67a"],
  ])("md5(%j) is RFC 1321's", async (input, digest) => {
    const { md5 } = await import(resolve(PLUGIN_DIR, "md5.js"));
    expect(md5(input)).toBe(digest);
  });

  it("hashes UTF-8 and every padding length", async () => {
    const { md5 } = await import(resolve(PLUGIN_DIR, "md5.js"));
    for (const s of ["pässwörd✓", "😀", ...Array.from({ length: 130 }, (_, n) => "x".repeat(n))])
      expect(md5(s), s).toBe(md5hex(s));
  });
});

describe.skipIf(!HAS_PLUGIN)("Subsonic plugin manifest", () => {
  it("loads with its server row and secrets", () => {
    const loaded = loadPluginDir(PLUGIN_DIR);
    expect(loaded.error).toBeNull();
    expect(loaded.warnings).toEqual([]);
    const m = loaded.manifest!;
    expect(m.id).toBe("opensubsonic");
    expect(m.name).toBe("Subsonic");
    const cd = { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 16, estimated: true };
    expect(m.source).toEqual({ download: true, listsQuality: true, roles: ["stream", "catalogue", "library"],
      quality: { typical: cd, streams: [cd, { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: true }] } });
    expect(loaded.notes ?? []).toEqual([]);
    expect(m.permissions).toEqual({ server: "server" });
    expect(m.settings.map((s: any) => [s.key, s.type])).toEqual(
      [["server", "text"], ["user", "text"], ["password", "secret"], ["apiKey", "secret"]]);
    expect(m.settings.find((s: any) => s.key === "server")!.placeholder).toBe("http://192.168.1.10:4533");
  });
});

describe.skipIf(!HAS_PLUGIN)("Subsonic plugin", () => {
  it("search maps song rows", async () => {
    answers(() => ok({ searchResult3: { song: [SONG, { id: "tr-2", title: "Bare" }, { ...SONG, id: "tr-3" }] } }));
    const { source } = await loadSubsonic({ ...signed, server: `${SERVER}/navidrome/` });
    const r = await source.search("hello");
    expect(calls[0].origin + calls[0].pathname).toBe(`${SERVER}/navidrome/rest/search3`);
    expect(calls[0].searchParams.get("query")).toBe("hello");
    expect(calls[0].searchParams.get("songCount")).toBe("50");
    expect(calls[0].searchParams.get("songOffset")).toBe("0");
    expect(r.continuation).toBeNull();
    expect(r.tracks[0]).toEqual({
      id: "subsonic:tr-1", source: "opensubsonic", title: "Hello", channel: "Adele", artists: ["Adele"],
      album: "25", duration: 295, thumbnail: `${SERVER}/navidrome/rest/getCoverArt?id=al-9&size=600`,
      isrc: "GBBKS1500214", mbid: "0b7b9f5d-3a1e-4f1c-9c5e-1f2e3d4c5b6a",
      quality: { codec: "flac", lossless: true, bitrate: 1017, sampleRate: 96000, channels: 2, bitDepth: 24, loudness: -10.5, peak: 0.98,
                 albumLoudness: -9.75, albumPeak: 1, estimated: false },
    });
    expect(r.tracks[1]).toEqual({ id: "subsonic:tr-2", source: "opensubsonic", title: "Bare", channel: "", artists: [] });
    expect(r.tracks[2].thumbnail).toBe(r.tracks[0].thumbnail);
  });

  it("signUrl adds the sign-in to a picture on the server", async () => {
    const { source } = await loadSubsonic({ ...signed, server: `${SERVER}/navidrome` });
    const cover = `${SERVER}/navidrome/rest/getCoverArt?id=al-9&size=600`;
    const a = new URL(await source.signUrl(cover)), b = new URL(await source.signUrl(cover));
    for (const u of [a, b]) {
      expect(u.origin + u.pathname).toBe(`${SERVER}/navidrome/rest/getCoverArt`);
      expect(u.searchParams.get("id")).toBe("al-9");
      expect(u.searchParams.get("size")).toBe("600");
      expect(u.searchParams.get("v")).toBe("1.16.1");
      expect(u.searchParams.get("u")).toBe("me");
      expect(u.searchParams.get("t")).toBe(md5hex(PASSWORD + u.searchParams.get("s")));
    }
    expect(a.searchParams.get("s")).not.toBe(b.searchParams.get("s"));
    for (const other of ["http://192.168.1.6:4533/navidrome/rest/getCoverArt?id=1", `${SERVER}/elsewhere?id=1`, "not a url",
                         `${SERVER}/navidrome/rest/deletePlaylist?id=5`, `${SERVER}/navidrome/rest/star?id=1`,
                         `${SERVER}/navidrome/rest/changePassword?username=me&password=x`,
                         `${SERVER}/navidrome/rest/getCoverArt/../deleteUser?username=me`])
      await expect(source.signUrl(other), other).rejects.toThrow(/^Subsonic: /);
  });

  it("search pages by offset while full pages come back", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${from + i}`, title: `T${from + i}` }));
    answers((_m, u) => ok({ searchResult3: { song: u.searchParams.get("songOffset") === "0" ? page(0, 50) : page(50, 3) } }));
    const { source } = await loadSubsonic(signed);
    const first = await source.search("x");
    expect(first.tracks).toHaveLength(50);
    expect(first.continuation).toBe("50");
    const next = await source.search("x", { continuation: first.continuation });
    expect(calls[1].searchParams.get("songOffset")).toBe("50");
    expect(next.tracks.map((t: any) => t.id)).toEqual(["subsonic:t50", "subsonic:t51", "subsonic:t52"]);
    expect(next.continuation).toBeNull();
  });

  it("list pages every song by an empty search3 query", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${from + i}`, title: `T${from + i}` }));
    answers((_m, u) => ok({ searchResult3: { song: u.searchParams.get("songOffset") === "0" ? page(0, 500) : page(500, 2) } }));
    const { source } = await loadSubsonic(signed);
    const first = await (source as any).list({});
    expect(calls[0].pathname.endsWith("/search3")).toBe(true);
    expect(calls[0].searchParams.get("query")).toBe("");
    expect(calls[0].searchParams.get("songCount")).toBe("500");
    expect(first.tracks).toHaveLength(500);
    expect(first.continuation).toBe("500");
    const next = await (source as any).list({ continuation: "500" });
    expect(next.tracks.map((t: any) => t.id)).toEqual(["subsonic:t500", "subsonic:t501"]);
    expect(next.continuation).toBeNull();
  });

  it("playlists and a playlist's songs, a page at a time", async () => {
    const entries = Array.from({ length: 503 }, (_, i) => ({ id: `e${i}`, title: `E${i}` }));
    answers((m) => m === "getPlaylists" ? ok({ playlists: { playlist: [{ id: "pl1", name: "Road", songCount: 503, coverArt: "pl-1" }, { id: "x" }] } })
      : ok({ playlist: { id: "pl1", entry: entries } }));
    const { source } = await loadSubsonic(signed);
    const pls = await (source as any).playlists({});
    expect(pls.playlists).toHaveLength(1);
    expect(pls.playlists[0]).toMatchObject({ id: "pl1", title: "Road", count: 503 });
    expect(pls.playlists[0].thumbnail).toContain("getCoverArt");
    const p1 = await (source as any).playlist("pl1", {});
    expect(p1.tracks).toHaveLength(500);
    expect(p1.continuation).toBe("500");
    const p2 = await (source as any).playlist("pl1", { continuation: "500" });
    expect(p2.tracks.map((t: any) => t.id)).toEqual(["subsonic:e500", "subsonic:e501", "subsonic:e502"]);
    expect(p2.continuation).toBeNull();
  });

  it("home is the newest and the most played albums, and random songs, one request each", async () => {
    answers((m, u) => m === "getAlbumList2" && u.searchParams.get("type") === "newest"
        ? ok({ albumList2: { album: [{ id: "al1", name: "25", artist: "Adele", year: 2015, coverArt: "al-1" }, { id: "al2" }] } })
      : m === "getAlbumList2" ? ok({ albumList2: {} })
      : m === "getRandomSongs" ? ok({ randomSongs: { song: [{ id: "r1", title: "R" }] } })
      : ok({}));
    const { source } = await loadSubsonic(signed);
    const home = await (source as any).home({});
    expect(home.shelves.map((x: any) => [x.id, x.title])).toEqual([["recent", "Recently added"], ["random", "Random"]]);
    expect(home.shelves[0].items).toEqual([{ type: "album", id: "al1", title: "25", artists: ["Adele"], year: 2015,
                                            thumbnail: expect.stringMatching(/getCoverArt\?id=al-1/) }]);
    expect(home.shelves[1].items.map((t: any) => t.id)).toEqual(["subsonic:r1"]);
    const lists = calls.filter((u) => u.pathname.endsWith("/getAlbumList2"));
    expect(lists.map((u) => [u.searchParams.get("type"), u.searchParams.get("size")])).toEqual([["newest", "20"], ["frequent", "20"]]);
    expect(calls.some((u) => u.pathname.endsWith("/getAlbum"))).toBe(false);
  });

  it("browse lists artists, an artist's albums and an album's songs, a page at a time", async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ id: `ar${i}`, name: `A${i}` }));
    answers((m) => m === "getArtists" ? ok({ artists: { index: [{ name: "A", artist: many.slice(0, 300) }, { name: "B", artist: [...many.slice(300), { id: "x" }] }] } })
      : m === "getArtist" ? ok({ artist: { id: "ar1", album: [{ id: "al1", name: "25", year: 2015 }, { id: "al0", name: "" }] } })
      : ok({ album: { id: "al1", song: [{ id: "s1", title: "Hello" }] } }));
    const { source } = await loadSubsonic(signed);
    const p1 = await (source as any).browse({});
    expect(p1.artists).toHaveLength(500);
    expect(p1.artists[0]).toEqual({ id: "ar0", title: "A0" });
    expect(p1).toMatchObject({ total: 501, continuation: "500" });
    const p2 = await (source as any).browse({ continuation: "500" });
    expect(p2.artists).toEqual([{ id: "ar500", title: "A500" }]);
    expect(p2.continuation).toBeNull();
    const albums = await (source as any).browse({ artist: "ar1" });
    expect(calls.at(-1)!.searchParams.get("id")).toBe("ar1");
    expect(albums.albums).toEqual([{ id: "al1", title: "25" }]);
    const songs = await (source as any).browse({ album: "al1" });
    expect(calls.at(-1)!.pathname.endsWith("/getAlbum")).toBe(true);
    expect(songs.tracks.map((t: any) => t.id)).toEqual(["subsonic:s1"]);
  });

  it("a password signs every call with a fresh salt", async () => {
    answers((m) => (m === "getSong" ? ok({ song: SONG }) : ok({ searchResult3: {} })));
    const { source } = await loadSubsonic(signed);
    await source.search("a");
    await source.search("b");
    const stream = new URL((await source.resolveStream("subsonic:tr-1")).url);
    expect(calls.at(-1)!.href).toBe(stream.href);
    const signs = calls.map((u) => u.searchParams);
    for (const p of signs) {
      expect(p.get("v")).toBe("1.16.1");
      expect(p.get("c")).toBe("melo");
      expect(p.get("f")).toBe("json");
      expect(p.get("u")).toBe("me");
      expect(p.get("s")).toMatch(/^[0-9a-f]{12}$/);
      expect(p.get("t")).toBe(md5hex(PASSWORD + p.get("s")));
      expect(p.has("p")).toBe(false);
      expect(p.has("apiKey")).toBe(false);
    }
    expect(new Set(signs.map((p) => p.get("s"))).size).toBe(signs.length);
  });

  it("an API key replaces user and token", async () => {
    answers((m) => (m === "getSong" ? ok({ song: SONG }) : ok({ searchResult3: { song: [SONG] } })));
    const { source } = await loadSubsonic({ ...signed, apiKey: API_KEY });
    const r = await source.search("a");
    const stream = new URL((await source.resolveStream("subsonic:tr-1")).url);
    const cover = new URL(await source.signUrl(r.tracks[0].thumbnail));
    for (const p of [...calls, stream, cover].map((u) => u.searchParams)) {
      expect(p.get("apiKey")).toBe(API_KEY);
      expect(p.get("v")).toBe("1.16.1");
      for (const k of ["u", "t", "s", "p"]) expect(p.has(k)).toBe(false);
    }
  });

  it("resolveStream asks for the original", async () => {
    answers(() => ok({ song: SONG }));
    const { source } = await loadSubsonic(signed);
    const r = await source.resolveStream("subsonic:tr-1");
    expect(calls.map((u) => u.pathname)).toEqual(["/rest/getSong", "/rest/stream"]);
    expect(calls[0].searchParams.get("id")).toBe("tr-1");
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe(`${SERVER}/rest/stream`);
    expect(u.searchParams.get("id")).toBe("tr-1");
    expect(u.searchParams.get("format")).toBe("raw");
    expect(u.searchParams.get("maxBitRate")).toBe("0");
    expect(r).toMatchObject({ ext: "flac", mime: "audio/flac", duration: 295, title: "Hello", channel: "Adele" });
  });

  it("ALAC asks for the original", async () => {
    answers((_m, u) => ok({ song: u.searchParams.get("id") === "alac"
      ? { ...SONG, id: "alac", suffix: "m4a", contentType: "audio/mp4", bitDepth: 16 }
      : { ...SONG, id: "aac", suffix: "m4a", contentType: "audio/mp4", bitDepth: 0, bitRate: 256 } }));
    const { source } = await loadSubsonic(signed);
    const alac = await source.resolveStream("subsonic:alac");
    expect(new URL(alac.url).searchParams.get("format")).toBe("raw");
    expect(alac.mime).toBe("audio/mp4");
    expect(alac.ext).toBeUndefined();
    expect(alac.quality).toMatchObject({ codec: "alac", lossless: true, bitDepth: 16 });
    const aac = await source.resolveStream("subsonic:aac");
    expect(new URL(aac.url).searchParams.get("format")).toBe("raw");
    expect(aac).toMatchObject({ ext: "m4a", mime: "audio/mp4" });
    expect(aac.quality).toMatchObject({ codec: "aac", lossless: false, bitrate: 256 });
    expect(aac.quality.bitDepth).toBeUndefined();
  });

  const NAVIDROME_AAC = { ...SONG, id: "aac", suffix: "m4a", contentType: "audio/mp4", bitRate: 259, samplingRate: 48000, bitDepth: 16 };
  const decision = (codec: string) => ok({ transcodeDecision: { canDirectPlay: true,
    sourceStream: { protocol: "http", container: "m4a", codec, audioChannels: 2, audioBitrate: 568000, audioSamplerate: 44100 } } });

  it("an AAC file with a bit depth plays as AAC", async () => {
    answers((m) => (m === "getTranscodeDecision" ? decision("aac") : ok({ song: NAVIDROME_AAC })));
    const { source } = await loadSubsonic(signed);
    const r = await source.resolveStream("subsonic:aac");
    expect(r.ext).toBe("m4a");
    expect(r.quality).toMatchObject({ codec: "aac", lossless: false, bitrate: 259 });
    expect(r.quality.bitDepth).toBeUndefined();
  });

  it("an MP4 file's codec is the server's word", async () => {
    answers((m, u) => (m === "getTranscodeDecision"
      ? decision(u.searchParams.get("mediaId") === "alac" ? "alac" : "aac")
      : ok({ song: { ...NAVIDROME_AAC, id: u.searchParams.get("id"), bitRate: u.searchParams.get("id") === "alac" ? 500 : 700 } })));
    const { source } = await loadSubsonic(signed);
    const alac = await source.resolveStream("subsonic:alac");
    expect(alac.quality).toMatchObject({ codec: "alac", lossless: true, bitDepth: 16 });
    expect(alac.ext).toBeUndefined();
    const asked = calls.find((u) => u.pathname.endsWith("/getTranscodeDecision"))!;
    expect(asked.searchParams.get("mediaId")).toBe("alac");
    expect(asked.searchParams.get("mediaType")).toBe("song");
    expect(inits.find((i) => i.url.endsWith("getTranscodeDecision"))?.method).toBe("POST");
    expect((await source.resolveStream("subsonic:aac")).quality).toMatchObject({ codec: "aac", lossless: false });
  });

  it("without the server's word, an MP4 file is ALAC only past the most AAC carries", async () => {
    answers((m, u) => (m === "getTranscodeDecision"
      ? { "subsonic-response": { status: "failed", error: { code: 0, message: "not implemented" } } }
      : ok({ song: { ...NAVIDROME_AAC, id: u.searchParams.get("id"), bitRate: u.searchParams.get("id") === "alac" ? 1411 : 259 } })));
    const { source } = await loadSubsonic(signed);
    expect((await source.resolveStream("subsonic:aac")).quality).toMatchObject({ codec: "aac", lossless: false });
    expect((await source.resolveStream("subsonic:alac")).quality).toMatchObject({ codec: "alac", lossless: true });
    expect((await source.resolveStream("subsonic:aac")).quality.codec).toBe("aac");
  });

  describe("a file melo asks the server to convert", () => {
    const MPC = { ...SONG, id: "mpc", suffix: "mpc", contentType: "audio/x-musepack", bitRate: 93, samplingRate: 44100, bitDepth: 0,
                  replayGain: undefined };
    const TAK = { ...SONG, id: "tak", suffix: "tak", contentType: "audio/x-tak", bitRate: 850, samplingRate: 44100, bitDepth: 16,
                  replayGain: undefined };
    const turnedTo = (codec: string, container: string, extra: Record<string, unknown> = {}) => ok({ transcodeDecision: {
      canDirectPlay: false, canTranscode: true, transcodeParams: "jwt.of.it",
      sourceStream: { protocol: "http", container: "mpc", codec: "musepack8", audioChannels: 2, audioBitrate: 96000, audioSamplerate: 44100 },
      transcodeStream: { protocol: "http", container, codec, audioChannels: 2, audioBitrate: 96000, audioSamplerate: 48000, ...extra } } });

    it("the decision names the stream: its params, signed, and its real figures", async () => {
      let profile: any;
      answers((m, u) => m === "getTranscodeDecision" ? turnedTo("opus", "ogg") : ok({ song: u.searchParams.get("id") === "mpc" ? MPC : SONG }));
      const real = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
        if (String(input).includes("getTranscodeDecision")) profile = JSON.parse(init.body);
        return (real as any)(input, init);
      }) as any;
      const { source } = await loadSubsonic(signed);
      const r = await source.resolveStream("subsonic:mpc", { transcode: { codec: "opus", bitrate: 192 } });
      const u = new URL(r.url);
      expect(u.origin + u.pathname).toBe(`${SERVER}/rest/getTranscodeStream`);
      expect(Object.fromEntries(u.searchParams)).toMatchObject({ mediaId: "mpc", mediaType: "song", transcodeParams: "jwt.of.it", u: "me" });
      expect(u.searchParams.get("t")).toBeTruthy();
      expect(profile).toMatchObject({ name: "melo", maxTranscodingAudioBitrate: 192000,
                                      transcodingProfiles: [{ container: "ogg", audioCodec: "opus", protocol: "http" }] });
      expect(r).toMatchObject({ ext: "opus", mime: "audio/ogg", duration: 295,
                                quality: { codec: "opus", lossless: false, bitrate: 96, sampleRate: 48000, channels: 2, estimated: true } });
    });

    it("FLAC is asked first and Opus is taken when the server has no FLAC", async () => {
      let profile: any;
      answers((m, u) => m === "getTranscodeDecision" ? turnedTo("opus", "ogg") : ok({ song: u.searchParams.get("id") === "tak" ? TAK : SONG }));
      const real = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
        if (String(input).includes("getTranscodeDecision")) profile = JSON.parse(init.body);
        return (real as any)(input, init);
      }) as any;
      const { source } = await loadSubsonic(signed);
      const r = await source.resolveStream("subsonic:tak", { transcode: { codec: "flac" } });
      expect(profile.transcodingProfiles.map((p: any) => p.audioCodec)).toEqual(["flac", "opus"]);
      expect(r.quality).toMatchObject({ codec: "opus", lossless: false });
      answers((m) => m === "getTranscodeDecision" ? turnedTo("flac", "flac", { audioBitdepth: 16 }) : ok({ song: TAK }));
      expect((await source.resolveStream("subsonic:tak", { transcode: { codec: "flac" } })))
        .toMatchObject({ ext: "flac", mime: "audio/flac", quality: { codec: "flac", lossless: true, bitDepth: 16, sampleRate: 48000 } });
    });

    it("a server that cannot convert says so", async () => {
      answers((m) => m === "getTranscodeDecision" ? ok({ transcodeDecision: { canDirectPlay: false, canTranscode: false,
        errorReason: "no compatible playback profile found" } }) : ok({ song: MPC }));
      const { source } = await loadSubsonic(signed);
      await expect(source.resolveStream("subsonic:mpc", { transcode: { codec: "opus", bitrate: 192 } }))
        .rejects.toThrow("Subsonic: the server cannot convert this song: no compatible playback profile found");
    });

    it("without the transcoding extension, stream converts and its type is checked", async () => {
      const noDecision = { "subsonic-response": { status: "failed", error: { code: 0, message: "not implemented" } } };
      answers((m, u) => m === "getTranscodeDecision" ? noDecision
        : m === "stream" ? new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": u.searchParams.get("format") === "opus" ? "audio/ogg" : "audio/x-musepack" } })
        : ok({ song: MPC }));
      const { source } = await loadSubsonic(signed);
      const r = await source.resolveStream("subsonic:mpc", { transcode: { codec: "opus", bitrate: 192 } });
      const u = new URL(r.url);
      expect(u.pathname).toBe("/rest/stream");
      expect(Object.fromEntries(u.searchParams)).toMatchObject({ id: "mpc", format: "opus", maxBitRate: "192" });
      expect(r).toMatchObject({ ext: "opus", mime: "audio/ogg", quality: { codec: "opus", estimated: true } });
      answers((m) => m === "getTranscodeDecision" ? noDecision
        : m === "stream" ? new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "audio/x-musepack" } }) : ok({ song: MPC }));
      await expect(source.resolveStream("subsonic:mpc", { transcode: { codec: "opus", bitrate: 192 } }))
        .rejects.toThrow("Subsonic: the server cannot convert this song");
    });

    it("TAK and Musepack name their codecs", async () => {
      answers((_m, u) => ok({ song: u.searchParams.get("id") === "tak" ? TAK : MPC }));
      const { source } = await loadSubsonic(signed);
      expect((await source.resolveStream("subsonic:tak")).quality).toMatchObject({ codec: "tak", lossless: true, bitDepth: 16 });
      expect((await source.resolveStream("subsonic:mpc")).quality).toMatchObject({ codec: "musepack", lossless: false });
    });
  });

  const GONE = { "subsonic-response": { status: "failed", version: "1.16.1", type: "navidrome", openSubsonic: true,
    error: { code: 0, message: "Internal Server Error: open /music/Doomed/01 Doomed Song.flac: no such file or directory" } } };

  it("a song whose file is gone says so", async () => {
    answers((m) => (m === "stream" ? GONE : ok({ song: SONG })));
    const { source } = await loadSubsonic(signed);
    const e = await source.resolveStream("subsonic:tr-1").catch((x) => x);
    expect(e.message).toBe("Subsonic: the server has no such song");
    const probe = inits.find((i) => i.url.endsWith("/stream"))!;
    expect(probe.range).toBe("bytes=0-0");
    answers((m) => (m === "stream" ? new Response("", { status: 404 }) : ok({ song: SONG })));
    await expect(source.resolveStream("subsonic:tr-1")).rejects.toThrow("Subsonic: the server has no such song");
  });

  it("a stream that answers with audio plays", async () => {
    answers((m) => (m === "stream"
      ? new Response(new Uint8Array([0x66]), { status: 206, headers: { "content-type": "audio/flac", "content-range": "bytes 0-0/9" } })
      : ok({ song: SONG })));
    const { source } = await loadSubsonic(signed);
    expect((await source.resolveStream("subsonic:tr-1")).ext).toBe("flac");
  });

  it("a stream refused for another reason names the server's message", async () => {
    answers((m) => (m === "stream"
      ? { "subsonic-response": { status: "failed", error: { code: 50, message: "Not allowed to stream" } } } : ok({ song: SONG })));
    const { source } = await loadSubsonic(signed);
    await expect(source.resolveStream("subsonic:tr-1")).rejects.toThrow("Subsonic: Not allowed to stream");
  });

  it("quality carries the server's figures and replay gain", async () => {
    answers(() => ok({ song: SONG }));
    const { source } = await loadSubsonic(signed);
    const { quality } = await source.resolveStream("subsonic:tr-1");
    const want = {
      codec: "flac", bitrate: 1017, sampleRate: 96000, channels: 2, bitDepth: 24, lossless: true,
      loudness: -10.5, peak: 0.98, albumLoudness: -9.75, albumPeak: 1, estimated: false,
    };
    expect(quality).toEqual(want);
    expect(normalizeQuality(quality)).toEqual(want);
  });

  it("baseGain and fallbackGain leave the loudness as stated", async () => {
    answers(() => ok({ song: { ...SONG, suffix: "opus",
                               replayGain: { trackGain: 2.5, trackPeak: 0.5, baseGain: -3, fallbackGain: -6 } } }));
    const { source } = await loadSubsonic(signed);
    expect((await source.resolveStream("subsonic:tr-1")).quality).toMatchObject({ loudness: -20.5, peak: 0.5 });
    answers(() => ok({ song: { ...SONG, replayGain: { baseGain: -3, fallbackGain: -6 } } }));
    expect((await source.resolveStream("subsonic:tr-1")).quality.loudness).toBeUndefined();
  });

  it("an all-zero replay gain is no loudness", async () => {
    answers(() => ok({ song: { id: "x", title: "X", suffix: "flac",
                               replayGain: { trackGain: 0, trackPeak: 0, albumGain: 0, albumPeak: 0 } } }));
    const { source } = await loadSubsonic(signed);
    expect((await source.resolveStream("subsonic:x")).quality).toEqual({ codec: "flac", lossless: true, estimated: false });
  });

  it.each([["mp3", "mp3", false], ["opus", "opus", false], ["ogg", "vorbis", false], ["wav", "wav", true],
           ["aiff", "aiff", true], ["wv", "wavpack", true]])
    ("suffix %s is codec %s", async (suffix, codec, lossless) => {
      answers(() => ok({ song: { id: "x", title: "X", suffix } }));
      const { source } = await loadSubsonic(signed);
      expect((await source.resolveStream("subsonic:x")).quality).toEqual({ codec, lossless, estimated: false });
    });

  it("a wrong password names itself", async () => {
    answers(() => ({ "subsonic-response": { status: "failed", version: "1.16.1",
                                             error: { code: 40, message: "Wrong username or password." } } }));
    const { source, logs } = await loadSubsonic(signed);
    const errs = [await source.search("a").catch((e: Error) => e), await source.resolveStream("subsonic:tr-1").catch((e: Error) => e)];
    for (const e of errs) expect(e).toEqual(Object.assign(new Error("Subsonic: Wrong username or password."), { setting: "password" }));
    expect(logs.join("\n")).not.toContain(PASSWORD);
  });

  it.each([[40, signed], [41, signed], [44, { ...signed, apiKey: API_KEY }]])
    ("a refused sign-in (%i) is not sent again until the settings change", async (code, start) => {
      let good = "";
      answers((m, u) => (u.searchParams.get("apiKey") === good || md5hex(good + u.searchParams.get("s")) === u.searchParams.get("t")
        ? ok({ searchResult3: { song: [SONG] }, song: SONG })
        : { "subsonic-response": { status: "failed", error: { code, message: "Wrong username or password." } } }));
      const values = { ...start };
      const { source } = await loadSubsonic(values);
      const first: Error & { setting?: string } = await source.search("a").catch((e: Error) => e);
      expect(first.message).toMatch(/^Subsonic: /);
      expect(first.setting).toBe(code === 40 ? "password" : "apiKey");
      await expect(source.search("b")).rejects.toMatchObject({ setting: first.setting });
      for (const call of [() => source.search("b"), () => source.resolveStream("subsonic:tr-1"),
                          () => source.signUrl(`${SERVER}/rest/getCoverArt?id=al-9&size=600`)])
        await expect(call()).rejects.toThrow(first.message);
      expect(calls).toHaveLength(1);
      for (const change of [{ password: "other" }, { user: "you" }, { apiKey: "k2" }, { server: "http://192.168.1.6:4533" }]) {
        Object.assign(values, change);
        await expect(source.search("a")).rejects.toThrow(first.message);
        await expect(source.search("a")).rejects.toThrow(first.message);
      }
      expect(calls).toHaveLength(5);
      good = "right";
      Object.assign(values, { password: "right", apiKey: "" });
      expect((await source.search("a")).tracks).toHaveLength(1);
      expect(calls).toHaveLength(6);
    });

  it("a stream is not signed with a sign-in refused while its song was looked up", async () => {
    const values = { ...signed };
    answers((m) => (m === "getSong" ? ok({ song: SONG })
      : { "subsonic-response": { status: "failed", error: { code: 40, message: "Wrong username or password." } } }));
    const { source } = await loadSubsonic(values);
    await expect(source.search("a")).rejects.toThrow(/Wrong username/);
    values.password = "next";
    answers((m) => { if (m === "getSong") values.password = PASSWORD; return ok({ song: SONG }); });
    await expect(source.resolveStream("subsonic:tr-1")).rejects.toThrow(/^Subsonic: Wrong username or password\.$/);
  });

  it("a server error that echoes the request names no credential", async () => {
    const echo = (u: URL) => ({ "subsonic-response": { status: "failed",
      error: { code: 10, message: `Bad request: ${u.pathname}?${u.search.slice(1)} for ${PASSWORD}` } } });
    answers((_m, u) => echo(u));
    const signedIn = await loadSubsonic(signed);
    const e1: Error = await signedIn.source.search("x").catch((x: Error) => x);
    const p = calls[0].searchParams;
    expect(e1.message).toMatch(/^Subsonic: Bad request: \/rest\/search3\?/);
    for (const secret of [p.get("t")!, p.get("s")!, PASSWORD]) expect(e1.message).not.toContain(secret);
    expect(e1.message).toContain("…");
    answers((_m, u) => ({ "subsonic-response": { status: "failed",
      error: { code: 44, message: `invalid key ${u.searchParams.get("apiKey")}` } } }));
    const keyed = await loadSubsonic({ ...signed, apiKey: API_KEY });
    expect((await keyed.source.search("x").catch((x: Error) => x)).message).toBe("Subsonic: invalid key …");
    const odd = "k+y/with=signs and space";
    answers((_m, u) => ({ "subsonic-response": { status: "failed",
      error: { code: 44, message: `bad ${u.search} raw ${u.searchParams.get("apiKey")} uri ${encodeURIComponent(odd)}` } } }));
    const oddKeyed = await loadSubsonic({ ...signed, apiKey: odd });
    const e3 = (await oddKeyed.source.search("x").catch((x: Error) => x)).message;
    for (const leak of [odd, encodeURIComponent(odd), new URLSearchParams({ k: odd }).toString().slice(2)])
      expect(e3).not.toContain(leak);
  });

  it("a server that refuses token sign-in names the API key", async () => {
    answers(() => ({ "subsonic-response": { status: "failed",
      error: { code: 41, message: "Token authentication not supported for LDAP users." } } }));
    const { source } = await loadSubsonic(signed);
    const e: Error = await source.search("x").catch((x: Error) => x);
    expect(e.message).toMatch(/^Subsonic: .*API key/);
    expect(calls).toHaveLength(1);
    for (const u of calls) expect(u.searchParams.has("p")).toBe(false);
  });

  it("a user and password in the server address are refused", async () => {
    globalThis.fetch = vi.fn() as any;
    const { source } = await loadSubsonic({ ...signed, server: "https://u:p@music.example.com/" });
    await expect(source.search("x")).rejects.toThrow(/^Subsonic: put the user and password in their own fields\.$/);
    await expect(source.signUrl("https://music.example.com/rest/getCoverArt?id=1")).rejects.toThrow(/own fields/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("a server that does not answer leaves its link out of the error", async () => {
    globalThis.fetch = vi.fn(async (input: any) => { throw new TypeError(`Failed to parse URL from ${input}`); }) as any;
    const { source } = await loadSubsonic({ ...signed, apiKey: API_KEY });
    const e: Error = await source.search("a").catch((x: Error) => x);
    expect(e.message).toMatch(/^Subsonic: /);
    expect(e.message).not.toContain(API_KEY);
    expect(e.message).not.toContain("t=");
  });

  it("before the keyring answers, or without a user, it sends nothing", async () => {
    globalThis.fetch = vi.fn() as any;
    for (const [values, msg] of [[{ server: SERVER, user: "me" }, /^Subsonic: the keyring has not answered yet\. Unlock it, then try again\.$/],
                                 [{ ...signed, user: "" }, /^Subsonic: no user set\.$/]] as const) {
      const { source } = await loadSubsonic(values as any);
      await expect(source.search("a")).rejects.toThrow(msg);
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("check signs in with a ping and names the user; without a server or user it names the setting", async () => {
    answers(() => ok({}));
    const { source } = await loadSubsonic(signed);
    expect(await (source as any).check()).toEqual({ ok: true, account: "me" });
    expect(calls.map((u) => u.pathname)).toEqual(["/rest/ping"]);
    expect(await ((await loadSubsonic({ server: SERVER, apiKey: API_KEY })).source as any).check()).toEqual({ ok: true });
    for (const [values, setting] of [[{ ...signed, server: "" }, "server"], [{ ...signed, user: "" }, "user"]] as const) {
      const e = await ((await loadSubsonic(values as any)).source as any).check().catch((x: any) => x);
      expect(e.setting).toBe(setting);
    }
  });

  it("sends a read password or API key while the other is unread", async () => {
    answers(() => ok({ searchResult3: { song: [SONG] } }));
    await (await loadSubsonic({ server: SERVER, user: "me", password: PASSWORD })).source.search("a");
    expect(calls).toHaveLength(1);
    expect(calls[0].searchParams.get("t")).toBe(md5hex(PASSWORD + calls[0].searchParams.get("s")));
    answers(() => ok({ searchResult3: { song: [SONG] } }));
    await (await loadSubsonic({ server: SERVER, apiKey: API_KEY })).source.search("a");
    expect(calls).toHaveLength(1);
    expect(calls[0].searchParams.get("apiKey")).toBe(API_KEY);
    globalThis.fetch = vi.fn() as any;
    await expect((await loadSubsonic({ server: SERVER, user: "me", password: "" })).source.search("a"))
      .rejects.toThrow(/^Subsonic: the keyring has not answered yet\./);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("a user with no password signs in with an empty one", async () => {
    answers(() => ok({ searchResult3: { song: [SONG] } }));
    const { source } = await loadSubsonic({ ...signed, password: "" });
    await source.search("a");
    expect(calls).toHaveLength(1);
    const q = calls[0].searchParams;
    expect(q.get("u")).toBe("me");
    expect(q.get("t")).toBe(md5hex("" + q.get("s")));
  });

  it("without a server it says so", async () => {
    globalThis.fetch = vi.fn() as any;
    const { source } = await loadSubsonic({ ...signed, server: "" });
    await expect(source.search("a")).rejects.toThrow(/^Subsonic: /);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe.skipIf(!HAS_PLUGIN)("Subsonic plugin in melo", () => {
  it("searches, plays and downloads from the typed server through the real host", async () => {
    const hostPath = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
    if (!existsSync(hostPath)) execSync("npm run build", { cwd: resolve(__dirname, "../..") });
    const flac = Buffer.from("fLaC-subsonic-original");
    const asked: URL[] = [];
    const web = createServer((q, r) => {
      const u = new URL(q.url!, "http://x");
      asked.push(u);
      const method = u.pathname.split("/").pop();
      if (u.searchParams.get("t") !== md5hex(PASSWORD + u.searchParams.get("s"))) {
        r.end(JSON.stringify({ "subsonic-response": { status: "failed", error: { code: 40, message: "Wrong username or password." } } }));
      } else if (method === "search3") r.end(JSON.stringify(ok({ searchResult3: { song: [SONG] } })));
      else if (method === "getSong") r.end(JSON.stringify(ok({ song: { ...SONG, id: u.searchParams.get("id") } })));
      else if (method === "getCoverArt") { r.setHeader("content-type", "image/png"); r.end("png"); }
      else if (method === "stream" && u.searchParams.get("id") === "moved") {
        r.writeHead(302, { location: "http://192.168.1.77:4533/rest/stream?id=moved" }); r.end();
      } else if (method === "stream") { r.setHeader("content-type", "audio/flac"); r.end(flac); }
      else { r.statusCode = 404; r.end(); }
    });
    await new Promise<void>((res) => web.listen(0, "127.0.0.1", res));
    const server = `http://127.0.0.1:${(web.address() as any).port}`;
    const tmp = tempDir("melo-subsonic-");
    try {
      mkdirSync(join(tmp, "plugins"), { recursive: true });
      cpSync(PLUGIN_DIR, join(tmp, "plugins", "opensubsonic"), { recursive: true });
      initPlugins({
        pluginsDir: join(tmp, "plugins"), pluginDataRoot: join(tmp, "plugin-data"), box: null, hostPath,
        enabled: { opensubsonic: true }, grants: { opensubsonic: { ...EMPTY_GRANTS, server: "server" } },
        onChanged: () => {},
        settingsFor: () => ({ server, user: "me", password: PASSWORD, apiKey: "" }),
      });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && listPlugins()[0]?.state !== "running") await new Promise((r) => setTimeout(r, 40));
      expect(sourceList()).toEqual([{ id: "opensubsonic", name: "Subsonic", pluginId: "opensubsonic",
                                      download: true, video: false, roles: ["stream", "catalogue", "library"], home: true }]);

      const row = (await pluginSearch("opensubsonic", "hello")).tracks[0];
      expect(row.id).toBe("subsonic:tr-1");
      expect(row.thumbnail).toBe(`${server}/rest/getCoverArt?id=al-9&size=600`);
      const port = Number(new URL(server).port);
      expect(pictureServers()).toEqual([{ sourceId: "opensubsonic", host: "127.0.0.1", port }]);
      const signedCover = await pluginSignPicture("opensubsonic", row.thumbnail);
      expect(new URL(signedCover).searchParams.get("t")).toMatch(/^[0-9a-f]{32}$/);
      expect(await (await fetch(signedCover)).text()).toBe("png");
      expect((await pluginResolveStream("opensubsonic", "subsonic:tr-1")).url.startsWith(`${server}/rest/stream?`)).toBe(true);

      setEnv({ dataDir: tmp, musicDir: tmp, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
      initLibrary(join(tmp, "dl"));
      addTrack({ id: "subsonic:tr-1", title: "Hello", channel: "Adele", duration: 295, thumbnail: "", source: "opensubsonic" });
      const hooks: PluginDownloadHooks = {
        resolve: (src, id) => pluginResolveStream(src, id),
        caps: (src) => sourceCapabilities(src),
        isPublic: (url, src) => downloadUrlAllowed(src, url),
      };
      expect(await downloadTrack("subsonic:tr-1", () => [], hooks)).toBe(true);
      const saved = getLibrary().tracks.find((t) => t.id === "subsonic:tr-1")!;
      expect(saved.fileName).toMatch(/\.flac$/);
      expect(readFileSync(join(tmp, "dl", saved.fileName!))).toEqual(flac);
      expect(asked.map((u) => u.pathname)).toEqual(["/rest/search3", "/rest/getCoverArt", "/rest/getSong", "/rest/stream",
                                                    "/rest/getSong", "/rest/stream", "/rest/stream"]);
      addTrack({ id: "subsonic:moved", title: "Moved", channel: "Adele", duration: 295, thumbnail: "", source: "opensubsonic" });
      expect(await downloadTrack("subsonic:moved", () => [], hooks)).toBe(false);
      expect(downloadError("subsonic:moved")).toMatch(/private address: 192\.168\.1\.77/);
    } finally {
      await _resetForTests();
      await videoProbesSettled();
      closeLibrary();
      web.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 20000);
});

describe.skipIf(!HAS_PLUGIN)("OpenSubsonic artist pages", () => {
  const rec = HAS_PLUGIN ? JSON.parse(readFileSync(resolve(__dirname, "../../test-fixtures/opensubsonic/artist-page.json"), "utf8")) : null;
  const SIGN = new Set(["u", "t", "s", "v", "c", "f", "apiKey"]);
  const replay = (_m: string, u: URL) => {
    const hit = rec.calls.find((r: any) => u.pathname.endsWith(r.path)
      && Object.entries(r.query).every(([k, v]) => u.searchParams.get(k) === v)
      && [...u.searchParams.keys()].every((k) => SIGN.has(k) || k in r.query));
    return hit ? hit.body : ok({});
  };

  it("credits a song's artists by id", async () => {
    answers(replay);
    const { source } = await loadSubsonic(signed);
    const r = await source.search(rec.query);
    expect(r.tracks[0].artists).toEqual([{ name: "Melo Test Band", id: rec.artistId }]);
  });

  it("credits a song without an artists list by its artistId, and one without either by name", () => {
    answers((m) => ok({ searchResult3: { song: [{ ...SONG, artistId: "ar-1" }, SONG] } }));
    return loadSubsonic(signed).then(async ({ source }) => {
      const r = await source.search("x");
      expect(r.tracks.map((t: any) => t.artists)).toEqual([[{ name: "Adele", id: "ar-1" }], ["Adele"]]);
    });
  });

  it("answers an artist's page: its albums, newest first; a server without top songs gives its albums' songs", async () => {
    answers(replay);
    const { source } = await loadSubsonic(signed);
    const a = await (source as any).artist(rec.artistId);
    expect(a.name).toBe("Melo Test Band");
    const songs = a.sections.find((x: any) => x.kind === "songs");
    expect(songs.title).toBe("Songs");
    expect(songs.items.map((t: any) => t.title)).toEqual(expect.arrayContaining(["First Light", "Copper Wire", "Paper Kite", "Low Tide", "Glass Harp"]));
    const albums = a.sections.find((x: any) => x.kind === "albums").items;
    expect(albums.map((x: any) => x.title).sort()).toEqual(["Harness", "Odd Formats"]);
    expect(albums.find((x: any) => x.id === rec.albumId).thumbnail).toMatch(new RegExp(`^${SERVER}/rest/getCoverArt\\?id=`));
    for (const x of albums) expect(x.thumbnail ?? "").not.toMatch(/[?&](t|s|u|apiKey)=/);
  });

  it("answers an album's songs with its title", async () => {
    answers(replay);
    const { source } = await loadSubsonic(signed);
    const al = await (source as any).album(rec.albumId, {});
    expect(al.title).toBe("Harness");
    expect(al.tracks.map((t: any) => t.title)).toEqual(["First Light", "Copper Wire", "Paper Kite", "Low Tide", "Glass Harp"]);
    expect(al.continuation).toBeNull();
  });
});
