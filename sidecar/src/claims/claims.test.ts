import { afterEach, describe, expect, it } from "vitest";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { separateCopy } from "../songs/merge";
import { DETAILS_DEFAULT } from "./rank";
import { normalizeIdentity } from "../songs/model";
import { identityNames } from "../names/sources";
import type { NameEntry } from "../settings";

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Artist - Song (Official Video)", channel: "Artist", duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const db = () => lib.libraryDbForTest();
const meta = (id: string) => lib.trackById(id)?.metadata;

describe("claims", () => {
  afterEach(() => lib.closeLibrary());

  it("a library's tags become claims, and every track's projection is its tags as they were", () => {
    const tracks = [
      t("h", { metadata: { artist: "Artist", cleanTitle: "Song", source: "heuristic" } }),
      t("d", { metadata: { artist: "楽音", cleanTitle: "mosi mosi?", source: "deezer", album: "mosi mosi?", albumArt: "https://x/a.jpg",
                           albumArtFile: "d.jpg", confidence: 0.92, year: 2021, tagInput: "abc" } }),
      t("y", { metadata: { artist: "A", cleanTitle: "B", source: "ytmusic", album: "C", names: { original: { cleanTitle: "B" }, app: { cleanTitle: "Bee" } },
                           duration: 199 } }),
      t("f", { id: "local-f", downloaded: true, metadata: { artist: "F", cleanTitle: "G", source: "file", album: "H", albumArtist: "Various",
                                                            trackNumber: 3, discNumber: 1, genre: "Pop" } } as Partial<LibraryTrack>),
      t("m", { metadata: { artist: "Mine", cleanTitle: "Hand", album: "Kept", source: "manual" } }),
      t("lock", { metadata: { source: "manual" } }),
      t("none"),
    ];
    const before = JSON.parse(JSON.stringify(tracks));
    lib.setLibraryForTest({ tracks, playlists: [] });
    expect(db().claimsReady()).toBe(true);
    for (const x of before) expect(meta(x.id), x.id).toEqual(x.metadata);
    expect(db().chosen("song:m", "title")).toMatchObject({ value: "Hand", origin: "user" });
    expect(db().chosen("song:m", "artist")).toMatchObject({ value: "Mine", origin: "user" });
    expect(db().chosen("track:m", "album")).toMatchObject({ value: "Kept", origin: "user" });
    expect(lib.updateTrackMetadata("lock", { source: "deezer", cleanTitle: "X" }, ["manual", "file"])).toBe(false);
    expect(meta("lock")).toEqual({ source: "manual" });
  });

  it("an automatic claim never changes a field the user chose", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    lib.updateTrackMetadata("a", { source: "manual", cleanTitle: "My Title" });
    lib.updateTrackMetadata("a", { source: "deezer", cleanTitle: "Their Title", album: "Their Album", confidence: 0.9 });
    expect(meta("a")).toMatchObject({ cleanTitle: "My Title", artist: "Artist", album: "Their Album" });
    expect(db().claimsOf(["youtube:a", "downloaded:a"], "title").map((c) => [c.origin, c.value]).sort())
      .toEqual([["deezer", "Their Title"], ["heuristic", "Song"]]);
  });

  it("an identifier plugin's tagging answer shows; its word on a track added is kept for the editor", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } }),
                                     t("b", { metadata: { cleanTitle: "Song", artist: "Artist", source: "heuristic" } })], playlists: [] });
    lib.updateTrackMetadata("a", { source: "someplug", cleanTitle: "Song (Remastered)", album: "The LP", confidence: 0.95 });
    expect(meta("a")).toMatchObject({ cleanTitle: "Song (Remastered)", album: "The LP", source: "someplug" });
    lib.claimFields("youtube:b", "someplug", { title: "Song (Remastered)", album: "The LP" });
    expect(meta("b")).toEqual({ cleanTitle: "Song", artist: "Artist", source: "heuristic" });
    expect(db().claimsOf(["youtube:b"], "album").map((c) => [c.origin, c.value, c.via])).toEqual([["someplug", "The LP", "kept"]]);
  });

  it("a lookup on a hand-edited track leaves the edited fields and their lock; it fills only the fields left unset", () => {
    lib.setLibraryForTest({ tracks: [t("m", { metadata: { cleanTitle: "Hand", source: "manual" } })], playlists: [] });
    expect(lib.updateTrackMetadata("m", { source: "deezer", cleanTitle: "Theirs", album: "Their LP", tagInput: "k1" }, ["manual", "file"])).toBe(false);
    expect(meta("m")).toEqual({ cleanTitle: "Hand", source: "manual", tagInput: "k1" });
    expect(db().claimsOf(["youtube:m"], "album").map((c) => [c.origin, c.value, c.via])).toEqual([["deezer", "Their LP", "held"]]);
    expect(db().claimsOf(["youtube:m"], "title").map((c) => c.value)).toEqual(["Theirs"]);
    lib.updateTrackMetadata("m", { source: "manual", artist: "Me" });
    expect(meta("m")).toEqual({ cleanTitle: "Hand", source: "manual", tagInput: "k1", artist: "Me", album: "Their LP" });
  });

  it("a later lookup's names replace an earlier one's; another field shows the top source's, a field it names none of the next's", () => {
    lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
    lib.updateTrackMetadata("a", { source: "musicbrainz", cleanTitle: "Song", artist: "A", album: "LP", year: 2001, genre: "Rock" });
    lib.updateTrackMetadata("a", { source: "deezer", cleanTitle: "Song", artist: "A", album: "Single", year: null });
    expect(meta("a")).toEqual({ source: "deezer", cleanTitle: "Song", artist: "A", album: "Single", year: 2001, genre: "Rock" });
    lib.updateTrackMetadata("a", null);
    expect(meta("a")).toBeUndefined();
  });

  it("a source's new answer replaces its last: an identifier's artist and album it no longer gives go, others' stay", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Lemon", artist: "米津玄師", source: "heuristic" } })], playlists: [] });
    lib.applyLookup("a", { source: "ytmusic", cleanTitle: "Lemon", artist: "米津玄師", album: "Lemon", confidence: 1 });
    const hachi = identityNames(normalizeIdentity({ title: "Lemon", artists: [{ name: "ハチ", id: "49" }], album: "Bootleg" }, "vocadb")!, "vocadb");
    lib.applyLookup("a", { source: "vocadb", cleanTitle: "Lemon", artist: "ハチ", album: "Bootleg", year: 2018, confidence: 1, learned: hachi });
    lib.claimFields("youtube:a", "vocadb", { title: "Lemon", artist: "ハチ", album: "Bootleg" });
    expect(meta("a")).toMatchObject({ artist: "ハチ", album: "Bootleg" });
    const vocadb = (field: "title" | "artist" | "album" | "year") => db().claimsOf(["youtube:a"], field).filter((c) => c.origin === "vocadb").map((c) => c.value);
    const lemon = identityNames(normalizeIdentity({ title: "Lemon", year: 2018, names: [{ field: "title", value: "Lemon", kind: "original" }] }, "vocadb")!, "vocadb");
    lib.applyLookup("a", { source: "vocadb", cleanTitle: "Lemon", year: 2018, confidence: 1, learned: lemon });
    expect([vocadb("artist"), vocadb("album"), vocadb("title"), vocadb("year")]).toEqual([[], [], ["Lemon"], ["2018"]]);
    expect(db().namesOf("song:a").map((n) => n.value)).not.toContain("ハチ");
    expect(db().namesOf("song:a").map((n) => n.value)).not.toContain("Bootleg");
    expect(meta("a")).toMatchObject({ cleanTitle: "Lemon", artist: "米津玄師", album: "Lemon", year: 2018 });
    lib.applyLookup("a", { source: "vocadb", cleanTitle: "Lemon", artist: "ハチ", confidence: 1 });
    const chosen = db().claimsOf(["youtube:a"], "artist").find((c) => c.origin === "vocadb")!;
    db().choose("song:a", "artist", chosen.id!, Date.now());
    lib.applyLookup("a", { source: "vocadb", cleanTitle: "Lemon", confidence: 1 });
    expect(vocadb("artist")).toEqual(["ハチ"]);
  });

  it("Song details from decides the other fields; moved, every entry follows", () => {
    lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
    const settings = (sources: string[]) => ({ list: ["original", "app", "latin"] as NameEntry[], appLang: "en", sources });
    lib.__setNamesSettingsForTest(() => settings(DETAILS_DEFAULT));
    try {
      lib.updateTrackMetadata("a", { source: "deezer", cleanTitle: "Song", year: 2020, genre: "Pop" });
      lib.updateTrackMetadata("a", { source: "musicbrainz", cleanTitle: "Song", year: 2019 });
      expect(meta("a")).toMatchObject({ year: 2019, genre: "Pop" });
      lib.updateTrackMetadata("a", { source: "deezer", cleanTitle: "Song", year: 2021 });
      expect(meta("a")).toMatchObject({ year: 2019 });
      const before = lib.namesSettings();
      lib.__setNamesSettingsForTest(() => settings(["deezer", ...DETAILS_DEFAULT.filter((x) => x !== "deezer")]));
      lib.applyNames(before);
      expect(meta("a")).toMatchObject({ year: 2021, genre: "Pop" });
    } finally { lib.__setNamesSettingsForTest(null); }
  });

  it("is moved once: a second open makes no claim twice", () => {
    const tracks = [t("a", { metadata: { cleanTitle: "Song", artist: "A", source: "deezer", album: "LP" } })];
    lib.setLibraryForTest({ tracks, playlists: [] });
    const n = db().rowCount("claims");
    expect(lib.claimLibrary()).toBeUndefined();
    expect(db().rowCount("claims")).toBe(n);
  });

  it("a projection that would differ leaves the library's tags as they were and writes nothing", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", source: "deezer", year: "2001" as unknown as number } })], playlists: [] });
    expect(db().claimsReady()).toBe(false);
    expect(db().rowCount("claims")).toBe(0);
    lib.updateTrackMetadata("a", { album: "LP" });
    expect(meta("a")).toEqual({ cleanTitle: "Song", source: "deezer", year: "2001", album: "LP" });
  });

  it("a song's custom values show on each entry it holds; separating gives each song a copy of them", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Song", artist: "A", source: "heuristic" } }),
                                     t("b", { songId: "song:a", metadata: { cleanTitle: "Song (Audio)", artist: "A", source: "heuristic" } })],
                           playlists: [] });
    lib.updateTrackMetadata("a", { source: "manual", cleanTitle: "Mine" });
    lib.setSongOf(["b"], "song:a", null);
    expect(meta("b")?.cleanTitle).toBe("Mine");
    const s = { ...lib.songStore(), now: () => 5 };
    const { songId } = separateCopy("song:a", "youtube:b", s);
    expect(db().chosen(songId, "title")).toMatchObject({ value: "Mine", origin: "user" });
    expect(db().chosen("song:a", "title")).toMatchObject({ value: "Mine", origin: "user" });
  });

  it("a hand-edited name kept under a copy is the song's custom value", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "Hand", source: "manual" } })], playlists: [] });
    db().putNames("song:a", [{ field: "artist", value: "Their Name", lang: "en", origin: "user", role: "", copy: "youtube:a", at: 1 }]);
    db().setMeta("claims", "0");
    expect(lib.claimLibrary()).toMatchObject({ userNames: 1, changes: [{ track: "a", field: "artist", now: "Their Name" }] });
    expect(db().chosen("song:a", "artist")).toMatchObject({ value: "Their Name", origin: "user" });
    expect(meta("a")).toEqual({ cleanTitle: "Hand", source: "manual", artist: "Their Name" });
  });
});

