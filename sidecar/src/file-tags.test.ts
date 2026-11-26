import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmetadata, ffmetaEscape, parseFfmetadata, pictureBlock, pictureMime, taggedName, writeFileTags, readFileTags } from "./file-tags";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("file tags, as ffmpeg is given them", () => {
  it("escapes ffmetadata and reads it back", () => {
    expect(ffmetaEscape("a=b;c#d" + "\\" + "e")).toBe(["a", "=b", ";c", "#d", "\\e"].join("\\"));
    const text = ffmetadata({ title: "T = é", artist: "A; B", album: "Al", year: 1987 });
    expect(parseFfmetadata(text)).toEqual({ title: "T = é", artist: "A; B", album: "Al", album_artist: "A; B", date: "1987" });
  });

  it("puts a JPEG or PNG cover in a FLAC picture block, nothing else", () => {
    expect(pictureMime(JPEG)).toBe("image/jpeg");
    expect(pictureMime(Buffer.from("RIFF....WEBP"))).toBeNull();
    const b = pictureBlock(JPEG, "image/jpeg");
    expect(b.readUInt32BE(0)).toBe(3);
    expect(b.subarray(8, 18).toString()).toBe("image/jpeg");
    expect(b.subarray(b.length - JPEG.length).equals(JPEG)).toBe(true);
  });

  it("turns WebM into .opus and keeps m4a; leaves other files alone", () => {
    expect(taggedName("abc.webm")).toBe("abc.opus");
    expect(taggedName("abc.opus")).toBe("abc.opus");
    expect(taggedName("abc.m4a")).toBe("abc.m4a");
    expect(taggedName("abc.mp3")).toBeNull();
  });
});

let haveFfmpeg = false;
try { execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { stdio: "pipe" }).toString().includes("libopus") && (haveFfmpeg = true); } catch { /* none */ }

describe.skipIf(!haveFfmpeg)("file tags through ffmpeg", () => {
  const dir = mkdtempSync(join(tmpdir(), "melo-tags-"));
  const cover = join(dir, "c.jpg");
  beforeAll(() => {
    const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a], { stdio: "pipe" });
    ff("-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "libopus", join(dir, "a.webm"));
    ff("-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "aac", join(dir, "b.m4a"));
    ff("-f", "lavfi", "-i", "color=red:s=32x32:d=1", "-frames:v", "1", cover);
  });
  const tags = { title: "Never Gonna Give You Up", artist: "Rick Astley", album: "Whenever You Need Somebody", year: 1987 };

  it("moves WebM's Opus into .opus by stream copy, with tags and cover", async () => {
    const out = await writeFileTags(join(dir, "a.webm"), tags, cover);
    expect(out).toBe(join(dir, "a.opus"));
    expect(existsSync(join(dir, "a.webm"))).toBe(false);
    const codec = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name", "-of", "csv=p=0", out!]).toString().trim();
    expect(codec).toBe("opus");
    expect(await readFileTags(out!)).toMatchObject({ ...tags, duration: 2, cover: { ext: "jpg" } });
  });

  it("replaces an .opus file's tags on the next write", async () => {
    const out = await writeFileTags(join(dir, "a.opus"), { title: "Second", artist: "Other" }, cover);
    expect(await readFileTags(out!)).toMatchObject({ title: "Second", artist: "Other" });
    expect((await readFileTags(out!)).album).toBeUndefined();
  });

  it("writes MP4 atoms and a cover into m4a", async () => {
    const out = await writeFileTags(join(dir, "b.m4a"), tags, cover);
    expect(out).toBe(join(dir, "b.m4a"));
    expect(await readFileTags(out!)).toMatchObject({ ...tags, cover: { ext: "jpg" } });
  });

  it("writes no cover it cannot carry, and still tags", async () => {
    writeFileSync(join(dir, "c.webp"), Buffer.from("RIFF0000WEBPVP8 "));
    const out = await writeFileTags(join(dir, "b.m4a"), { ...tags, title: "Other" }, join(dir, "c.webp"));
    expect((await readFileTags(out!)).title).toBe("Other");
  });
});
