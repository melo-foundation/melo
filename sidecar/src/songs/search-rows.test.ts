import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { Identity, type Found, type IdentitySettings } from "./identity";
import type { Print } from "./fingerprint";
import { annotateRows, type Row } from "./search-rows";

let settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
const asked: string[] = [];
const store = () => lib.songStore();
const identity = () => new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {}, hear: (songId) => { asked.push(songId); } });
function print(seed: number, frames = 400): Print {
  let x = seed >>> 0 || 1;
  const raw = Array.from({ length: frames }, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; });
  return { duration: 200, raw, compressed: `p${seed}` };
}
const yt = (id: string, extra: Row = {}): Row =>
  ({ id, title: "Song", channel: "Artist - Topic", artists: ["Artist"], duration: 200, thumbnail: "", ...extra });
const sc = (id: string, extra: Row = {}): Row =>
  ({ id, title: "Song", channel: "Artist", artists: ["Artist"], duration: 201, thumbnail: "", source: "soundcloud", ...extra });
const found = (r: Row, source = typeof r.source === "string" ? r.source : "youtube"): Found => ({
  source, copy: { source, id: r.id as string, media: source === "youtube" ? "both" : "sound" },
  side: { title: r.title as string, artists: r.artists as string[], channel: r.channel as string, duration: r.duration as number, keys: [] },
});
const rowsOf = (song: string) => store().copiesOfSong(song).map((c) => [`${c.source}:${c.id}`, c.state]);
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Song", channel: "Artist - Topic", duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });

