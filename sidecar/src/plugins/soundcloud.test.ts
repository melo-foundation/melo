import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { execSync } from "child_process";
import { basename, dirname, join, resolve } from "path";

const ytdlpCalls: string[][] = [];
vi.mock("../ytdlp", () => ({
  updateOnEvidence: async () => "skipped",
  ytdlp: vi.fn(async (args: string[]) => {
    ytdlpCalls.push(args);
    const out = args[args.indexOf("-o") + 1];
    writeFileSync(out.replace("%(ext)s", basename(dirname(out)) === "video" ? "webm" : "m4a"), "ytdlp-sc-audio");
    return { stdout: "", stderr: "" };
  }),
}));

import { loadPluginDir } from "./manifest";
import { initPlugins, listPlugins, sourceList, sourceCapabilities, _resetForTests } from "./manager";
import { setEnv } from "../env";
import { initLibrary, closeLibrary, videoProbesSettled, addTrack, getLibrary, getDownloadedUrl, downloadTrack, downloadVideo,
         downloadError, type PluginDownloadHooks } from "../library";
import { tempDir } from "../test-temp";

const PLUGIN_DIR = resolve(__dirname, "../../../plugins/soundcloud");
const origFetch = globalThis.fetch;

type SourceDef = {
  id: string; name: string; download?: boolean; video?: boolean;
  search: (q: string, opts?: { continuation?: string }) => Promise<any>;
  resolveStream: (id: string, o?: { for: "play" | "listen" }) => Promise<any>;
  related: (song: any, opts?: { continuation?: string }) => Promise<any>;
  match: (song: any) => Promise<any>;
};

