import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, rmSync } from "fs";
import { execSync } from "child_process";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { join, resolve } from "path";
import { loadPluginDir } from "./manifest";
import { EMPTY_GRANTS } from "./permissions";
import { initPlugins, listPlugins, pluginNowPlaying, pluginScrobble, scrobblerLimits, _resetForTests } from "./manager";
import { tempDir } from "../test-temp";

const PLUGIN_DIR = resolve(__dirname, "../../../plugins/listenbrainz");
const HAS_PLUGIN = existsSync(join(PLUGIN_DIR, "manifest.json"));
const origFetch = globalThis.fetch;

type Answer = { status: number; headers?: Record<string, string>; body?: unknown };
type Seen = { method: string; path: string; auth: string; body: any };
const hosts: string[] = [];

let server: Server;
let base = "";
const seen: Seen[] = [];
const next: Answer[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      seen.push({ method: req.method!, path: req.url!, auth: String(req.headers.authorization ?? ""),
                  body: raw ? JSON.parse(raw) : null });
      const a = next.shift() ?? { status: 200 };
      res.writeHead(a.status, { "content-type": "application/json", ...(a.headers ?? {}) });
      res.end(JSON.stringify(a.body ?? (a.status === 200 ? { status: "ok" } : { code: a.status, error: "no" })));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

beforeEach(() => {
  seen.length = 0;
  next.length = 0;
  hosts.length = 0;
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = new URL(String(input));
    if (u.protocol !== "https:") throw new Error(`not https: ${u}`);
    hosts.push(u.host);
    return origFetch(base + u.pathname.replace(/^\/lb(?=\/)/, "") + u.search, init);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = origFetch; vi.useRealTimers(); });

type Source = {
  id: string; name: string;
  played: (e: any) => Promise<any>; playing: (e: any) => Promise<any>; playedMany: (plays: any[]) => Promise<any>; liked: (e: any) => Promise<any>;
  check: (o: { account?: string }) => Promise<any>;
};

async function loadLb(tokens: Record<string, string | undefined>, blank: string | undefined = "", rows: Record<string, string> = {}) {
  const mod = await import(resolve(PLUGIN_DIR, "main.js") + `?${Math.random()}`);
  let source: Source | null = null;
  const melo = {
    registerSource(def: Source) { source = def; },
    storage: { get: () => undefined, set: () => {} },
    settings: {
      get: (k: string, account?: string) => k !== "token" ? rows[k] : account === undefined ? undefined
        : Object.prototype.hasOwnProperty.call(tokens, account) ? tokens[account] : blank,
      all: () => ({}), set: async () => {}, on: () => {},
    },
    log: () => {},
  };
  await mod.default(melo);
  return source!;
}

const MBID = "0b7b9f5d-3a1e-4f1c-9c5e-1f2e3d4c5b6a";
const SONG = {
  title: "Hello", artists: ["Adele"], album: "25", duration: 295.4,
  keys: [{ kind: "mbid", value: MBID }, { kind: "isrc", value: "GBBKS1500214" }],
  copy: { source: "youtube", id: "YQHsXMglC9A", pageUrl: "https://www.youtube.com/watch?v=YQHsXMglC9A", media: "both" },
};
const AT = Date.UTC(2026, 11, 3, 20, 15, 7);

describe.skipIf(!HAS_PLUGIN)("the ListenBrainz plugin", () => {
  it("is a scrobbler with a token for each profile, sending up to 1000 plays a request", () => {
    const p = loadPluginDir(PLUGIN_DIR);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.roles).toEqual(["scrobbler"]);
    expect(p.manifest!.source!.scrobbler).toEqual({ batch: 1000 });
    expect(p.manifest!.settings).toEqual([
      { key: "service", type: "select", label: "Server", default: "listenbrainz", connect: true,
        options: [{ label: "ListenBrainz", value: "listenbrainz" }, { label: "Sonosphere", value: "sonosphere" },
                  { label: "Other", value: "other" }] },
      { key: "server", type: "text", label: "API URL", connect: true, placeholder: "https://listenbrainz.example.com",
        when: { key: "service", value: "other" } },
      { key: "token", type: "secret", label: "User token", perProfile: true, connect: true }]);
    expect(p.manifest!.sources).toEqual({ kind: "scrobbler", multiInstance: true });
    expect(p.manifest!.permissions).toMatchObject({ network: ["api.listenbrainz.org", "sonosphere.fm"], server: "server", scrobbling: true });
  });

  it("check validates the account's token and names its user", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    next.push({ status: 200, body: { code: 200, message: "Token valid.", valid: true, user_name: "anna" } });
    expect(await lb.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
    expect(seen).toEqual([{ method: "GET", path: "/1/validate-token", auth: "Token tok-a", body: null }]);
  });

  it("check refuses a token ListenBrainz does not know, and sends no play", async () => {
    const lb = await loadLb({ a1: "bad" });
    next.push({ status: 200, body: { code: 200, message: "Token invalid.", valid: false } });
    await expect(lb.check({ account: "a1" })).rejects.toThrow("ListenBrainz: Token invalid.");
    expect(seen.map((x) => x.path)).toEqual(["/1/validate-token"]);
  });

  it("Sonosphere: check, plays and likes go to sonosphere.fm, and its own error shows", async () => {
    const lb = await loadLb({ a1: "tok-a" }, "", { service: "sonosphere" });
    next.push({ status: 200, body: { code: 200, message: "Token valid.", valid: true, user_name: "sona" } });
    expect(await lb.check({ account: "a1" })).toEqual({ ok: true, account: "sona" });
    expect(await lb.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({});
    expect(await lb.liked({ song: SONG, on: true, account: "a1" })).toEqual({});
    expect(seen.map((x) => x.path)).toEqual(["/1/validate-token", "/1/submit-listens", "/1/feedback/recording-feedback"]);
    expect(hosts).toEqual(["sonosphere.fm", "sonosphere.fm", "sonosphere.fm"]);
    next.push({ status: 200, body: { code: 200, message: "Token invalid.", valid: false } });
    await expect(lb.check({ account: "a1" })).rejects.toThrow("Sonosphere: Token invalid.");
  });

  it("another server: its API URL, with or without /1, is the root, named by its host", async () => {
    for (const server of ["https://music.example.com/lb", "https://music.example.com/lb/", "https://music.example.com/lb/1/"]) {
      seen.length = 0; hosts.length = 0;
      const lb = await loadLb({ a1: "tok-a" }, "", { service: "other", server });
      next.push({ status: 200, body: { code: 200, message: "Token valid.", valid: true, user_name: "me" } });
      expect(await lb.check({ account: "a1" })).toEqual({ ok: true, account: "me" });
      expect(await lb.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({});
      expect(seen.map((x) => x.path)).toEqual(["/1/validate-token", "/1/submit-listens"]);
      expect(hosts).toEqual(["music.example.com", "music.example.com"]);
    }
    const lb = await loadLb({ a1: "tok-a" }, "", { service: "other", server: "https://music.example.com" });
    next.push({ status: 200, body: { code: 200, message: "Token invalid.", valid: false } });
    await expect(lb.check({ account: "a1" })).rejects.toThrow("music.example.com: Token invalid.");
  });

  it("another server with no API URL asks for one, and sends nothing", async () => {
    const lb = await loadLb({ a1: "tok-a" }, "", { service: "other", server: "" });
    await expect(lb.check({ account: "a1" })).rejects.toThrow("Enter the API URL.");
    expect(await lb.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ signedOut: true });
    expect(seen).toEqual([]);
  });

  it("check with no token asks for one", async () => {
    const lb = await loadLb({ a1: "" });
    await expect(lb.check({ account: "a1" })).rejects.toThrow("Enter your user token");
    expect(seen).toEqual([]);
  });

  it("check says the server did not answer when ListenBrainz is down", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    globalThis.fetch = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    await expect(lb.check({ account: "a1" })).rejects.toThrow("ListenBrainz: the server did not answer");
  });

  it("a play is submitted once, with its names, duration and keys, under its account's token", async () => {
    const lb = await loadLb({ a1: "tok-a", b2: "tok-b" });
    expect(await lb.played({ song: SONG, at: AT, seconds: 200, account: "b2" })).toEqual({});
    expect(seen).toEqual([{ method: "POST", path: "/1/submit-listens", auth: "Token tok-b", body: {
      listen_type: "single",
      payload: [{ listened_at: Math.floor(AT / 1000), track_metadata: {
        artist_name: "Adele", track_name: "Hello", release_name: "25",
        additional_info: { duration_ms: 295400, recording_mbid: MBID, isrc: "GBBKS1500214",
                           submission_client: "melo", media_player: "melo" } } }] } }]);
  });

  it("a play with nothing more than its names sends nothing more", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    await lb.played({ song: { title: "T", artists: ["A", "B"], keys: [] }, at: AT, seconds: 40, account: "a1" });
    expect(seen[0].body.payload[0].track_metadata).toEqual({ artist_name: "A, B", track_name: "T",
      additional_info: { submission_client: "melo", media_player: "melo" } });
  });

  it("a play with no artist, or from before ListenBrainz's earliest, is rejected unsent", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    expect(await lb.played({ song: { title: "T", artists: [], keys: [] }, at: AT, seconds: 40, account: "a1" }))
      .toEqual({ rejected: true });
    expect(await lb.played({ song: SONG, at: Date.UTC(2001, 0, 1), seconds: 40, account: "a1" })).toEqual({ rejected: true });
    expect(seen).toEqual([]);
  });

  it("a play ListenBrainz refuses is rejected; a server error is thrown to be retried", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    next.push({ status: 400 });
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" })).toEqual({ rejected: true });
    next.push({ status: 503 });
    await expect(lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" })).rejects.toThrow(/503/);
  });

  it("a bad token, or none, is signed out; a token not read yet asks for a pause", async () => {
    const lb = await loadLb({ a1: "bad", unread: undefined });
    next.push({ status: 401 });
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" })).toEqual({ signedOut: true });
    expect(seen).toHaveLength(1);
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "c3" })).toEqual({ signedOut: true });
    expect(await lb.playedMany([{ song: SONG, at: AT, seconds: 40, account: "c3" }])).toEqual({ signedOut: true });
    expect(await lb.liked({ song: SONG, on: true, account: "c3" })).toEqual({ signedOut: true });
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "unread" })).toEqual({ retryAfter: 30 });
    expect(await lb.playedMany([{ song: SONG, at: AT, seconds: 40, account: "unread" }])).toEqual({ retryAfter: 30 });
    expect(await lb.liked({ song: SONG, on: true, account: "unread" })).toEqual({ retryAfter: 30 });
    expect(seen).toHaveLength(1);
    next.push({ status: 401 });
    expect(await lb.playedMany([{ song: SONG, at: AT, seconds: 40, account: "a1" }])).toEqual({ signedOut: true });
    next.push({ status: 401 });
    expect(await lb.liked({ song: SONG, on: true, account: "a1" })).toEqual({ signedOut: true });
  });

  it("now playing is a playing_now listen with no listened_at, under its account's token", async () => {
    const lb = await loadLb({ a1: "tok-a", b2: "tok-b" });
    expect(await lb.playing({ song: SONG, account: "b2" })).toEqual({});
    expect(seen).toEqual([{ method: "POST", path: "/1/submit-listens", auth: "Token tok-b", body: {
      listen_type: "playing_now",
      payload: [{ track_metadata: { artist_name: "Adele", track_name: "Hello", release_name: "25", additional_info: {
        duration_ms: 295400, recording_mbid: MBID, isrc: "GBBKS1500214", submission_client: "melo", media_player: "melo" } } }],
    } }]);
  });

  it("now playing with no artist or no token sends nothing", async () => {
    const lb = await loadLb({ a1: "tok-a", none: "" });
    expect(await lb.playing({ song: { ...SONG, artists: [] }, account: "a1" })).toEqual({ rejected: true });
    expect(await lb.playing({ song: SONG, account: "none" })).toEqual({ signedOut: true });
    expect(seen).toEqual([]);
  });

  it("now playing inside a rate-limit window is not waited out or sent", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    next.push({ status: 429, headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset-In": "5" } });
    expect(await lb.playing({ song: SONG, account: "a1" })).toEqual({ retryAfter: 5 });
    expect(await lb.playing({ song: SONG, account: "a1" })).toEqual({ retryAfter: 5 });
    expect(seen).toHaveLength(1);
  });

  it("429 waits for the reset", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT + 60_000);
    const lb = await loadLb({ a1: "tok-a" });
    next.push({ status: 429, headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset-In": "5",
                                        "X-RateLimit-Reset": String(Math.floor(AT / 1000) + 65) } });
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" })).toEqual({ retryAfter: 5 });
    vi.setSystemTime(AT + 64_000);
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" })).toEqual({ retryAfter: 1 });
    expect(seen).toHaveLength(1);
    vi.setSystemTime(AT + 65_000);
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" })).toEqual({});
    expect(seen).toHaveLength(2);
  });

  it("the last request of a window waits for its reset, read from Reset when Reset-In is missing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT + 60_000);
    const lb = await loadLb({ a1: "tok-a" });
    next.push({ status: 200, headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(Math.floor(AT / 1000) + 70) } });
    expect(await lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" })).toEqual({});
    expect(await lb.liked({ song: SONG, on: true, account: "a1" })).toEqual({ retryAfter: 10 });
    vi.setSystemTime(AT + 70_000);
    expect(await lb.liked({ song: SONG, on: true, account: "a1" })).toEqual({});
    expect(seen).toHaveLength(2);
  });

  it("Send past plays goes as import batches, the plays it cannot send refused by index", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    const plays = [{ song: SONG, at: AT - 3000, seconds: 200, account: "a1" },
                   { song: { title: "No artist", artists: [], keys: [] }, at: AT - 2000, seconds: 50, account: "a1" },
                   { song: { title: "T", artists: ["A"], keys: [] }, at: AT - 1000, seconds: 50, account: "a1" }];
    expect(await lb.playedMany(plays)).toEqual({ rejected: [1] });
    expect(seen).toHaveLength(1);
    expect(seen[0].path).toBe("/1/submit-listens");
    expect(seen[0].auth).toBe("Token tok-a");
    expect(seen[0].body.listen_type).toBe("import");
    expect(seen[0].body.payload.map((l: any) => [l.listened_at, l.track_metadata.track_name]))
      .toEqual([[Math.floor((AT - 3000) / 1000), "Hello"], [Math.floor((AT - 1000) / 1000), "T"]]);
  });

  it("a batch ListenBrainz refuses asks melo to send each play alone", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    next.push({ status: 400 });
    expect(await lb.playedMany([{ song: SONG, at: AT, seconds: 200, account: "a1" }])).toEqual({ retry: true });
  });

  it("a 429 during a 1000-listen import waits out the window and sends it again as one import", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    const plays = Array.from({ length: 1000 }, (_, i) => ({ song: SONG, at: AT + i * 1000, seconds: 200, account: "a1" }));
    next.push({ status: 429, headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset-In": "1" } });
    const t0 = Date.now();
    expect(await lb.playedMany(plays)).toEqual({ rejected: [] });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
    expect(seen.map((r) => [r.body.listen_type, r.body.payload.length])).toEqual([["import", 1000], ["import", 1000]]);
  });

  it("a rate-limit window past 15 s is no failure: melo is asked to wait, and the batch stays whole", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    next.push({ status: 429, headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset-In": "16" } });
    const t0 = Date.now();
    expect(await lb.playedMany([{ song: SONG, at: AT, seconds: 200, account: "a1" }])).toEqual({ retryAfter: 16 });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(seen).toHaveLength(1);
  });

  it("a batch over the payload limit goes in requests that fit it, and a listen over 10,240 bytes is refused", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    const big = (n: number) => ({ song: { title: "x".repeat(9000) + n, artists: ["A"], keys: [] }, at: AT + n * 1000,
                                  seconds: 50, account: "a1" });
    const huge = { song: { title: "y".repeat(11000), artists: ["A"], keys: [] }, at: AT, seconds: 50, account: "a1" };
    const plays = [huge, ...Array.from({ length: 1200 }, (_, i) => big(i))];
    expect(await lb.playedMany(plays)).toEqual({ rejected: [0] });
    expect(seen.length).toBeGreaterThan(1);
    for (const s of seen) {
      expect(s.body.listen_type).toBe("import");
      expect(s.body.payload.length).toBeLessThanOrEqual(1000);
      expect(Buffer.byteLength(JSON.stringify(s.body))).toBeLessThanOrEqual(10_240_000);
    }
    expect(seen.reduce((n, s) => n + s.body.payload.length, 0)).toBe(1200);
  });

  it("a like is sent as feedback when the song has a recording MBID, else refused unsent", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    expect(await lb.liked({ song: SONG, on: true, account: "a1" })).toEqual({});
    expect(await lb.liked({ song: SONG, on: false, account: "a1" })).toEqual({});
    expect(await lb.liked({ song: { title: "T", artists: ["A"], keys: [] }, on: true, account: "a1" })).toEqual({ rejected: true });
    expect(seen.map((s) => [s.path, s.auth, s.body])).toEqual([
      ["/1/feedback/recording-feedback", "Token tok-a", { recording_mbid: MBID, score: 1 }],
      ["/1/feedback/recording-feedback", "Token tok-a", { recording_mbid: MBID, score: 0 }]]);
  });

  it("a song that names its copy names no page or service", async () => {
    const lb = await loadLb({ a1: "tok-a" });
    await lb.played({ song: SONG, at: AT, seconds: 40, account: "a1" });
    const info = seen[0].body.payload[0].track_metadata.additional_info;
    expect(info.origin_url).toBeUndefined();
    expect(info.music_service).toBeUndefined();
  });
});

