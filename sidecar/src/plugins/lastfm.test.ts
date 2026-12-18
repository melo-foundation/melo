import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { existsSync } from "fs";
import { createHash } from "crypto";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { join, resolve } from "path";
import { loadPluginDir } from "./manifest";

const PLUGIN_DIR = resolve(__dirname, "../../../plugins/lastfm");
const HAS_PLUGIN = existsSync(join(PLUGIN_DIR, "manifest.json"));
const origFetch = globalThis.fetch;
const KEYS = { key: "k123", secret: "s456" };
const SERVERS = ["ws.audioscrobbler.com", "libre.fm", "gnufm.example.org", "192.168.1.5:8080"];
const GNUFM = { key: "6d656c6f2d6d757369632d706c617965", secret: "6d656c6f2d676e75666d2d7365637265" };

type Call = { http: string; params: Record<string, string>; at?: string };
let server: Server;
let base = "";
const calls: Call[] = [];
let answer: (method: string, p: Record<string, string>) => { status?: number; body: unknown } = () => ({ body: {} });
beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const u = new URL(req.url!, "http://x");
      const params = Object.fromEntries(req.method === "POST" ? new URLSearchParams(raw) : u.searchParams);
      calls.push({ http: req.method!, params });
      const a = answer(params.method, params);
      res.writeHead(a.status ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  calls.length = 0;
  answer = () => ({ body: {} });
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = new URL(String(input));
    if (!SERVERS.includes(u.host)) throw new Error(`not a known server: ${u}`);
    const r = await origFetch(base + u.pathname + u.search, init);
    calls[calls.length - 1].at = `${u.protocol}//${u.host}${u.pathname}`;
    return r;
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = origFetch; });

function sig(p: Record<string, string>, secret = KEYS.secret): string {
  const s = Object.keys(p).filter((k) => k !== "format" && k !== "api_sig").sort().map((k) => k + p[k]).join("");
  return createHash("md5").update(s + secret, "utf8").digest("hex");
}

type Source = { identify: (song: any) => Promise<any>; check: (o: any) => Promise<any>; played: (e: any) => Promise<any>; playing: (e: any) => Promise<any>; playedMany: (p: any[]) => Promise<any>;
                liked: (e: any) => Promise<any> };
async function loadLastfm(sessions: Record<string, string | undefined> = {}, rows: Record<string, string | undefined> = {},
                          keys: { key: string; secret: string } = KEYS) {
  const mod = await import(resolve(PLUGIN_DIR, "main.js") + `?${Math.random()}`);
  let source: Source | null = null;
  const store: Record<string, unknown> = {};
  const approved: string[] = [];
  const written: Array<[string, unknown, string | undefined]> = [];
  const heard: Array<() => void> = [], named: string[] = [];
  const melo = {
    registerSource(def: Source) { source = def; },
    storage: { get: (k: string) => store[k], set: (k: string, v: unknown) => { store[k] = v; } },
    settings: {
      get: (k: string, account?: string) => k === "session" ? (account === undefined ? undefined
          : Object.prototype.hasOwnProperty.call(sessions, account) ? sessions[account] : "")
        : Object.prototype.hasOwnProperty.call(rows, k) ? rows[k] : k === "secret" ? "" : undefined,
      set: async (k: string, v: unknown, account?: string) => { written.push([k, v, account]); if (account) sessions[account] = String(v); },
      all: () => ({}), on: (t: string, cb: () => void) => { if (t === "changed") heard.push(cb); },
    },
    auth: { approve: async (url: string) => { approved.push(url); } },
    setName: (n: string) => { named.push(n); },
    log: () => {},
  };
  await mod.default(melo, { ...keys, pollMs: 10 });
  const change = (k: string, v: string) => { rows[k] = v; for (const cb of heard) cb(); };
  return { lf: source!, store, approved, written, named, change, name: (source as any)!.name as string };
}

const SONG = { title: "Hello", artists: ["Adele"], album: "25", duration: 295.4, keys: [{ kind: "mbid", value: "m-1" }] };
const AT = Date.UTC(2026, 11, 3, 20, 15, 7);

