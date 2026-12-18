import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { parseJsonPath, readJson, readPath, splitAlternatives, firstText, listText, jsonReader } from "./path";

const FIX = join(__dirname, "../../../test-fixtures/definitions");
const ia = JSON.parse(readFileSync(join(FIX, "internet-archive/search.json"), "utf8"));
const meta = JSON.parse(readFileSync(join(FIX, "internet-archive/metadata.json"), "utf8"));
const nd = JSON.parse(readFileSync(join(FIX, "navidrome/search3.json"), "utf8"));
const read = (root: unknown, p: string) => readPath(jsonReader, root, p);

describe("JSON paths", () => {
  it("reads a field", () => {
    expect(read(ia, "response.numFound")).toEqual([155]);
    expect(read(nd, "subsonic-response.status")).toEqual(["ok"]);
  });

  it("reads each entry of a list", () => {
    expect(read(ia, "response.docs[].identifier")).toHaveLength(3);
    expect(read(nd, "subsonic-response.searchResult3.song[].id").length).toBeGreaterThan(0);
  });

  it("reads one entry", () => {
    expect(read(ia, "response.docs[2].title")).toEqual(["Blue Moon"]);
    expect(read(ia, "response.docs[9].title")).toEqual([]);
  });

  it("reads the entries whose field has a value, spaces included", () => {
    expect(read(meta, "files[format=VBR MP3][0].bitrate")).toEqual(["137"]);
    expect(read(meta, "files[format=24bit Flac].length")).toEqual(["176.81"]);
    expect(read(meta, "files[format=Flac][0].name")).toEqual([]);
  });

  it("compares a filter's value as text, so numbers match", () => {
    expect(read({ e: [{ code: 70, m: "gone" }, { code: 40, m: "pw" }] }, "e[code=40].m")).toEqual(["pw"]);
  });

  it("takes the first alternative that has a value", () => {
    expect(read(meta, "files[format=Flac][0] | files[format=24bit Flac][0]")[0]).toMatchObject({ format: "24bit Flac" });
    expect(read({ artist: "A" }, "artists[].name | artist")).toEqual(["A"]);
    expect(read({ artists: [{ name: "B" }, { name: "C" }], artist: "A" }, "artists[].name | artist")).toEqual(["B", "C"]);
  });

  it("counts an empty string or list as no value", () => {
    expect(read({ mbid: "", isrc: [] }, "mbid")).toEqual([]);
    expect(read({ mbid: "", isrc: [] }, "isrc[0]")).toEqual([]);
    expect(read({ a: "", b: "x" }, "a | b")).toEqual(["x"]);
  });

  it("reads a missing list as empty", () => {
    expect(read({ "subsonic-response": { searchResult3: {} } }, "subsonic-response.searchResult3.song[]")).toEqual([]);
  });

  it("treats one value as a one-entry list", () => {
    const docs = ia.response.docs;
    const one = docs.find((d: any) => typeof d.creator === "string");
    const many = docs.find((d: any) => Array.isArray(d.creator));
    expect(read(one, "creator[]")).toEqual([one.creator]);
    expect(read(one, "creator[0]")).toEqual([one.creator]);
    expect(read(many, "creator[]")).toEqual(many.creator);
  });

  it("reads a top-level list", () => {
    expect(read([{ id: 1 }, { id: 2 }], "[].id")).toEqual([1, 2]);
    expect(read([{ id: 1 }, { id: 2 }], "[1].id")).toEqual([2]);
  });

  it("never reads a prototype", () => {
    expect(read({}, "constructor")).toEqual([]);
    expect(read({}, "__proto__")).toEqual([]);
    expect(read([], "length")).toEqual([]);
  });

  it("refuses what is not a path, naming the fault", () => {
    for (const bad of ["", "a..b", "a[", "a[x", "a]", "a[1.5]", "a[=x]", "a.", ".a", "a b.c[]x"])
      expect(() => parseJsonPath(bad), bad).toThrow();
    expect(() => parseJsonPath("a[")).toThrow(/a\[/);
  });

  it("has no arithmetic or conditions: those characters are names", () => {
    expect(read({ "a+b": 1 }, "a+b")).toEqual([1]);
    expect(read({ "a>b": 1 }, "a>b")).toEqual([1]);
  });

  it("splits alternatives at the top level only", () => {
    expect(splitAlternatives("a | b[c=x|y] | d")).toEqual(["a", "b[c=x|y]", "d"]);
    expect(splitAlternatives("a|b")).toEqual(["a", "b"]);
  });

  it("reads text and lists of text", () => {
    expect(firstText(jsonReader, { a: ["x", "y"] }, "a[]")).toBe("x");
    expect(firstText(jsonReader, { a: 302 }, "a")).toBe("302");
    expect(listText(jsonReader, { a: "x" }, "a")).toEqual(["x"]);
    expect(firstText(jsonReader, { a: { b: 1 } }, "a")).toBeUndefined();
    expect(readJson({ a: 1 }, parseJsonPath("a"))).toEqual([1]);
  });
});