describe.skipIf(!HAS_PLUGIN)("the ListenBrainz plugin in melo's plugin host", () => {
  let root = "";
  beforeAll(() => { execSync("npm run build", { cwd: resolve(__dirname, "../..") }); }, 120000);
  beforeEach(() => {
    root = tempDir("melo-lb-");
    mkdirSync(join(root, "plugins"), { recursive: true });
    cpSync(PLUGIN_DIR, join(root, "plugins", "listenbrainz"), { recursive: true });
  });
  afterEach(async () => { await _resetForTests(); rmSync(root, { recursive: true, force: true }); });

  it("starts as a scrobbler, and a profile with no token is signed out without a request", async () => {
    initPlugins({ pluginsDir: join(root, "plugins"), pluginDataRoot: join(root, "plugin-data"), box: null,
                  hostPath: resolve(__dirname, "../../dist/melo-plugin-host.mjs"),
                  enabled: { listenbrainz: true }, grants: { listenbrainz: { ...EMPTY_GRANTS, scrobbling: true } },
                  onChanged: () => {}, settingsFor: () => ({}),
                  profileSettingsFor: () => ({ accounts: {}, blank: { token: "" } }) });
    const t0 = Date.now();
    while (listPlugins().find((p) => p.id === "listenbrainz")?.state !== "running") {
      if (Date.now() - t0 > 8000) throw new Error(`not running: ${JSON.stringify(listPlugins())}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(scrobblerLimits("listenbrainz")).toEqual({ batch: 1000 });
    expect(await pluginScrobble("listenbrainz", "played", { song: SONG, at: AT, seconds: 40, account: "0123456789abcdef" }))
      .toBe("signedOut");
    expect(await pluginNowPlaying("listenbrainz", { song: SONG, account: "0123456789abcdef" })).toBe(true);
    expect(seen).toEqual([]);
  });
});
