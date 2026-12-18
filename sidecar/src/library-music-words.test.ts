import { afterEach, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { setEnv } from "./env";
import { LibraryDb } from "./library-db";
import type { StoredName } from "./names/model";
import { trackWords, musicNames } from "./names/music-words";
import * as lib from "./library";
import { songFacts } from "./claims/rpc";
import { tempDir } from "./test-temp";

const RAW = "クローンクローン / GUMI, 鏡音リン";
const name = (field: "title" | "artist", value: string, origin: StoredName["origin"], role: StoredName["role"], copy: string, lang = "ja"): StoredName =>
  ({ field, value, lang, origin, role, copy, at: 1 });
const parsed = (id: string): StoredName[] => [
  name("title", "GUMI, 鏡音リン", "youtube", "original", `youtube:${id}`),
  name("title", RAW, "youtube", "hint", `youtube:${id}`),
  name("title", "GUMI, Kagamine Rin", "youtube", "translation", `youtube:${id}`, "en"),
  name("title", "GUMI, Kagami Oto Rin", "generated", "", `youtube:${id}`, "ja-Latn"),
];
const track = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, title: "Clone Clone / GUMI, Kagamine Rin", channel: "Atena", duration: 150, thumbnail: "", downloaded: false, addedAt: 1, ...extra }) as any;
const OMV = { title: "クローンクローン - Clone Clone", artist: "Atena", artists: ["Atena"] };

describe("YouTube Music's words for a video", () => {
  it("are a listed track's title and artist; an upload's are none", () => {
    expect(trackWords("OMV", OMV)).toEqual({ title: "クローンクローン", romanized: "Clone Clone", artist: "Atena" });
    expect(trackWords("OMV", { title: "アタマモミ - Head Momi", artist: "Harumaki Gohan" }))
      .toEqual({ title: "アタマモミ", translation: "Head Momi", artist: "Harumaki Gohan" });
    expect(trackWords("ATV", { title: "Flamingo", artist: "Kenshi Yonezu" })).toEqual({ title: "Flamingo", artist: "Kenshi Yonezu" });
    expect(trackWords("OMV", { title: "Lemon (Official Music Video)", artist: "Kenshi Yonezu" })).toEqual({ title: "Lemon", artist: "Kenshi Yonezu" });
    expect(trackWords("ATV", { title: "Song - Single Edit", artist: "A" })?.title).toBe("Song - Single Edit");
    expect(trackWords("ATV", { title: "東京 - Remix", artist: "A" })?.title).toBe("東京 - Remix");
    expect(trackWords("UGC", { title: "mp3 (demo)", artist: "ariiol" })).toBeUndefined();
    expect(trackWords("", OMV)).toBeUndefined();
    expect(trackWords("OMV", { title: "Song", artist: "" })).toBeUndefined();
  });

  const video = (raw: string, channel: string) => ({ raw, title: raw, channel });
  it("are checked against the video's own title", () => {
    expect(trackWords("OMV", OMV, video(RAW, "Atena"))?.title).toBe("クローンクローン");
    expect(trackWords("OMV", { title: "どりーむもーど - Dreammode (feat. Una Otomachi)", artist: "Atena" },
                      video("DREAMMODE / Otomachi Una, Kaai Yuki", "Atena"))?.title).toBe("どりーむもーど");
    expect(trackWords("OMV", { title: "愛して　愛して　愛して", artist: "KIKUO" }, video("Kikuo - 愛して愛して愛して", "Kikuo"))?.title)
      .toBe("愛して　愛して　愛して");
    expect(trackWords("OMV", { title: "Sowyn - Afterlife", artist: "Sowyn" }, video("Sowyn - Afterlife", "Sowyn"))).toEqual({ artist: "Sowyn" });
    expect(trackWords("OMV", { title: "Snail's House - て あも (te amo)", artist: "Snail's House" },
                      video("Snail's House - て あも (te amo)", "Snail's House"))).toEqual({ artist: "Snail's House" });
    expect(trackWords("OMV", { title: "Namitape", artist: "Namitape" }, video("Namitape - ペーパーライフ", "Namitape"))).toEqual({ artist: "Namitape" });
    expect(trackWords("OMV", { title: "Stuckmoth (feat. Hatsune Miku)", artist: "DECO*27" },
                      { raw: "DECO*27 - カイコ feat. 初音ミク", title: "DECO*27 - Stuckmoth feat. Hatsune Miku", channel: "DECO*27" }))
      .toEqual({ translation: "Stuckmoth (feat. Hatsune Miku)", artist: "DECO*27" });
    expect(trackWords("OMV", { title: "初音 - Hatsune (feat. Hatsune Miku & IA)", artist: "Unreal Vision" },
                      video("Scooo-ooooooooop!! / avaraya feat. Hatsune Miku", "Unreal Vision"))).toBeUndefined();
    expect(trackWords("OFFICIAL_SOURCE_MUSIC", { title: "熱異常 feat.足立レイ (feat. Rei Adachi)", artist: "Iyowa" },
                      video("ディペンダンサー/青栗鼠 (feat.足立レイ・唄音ウタ)", "青栗鼠"))).toBeUndefined();
    expect(trackWords("OMV", { title: "モノクロセンス 2021", artist: "r-906" }, video("モノクロセンス / 初音ミク", "r-906"))).toBeUndefined();
    expect(trackWords("OMV", { title: "ゲンチアナ (Slowed DOWN)", artist: "LonePi" }, video("ゲンチアナ - LonePi feat.花隈千冬", "LonePi"))).toBeUndefined();
    expect(trackWords("ATV", { title: "怪電話 (instrumental)", artist: "r-906" }, video("r-906 - 怪電話 (ft. ROSE & POPY)", "r-906"))).toBeUndefined();
  });

  it("are the YouTube copy's own names: the title the original, its translation, the byline", () => {
    const n = musicNames({ id: "bmbAm-fKnbQ", source: "" }, trackWords("OMV", OMV)!, "en", 5);
    expect(n.map((x) => `${x.origin} ${x.field} ${x.role} ${x.value} ${x.lang}`)).toEqual([
      "youtube title original クローンクローン ja", "split title  Clone Clone und-Latn", "youtube artist  Atena en"]);
    const h = musicNames({ id: "x", source: "" }, trackWords("OMV", { title: "アタマモミ - Head Momi", artist: "Harumaki Gohan" })!, "en", 1);
    expect(h.find((x) => x.role === "translation")).toMatchObject({ origin: "youtube", value: "Head Momi", lang: "en" });
    expect(n.every((x) => x.copy === "youtube:bmbAm-fKnbQ" && x.at === 5)).toBe(true);
    expect(musicNames({ id: "x", source: "" }, { title: "アタマモミ", artist: "はるまきごはん" }, "en", 1).find((x) => x.field === "artist")?.role).toBe("original");
  });
});

