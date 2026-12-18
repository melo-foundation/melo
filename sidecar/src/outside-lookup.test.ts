import { afterEach, describe, expect, it } from "vitest";
import * as lib from "./library";
import type { LibraryTrack } from "./library";
import { LookupQueue } from "./songs/auto-lookup";

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Artist - Song (Official Video)", channel: "Artist", duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const db = () => lib.libraryDbForTest();
const played = (id: string, used = Date.now(), song = `song:${id}`) =>
  lib.songStore().putCopy({ songId: song, source: "youtube", id, state: "merged", link: { kind: "own", why: "played", at: used },
                            data: { title: "Artist - Song (Official Video)", artists: [], channel: "Artist" }, used });
const row = (id: string) => ({ id, title: "Artist - Song (Official Video)", channel: "Artist", duration: 200, source: "youtube" });
const hit = { source: "musicbrainz" as const, cleanTitle: "Song", artist: "The Artist", album: "The LP", year: 2001, confidence: 0.95 };
const SOURCES = ["ytmusic", "musicbrainz", "deezer", "acoustid"];

describe("lookups of songs played outside the Library", () => {
  afterEach(() => lib.closeLibrary());

  it("keeps the answer under the song and its copy, and rows outside the Library show its names", () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    played("vidAAAAAAAA");
    const x = lib.outsideTrack(row("vidAAAAAAAA"))!;
    expect(x).toMatchObject({ id: "vidAAAAAAAA", songId: "song:vidAAAAAAAA" });
    expect(lib.outsideNames("song:vidAAAAAAAA", row("vidAAAAAAAA"))).toBeUndefined();
    lib.applyOutsideLookup(x, hit);
    expect(db().claimsOf(["youtube:vidAAAAAAAA"], "album").map((c) => [c.origin, c.value, c.via])).toEqual([["musicbrainz", "The LP", "lookup"]]);
    expect(lib.outsideNames("song:vidAAAAAAAA", row("vidAAAAAAAA"))).toMatchObject({ title: "Song", artist: "The Artist" });
    expect(lib.trackById("vidAAAAAAAA")).toBeUndefined();
  });

  it("is never for a station, a Library track or a copy no song holds", () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    played("vidAAAAAAAA");
    expect(lib.outsideTrack({ ...row("vidAAAAAAAA"), live: true })).toBeUndefined();
    expect(lib.outsideTrack(row("libtrack"))).toBeUndefined();
    expect(lib.outsideTrack(row("vidBBBBBBBB"))).toBeUndefined();
  });

  it("the entry the copy becomes shows what the lookup found, and is not looked up again", () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    played("vidAAAAAAAA");
    const x = lib.outsideTrack(row("vidAAAAAAAA"))!;
    lib.applyOutsideLookup(x, hit);
    lib.noteLookup(x, true);
    const added = lib.addTrack({ ...row("vidAAAAAAAA"), thumbnail: "" });
    expect(added.metadata).toMatchObject({ album: "The LP", year: 2001, cleanTitle: "Song", artist: "The Artist" });
    expect(lib.libraryNames()!.shown(added)).toMatchObject({ title: "Song", artist: "The Artist" });
    expect(lib.lastLookup(added).found).toBeGreaterThan(0);
  });

  it("a song played outside the Library, then added, then played and scanned asks each source once", async () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    played("vidAAAAAAAA");
    const asked: string[] = [];
    const L = new LookupQueue({
      enabled: () => true, track: (id) => lib.trackById(id), outside: (r) => lib.outsideTrack(r),
      songOf: (x) => x.songId || `song:${x.id}`, last: (x) => lib.lastLookup(x),
      run: async (x) => {
        for (const s of SOURCES) asked.push(`${x.id} ${s}`);
        if (lib.trackById(x.id)) lib.noteLookup(x, true);
        else { lib.applyOutsideLookup(x, hit); lib.noteLookup(x, true); }
        return "found" as const;
      },
      busy: () => false, now: () => Date.now(), sleep: async () => {}, log: () => {},
    });
    L.play("vidAAAAAAAA", row("vidAAAAAAAA"));
    await L.whenIdle();
    expect(asked).toEqual(SOURCES.map((s) => `vidAAAAAAAA ${s}`));
    lib.addTrack({ ...row("vidAAAAAAAA"), thumbnail: "" });
    expect(L.added("vidAAAAAAAA")).toBeUndefined();
    L.play("vidAAAAAAAA", row("vidAAAAAAAA"));
    await L.whenIdle();
    const x = lib.trackById("vidAAAAAAAA")!;
    if (L.due(x)) await L.lookUp(x);
    expect(asked).toHaveLength(SOURCES.length);
  });

  it("another copy of the song, added later, is not looked up again", () => {
    lib.setLibraryForTest({ tracks: [t("vidBBBBBBBB", { songId: "song:vidAAAAAAAA" })], playlists: [] });
    played("vidAAAAAAAA", Date.now(), "song:vidAAAAAAAA");
    const x = lib.outsideTrack(row("vidAAAAAAAA"))!;
    expect(lib.applyOutsideLookup(x, { source: "ytmusic", cleanTitle: "Song", artist: "Artist", album: "LP" })).toBe(true);
    lib.noteLookup(x, true);
    expect(lib.lastLookup(lib.trackById("vidBBBBBBBB")!).found).toBeGreaterThan(0);
  });

  it("a lookup noted as found whose answer was never stored leaves the song due", () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    played("vidAAAAAAAA");
    const x = lib.outsideTrack(row("vidAAAAAAAA"))!;
    lib.noteLookup(x, true);
    expect(lib.lastLookup(x)).toEqual({});
    const L = new LookupQueue({
      enabled: () => true, track: (id) => lib.trackById(id), outside: (r) => lib.outsideTrack(r),
      songOf: (y) => y.songId || `song:${y.id}`, last: (y) => lib.lastLookup(y),
      run: async () => "found" as const, busy: () => false, now: () => Date.now(), sleep: async () => {}, log: () => {},
    });
    expect(L.due(x)).toBe(true);
    lib.applyOutsideLookup(x, hit);
    expect(lib.lastLookup(x).found).toBeGreaterThan(0);
    expect(L.due(x)).toBe(false);
  });

  it("an answer that cannot be stored is reported so", () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    expect(lib.applyOutsideLookup(lib.trackById("libtrack")!, hit)).toBe(false);
  });

  it("past the newest kept, the least recently used songs outside the Library lose their lookup and names", () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    lib.applyLookup("libtrack", hit);
    for (const [i, id] of ["vidAAAAAAAA", "vidBBBBBBBB", "vidCCCCCCCC"].entries()) {
      played(id, 1000 + i);
      const x = lib.outsideTrack(row(id))!;
      lib.applyOutsideLookup(x, hit);
      lib.noteLookup(x, true);
    }
    expect(lib.pruneOutsideLookups(2)).toBe(1);
    expect(db().claimsOf(["youtube:vidAAAAAAAA"], "album")).toEqual([]);
    expect(db().namesOf("song:vidAAAAAAAA")).toEqual([]);
    expect(db().checkOf("youtube:vidAAAAAAAA", "lookup")).toBeUndefined();
    expect(lib.outsideNames("song:vidAAAAAAAA", row("vidAAAAAAAA"))).toBeUndefined();
    expect(db().claimsOf(["youtube:vidCCCCCCCC"], "album")).toHaveLength(1);
    expect(db().claimsOf(["youtube:libtrack"], "album")).toHaveLength(1);
    expect(lib.trackById("libtrack")!.metadata).toMatchObject({ album: "The LP" });
  });

  it("a stored copy pruned for 90 days unused takes its lookup with it", () => {
    lib.setLibraryForTest({ tracks: [t("libtrack")], playlists: [] });
    played("vidAAAAAAAA", 1);
    const x = lib.outsideTrack(row("vidAAAAAAAA"))!;
    lib.applyOutsideLookup(x, hit);
    expect(db().namesOf("song:vidAAAAAAAA").length).toBeGreaterThan(0);
    expect(lib.pruneCopies()).toBe(1);
    expect(db().claimsOf(["youtube:vidAAAAAAAA"], "title")).toEqual([]);
    expect(db().namesOf("song:vidAAAAAAAA")).toEqual([]);
  });
});
