import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setEnv } from "./env";
import { saveSettings } from "./settings";
import { LibraryDb } from "./library-db";
import type { StoredName } from "./names/model";
import * as lib from "./library";
import { lookupAll } from "./tagging";
import { tempDir } from "./test-temp";

const RAW = "クローンクローン / GUMI, 鏡音リン";
const name = (field: "title" | "artist", value: string, origin: StoredName["origin"], role: StoredName["role"], copy: string, lang = "ja"): StoredName =>
  ({ field, value, lang, origin, role, copy, at: 1 });
const before = (id: string): StoredName[] => [
  name("title", "GUMI, 鏡音リン", "youtube", "original", `youtube:${id}`),
  name("title", RAW, "youtube", "hint", `youtube:${id}`),
  name("title", "GUMI, Kagamine Rin", "youtube", "translation", `youtube:${id}`, "en"),
  name("title", "GUMI, Kagami Oto Rin", "generated", "", `youtube:${id}`, "ja-Latn"),
];
const track = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, title: "Clone Clone / GUMI, Kagamine Rin", channel: "Atena", duration: 150, thumbnail: "", downloaded: false, addedAt: 1, ...extra }) as any;

describe("uploaders' titles at open", () => {
  let dir = "";
  afterEach(() => { lib.closeLibrary(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

  it("are read again once, and a song the user named keeps its names", () => {
    dir = tempDir("melo-uploaded-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    const db = new LibraryDb(join(dir, "library.db"));
    db.write({ tracks: [track("bmbAm-fKnbQ"), track("picked00000"),
                        track("tagged00000", { metadata: { source: "heuristic", cleanTitle: "GUMI, Kagamine Rin", artist: "Clone Clone" } })],
               dropTracks: [], playlists: [], dropPlaylists: [] });
    db.putNames("song:bmbAm-fKnbQ", before("bmbAm-fKnbQ"));
    db.putNames("song:picked00000", [...before("picked00000"),
      { field: "title", value: "GUMI, 鏡音リン", lang: "ja", origin: "user", role: "", copy: "picked:title", at: 1 }]);
    db.close();
    lib.initLibrary(join(dir, "dl"));
    const names = (song: string) => lib.songStore().namesOf(song).map((n) => `${n.origin} ${n.role} ${n.value}`).sort();

    expect(names("song:bmbAm-fKnbQ")).toEqual(expect.arrayContaining([
      "youtube original クローンクローン", `youtube hint ${RAW}`, "youtube translation Clone Clone"]));
    expect(names("song:bmbAm-fKnbQ").filter((n) => !n.includes(" hint "))).toEqual(
      ["youtube original クローンクローン", "youtube translation Clone Clone"]);
    expect(lib.shownNamesOf(lib.trackById("bmbAm-fKnbQ")!).shown.title).toBe("クローンクローン");

    expect(names("song:picked00000")).toEqual(expect.arrayContaining(["user  GUMI, 鏡音リン", "youtube original GUMI, 鏡音リン"]));
    expect(lib.shownNamesOf(lib.trackById("picked00000")!).shown.title).toBe("GUMI, 鏡音リン");

    expect(lib.trackById("tagged00000")!.metadata).toMatchObject({ source: "heuristic", cleanTitle: "Clone Clone", artist: "Atena" });

    lib.songStore().putNames("song:bmbAm-fKnbQ", [name("title", "GUMI, 鏡音リン", "youtube", "original", "youtube:bmbAm-fKnbQ")]);
    lib.closeLibrary();
    lib.initLibrary(join(dir, "dl"));
    expect(names("song:bmbAm-fKnbQ")).toContain("youtube original GUMI, 鏡音リン");
  });

  it("an older build's song with YouTube's \"producer / English title\" as its original shows MusicBrainz's title, its reading made again", async () => {
    dir = tempDir("melo-uploaded-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    const PROOF = "Proof Geometric Construction Can Solve All Love Affairs", P = "家の裏でマンボウが死んでるP";
    const NATIVE = "色恋沙汰は全て作図で解決可能であることの証明", copy = "youtube:yoHR8qwuqmY", mbid = "f12dc0a0-b0e5-4feb-ba9f-015bad94ade9";
    const db = new LibraryDb(join(dir, "library.db"));
    db.write({ tracks: [{ id: "yoHR8qwuqmY", title: "家の裏でマンボウが死んでる", channel: "manbo-p", duration: 304, thumbnail: "",
                          downloaded: false, addedAt: 1 } as any], dropTracks: [], playlists: [], dropPlaylists: [] });
    db.putNames("song:yoHR8qwuqmY", [
      name("title", `${P} / ${PROOF}`, "youtube", "original", copy),
      name("title", `${NATIVE} - ${P} / ${PROOF}`, "youtube", "hint", copy),
      name("artist", `${P} / manbo-p`, "youtube", "hint", copy),
      name("title", PROOF, "mb", "", copy, "en"),
      name("title", `Ie no Ura de Manbou ga Shinderu P / ${PROOF}`, "generated", "", copy, "ja-Latn"),
      name("title", `いえのうらでまんぼうがしんでるP / ${PROOF}`, "generated", "reading", copy, "ja-Hira"),
    ]);
    db.addKey("song:yoHR8qwuqmY", { kind: "mbid", value: mbid, how: "sound", copy });
    db.putRecording(mbid, { title: NATIVE, artists: ["タカハシヨウ", "GUMI"], aliases: [PROOF] } as any, 1);
    db.setMeta("names.pick", "4");
    db.setMeta("uploaderTitles", "1");
    db.close();
    lib.initLibrary(join(dir, "dl"));
    lib.libraryAnswered();
    await lib.searchSettled();
    const names = lib.songStore().namesOf("song:yoHR8qwuqmY").filter((n) => n.field === "title")
      .map((n) => `${n.origin} ${n.role || "-"} ${n.value}`).sort();
    expect(names).toEqual(expect.arrayContaining([`mb original ${NATIVE}`, `mb translation ${PROOF}`, `youtube original ${NATIVE}`]));
    expect(names.filter((n) => n.startsWith("generated") || n.includes(`${P} / ${PROOF}`) && !n.includes(" hint "))).toEqual([]);
    const t = lib.trackById("yoHR8qwuqmY")!;
    expect(lib.libraryNames()!.shown(t, { list: ["original", "latin", "app"], appLang: "en" }).title).toBe(NATIVE);
    expect(lib.libraryNames()!.shown(t, { list: ["app", "original", "latin"], appLang: "en" }).title).toBe(PROOF);
    expect(lib.libraryNames()!.shown(t, { list: ["latin", "original", "app"], appLang: "en" }).title).toBe(NATIVE);
  });

  it("an older build's song shows its artist's native name, their Latin name re-filed as such (SX_ViT4Ra7k)", async () => {
    dir = tempDir("melo-uploaded-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    const YONEZU = "米津玄師", copy = "youtube:SX_ViT4Ra7k";
    const db = new LibraryDb(join(dir, "library.db"));
    db.write({ tracks: [{ id: "SX_ViT4Ra7k", title: `${YONEZU}  Kenshi Yonezu  - Lemon`, channel: `Kenshi Yonezu  ${YONEZU}`, duration: 274,
                          thumbnail: "", downloaded: false, addedAt: 1,
                          metadata: { source: "ytmusic", cleanTitle: "Lemon", artist: "Kenshi Yonezu", album: "Lemon" } } as any],
               dropTracks: [], playlists: [], dropPlaylists: [] });
    db.putNames("song:SX_ViT4Ra7k", [
      name("artist", YONEZU, "youtube", "original", copy),
      name("artist", "Kenshi Yonezu", "ytm", "original", copy, "und-Latn"),
      name("artist", YONEZU, "ytm", "original", copy),
      name("title", "Lemon", "youtube", "original", copy, "und-Latn"),
      name("title", "Lemon", "ytm", "original", copy, "und-Latn"),
    ]);
    db.setMeta("names.pick", "5");
    db.close();
    saveSettings({ language: "ja", names: ["original", "latin", "app"] } as any);
    lib.initLibrary(join(dir, "dl"));
    lib.libraryAnswered();
    await lib.searchSettled();
    const t = lib.trackById("SX_ViT4Ra7k")!;
    expect(lib.libraryNames()!.shown(t, { list: ["original", "latin", "app"], appLang: "ja" }).artist).toBe(YONEZU);
    expect(lib.libraryNames()!.shown(t, { list: ["latin", "original", "app"], appLang: "ja" }).artist).toBe("Kenshi Yonezu");
    expect(t.metadata?.artist).toBe(YONEZU);
  });

  it("Look up asks with the uploader's own title first", async () => {
    dir = tempDir("melo-uploaded-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    const db = new LibraryDb(join(dir, "library.db"));
    db.write({ tracks: [track("bmbAm-fKnbQ")], dropTracks: [], playlists: [], dropPlaylists: [] });
    db.putNames("song:bmbAm-fKnbQ", before("bmbAm-fKnbQ"));
    db.close();
    lib.initLibrary(join(dir, "dl"));
    const t = lib.trackById("bmbAm-fKnbQ")!;
    expect(lib.uploaderTitleOf(t)).toBe(RAW);
    const recordings = JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "musicbrainz", "recordings-clone-clone.json"), "utf-8"));
    const asked: string[] = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) => {
      const q = decodeURIComponent(new URL(url).searchParams.get("query") ?? "");
      asked.push(q);
      return new Response(JSON.stringify(q.includes("クローンクローン") ? { recordings } : { recordings: [], artists: [] }));
    });
    try {
      const { hits } = await lookupAll(t, { tagYoutubeMusic: false, tagMusicBrainz: true, tagDeezer: false, ui: { tagAcoustid: false } },
                                       { log: () => {} });
      const hit = hits.at(-1);
      expect(asked[0]).toContain("クローンクローン");
      expect(hit).toMatchObject({ source: "musicbrainz", cleanTitle: "クローンクローン", album: "クローンクローン", year: 2025,
                                  artist: "Atena feat. GUMI & 鏡音リン" });
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  }, 20_000);
});
