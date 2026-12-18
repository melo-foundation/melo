import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync, writeFileSync } from "fs";
import { join } from "path";

vi.mock("./file-tags", async (orig) => ({
  ...(await orig<typeof import("./file-tags")>()),
  writeFileTags: vi.fn(async (file: string) => { const out = file.replace(/\.webm$/, ".opus"); writeFileSync(out, "t"); return out; }),
  readFileTags: vi.fn(async () => ({ title: "Song", artist: "Band", album: "LP", year: 2001, duration: 187 })),
}));

import { setEnv } from "./env";
import * as lib from "./library";
import type { LibraryDelta } from "./library";
import { tempDir } from "./test-temp";

let dir = "";
let got: LibraryDelta[] = [];
const sent = (id: string) => ({ id, title: "T " + id, channel: "C", duration: 60, thumbnail: "" });
const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };
const row = (id: string) => lib.getLibrary().tracks.find((t) => t.id === id)!;
const upserts = () => { lib.flushDelta(); return got.flatMap((d) => d.tracks.upsert); };
const names = { original: { artist: "きくお", cleanTitle: "愛して", album: "きくおミク3" },
                app: { artist: "KIKUO", cleanTitle: "Love me", album: "Kikuo Miku 3" } };

beforeEach(() => {
  dir = tempDir("melo-libtag-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  lib.onLibraryDelta((d) => got.push(JSON.parse(JSON.stringify(d))));
  open();
  lib.addTrack(sent("aaaaaaaaaaa"));
  lib.addTrack(sent("bbbbbbbbbbb"));
  lib.flushDelta();
  got = [];
});
afterEach(() => { lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("tagging writes in the database store", () => {
  it("a review entry goes out as a delta and stays after a reopen; settling it does too", () => {
    lib.setTrackReview("aaaaaaaaaaa", { artist: "X", cleanTitle: "Y", source: "deezer", confidence: 0.6 }, 5);
    expect(upserts()).toEqual([expect.objectContaining({ id: "aaaaaaaaaaa", review: { at: 5, result: expect.objectContaining({ artist: "X" }) } })]);
    open();
    expect(row("aaaaaaaaaaa").review?.result.artist).toBe("X");
    expect(lib.reviewList().map((t) => t.id)).toEqual(["aaaaaaaaaaa"]);
    got = [];
    lib.setTrackReview("aaaaaaaaaaa", null);
    expect(upserts()[0].review).toBeUndefined();
    open();
    expect(row("aaaaaaaaaaa").review).toBeUndefined();
  });

  it("the inputs a tag came from and both names are kept", () => {
    lib.updateTrackMetadata("aaaaaaaaaaa", { artist: "きくお", cleanTitle: "愛して", album: "きくおミク3", source: "ytmusic",
                                             confidence: 1, tagInput: "0123456789abcdef", names });
    expect(upserts()[0].metadata).toMatchObject({ tagInput: "0123456789abcdef", names });
    open();
    expect(row("aaaaaaaaaaa").metadata).toMatchObject({ tagInput: "0123456789abcdef", names });
  });

  it("switching the names sends every changed row in one delta and keeps them", () => {
    for (const id of ["aaaaaaaaaaa", "bbbbbbbbbbb"])
      lib.updateTrackMetadata(id, { artist: "きくお", cleanTitle: "愛して", album: "きくおミク3", source: "ytmusic", names });
    lib.flushDelta();
    got = [];
    lib.__setNamesSettingsForTest(() => ({ list: ["app", "original", "latin"], appLang: "en" }));
    expect(lib.applyNames()).toBe(2);
    lib.__setNamesSettingsForTest(null);
    lib.flushDelta();
    expect(got).toHaveLength(1);
    expect(got[0].tracks.upsert.map((t) => t.metadata?.artist)).toEqual(["KIKUO", "KIKUO"]);
    open();
    expect(row("bbbbbbbbbbb").metadata?.album).toBe("Kikuo Miku 3");
  });

  it("a download renamed to .opus by its tags is saved under the new name", async () => {
    writeFileSync(join(dir, "dl", "aaaaaaaaaaa.webm"), "x");
    Object.assign(row("aaaaaaaaaaa"), { downloaded: true, fileName: "aaaaaaaaaaa.webm" });
    expect(await lib.tagFile("aaaaaaaaaaa")).toBe(true);
    expect(upserts().at(-1)).toMatchObject({ id: "aaaaaaaaaaa", fileName: "aaaaaaaaaaa.opus" });
    open();
    expect(row("aaaaaaaaaaa").fileName).toBe("aaaaaaaaaaa.opus");
  });

  it("an imported file's own tags are saved with its row", async () => {
    const src = join(dir, "song.flac"); writeFileSync(src, "x");
    const [imp] = lib.importLocalFiles([src]);
    got = [];
    expect(await lib.readImportedTags(imp.id)).toBe(true);
    expect(upserts()).toEqual([expect.objectContaining({ id: imp.id, duration: 187, metadata: expect.objectContaining({ source: "file", artist: "Band" }) })]);
    open();
    expect(row(imp.id).metadata).toMatchObject({ source: "file", cleanTitle: "Song", album: "LP" });
  });
});

describe("a tag write is a patch", () => {
  it("keeps the fields it does not name, and drops one it names as null", () => {
    lib.updateTrackMetadata("aaaaaaaaaaa", { artist: "Band", cleanTitle: "Song", album: "LP", year: 2001, albumArtFile: "a.jpg",
                                             trackNumber: 3, source: "musicbrainz" });
    lib.updateTrackMetadata("aaaaaaaaaaa", { cleanTitle: "Song (Edit)" });
    expect(row("aaaaaaaaaaa").metadata).toEqual({ artist: "Band", cleanTitle: "Song (Edit)", album: "LP", year: 2001,
                                                  albumArtFile: "a.jpg", trackNumber: 3, source: "musicbrainz" });
    lib.updateTrackMetadata("aaaaaaaaaaa", { year: null });
    open();
    expect(row("aaaaaaaaaaa").metadata).not.toHaveProperty("year");
    expect(row("aaaaaaaaaaa").metadata?.album).toBe("LP");
    lib.updateTrackMetadata("aaaaaaaaaaa", null);
    expect(row("aaaaaaaaaaa").metadata).toBeUndefined();
  });
});