async function loadSoundCloud(opts?: { storedClientId?: string; settingClientId?: string }) {
  const mod = await import(resolve(PLUGIN_DIR, "main.js"));
  const store: Record<string, unknown> = {};
  if (opts?.storedClientId) store.clientId = opts.storedClientId;
  const settings: Record<string, unknown> = { clientId: opts?.settingClientId ?? "" };
  const settingsListeners: ((k: string, v: unknown) => void)[] = [];
  let source: SourceDef | null = null;
  const logs: string[] = [];

  const melo = {
    registerSource(def: SourceDef) { source = def; },
    storage: {
      get: (k: string) => store[k],
      set: (k: string, v: unknown) => { store[k] = v; },
    },
    settings: {
      get: (k: string) => settings[k],
      all: () => ({ ...settings }),
      set: async (k: string, v: unknown) => { settings[k] = v; },
      on: (type: string, cb: (k: string, v: unknown) => void) => {
        if (type === "changed") settingsListeners.push(cb);
      },
    },
    log: (...a: unknown[]) => logs.push(a.map(String).join(" ")),
  };
  await mod.default(melo);
  return {
    source: source!,
    store,
    logs,
    setSetting: (k: string, v: unknown) => {
      settings[k] = v;
      for (const cb of settingsListeners) cb(k, v);
    },
    parseSoundCloudUrl: mod.parseSoundCloudUrl as (q: string) => string | null,
    rankTranscodings: mod.rankTranscodings as (t: unknown[]) => { candidates: any[]; hasSnipped: boolean; hasEncrypted: boolean },
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("SoundCloud plugin manifest", () => {
  it("loads cleanly, warned only that it sees what you play, and declares download:true, video:false", () => {
    const loaded = loadPluginDir(PLUGIN_DIR);
    expect(loaded.error).toBeNull();
    expect(loaded.warnings).toEqual(["Sees what you play."]);
    expect(loaded.manifest!.id).toBe("soundcloud");
    const aac160 = { codec: "aac", bitrate: 160, estimated: true };
    expect(loaded.manifest!.source).toEqual({ download: true, video: false, roles: ["stream", "catalogue", "recommender", "matcher"],
      artistsMayBeUploaders: true,
      search: { common: { uploadDate: ["today", "week", "month", "year"] },
                custom: [{ key: "license", label: "License", options: [{ value: "share", label: "To share" },
                  { value: "commercial", label: "To use commercially" }, { value: "modify", label: "To modify commercially" }] }] },
      quality: { typical: aac160, streams: [aac160, { codec: "opus", bitrate: 64, estimated: true },
                                            { codec: "mp3", bitrate: 128, estimated: true }] } });
    expect(loaded.notes ?? []).toEqual([]);
    expect(loaded.manifest!.permissions?.scrobbling).toBeUndefined();
    expect(loaded.manifest!.permissions?.network).toContain("*.soundcloud.com");
    expect(loaded.manifest!.permissions?.network).toContain("*.sndcdn.com");
    expect(loaded.manifest!.permissions?.network).toContain("*.soundcloud.cloud");
    expect(loaded.manifest!.settings.some((s) => s.key === "clientId" && s.type === "text")).toBe(true);
  });

  it("boots inside the real plugin host and registers download:true, video:false", async () => {
    const hostPath = resolve(__dirname, "../../dist/melo-plugin-host.mjs");
    if (!existsSync(hostPath)) execSync("npm run build", { cwd: resolve(__dirname, "../..") });
    const tmp = tempDir("melo-sc-host-");
    try {
      mkdirSync(join(tmp, "plugins"), { recursive: true });
      cpSync(PLUGIN_DIR, join(tmp, "plugins", "soundcloud"), { recursive: true });
      initPlugins({
        pluginsDir: join(tmp, "plugins"),
        pluginDataRoot: join(tmp, "plugin-data"),
        box: null,
        hostPath,
        enabled: { soundcloud: true },
        grants: {},
        onChanged: () => {},
      });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && listPlugins()[0]?.state !== "running") {
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(listPlugins()[0]?.state).toBe("running");
      expect(sourceList()).toEqual([{
        id: "soundcloud", name: "SoundCloud", pluginId: "soundcloud", download: true, video: false,
        roles: ["stream", "catalogue", "recommender", "matcher"],
        search: { common: { uploadDate: ["today", "week", "month", "year"] },
                  custom: [{ key: "license", label: "License", options: [{ value: "share", label: "To share" },
                    { value: "commercial", label: "To use commercially" }, { value: "modify", label: "To modify commercially" }] }] },
      }]);
      expect(sourceCapabilities("soundcloud")).toEqual({
        running: true, download: true, video: false, name: "SoundCloud", state: "running",
      });
    } finally {
      await _resetForTests();
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 15000);
});

describe("SoundCloud in melo's build", () => {
  it("ships beside the sidecar and starts turned on in a fresh config", async () => {
    execSync("npm run build", { cwd: resolve(__dirname, "../..") });
    const dist = resolve(__dirname, "../../dist");
    const tmp = tempDir("melo-sc-shipped-");
    try {
      initPlugins({
        pluginsDir: join(tmp, "plugins"), bundledDir: join(dist, "plugins"),
        pluginDataRoot: join(tmp, "plugin-data"), box: null, hostPath: join(dist, "melo-plugin-host.mjs"),
        enabled: {}, grants: {}, onChanged: () => {},
      });
      const sc = listPlugins().find((p) => p.id === "soundcloud")!;
      expect(sc).toMatchObject({ enabled: true, bundled: true, warnings: [] });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !sourceList().some((s) => s.id === "soundcloud")) {
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(sourceList().map((s) => s.id)).toContain("soundcloud");
    } finally {
      await _resetForTests();
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 120000);
});

describe("SoundCloud plugin runtime", () => {
  afterEach(() => { globalThis.fetch = origFetch; });

  it("registers source with download:true and video:false", async () => {
    const sc = await loadSoundCloud();
    expect(sc.source.id).toBe("soundcloud");
    expect(sc.source.name).toBe("SoundCloud");
    expect(sc.source.download).toBe(true);
    expect(sc.source.video).toBe(false);
  });

  it("scrapes client_id from discover bundle, caches it, and refreshes on 401 during search & continuation", async () => {
    const seenUrls: string[] = [];
    let scrapeCount = 0;
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      seenUrls.push(url);
      if (url === "https://soundcloud.com/discover") {
        return new Response('<script src="https://a-v2.sndcdn.com/assets/55-abc.js"></script>', { status: 200 });
      }
      if (url === "https://a-v2.sndcdn.com/assets/55-abc.js") {
        scrapeCount++;
        const cid = scrapeCount === 1 ? "SCRAPED_CLIENT_ID_FIRST_123456" : "SCRAPED_CLIENT_ID_FRESH_789012";
        return new Response(`var cfg={client_id:"${cid}"};`, { status: 200 });
      }
      if (url.includes("/search/tracks") && url.includes("OLD_STALE_CLIENT_ID_000000")) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      if (url.includes("/search/tracks") && url.includes("offset=20")) {
        if (url.includes("SCRAPED_CLIENT_ID_FIRST_123456")) return jsonResponse({}, 403);
        return jsonResponse({
          collection: [{
            id: 222, kind: "track", title: "Page Two", duration: 95000,
            user: { username: "Bob", avatar_url: "https://i1.sndcdn.com/av-large.jpg" },
            permalink_url: "https://soundcloud.com/bob/page-two",
          }],
          next_href: null,
        });
      }
      if (url.includes("/search/tracks")) {
        return jsonResponse({
          collection: [
            { id: 111, kind: "track", title: "First Song", duration: 184400,
              artwork_url: "https://i1.sndcdn.com/art-large.jpg",
              user: { username: "Alice" }, permalink_url: "https://soundcloud.com/alice/first" },
            { id: 111, kind: "track", title: "Duplicate", duration: 184400, user: { username: "Alice" } },
            { id: 999, kind: "playlist", title: "Ignore Me" },
          ],
          next_href: "https://api-v2.soundcloud.com/search/tracks?q=synth&offset=20&client_id=OLD_DUP",
        });
      }
      return new Response("not found", { status: 404 });
    }) as any;

    const sc = await loadSoundCloud({ storedClientId: "OLD_STALE_CLIENT_ID_000000" });
    const page1 = await sc.source.search("synth");
    expect(page1.tracks).toEqual([{
      id: "sc:111", source: "soundcloud", title: "First Song", channel: "Alice",
      duration: 184, thumbnail: "https://i1.sndcdn.com/art-t500x500.jpg",
      pageUrl: "https://soundcloud.com/alice/first",
    }]);
    expect(page1.continuation).toContain("offset=20");
    expect(sc.store.clientId).toBe("SCRAPED_CLIENT_ID_FIRST_123456");

    const page2 = await sc.source.search("synth", { continuation: page1.continuation });
    expect(page2.tracks).toHaveLength(1);
    expect(page2.tracks[0].id).toBe("sc:222");
    expect(page2.tracks[0].thumbnail).toBe("https://i1.sndcdn.com/av-t500x500.jpg");
    expect(sc.store.clientId).toBe("SCRAPED_CLIENT_ID_FRESH_789012");
    const contUrls = seenUrls.filter((u) => u.includes("offset=20"));
    for (const u of contUrls) expect(u.match(/client_id=/g)?.length).toBe(1);
  });

  const scSong = (id: string, source = "soundcloud") => ({
    title: "Seed", artists: ["Alice"], keys: [], copy: { source, id, media: "sound" },
  });

  it("related maps /tracks/{id}/related to track rows and pages by offset", async () => {
    const seenUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = new URL(String(input));
      seenUrls.push(url.href);
      if (url.pathname === "/tracks/111/related" && url.searchParams.get("offset") === "0") {
        return jsonResponse({
          collection: [
            { id: 201, kind: "track", title: "Next One", duration: 201500,
              artwork_url: "https://i1.sndcdn.com/n1-large.jpg",
              user: { username: "Bob" }, permalink_url: "https://soundcloud.com/bob/next-one" },
            { id: 201, kind: "track", title: "Duplicate", duration: 1000, user: { username: "Bob" } },
            { id: 999, kind: "playlist", title: "Ignore Me" },
          ],
          next_href: "https://api-v2.soundcloud.com/tracks/111/related?offset=20&limit=20",
        });
      }
      if (url.pathname === "/tracks/111/related" && url.searchParams.get("offset") === "20") {
        return jsonResponse({
          collection: [{ id: 202, kind: "track", title: "Last One", duration: 60000,
                         user: { username: "Cy" }, permalink_url: "https://soundcloud.com/cy/last" }],
          next_href: null,
        });
      }
      return new Response("not found", { status: 404 });
    }) as any;

    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    const p1 = await sc.source.related(scSong("sc:111"), {});
    expect(p1.songs).toEqual([{
      id: "sc:201", source: "soundcloud", title: "Next One", artists: ["Bob"], channel: "Bob",
      duration: 202, thumbnail: "https://i1.sndcdn.com/n1-t500x500.jpg",
      pageUrl: "https://soundcloud.com/bob/next-one",
    }]);
    expect(p1.continuation).toBe("20");
    const first = new URL(seenUrls[0]);
    expect(first.searchParams.get("limit")).toBe("20");
    expect(first.searchParams.get("client_id")).toBe("VALID_CLIENT_ID_123456789012");

    const p2 = await sc.source.related(scSong("111"), { continuation: p1.continuation });
    expect(p2.songs.map((s: any) => [s.id, s.artists])).toEqual([["sc:202", ["Cy"]]]);
    expect(p2.continuation).toBe("");
  });

  it("related refreshes a rejected client_id once and retries", async () => {
    let scrapes = 0;
    const relatedCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url === "https://soundcloud.com/discover")
        return new Response('<script src="https://a-v2.sndcdn.com/assets/55-abc.js"></script>', { status: 200 });
      if (url === "https://a-v2.sndcdn.com/assets/55-abc.js") {
        scrapes++;
        return new Response('var cfg={client_id:"SCRAPED_CLIENT_ID_FRESH_789012"};', { status: 200 });
      }
      if (url.includes("/tracks/5/related")) {
        relatedCalls.push(url);
        if (url.includes("OLD_STALE_CLIENT_ID_000000")) return jsonResponse({}, 401);
        return jsonResponse({ collection: [{ id: 6, kind: "track", title: "Six", duration: 6000,
                                             user: { username: "U" }, permalink_url: "https://soundcloud.com/u/six" }],
                              next_href: null });
      }
      return new Response("not found", { status: 404 });
    }) as any;

    const sc = await loadSoundCloud({ storedClientId: "OLD_STALE_CLIENT_ID_000000" });
    const r = await sc.source.related(scSong("sc:5"), {});
    expect(r.songs.map((s: any) => s.id)).toEqual(["sc:6"]);
    expect(r.continuation).toBe("");
    expect(scrapes).toBe(1);
    expect(relatedCalls).toHaveLength(2);
    expect(relatedCalls[1]).toContain("client_id=SCRAPED_CLIENT_ID_FRESH_789012");
    expect(sc.store.clientId).toBe("SCRAPED_CLIENT_ID_FRESH_789012");
  });

  it("related answers nothing for a song without a SoundCloud copy", async () => {
    const fetchSpy = vi.fn(async () => new Response("not found", { status: 404 }));
    globalThis.fetch = fetchSpy as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    expect(await sc.source.related({ title: "T", artists: [], keys: [] }, {})).toEqual({ songs: [], continuation: "" });
    expect(await sc.source.related(scSong("dQw4w9WgXcQ", "youtube"), {})).toEqual({ songs: [], continuation: "" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  const scHit = (id: number, extra: Record<string, unknown> = {}) => ({
    id, kind: "track", title: `Seed ${id}`, duration: 200000, user: { username: "Alice" },
    permalink_url: `https://soundcloud.com/alice/s${id}`, ...extra,
  });

  it("match finds the ISRC row first", async () => {
    const seen: URL[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = new URL(String(input));
      seen.push(url);
      if (url.pathname === "/search/tracks")
        return jsonResponse({ collection: [scHit(1), scHit(2, { publisher_metadata: { isrc: "GBAYE0601498" } }),
                                           scHit(3, { publisher_metadata: { isrc: "USRC17607839", artist: "Alice A" } })] });
      return new Response("not found", { status: 404 });
    }) as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    const r = await sc.source.match({ title: "Seed", artists: ["Alice"], keys: [{ kind: "isrc", value: "USRC17607839" }] });
    expect(seen.map((u) => [u.searchParams.get("q"), u.searchParams.get("limit")])).toEqual([["Alice Seed", "10"]]);
    expect(r.candidates).toEqual([
      { id: "sc:3", title: "Seed 3", artists: ["Alice A"], duration: 200, pageUrl: "https://soundcloud.com/alice/s3",
        isrc: "USRC17607839", confidence: 1 },
      { id: "sc:1", title: "Seed 1", artists: ["Alice"], duration: 200, pageUrl: "https://soundcloud.com/alice/s1",
        confidence: 0.6 },
      { id: "sc:2", title: "Seed 2", artists: ["Alice"], duration: 200, pageUrl: "https://soundcloud.com/alice/s2",
        isrc: "GBAYE0601498", confidence: 0.6 },
    ]);
  });

  it("match searches a pasted video's title and answers SoundCloud's upload of it", async () => {
    const answer = JSON.parse(readFileSync(resolve(__dirname, "../songs/fixtures/soundcloud-vacancy.json"), "utf8"));
    const seen: URL[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = new URL(String(input));
      seen.push(url);
      return url.pathname === "/search/tracks" ? jsonResponse(answer) : new Response("not found", { status: 404 });
    }) as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    const r = await sc.source.match({ title: "Vacancy / koshumu ft. Miku", artists: [], uploader: "koshumu", duration: 160, keys: [] });
    expect(seen.map((u) => u.searchParams.get("q"))).toEqual(["Vacancy / koshumu ft. Miku"]);
    expect(r.candidates).toEqual([{ id: "sc:2447213748", title: "Vacancy koshumu ft. Miku", artists: ["Kichirou"], duration: 160,
                                    pageUrl: "https://soundcloud.com/zuinako-chiyo/vacancy-koshumu-ft-miku", confidence: 0.6 }]);
  });

  it("match searches the uploader's name when the song has no artist and its title does not name it", async () => {
    const seen: string[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = new URL(String(input));
      seen.push(url.searchParams.get("q") ?? "");
      return jsonResponse({ collection: [] });
    }) as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    await sc.source.match({ title: "Vacancy", artists: [], uploader: "koshumu", keys: [] });
    await sc.source.match({ title: "Vacancy", artists: ["A"], uploader: "koshumu", keys: [] });
    await sc.source.match({ title: "Vacancy (KOSHUMU remix)", artists: [], uploader: "koshumu", keys: [] });
    await sc.source.match({ title: "Koshumuverse", artists: [], uploader: "koshumu", keys: [] });
    expect(seen).toEqual(["koshumu Vacancy", "A Vacancy", "Vacancy (KOSHUMU remix)", "koshumu Koshumuverse"]);
  });

  it("match returns at most 5 candidates", async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = new URL(String(input));
      if (url.pathname === "/search/tracks")
        return jsonResponse({ collection: [1, 2, 3, 4, 5, 6, 7, 8].map((i) =>
          scHit(i, i === 8 ? { publisher_metadata: { isrc: "US-RC1-76-07839" } } : {})) });
      return new Response("not found", { status: 404 });
    }) as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    const r = await sc.source.match({ title: "Seed", artists: [], keys: [{ kind: "isrc", value: "USRC17607839" }] });
    expect(r.candidates.map((c: any) => [c.id, c.confidence])).toEqual(
      [["sc:8", 1], ["sc:1", 0.6], ["sc:2", 0.6], ["sc:3", 0.6], ["sc:4", 0.6]]);
  });

  it("leaves Go+ preview-only tracks out of search, related, pasted links and match", async () => {
    const flamingo = JSON.parse(readFileSync(resolve(__dirname, "../songs/fixtures/soundcloud-flamingo.json"), "utf8"));
    const preview = flamingo.collection[0];
    expect([preview.policy, preview.duration, preview.full_duration]).toEqual(["SNIP", 30000, 196092]);
    const allSnipped = { ...flamingo.collection[2], id: 5, policy: "ALLOW",
                         media: { transcodings: flamingo.collection[0].media.transcodings } };
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = new URL(String(input));
      if (url.pathname === "/search/tracks" || url.pathname === "/tracks/1/related")
        return jsonResponse({ ...flamingo, collection: [...flamingo.collection, allSnipped] });
      if (url.pathname === "/resolve") return jsonResponse(preview);
      return new Response("not found", { status: 404 });
    }) as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    const full = ["sc:1025059963", "sc:192251360"];
    expect((await sc.source.search("kero kero bonito flamingo")).tracks.map((t: any) => t.id)).toEqual(full);
    expect((await sc.source.related(scSong("sc:1"), {})).songs.map((t: any) => t.id)).toEqual(full);
    expect((await sc.source.search(preview.permalink_url)).tracks).toEqual([]);
    const m = await sc.source.match({ title: "Flamingo", artists: ["Kero Kero Bonito"],
                                      keys: [{ kind: "isrc", value: "FR9W11605689" }] });
    expect(m.candidates.map((c: any) => c.id)).toEqual(full);
  });

  it("supports pasted SoundCloud track and playlist URLs via /resolve", async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes("/resolve") && url.includes("set-1")) {
        return jsonResponse({
          kind: "playlist",
          tracks: [
            { id: 10, kind: "track", title: "Embedded", duration: 60000, user: { username: "U1" }, permalink_url: "https://soundcloud.com/u1/e" },
            { id: 20 },
          ],
        });
      }
      if (url.includes("/tracks") && url.includes("ids=20")) {
        return jsonResponse([
          { id: 20, kind: "track", title: "Hydrated", duration: 120000, user: { username: "U2" }, permalink_url: "https://soundcloud.com/u2/h" },
        ]);
      }
      if (url.includes("/resolve")) {
        return jsonResponse({
          kind: "track", id: 77, title: "Direct Link", duration: 200000,
          user: { username: "DJ" }, permalink_url: "https://soundcloud.com/dj/direct",
        });
      }
      return new Response("not found", { status: 404 });
    }) as any;

    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    expect(sc.parseSoundCloudUrl("https://soundcloud.com/dj/direct")).toBe("https://soundcloud.com/dj/direct");
    expect(sc.parseSoundCloudUrl("https://on.soundcloud.com/abc123")).toBe("https://on.soundcloud.com/abc123");
    expect(sc.parseSoundCloudUrl("daft punk")).toBeNull();

    const r1 = await sc.source.search("https://soundcloud.com/dj/direct");
    expect(r1.tracks.map((t: any) => t.id)).toEqual(["sc:77"]);
    expect(r1.continuation).toBeNull();

    const r2 = await sc.source.search("https://soundcloud.com/u1/sets/set-1");
    expect(r2.tracks.map((t: any) => [t.id, t.title])).toEqual([["sc:10", "Embedded"], ["sc:20", "Hydrated"]]);
  });

  it("hydrates a long pasted playlist in batches of 50 ids", async () => {
    const batches: string[][] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/resolve"))
        return jsonResponse({ kind: "playlist", tracks: Array.from({ length: 120 }, (_, i) => ({ id: 1000 + i })) });
      if (url.pathname.endsWith("/tracks")) {
        const ids = (url.searchParams.get("ids") ?? "").split(",");
        batches.push(ids);
        return jsonResponse(ids.map((id) => ({ id: Number(id), kind: "track", title: `T${id}`, duration: 1000,
                                               user: { username: "U" }, permalink_url: `https://soundcloud.com/u/${id}` })));
      }
      return new Response("not found", { status: 404 });
    }) as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    const r = await sc.source.search("https://soundcloud.com/u/sets/long");
    expect(batches.map((b) => b.length)).toEqual([50, 50, 20]);
    expect(r.tracks).toHaveLength(120);
    expect(r.tracks[119].id).toBe("sc:1119");
  });

  it("prefers full progressive, falls back to full HLS (skipping 404/encrypted/snipped), and omits undefined track_authorization", async () => {
    const transcodingCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes("/tracks/101?")) {
        return jsonResponse({
          id: 101, title: "HLS Only", duration: 148000, permalink_url: "https://soundcloud.com/a/hls-only",
          user: { username: "A" }, policy: "MONETIZE",
          media: {
            transcodings: [
              { url: "https://api-v2.soundcloud.com/media/1/abr", preset: "abr_sq", snipped: false,
                format: { protocol: "hls", mime_type: "audio/mpegurl" } },
              { url: "https://api-v2.soundcloud.com/media/1/aac160", preset: "aac_160k", snipped: false,
                format: { protocol: "hls", mime_type: 'audio/mp4; codecs="mp4a.40.2"' } },
              { url: "https://api-v2.soundcloud.com/media/1/aac96", preset: "aac_96k", snipped: false,
                format: { protocol: "hls", mime_type: 'audio/mp4; codecs="mp4a.40.2"' } },
            ],
          },
        });
      }
      if (url.includes("/media/1/aac160")) {
        transcodingCalls.push(url);
        return jsonResponse({ url: "https://playback.media-streaming.soundcloud.cloud/x/aac_160k/playlist.m3u8" });
      }
      if (url.includes("/tracks/102?")) {
        return jsonResponse({
          id: 102, title: "Progressive", duration: 90000, permalink_url: "https://soundcloud.com/a/prog",
          user: { username: "A" }, track_authorization: "tok-xyz",
          media: {
            transcodings: [
              { url: "https://api-v2.soundcloud.com/media/2/hls", preset: "aac_160k", snipped: false,
                format: { protocol: "hls", mime_type: 'audio/mp4; codecs="mp4a.40.2"' } },
              { url: "https://api-v2.soundcloud.com/media/2/prog", preset: "mp3_1_0", snipped: false,
                format: { protocol: "progressive", mime_type: "audio/mpeg" } },
            ],
          },
        });
      }
      if (url.includes("/media/2/prog")) {
        transcodingCalls.push(url);
        return jsonResponse({ url: "https://cf-media.sndcdn.com/track.mp3" });
      }
      return new Response("not found", { status: 404 });
    }) as any;

    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });

    const hls = await sc.source.resolveStream("sc:101");
    expect(hls.url).toContain("playlist.m3u8");
    expect(hls.mime).toBe("application/vnd.apple.mpegurl");
    expect(hls.ext).toBeUndefined();
    expect(hls.pageUrl).toBe("https://soundcloud.com/a/hls-only");
    expect(transcodingCalls[0]).not.toContain("track_authorization");

    const prog = await sc.source.resolveStream("sc:102");
    expect(prog.url).toBe("https://cf-media.sndcdn.com/track.mp3");
    expect(prog.mime).toBe("audio/mpeg");
    expect(prog.ext).toBe("mp3");
    expect(transcodingCalls[1]).toContain("track_authorization=tok-xyz");
  });

  it("resolveStream names the transcoding's quality", async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes("/tracks/201?")) {
        return jsonResponse({
          id: 201, title: "AAC", duration: 60000, permalink_url: "https://soundcloud.com/a/aac",
          user: { username: "A" },
          media: {
            transcodings: [
              { url: "https://api-v2.soundcloud.com/media/3/aac160", preset: "aac_160k", snipped: false,
                format: { protocol: "hls", mime_type: 'audio/mp4; codecs="mp4a.40.2"' } },
            ],
          },
        });
      }
      if (url.includes("/media/3/aac160")) {
        return jsonResponse({ url: "https://playback.media-streaming.soundcloud.cloud/y/aac_160k/playlist.m3u8" });
      }
      return new Response("not found", { status: 404 });
    }) as any;

    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    const r = await sc.source.resolveStream("sc:201");
    expect(r.quality.bitrate).toBe(160);
    expect(r.quality.codec).toBe("aac");
    expect(r.quality.estimated).toBe(true);
  });

  it("a stream melo only listens to is the smallest transcoding", async () => {
    const asked: string[] = [];
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes("/tracks/301?")) {
        return jsonResponse({
          id: 301, title: "Three", duration: 200000, permalink_url: "https://soundcloud.com/a/three", user: { username: "A" },
          media: { transcodings: [
            { url: "https://api-v2.soundcloud.com/media/4/aac160", preset: "aac_160k", snipped: false,
              format: { protocol: "hls", mime_type: 'audio/mp4; codecs="mp4a.40.2"' } },
            { url: "https://api-v2.soundcloud.com/media/4/mp3", preset: "mp3_1_0", snipped: false,
              format: { protocol: "progressive", mime_type: "audio/mpeg" } },
            { url: "https://api-v2.soundcloud.com/media/4/opus", preset: "opus_0_0", snipped: false,
              format: { protocol: "hls", mime_type: 'audio/ogg; codecs="opus"' } },
          ] },
        });
      }
      const m = /\/media\/4\/(\w+)/.exec(url);
      if (m) { asked.push(m[1]); return jsonResponse({ url: `https://cf-hls-media.sndcdn.com/${m[1]}/playlist.m3u8` }); }
      return new Response("not found", { status: 404 });
    }) as any;
    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    expect((await sc.source.resolveStream("sc:301", { for: "listen" })).quality).toMatchObject({ codec: "opus", bitrate: 64 });
    expect((await sc.source.resolveStream("sc:301", { for: "play" })).quality).toMatchObject({ codec: "mp3", bitrate: 128 });
    expect((await sc.source.resolveStream("sc:301")).quality).toMatchObject({ codec: "mp3", bitrate: 128 });
    expect(asked).toEqual(["opus", "mp3", "mp3"]);
  });

  it("reports clear user-facing errors for Go+ preview-only, region-blocked, and DRM-encrypted tracks", async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes("/tracks/goplus")) {
        return jsonResponse({
          id: "goplus", policy: "SNIP",
          media: { transcodings: [{ url: "https://api-v2.soundcloud.com/m/1", snipped: true, format: { protocol: "progressive", mime_type: "audio/mpeg" } }] },
        });
      }
      if (url.includes("/tracks/blocked")) {
        return jsonResponse({ id: "blocked", policy: "BLOCK", media: { transcodings: [] } });
      }
      if (url.includes("/tracks/drm")) {
        return jsonResponse({
          id: "drm", policy: "MONETIZE",
          media: { transcodings: [{ url: "https://api-v2.soundcloud.com/m/2", snipped: false, format: { protocol: "cbc-encrypted-hls", mime_type: "audio/mp4" } }] },
        });
      }
      return new Response("not found", { status: 404 });
    }) as any;

    const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
    await expect(sc.source.resolveStream("sc:goplus")).rejects.toThrow(/SoundCloud Go\+/);
    await expect(sc.source.resolveStream("sc:blocked")).rejects.toThrow(/available in your region/);
    await expect(sc.source.resolveStream("sc:drm")).rejects.toThrow(/DRM-encrypted/);
  });

  it("integrates with melo's general download path (HLS -> yt-dlp via pageUrl, video refused, offline playback works)", async () => {
    ytdlpCalls.length = 0;
    const root = tempDir("melo-scdl-");
    try {
      setEnv({ dataDir: root, musicDir: root, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
      initLibrary(join(root, "dl"));

      globalThis.fetch = vi.fn(async (input: any) => {
        const url = String(input);
        if (url.includes("/tracks/555")) {
          return jsonResponse({
            id: 555, title: "Sunset", duration: 150000, permalink_url: "https://soundcloud.com/a/sunset",
            user: { username: "A" }, track_authorization: "auth1",
            media: {
              transcodings: [{
                url: "https://api-v2.soundcloud.com/media/555/aac160", preset: "aac_160k", snipped: false,
                format: { protocol: "hls", mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
              }],
            },
          });
        }
        if (url.includes("/media/555/aac160")) {
          return jsonResponse({ url: "https://playback.media-streaming.soundcloud.cloud/555/playlist.m3u8" });
        }
        return new Response("not found", { status: 404 });
      }) as any;

      const sc = await loadSoundCloud({ storedClientId: "VALID_CLIENT_ID_123456789012" });
      addTrack({ id: "sc:555", title: "Sunset", channel: "A", duration: 150, thumbnail: "", source: "soundcloud",
                 pageUrl: "https://soundcloud.com/a/sunset" });

      const hooks: PluginDownloadHooks = {
        caps: () => ({ running: true, download: sc.source.download !== false, video: sc.source.video === true, name: sc.source.name }),
        resolve: (_src, tid) => sc.source.resolveStream(tid),
        isPublic: async () => true,
      };

      expect(await downloadTrack("sc:555", () => [], hooks)).toBe(true);
      expect(ytdlpCalls.length).toBe(1);
      expect(ytdlpCalls[0]).toContain("https://soundcloud.com/a/sunset");
      const saved = getLibrary().tracks.find((x) => x.id === "sc:555")!;
      expect(saved.downloaded).toBe(true);
      expect(saved.fileName).toMatch(/^p-sc-555-[0-9a-f]{16}\.m4a$/);
      expect(existsSync(join(root, "dl", saved.fileName!))).toBe(true);
      expect(readFileSync(join(root, "dl", saved.fileName!), "utf8")).toBe("ytdlp-sc-audio");
      expect(getDownloadedUrl("sc:555")).toMatch(/^file:\/\//);

      expect(await downloadVideo("sc:555", () => [], 720, ["vp9"], hooks)).toBe(false);
      expect(downloadError("sc:555")).toMatch(/does not support video downloads/i);
    } finally {
      await videoProbesSettled();
      closeLibrary();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
