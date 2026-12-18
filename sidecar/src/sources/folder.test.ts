import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync, writeFileSync, existsSync, symlinkSync, readFileSync, readdirSync, utimesSync } from "fs";
import { join, win32 } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { baseOf, folderIndex, folderSource, trackOf } from "./folder";
import { tempDir } from "../test-temp";

let root: string, music: string, data: string;
let reads: string[];
beforeEach(() => {
  root = tempDir("melo-folder-");
  music = join(root, "Music");
  data = join(root, "data");
  mkdirSync(join(music, "Adele", "25"), { recursive: true });
  writeFileSync(join(music, "Adele", "25", "01 Hello.flac"), "a");
  writeFileSync(join(music, "Adele", "25", "cover.jpg"), "x");
  writeFileSync(join(music, "loose.mp3"), "b");
  reads = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const coverOf = (f: string) => ({ img: Buffer.from(`pic ${f} ${existsSync(f) ? readFileSync(f).length : 0}`), ext: "jpg" });
const readTags = async (f: string) => {
  reads.push(f);
  return f.endsWith("Hello.flac")
    ? { title: "Hello", artist: "Adele", album: "25", duration: 295, isrc: "GBBKS1500214", mbid: "0b7b9f5d-3a1e-4f1c-9c5e-1f2e3d4c5b6a",
        cover: coverOf(f) } : {};
};
const make = () => folderSource({ dataDir: () => data, readTags, watch: false });
const one = (path: string) => ({ folders: [{ key: "", path }] });

describe("a music folder", () => {
  it("asks for a folder, and refuses one that is not there", async () => {
    const f = make();
    await expect(f.check!({})).rejects.toThrow("Choose a folder.");
    await expect(f.check!({ folders: [] })).rejects.toThrow("Choose a folder.");
    await expect(f.check!(one(join(root, "nope")))).rejects.toThrow(`No folder at ${join(root, "nope")}.`);
  });

  it("indexes its audio files in place, by their tags or their names", async () => {
    const f = make();
    expect(await f.check!(one(music))).toMatchObject({ ok: true, account: "2 songs" });
    const all = (await f.search!("", one(music), {}) as any).tracks;
    expect(all.map((t: any) => [t.id, t.title, t.channel])).toEqual([
      ["folder:Adele/25/01 Hello.flac", "Hello", "Adele"], ["folder:loose.mp3", "loose", ""]]);
    expect(existsSync(join(data, "index.json"))).toBe(true);
  });

  it("a row names its artist, ISRC and MusicBrainz id", async () => {
    const f = make();
    await f.check!(one(music));
    const [hello, loose] = ((await f.search!("", one(music), {})) as any).tracks;
    expect(hello).toMatchObject({ artists: ["Adele"], isrc: "GBBKS1500214", mbid: "0b7b9f5d-3a1e-4f1c-9c5e-1f2e3d4c5b6a" });
    expect(loose.artists).toEqual([]);
    expect(loose.isrc).toBeUndefined();
  });

  it("searches title, artist and album", async () => {
    const f = make();
    await f.check!(one(music));
    const hit = async (q: string) => ((await f.search!(q, one(music), {})) as any).tracks.map((t: any) => t.id);
    expect(await hit("adele")).toEqual(["folder:Adele/25/01 Hello.flac"]);
    expect(await hit("25")).toEqual(["folder:Adele/25/01 Hello.flac"]);
    expect(await hit("LOOSE")).toEqual(["folder:loose.mp3"]);
  });

  it("reads a file again only when it changed", async () => {
    const f = make();
    await f.check!(one(music));
    const first = reads.length;
    const g = make();
    await g.check!(one(music));
    expect(reads.length).toBe(first);
    writeFileSync(join(music, "new.ogg"), "c");
    await g.check!(one(music));
    expect(reads.slice(first).map((r) => r.endsWith("new.ogg"))).toEqual([true]);
  });

  it("streams a file from the folder", async () => {
    const f = make();
    await f.check!(one(music));
    expect(await f.resolveStream!("folder:loose.mp3", one(music))).toEqual({ url: pathToFileURL(join(music, "loose.mp3")).href });
    expect(f.roots!(one(music))).toEqual([music]);
    expect(f.pictures!(one(music))).toEqual([join(data, "covers"), music]);
  });

  it("its ids are its own: another source over the same files gives other ids", async () => {
    const a = make();
    await a.check!(one(music));
    const ids = ((await a.search!("hello", one(music), {})) as any).tracks.map((t: any) => t.id);
    expect(ids).toEqual(["folder:Adele/25/01 Hello.flac"]);
    const b = folderIndex({ dataDir: () => join(root, "data-b"), readTags, watch: false }, "Network share", "share");
    const roots = [{ key: "", path: music, base: music }];
    await b.check(roots);
    const shared = (await b.search("hello", roots)).map((x) => trackOf(x, "share").id);
    expect(shared).toEqual(["share:Adele/25/01 Hello.flac"]);
    expect(await b.resolve("share:Adele/25/01 Hello.flac", roots)).toBe(join(music, "Adele", "25", "01 Hello.flac"));
    expect(await a.resolveStream!("loose.mp3", one(music))).toEqual({ url: pathToFileURL(join(music, "loose.mp3")).href });
  });

  it("a stream states the file's quality, loudness and length, read once with its tags", async () => {
    const probed: string[] = [];
    const probe = async (file: string) => {
      probed.push(file);
      return file.endsWith("Hello.flac")
        ? { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, channels: 2, loudness: -16, estimated: false } : undefined;
    };
    const f = folderSource({ dataDir: () => data, readTags, probe, watch: false });
    await f.check!(one(music));
    expect(await f.resolveStream!("folder:Adele/25/01 Hello.flac", one(music))).toEqual({
      url: pathToFileURL(join(music, "Adele", "25", "01 Hello.flac")).href, duration: 295,
      quality: { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, channels: 2, loudness: -16, estimated: false } });
    expect((await f.resolveStream!("folder:loose.mp3", one(music)) as any).quality).toBeUndefined();
    const g = folderSource({ dataDir: () => data, readTags, probe, watch: false });
    await g.check!(one(music));
    expect(probed.length).toBe(2);
  });

  it("a row shows the file's embedded cover, kept once and replaced or dropped with the file", async () => {
    const hello = join(music, "Adele", "25", "01 Hello.flac");
    const rows = async (f: ReturnType<typeof make>) => ((await f.search!("", one(music), {})) as any).tracks;
    const f = make();
    await f.check!(one(music));
    const [row, loose] = await rows(f);
    expect(row.thumbnail.startsWith("file://")).toBe(true);
    const pic = fileURLToPath(row.thumbnail);
    expect(pic.startsWith(data)).toBe(true);
    expect(readFileSync(pic, "utf8")).toBe(`pic ${hello} 1`);
    expect(loose.thumbnail).toBe("");
    const g = make();
    await g.check!(one(music));
    expect(reads.filter((r) => r === hello).length).toBe(1);
    expect((await rows(g))[0].thumbnail).toBe(row.thumbnail);
    writeFileSync(hello, "aa");
    utimesSync(hello, new Date(), new Date(Date.now() + 5000));
    await g.check!(one(music));
    expect((await rows(g))[0].thumbnail).toBe(row.thumbnail);
    expect(readFileSync(pic, "utf8")).toBe(`pic ${hello} 2`);
    rmSync(hello);
    await g.check!(one(music));
    expect(existsSync(pic)).toBe(false);
  });

  it("a file with no cover of its own shows its folder's cover image", async () => {
    mkdirSync(join(music, "B"));
    writeFileSync(join(music, "B", "a.mp3"), "b");
    writeFileSync(join(music, "B", "Folder.JPG"), "f");
    const f = make();
    await f.check!(one(music));
    const rows = ((await f.search!("", one(music), {})) as any).tracks;
    const thumb = (id: string) => rows.find((t: any) => t.id === id).thumbnail;
    expect(thumb("folder:B/a.mp3")).toBe(pathToFileURL(join(music, "B", "Folder.JPG")).href);
    expect(fileURLToPath(thumb("folder:Adele/25/01 Hello.flac")).startsWith(data)).toBe(true);
    expect(thumb("folder:loose.mp3")).toBe("");
    writeFileSync(join(music, "cover.png"), "c");
    await f.check!(one(music));
    const again = ((await f.search!("loose", one(music), {})) as any).tracks;
    expect(again[0].thumbnail).toBe(pathToFileURL(join(music, "cover.png")).href);
  });

  it("follows no link out of the folder", async () => {
    symlinkSync(root, join(music, "up"));
    const f = make();
    expect(await f.check!(one(music))).toMatchObject({ ok: true, account: "2 songs" });
  });
});

describe("a music folder of several folders", () => {
  let other: string;
  beforeEach(() => {
    other = join(root, "Other");
    mkdirSync(other);
    writeFileSync(join(other, "solo.opus"), "d");
  });
  const two = () => ({ folders: [{ key: "a", path: music }, { key: "b", path: other }] });

  it("indexes each folder, with its song count", async () => {
    const f = make();
    expect(await f.check!(two())).toEqual({ ok: true, account: "3 songs",
      entries: [{ key: "a", value: "2 songs" }, { key: "b", value: "1 song" }] });
    const ids = ((await f.search!("", two(), {})) as any).tracks.map((t: any) => t.id);
    expect(ids).toEqual([join(music, "Adele/25/01 Hello.flac"), join(music, "loose.mp3"), join(other, "solo.opus")].map((p) => `folder:${baseOf(p)}`));
    expect(await f.resolveStream!(`folder:${baseOf(join(other, "solo.opus"))}`, two())).toEqual({ url: pathToFileURL(join(other, "solo.opus")).href });
    expect(f.roots!(two())).toEqual([music, other]);
  });

  it("names a folder that is not there on its entry, and fails only when none is", async () => {
    const f = make();
    const gone = join(root, "gone");
    expect(await f.check!({ folders: [{ key: "a", path: music }, { key: "b", path: gone }] })).toEqual({ ok: true, account: "2 songs",
      entries: [{ key: "a", value: "2 songs" }, { key: "b", error: `No folder at ${gone}.` }] });
    await expect(f.check!({ folders: [{ key: "b", path: gone }] })).rejects.toThrow(`No folder at ${gone}.`);
  });

  it("indexes a song reached through two of its folders once", async () => {
    const f = make();
    const nested = { folders: [{ key: "a", path: music }, { key: "b", path: join(music, "Adele") }] };
    expect(await f.check!(nested)).toEqual({ ok: true, account: "2 songs",
      entries: [{ key: "a", value: "2 songs" }, { key: "b", value: "1 song" }] });
    symlinkSync(music, join(root, "link"));
    const linked = { folders: [{ key: "a", path: music }, { key: "b", path: join(root, "link") }] };
    expect(await f.check!(linked)).toMatchObject({ account: "2 songs" });
    expect(((await f.search!("", linked, {})) as any).tracks.length).toBe(2);
  });

  it("keeps a copy of a file in another folder as a song of its own", async () => {
    writeFileSync(join(other, "loose.mp3"), "b");
    const f = make();
    expect(await f.check!(two())).toMatchObject({ account: "4 songs" });
  });

  it("drops a removed folder's songs, which no longer play", async () => {
    const f = make();
    await f.check!(two());
    const left = { folders: [{ key: "a", path: music }] };
    expect(await f.check!(left)).toMatchObject({ account: "2 songs" });
    expect(((await f.search!("solo", left, {})) as any).tracks).toEqual([]);
    await expect(f.resolveStream!(join(other, "solo.opus"), left)).rejects.toThrow("No folder in Music folder holds this song.");
    expect(readFileSync(join(data, "index.json"), "utf8")).not.toContain("solo.opus");
  });

  it("plays a song from before lists while its folder is in the list", async () => {
    const f = make();
    const both = { folders: [{ key: "", path: music }, { key: "b", path: other }] };
    await f.check!(both);
    const ids = ((await f.search!("", both, {})) as any).tracks.map((t: any) => t.id);
    expect(ids).toEqual(["Adele/25/01 Hello.flac", "loose.mp3", baseOf(join(other, "solo.opus"))].map((p) => `folder:${p}`));
    expect(await f.resolveStream!("folder:loose.mp3", both)).toEqual({ url: pathToFileURL(join(music, "loose.mp3")).href });
    await expect(f.resolveStream!("loose.mp3", { folders: [{ key: "b", path: other }] }))
      .rejects.toThrow("No folder in Music folder holds this song.");
    await expect(f.resolveStream!("../Other/solo.opus", both)).rejects.toThrow("No folder in Music folder holds this song.");
  });

  it("reads its folders again over an index from an older melo", async () => {
    const f = make();
    await f.check!(one(music));
    const files = JSON.parse(readFileSync(join(data, "index.json"), "utf8")).roots[music];
    writeFileSync(join(data, "index.json"), JSON.stringify({ path: music, files }));
    const before = reads.length;
    await make().check!(one(music));
    expect(reads.length).toBe(before + 2);
    const again = reads.length;
    await make().check!(one(music));
    expect(reads.length).toBe(again);
  });

  it("watches each folder", async () => {
    const f = folderSource({ dataDir: () => data, readTags, settleMs: 50 });
    f.start!(two());
    await f.check!(two());
    writeFileSync(join(other, "later.mp3"), "e");
    await new Promise((r) => setTimeout(r, 600));
    expect(((await f.search!("later", two(), {})) as any).tracks.length).toBe(1);
    f.start!(null);
  });
});

describe("a folder index read through a file tree", () => {
  it("indexes, reads tags from and plays what the tree locates", async () => {
    const tree = {
      files: async () => [{ rel: "A/01 Hello.flac", size: 3, mtime: 1 }, { rel: "b.mp3", size: 4, mtime: 2 }],
      locate: (rel: string) => `http://127.0.0.1:1/t/f/${rel}`,
    };
    const ix = folderIndex({ dataDir: () => data, readTags }, "Network share", "share");
    const roots = [{ key: "s", path: "smb://nas/music", base: "smb://nas/music", tree }];
    expect(await ix.check(roots)).toEqual({ ok: true, account: "2 songs", entries: [{ key: "s", value: "2 songs" }] });
    expect(reads).toEqual(["http://127.0.0.1:1/t/f/A/01 Hello.flac", "http://127.0.0.1:1/t/f/b.mp3"]);
    const rows = (await ix.search("", roots)).map((x) => trackOf(x, "share"));
    expect(readdirSync(join(data, "covers")).length).toBe(1);
    expect(fileURLToPath(rows[0].thumbnail).startsWith(join(data, "covers"))).toBe(true);
    expect(rows[1].thumbnail).toBe("");
    expect(await ix.resolve("share:smb://nas/music/b.mp3", roots)).toBe("http://127.0.0.1:1/t/f/b.mp3");
    expect(ix.pictures(roots)).toEqual([join(data, "covers")]);
    await ix.check(roots);
    expect(reads.length).toBe(2);
  });
});

describe("a music folder's list", () => {
  it("is in the library role and pages every song, with the total", async () => {
    for (let i = 0; i < 7; i++) writeFileSync(join(music, `extra ${i}.mp3`), "c");
    const f = make();
    expect(f.roles).toContain("library");
    const p1 = await f.list!(one(music), { continuation: undefined }) as any;
    expect(p1.total).toBe(9);
    const ids = p1.tracks.map((t: any) => t.id);
    expect(ids).toContain("folder:Adele/25/01 Hello.flac");
    expect(p1.tracks.find((t: any) => t.title === "Hello")).toMatchObject({ source: "folder", artists: ["Adele"], album: "25" });
    expect(p1.continuation).toBeUndefined();
  });

  it("pages past the page size", async () => {
    const f = folderSource({ dataDir: () => data, readTags, watch: false, listPage: 4 });
    for (let i = 0; i < 7; i++) writeFileSync(join(music, `extra ${i}.mp3`), "c");
    const seen: string[] = [];
    let c: string | undefined;
    do {
      const p = await f.list!(one(music), { continuation: c }) as any;
      expect(p.tracks.length).toBeLessThanOrEqual(4);
      seen.push(...p.tracks.map((t: any) => t.id));
      c = p.continuation;
    } while (c);
    expect(new Set(seen).size).toBe(9);
  });

  it("tells when a watched folder gains a song, and only then", async () => {
    const added: number[] = [];
    const f = folderSource({ dataDir: () => data, readTags, settleMs: 50, added: () => added.push(Date.now()) });
    f.start!(one(music));
    await f.check!(one(music));
    await new Promise((ok) => setTimeout(ok, 200));
    expect(added).toHaveLength(0);
    writeFileSync(join(music, "new.ogg"), "c");
    await expect.poll(() => added.length, { timeout: 3000 }).toBe(1);
    writeFileSync(join(music, "new.ogg"), "cc");
    await new Promise((ok) => setTimeout(ok, 400));
    expect(added).toHaveLength(1);
    f.start!(null);
  });

  it("reads the folders again for a list's first page only", async () => {
    const f = folderSource({ dataDir: () => data, readTags, watch: false, listPage: 1 });
    const s = one(music);
    const first = (await f.list!(s, {})) as any;
    writeFileSync(join(music, "later.mp3"), "d");
    const second = (await f.list!(s, { continuation: first.continuation })) as any;
    expect(second.total).toBe(2);
    expect(((await f.list!(s, {})) as any).total).toBe(3);
  });

  it("browses its artists, an artist's albums and an album's songs, from the index", async () => {
    mkdirSync(join(music, "Adele", "21"), { recursive: true });
    writeFileSync(join(music, "Adele", "21", "Rolling.flac"), "r");
    const tags: Record<string, any> = { "Hello.flac": { title: "Hello", artist: "Adele", album: "25" },
                                         "Rolling.flac": { title: "Rolling", artist: "Adele", album: "21" } };
    const f = folderSource({ dataDir: () => data, watch: false, listPage: 1,
                             readTags: async (p: string) => tags[Object.keys(tags).find((k) => p.endsWith(k)) ?? ""] ?? {} });
    const s = one(music);
    const a1 = await f.browse!(s, {}) as any;
    expect(a1.artists).toHaveLength(1);
    expect(a1.total).toBe(2);
    const a2 = await f.browse!(s, { continuation: a1.continuation }) as any;
    expect([...a1.artists, ...a2.artists].map((x: any) => x.title)).toEqual(["Adele", "No artist"]);
    expect(a2.continuation).toBeUndefined();
    const adele = a1.artists[0].id;
    const albums: any[] = [];
    for (let c: string | undefined, p: any; ; c = p.continuation) {
      p = await f.browse!(s, { artist: adele, continuation: c });
      albums.push(...p.albums);
      if (!p.continuation) break;
    }
    expect(albums.map((x) => x.title)).toEqual(["21", "25"]);
    const songs = await f.browse!(s, { album: albums[1].id }) as any;
    expect(songs.tracks.map((t: any) => t.id)).toEqual(["folder:Adele/25/01 Hello.flac"]);
    const loose = await f.browse!(s, { artist: a2.artists[0].id }) as any;
    expect(loose.albums.map((x: any) => x.title)).toEqual(["No album"]);
    expect((await f.browse!(s, { album: loose.albums[0].id }) as any).tracks.map((t: any) => t.title)).toEqual(["loose"]);
  });
});

describe("a Windows folder's ids", () => {
  const roots = [win32.join("C:\\Users\\anna", "Music"), "D:\\", "\\\\nas\\music\\"].map((path, i) => ({ key: String(i), path, base: baseOf(path) }));
  it("are its path with forward slashes, found again under their folder", () => {
    expect(roots.map((r) => r.base)).toEqual(["C:/Users/anna/Music", "D:", "//nas/music"]);
    const ix = folderIndex({ dataDir: () => join(root, "data-win"), readTags, watch: false }, "Music folder", "folder");
    const id = `folder:${baseOf(win32.join(roots[0].path, "Adele", "25", "01 Hello.flac"))}`;
    expect(id).toBe("folder:C:/Users/anna/Music/Adele/25/01 Hello.flac");
    expect(ix.rootOf(id, roots)).toBe(roots[0]);
    expect(ix.rootOf("folder:D:/loose.mp3", roots)).toBe(roots[1]);
    expect(ix.rootOf("folder://nas/music/a.flac", roots)).toBe(roots[2]);
    expect(() => ix.rootOf("folder:C:/Users/anna/Musical/a.flac", roots)).toThrow("No folder in Music folder holds this song.");
  });
});
