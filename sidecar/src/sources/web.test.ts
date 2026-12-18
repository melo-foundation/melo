import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { readFileSync, statSync } from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
import { createHash } from "crypto";
import { parsePage, robotsRules, robotsAllows, uploadOf, fileUrl, sameSite, fileOn, wikiFile } from "./web-page";
import { makeWebSource, idOf, pastedLine } from "./web";
import { readLink } from "../songs/add-link";
import { tempDir } from "../test-temp";

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
const OSRS = fixture("osrs-music.html");
const OSRS_FILE = fixture("osrs-file.html");
const WIKIPEDIA_FILE = fixture("wikipedia-file.html");

const PLAIN = `<!doctype html><html><head><title>Field Recordings | Example Records</title>
<meta property="og:site_name" content="Example Records"></head><body>
<h1><img src="/logo.png" alt="Example Records"></h1><h2>Field Recordings</h2>
<audio controls title="Rain on Tin"><source src="/media/rain.ogg" type="audio/ogg"><source src="/media/rain.mp3" type="audio/mpeg"></audio>
<audio src="media/wind.mp3"></audio>
<ul>
  <li><a href="/media/Night_Birds.flac">Night_Birds.flac</a></li>
  <li><a href="https://cdn.example.com/a/thunder.opus">Thunder, close</a></li>
  <li><a href="https://elsewhere.net/stolen.mp3">Not ours</a></li>
  <li><a href="/media/rain.ogg">Rain again</a></li>
  <li><a href="/about.html">About</a></li>
</ul>
<script>var a = '<a href="/media/script.mp3">x</a>';</script>
</body></html>`;

const WIKI = `<html><head><meta name="generator" content="MediaWiki 1.43.0">
<meta property="og:site_name" content="Wikimedia Commons">
<link rel="EditURI" href="//commons.example.org/w/api.php?action=rsd"></head><body>
<h1 id="firstHeading">Sound archive</h1>
<img src="//upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/120px-Example.jpg">
<table><tr><th>#</th><th>Piece</th><th>Time</th><th></th></tr>
<tr><td>1</td><td>Gymnopédie No. 1</td><td>3:05</td><td><a href="/wiki/File:Gymnopedie_No._1.ogg">play</a></td></tr>
</table>
<p><a href="/wiki/File:Bach_cello.ogg" title="File:Bach cello.ogg">File:Bach cello.ogg</a></p>
</body></html>`;

