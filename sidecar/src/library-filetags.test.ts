import { describe, expect, it, beforeEach, vi } from "vitest";
import { mkdirSync, writeFileSync, existsSync } from "fs";
import { join } from "path";

const ffArgs: string[][] = [];
vi.mock("./file-tags", async (orig) => {
  const real = await orig<typeof import("./file-tags")>();
  return { ...real,
    writeFileTags: vi.fn(async (file: string, _tags: any, _cover?: string) => {
      const out = file.replace(/\.webm$/, ".opus");
      writeFileSync(out, "tagged");
      return out;
    }),
    writeEditedTags: vi.fn(async () => "written"),
    readFileTags: vi.fn(async () => ({ title: "Song", artist: "Band", album: "LP", year: 2001, duration: 187,
                                      albumArtist: "The Band", track: 4, disc: 1,
                                      cover: { img: Buffer.from([0xff, 0xd8, 0xff, 0]), ext: "jpg" } })),
  };
});

import { setEnv } from "./env";
import { initLibrary, addTrack, getLibrary, tagFile, updateTrackMetadata, importLocalFiles, readImportedTags, queryLibrary, libraryForUi,
         applyNames, songStore, __setNamesSettingsForTest, retagFiles, whenRetagged, type RetagState } from "./library";
import type { NameEntry } from "./settings";
import { readFileTags } from "./file-tags";
import { writeFileTags, writeEditedTags } from "./file-tags";
import { tempDir } from "./test-temp";

const ID = "F5V5fxKVLXo";
let dir: string;
beforeEach(() => {
  ffArgs.length = 0;
  vi.mocked(writeFileTags).mockClear();
  vi.mocked(writeEditedTags).mockClear();
  dir = tempDir("melo-ft-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
  initLibrary(join(dir, "dl"));
});

describe("tags inside downloads", () => {
  it("writes the track's tags and cover into its file, which becomes .opus", async () => {
    addTrack({ id: ID, title: "raw title", channel: "chan", duration: 200, thumbnail: "" });
    const t = getLibrary().tracks[0];
    writeFileSync(join(dir, "dl", `${ID}.webm`), "x");
    mkdirSync(join(dir, "dl", "albumart"), { recursive: true });
    writeFileSync(join(dir, "dl", "albumart", `${ID}.jpg`), "img");
    Object.assign(t, { downloaded: true, fileName: `${ID}.webm`,
      metadata: { artist: "Rick Astley", cleanTitle: "Never Gonna Give You Up", album: "Whenever You Need Somebody", year: 1987, albumArtFile: `${ID}.jpg` } });
    expect(await tagFile(ID)).toBe(true);
    const [file, tags, cover] = vi.mocked(writeFileTags).mock.calls[0];
    expect(file).toBe(join(dir, "dl", `${ID}.webm`));
    expect(tags).toEqual({ title: "Never Gonna Give You Up", artist: "Rick Astley", album: "Whenever You Need Somebody", year: 1987, genre: undefined });
    expect(cover).toBe(join(dir, "dl", "albumart", `${ID}.jpg`));
    expect(getLibrary().tracks[0].fileName).toBe(`${ID}.opus`);
  });

  it("follows a tag change once it settles", async () => {
    vi.useFakeTimers();
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
    writeFileSync(join(dir, "dl", `${ID}.webm`), "x");
    Object.assign(getLibrary().tracks[0], { downloaded: true, fileName: `${ID}.webm` });
    updateTrackMetadata(ID, { artist: "A", cleanTitle: "One", source: "manual" });
    updateTrackMetadata(ID, { artist: "A", cleanTitle: "Two", source: "manual" });
    await vi.advanceTimersByTimeAsync(1500);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 20));
    expect(vi.mocked(writeFileTags).mock.calls.map((c) => c[1].title)).toEqual(["Two"]);
  });

  it("never writes melo's tags into an imported file or one the person chose", async () => {
    const src = join(dir, "song.mp3"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    expect(await tagFile(imp.id)).toBe(false);
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
    Object.assign(getLibrary().tracks.find((t) => t.id === ID)!, { downloaded: true, fileName: `${ID}.webm`, ownFile: true });
    expect(await tagFile(ID)).toBe(false);
    expect(writeFileTags).not.toHaveBeenCalled();
    expect(writeEditedTags).not.toHaveBeenCalled();
  });
});