describe.skipIf(!HAS_PLUGIN)("the Last.fm plugin", () => {
  it("is a scrobbler on Last.fm, Libre.fm or another server, added once for each, that signs in in the browser", () => {
    const p = loadPluginDir(PLUGIN_DIR);
    expect(p.error).toBeNull();
    expect(p.manifest!.source!.roles).toEqual(["scrobbler", "identifier"]);
    expect(p.manifest!.settings.map((f) => [f.key, f.type, f.label, f.connect === true, f.perProfile === true,
                                            f.when?.value ?? null])).toEqual([
      ["service", "select", "Server", true, false, null], ["server", "text", "API URL", true, false, "other"],
      ["apiKey", "text", "API key", true, false, "lastfm"], ["secret", "secret", "Shared secret", true, false, "lastfm"],
      ["session", "secret", "Session key", false, true, null]]);
    expect(p.manifest!.settings[0].options!.map((o) => [o.label, o.value])).toEqual([
      ["Last.fm", "lastfm"], ["Libre.fm", "librefm"], ["Other", "other"]]);
    expect(p.manifest!.settings[0].default).toBe("lastfm");
    expect(p.manifest!.source!.scrobbler).toEqual({ batch: 50, minSeconds: 31, maxAgeDays: 14 });
    expect(p.manifest!.sources).toEqual({ kind: "scrobbler", multiInstance: true });
    expect(p.manifest!.permissions).toMatchObject({ network: ["ws.audioscrobbler.com", "www.last.fm", "libre.fm"],
                                                    server: "server", scrobbling: true });
    expect(p.manifest!.source!.timeouts).toEqual({ check: 60000 });
  });

  it("signs in: a token, the approval page in the browser, then the session for that account", async () => {
    let asked = 0;
    answer = (m) => m === "auth.getToken" ? { body: { token: "tok" } }
      : ++asked < 3 ? { body: { error: 14, message: "This token has not been authorized" } }
      : { body: { session: { name: "anna", key: "sk-1", subscriber: 0 } } };
    const { lf, approved, written, store } = await loadLastfm();
    expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
    expect(approved).toEqual(["https://www.last.fm/api/auth/?api_key=k123&token=tok"]);
    expect(written).toEqual([["session", "sk-1", "a1"]]);
    expect(store.names).toEqual({ a1: "anna" });
    expect(store.sessionKeys).toEqual({ a1: "k123" });
    const get = calls.find((c) => c.params.method === "auth.getSession")!;
    expect(get.params.api_sig).toBe(sig(get.params));
    expect(calls.some((c) => c.params.method === "user.getInfo")).toBe(false);
  });

  it("a stored session passes without a call", async () => {
    const { lf, store } = await loadLastfm({ a1: "sk-1" });
    store.names = { a1: "anna" };
    expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
    expect(calls).toEqual([]);
  });

  it("an approval that never comes says so", async () => {
    answer = (m) => m === "auth.getToken" ? { body: { token: "tok" } } : { body: { error: 14, message: "not authorized" } };
    const { lf } = await loadLastfm();
    await expect(lf.check({ account: "a1", waitMs: 50 })).rejects.toThrow("Last.fm: not approved in the browser");
  });

  it("a play goes to track.scrobble, signed, under its account's session", async () => {
    answer = () => ({ body: { scrobbles: { "@attr": { accepted: 1, ignored: 0 } } } });
    const { lf } = await loadLastfm({ a1: "sk-1" });
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({});
    expect(calls).toHaveLength(1);
    const p = calls[0].params;
    expect(calls[0].http).toBe("POST");
    expect(p).toMatchObject({ method: "track.scrobble", sk: "sk-1", api_key: "k123", "artist[0]": "Adele", "track[0]": "Hello",
                              "album[0]": "25", "timestamp[0]": String(Math.floor(AT / 1000)), "duration[0]": "295",
                              "mbid[0]": "m-1" });
    expect(p.api_sig).toBe(sig(p));
  });

  it("now playing goes to track.updateNowPlaying, signed, under its account's session, with no timestamp", async () => {
    answer = () => ({ body: { nowplaying: { ignoredMessage: { code: "0" } } } });
    const { lf } = await loadLastfm({ a1: "sk-1" });
    expect(await lf.playing({ song: SONG, account: "a1" })).toEqual({});
    expect(calls).toHaveLength(1);
    const p = calls[0].params;
    expect(calls[0].http).toBe("POST");
    expect(p).toEqual({ method: "track.updateNowPlaying", sk: "sk-1", api_key: "k123", artist: "Adele", track: "Hello",
                        album: "25", duration: "295", mbid: "m-1", api_sig: sig(p), format: "json" });
  });

  it("now playing with no artist or no session sends nothing", async () => {
    const { lf } = await loadLastfm({ a1: "sk-1" });
    expect(await lf.playing({ song: { ...SONG, artists: [] }, account: "a1" })).toEqual({ rejected: true });
    expect(await lf.playing({ song: SONG, account: "b2" })).toEqual({ signedOut: true });
    expect(calls).toEqual([]);
  });

  it("plays go 50 to a call, and ones Last.fm ignored are not sent again", async () => {
    answer = (m, p) => ({ body: { scrobbles: { "@attr": { accepted: 1, ignored: 1 },
      scrobble: [{ ignoredMessage: { code: "0" } }, { ignoredMessage: { code: "3" } }] } } });
    const { lf } = await loadLastfm({ a1: "sk-1" });
    const plays = [0, 1].map((i) => ({ song: SONG, at: AT + i * 1000, seconds: 200, account: "a1" }));
    expect(await lf.playedMany(plays)).toEqual({ rejected: [1] });
  });

  it("a session Last.fm no longer knows is signed out, and dropped so the next check signs in", async () => {
    answer = () => ({ status: 403, body: { error: 9, message: "Invalid session key" } });
    const { lf, written } = await loadLastfm({ a1: "sk-1" });
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ signedOut: true });
    expect(written).toEqual([["session", "", "a1"]]);
  });

  it("no session is signed out, with no call", async () => {
    const { lf } = await loadLastfm();
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ signedOut: true });
    expect(calls).toEqual([]);
  });

  it("the rate limit waits", async () => {
    answer = () => ({ status: 429, body: { error: 29, message: "Rate limit exceeded" } });
    const { lf } = await loadLastfm({ a1: "sk-1" });
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ retryAfter: 60 });
  });

  it("a like loves the track, an unlike unloves it", async () => {
    answer = () => ({ body: {} });
    const { lf } = await loadLastfm({ a1: "sk-1" });
    await lf.liked({ song: SONG, on: true, account: "a1" });
    await lf.liked({ song: SONG, on: false, account: "a1" });
    expect(calls.map((c) => [c.params.method, c.params.artist, c.params.track])).toEqual([
      ["track.love", "Adele", "Hello"], ["track.unlove", "Adele", "Hello"]]);
    for (const c of calls) expect(c.params.api_sig).toBe(sig(c.params));
  });

  it("identify looks the song up with the user's own API key", async () => {
    answer = (m, p) => m === "track.getInfo" ? { body: { track: { name: "Hello", mbid: "rec-1",
      artist: { name: "Adele" }, album: { title: "25" } } } } : { body: {} };
    const { lf } = await loadLastfm({}, { apiKey: "user-key" });
    expect(await lf.identify({ title: "hello", artists: ["adele"], keys: [] })).toEqual({
      mbid: "rec-1", title: "Hello", artists: ["Adele"], album: "25" });
    expect(calls[0].params).toMatchObject({ method: "track.getInfo", api_key: "user-key", artist: "adele", track: "hello",
                                           autocorrect: "1" });
  });

  it("identify without the user's API key asks with melo's", async () => {
    answer = () => ({ body: { track: { name: "Hello", artist: { name: "Adele" } } } });
    const { lf } = await loadLastfm();
    expect(await lf.identify({ title: "Hello", artists: ["Adele"], keys: [] })).toEqual({ title: "Hello", artists: ["Adele"] });
    expect(calls[0].params.api_key).toBe("k123");
  });

  it("identify with no key at all asks nothing", async () => {
    const { lf } = await loadLastfm({}, {}, { key: "", secret: "" });
    expect(await lf.identify({ title: "Hello", artists: ["Adele"], keys: [] })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("identify says Last.fm's refusal", async () => {
    answer = () => ({ status: 403, body: { error: 26, message: "Suspended API key" } });
    const { lf } = await loadLastfm({}, { apiKey: "user-key" });
    await expect(lf.identify({ title: "Hello", artists: ["Adele"], keys: [] })).rejects.toThrow("Last.fm: Suspended API key");
  });

  it("a track Last.fm does not know identifies as nothing", async () => {
    answer = () => ({ body: { error: 6, message: "Track not found" } });
    const { lf } = await loadLastfm({}, { apiKey: "user-key" });
    expect(await lf.identify({ title: "Nope", artists: ["Nobody"], keys: [] })).toBeNull();
  });

  it("signs in and scrobbles with the user's own API key and shared secret", async () => {
    answer = (m) => m === "auth.getToken" ? { body: { token: "tok" } }
      : m === "auth.getSession" ? { body: { session: { name: "anna", key: "sk-9" } } }
      : { body: { scrobbles: { "@attr": { accepted: 1, ignored: 0 } } } };
    const rows = { apiKey: "user-key", secret: "user-secret" };
    const { lf, approved } = await loadLastfm({}, rows);
    expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
    expect(approved).toEqual(["https://www.last.fm/api/auth/?api_key=user-key&token=tok"]);
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({});
    for (const c of calls) {
      expect(c.params.api_key).toBe("user-key");
      expect(c.params.api_sig).toBe(sig(c.params, "user-secret"));
    }
    expect(calls.map((c) => c.params.method)).toEqual(["auth.getToken", "auth.getSession", "track.scrobble"]);
  });

  it("with no key at all, sign-in says what to enter and plays wait as signed out", async () => {
    const { lf } = await loadLastfm({ a1: "sk-1" }, {}, { key: "", secret: "" });
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ signedOut: true });
    const { lf: fresh } = await loadLastfm({}, {}, { key: "", secret: "" });
    await expect(fresh.check({ account: "a1" })).rejects.toThrow("Last.fm: enter your API key and shared secret");
    expect(calls).toEqual([]);
  });

  it("a secret or session the keyring has not read yet waits", async () => {
    const { lf } = await loadLastfm({ a1: "sk-1" }, { apiKey: "user-key", secret: undefined });
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ retryAfter: 30 });
    const { lf: unread } = await loadLastfm({ a1: undefined });
    expect(await unread.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ retryAfter: 30 });
    expect(calls).toEqual([]);
  });
  it("a session made with another API key signs in again", async () => {
    answer = (m) => m === "auth.getToken" ? { body: { token: "tok" } } : { body: { session: { name: "anna", key: "sk-2" } } };
    const { lf, store, written } = await loadLastfm({ a1: "sk-1" }, { apiKey: "user-key", secret: "user-secret" });
    store.names = { a1: "anna" };
    store.sessionKeys = { a1: "k123" };
    expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
    expect(written).toEqual([["session", "sk-2", "a1"]]);
    expect(store.sessionKeys).toEqual({ a1: "user-key" });
  });

  const CHOICES = [
    { label: "Last.fm", rows: { apiKey: "user-key", secret: "user-secret" }, api: "https://ws.audioscrobbler.com/2.0/",
      auth: "https://www.last.fm/api/auth/", name: "Last.fm", keys: { key: "user-key", secret: "user-secret" } },
    { label: "Libre.fm", rows: { service: "librefm" }, api: "https://libre.fm/2.0/", auth: "https://libre.fm/api/auth/",
      name: "Libre.fm", keys: GNUFM },
    { label: "Other", rows: { service: "other", server: "https://gnufm.example.org/2.0" },
      api: "https://gnufm.example.org/2.0/", auth: "https://gnufm.example.org/api/auth/", name: "Last.fm", keys: GNUFM },
    { label: "Other on the local network over http", rows: { service: "other", server: "http://192.168.1.5:8080/" },
      api: "http://192.168.1.5:8080/2.0/", auth: "http://192.168.1.5:8080/api/auth/", name: "Last.fm", keys: GNUFM },
  ];
  for (const c of CHOICES) {
    describe(`on ${c.label}`, () => {
      it("signs in at that server's approval page, and every call goes there, signed", async () => {
        let asked = 0;
        answer = (m) => m === "auth.getToken" ? { body: { token: "tok" } }
          : m === "auth.getSession" ? (++asked < 2 ? { body: { error: 14, message: "not yet" } }
                                                  : { body: { session: { name: "anna", key: "sk-1" } } })
          : m === "track.scrobble" ? { body: { scrobbles: { "@attr": { accepted: 1, ignored: 0 },
                                                            scrobble: { ignoredMessage: { code: "0", "#text": "" } } } } }
          : { body: {} };
        const { lf, approved, store } = await loadLastfm({}, c.rows);
        expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
        expect(approved).toEqual([`${c.auth}?api_key=${c.keys.key}&token=tok`]);
        expect(await lf.playing({ song: SONG, account: "a1" })).toEqual({});
        expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({});
        await lf.liked({ song: SONG, on: true, account: "a1" });
        expect(calls.map((x) => [x.params.method, x.at])).toEqual([
          ["auth.getToken", c.api], ["auth.getSession", c.api], ["auth.getSession", c.api],
          ["track.updateNowPlaying", c.api], ["track.scrobble", c.api], ["track.love", c.api]]);
        for (const x of calls) {
          expect(x.params.api_key).toBe(c.keys.key);
          expect(x.params.api_sig).toBe(sig(x.params, c.keys.secret));
        }
        expect(calls.slice(3).every((x) => x.params.sk === "sk-1" && x.http === "POST")).toBe(true);
        calls.length = 0;
        expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
        expect(calls).toEqual([]);
        expect(Object.keys(store.sessionKeys as object)).toEqual(["a1"]);
      });

      it("names the server in what fails", async () => {
        answer = () => ({ status: 500, body: {} });
        const { lf } = await loadLastfm({ a1: "sk-1" }, c.rows);
        const host = new URL(c.api).host;
        const named = c.label === "Libre.fm" ? "Libre.fm" : c.label === "Last.fm" ? "Last.fm" : host;
        await expect(lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" }))
          .rejects.toThrow(`${named}: the server did not answer`);
      });
    });
  }

  it("Other needs an API URL, and https unless the server is on this computer or network", async () => {
    const { lf } = await loadLastfm({}, { service: "other" });
    await expect(lf.check({ account: "a1" })).rejects.toMatchObject({ message: "Enter the API URL.", setting: "server" });
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ signedOut: true });
    const { lf: open } = await loadLastfm({}, { service: "other", server: "http://gnufm.example.org/2.0/" });
    await expect(open.check({ account: "a1" })).rejects.toMatchObject({
      message: "gnufm.example.org: use an https:// address", setting: "server" });
    expect(calls).toEqual([]);
  });

  it("Libre.fm and Other ignore a Last.fm key and secret left in their rows", async () => {
    answer = () => ({ body: { token: "tok" } });
    const { lf } = await loadLastfm({}, { service: "librefm", apiKey: "user-key", secret: "user-secret" });
    await lf.check({ account: "a1", waitMs: 0 }).catch(() => {});
    expect(calls[0].params.api_key).toBe(GNUFM.key);
  });

  it("identify asks Last.fm only", async () => {
    const { lf } = await loadLastfm({}, { service: "librefm", apiKey: "user-key" });
    expect(await lf.identify({ title: "Hello", artists: ["Adele"], keys: [] })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a session from another server is not sent there, and the next check signs in on the new one", async () => {
    answer = (m) => m === "auth.getToken" ? { body: { token: "tok" } } : { body: { session: { name: "anna", key: "sk-2" } } };
    const rows: Record<string, string> = { apiKey: "user-key", secret: "user-secret" };
    const { lf, store, written } = await loadLastfm({ a1: "sk-1" }, rows);
    store.names = { a1: "anna" };
    store.sessionKeys = { a1: "user-key" };
    rows.service = "librefm";
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({ signedOut: true });
    expect(calls).toEqual([]);
    expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
    expect(written).toEqual([["session", "sk-2", "a1"]]);
    expect(store.sessionKeys).toEqual({ a1: "https://libre.fm/2.0/" });
    expect(calls.every((x) => x.at === "https://libre.fm/2.0/")).toBe(true);
  });

  it("a Last.fm setup from before servers stays the first copy on Last.fm, with its key, secret and session", async () => {
    answer = () => ({ body: { scrobbles: { "@attr": { accepted: 1, ignored: 0 } } } });
    const { lf, store } = await loadLastfm({ a1: "sk-old" }, { apiKey: "user-key", secret: "user-secret" });
    store.names = { a1: "anna" };
    expect(await lf.check({ account: "a1" })).toEqual({ ok: true, account: "anna" });
    expect(await lf.played({ song: SONG, at: AT, seconds: 200, account: "a1" })).toEqual({});
    expect(calls.map((x) => [x.params.method, x.at, x.params.sk, x.params.api_key])).toEqual([
      ["track.scrobble", "https://ws.audioscrobbler.com/2.0/", "sk-old", "user-key"]]);
    expect(calls[0].params.api_sig).toBe(sig(calls[0].params, "user-secret"));
  });

  it("each copy is its own: settings and sessions of one never reach another", async () => {
    answer = () => ({ body: {} });
    const a = await loadLastfm({ a1: "sk-lastfm" }, { apiKey: "user-key", secret: "user-secret" });
    const b = await loadLastfm({ a1: "sk-libre" }, { service: "librefm" });
    b.store.sessionKeys = { a1: "https://libre.fm/2.0/" };
    await a.lf.playing({ song: SONG, account: "a1" });
    await b.lf.playing({ song: SONG, account: "a1" });
    expect(calls.map((x) => [x.at, x.params.sk])).toEqual([
      ["https://ws.audioscrobbler.com/2.0/", "sk-lastfm"], ["https://libre.fm/2.0/", "sk-libre"]]);
  });

  it("names the copy for its server at start, and again as soon as the user picks another", async () => {
    expect((await loadLastfm()).name).toBe("Last.fm");
    expect((await loadLastfm({}, { service: "librefm" })).name).toBe("Libre.fm");
    const { name, named, change } = await loadLastfm({}, {});
    expect(name).toBe("Last.fm");
    change("service", "librefm");
    change("apiKey", "x");
    change("service", "other");
    change("server", "https://gnufm.example.org/2.0/");
    change("service", "lastfm");
    expect(named).toEqual(["Libre.fm", "Last.fm", "gnufm.example.org", "Last.fm"]);
  });
});
