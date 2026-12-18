import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { parseXPath } from "./xpath";
import { parseMarkup, htmlReader, xmlReader } from "./markup";
import { readPath, firstText, listText, checkPath } from "./path";

const FIX = join(__dirname, "../../../test-fixtures/definitions");
const subsonicXml = parseMarkup("xml", readFileSync(join(FIX, "navidrome/search3.xml"), "utf8"));
const page = parseMarkup("html", readFileSync(join(FIX, "markup/results.html"), "utf8"));
const feed = parseMarkup("xml", readFileSync(join(FIX, "markup/feed.xml"), "utf8"));

describe("HTML answers by CSS selector", () => {
  it("reads rows and fields: text, @attribute, the row's own @attribute", () => {
    const rows = readPath(htmlReader, page, "li.track");
    expect(rows).toHaveLength(3);
    expect(firstText(htmlReader, rows[0], "a.title")).toBe("Blue Moon");
    expect(firstText(htmlReader, rows[0], "a.title@href")).toBe("/track/bm-1");
    expect(firstText(htmlReader, rows[0], "@data-id")).toBe("bm-1");
    expect(firstText(htmlReader, rows[0], ".")).toMatch(/^Blue Moon/);
    expect(listText(htmlReader, rows[1], "span.artist")).toEqual(["Ella Fitzgerald", "Duke Ellington"]);
  });

  it("collapses whitespace and decodes entities", () => {
    const rows = readPath(htmlReader, page, "li.track");
    expect(firstText(htmlReader, rows[2], "a.title")).toBe("Rock & Roll Lullaby");
  });

  it("takes the first alternative that reads something", () => {
    const rows = readPath(htmlReader, page, "li.track");
    expect(firstText(htmlReader, rows[2], "img@data-src | img@src")).toBe("https://img.example.com/3.jpg");
    expect(firstText(htmlReader, rows[0], "img@data-src | img@src")).toBe("https://img.example.com/1-lazy.jpg");
  });

  it("reads a child selector from the row", () => {
    const rows = readPath(htmlReader, page, "li.track");
    expect(firstText(htmlReader, rows[0], "> span.length")).toBe("3:05");
  });

  it("refuses a selector it cannot read", () => {
    expect(() => checkPath(htmlReader, "a:nosuch")).toThrow(/nosuch/);
    expect(() => checkPath(htmlReader, "li[")).toThrow();
  });
});

describe("XML answers by XPath", () => {
  it("reads a Subsonic XML answer: names as written, positions from 1", () => {
    const songs = readPath(xmlReader, subsonicXml, "//searchResult3/song");
    expect(songs).toHaveLength(3);
    expect(firstText(xmlReader, songs[0], "@title")).toBe("夜明けの歌");
    expect(firstText(xmlReader, subsonicXml, "/subsonic-response/@status")).toBe("ok");
    expect(firstText(xmlReader, subsonicXml, "//song[2]/@id")).toBe(firstText(xmlReader, songs[1], "@id"));
    expect(listText(xmlReader, songs[0], "artists/@name")).toEqual(["テスト楽団"]);
  });

  it("filters by a value", () => {
    expect(readPath(xmlReader, subsonicXml, "//song[@suffix='flac']").length).toBeGreaterThan(0);
    expect(readPath(xmlReader, subsonicXml, "//song[@suffix=\"nope\"]")).toEqual([]);
    expect(firstText(xmlReader, feed, "//item[guid='ep-2']/title")).toBe("Episode Two");
  });

  it("reads prefixed names as written, whatever the namespace", () => {
    const items = readPath(xmlReader, feed, "/rss/channel/item");
    expect(items).toHaveLength(2);
    expect(firstText(xmlReader, items[0], "media:content/@url")).toBe("https://cdn.example.com/ep1.mp3");
    expect(firstText(xmlReader, items[0], "itunes:duration")).toBe("12:30");
    expect(firstText(xmlReader, items[1], "title/text()")).toBe("Episode Two");
    expect(firstText(xmlReader, items[0], "description")).toBe("First <b>one</b>");
    expect(firstText(xmlReader, items[0], "../title")).toBe("A Feed");
  });

  it("reads the row itself and its descendants", () => {
    const items = readPath(xmlReader, feed, "//item");
    expect(firstText(xmlReader, items[1], ".//guid")).toBe("ep-2");
    expect(readPath(xmlReader, feed, "//*[@type='audio/mpeg']")).toHaveLength(2);
    expect(() => parseXPath("//*[@url]")).toThrow(/\[n\] or/);
  });

  it("has no arithmetic, logic or functions", () => {
    for (const bad of ["count(//song)", "//song[1+1]", "//song[@a='x' or @b='y']", "//song[@a='x' and @b='y']",
                       "concat(a,b)", "//song[position()>1]", "a div b", "-1", "//song[last()]", "a | b", "a[", "", "a/",
                       "//song[@a!='x']", "$x", "a::b"])
      expect(() => parseXPath(bad), bad).toThrow();
    for (const good of ["a", "/a/b", "//a", "a/@b", "a//b", ".", "..", "*", "@*", "text()", "a[1]", "a[b='c']",
                        "a[@b=\"c\"]", "a[b/c='d'][2]", "a[b=3]", "x:y/@z:w", "./a"])
      expect(() => parseXPath(good), good).not.toThrow();
  });
});
