import { describe, expect, it, beforeEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// ffmpeg as scripted: writing copies nothing and creates the output; reading answers these tags
const ffArgs: string[][] = [];
vi.mock("./file-tags", async (orig) => {
  const real = await orig<typeof import("./file-tags")>();
  return { ...real,
    writeFileTags: vi.fn(async (file: string, _tags: any, _cover?: string) => {
      const out = file.replace(/\.webm$/, ".opus");
      writeFileSync(out, "tagged");
      return out;
    }),
    readFileTags: vi.fn(async () => ({ title: "Song", artist: "Band", album: "LP", year: 2001, duration: 187,
                                      cover: { img: Buffer.from([0xff, 0xd8, 0xff, 0]), ext: "jpg" } })),
  };
});

import { setEnv } from "./env";
import { initLibrary, addTrack, getLibrary, tagFile, updateTrackMetadata, importLocalFiles, readImportedTags } from "./library";
import { writeFileTags } from "./file-tags";

const ID = "F5V5fxKVLXo";
let dir: string;
beforeEach(() => {
  ffArgs.length = 0;
  vi.mocked(writeFileTags).mockClear();
  dir = mkdtempSync(join(tmpdir(), "melo-ft-"));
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

  it("never writes into an imported file or one the person chose", async () => {
    const src = join(dir, "song.mp3"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    expect(await tagFile(imp.id)).toBe(false);
    addTrack({ id: ID, title: "t", channel: "c", duration: 200, thumbnail: "" });
    Object.assign(getLibrary().tracks.find((t) => t.id === ID)!, { downloaded: true, fileName: `${ID}.webm`, ownFile: true });
    expect(await tagFile(ID)).toBe(false);
    expect(writeFileTags).not.toHaveBeenCalled();
  });
});

describe("tags of imported files", () => {
  it("reads the file's own tags, length and cover as the track's", async () => {
    const src = join(dir, "song.flac"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    expect(await readImportedTags(imp.id)).toBe(true);
    const t = getLibrary().tracks.find((x) => x.id === imp.id)!;
    expect(t.duration).toBe(187);
    expect(t.metadata).toEqual({ source: "file", artist: "Band", cleanTitle: "Song", album: "LP", year: 2001, albumArtFile: `file-${imp.id}.jpg` });
    expect(existsSync(join(dir, "dl", "albumart", `file-${imp.id}.jpg`))).toBe(true);
  });

  it("tags that land after the editor opened survive its Save", async () => {
    const src = join(dir, "late.flac"); writeFileSync(src, "x");
    const [imp] = importLocalFiles([src]);
    // the editor opened on the bare import and saved a title before the file's tags were read
    updateTrackMetadata(imp.id, { cleanTitle: "My Title", source: "manual" });
    expect(await readImportedTags(imp.id)).toBe(true);
    expect(getLibrary().tracks.find((x) => x.id === imp.id)!.metadata).toEqual({
      source: "manual", cleanTitle: "My Title", artist: "Band", album: "LP", year: 2001, albumArtFile: `file-${imp.id}.jpg` });
  });
});
