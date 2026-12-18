import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { setEnv } from "../env";
import { songFacts, chooseClaim, claimCustom, unclaimCustom, langName } from "./rpc";
import { tempDir } from "../test-temp";

const t = (id: string, extra: Partial<LibraryTrack> & { album?: string } = {}): LibraryTrack =>
  ({ id, title: "Artist - Song", channel: "Artist", duration: 200, thumbnail: "https://i.ytimg.com/a.jpg", downloaded: false, addedAt: 1, ...extra });
const field = (f: ReturnType<typeof songFacts>, name: string) => f!.fields.find((x) => x.field === name)!;
const options = (f: ReturnType<typeof songFacts>, name: string) =>
  field(f, name).sources.flatMap((s) => s.values.map((v) => [s.origin, v.value]));
const row = (id: string) => { const r = lib.libraryForUi().tracks.find((x) => x.id === id)!; return [r.shownTitle, r.shownArtist, r.shownAlbum]; };

const LUCKY = "[MV] Chopil - \"ラッキーボンボン\" (Lucky Bon Bon) feat. 初音ミク";
const JA = "\"ラッキーボンボン\" (Lucky Bon Bon) feat. 初音ミク", EN = "\"Lucky Bon Bon\" feat. Hatsune Miku";

describe("the editor's facts for a song with no tags", () => {
  beforeEach(() => {
    const dir = tempDir("facts-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "t" } as any);
    lib.__setNamesSettingsForTest(() => ({ list: ["original", "app", "latin"], appLang: "en" }));
  });
  afterEach(() => { lib.closeLibrary(); lib.__setNamesSettingsForTest(null); });

  function lucky() {
    lib.setLibraryForTest({ tracks: [t("v", { title: LUCKY, channel: "Chopil" })], playlists: [] });
    lib.landNames("song:v", [
      { field: "title", value: JA, lang: "ja", origin: "youtube", role: "original", copy: "youtube:v", at: 1 },
      { field: "title", value: EN, lang: "en", origin: "youtube", role: "translation", copy: "youtube:v", at: 1 },
      { field: "title", value: LUCKY, lang: "und-Latn", origin: "source", role: "hint", copy: "youtube:v", at: 1 },
      { field: "artist", value: "Chopil", lang: "und-Latn", origin: "source", role: "hint", copy: "youtube:v", at: 1 }]);
    lib.songStore().putCopy({ songId: "song:v", source: "soundcloud", id: "sc:1", state: "merged", used: 0,
                              link: { kind: "likely", why: "metadata", at: 1 },
                              data: { title: EN, artists: ["Chopil"], duration: 203, pageUrl: "https://soundcloud.com/x/y" } });
  }

  it("shows the Library row's names and lists every copy's, a Likely one's too", () => {
    lucky();
    const f = songFacts("v")!;
    expect(row("v")[0]).toBe(JA);
    expect(field(f, "title").shown).toEqual({ value: JA, origin: "youtube" });
    expect(field(f, "artist").shown).toEqual({ value: "Chopil", origin: "youtube" });
    expect(options(f, "title")).toEqual(expect.arrayContaining([["youtube", JA], ["youtube", EN], ["soundcloud", EN]]));
    expect(options(f, "title").map((o) => o[1])).not.toContain(LUCKY);
    expect(options(f, "artist")).toEqual(expect.arrayContaining([["youtube", "Chopil"], ["soundcloud", "Chopil"]]));
    expect(f.copies.map((c) => [c.source, c.title, c.link])).toEqual([["youtube", LUCKY, "own"], ["soundcloud", EN, "likely"]]);
    expect(f.copies.map((c) => c.url)).toEqual(["", "https://soundcloud.com/x/y"]);
    for (const c of f.copies) expect(field(f, "title").sources.some((s) => s.values.some((v) => v.copy === c.key))).toBe(true);
    expect(f.names.title.map((n) => [n.value, n.kind, n.langName]).sort()).toEqual([[EN, "translation", "English"], [JA, "original", "日本語"]]);
  });

  it("keeping the copies' words changes nothing a row shows, and asking twice keeps them once", () => {
    lucky();
    const before = row("v");
    const once = songFacts("v")!, twice = songFacts("v")!;
    expect(row("v")).toEqual(before);
    expect(lib.trackById("v")?.metadata).toBeUndefined();
    expect(options(twice, "title")).toEqual(options(once, "title"));
  });

  it("a Likely copy's value picked shows in the Library, leaves its link as it was, and goes with the pick", () => {
    lucky();
    const sc = field(songFacts("v")!, "title").sources.find((s) => s.origin === "soundcloud")!.values[0];
    expect(chooseClaim("v", "title", sc.id)).toBe(true);
    expect(row("v")[0]).toBe(EN);
    expect(field(songFacts("v")!, "title")).toMatchObject({ shown: { value: EN, origin: "soundcloud" }, chosen: sc.id, custom: null });
    expect(lib.songStore().copiesOfSong("song:v")[0].link.kind).toBe("likely");
    expect(field(songFacts("v")!, "title").auto).toEqual({ value: JA, origin: "youtube", kind: "original" });
    expect(chooseClaim("v", "title", null)).toBe(true);
    expect(row("v")[0]).toBe(JA);
    expect(field(songFacts("v")!, "title").shown).toEqual({ value: JA, origin: "youtube" });
  });

  it("a Custom value shows, and taken away the row shows the sources' again", () => {
    lucky();
    expect(claimCustom("v", "title", "Mine")).toBe(true);
    expect(row("v")[0]).toBe("Mine");
    expect(field(songFacts("v")!, "title").shown).toEqual({ value: "Mine", origin: "user" });
    expect(unclaimCustom("v", "title")).toBe(true);
    expect(row("v")[0]).toBe(JA);
    expect(field(songFacts("v")!, "title").custom).toBeNull();
  });

  it("a Custom value over a lookup's tags shows too", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "deezer" } })], playlists: [] });
    expect(claimCustom("a", "title", "Mine")).toBe(true);
    expect(row("a")[0]).toBe("Mine");
    expect(unclaimCustom("a", "title")).toBe(true);
    expect(row("a")[0]).toBe("Song");
  });

  it("a server's song shows its own title, artist and album, each its server's value", () => {
    lib.setLibraryForTest({ tracks: [t("jellyfin:1", { source: "jellyfin", title: "First Light", channel: "Melo Test Band", album: "Harness" })], playlists: [] });
    const f = songFacts("jellyfin:1")!;
    expect(field(f, "title").shown).toEqual({ value: "First Light", origin: "jellyfin" });
    expect(field(f, "artist").shown).toEqual({ value: "Melo Test Band", origin: "jellyfin" });
    expect(field(f, "album").shown).toEqual({ value: "Harness", origin: "jellyfin" });
    expect(options(f, "album")).toEqual([["jellyfin", "Harness"]]);
  });

  it("an imported file shows its tags as the file's; a downloaded video its tags beside YouTube's title", () => {
    lib.setLibraryForTest({ tracks: [
      t("local-1", { title: "track01", channel: "", fileName: "a.flac", downloaded: true,
                     metadata: { cleanTitle: "Low Tide", artist: "Melo Test Band", album: "Harness", source: "file" } }),
      t("d", { title: "Band - Song (Official Video)", channel: "Band", fileName: "d.opus", downloaded: true,
               metadata: { cleanTitle: "Song", artist: "Band", source: "heuristic" } })], playlists: [] });
    const f = songFacts("local-1")!;
    expect(field(f, "title").shown).toEqual({ value: "Low Tide", origin: "file" });
    expect(field(f, "album").shown).toEqual({ value: "Harness", origin: "file" });
    expect(options(f, "artist").map((o) => o[1])).toEqual(["Melo Test Band"]);
    expect(options(f, "title")).toEqual([["file", "Low Tide"], ["file", "track01"]]);
    const d = songFacts("d")!;
    expect(field(d, "title").shown?.value).toBe("Song");
    expect(options(d, "title")).toEqual(expect.arrayContaining([["heuristic", "Song"], ["youtube", "Band - Song (Official Video)"]]));
  });

  it("names a language by itself, a region only when the tag has one", () => {
    expect([langName("en"), langName("en-US"), langName("ja"), langName("ja-Latn-hepburn"), langName("und-Latn"), langName("")])
      .toEqual(["English", "American English", "日本語", "日本語", "", ""]);
  });
});