describe("a web page's audio", () => {
  it("reads a MediaWiki music table: row titles, file addresses from its pictures", async () => {
    const p = await parsePage(OSRS, "https://oldschool.runescape.wiki/w/Music");
    expect(p.site).toBe("Old School RuneScape");
    expect(p.title).toBe("Music");
    expect(p.image).toBe("https://oldschool.runescape.wiki/images/Music_tab.png?d7a35");
    expect(p.files).toEqual([]);
    expect(p.tracks).toEqual([
      { url: "https://oldschool.runescape.wiki/images/7th_Realm.ogg", title: "7th Realm" },
      { url: "https://oldschool.runescape.wiki/images/Adventure.ogg", title: "Adventure" },
      { url: "https://oldschool.runescape.wiki/images/Al_Kharid.ogg", title: "Al Kharid" },
      { url: "https://oldschool.runescape.wiki/images/Alchemical_Attack!.ogg", title: "Alchemical Attack!" },
      { url: "https://oldschool.runescape.wiki/images/All_Aboard_(The_Fractured_Archive).ogg", title: "All Aboard" },
    ]);
  });

  it("reads <audio>, <source> and links to audio on the page's own site, never its scripts", async () => {
    const p = await parsePage(PLAIN, "https://example.com/recordings/");
    expect(p.site).toBe("Example Records");
    expect(p.title).toBe("Field Recordings");
    expect(p.tracks).toEqual([
      { url: "https://example.com/media/rain.ogg", title: "Rain on Tin" },
      { url: "https://example.com/recordings/media/wind.mp3", title: "wind" },
      { url: "https://example.com/media/Night_Birds.flac", title: "Night Birds" },
      { url: "https://cdn.example.com/a/thunder.opus", title: "Thunder, close" },
    ]);
  });

  it("finds a hashed wiki's file addresses, the row's words for a title", async () => {
    const p = await parsePage(WIKI, "https://commons.example.org/wiki/Sound_archive");
    expect(p.upload).toEqual({ base: "https://upload.wikimedia.org/wikipedia/commons/", hashed: true, suffix: "" });
    expect(p.title).toBe("Sound archive");
    expect(p.site).toBe("Wikimedia Commons");
    expect(p.tracks.map((t) => t.title)).toEqual(["Gymnopédie No. 1", "Bach cello"]);
    expect(p.tracks[1].url).toBe(fileUrl(p.upload!, "Bach_cello.ogg"));
    expect(p.tracks[1].url).toMatch(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[0-9a-f]\/[0-9a-f]{2}\/Bach_cello\.ogg$/);
    expect(p.api).toBe("https://commons.example.org/w/api.php");
  });

  it("learns a Fandom wiki's upload address", () => {
    const up = uploadOf("https://static.wikia.nocookie.net/zelda/images/b/bc/Wiki.png/revision/latest?cb=1", "https://zelda.fandom.com/wiki/X");
    expect(up).toEqual({ base: "https://static.wikia.nocookie.net/zelda/images/", hashed: true, suffix: "/revision/latest" });
  });

  it("finds a file page's file: the page's own link to it, never an old version or a transcode", async () => {
    const osrs = "https://oldschool.runescape.wiki/w/File:7th_Realm.ogg";
    expect(wikiFile(new URL(osrs))).toBe("7th_Realm.ogg");
    expect(fileOn(await parsePage(OSRS_FILE, osrs), "7th_Realm.ogg")).toBe("https://oldschool.runescape.wiki/images/7th_Realm.ogg?3c7bd");
    const wp = "https://en.wikipedia.org/wiki/File:Gymnopedie_No._1..ogg";
    expect((await parsePage(WIKIPEDIA_FILE, wp)).image).toBeUndefined();
    expect((await parsePage(OSRS_FILE, osrs)).image).toBeUndefined();
    expect(fileOn(await parsePage(WIKIPEDIA_FILE, wp), wikiFile(new URL(wp))!))
      .toBe("https://upload.wikimedia.org/wikipedia/commons/b/b7/Gymnopedie_No._1..ogg?utm_source=en.wikipedia.org&utm_campaign=index&utm_content=original");
    const fandom = `<html><head><meta name="generator" content="MediaWiki 1.39.3">
<meta property="og:audio" content="https://static.wikia.nocookie.net/mc/images/1/1a/Calm1.ogg/revision/latest?cb=2"></head>
<body><h1 id="firstHeading">File:Calm1.ogg</h1><a href="/wiki/Calm">Calm</a></body></html>`;
    const page = await parsePage(fandom, "https://mc.fandom.com/wiki/File:Calm1.ogg");
    expect(fileOn(page, "Calm1.ogg")).toBe("https://static.wikia.nocookie.net/mc/images/1/1a/Calm1.ogg/revision/latest?cb=2");
    expect(fileOn(page, "Calm2.ogg")).toBeNull();
    expect(wikiFile(new URL("https://mc.fandom.com/wiki/Calm"))).toBeNull();
  });

  it("reads the site's icons, largest first; og:image that is the page's audio is no picture", async () => {
    const p = await parsePage(`<html><head><meta property="og:image" content="/a/x.ogg">
<link rel="icon" href="/favicon-32.png" sizes="32x32"><link rel="apple-touch-icon" href="/touch.png">
<link rel="shortcut icon" href="/fav.ico"><link rel="icon" href="/big.png" sizes="16x16 192x192"></head><body></body></html>`,
                              "https://example.com/page");
    expect(p.image).toBeUndefined();
    expect(p.icons).toEqual(["https://example.com/big.png", "https://example.com/touch.png", "https://example.com/favicon-32.png",
                             "https://example.com/fav.ico"]);
  });

  it("plays only the page's own site and listed CDNs", () => {
    expect(sameSite("https://cdn.example.com/a.mp3", "https://www.example.com/")).toBe(true);
    expect(sameSite("https://upload.wikimedia.org/x.ogg", "https://en.wikipedia.org/wiki/X")).toBe(true);
    expect(sameSite("https://evil.net/a.mp3", "https://example.com/")).toBe(false);
    expect(sameSite("file:///etc/passwd", "https://example.com/")).toBe(false);
  });
});

