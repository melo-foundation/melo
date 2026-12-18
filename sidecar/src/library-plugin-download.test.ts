import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { existsSync, readFileSync, rmSync, writeFileSync } from "fs";
import { basename, dirname, join } from "path";
import { pathToFileURL } from "url";
import { execFileSync } from "child_process";

const ytdlpCalls: string[][] = [];
vi.mock("./ytdlp", () => ({
  updateOnEvidence: async () => "skipped",
  ytdlp: vi.fn(async (args: string[]) => {
    ytdlpCalls.push(args);
    const out = args[args.indexOf("-o") + 1];
    writeFileSync(out.replace("%(ext)s", basename(dirname(out)) === "video" ? "webm" : "opus"), "ytdlp-bytes");
    return { stdout: "", stderr: "" };
  }),
}));

import { setEnv } from "./env";
import {
  initLibrary, closeLibrary, addTrack, getLibrary, getDownloadedUrl,
  downloadTrack, downloadVideo, downloadError, downloadedFile, DIRECT_TIMEOUTS, setPictureSigner, tagFile, setDownloadCopies,
  setCopyLength, keepTrackLength, type PluginDownloadHooks,
} from "./library";
import { tempDir } from "./test-temp";

let root: string;
let haveFfmpeg = false;
try { execFileSync("ffmpeg", ["-hide_banner", "-version"], { stdio: "pipe" }); haveFfmpeg = true; } catch { }
const origFetch = globalThis.fetch;