describe("a track whose video YouTube Music lists", () => {
  let dir = "";
  afterEach(() => { lib.closeLibrary(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

  const open = (seed: (db: LibraryDb) => void) => {
    dir = tempDir("melo-words-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    const db = new LibraryDb(join(dir, "library.db"));
    db.write({ tracks: [track("bmbAm-fKnbQ", { metadata: { source: "heuristic", cleanTitle: "GUMI, Kagamine Rin", artist: "Clone Clone" } }),
                        track("picked00000"), track("upload00000", { title: "mp3 (demo)", channel: "ariiol" })],
               dropTracks: [], playlists: [], dropPlaylists: [] });
    db.putNames("song:bmbAm-fKnbQ", parsed("bmbAm-fKnbQ"));
    db.putNames("song:picked00000", [...parsed("picked00000"),
      { field: "title", value: "GUMI, 鏡音リン", lang: "ja", origin: "user", role: "", copy: "picked:title", at: 1 }]);
    seed(db);
    db.close();
    lib.initLibrary(join(dir, "dl"));
  };
  const names = (song: string) => lib.songStore().namesOf(song).map((n) => `${n.origin} ${n.role} ${n.value}`).sort();

  it("shows YouTube Music's title and artist once they land, as the YouTube source's; a song the user named keeps its names", () => {
    open(() => {});
    const t = lib.trackById("bmbAm-fKnbQ")!;
    expect(lib.musicWordsOf(t)).toBeUndefined();
    expect(lib.ownWords(t)).toMatchObject({ cleanTitle: "Clone Clone", artist: "Atena" });
    lib.noteMusicPair("youtube:bmbAm-fKnbQ", { type: "OMV", words: OMV, at: 1 });
    lib.noteMusicPair("youtube:picked00000", { type: "OMV", words: OMV, at: 1 });
    lib.noteMusicPair("youtube:upload00000", { type: "UGC", words: { title: "mp3 (demo)", artist: "ariiol" }, at: 1 });
    expect(lib.landMusicWords("bmbAm-fKnbQ")).toBe(true);
    expect(lib.landMusicWords("picked00000")).toBe(false);
    expect(lib.landMusicWords("upload00000")).toBe(false);
    expect(lib.landMusicWords("bmbAm-fKnbQ")).toBe(false);

    expect(names("song:bmbAm-fKnbQ").filter((n) => n.startsWith("youtube "))).toEqual([
      "youtube  Atena", `youtube hint ${RAW}`, "youtube original クローンクローン"]);
    expect(names("song:bmbAm-fKnbQ")).toContain("split  Clone Clone");
    expect(names("song:bmbAm-fKnbQ").some((n) => n.includes("GUMI, Kagami Oto Rin") || n.includes("youtube original GUMI"))).toBe(false);
    const shown = lib.shownNamesOf(lib.trackById("bmbAm-fKnbQ")!).shown;
    expect(shown).toMatchObject({ title: "クローンクローン", artist: "Atena" });
    expect(lib.trackById("bmbAm-fKnbQ")!.metadata).toMatchObject({ source: "heuristic", cleanTitle: "クローンクローン", artist: "Atena" });
    expect(lib.ownWords(lib.trackById("bmbAm-fKnbQ")!)).toMatchObject({ cleanTitle: "クローンクローン", artist: "Atena" });
    const f = songFacts("bmbAm-fKnbQ")!;
    const youtube = (field: string) => f.fields.find((x) => x.field === field)!.sources.find((s) => s.origin === "youtube")!.values.map((v) => v.value);
    expect(youtube("title")).toContain("クローンクローン");
    expect(youtube("artist")).toContain("Atena");

    expect(lib.shownNamesOf(lib.trackById("picked00000")!).shown.title).toBe("GUMI, 鏡音リン");
    expect(names("song:picked00000")).toContain("youtube original GUMI, 鏡音リン");
  });

  it("words kept before the library opened are read once at open", () => {
    open((db) => db.putMusicPair("youtube:bmbAm-fKnbQ", { type: "OMV", words: OMV, at: 1 }));
    expect(lib.shownNamesOf(lib.trackById("bmbAm-fKnbQ")!).shown.title).toBe("クローンクローン");
    expect(lib.lookupNamesOf(lib.trackById("bmbAm-fKnbQ")!)[0]).toEqual(
      { from: "youtube music's words", title: "クローンクローン", artist: "Atena", titles: ["Clone Clone"] });
  });

  it("a title YouTube Music only repeats is the uploader's, read as ever; its artist is YouTube Music's", () => {
    open((db) => db.putMusicPair("youtube:upload00000", { type: "OMV", words: { title: "mp3 (demo)", artist: "ariiol" }, at: 1 }));
    const t = lib.trackById("upload00000")!;
    expect(lib.musicWordsOf(t)).toEqual({ artist: "ariiol" });
    expect(lib.ownWords(t).artist).toBe("ariiol");
    expect(lib.shownNamesOf(t).shown).toMatchObject({ title: "mp3 (demo)", artist: "ariiol" });
  });

  it("a radio's /next keeps a video's words without touching its pairing", () => {
    open((db) => db.putMusicPair("youtube:bmbAm-fKnbQ", { type: "OMV", pair: { videoId: "x", type: "ATV", title: "t" }, at: 7 }));
    lib.noteMusicWords("youtube:bmbAm-fKnbQ", "OMV", OMV);
    expect(lib.musicPair("youtube:bmbAm-fKnbQ")).toEqual({ type: "OMV", words: OMV, pair: { videoId: "x", type: "ATV", title: "t" }, at: 7 });
    lib.noteMusicPair("youtube:bmbAm-fKnbQ", { type: "OMV", at: 8 });
    expect(lib.musicPair("youtube:bmbAm-fKnbQ")?.words).toEqual(OMV);
    lib.noteMusicWords("youtube:newvideo000", "ATV", OMV);
    expect(lib.musicPair("youtube:newvideo000")).toMatchObject({ type: "ATV", at: 0 });
  });
});
