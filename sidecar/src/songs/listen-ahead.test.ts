import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import type { Copy } from "./copies";
import { MIN_OVERLAP, type Print } from "./fingerprint";
import { Identity, type Found, type IdentitySettings, type Matcher } from "./identity";
import { BACKGROUND_GAP_MS, BROWSE_CAP, MatchQueue } from "./matching";
import type { Quality } from "./model";
import { AlwaysPass, followIdentity, GoneRun, headFetch, headFetchFor, HeadLog, headOf, headResult, LISTEN_DAILY, removeOwnHeads, SourceDown, sweepHeads,
         type AlwaysDeps } from "./listen-ahead";
import { tempDir } from "../test-temp";
import { Skips } from "./skips";

const DAY = 86_400_000;
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Song", channel: "A", artists: ["A"], duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const found = (source: string, id: string, extra: Partial<Found["side"]> = {}): Found => ({
  source, copy: { source, id, media: "sound" }, side: { title: "Song", artists: ["A"], duration: 201, keys: [], ...extra },
});
const copy = (source: string, id: string, quality?: Quality): Copy =>
  ({ key: `${source}:${id}`, kind: "stream", source, id, media: "sound", trackId: "", ...(quality ? { quality } : {}) });
function print(seed: number, frames = 400): Print {
  let x = seed >>> 0 || 1;
  const raw = Array.from({ length: frames }, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; });
  return { duration: 200, raw, compressed: `p${seed}` };
}
const rangeOf = (init?: RequestInit) => new Headers(init?.headers).get("range");
function coverOf(raw: number[], seed = 7): number[] {
  let x = seed;
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
  return raw.map((v) => { let mask = 0; for (let i = 0; i < 4; i++) mask |= 1 << (next() % 32); return (v ^ mask) >>> 0; });
}