beforeEach(() => {
  ytdlpCalls.length = 0;
  root = tempDir("melo-plugdl-");
  setEnv({ dataDir: root, musicDir: root, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
  initLibrary(join(root, "dl"));
});

afterEach(() => {
  globalThis.fetch = origFetch;
  closeLibrary();
  rmSync(root, { recursive: true, force: true });
});

describe("plugin track downloads through general download path", () => {
  it("downloads a direct https:// plugin stream using a Windows-safe stem for colon IDs", async () => {
    const id = "sc:123456789";
    addTrack({ id, title: "Cloud Song", channel: "Artist", duration: 180, thumbnail: "", source: "soundcloud",
               pageUrl: "https://soundcloud.com/artist/cloud-song" });

    const payload = Buffer.from("ID3-fake-mp3-data");
    globalThis.fetch = vi.fn(async () => new Response(payload, {
      status: 200,
      headers: { "content-type": "audio/mpeg", "content-length": String(payload.length) },
    })) as any;

    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "SoundCloud" }),
      isPublic: async () => true,
      resolve: async () => ({ url: "https://cf-media.sndcdn.com/stream.mp3" }),
    };

    expect(await downloadTrack(id, () => [], hooks)).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === id)!;
    expect(t.downloaded).toBe(true);
    expect(t.source).toBe("soundcloud");
    expect(t.pageUrl).toBe("https://soundcloud.com/artist/cloud-song");
    expect(t.fileName).toMatch(/^p-sc-123456789-[0-9a-f]{16}\.mp3$/);
    expect(t.fileName).not.toContain(":");
    expect(readFileSync(join(root, "dl", t.fileName!))).toEqual(payload);
    expect(getDownloadedUrl(id)).toMatch(/^file:\/\//);
    expect(ytdlpCalls.length).toBe(0);
  });

  it.each([
    ["wma", "application/octet-stream", ".wma"], ["aiff", undefined, ".aiff"], ["aif", undefined, ".aif"],
    ["ape", undefined, ".ape"], ["wv", undefined, ".wv"], ["dsf", undefined, ".dsf"], ["dff", undefined, ".dff"],
    ["mka", undefined, ".mka"],
    [undefined, "audio/x-ms-wma", ".wma"], [undefined, "audio/x-ape", ".ape"], [undefined, "audio/x-wavpack", ".wv"],
    [undefined, "audio/aiff", ".aiff"], [undefined, "audio/x-aiff", ".aiff"], [undefined, "audio/dsf", ".dsf"],
    ["exe", "application/octet-stream", ".m4a"],
  ])("a plugin's %s file (%s) is saved as %s and left untagged", async (ext, type, want) => {
    const id = "jellyfin:2bd5efa76f8e08864cc9790347566f74";
    addTrack({ id, title: "Song", channel: "Artist", duration: 180, thumbnail: "", source: "jellyfin" });
    const payload = Buffer.from("original-bytes");
    globalThis.fetch = vi.fn(async () => new Response(payload, { status: 200, headers: type ? { "content-type": type } : {} })) as any;
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "Jellyfin" }),
      isPublic: async () => true,
      resolve: async () => ({ url: "http://192.168.1.5:8096/Audio/2bd5/stream?static=true", ...(ext ? { ext } : {}) }),
    };
    expect(await downloadTrack(id, () => [], hooks)).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === id)!;
    expect(t.fileName!.endsWith(want)).toBe(true);
    expect(readFileSync(join(root, "dl", t.fileName!))).toEqual(payload);
    expect(downloadedFile(join(root, "dl"), t.fileName!.slice(0, -want.length))).toBe(t.fileName);
    if (want === ".m4a") return;
    const errors = vi.spyOn(console, "error");
    expect(await tagFile(id)).toBe(false);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    expect(t.fileName!.endsWith(want)).toBe(true);
  });

  describe("a file melo cannot play", () => {
    const id = "jellyfin:2bd5efa76f8e08864cc9790347566f74";
    const takHooks = (convert: ((t: { codec: string }) => { url: string; ext?: string; mime?: string }) | null) => {
      const asked: unknown[] = [];
      const hooks: PluginDownloadHooks = {
        caps: () => ({ running: true, download: true, video: false, name: "Jellyfin" }),
        isPublic: async () => true,
        resolve: async (_s, _id, o) => {
          asked.push(o?.transcode ?? null);
          return o?.transcode && convert ? convert(o.transcode) : { url: "http://192.168.1.5:8096/Audio/2bd5/stream?static=true", ext: "tak" };
        },
      };
      return { hooks, asked };
    };
    beforeEach(() => {
      addTrack({ id, title: "Song", channel: "Artist", duration: 180, thumbnail: "", source: "jellyfin" });
      globalThis.fetch = vi.fn(async (u: string) => new Response(Buffer.from(String(u)), { status: 200 })) as any;
    });
    afterEach(() => setDownloadCopies(null));

    it("is saved as the server's conversion, with the converted format's extension", async () => {
      const { hooks, asked } = takHooks((t) => ({ url: `http://192.168.1.5:8096/Audio/2bd5/universal?c=${t.codec}`, ext: t.codec }));
      expect(await downloadTrack(id, () => [], hooks)).toBe(true);
      const t = getLibrary().tracks.find((x) => x.id === id)!;
      expect(t.fileName!.endsWith(".flac")).toBe(true);
      expect(readFileSync(join(root, "dl", t.fileName!), "utf8")).toContain("universal?c=flac");
      expect(asked).toEqual([null, { codec: "flac" }]);
    });

    it("a plain download saves the copy that plays: the server's conversion when it ranks first", async () => {
      setDownloadCopies(() => [{ key: `jellyfin:${id}`, source: "jellyfin", id }, { key: "youtube:dQw4w9WgXcQ", source: "youtube", id: "dQw4w9WgXcQ" }]);
      const { hooks, asked } = takHooks((t) => ({ url: `http://x/${t.codec}`, ext: t.codec }));
      expect(await downloadTrack(id, () => [async () => []], hooks)).toBe(true);
      expect(ytdlpCalls).toEqual([]);
      expect(asked).toEqual([null, { codec: "flac" }]);
      expect(getLibrary().tracks.find((x) => x.id === id)!.fileName!.endsWith(".flac")).toBe(true);
    });

    it("a plain download saves the song's next copy when the server does not convert it", async () => {
      setDownloadCopies(() => [{ key: `jellyfin:${id}`, source: "jellyfin", id }, { key: "youtube:dQw4w9WgXcQ", source: "youtube", id: "dQw4w9WgXcQ" }]);
      const { hooks, asked } = takHooks(null);
      expect(await downloadTrack(id, () => [async () => []], hooks)).toBe(true);
      expect(ytdlpCalls.map((a) => a.at(-1))).toEqual(["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
      expect(asked).toEqual([null, { codec: "flac" }]);
      expect(getLibrary().tracks.find((x) => x.id === id)!.fileFrom).toBe("youtube:dQw4w9WgXcQ");
    });

    it("a copy picked to download from is converted, never swapped", async () => {
      setDownloadCopies(() => [{ key: "youtube:dQw4w9WgXcQ", source: "youtube", id: "dQw4w9WgXcQ" }]);
      const { hooks, asked } = takHooks((t) => ({ url: `http://x/${t.codec}`, ext: t.codec }));
      expect(await downloadTrack(id, () => [], hooks, { key: `jellyfin:${id}`, source: "jellyfin", id })).toBe(true);
      expect(ytdlpCalls).toEqual([]);
      expect(asked).toEqual([null, { codec: "flac" }]);
    });

    it("says it cannot be saved when the server does not convert it", async () => {
      const { hooks } = takHooks(null);
      expect(await downloadTrack(id, () => [], hooks)).toBe(false);
      expect(downloadError(id)).toBe("Can't save this song: melo can't play TAK, and Jellyfin didn't convert it");
      expect(getLibrary().tracks.find((x) => x.id === id)!.downloaded).toBe(false);
    });
  });

  it("copies a local file:// plugin stream atomically into the download folder", async () => {
    const srcFile = join(root, "source.flac");
    writeFileSync(srcFile, "fLaC-audio");
    const id = "localplug:42";
    addTrack({ id, title: "Local Flac", channel: "A", duration: 60, thumbnail: "", source: "localplug" });

    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "Local" }),
      isPublic: async () => true,
      resolve: async () => ({ url: pathToFileURL(srcFile).toString() }),
    };

    expect(await downloadTrack(id, () => [], hooks)).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === id)!;
    expect(t.downloaded).toBe(true);
    expect(t.fileName).toMatch(/\.flac$/);
    expect(existsSync(join(root, "dl", t.fileName!))).toBe(true);
  });

  it.skipIf(!haveFfmpeg)("a stored file's length goes to its copy, and a track without one keeps it", async () => {
    const srcFile = join(root, "source.flac");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=3", srcFile], { stdio: "pipe" });
    const id = "great-78:bm";
    addTrack({ id, title: "Blue Moon", channel: "A", duration: 0, thumbnail: "", source: "great-78" });
    const heard: Array<[string, number]> = [];
    setCopyLength((key, seconds) => { heard.push([key, seconds]); keepTrackLength(id, seconds); });
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "Internet Archive 78s" }),
      isPublic: async () => true,
      resolve: async () => ({ url: pathToFileURL(srcFile).toString() }),
    };
    try {
      expect(await downloadTrack(id, () => [], hooks)).toBe(true);
    } finally { setCopyLength(null); }
    expect(heard).toEqual([[`great-78:${id}`, 3]]);
    expect(getLibrary().tracks.find((x) => x.id === id)!.duration).toBe(3);
  });

  it("falls back to yt-dlp on pageUrl when a plugin returns an HLS playlist", async () => {
    const id = "sc:hls1";
    addTrack({ id, title: "HLS Song", channel: "A", duration: 90, thumbnail: "", source: "soundcloud",
               pageUrl: "https://soundcloud.com/a/hls" });
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "SoundCloud" }),
      isPublic: async () => true,
      resolve: async () => ({ url: "https://cf-hls.sndcdn.com/playlist.m3u8" }),
    };

    expect(await downloadTrack(id, () => [], hooks)).toBe(true);
    expect(ytdlpCalls.length).toBe(1);
    expect(ytdlpCalls[0]).toContain("https://soundcloud.com/a/hls");
    expect(getLibrary().tracks.find((x) => x.id === id)!.downloaded).toBe(true);
  });

  it("refuses download cleanly when the source opts out with download: false", async () => {
    const id = "nodl:1";
    addTrack({ id, title: "Stream Only", channel: "A", duration: 90, thumbnail: "", source: "nodl" });
    const resolve = vi.fn();
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: false, video: false, name: "StreamOnly" }),
      isPublic: async () => true,
      resolve,
    };

    expect(await downloadTrack(id, () => [], hooks)).toBe(false);
    expect(resolve).not.toHaveBeenCalled();
    expect(downloadError(id)).toMatch(/does not support downloading/i);
  });

  it("refuses download cleanly when the source plugin is disabled", async () => {
    const id = "sc:off";
    addTrack({ id, title: "Off", channel: "A", duration: 90, thumbnail: "", source: "soundcloud" });
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: false, download: false, video: false, name: "SoundCloud" }),
      isPublic: async () => true,
      resolve: vi.fn(),
    };

    expect(await downloadTrack(id, () => [], hooks)).toBe(false);
    expect(downloadError(id)).toMatch(/Turn it on in Settings → Sources/i);
  });

  it("refuses video download when source has video: false, and allows it when video: true with pageUrl", async () => {
    const idNoVid = "sc:novid";
    addTrack({ id: idNoVid, title: "Audio Only", channel: "A", duration: 90, thumbnail: "", source: "soundcloud",
               pageUrl: "https://soundcloud.com/a/novid" });
    const noVidHooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "SoundCloud" }),
      isPublic: async () => true,
      resolve: async () => ({ url: "https://cdn.example/a.mp3" }),
    };
    expect(await downloadVideo(idNoVid, () => [], 720, ["vp9"], noVidHooks)).toBe(false);
    expect(downloadError(idNoVid)).toMatch(/does not support video downloads/i);

    const idVid = "vidsrc:1";
    addTrack({ id: idVid, title: "Has Video", channel: "A", duration: 90, thumbnail: "", source: "vidsrc",
               pageUrl: "https://videos.example.com/watch/1" });
    globalThis.fetch = vi.fn(async () => new Response(Buffer.from("audio"), {
      status: 200,
      headers: { "content-type": "audio/mpeg" },
    })) as any;
    const vidHooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: true, name: "VidSrc" }),
      isPublic: async () => true,
      resolve: async () => ({ url: "https://videos.example.com/a.mp3" }),
    };
    expect(await downloadVideo(idVid, () => [], 720, ["vp9"], vidHooks)).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === idVid)!;
    expect(t.videoFile).toMatch(/^p-vidsrc-1-[0-9a-f]{16}\.webm$/);
  });

  const scHooks = (over: Partial<PluginDownloadHooks> = {}): PluginDownloadHooks => ({
    caps: () => ({ running: true, download: true, video: false, name: "SoundCloud" }),
    isPublic: async (u) => !/127\.0\.0\.1|192\.168\./.test(u),
    resolve: async () => ({ url: "https://cf-media.sndcdn.com/stream.mp3" }),
    ...over,
  });
  const waitForAbort = (init: RequestInit) => new Promise<Response>((_, reject) =>
    init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));

  it("fails a direct download whose host never answers, and frees the slot", async () => {
    const saved = { ...DIRECT_TIMEOUTS };
    DIRECT_TIMEOUTS.connectMs = 50;
    try {
      const ids = ["sc:s1", "sc:s2", "sc:s3", "sc:s4"];
      for (const id of ids) addTrack({ id, title: id, channel: "A", duration: 9, thumbnail: "", source: "soundcloud" });
      globalThis.fetch = vi.fn(async (_u: string, init: RequestInit) => waitForAbort(init)) as any;
      const results = await Promise.all(ids.map((id) => downloadTrack(id, () => [], scHooks())));
      expect(results).toEqual([false, false, false, false]);
      expect(downloadError("sc:s4")).toMatch(/timed out: no answer/);
      expect(existsSync(join(root, "dl"))).toBe(true);
    } finally { Object.assign(DIRECT_TIMEOUTS, saved); }
  });

  it("fails a direct download that stops sending bytes", async () => {
    const saved = { ...DIRECT_TIMEOUTS };
    DIRECT_TIMEOUTS.idleMs = 50;
    try {
      const id = "sc:idle";
      addTrack({ id, title: "Idle", channel: "A", duration: 9, thumbnail: "", source: "soundcloud" });
      globalThis.fetch = vi.fn(async (_u: string, init: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new Uint8Array([1, 2, 3]));
            init.signal!.addEventListener("abort", () => c.error(new Error("aborted")));
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "audio/mpeg" } });
      }) as any;
      expect(await downloadTrack(id, () => [], scHooks())).toBe(false);
      expect(downloadError(id)).toMatch(/timed out: no data/);
      const { readdirSync } = await import("fs");
      expect(readdirSync(join(root, "dl")).filter((f) => f.endsWith(".part"))).toEqual([]);
    } finally { Object.assign(DIRECT_TIMEOUTS, saved); }
  });

  it("refuses a redirect to a private host and checks every hop", async () => {
    const id = "sc:redir";
    addTrack({ id, title: "Redir", channel: "A", duration: 9, thumbnail: "", source: "soundcloud" });
    const asked: string[] = [];
    globalThis.fetch = vi.fn(async (u: string, init: RequestInit) => {
      asked.push(u);
      expect(init.redirect).toBe("manual");
      if (u.includes("sndcdn")) return new Response(null, { status: 302, headers: { location: "https://hop.example.com/a" } });
      if (u.includes("hop.example")) return new Response(null, { status: 307, headers: { location: "http://192.168.1.1/admin" } });
      return new Response("secret", { status: 200 });
    }) as any;
    expect(await downloadTrack(id, () => [], scHooks())).toBe(false);
    expect(asked).toEqual(["https://cf-media.sndcdn.com/stream.mp3", "https://hop.example.com/a"]);
    expect(downloadError(id)).toMatch(/private address: 192\.168\.1\.1/);
  });

  it("asks for every stream hop with its source, and for the page link without one", async () => {
    const id = "subsonic:7";
    addTrack({ id, title: "Own", channel: "A", duration: 9, thumbnail: "", source: "opensubsonic" });
    const asked: [string, string | undefined][] = [];
    globalThis.fetch = vi.fn(async (u: string) =>
      u.includes("/rest/stream") ? new Response(null, { status: 302, headers: { location: "/music/a.flac" } })
                                 : new Response(Buffer.from("fLaC"), { status: 200, headers: { "content-type": "audio/flac" } })) as any;
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "Subsonic" }),
      isPublic: async (u, src) => { asked.push([u, src]); return true; },
      resolve: async () => ({ url: "http://192.168.1.5:4533/rest/stream?id=7", pageUrl: "https://example.com/p" }),
    };
    expect(await downloadTrack(id, () => [], hooks)).toBe(true);
    expect(asked).toEqual([["https://example.com/p", undefined],
                           ["http://192.168.1.5:4533/rest/stream?id=7", "opensubsonic"],
                           ["http://192.168.1.5:4533/music/a.flac", "opensubsonic"]]);
  });

  it("signs a server picture for its fetch and keeps it unsigned", async () => {
    const cover = "http://192.168.1.5:4533/rest/getCoverArt?id=al-1&size=600";
    const fetched: string[] = [];
    globalThis.fetch = vi.fn(async (u: string) => { fetched.push(String(u)); return new Response(Buffer.from("jpg"), { status: 200 }); }) as any;
    setPictureSigner(async (u, src) => (src === "opensubsonic" ? `${u}&t=tok` : u),
                     async (u, src) => src === "opensubsonic" && u.startsWith("http://192.168.1.5:4533/"));
    try {
      addTrack({ id: "subsonic:9", title: "Own", channel: "A", duration: 9, thumbnail: cover, source: "opensubsonic" });
      await vi.waitFor(() => expect(getLibrary().tracks.find((x) => x.id === "subsonic:9")!.thumbnailFile).toBeTruthy());
      expect(fetched).toEqual([`${cover}&t=tok`]);
      expect(getLibrary().tracks.find((x) => x.id === "subsonic:9")!.thumbnail).toBe(cover);
    } finally { setPictureSigner(null); }
  });

  it("refuses a cover's redirect to a private address", async () => {
    const fetched: string[] = [];
    const fake = vi.fn(async (u: string, init?: RequestInit): Promise<Response> => {
      fetched.push(String(u));
      if (!String(u).startsWith("https://")) return new Response(Buffer.from("jpg"), { status: 200 });
      if (init?.redirect === "manual") return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:8080/admin.jpg" } });
      return fake("http://127.0.0.1:8080/admin.jpg", init);
    });
    globalThis.fetch = fake as any;
    addTrack({ id: "sc:cover1", title: "C", channel: "A", duration: 9, thumbnail: "https://93.184.215.14/a.jpg",
               source: "soundcloud" });
    await vi.waitFor(() => expect(fetched.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(fetched).toEqual(["https://93.184.215.14/a.jpg"]);
    expect(getLibrary().tracks.find((x) => x.id === "sc:cover1")!.thumbnailFile).toBeUndefined();
  });

  it("follows a redirect to a public host", async () => {
    const id = "sc:redirok";
    addTrack({ id, title: "Redir ok", channel: "A", duration: 9, thumbnail: "", source: "soundcloud" });
    globalThis.fetch = vi.fn(async (u: string) =>
      u.endsWith("/stream.mp3") ? new Response(null, { status: 302, headers: { location: "/real.mp3" } })
                           : new Response(Buffer.from("mp3"), { status: 200, headers: { "content-type": "audio/mpeg" } })) as any;
    expect(await downloadTrack(id, () => [], scHooks())).toBe(true);
    expect((globalThis.fetch as any).mock.calls[1][0]).toBe("https://cf-media.sndcdn.com/real.mp3");
  });

  it("never runs yt-dlp on a page link to a private host", async () => {
    const id = "sc:privpage";
    addTrack({ id, title: "Priv", channel: "A", duration: 9, thumbnail: "", source: "soundcloud",
               pageUrl: "https://127.0.0.1/x" });
    const hooks = scHooks({ resolve: async () => ({ url: "https://cf-hls.sndcdn.com/playlist.m3u8",
                                                    pageUrl: "http://192.168.0.2/y" }) });
    expect(await downloadTrack(id, () => [], hooks)).toBe(false);
    expect(ytdlpCalls.length).toBe(0);
  });

  it("says why a source that is not running cannot download", async () => {
    const id = "sc:why";
    addTrack({ id, title: "Why", channel: "A", duration: 9, thumbnail: "", source: "soundcloud" });
    const lines: Record<string, RegExp> = {
      crashed: /SoundCloud is not running\. Check it in Settings → Sources/, error: /SoundCloud is not running/,
      starting: /still starting up/, missing: /isn't installed/, disabled: /is turned off\. Turn it on/,
    };
    for (const [state, line] of Object.entries(lines)) {
      const hooks = scHooks({ caps: () => ({ running: false, download: false, video: false, name: "SoundCloud", state: state as any }) });
      expect(await downloadTrack(id, () => [], hooks)).toBe(false);
      expect(downloadError(id), state).toMatch(line);
    }
  });

  it("finds a download's own file, never another id's or a part", () => {
    const dir = join(root, "files");
    const { mkdirSync, utimesSync } = require("fs");
    mkdirSync(dir);
    writeFileSync(join(dir, "abc.def.mp3"), "x");
    writeFileSync(join(dir, "abc.m4a.part"), "x");
    expect(downloadedFile(dir, "abc")).toBeUndefined();
    writeFileSync(join(dir, "abc.opus"), "old");
    utimesSync(join(dir, "abc.opus"), 1, 1);
    writeFileSync(join(dir, "abc.m4a"), "new");
    expect(downloadedFile(dir, "abc")).toBe("abc.m4a");
  });

  it("a YouTube track downloads a chosen plugin copy into its own file", async () => {
    const ID = "F5V5fxKVLXo";
    addTrack({ id: ID, title: "Song", channel: "Artist", duration: 180, thumbnail: "" });
    const payload = Buffer.from("chosen-copy");
    globalThis.fetch = vi.fn(async () => new Response(payload, { status: 200, headers: { "content-type": "audio/mpeg" } })) as any;
    const resolve = vi.fn(async () => ({ url: "https://cf-media.sndcdn.com/stream.mp3" }));
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "SoundCloud" }), isPublic: async () => true, resolve,
    };
    expect(await downloadTrack(ID, () => [], hooks,
                               { key: "soundcloud:sc:9", source: "soundcloud", id: "sc:9", pageUrl: "https://soundcloud.com/a/b" })).toBe(true);
    expect(resolve.mock.calls).toEqual([["soundcloud", "sc:9"]]);
    const t = getLibrary().tracks.find((x) => x.id === ID)!;
    expect([t.downloaded, t.fileName, t.source, t.fileFrom]).toEqual([true, `${ID}.mp3`, undefined, "soundcloud:sc:9"]);
    expect(readFileSync(join(root, "dl", t.fileName!))).toEqual(payload);
    expect(ytdlpCalls.length).toBe(0);
  });
});