describe("search rows", () => {
  let d: { identity: Identity; settings(): IdentitySettings };
  beforeEach(() => {
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    asked.length = 0;
    lib.setLibraryForTest({ tracks: [], playlists: [] });
    d = { identity: identity(), settings: () => settings };
  });
  afterEach(() => lib.closeLibrary());

  it("a SoundCloud row matching a YouTube row of the same query joins its song", () => {
    const a = annotateRows("song", "youtube", [yt("v1"), yt("v2", { title: "Other", artists: ["B"], channel: "B - Topic" })], d);
    expect(a.map((r) => r.songId)).toEqual(["song:v1", "song:v2"]);
    expect(a[0].songSources).toEqual(["youtube"]);
    expect(a[0].songVideoId).toBeUndefined();
    const b = annotateRows("song", "soundcloud", [sc("sc:1"), sc("sc:2", { title: "Elsewhere" })], d);
    expect(b[0]).toMatchObject({ songId: "song:v1", likelyKey: a[0].likelyKey, songSources: ["soundcloud"] });
    expect(b[1]).toMatchObject({ songId: "song:sc:2", songSources: ["soundcloud"] });
    expect(b[1].songVideoId).toBeUndefined();
    expect(annotateRows("other", "soundcloud", [sc("sc:3")], d)[0].songId).toBe("song:sc:3");
    const pl = { id: "PL1", title: "Song", isPlaylist: true };
    expect(annotateRows("song", "youtube", [pl], d)[0]).toEqual(pl);
  });

  it("search writes nothing for an unplayed pair", () => {
    const a = annotateRows("song", "youtube", [yt("v1")], d);
    const b = annotateRows("song", "soundcloud", [sc("sc:1")], d);
    expect(b[0].songId).toBe(a[0].songId);
    expect(rowsOf("song:v1")).toEqual([]);
    expect(rowsOf("song:sc:1")).toEqual([]);
    expect(store().songOfCopy("youtube", "v1")).toBeUndefined();
    expect(store().songOfCopy("soundcloud", "sc:1")).toBeUndefined();
  });

  it("playing a folded search row merges its partner", () => {
    annotateRows("song", "youtube", [yt("v1")], d);
    annotateRows("song", "soundcloud", [sc("sc:1")], d);
    expect(d.identity.played(found(sc("sc:1")))).toBe("song:sc:1");
    expect(rowsOf("song:sc:1")).toEqual([["soundcloud:sc:1", "merged"], ["youtube:v1", "merged"]]);
    expect(d.identity.played(found(yt("v1")))).toBe("song:sc:1");
    expect(rowsOf("song:sc:1")).toHaveLength(2);
  });

  it("a partner merged by a play keeps its picture", () => {
    annotateRows("song", "youtube", [yt("v1")], d);
    annotateRows("song", "soundcloud", [sc("sc:1", { thumbnail: "https://i1.sndcdn.com/a-t500x500.jpg" })], d);
    expect(d.identity.played(found(yt("v1")))).toBe("song:v1");
    expect(store().copiesOfSong("song:v1").find((c) => c.source === "soundcloud")?.data.thumbnail)
      .toBe("https://i1.sndcdn.com/a-t500x500.jpg");
  });

  it("a played row that joins its partner's song keeps how it was matched", () => {
    lib.setLibraryForTest({ tracks: [t("lib1", { artists: ["Artist"] })], playlists: [] });
    d = { identity: identity(), settings: () => settings };
    annotateRows("song", "youtube", [yt("v1")], d);
    annotateRows("song", "soundcloud", [sc("sc:1")], d);
    expect(d.identity.consider("song:lib1", found(sc("sc:1"))).result).toBe("merged");
    expect(d.identity.played(found(yt("v1")))).toBe("song:lib1");
    const row = store().storedCopy("youtube", "v1");
    expect(row).toMatchObject({ songId: "song:lib1", state: "merged" });
    expect(row?.link.kind).not.toBe("key");
    expect(row?.link.why).not.toBe("played");
  });

  it("a pair whose join fails is joined at the next play", () => {
    let fail = 1;
    const base = store();
    const id = new Identity({ store: { ...base, putCopy: (c) => {
      if (c.id === "sc:1" && fail-- > 0) throw new Error("disk full");
      base.putCopy(c);
    } }, settings: () => settings, now: () => 1000, log: () => {} });
    d = { identity: id, settings: () => settings };
    annotateRows("song", "youtube", [yt("v1")], d);
    annotateRows("song", "soundcloud", [sc("sc:1")], d);
    expect(() => id.played(found(yt("v1")))).toThrow("disk full");
    expect(id.played(found(yt("v1")))).toBe("song:v1");
    expect(rowsOf("song:v1")).toEqual([["youtube:v1", "merged"], ["soundcloud:sc:1", "merged"]]);
  });

  it("a catalogue row matched to a YouTube video is that video's row", () => {
    const cat = annotateRows("song", "cat", [{ ...yt("v1"), source: "youtube", title: "Song" }], d);
    const a = annotateRows("song", "youtube", [yt("v1")], d);
    expect(cat[0]).toMatchObject({ songId: "song:v1", songSources: ["youtube"] });
    expect(a[0].songId).toBe("song:v1");
    d.identity.played(found(yt("v1")));
    expect(rowsOf("song:v1")).toEqual([["youtube:v1", "merged"]]);
    expect(store().songOfCopy("cat", "v1")).toBeUndefined();
  });

  it("a search never changes a library song's id", () => {
    for (const libFirst of [false, true]) {
      lib.setLibraryForTest({ tracks: [t("sc:9", { source: "soundcloud", channel: "Artist", artists: ["Artist"], duration: 201 })], playlists: [] });
      d = { identity: identity(), settings: () => settings };
      const q = `lib ${libFirst}`;
      if (libFirst) annotateRows(q, "soundcloud", [sc("sc:9")], d);
      const a = annotateRows(q, "youtube", [yt("v9")], d);
      if (!libFirst) annotateRows(q, "soundcloud", [sc("sc:9")], d);
      expect(lib.trackById("sc:9")?.songId).toBe("song:sc:9");
      expect(rowsOf("song:sc:9")).toEqual([["youtube:v9", "merged"]]);
      expect(rowsOf("song:v9")).toEqual([]);
      if (libFirst) expect(a[0].songId).toBe("song:sc:9");
    }
  });

  it("a row of a library song carries that song", () => {
    lib.setLibraryForTest({ tracks: [t("v9", { songId: "song:lib" }), t("w", { songId: "song:lib", source: "soundcloud" })], playlists: [] });
    d = { identity: identity(), settings: () => settings };
    expect(annotateRows("song", "youtube", [yt("v9")], d)[0]).toMatchObject(
      { songId: "song:lib", songSources: ["youtube", "soundcloud"] });
    expect(annotateRows("song", "soundcloud", [sc("w")], d)[0]).toMatchObject(
      { songId: "song:lib", songSources: ["youtube", "soundcloud"], songVideoId: "v9" });
  });

  it("search never folds an apart pair, and an apart pair leaves no row", () => {
    store().setApart("youtube:v1", "soundcloud:sc:1", 1);
    const a = annotateRows("song", "youtube", [yt("v1")], d);
    const b = annotateRows("song", "soundcloud", [sc("sc:1")], d);
    expect(a[0].songId).toBe("song:v1");
    expect(b[0].songId).toBe("song:sc:1");
    expect(store().songOfCopy("soundcloud", "sc:1")).toBeUndefined();
    expect(rowsOf("song:v1")).toEqual([]);
    d.identity.played(found(yt("v1")));
    expect(rowsOf("song:v1")).toEqual([["youtube:v1", "merged"]]);
  });

  it("two candidates from one source link neither", () => {
    annotateRows("song", "youtube", [yt("v1"), yt("v2", { duration: 202 })], d);
    expect(annotateRows("song", "soundcloud", [sc("sc:1")], d)[0].songId).toBe("song:sc:1");
    annotateRows("q2", "soundcloud", [sc("sc:5"), sc("sc:6", { duration: 199 })], d);
    expect(annotateRows("q2", "youtube", [yt("v5")], d)[0].songId).toBe("song:v5");
    expect(annotateRows("q3", "youtube", [yt("v7")], d)[0].songId).toBe("song:v7");
    expect(annotateRows("q3", "soundcloud", [sc("sc:7"), sc("sc:8")], d).map((r) => r.songId)).toEqual(["song:sc:7", "song:sc:8"]);
    for (const id of ["sc:1", "sc:7", "sc:8"]) expect(store().songOfCopy("soundcloud", id)).toBeUndefined();
    expect(store().songOfCopy("youtube", "v5")).toBeUndefined();
  });

  it("a likely pair is only offered under Exact only", () => {
    settings = { ...settings, merge: "exact" };
    annotateRows("song", "youtube", [yt("v1")], d);
    expect(annotateRows("song", "soundcloud", [sc("sc:1")], d)[0].songId).toBe("song:sc:1");
    expect(store().songOfCopy("soundcloud", "sc:1")).toBeUndefined();
    lib.setLibraryForTest({ tracks: [t("v2", { artists: ["Artist"] })], playlists: [] });
    d = { identity: identity(), settings: () => settings };
    annotateRows("q2", "youtube", [yt("v2")], d);
    expect(annotateRows("q2", "soundcloud", [sc("sc:2")], d)[0].songId).toBe("song:sc:2");
    expect(store().storedCopy("soundcloud", "sc:2")?.state).toBe("offered");
  });

  it("Off annotates own songs only", () => {
    settings = { ...settings, merge: "off" };
    lib.setLibraryForTest({ tracks: [t("v1", { songId: "song:lib" })], playlists: [] });
    d = { identity: identity(), settings: () => settings };
    const a = annotateRows("song", "youtube", [yt("v1")], d);
    const b = annotateRows("song", "soundcloud", [sc("sc:1")], d);
    expect(a[0]).toMatchObject({ songId: "song:v1", songSources: ["youtube"] });
    expect(b[0]).toMatchObject({ songId: "song:sc:1", songSources: ["soundcloud"] });
    expect(typeof b[0].likelyKey).toBe("string");
    expect(store().copiesOfSong("song:v1")).toEqual([]);
    expect(store().songOfCopy("soundcloud", "sc:1")).toBeUndefined();
  });

  it("a key held by a song with no library track folds no search row into it", () => {
    settings = { merge: "exact", matchBySound: "played", groupInSearch: true };
    const song = d.identity.played({ source: "youtube", copy: { source: "youtube", id: "vvvvvvvvvvv", media: "both" },
      side: { title: "Song", artists: ["Artist"], duration: 200, keys: [] } });
    store().addKey(song, { kind: "isrc", value: "GBAAA0000001", how: "inferred", copy: "youtube:vvvvvvvvvvv" });
    store().setApart("soundcloud:sc1", "youtube:vvvvvvvvvvv", 1);
    const a = annotateRows("song", "youtube", [yt("vvvvvvvvvvv")], d);
    const b = annotateRows("song", "soundcloud", [sc("sc1", { title: "Song (Live at Wembley)", channel: "X", artists: ["Someone Else"],
      duration: 300, isrc: "GBAAA0000001" })], d);
    expect(a[0].songId).toBe(song);
    expect(b[0].songId).toBe("song:sc1");
  });

  it("a row sharing a key with another row, more than 3 s from a library song, is held for its print, and joins by sound once heard", () => {
    lib.setLibraryForTest({ tracks: [t("sc:9", { source: "soundcloud", channel: "Artist", artists: ["Artist"], duration: 200 })], playlists: [] });
    d = { identity: identity(), settings: () => settings };
    const a = annotateRows("song", "soundcloud", [sc("sc:9", { isrc: "GBAAA0000001" })], d);
    const b = annotateRows("song", "youtube", [yt("v9", { duration: 206, isrc: "GBAAA0000001" })], d);
    expect(a[0].songId).toBe("song:sc:9");
    expect(b[0].songId).toBe("song:v9");
    expect(rowsOf("song:sc:9")).toEqual([["youtube:v9", "offered"]]);
    expect(asked).toEqual(["song:sc:9"]);
    d.identity.heard("soundcloud:sc:9", print(1));
    expect(rowsOf("song:sc:9")).toEqual([["youtube:v9", "offered"]]);
    expect(d.identity.heard("youtube:v9", print(1))).toBe("merged");
    expect(rowsOf("song:sc:9")).toEqual([["youtube:v9", "merged"]]);
    expect(annotateRows("song", "youtube", [yt("v9", { duration: 206, isrc: "GBAAA0000001" })], d)[0].songId)
      .toBe("song:sc:9");
  });

  it("two rows with different ISRCs pair only as two rows without keys would", () => {
    const a = annotateRows("song", "soundcloud", [sc("sc:1", { isrc: "GBAAA0000001" })], d);
    const b = annotateRows("song", "youtube", [yt("v1", { duration: 231, isrc: "GBAAA0000002" })], d);
    expect(b[0].songId).toBe("song:v1");
    expect(a[0].songId).toBe("song:sc:1");
    const c = annotateRows("other", "soundcloud", [sc("sc:2", { title: "Other", isrc: "GBAAA0000003" })], d);
    const e = annotateRows("other", "youtube", [yt("v2", { title: "Other", isrc: "GBAAA0000004" })], d);
    expect(e[0].songId).toBe(c[0].songId);
  });

  it("a row whose source's uploaders type its keys carries them as guesses", () => {
    lib.setLibraryForTest({ tracks: [t("sc:9", { source: "soundcloud", channel: "Artist", artists: ["Artist"], duration: 200 })], playlists: [] });
    d = { identity: identity(), settings: () => settings };
    annotateRows("song", "soundcloud", [sc("sc:9", { isrc: "GBAAA0000001" })], d);
    annotateRows("song", "youtube", [yt("v9", { duration: 236, isrc: "GBAAA0000001", keysByUploader: true })], d);
    expect(store().storedCopy("youtube", "v9")?.data.keys).toEqual([{ kind: "isrc", value: "GBAAA0000001", how: "inferred", copy: "youtube:v9" }]);
  });

  it("a row with no artist has no likely key", () => {
    const [r] = annotateRows("song", "soundcloud", [sc("sc:1", { artists: [], channel: "" })], d);
    expect(r.likelyKey).toBe("");
  });
});