describe("names inside downloads", () => {
  const ORIGINAL = "\u3044\u307e\u3059\u3050\u8f2a\u5efb";
  let list: NameEntry[];
  const titles = () => vi.mocked(writeFileTags).mock.calls.map((c) => c[1].title);
  beforeEach(() => {
    list = ["original", "app", "latin"];
    __setNamesSettingsForTest(() => ({ list, appLang: "en" }));
    addTrack({ id: ID, title: `${ORIGINAL}（Retry Now）`, channel: "NAKISO", duration: 200, thumbnail: "" });
    writeFileSync(join(dir, "dl", `${ID}.webm`), "x");
    Object.assign(getLibrary().tracks[0], { downloaded: true, fileName: `${ID}.webm` });
    updateTrackMetadata(ID, { source: "ytmusic", cleanTitle: ORIGINAL, artist: "NAKISO" });
    songStore().putNames(`song:${ID}`, [
      { field: "title", value: ORIGINAL, lang: "ja", origin: "ytm", role: "original", copy: "", at: 1 },
      { field: "title", value: "Retry Now", lang: "en", origin: "ytm", role: "", copy: "", at: 1 },
    ]);
  });

  it("a file carries the original title, written once however often the Names order changes", async () => {
    expect(await tagFile(ID)).toBe(true);
    for (let i = 0; i < 4; i++) {
      list = i % 2 ? ["original", "app", "latin"] : ["app", "original", "latin"];
      applyNames();
      expect(await tagFile(ID)).toBe(false);
    }
    expect(getLibrary().tracks[0].metadata?.cleanTitle).toBe(ORIGINAL);
    expect(titles()).toEqual([ORIGINAL]);
    __setNamesSettingsForTest(null);
  });

  it("Tag files with shown names keeps them through Names order changes; original names take the file back", async () => {
    await tagFile(ID);
    list = ["app", "original", "latin"];
    applyNames();
    const seen: RetagState[] = [];
    expect(retagFiles("shown", undefined, (st) => seen.push(st))).toBe(true);
    await whenRetagged();
    expect(seen.at(-1)).toMatchObject({ running: false, done: 1, total: 1, written: 1 });
    retagFiles("shown", [ID], (st) => seen.push(st)); await whenRetagged();
    expect(seen.at(-1)).toMatchObject({ written: 0 });
    list = ["original", "app", "latin"];
    applyNames();
    expect(await tagFile(ID)).toBe(false);
    retagFiles("original", [ID], (st) => seen.push(st)); await whenRetagged();
    expect(seen.at(-1)).toMatchObject({ written: 1 });
    retagFiles("original", [ID], (st) => seen.push(st)); await whenRetagged();
    expect(seen.at(-1)).toMatchObject({ written: 0 });
    expect(titles()).toEqual([ORIGINAL, "Retry Now", ORIGINAL]);
    __setNamesSettingsForTest(null);
  });
});