describe("listening ahead", () => {
  let dir = "";
  let n = 0;
  const tmp = () => join(dir, `ahead-${process.pid}-${++n}.head`);
  const files = () => readdirSync(dir);

  beforeEach(() => {
    dir = tempDir("melo-ahead-");
    vi.stubEnv("XDG_RUNTIME_DIR", dir);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  describe("a head", () => {
    it("a head covers the asked seconds", async () => {
      for (const [quality, last] of [[{ bitrate: 128, estimated: false }, 125 * 128000 / 8 - 1],
                                     [{ bitrate: 256, estimated: true }, 125 * 256000 / 8 - 1]] as const) {
        const ranges: Array<string | null> = [];
        const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
          ranges.push(rangeOf(init));
          return new Response(new Uint8Array(5_000_000).fill(7), { status: 200, headers: { "content-type": "audio/mpeg" } });
        }) as unknown as typeof globalThis.fetch;
        const file = await headOf(copy("soundcloud", "sc:1"), 120, {
          resolve: async () => ({ url: "https://cdn.example/a.mp3", ...(quality ? { quality } : {}) }), fetch, tmp });
        expect(ranges).toEqual([`bytes=0-${last}`]);
        expect(statSync(file!).size).toBe(last + 1);
        rmSync(file!);
      }
    });

    it("a head with no declared bitrate takes the stream's length over its duration", async () => {
      const total = 320_000 / 8 * 240;
      const ranges: Array<string | null> = [];
      let sent = 0;
      const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        ranges.push(rangeOf(init));
        const body = new ReadableStream<Uint8Array>({
          pull(c) { if (sent >= total) { c.close(); return; } const n = Math.min(65536, total - sent); sent += n; c.enqueue(new Uint8Array(n).fill(0x5a)); },
        }, { highWaterMark: 0 });
        return new Response(body, { status: 206, headers: { "content-type": "audio/mp4", "content-range": `bytes 0-${total - 1}/${total}` } });
      }) as unknown as typeof globalThis.fetch;
      const logs: string[] = [];
      const h = await headResult(copy("nullbeat", "n1"), 120, {
        resolve: async () => ({ url: "https://cdn.example/a.m4a", duration: 240 }), fetch, tmp, log: (m) => logs.push(m) });
      expect(ranges).toEqual([`bytes=0-${32 * 1024 * 1024 - 1}`]);
      expect("file" in h && statSync(h.file).size).toBe(total * 125 / 240);
      expect(sent).toBeLessThan(total * 125 / 240 + 3 * 65536);
      expect(logs).toEqual([`[listen] nullbeat:n1: head ${total * 125 / 240} bytes by length over duration`]);
      if ("file" in h) rmSync(h.file);
    });

    it("a Music folder's copy is read from its file, which stays", async () => {
      const src = join(dir, "song.flac");
      writeFileSync(src, new Uint8Array(3_000_000).fill(5));
      const fetch = vi.fn() as unknown as typeof globalThis.fetch;
      const file = await headOf(copy("folder", "folder:a/song.flac"), 120, {
        resolve: async () => ({ url: `file://${src}`, quality: { bitrate: 128, estimated: false } }), fetch, tmp });
      expect(statSync(file!).size).toBe(125 * 128000 / 8);
      expect(readFileSync(file!)[0]).toBe(5);
      expect(fetch).not.toHaveBeenCalled();
      rmSync(file!);
      expect(existsSync(src)).toBe(true);
    });

    it("a head sends the stream's own headers with its bounded Range", async () => {
      const seen: Array<[string | null, string | null]> = [];
      const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        const h = new Headers(init?.headers);
        seen.push([h.get("range"), h.get("user-agent")]);
        return new Response(new Uint8Array(10));
      }) as unknown as typeof globalThis.fetch;
      const file = await headOf(copy("youtube", "v1"), 120, {
        resolve: async () => ({ url: "https://rr1.googlevideo.com/videoplayback?x", quality: { bitrate: 50, estimated: true },
                                headers: { "User-Agent": "ua" } }), fetch, tmp });
      expect(seen).toEqual([["bytes=0-781249", "ua"]]);
      rmSync(file!);
    });

    it("an HLS copy fetches the segments covering it", async () => {
      const playlist = ["#EXTM3U", "#EXT-X-TARGETDURATION:10", '#EXT-X-MAP:URI="init.mp4"',
        ...Array.from({ length: 30 }, (_, i) => [`#EXTINF:10.0,`, `seg${i}.m4s`]).flat(), "#EXT-X-ENDLIST"].join("\n");
      const asked: string[] = [];
      const fetch = vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        asked.push(u.split("/").pop()!);
        if (u.endsWith(".m3u8")) return new Response(playlist, { headers: { "content-type": "application/vnd.apple.mpegurl" } });
        return new Response(u.split("/").pop()!);
      }) as unknown as typeof globalThis.fetch;
      const file = await headOf(copy("soundcloud", "sc:1"), 120, {
        resolve: async () => ({ url: "https://cdn.example/p/a.m3u8", mime: "application/vnd.apple.mpegurl" }), fetch, tmp });
      const segs = Array.from({ length: 13 }, (_, i) => `seg${i}.m4s`);
      expect(asked).toEqual(["a.m3u8", "init.mp4", ...segs]);
      expect(readFileSync(file!, "utf8")).toBe(["init.mp4", ...segs].join(""));
    });

    it("a whole stream is every byte, or every segment, of it", async () => {
      const ranges: Array<string | null> = [];
      const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        ranges.push(rangeOf(init));
        return new Response(new Uint8Array(5_000_000).fill(7), { status: 206, headers: { "content-type": "audio/mpeg" } });
      }) as unknown as typeof globalThis.fetch;
      const file = await headOf(copy("soundcloud", "sc:1"), Infinity, {
        resolve: async () => ({ url: "https://cdn.example/a.mp3", quality: { bitrate: 128, estimated: false } }), fetch, tmp });
      expect(ranges).toEqual([`bytes=0-${64 * 1024 * 1024 - 1}`]);
      expect(statSync(file!).size).toBe(5_000_000);
      rmSync(file!);
      const playlist = ["#EXTM3U", "#EXT-X-TARGETDURATION:10",
        ...Array.from({ length: 30 }, (_, i) => [`#EXTINF:10.0,`, `seg${i}.ts`]).flat(), "#EXT-X-ENDLIST"].join("\n");
      const hls = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith(".m3u8")) return new Response(playlist, { headers: { "content-type": "application/vnd.apple.mpegurl" } });
        return new Response(u.split("/").pop()!);
      }) as unknown as typeof globalThis.fetch;
      const all = await headOf(copy("soundcloud", "sc:1"), Infinity, { resolve: async () => ({ url: "https://cdn.example/p/a.m3u8" }), fetch: hls, tmp });
      expect(readFileSync(all!, "utf8")).toBe(Array.from({ length: 30 }, (_, i) => `seg${i}.ts`).join(""));
      const huge = (async () => new Response(new Uint8Array(64 * 1024 * 1024 + 1))) as unknown as typeof globalThis.fetch;
      expect(await headResult(copy("sc", "1"), Infinity, { resolve: async () => ({ url: "https://cdn.example/a.mp3" }), fetch: huge, tmp }))
        .toMatchObject({ fault: "copy" });
    });

    it("a whole stream is resolved as a play would be, a head as the smallest", async () => {
      const asked: Array<{ whole?: boolean } | undefined> = [];
      const fetch = (async () => new Response(new Uint8Array(10))) as unknown as typeof globalThis.fetch;
      const resolve = async (_c: unknown, o?: { whole?: boolean }) => { asked.push(o); return { url: "https://cdn.example/a.mp3" }; };
      rmSync((await headOf(copy("sc", "1"), Infinity, { resolve, fetch, tmp }))!);
      rmSync((await headOf(copy("sc", "1"), 120, { resolve, fetch, tmp }))!);
      expect(asked).toEqual([{ whole: true }, { whole: false }]);
    });

    it("an encrypted HLS copy or a failed fetch gives nothing and leaves no file", async () => {
      const locked = ["#EXTM3U", '#EXT-X-KEY:METHOD=AES-128,URI="k"', "#EXTINF:10.0,", "s0.ts", "#EXT-X-ENDLIST"].join("\n");
      const fetch = (async () => new Response(locked)) as unknown as typeof globalThis.fetch;
      expect(await headOf(copy("sc", "1"), 120, { resolve: async () => ({ url: "https://cdn.example/a.m3u8" }), fetch, tmp })).toBeNull();
      const refused = (async () => new Response("no", { status: 403 })) as unknown as typeof globalThis.fetch;
      expect(await headOf(copy("sc", "1"), 120, { resolve: async () => ({ url: "https://cdn.example/a.mp3" }), fetch: refused, tmp }))
        .toBeNull();
      expect(await headOf(copy("sc", "1"), 120, { resolve: async () => { throw new Error("gone"); }, fetch: refused, tmp })).toBeNull();
      expect(files()).toEqual([]);
    });

    it("a server copy's head is fetched from its own server; a refused address is the copy's fault", async () => {
      const real = globalThis.fetch;
      const asked: string[] = [];
      globalThis.fetch = (async (url: string) => { asked.push(String(url)); return new Response("x".repeat(100)); }) as typeof globalThis.fetch;
      try {
        const server = "http://192.168.1.5:4533/rest/stream.view?id=7";
        const allowed = (source: string) => async (url: string) => source === "subsonic" && new URL(url).host === "192.168.1.5:4533";
        const d = { resolve: async () => ({ url: server }), fetch: headFetch, fetchFor: (source: string) => headFetchFor(allowed(source)), tmp };
        const h = await headResult(copy("subsonic", "7"), 120, d);
        expect("file" in h && readFileSync(h.file, "utf8")).toBe("x".repeat(100));
        expect(asked).toEqual([server]);
        expect(await headResult(copy("other", "7"), 120, d)).toMatchObject({ fault: "copy" });
        expect(asked).toEqual([server]);
      } finally { globalThis.fetch = real; }
    });

    it("a head is never fetched from a local or private address", async () => {
      await expect(headFetch("http://10.0.0.7/a.mp3", { headers: { Range: "bytes=0-9" } })).rejects.toThrow(/local or private/);
      await expect(headFetch("http://127.0.0.1:9/a.mp3")).rejects.toThrow(/local or private/);
    });
  });

  describe("the pass", () => {
    let settings: IdentitySettings;
    let busy = false, downloading = false, metered = false;
    let matchers: Matcher[] = [];
    let pass: AlwaysPass | undefined, queue: MatchQueue | undefined;
    let fetched: string[] = [], resolved: string[] = [];
    let printed: (file: string) => Promise<Print | "missing" | null>;
    const logs: string[] = [];
    const changed: string[][] = [];
    const store = () => lib.songStore();
    const rows = (songId: string) => store().copiesOfSong(songId).map((c) => `${c.source}:${c.id} ${c.state} ${c.link.kind}`);
    const identity = () => new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: (m) => logs.push(m) });
    let fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
    const make = (o: Partial<AlwaysDeps> = {}) => {
      const id = identity();
      queue = new MatchQueue({
        matchers: () => matchers, identity: id, settings: () => settings, busy: () => false, checks: store(), now: () => Date.now(),
        sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: (m) => logs.push(m),
      });
      return pass = new AlwaysPass({
        identity: id, settings: () => settings, queue, checks: store(), plays: () => true,
        head: {
          resolve: async (c) => { resolved.push(c.key); return { url: `https://cdn.example/${c.id}.mp3`, duration: 200 }; },
          fetch: ((url: string, init?: RequestInit) => fetchImpl(String(url), init)) as typeof globalThis.fetch, tmp,
        },
        printOf: (f) => printed(f), busy: () => busy, downloading: () => downloading, metered: () => metered, changed: (ids) => changed.push(ids),
        now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: (m) => logs.push(m), ...o,
      });
    };
    const offered = (count: number) => {
      lib.setLibraryForTest({ tracks: Array.from({ length: count }, (_, i) => t(`t${i}`, { title: `Song ${i}`, addedAt: count - i })),
                              playlists: [] });
      const id = identity();
      for (let i = 0; i < count; i++) {
        store().putPrint(`youtube:t${i}`, print(i + 1), Date.now());
        expect(id.consider(`song:t${i}`, found("soundcloud", `sc${i}`, { title: `Song ${i}` })).result).toBe("offered");
      }
    };

    beforeEach(() => {
      vi.useFakeTimers({ now: 10 * DAY });
      settings = { merge: "exact", matchBySound: "always", groupInSearch: true };
      busy = false; downloading = false; metered = false; matchers = [];
      fetched = []; resolved = []; logs.length = 0; changed.length = 0;
      fetchImpl = async (url) => { fetched.push(url); return new Response(new Uint8Array(1000)); };
      printed = async () => print(1);
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
    });
    afterEach(() => {
      pass?.stop(); pass = undefined;
      queue?.stop(); queue = undefined;
      lib.closeLibrary();
      vi.useRealTimers();
    });

    it("Always confirms an offered copy by sound", async () => {
      expect(identity().consider("song:a", found("soundcloud", "sc:1")).result).toBe("offered");
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged sound"]);
      expect(store().storedPrint("soundcloud:sc:1")).toMatchObject({ head: true, duration: 200 });
      expect(changed.flat()).toContain("song:a");
      expect(store().requestsSince(0).map((r) => r.source)).toEqual(["youtube", "youtube", "soundcloud", "soundcloud"]);
      expect(files()).toEqual([]);
      await vi.advanceTimersByTimeAsync(3_600_000 * 2);
      expect(resolved).toHaveLength(2);
    });

    it("each printed head gives its copy a level, before the head is deleted", async () => {
      expect(identity().consider("song:a", found("soundcloud", "sc:1")).result).toBe("offered");
      const got: Array<[string, number, boolean]> = [];
      make({ headLevels: async (key, file, duration) => { got.push([key, duration, existsSync(file)]); } }).start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(got).toEqual([["youtube:a", 200, true], ["soundcloud:sc:1", 200, true]]);
      expect(files()).toEqual([]);
    });

    it("a different sound leaves an offer apart", async () => {
      store().putPrint("youtube:a", print(1), Date.now());
      expect(identity().consider("song:a", found("soundcloud", "sc:1")).result).toBe("offered");
      printed = async () => print(99);
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["soundcloud:sc:1"]);
      expect(rows("song:a").filter((r) => r.includes("merged"))).toEqual([]);
    });

    it("When played never walks the library", async () => {
      const X = "USRC17607839";
      store().addKey("song:a", { kind: "isrc", value: X, how: "declared", copy: "youtube:a" });
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { keys: [{ kind: "isrc", value: X, how: "declared", copy: "soundcloud:sc:1" }] }))
        .result).toBe("merged");
      settings = { ...settings, matchBySound: "played" };
      make().start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect([resolved, fetched]).toEqual([[], []]);
    });

    it("the pass keeps its pace and daily cap and stops when Merge goes Off", async () => {
      offered(LISTEN_DAILY + 5);
      make().start();
      await vi.advanceTimersByTimeAsync(10);
      expect(fetched).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS - 100);
      expect(fetched).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(fetched).toHaveLength(2);
      busy = true;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetched).toHaveLength(2);
      busy = false; downloading = true;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetched).toHaveLength(2);
      downloading = false;
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * (LISTEN_DAILY + 10));
      expect(fetched).toHaveLength(LISTEN_DAILY);
      pass!.stop();
      make().start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetched).toHaveLength(LISTEN_DAILY);
      await vi.advanceTimersByTimeAsync(DAY);
      expect(fetched.length).toBeGreaterThan(LISTEN_DAILY);
      settings = { ...settings, merge: "off" };
      const at = fetched.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetched).toHaveLength(at);
      settings = { ...settings, merge: "exact" };
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetched).toHaveLength(at);
    });

    it("a source at its browse share is not fetched from", async () => {
      offered(3);
      for (let i = 0; i < BROWSE_CAP - 3; i++) store().noteRequest("soundcloud", Date.now() - 60_000);
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 10);
      expect(fetched).toHaveLength(2);
      expect(store().requestsSince(0).filter((r) => r.source === "soundcloud")).toHaveLength(BROWSE_CAP + 1);
    });

    it("a copy that cannot be heard is not asked again for a week", async () => {
      offered(1);
      fetchImpl = async (url) => { fetched.push(url); return new Response("", { status: 404 }); };
      make().start();
      await vi.advanceTimersByTimeAsync(3_600_000 * 2);
      expect(fetched).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(7 * DAY);
      expect(fetched).toHaveLength(2);
      expect(logs.join("\n")).not.toMatch(/https?:/);
    });

    it("three source failures in a row rest the source; the copies stay unparked", async () => {
      offered(6);
      fetchImpl = async (url) => { fetched.push(url); throw new TypeError("fetch failed"); };
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 20);
      expect(fetched).toHaveLength(3);
      expect(logs.join("\n")).toMatch(/\[listen\] soundcloud is not answering; heads wait 1 h/);
      expect(queue!.requests("soundcloud")).toBeDefined();
      expect((queue as unknown as { restUntil: Map<string, number> }).restUntil.has("soundcloud")).toBe(false);
      expect(logs.join("\n")).not.toMatch(/https?:/);
      for (let i = 0; i < 6; i++) expect(store().checkOf(`soundcloud:sc${i}`, "listen")).toBeUndefined();
      await vi.advanceTimersByTimeAsync(3_600_000 + BACKGROUND_GAP_MS * 20);
      expect(fetched).toHaveLength(6);
      await vi.advanceTimersByTimeAsync(3_600_000 * 2);
      expect(fetched).toHaveLength(6);
      fetchImpl = async (url) => { fetched.push(url); return new Response(new Uint8Array(1000)); };
      await vi.advanceTimersByTimeAsync(DAY);
      for (let i = 0; i < 6; i++) expect(store().checkOf(`soundcloud:sc${i}`, "listen")).toMatchObject({ found: true });
    });

    it("heads stop while matching rests a source, and their answers never end that rest", async () => {
      offered(4);
      matchers = [{ source: "soundcloud", match: async () => { throw new Error("SoundCloud API returned 503"); } }];
      make();
      for (let i = 0; i < 3; i++) await queue!.matchSong(`song:t${i}`, { priority: "add" });
      const ladder = queue as unknown as { rests: Map<string, number>; restUntil: Map<string, number> };
      expect(ladder.rests.get("soundcloud")).toBe(1);
      pass!.start();
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(fetched).toEqual([]);
      await vi.advanceTimersByTimeAsync(2 * 3_600_000);
      expect(fetched.length).toBeGreaterThan(0);
      expect(ladder.rests.get("soundcloud")).toBe(1);
    });

    it("only positive evidence parks a copy; any other failure waits on the source", async () => {
      const copyGone = ["HTTP 404", "Video unavailable", "This SoundCloud track isn't available in your region.",
        "This SoundCloud track requires SoundCloud Go+ for full playback.",
        "This SoundCloud track uses DRM-encrypted playback and can't be streamed.", "Private video", "This video is private", "This video isn't available anymore",
        "This video is no longer available because the YouTube account associated with this video has been terminated.",
        "Sign in to confirm your age. This video may be inappropriate for some users."];
      const sourceDown = ["SoundCloud client_id not found", "SoundCloud rejected the custom client ID in Settings → Plugins.",
        "SoundCloud returned an unexpected API host: x.example", "YouTube refused the stream", "Failed to get stream",
        "HTTP 503", "HTTP 429",
        "Video unavailable. This content isn't available, try again later. The current session has been rate-limited by " +
          "YouTube for up to an hour. It is recommended to use `-t sleep` to add a delay between video requests to avoid " +
          "exceeding the rate limit. For more information, refer to  " +
          "https://github.com/yt-dlp/yt-dlp/wiki/Extractors#this-content-isnt-available-try-again-later",
        "Video unavailable. YouTube is requiring a captcha challenge before playback",
        "Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication."];
      const all = [...copyGone, ...sourceDown];
      offered(all.length);
      make({ head: {
        resolve: async (c) => { resolved.push(c.key); throw new Error(all[Number(c.id.slice(2))]); },
        fetch: ((url: string, init?: RequestInit) => fetchImpl(String(url), init)) as typeof globalThis.fetch,
        tmp: () => join(dir, `ahead-${process.pid}-${++n}.head`),
      } }).start();
      await vi.advanceTimersByTimeAsync(3 * DAY);
      all.forEach((m, i) => {
        expect(resolved, m).toContain(`soundcloud:sc${i}`);
        const check = store().checkOf(`soundcloud:sc${i}`, "listen");
        if (copyGone.includes(m)) expect(check, m).toMatchObject({ found: false });
        else expect(check, m).toBeUndefined();
      });
    });

    it("an empty or unreadable head parks the copy", async () => {
      offered(2);
      fetchImpl = async (url) => { fetched.push(url); return new Response(url.includes("sc0") ? "" : "x"); };
      printed = async () => null;
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 5);
      expect(store().checkOf("soundcloud:sc0", "listen")).toMatchObject({ found: false });
      expect(store().checkOf("soundcloud:sc1", "listen")).toMatchObject({ found: false });
    });

    it("an offline run parks nothing, and only the copy's own failure parks it", async () => {
      offered(3);
      const resolveWith = (fail: (id: string) => Error | undefined) => make({ head: {
        resolve: async (c) => { resolved.push(c.key); const e = fail(c.id); if (e) throw e; return { url: `https://cdn.example/${c.id}.mp3`, duration: 200 }; },
        fetch: ((url: string, init?: RequestInit) => fetchImpl(String(url), init)) as typeof globalThis.fetch,
        tmp: () => join(dir, `ahead-${process.pid}-${++n}.head`),
      } });
      resolveWith(() => new SourceDown("Sign in to confirm you're not a bot")).start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 10);
      expect(resolved).toHaveLength(3);
      for (let i = 0; i < 3; i++) expect(store().checkOf(`soundcloud:sc${i}`, "listen")).toBeUndefined();
      pass!.stop();
      resolved = [];
      resolveWith((id) => id === "sc0" ? new Error("This SoundCloud track isn't available in your region.") : undefined).start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 10);
      expect(resolved).toEqual(["soundcloud:sc0", "soundcloud:sc1", "soundcloud:sc2"]);
      expect(store().checkOf("soundcloud:sc0", "listen")).toMatchObject({ found: false });
      expect(store().checkOf("soundcloud:sc1", "listen")).toMatchObject({ found: true });
    });

    it("a head waits while another head is fetched, and holds the others while its own is", async () => {
      offered(2);
      const shared = new HeadLog({ checks: store(), now: () => Date.now(), log: () => {} });
      const during: boolean[] = [];
      fetchImpl = async (url) => { during.push(shared.fetching); fetched.push(url); return new Response(new Uint8Array(1000)); };
      const release = shared.claim()!;
      make({ heads: shared }).start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetched).toEqual([]);
      release();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(fetched).toHaveLength(2);
      expect(during).toEqual([true, true]);
      expect(shared.fetching).toBe(false);
    });

    it("a metered network pauses the pass", async () => {
      offered(2);
      metered = true;
      make().start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetched).toEqual([]);
      metered = false;
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(fetched).toHaveLength(2);
    });

    it("a key-linked copy with no print is heard ahead", async () => {
      const X = "USRC17607839";
      store().addKey("song:a", { kind: "isrc", value: X, how: "declared", copy: "youtube:a" });
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { keys: [{ kind: "isrc", value: X, how: "declared", copy: "soundcloud:sc:1" }] }))
        .result).toBe("merged");
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged key"]);
      expect(identity().unheard("song:a").map((c) => c.key)).toEqual(["youtube:a", "soundcloud:sc:1"]);
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(identity().unheard("song:a")).toEqual([]);
    });

    it("a held copy is heard on demand, whatever Match by sound says", async () => {
      settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { duration: 206 }))).toEqual({ result: "offered", songId: "song:a" });
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 offered likely"]);
      make();
      void pass!.hear("song:a");
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged sound"]);
      expect(changed.flat()).toContain("song:a");
      resolved = [];
      void pass!.hear("song:a");
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual([]);
    });

    it("a copy joined by its words alone is heard on demand, and its sound confirms it", async () => {
      settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { duration: 201 }))).toEqual({ result: "merged", songId: "song:a" });
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged likely"]);
      make();
      void pass!.hear("song:a");
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged sound"]);
    });

    it("a copy that would play first is confirmed ahead of the walk, while melo is busy, in its source's share", async () => {
      offered(3);
      settings = { merge: "likely", matchBySound: "always", groupInSearch: true };
      expect(identity().consider("song:t2", found("soundcloud", "sc:x", { title: "Song 2", duration: 201 })).result).toBe("merged");
      printed = async () => print(3);
      fetchImpl = async (url, init) => {
        fetched.push(url);
        if (url.includes("sc0")) await new Promise((ok, no) => { init?.signal?.addEventListener("abort", () => no(new DOMException("stop", "AbortError"))); });
        return new Response(new Uint8Array(1000));
      };
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS);
      expect(fetched).toEqual(["https://cdn.example/sc0.mp3"]);
      busy = true;
      let ok: boolean | undefined;
      void pass!.confirm("song:t2", "soundcloud:sc:x").then((v) => { ok = v; });
      await vi.advanceTimersByTimeAsync(1000);
      expect(ok).toBe(true);
      expect(rows("song:t2")).toEqual(["soundcloud:sc2 offered likely", "soundcloud:sc:x merged sound"]);
      expect(fetched).toEqual(["https://cdn.example/sc0.mp3", "https://cdn.example/sc:x.mp3"]);
      expect(identity().consider("song:t1", found("bandcamp", "bc:1", { title: "Song 1", duration: 201 })).result).toBe("merged");
      printed = async () => print(99);
      expect(await pass!.confirm("song:t1", "bandcamp:bc:1")).toBe(false);
      settings = { ...settings, merge: "off" };
      expect(await pass!.confirm("song:t1", "bandcamp:bc:1")).toBe(false);
    });

    it("skipping through 10 songs leaves only the playing song's and the next one's heads in flight, and no files", async () => {
      offered(10);
      settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      for (let i = 0; i < 10; i++)
        expect(identity().consider(`song:t${i}`, found("soundcloud", `sc:x${i}`, { title: `Song ${i}`, duration: 201 })).result).toBe("merged");
      let flying = 0, most = 0;
      const aborted: string[] = [];
      let hold = true;
      fetchImpl = async (url, init) => {
        fetched.push(url);
        flying++; most = Math.max(most, flying);
        try {
          await new Promise<void>((ok, no) => {
            init?.signal?.addEventListener("abort", () => { aborted.push(url); no(new DOMException("stop", "AbortError")); });
            const wait = () => (hold ? setTimeout(wait, 50) : ok());
            wait();
          });
        } finally { flying--; }
        return new Response(new Uint8Array(1000));
      };
      printed = async () => print(10);
      const skips = new Skips(() => Date.now());
      make({ stop: (song) => skips.signal(song) });
      const answers: Array<boolean | undefined> = [];
      for (let i = 0; i < 10; i++) {
        skips.played(`t${i}`, [`song:t${i}`]);
        void pass!.confirm(`song:t${i}`, `soundcloud:sc:x${i}`).then((v) => { answers[i] = v; });
        void pass!.hear(`song:t${i}`);
        if (i + 1 < 10) void pass!.confirm(`song:t${i + 1}`, `soundcloud:sc:x${i + 1}`);
        await vi.advanceTimersByTimeAsync(300);
        expect(flying).toBeLessThanOrEqual(2);
      }
      expect(most).toBeLessThanOrEqual(2);
      for (let i = 0; i < 9; i++) expect(answers[i]).toBe(false);
      hold = false;
      const before = fetched.length;
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 12);
      expect(flying).toBe(0);
      expect(fetched.slice(before).every((u) => /\/(sc:x9|sc9|t9)\.mp3$/.test(u))).toBe(true);
      expect(answers[9]).toBe(true);
      expect(files()).toEqual([]);
      expect(aborted.length).toBeGreaterThan(0);
    });

    it("under Exact a copy offered by its words is heard on demand, and its sound confirms it", async () => {
      settings = { merge: "exact", matchBySound: "played", groupInSearch: true };
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { duration: 201 }))).toEqual({ result: "offered", songId: "song:a" });
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 offered likely"]);
      make();
      void pass!.hear("song:a");
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged sound"]);
    });

    it("a head that cannot be had releases the held copy by its words", async () => {
      settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { duration: 206 })).result).toBe("offered");
      fetchImpl = async () => { throw new TypeError("fetch failed"); };
      make();
      void pass!.hear("song:a");
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 5);
      expect(resolved).toEqual(["youtube:a"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged likely"]);
      expect(store().copiesOfSong("song:a")[0].link.why).toBe("metadata");
      expect(changed.flat()).toContain("song:a");
      await vi.advanceTimersByTimeAsync(3_600_000 + BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a"]);
    });

    it("no fpcalc releases the held copy by its words", async () => {
      settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { duration: 206 })).result).toBe("offered");
      printed = async () => "missing";
      make();
      void pass!.hear("song:a");
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged likely"]);
      expect(logs.join("\n")).toMatch(/no fpcalc/);
    });

    it("copies joined by their words before their print was asked for are heard at start", async () => {
      settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      store().putCopy({ songId: "song:a", source: "soundcloud", id: "sc:1", state: "merged", used: 1, link: { kind: "likely", why: "metadata", at: 1 },
                        data: { title: "Song", artists: ["A"], duration: 201 } });
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged sound"]);
    });

    it("copies held when melo stopped are heard again at start", async () => {
      settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { duration: 206 })).result).toBe("offered");
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged sound"]);
    });

    it("under Exact copies offered by their words when melo stopped are heard at start", async () => {
      settings = { merge: "exact", matchBySound: "played", groupInSearch: true };
      expect(identity().consider("song:a", found("soundcloud", "sc:1", { duration: 201 })).result).toBe("offered");
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["youtube:a", "soundcloud:sc:1"]);
      expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged sound"]);
    });

    it("a head of unknown length settles nothing it cannot prove, and is heard again after a week", async () => {
      offered(1);
      printed = async () => ({ ...print(1), raw: coverOf(print(1).raw) });
      fetchImpl = async (_url, init) => new Response(new Uint8Array(Number(rangeOf(init)!.split("-")[1]) + 1));
      make({ head: {
        resolve: async (c) => { resolved.push(c.key); return { url: `https://cdn.example/${c.id}.mp3` }; },
        fetch: ((url: string, init?: RequestInit) => fetchImpl(String(url), init)) as typeof globalThis.fetch,
        tmp: () => join(dir, `ahead-${process.pid}-${++n}.head`),
      } }).start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["soundcloud:sc0"]);
      expect(store().storedPrint("soundcloud:sc0")).toMatchObject({ head: true, duration: 0 });
      expect(store().checkOf("soundcloud:sc0", "listen")).toMatchObject({ found: false });
      await vi.advanceTimersByTimeAsync(7 * DAY + 3_600_000);
      expect(resolved).toEqual(["soundcloud:sc0", "soundcloud:sc0"]);
    });

    it("a head of unknown length that is the song's own recording merges the copy at once", async () => {
      offered(1);
      make({ head: {
        resolve: async (c) => { resolved.push(c.key); return { url: `https://cdn.example/${c.id}.mp3` }; },
        fetch: ((url: string, init?: RequestInit) => fetchImpl(String(url), init)) as typeof globalThis.fetch,
        tmp: () => join(dir, `ahead-${process.pid}-${++n}.head`),
      } }).start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["soundcloud:sc0"]);
      expect(rows("song:t0")).toEqual(["soundcloud:sc0 merged sound"]);
      expect(identity().heldSongs()).toEqual([]);
      await vi.advanceTimersByTimeAsync(7 * DAY + 3_600_000);
      expect(resolved).toEqual(["soundcloud:sc0"]);
    });

    it("a head too short to compare stores no print and is heard again after a week", async () => {
      offered(1);
      printed = async () => print(1, MIN_OVERLAP - 1);
      make().start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(resolved).toEqual(["soundcloud:sc0"]);
      expect(store().storedPrint("soundcloud:sc0")).toBeUndefined();
      expect(store().checkOf("soundcloud:sc0", "listen")).toMatchObject({ found: false });
      await vi.advanceTimersByTimeAsync(7 * DAY + 3_600_000);
      expect(resolved).toEqual(["soundcloud:sc0", "soundcloud:sc0"]);
    });

    it("a copy shorter than any comparison settles on its short print", async () => {
      offered(1);
      printed = async () => ({ ...print(1, 150), duration: 20 });
      make({ head: {
        resolve: async (c) => { resolved.push(c.key); return { url: `https://cdn.example/${c.id}.mp3`, duration: 20 }; },
        fetch: ((url: string, init?: RequestInit) => fetchImpl(String(url), init)) as typeof globalThis.fetch,
        tmp: () => join(dir, `ahead-${process.pid}-${++n}.head`),
      } }).start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(store().storedPrint("soundcloud:sc0")).toMatchObject({ head: true, duration: 20 });
      await vi.advanceTimersByTimeAsync(7 * DAY + 3_600_000);
      expect(resolved).toEqual(["soundcloud:sc0"]);
    });

    it("a short copy whose whole stream fits in its head settles on its print's length", async () => {
      offered(1);
      printed = async () => ({ ...print(1, 150), duration: 20 });
      make({ head: {
        resolve: async (c) => { resolved.push(c.key); return { url: `https://cdn.example/${c.id}.mp3` }; },
        fetch: ((url: string, init?: RequestInit) => fetchImpl(String(url), init)) as typeof globalThis.fetch, tmp,
      } }).start();
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * 3);
      expect(store().storedPrint("soundcloud:sc0")).toMatchObject({ head: true, duration: 20 });
    });

    it("temp files are always deleted", async () => {
      offered(3);
      printed = async () => { throw new Error("fpcalc died"); };
      make().start();
      await vi.advanceTimersByTimeAsync(10);
      expect(fetched).toHaveLength(1);
      expect(files()).toEqual([]);
      fetchImpl = async (url) => {
        fetched.push(url);
        const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(500)); c.error(new Error("reset")); } });
        return new Response(body);
      };
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS);
      expect(fetched).toHaveLength(2);
      expect(files()).toEqual([]);
      let aborted = false;
      fetchImpl = (url, init) => {
        fetched.push(url);
        const body = new ReadableStream({ start(c) {
          c.enqueue(new Uint8Array(500));
          init?.signal?.addEventListener("abort", () => { aborted = true; c.error(new Error("aborted")); });
        } });
        return Promise.resolve(new Response(body));
      };
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS);
      expect(fetched).toHaveLength(3);
      expect(files()).toHaveLength(1);
      pass!.stop();
      await vi.advanceTimersByTimeAsync(10);
      expect(aborted).toBe(true);
      expect(store().checkOf("soundcloud:sc2", "listen")).toBeUndefined();
      expect(files()).toEqual([]);
      writeFileSync(join(dir, "ahead-999999999-1.head"), "x");
      writeFileSync(join(dir, `ahead-${process.pid}-77.head`), "x");
      writeFileSync(join(dir, "listen-999999999-1.wav"), "x");
      await sweepHeads(dir, process.pid);
      expect(files().sort()).toEqual([`ahead-${process.pid}-77.head`, "listen-999999999-1.wav"].sort());
      expect(existsSync(join(dir, "ahead-999999999-1.head"))).toBe(false);
      writeFileSync(join(dir, "ahead-999999999-2.head"), "x");
      removeOwnHeads(dir);
      expect(files().sort()).toEqual(["ahead-999999999-2.head", "listen-999999999-1.wav"]);
    });
  });

  it("saved settings start and stop the pass with Merge and Match by sound", () => {
    const calls: string[] = [];
    const o = { background: () => calls.push("background"), ahead: { start: () => calls.push("start"), stop: () => calls.push("stop") } };
    const s = (merge: IdentitySettings["merge"], matchBySound: IdentitySettings["matchBySound"]): IdentitySettings =>
      ({ merge, matchBySound, groupInSearch: true });
    followIdentity(s("likely", "played"), s("likely", "always"), o);
    followIdentity(s("likely", "always"), s("likely", "played"), o);
    followIdentity(s("off", "always"), s("exact", "always"), o);
    followIdentity(s("exact", "always"), s("off", "always"), o);
    followIdentity(s("exact", "always"), s("exact", "always"), o);
    expect(calls).toEqual(["start", "stop", "background", "start", "stop"]);
  });
});

describe("GoneRun", () => {
  it("lays a gone answer on the source once 5 of the last 6 heads came back gone", () => {
    const run = new GoneRun();
    expect([true, true, true, true].map((g) => run.note(g))).toEqual([false, false, false, false]);
    expect(run.note(true)).toBe(true);
    expect(run.note(false)).toBe(false);
    expect(run.note(true)).toBe(true);
    expect([false, false, true].map((g) => run.note(g))).toEqual([false, false, false]);
  });
});
