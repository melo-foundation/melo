import { afterEach, describe, expect, it } from "vitest";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { songFacts, chooseClaim, claimCustom, unclaimCustom, dropSongKey, lookupSong } from "./rpc";

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Artist - Song", channel: "Artist", duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const meta = (id: string) => lib.trackById(id)?.metadata;
const field = (f: ReturnType<typeof songFacts>, name: string) => f!.fields.find((x) => x.field === name)!;

describe("the editor's calls", () => {
  afterEach(() => lib.closeLibrary());

  it("song/facts lists each source's values per field, the shown one and Custom", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    lib.updateTrackMetadata("a", { source: "deezer", cleanTitle: "Song", album: "Their LP", confidence: 0.9 });
    const f = songFacts("a")!;
    expect(f.songId).toBe("song:a");
    expect(field(f, "album")).toMatchObject({ shown: { value: "Their LP", origin: "deezer" }, custom: null, chosen: null,
                                              sources: [{ origin: "deezer", values: [expect.objectContaining({ value: "Their LP" })] }] });
    expect(field(f, "title").sources.map((s) => s.origin).sort()).toEqual(["deezer", "heuristic", "youtube"]);
  });

  it("choose then a re-tag keeps the choice; unclaim gives the field back to the sources", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    lib.updateTrackMetadata("a", { source: "deezer", cleanTitle: "Their Song", confidence: 0.9 });
    const heuristic = field(songFacts("a")!, "title").sources.find((s) => s.origin === "heuristic")!.values[0];
    expect(chooseClaim("a", "title", heuristic.id)).toBe(true);
    expect(meta("a")?.cleanTitle).toBe("Song");
    lib.updateTrackMetadata("a", { source: "musicbrainz", cleanTitle: "Other", confidence: 0.9 });
    expect(meta("a")?.cleanTitle).toBe("Song");
    expect(field(songFacts("a")!, "title").chosen).toBe(heuristic.id);
    expect(chooseClaim("a", "title", null)).toBe(true);
    expect(meta("a")?.cleanTitle).toBe("Other");
  });

  it("claim sets a Custom value on the song (a release field on the entry); unclaim takes it away", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } }),
                                     t("b", { songId: "song:a", metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })],
                           playlists: [] });
    expect(claimCustom("a", "title", "Mine")).toBe(true);
    expect(claimCustom("a", "album", "My LP")).toBe(true);
    expect([meta("a")?.cleanTitle, meta("b")?.cleanTitle]).toEqual(["Mine", "Mine"]);
    expect([meta("a")?.album, meta("b")?.album]).toEqual(["My LP", undefined]);
    expect(field(songFacts("a")!, "title").custom).toMatchObject({ value: "Mine" });
    expect(unclaimCustom("a", "title")).toBe(true);
    expect(meta("a")?.cleanTitle).toBe("Song");
    expect(field(songFacts("a")!, "title").custom).toBeNull();
  });

  it("dropKey takes a key off the song and merges or separates nothing", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { songId: "song:a" })], playlists: [] });
    const s = lib.songStore();
    s.addKey("song:a", { kind: "isrc", value: "USRC17607839", how: "declared", copy: "youtube:a" });
    expect(songFacts("a")!.keys).toEqual([expect.objectContaining({ kind: "isrc", value: "USRC17607839", copy: "youtube:a", source: "youtube" })]);
    expect(dropSongKey("a", "isrc", "USRC17607839")).toBe(true);
    expect(s.keysOfSong("song:a")).toEqual([]);
    expect(lib.trackById("b")?.songId).toBe("song:a");
  });

  it("a Look up on one entry shows its release on the song's other entries, tags of their own or none", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } }), t("b", { songId: "song:a" })],
                           playlists: [] });
    await lookupSong("a", async () => ({ hits: [{ source: "musicbrainz", cleanTitle: "Song", album: "The LP", year: 2001, confidence: 0.9 }] }));
    expect(meta("b")).toEqual({ album: "The LP", year: 2001 });
    expect(field(songFacts("b")!, "album").auto).toMatchObject({ value: "The LP" });
  });

  it("Lookup runs now; its answer shows in every field the user has not set and is one more choice in the rest", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    expect(claimCustom("a", "year", "1999")).toBe(true);
    const asked: string[] = [];
    const r = await lookupSong("a", async (x) => { asked.push(x.id); return { hits: [{ source: "ytmusic", cleanTitle: "Song", album: "The LP", year: 2001, confidence: 0.9 }] }; });
    expect(r).toEqual({ ok: true, found: true });
    expect(asked).toEqual(["a"]);
    expect(meta("a")).toMatchObject({ album: "The LP", year: 1999 });
    const f = songFacts("a")!;
    expect(field(f, "album")).toMatchObject({ shown: { value: "The LP", origin: "ytmusic" }, auto: { value: "The LP", origin: "ytmusic" } });
    expect(field(f, "year").shown).toEqual({ value: "1999", origin: "user" });
    expect(field(f, "year").sources).toEqual(expect.arrayContaining([{ origin: "ytmusic", values: [expect.objectContaining({ value: "2001" })] }]));
    expect(field(f, "year").auto).toEqual({ value: "2001", origin: "ytmusic" });
    expect(unclaimCustom("a", "year")).toBe(true);
    expect(meta("a")?.year).toBe(2001);
    expect(await lookupSong("a", async () => ({ hits: [] }))).toEqual({ ok: true, found: false });
    expect(await lookupSong("a", async () => ({ hits: [], error: "unanswered: MusicBrainz" })))
      .toEqual({ ok: false, found: false, error: "unanswered: MusicBrainz" });
  });

  it("song/facts shows a copy the user linked as its sound says, and one that sounds different as Linked with Different sound", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { songId: "song:a", songLink: { kind: "user", why: "linked", at: 1, sound: "exact" } })], playlists: [] });
    const s = lib.songStore(), row = (id: string, sound?: "likely" | "different") => s.putCopy({ songId: "song:a", source: "soundcloud", id, state: "merged",
      link: { kind: "user", why: "linked", at: 1, ...(sound ? { sound } : {}) }, data: { title: id, artists: [] }, used: 1 });
    row("sc:1", "likely"); row("sc:2", "different"); row("sc:3");
    expect(songFacts("a")!.copies.map((c) => [c.key, c.link, c.sound])).toEqual([["youtube:a", "own", undefined], ["youtube:b", "exact", undefined],
      ["soundcloud:sc:1", "likely", undefined], ["soundcloud:sc:2", "user", "different"], ["soundcloud:sc:3", "user", undefined]]);
  });

  it("a merged copy's uploader is no artist when its title credits another: 夜に駆ける's THE HOME TAKE on Uzen's SoundCloud", () => {
    lib.setLibraryForTest({ tracks: [t("x8VYWazR5mE", { title: "YOASOBI「夜に駆ける」 Official Music Video", channel: "YOASOBI" })], playlists: [] });
    const s = lib.songStore(), put = (id: string, title: string, artists: string[]) => s.putCopy({ songId: "song:x8VYWazR5mE",
      source: "soundcloud", id, state: "merged", link: { kind: "likely", why: "metadata", at: 1 },
      data: { title, artists, artistsMayBeUploaders: true }, used: 1 });
    put("sc:845163904", "YOASOBI - 夜に駆ける/Yoru ni Kakeru | THE HOME TAKE", ["Uzen"]);
    put("sc:2", "Own Song", ["Producer"]);
    const values = field(songFacts("x8VYWazR5mE"), "artist").sources.find((x) => x.origin === "soundcloud")?.values.map((v) => v.value);
    expect(values).toEqual(["Producer"]);
  });

  it("Look up keeps an identifier's page for the song, never as a tag; song/facts lists it", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    expect(songFacts("a")!.pages).toEqual([]);
    await lookupSong("a", async () => ({ hits: [{ source: "vocadb", cleanTitle: "Song", page: "https://vocadb.net/S/1", confidence: 1 }] }));
    expect(songFacts("a")!.pages).toEqual([{ origin: "vocadb", url: "https://vocadb.net/S/1" }]);
    expect(meta("a")?.page).toBeUndefined();
  });

  it("Look up's hits each join as their own source: the last applied shows where they overlap, the others are choices", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    expect(claimCustom("a", "artist", "Mine")).toBe(true);
    const r = await lookupSong("a", async () => ({ hits: [{ source: "acoustid", cleanTitle: "Song (Album Mix)", artist: "Them", album: "Their LP",
                                                              year: 2004, confidence: 0.97 },
                                                            { source: "ytmusic", cleanTitle: "Song", album: "The LP", confidence: 0.9 }] }));
    expect(r).toEqual({ ok: true, found: true });
    const f = songFacts("a")!;
    expect(field(f, "album").auto).toEqual({ value: "The LP", origin: "ytmusic" });
    expect(field(f, "album").sources).toEqual(expect.arrayContaining([{ origin: "acoustid", values: [expect.objectContaining({ value: "Their LP" })] }]));
    expect(field(f, "year").auto).toEqual({ value: "2004", origin: "acoustid" });
    expect(meta("a")?.year).toBe(2004);
    expect(field(f, "artist").shown).toEqual({ value: "Mine", origin: "user" });
    expect(field(f, "artist").sources).toEqual(expect.arrayContaining([{ origin: "acoustid", values: [expect.objectContaining({ value: "Them" })] }]));
  });

  it("a release field the entry's own copies leave empty comes from another entry of the song, under Automatic and in the Library", async () => {
    lib.setLibraryForTest({ tracks: [t("nb:1", { source: "nullbeat", metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } }),
                                     t("yt", { songId: "song:nb:1", metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })],
                           playlists: [] });
    await lookupSong("nb:1", async () => ({ hits: [{ source: "musicbrainz", cleanTitle: "Song", album: "The LP", year: 2023, confidence: 0.95 }] }));
    expect(meta("nb:1")?.year).toBe(2023);
    expect(field(songFacts("yt")!, "year").auto).toEqual({ value: "2023", origin: "musicbrainz" });
    expect(field(songFacts("yt")!, "year").shown).toEqual({ value: "2023", origin: "musicbrainz" });
    expect(meta("yt")?.year).toBe(2023);
    await lookupSong("yt", async () => ({ hits: [{ source: "ytmusic", cleanTitle: "Song", year: 2024, confidence: 0.9 }] }));
    expect(field(songFacts("yt")!, "year").auto).toEqual({ value: "2024", origin: "ytmusic" });
    expect(meta("nb:1")?.year).toBe(2023);
    expect(claimCustom("yt", "year", "1999")).toBe(true);
    expect(meta("yt")?.year).toBe(1999);
    expect(field(songFacts("yt")!, "year").auto).toEqual({ value: "2024", origin: "ytmusic" });
  });

  it("Lookup says AcoustID did not answer, whatever the chain found, and an empty answer stays no match", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    const down = "acoustid: no answer";
    expect(await lookupSong("a", async () => ({ hits: [{ source: "deezer", album: "The LP", confidence: 0.9 }], soundError: down })))
      .toEqual({ ok: true, found: true, error: down });
    expect(meta("a")?.album).toBe("The LP");
    expect(await lookupSong("a", async () => ({ hits: [], soundError: down }))).toEqual({ ok: true, found: false, error: down });
    expect(await lookupSong("a", async () => ({ hits: [], error: "offline", soundError: down }))).toEqual({ ok: true, found: false, error: down });
    expect(await lookupSong("a", async () => ({ hits: [], error: "offline" }))).toEqual({ ok: false, found: false, error: "offline" });
    expect(await lookupSong("a", async () => { throw new Error("offline"); })).toEqual({ ok: false, found: false, error: "offline" });
    expect(await lookupSong("a", async () => ({ hits: [] }))).toEqual({ ok: true, found: false });
  });

  it("Automatic after a pick shows the newest source's value, never nothing while a source has one", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Mine", source: "manual" } })], playlists: [] });
    lib.updateTrackMetadata("a", { source: "ytmusic", album: "Lucky Bon Bon", year: 2026, confidence: 0.9 }, ["manual"]);
    let album = field(songFacts("a")!, "album");
    expect(album.auto).toEqual({ value: "Lucky Bon Bon", origin: "ytmusic" });
    const held = album.sources.find((x) => x.origin === "ytmusic")!.values[0];
    expect(chooseClaim("a", "album", held.id)).toBe(true);
    expect(chooseClaim("a", "album", null)).toBe(true);
    album = field(songFacts("a")!, "album");
    expect(album.shown).toEqual({ value: "Lucky Bon Bon", origin: "ytmusic" });
    expect(meta("a")).toMatchObject({ album: "Lucky Bon Bon", cleanTitle: "Mine", source: "manual" });
  });
});
