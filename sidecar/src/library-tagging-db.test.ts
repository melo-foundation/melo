import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

// What tagging writes goes through the database store: each write sends its rows as a delta and survives a reopen.
vi.mock("./file-tags", async (orig) => ({
  ...(await orig<typeof import("./file-tags")>()),
  writeFileTags: vi.fn(async (file: string) => { const out = file.replace(/\.webm$/, ".opus"); writeFileSync(out, "t"); return out; }),
  readFileTags: vi.fn(async () => ({ title: "Song", artist: "Band", album: "LP", year: 2001, duration: 187 })),
}));

import { setEnv } from "./env";
import * as lib from "./library";
import { enrichTrack } from "./tagging";
import type { LibraryDelta } from "./library";

let dir = "";
let got: LibraryDelta[] = [];
const sent = (id: string) => ({ id, title: "T " + id, channel: "C", duration: 60, thumbnail: "" });
const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };
const row = (id: string) => lib.getLibrary().tracks.find((t) => t.id === id)!;
const upserts = () => { lib.flushDelta(); return got.flatMap((d) => d.tracks.upsert); };
const names = { original: { artist: "きくお", cleanTitle: "愛して", album: "きくおミク3" },
                app: { artist: "KIKUO", cleanTitle: "Love me", album: "Kikuo Miku 3" } };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "melo-libtag-"));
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
    expect(lib.applyNameScript("app")).toBe(2);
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

describe("auto-tag over stored tags", () => {
  const realFetch = globalThis.fetch;
  const S = { lastfmApiKey: "", tagYoutubeMusic: false, tagLastfm: false, tagMusicBrainz: false, tagDeezer: true };
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    lib.addTrack({ id: "ccccccccccc", title: "Nirvana - Smells Like Teen Spirit", channel: "My Music Harbourage", duration: 301, thumbnail: "" });
  });

  it("a Save during a pending lookup survives its answer", async () => {
    let answer!: () => void;
    const answered = new Promise<void>((r) => { answer = r; });
    globalThis.fetch = (async (u: any) => {
      if (!String(u).includes("deezer.com/search")) return new Response("img", { status: 200 });
      await answered;
      return new Response(JSON.stringify({ data: [{ title: "Smells Like Teen Spirit", artist: { name: "Nirvana" }, duration: 301,
                                                     album: { title: "Nevermind", cover_xl: "https://x/n.jpg" } }] }), { status: 200 });
    }) as any;
    const run = enrichTrack(row("ccccccccccc"), "api", S);
    await new Promise((r) => setTimeout(r, 50));
    lib.updateTrackMetadata("ccccccccccc", { source: "manual", cleanTitle: "Teen Spirit", artist: "Nirvana" });
    answer();
    await run;
    expect(row("ccccccccccc").metadata).toEqual({ source: "manual", cleanTitle: "Teen Spirit", artist: "Nirvana" });
  });

  it("a miss after a hit keeps album, year and art", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ data: [] }), { status: 200 })) as any;
    lib.updateTrackMetadata("ccccccccccc", { artist: "Nirvana", cleanTitle: "Smells Like Teen Spirit", album: "Nevermind", year: 1991,
                                             albumArt: "https://x/nevermind.jpg", albumArtFile: "ccccccccccc.jpg",
                                             source: "musicbrainz", confidence: 0.95, tagInput: "an older chain" });
    expect(await enrichTrack(row("ccccccccccc"), "api", S)).toBe(false);
    expect(row("ccccccccccc").metadata).toMatchObject({ album: "Nevermind", year: 1991, albumArtFile: "ccccccccccc.jpg",
                                                        source: "musicbrainz", tagInput: expect.not.stringMatching("an older chain") });
  });
});