describe("a failed plugin download", () => {
  it("keeps the copy the last file came from", async () => {
    const ID = "F5V5fxKVLXo";
    addTrack({ id: ID, title: "Song", channel: "Artist", duration: 180, thumbnail: "" });
    globalThis.fetch = vi.fn(async () => new Response(Buffer.from("x"), { status: 200, headers: { "content-type": "audio/mpeg" } })) as any;
    const copy = { key: "soundcloud:sc:9", source: "soundcloud", id: "sc:9" };
    const hooks = (resolve: () => Promise<{ url: string }>): PluginDownloadHooks =>
      ({ caps: () => ({ running: true, download: true, video: false, name: "SoundCloud" }), isPublic: async () => true, resolve });
    expect(await downloadTrack(ID, () => [], hooks(async () => ({ url: "https://cf-media.sndcdn.com/stream.mp3" })), copy)).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === ID)!;
    rmSync(join(root, "dl", t.fileName!));
    expect(await downloadTrack(ID, () => [], hooks(async () => { throw new Error("gone"); }), copy)).toBe(false);
    expect(getLibrary().tracks.find((x) => x.id === ID)!.fileFrom).toBe("soundcloud:sc:9");
  });
});

describe("plugin download log lines", () => {
  it("names the plugin copy when it starts and the file when done", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    const srcFile = join(root, "source.flac");
    writeFileSync(srcFile, "fLaC-audio");
    const id = "localplug:42";
    addTrack({ id, title: "Local Flac", channel: "A", duration: 60, thumbnail: "", source: "localplug" });
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: true, download: true, video: false, name: "Local" }),
      isPublic: async () => true,
      resolve: async () => ({ url: pathToFileURL(srcFile).toString() }),
    };
    expect(await downloadTrack(id, () => [], hooks)).toBe(true);
    spy.mockRestore();
    const file = getLibrary().tracks.find((x) => x.id === id)!.fileName;
    const own = lines.filter((l) => l.startsWith(`[download] ${id} audio `) && !/ (queued|active)$/.test(l));
    expect(own).toEqual([`[download] ${id} audio from localplug:${id} (Local: plugin stream)`,
                         `[download] ${id} audio done: ${file}`]);
  });

  it("a disabled source's refusal says why", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    addTrack({ id: "sc:off2", title: "Off", channel: "A", duration: 90, thumbnail: "", source: "soundcloud" });
    const hooks: PluginDownloadHooks = {
      caps: () => ({ running: false, download: false, video: false, name: "SoundCloud" }),
      isPublic: async () => true, resolve: vi.fn(),
    };
    expect(await downloadTrack("sc:off2", () => [], hooks)).toBe(false);
    spy.mockRestore();
    expect(lines).toContain("[download] sc:off2 audio refused: SoundCloud is turned off. Turn it on in Settings → Sources to download this track.");
  });
});