describe("robots.txt", () => {
  const TXT = "User-agent: *\nDisallow: /w/Special:\nDisallow: /*api.php\nAllow: /w/Special:Random$\n\nUser-agent: OtherBot\nDisallow: /\n";
  it("reads the longest matching rule", () => {
    const r = robotsRules(TXT, "melo");
    expect(robotsAllows(r, "/w/Music")).toBe(true);
    expect(robotsAllows(r, "/w/Special:Search")).toBe(false);
    expect(robotsAllows(r, "/w/Special:Random")).toBe(true);
    expect(robotsAllows(r, "/api.php?action=query")).toBe(false);
  });
  it("takes melo's own group over *", () => {
    expect(robotsAllows(robotsRules("User-agent: *\nDisallow: /\nUser-agent: melo\nAllow: /\n", "melo"), "/x")).toBe(true);
    expect(robotsAllows(robotsRules("User-agent: melo\nDisallow: /music\n", "melo"), "/music/a")).toBe(false);
  });
});

const OGG = Buffer.alloc(300 * 1024);
OGG.write("OggS", 0, "latin1");
OGG.write("TAIL", OGG.length - 4, "latin1");

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(32)]);
const PICTURED = `<html><head><meta property="og:image" content="/pic.png"></head><body><a href="/songs/a.ogg">A</a></body></html>`;
const ICONED = `<html><head><meta property="og:image" content="/huge.png"><link rel="apple-touch-icon" href="/touch.png">
<meta property="og:image:alt" content="x"></head><body><a href="/songs/b.ogg">B</a></body></html>`;