describe("art", () => {
  afterEach(() => lib.closeLibrary());

  it("is a claim; a fallback service's art names that service as its origin", () => {
    lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
    lib.updateTrackMetadata("a", { source: "deezer", cleanTitle: "Song", albumArt: "https://fallback/a.jpg" }, [], { origins: { albumArt: "musicbrainz" } });
    expect(lib.trackById("a")?.metadata).toMatchObject({ source: "deezer", albumArt: "https://fallback/a.jpg" });
    const db = lib.libraryDbForTest();
    expect(db.claimsOf(["youtube:a"], "art").map((c) => [c.origin, c.value])).toEqual([["musicbrainz", "https://fallback/a.jpg"]]);
    expect(db.claimsOf(["youtube:a"], "title").map((c) => c.origin)).toEqual(["deezer"]);
  });
});

describe("album names", () => {
  afterEach(() => lib.closeLibrary());

  it("an album name landing with one song is the album's: every track of it shows it", () => {
    lib.setLibraryForTest({ tracks: [t("a", { metadata: { cleanTitle: "A", artist: "Kikuo", album: "ループ", source: "heuristic" } }),
                                     t("b", { metadata: { cleanTitle: "B", artist: "Kikuo", album: "ループ", source: "heuristic" } })], playlists: [] });
    lib.__setNamesSettingsForTest(() => ({ list: ["latin", "original", "app"], appLang: "en" }));
    try {
      lib.landNames("song:a", [{ field: "album", value: "Ruupu", lang: "ja-Latn", origin: "generated", role: "", copy: "", at: 1 }]);
      const n = lib.libraryNames()!;
      expect(n.shown(lib.trackById("b")!).album).toBe("Ruupu");
    } finally { lib.__setNamesSettingsForTest(null); }
  });
});