describe("a station", () => {
  const hooks = (live: boolean): PluginDownloadHooks => ({
    caps: () => ({ running: true, download: true, video: false, name: "Radio" }),
    isPublic: async () => true,
    resolve: async () => ({ url: "http://radio.example/stream", ...(live ? { live: true } : {}) }),
  });
  it("added as a station keeps no length and is refused, fetching nothing", async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error("fetched"); }) as any;
    addTrack({ id: "rb:1", title: "Jazz FM", channel: "", duration: 0, thumbnail: "", source: "radio", live: true } as any);
    expect(getLibrary().tracks.find((x) => x.id === "rb:1")).toMatchObject({ live: true, duration: 0 });
    expect(await downloadTrack("rb:1", () => [], hooks(true))).toBe(false);
    expect(downloadError("rb:1")).toBe("A live stream can't be downloaded.");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it("found live by its resolve is refused and kept as a station", async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error("fetched"); }) as any;
    addTrack({ id: "web:1", title: "A page", channel: "", duration: 0, thumbnail: "", source: "web" });
    expect(await downloadTrack("web:1", () => [], hooks(true))).toBe(false);
    expect(downloadError("web:1")).toBe("A live stream can't be downloaded.");
    expect(getLibrary().tracks.find((x) => x.id === "web:1")?.live).toBe(true);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