describe("hand edits inside imported files", () => {
  const imported = async (name: string) => {
    const src = join(dir, name); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    await readImportedTags(imp.id);
    return imp;
  };

  it("writes only the fields edited by hand, each edit adding to the last", async () => {
    const imp = await imported("song.flac");
    updateTrackMetadata(imp.id, { album: "Mine", source: "manual" });
    expect(await tagFile(imp.id)).toBe(true);
    updateTrackMetadata(imp.id, { cleanTitle: "New Title", genre: null, source: "manual" });
    expect(await tagFile(imp.id)).toBe(true);
    const file = join(dir, "dl", imp.fileName!);
    expect(vi.mocked(writeEditedTags).mock.calls).toEqual([[file, { album: "Mine" }],
                                                          [file, { album: "Mine", title: "New Title", genre: null }]]);
    expect(writeFileTags).not.toHaveBeenCalled();
  });

  it("writes a hand edit into a file the person chose for a track", async () => {
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
    writeFileSync(join(dir, "dl", `${ID}.m4a`), "x");
    Object.assign(getLibrary().tracks.find((t) => t.id === ID)!, { downloaded: true, fileName: `${ID}.m4a`, ownFile: true });
    updateTrackMetadata(ID, { artist: "Me", source: "manual" });
    expect(await tagFile(ID)).toBe(true);
    expect(vi.mocked(writeEditedTags).mock.calls).toEqual([[join(dir, "dl", `${ID}.m4a`), { artist: "Me" }]]);
  });

  it("an automatic lookup never writes into an imported file", async () => {
    const src = join(dir, "bare.opus"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    updateTrackMetadata(imp.id, { artist: "Looked Up", album: "Found", source: "deezer" });
    expect(await tagFile(imp.id)).toBe(false);
    updateTrackMetadata(imp.id, { year: 1999, source: "manual" });
    expect(await tagFile(imp.id)).toBe(true);
    expect(vi.mocked(writeEditedTags).mock.calls.map((c) => c[1])).toEqual([{ year: 1999 }]);
  });

  it("a format melo cannot write is left alone, said once in the log", async () => {
    const imp = await imported("song.wav");
    updateTrackMetadata(imp.id, { album: "Mine", source: "manual" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await tagFile(imp.id)).toBe(false);
      expect(log.mock.calls.filter((c) => String(c[0]).startsWith("[tags]"))).toEqual([[`[tags] ${imp.fileName}: no tag writer for .wav; left as it was`]]);
    } finally { log.mockRestore(); }
    expect(writeEditedTags).not.toHaveBeenCalled();
  });
});

describe("tags of imported files", () => {
  it("reads the file's own tags, length and cover as the track's", async () => {
    const src = join(dir, "song.flac"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    expect(await readImportedTags(imp.id)).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === imp.id)!;
    expect(t.duration).toBe(187);
    expect(t.metadata).toEqual({ source: "file", artist: "Band", cleanTitle: "Song", album: "LP", year: 2001, albumArtFile: `file-${imp.id}.jpg`,
                                 albumArtist: "The Band", trackNumber: 4, discNumber: 1 });
    expect(existsSync(join(dir, "dl", "albumart", `file-${imp.id}.jpg`))).toBe(true);
  });

  it("tags that land after the editor opened survive its Save", async () => {
    const src = join(dir, "late.flac"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    updateTrackMetadata(imp.id, { cleanTitle: "My Title", source: "manual" });
    expect(await readImportedTags(imp.id)).toBe(true);
    expect(getLibrary().tracks.find((x) => x.id === imp.id)!.metadata).toEqual({
      source: "manual", cleanTitle: "My Title", artist: "Band", album: "LP", year: 2001, albumArtFile: `file-${imp.id}.jpg`,
      albumArtist: "The Band", trackNumber: 4, discNumber: 1 });
  });

  it("a Save after the tags landed keeps them", async () => {
    const src = join(dir, "early.flac"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    expect(await readImportedTags(imp.id)).toBe(true);
    updateTrackMetadata(imp.id, { cleanTitle: "My Title", source: "manual" });
    expect(getLibrary().tracks.find((x) => x.id === imp.id)!.metadata).toMatchObject({
      source: "manual", cleanTitle: "My Title", artist: "Band", album: "LP", trackNumber: 4 });
  });

  it("sort tags are search names", async () => {
    const YORU = "\u591c\u306b\u99c6\u3051\u308b";
    vi.mocked(readFileTags).mockResolvedValueOnce({ title: YORU, artist: "YOASOBI",
      sort: { title: "\u3088\u308b\u306b\u304b\u3051\u308b", artist: "Yoasobi" } } as any);
    const src = join(dir, "yoru.flac"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    expect(await readImportedTags(imp.id)).toBe(true);
    expect(queryLibrary("addedAt", true, "\u3088\u308b\u306b")).toBe(imp.id);
    expect(libraryForUi().tracks.find((x) => x.id === imp.id)?.shownTitle).toBe(YORU);
  });
});