let server: Server, base = "", dir = "", asked: string[] = [];
beforeAll(async () => {
  dir = tempDir("melo-web-");
  server = createServer((req, res) => {
    asked.push(req.url ?? "");
    const url = req.url ?? "";
    if (url === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end("User-agent: *\nDisallow: /private\n"); return; }
    if (url === "/page" || url === "/private/page") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(PLAIN); return; }
    if (url === "/empty") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html><body><p>Hi</p></body></html>"); return; }
    if (url === "/wiki") { res.writeHead(200, { "content-type": "text/html" }); res.end(OSRS); return; }
    if (url === "/w/File:7th_Realm.ogg") { res.writeHead(200, { "content-type": "text/html" }); res.end(OSRS_FILE); return; }
    if (url === "/w/File:Gone.ogg") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html><body><p>No file</p></body></html>"); return; }
    if (url === "/pictured") { res.writeHead(200, { "content-type": "text/html" }); res.end(PICTURED); return; }
    if (url === "/iconed") { res.writeHead(200, { "content-type": "text/html" }); res.end(ICONED); return; }
    if (url === "/pic.png" || url === "/touch.png" || url === "/favicon.ico") { res.writeHead(200, { "content-type": "image/png" }); res.end(PNG); return; }
    if (url === "/huge.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)])); return; }
    if (url === "/blocked") { res.writeHead(403, { "content-type": "text/html" }); res.end("<html></html>"); return; }
    if (url.startsWith("/songs/") || url.startsWith("/images/") || url === "/stream") {
      const m = /bytes=(\d+)-(\d+)?/.exec(String(req.headers.range ?? ""));
      const from = m ? Number(m[1]) : 0, to = m?.[2] ? Math.min(Number(m[2]), OGG.length - 1) : OGG.length - 1;
      const type = url === "/stream" ? "application/octet-stream" : "audio/ogg";
      res.writeHead(m ? 206 : 200, { "content-type": type, "content-length": String(to - from + 1),
                                    ...(m ? { "content-range": `bytes ${from}-${to}/${OGG.length}` } : {}) });
      res.end(OGG.subarray(from, to + 1));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const made = (readTags = async (_f: string) => ({})) =>
  makeWebSource({ userAgent: "melo/test", dataDir: () => dir, readTags, isPublic: async () => true });

describe("the Web page source", () => {
  it("adds a page: its songs under its site and title", async () => {
    const w = made();
    const s = { pages: [{ key: "k1", address: `${base}/page` }] };
    expect(await w.check!(s)).toMatchObject({ ok: true, account: "Field Recordings · 3 songs", entries: [{ key: "k1", value: "3 songs" }] });
    const list = await w.list!(s, {}) as any;
    expect(list.tracks.map((t: any) => [t.title, t.channel, t.album])).toEqual([
      ["Rain on Tin", "Example Records", "Field Recordings"], ["wind", "Example Records", "Field Recordings"],
      ["Night Birds", "Example Records", "Field Recordings"]]);
    const artists = (await w.browse!(s, {}) as any).artists;
    expect(artists.map((a: any) => a.title)).toEqual(["Example Records"]);
    const albums = (await w.browse!(s, { artist: artists[0].id }) as any).albums;
    expect(albums.map((a: any) => a.title)).toEqual(["Field Recordings"]);
    expect((await w.browse!(s, { album: albums[0].id }) as any).tracks).toHaveLength(3);
    expect(await w.resolveStream!(list.tracks[0].id, {})).toEqual({ url: `${base}/media/rain.ogg` });
  });

  it("reads a page once, again after refresh", async () => {
    const w = made();
    const s = { pages: [{ key: "k1", address: `${base}/page` }] };
    asked = [];
    await w.list!(s, {});
    await w.browse!(s, {});
    expect(asked.filter((u) => u === "/page")).toHaveLength(1);
    w.refresh();
    await w.list!(s, {});
    expect(asked.filter((u) => u === "/page")).toHaveLength(2);
  });

  it("says what is wrong", async () => {
    const w = made();
    await expect(w.check!({ pages: [{ key: "a", address: `${base}/empty` }] })).rejects.toThrow("No music found on this page.");
    await expect(w.check!({ pages: [{ key: "a", address: `${base}/private/page` }] }))
      .rejects.toThrow("This site does not allow melo to read the page.");
    await expect(w.check!({ pages: [] })).rejects.toThrow("Enter the page's address.");
  });

  it("reads a pasted audio link's tags from its head and tail, the file at its full size", async () => {
    const seen: { size: number; tail: string }[] = [];
    const w = made(async (f) => {
      const b = readFileSync(f);
      seen.push({ size: statSync(f).size, tail: b.subarray(b.length - 4).toString("latin1") });
      return { title: "Rain", artist: "Field Kit", duration: 61 };
    });
    const r = await w.audioLink(`${base}/songs/rain.ogg`);
    expect(r).toMatchObject({ id: idOf(`${base}/songs/rain.ogg`), source: "web", title: "Rain", artists: ["Field Kit"], duration: 61 });
    expect(seen).toEqual([{ size: OGG.length, tail: "TAIL" }]);
    expect(await w.resolveStream!(r!.id, {})).toEqual({ url: `${base}/songs/rain.ogg` });
    expect((await made().audioLink(`${base}/stream`))?.title).toBe("stream");
    expect(await made().audioLink(`${base}/page`)).toBeNull();
  });

  it("is what a pasted link in Add audio names", async () => {
    const w = made(async () => ({ title: "Rain" }));
    const r = await readLink(`${base}/songs/rain.ogg`, {
      youtubeRow: async () => null, catalogues: () => [], searchCatalogue: async () => [], log: () => {},
      audioLink: async (u) => { const x = await w.audioLink(u); return x && { source: x.source, id: x.id, title: x.title,
                                                                              artists: x.artists, duration: x.duration }; },
    });
    expect(r).toEqual({ source: "web", id: idOf(`${base}/songs/rain.ogg`), title: "Rain", artists: [], duration: 0 });
  });

  it("answers a pasted page with its songs, under its site and title", async () => {
    const w = made();
    const r = await w.pasted(`${base}/page`);
    expect("page" in r && r.page).toMatchObject({ address: `${base}/page`, site: "Example Records", title: "Field Recordings" });
    const rows = "page" in r ? r.page.rows : [];
    expect(rows.map((x) => [x.title, x.channel, x.album, x.source])).toEqual([
      ["Rain on Tin", "Example Records", "Field Recordings", "web"], ["wind", "Example Records", "Field Recordings", "web"],
      ["Night Birds", "Example Records", "Field Recordings", "web"]]);
    expect(await w.resolveStream!(rows[0].id, {})).toEqual({ url: `${base}/media/rain.ogg` });
    expect(w.hasPage({ pages: [{ key: "a", address: `${base}/page/` }] }, `${base}/page`)).toBe(true);
    expect(w.hasPage({ pages: [] }, `${base}/page`)).toBe(false);
    expect(await w.search!(`${base}/page`, {}, {})).toEqual({ tracks: [] });
  });

  it("answers a pasted wiki file page with the file as one song", async () => {
    const w = made(async () => ({ title: "", duration: 247 }));
    const r = await w.pasted(`${base}/w/File:7th_Realm.ogg`);
    expect("song" in r && r.song).toMatchObject({ id: idOf(`${base}/images/7th_Realm.ogg?3c7bd`), source: "web", title: "7th Realm",
                                                  artists: ["Old School RuneScape"], duration: 247 });
    expect(await w.resolveStream!(("song" in r ? r.song : null)!.id, {})).toEqual({ url: `${base}/images/7th_Realm.ogg?3c7bd` });
    await expect(made().pasted(`${base}/w/File:Gone.ogg`)).rejects.toThrow("No music found on this page.");
  });

  it("answers a pasted audio file as its song, and says why a page gave none", async () => {
    expect(await made().pasted(`${base}/songs/rain.ogg`)).toMatchObject({ song: { title: "rain", source: "web" } });
    const why = (a: string) => made().pasted(a).then(() => "", (e) => pastedLine(String(e.message)));
    expect(await why(`${base}/empty`)).toBe("No music found on this page.");
    expect(await why(`${base}/missing`)).toBe("No music found on this page.");
    expect(await why(`${base}/private/page`)).toBe("This site does not allow melo to read the page.");
    expect(await why(`${base}/blocked`)).toBe("This site does not allow melo to read the page.");
    expect(await why("http://127.0.0.1:1/x")).toBe("The site did not answer.");
  });

  it("gives a page's songs its picture: og:image, else the largest icon, else /favicon.ico, under the size cap", async () => {
    const w = made();
    const pic = async (a: string) => { const r = await w.pasted(a); return "page" in r ? r.page : null; };
    const p = (await pic(`${base}/pictured`))!;
    expect(p.picture).toMatch(/^file:\/\/.*\/pictures\/[0-9a-f]{24}\.png$/);
    expect(readFileSync(new URL(p.picture))).toEqual(PNG);
    expect(p.rows.map((r) => r.thumbnail)).toEqual([p.picture]);
    asked = [];
    const i = (await pic(`${base}/iconed`))!;
    expect(asked).toContain("/huge.png");
    expect(i.picture).not.toBe("");
    expect(i.rows[0].thumbnail).toBe(i.picture);
    const list = await w.list!({ pages: [{ key: "k", address: `${base}/pictured` }] }, {}) as any;
    expect(list.tracks[0].thumbnail).toBe(p.picture);
    const none = (await pic(`${base}/page`))!;
    expect(none.picture).toBe(pathToFileURL(join(dir, "pictures", createHash("sha1").update(`${base}/favicon.ico`).digest("hex").slice(0, 24) + ".png")).href);
  });

  it("gives a wiki file page's song its page's picture", async () => {
    const r = await made().pasted(`${base}/w/File:7th_Realm.ogg`);
    expect("song" in r && r.song.thumbnail).toMatch(/^file:/);
  });
});
