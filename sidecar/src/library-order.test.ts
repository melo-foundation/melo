import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync, writeFileSync } from "fs";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { setEnv } from "./env";
import { saveSettings } from "./settings";
import * as lib from "./library";
import type { LibraryDelta } from "./library";
import type { SortKey } from "./library-db";
import { tempDir } from "./test-temp";

let dir = "";
let got: LibraryDelta[] = [];
const words = ["night", "city", "blue", "rain", "夜光", "été", "o'brien"];
const sent = (i: number) => ({ id: `t${String(i).padStart(10, "0")}`, title: `${words[i % 7]} ${words[(i * 3) % 7]} ${i}`,
  channel: words[(i * 5) % 7], duration: (i * 37) % 11, thumbnail: "" });

beforeEach(() => {
  vi.useFakeTimers();
  dir = tempDir("melo-liborder-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks: [], playlists: [] }));
  got = [];
  lib.onLibraryDelta((d) => got.push(JSON.parse(JSON.stringify(d))));
  lib.closeLibrary(); lib.initLibrary(join(dir, "dl"));
  lib.migrateLibrary();
  for (let i = 0; i < 60; i++) lib.addTrack(sent(i));
  lib.flushDelta(); got = [];
});
afterEach(() => { vi.useRealTimers(); lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("a delta's places in the page's order", () => {
  for (const sort of ["addedAt", "title", "channel", "duration"] as SortKey[])
    for (const asc of [true, false])
      for (const filter of ["", "n", "ni", "night", "夜光", "zzz"])
        it(`${sort} ${asc ? "up" : "down"} ${JSON.stringify(filter)}`, async () => {
          lib.queryLibrary(sort, asc, filter);
          lib.addTrack(sent(100));
          lib.addTrack({ ...sent(7), title: "renamed night zebra" });
          lib.updateTrackMetadata(sent(12).id, { cleanTitle: "aaa first", artist: "zz", source: "manual" });
          await lib.removeTrack(sent(20).id, false);
          lib.flushDelta();
          const d = got[got.length - 1];
          expect(d.order?.view).toBe(`${sort}|${asc ? 1 : 0}|${filter}`);
          const now = lib.queryLibrary(sort, asc, filter);
          const ids = now ? now.split("\n") : [];
          for (const [id, at] of d.order!.at) expect([id, at]).toEqual([id, ids.indexOf(id)]);
          expect(d.tracks.remove).toEqual([sent(20).id]);
        });
});

describe("one row per song", () => {
  const sc = { id: "sc:1", title: "night cloud", channel: "c", duration: 5, thumbnail: "", source: "soundcloud" };
  const yt = "vidAAAAAAAA";
  const matchVideo = () => {
    lib.songStore().putCopy({ songId: "song:sc:1", source: "youtube", id: yt, state: "merged",
      link: { kind: "likely", why: "same title", at: 1 }, data: { title: "night cloud", artists: ["c"] }, used: 1 });
    lib.songsChanged(["song:sc:1"]);
    lib.flushDelta();
  };
  const stored = (id: string) => {
    const d = new DatabaseSync(join(dir, "library.db"));
    try { return JSON.parse((d.prepare("SELECT data FROM tracks WHERE id = ?").get(id) as { data: string }).data); }
    finally { d.close(); }
  };
  const upserted = (id: string) => got[got.length - 1].tracks.upsert.find((t) => t.id === id) as Record<string, unknown> | undefined;
  beforeEach(() => { saveSettings({ merge: "likely" }); });
  afterEach(() => { saveSettings({ merge: "likely" }); });

  it("derived fields are sent, never stored", () => {
    lib.addTrack(sc);
    matchVideo();
    const want = { songVideoId: yt, songSources: ["soundcloud", "youtube"], copyCount: 2 };
    expect(upserted("sc:1")).toMatchObject(want);
    expect(upserted("sc:1")).not.toHaveProperty("songStreams");
    expect(lib.libraryForUi().tracks.find((t) => t.id === "sc:1")).toMatchObject(want);
    expect(lib.libraryForUi().tracks.find((t) => t.id === sent(1).id)).toMatchObject({ songSources: ["youtube"], copyCount: 1 });
    expect(lib.libraryForUi().tracks.find((t) => t.id === sent(1).id)).not.toHaveProperty("songVideoId");
    const row = stored("sc:1");
    for (const k of ["songSources", "songVideoId", "copyCount"]) {
      expect(row).not.toHaveProperty(k);
      expect(lib.trackById("sc:1")).not.toHaveProperty(k);
    }
  });

  it("a track with no picture shows its song's, never stored", () => {
    const asked: string[] = [];
    lib.setSongCover((t) => { asked.push(t.id); return "https://i.ytimg.com/vi/vidAAAAAAAA/hqdefault.jpg"; });
    try {
      lib.addTrack(sc);
      lib.addTrack({ ...sc, id: "sc:2", thumbnail: "https://i1.sndcdn.com/own.jpg" });
      matchVideo();
      expect(upserted("sc:1")).toMatchObject({ songThumbnail: "https://i.ytimg.com/vi/vidAAAAAAAA/hqdefault.jpg" });
      expect(lib.libraryForUi().tracks.find((t) => t.id === "sc:2")).not.toHaveProperty("songThumbnail");
      expect(asked).not.toContain("sc:2");
      expect(stored("sc:1")).not.toHaveProperty("songThumbnail");
      lib.addTrack({ ...sc, songThumbnail: "https://x/y.jpg" } as Parameters<typeof lib.addTrack>[0]);
      expect(lib.trackById("sc:1")).not.toHaveProperty("songThumbnail");
    } finally { lib.setSongCover(null); }
  });

  it("a track added back stores none of the song's fields", () => {
    lib.addTrack({ ...sc, songSources: ["soundcloud", "youtube"], songStreams: ["soundcloud", "youtube", "youtube"],
                   songVideoId: "vidBBBBBBBB", copyCount: 2, songRow: true,
                   playable: true, likelyKey: "song|artist", grouped: true } as Parameters<typeof lib.addTrack>[0]);
    lib.flushDelta();
    for (const k of ["songSources", "songStreams", "songVideoId", "copyCount", "songRow", "playable", "likelyKey", "grouped"]) {
      expect(stored("sc:1")).not.toHaveProperty(k);
      expect(lib.trackById("sc:1")).not.toHaveProperty(k);
    }
    expect(upserted("sc:1")).toMatchObject({ songSources: ["soundcloud"], copyCount: 1 });
    expect(upserted("sc:1")).not.toHaveProperty("songVideoId");
  });

  it("a track's own file is counted by the UI, which checks the disk", () => {
    const [a, b] = [sent(3).id, sent(40).id];
    for (const id of [a, b]) Object.assign(lib.trackById(id)!, { downloaded: true, fileName: `${id}.opus` });
    lib.setSongOf([b], "song:" + a, null);
    lib.flushDelta();
    expect(upserted(a)).toMatchObject({ copyCount: 1 });
    expect(upserted(b)).toMatchObject({ copyCount: 1 });
    expect(upserted(a)).toMatchObject({ songSources: ["youtube"], songStreams: ["youtube", "youtube"] });
    saveSettings({ merge: "off" });
    expect(lib.libraryForUi().tracks.find((t) => t.id === a)).toMatchObject({ copyCount: 0 });
  });

  it("a song with another track's file says so; the file's own track does not", () => {
    lib.addTrack(sc);
    const b = sent(40).id;
    Object.assign(lib.trackById(b)!, { downloaded: true, fileName: `${b}.opus` });
    lib.setSongOf([b], "song:sc:1", null);
    lib.flushDelta();
    expect(upserted("sc:1")).toMatchObject({ songFile: true });
    expect(upserted(b) ?? {}).not.toHaveProperty("songFile");
    expect(stored("sc:1")).not.toHaveProperty("songFile");
    saveSettings({ merge: "off" });
    expect(lib.libraryForUi().tracks.find((t) => t.id === "sc:1")).not.toHaveProperty("songFile");
  });

  it("a file stored from a matched copy counts once with it", () => {
    lib.addTrack(sc);
    matchVideo();
    Object.assign(lib.trackById("sc:1")!, { downloaded: true, fileName: "sc_1.opus", fileFrom: `youtube:${yt}` });
    lib.songsChanged(["song:sc:1"]);
    lib.flushDelta();
    expect(lib.libraryForUi().tracks.find((t) => t.id === "sc:1")).toMatchObject({ songSources: ["soundcloud", "youtube"], copyCount: 1 });
  });

  it("Off sends each track's own copies only", () => {
    lib.addTrack(sc);
    matchVideo();
    saveSettings({ merge: "off" });
    const t = lib.libraryForUi().tracks.find((x) => x.id === "sc:1")!;
    expect(t).toMatchObject({ songSources: ["soundcloud"], copyCount: 1 });
    expect(t).not.toHaveProperty("songVideoId");
  });

  it("a song's later track has no row of its own, and takes the row when the first goes", () => {
    lib.queryLibrary("addedAt", false, "");
    const [a, b] = [sent(3).id, sent(40).id];
    lib.setSongOf([b], "song:" + a, { kind: "likely", why: "same title", at: 1 });
    lib.flushDelta();
    let d = got[got.length - 1];
    let ids = lib.queryLibrary("addedAt", false, "").split("\n");
    expect(ids).toContain(a);
    expect(ids).not.toContain(b);
    for (const [id, at] of d.order!.at) expect([id, at]).toEqual([id, ids.indexOf(id)]);
    expect(upserted(a)).toMatchObject({ songSources: ["youtube"], copyCount: 2 });
    lib.removeTrack(a, false);
    lib.flushDelta();
    d = got[got.length - 1];
    ids = lib.queryLibrary("addedAt", false, "").split("\n");
    expect(d.tracks.remove).toEqual([a]);
    expect(d.order!.at).toEqual([[b, ids.indexOf(b)]]);
    expect(ids.indexOf(b)).toBeGreaterThanOrEqual(0);
    expect(upserted(b)).toMatchObject({ copyCount: 1 });
  });

  it("removing a song row takes its tracks and nothing else", async () => {
    const [a, b, c] = [sent(3).id, sent(40).id, sent(41).id];
    lib.createPlaylist("P", a);
    const pid = lib.getLibrary().playlists[0].playlistId;
    for (const id of [b, c, a]) lib.addTrackToPlaylist(pid, sent(Number(id.slice(1))));
    lib.setSongOf([b], "song:" + a, null);
    expect(await lib.removeSong(b, false)).toBe(true);
    const left = lib.getLibrary().tracks.map((t) => t.id);
    expect(left).not.toContain(a);
    expect(left).not.toContain(b);
    expect(left).toContain(c);
    expect(left.length).toBe(58);
    expect(lib.getLibrary().playlists[0].trackIds).toEqual([c]);
  });

  it("Off removes the row's track alone", () => {
    const [a, b] = [sent(3).id, sent(40).id];
    lib.setSongOf([b], "song:" + a, null);
    saveSettings({ merge: "off" });
    lib.removeSong(b, false);
    expect(lib.trackById(a)).toBeDefined();
    expect(lib.trackById(b)).toBeUndefined();
  });
});
