import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { setEnv } from "./env";
import { initLibrary, cacheLargeArt, backfillLargeArt, closeLibrary, cacheAlbumArt } from "./library";

// Now Playing's large picture for a download, kept beside the card's thumbnail
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const answer = (byUrl: Record<string, { status: number; body?: Buffer }>) =>
  (async (url: string) => {
    const a = byUrl[url] ?? { status: 404 };
    return { ok: a.status === 200, status: a.status, arrayBuffer: async () => a.body ?? Buffer.alloc(0) };
  }) as unknown as typeof fetch;

// a library.v2.json written now is one from before library.db: the database goes
const forgetDb = (dir: string) => { closeLibrary(); for (const f of ["library.db", "library.db-wal", "library.db-shm"]) rmSync(join(dir, f), { force: true }); };

describe("large art for downloads", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "melo-art-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(join(dir, "dl"));
  });

  it("keeps YouTube's 1280 picture as thumbs/<id>-large.jpg", async () => {
    const ok = await cacheLargeArt("F5V5fxKVLXo", answer({
      "https://i.ytimg.com/vi/F5V5fxKVLXo/maxresdefault.jpg": { status: 200, body: JPEG } }));
    expect(ok).toBe(true);
    expect(readFileSync(join(dir, "dl", "thumbs", "F5V5fxKVLXo-large.jpg"))).toEqual(JPEG);
  });

  it("takes the 720 one when there is no 1280, and nothing that is not a JPEG", async () => {
    expect(await cacheLargeArt("aaaaaaaaaaa", answer({
      "https://i.ytimg.com/vi/aaaaaaaaaaa/maxresdefault.jpg": { status: 200, body: Buffer.from("<html>") },
      "https://i.ytimg.com/vi/aaaaaaaaaaa/hq720.jpg": { status: 200, body: JPEG } }))).toBe(true);
    expect(await cacheLargeArt("bbbbbbbbbbb", answer({}))).toBe(false);
    expect(existsSync(join(dir, "dl", "thumbs", "bbbbbbbbbbb-large.jpg"))).toBe(false);
  });

  it("refuses an id that is not safe as a file name", async () => {
    expect(await cacheLargeArt("../../etc/x", answer({}))).toBe(false);
  });

  it("fills in downloads made before, once", async () => {
    forgetDb(dir);
    writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks: [
      { id: "ccccccccccc", title: "a", downloaded: true, fileName: "ccccccccccc.opus" },
      { id: "ddddddddddd", title: "b", downloaded: false } ], playlists: [] }));
    mkdirSync(join(dir, "dl", "thumbs"), { recursive: true });
    writeFileSync(join(dir, "dl", "ccccccccccc.opus"), "x");   // before the library checks its downloads
    initLibrary(join(dir, "dl"));
    const all = answer({ "https://i.ytimg.com/vi/ccccccccccc/maxresdefault.jpg": { status: 200, body: JPEG },
                         "https://i.ytimg.com/vi/ddddddddddd/maxresdefault.jpg": { status: 200, body: JPEG } });
    expect(await backfillLargeArt(all)).toBe(1);   // the download, not the library-only track
    expect(await backfillLargeArt(all)).toBe(0);
  });
});

describe("album art", () => {
  let dir = "";
  const urls: string[] = [];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "melo-albumart-"));
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    initLibrary(join(dir, "dl"));
    urls.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return new Response(new Uint8Array(Buffer.from([0xff, 0xd8, 0xff, ...Buffer.from(url)])), { status: 200 });
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); closeLibrary(); });

  it("a new album URL replaces the file; the same URL is fetched once", async () => {
    const a = await cacheAlbumArt("aaaaaaaaaaa", "https://x/one.jpg");
    expect(await cacheAlbumArt("aaaaaaaaaaa", "https://x/one.jpg")).toBe(a);
    const b = await cacheAlbumArt("aaaaaaaaaaa", "https://x/two.jpg");
    expect(b).not.toBe(a);
    expect(readFileSync(join(dir, "dl", "albumart", b!)).toString()).toContain("https://x/two.jpg");
    expect(urls).toEqual(["https://x/one.jpg", "https://x/two.jpg"]);
    // a cover no tag names any more is not kept
    expect(existsSync(join(dir, "dl", "albumart", a!))).toBe(false);
  });
});
