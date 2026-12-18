import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server, type ServerResponse } from "http";
import { createServer as createTcpServer, type Server as TcpServer } from "net";
import type { AddressInfo } from "net";
import { parseList } from "./radio-list";
import { makeWebSource, idOf, pastedLine } from "./web";
import { readLink } from "../songs/add-link";
import { tempDir } from "../test-temp";
import { bitrateOf, declaresLength, mayBeLive, probeLive, setLiveProbeForTest, setLiveTuningForTest } from "../live-stream";

const MP3_HEAD = Buffer.from([0xff, 0xfb, 0x90, 0x64]);
const mp3Frames = (n: number) => Buffer.concat(Array.from({ length: n }, () => Buffer.concat([MP3_HEAD, Buffer.alloc(413)])));
const xingMp3 = (n: number) => {
  const first = Buffer.concat([MP3_HEAD, Buffer.alloc(413)]);
  first.write("Xing", 36, "latin1"); first.writeUInt32BE(1, 40); first.writeUInt32BE(n, 44);
  return Buffer.concat([first, mp3Frames(n)]);
};
const adtsFrame = () => {
  const len = 372, b = Buffer.alloc(len);
  b[0] = 0xff; b[1] = 0xf1; b[2] = (1 << 6) | (4 << 2); b[3] = (2 << 6) | ((len >> 11) & 3);
  b[4] = (len >> 3) & 0xff; b[5] = ((len & 7) << 5) | 0x1f; b[6] = 0xfc;
  return b;
};
const adts = (n: number) => Buffer.concat(Array.from({ length: n }, adtsFrame));
const ADTS_BPS = Math.round(372 * 8 / (1024 / 44100));

function pace(res: ServerResponse, chunk: Buffer, rate: number, ms: number) {
  let sent = 0, at = 0;
  const piece = () => {
    const n = Math.round(rate / 20);
    const out = Buffer.alloc(n);
    for (let i = 0; i < n; i++) out[i] = chunk[(at + i) % chunk.length];
    at = (at + n) % chunk.length; sent += n;
    res.write(out);
  };
  for (let i = 0; i < 20; i++) piece();
  const t0 = Date.now();
  const timer = setInterval(() => { if (Date.now() - t0 > ms) { clearInterval(timer); res.end(); return; } piece(); }, 50);
  res.on("close", () => clearInterval(timer));
  return () => sent;
}

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(32)]);

let server: Server, base = "", icy: TcpServer, icyBase = "", dir = "";
const ranges: string[] = [];
beforeAll(async () => {
  dir = tempDir("melo-radio-");
  server = createServer((req, res) => {
    const url = req.url ?? "";
    if (req.headers.range) ranges.push(`${url} ${req.headers.range}`);
    if (url.startsWith("/live-128-aac") || url === "/station.mp3") {
      if (req.headers.range) { res.writeHead(403, { "content-type": "text/html" }); res.end("<html>403</html>"); return; }
      res.writeHead(200, { "content-type": url.endsWith(".mp3") ? "audio/mpeg" : "audio/aac", server: "Icecast 2.4.0-kh22",
                           "icy-name": "Test Live [Test]", "icy-genre": "Live Event", "icy-br": "128", "icy-url": `${base}/site`,
                           "cache-control": "no-cache" });
      pace(res, url.endsWith(".mp3") ? mp3Frames(40) : adts(40), 16000, 20000);
      return;
    }
    if (url === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end("User-agent: *\nDisallow: /live\nDisallow: /blocked\n"); return; }
    if (url === "/blocked-page") { res.writeHead(200, { "content-type": "text/html" }); res.end(`<html><body><a href="/a.mp3">a</a></body></html>`); return; }
    if (url === "/site") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<html><head><title>Test Radio</title><link rel="icon" href="/icon.png" sizes="192x192"></head><body></body></html>`);
      return;
    }
    if (url === "/icon.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(PNG); return; }
    if (url === "/transcode") { res.writeHead(200, { "content-type": "audio/mpeg" }); pace(res, mp3Frames(40), 16000 * 20, 6000); return; }
    if (url === "/unmarked") { res.writeHead(200, { "content-type": "audio/mpeg" }); pace(res, mp3Frames(40), 16000, 20000); return; }
    if (url === "/xing") { res.writeHead(200, { "content-type": "audio/mpeg" }); pace(res, xingMp3(400), 16000, 20000); return; }
    if (url === "/file.mp3") {
      const body = mp3Frames(100);
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": String(body.length), "accept-ranges": "bytes" });
      res.end(body);
      return;
    }
    if (url === "/radio.pls") {
      res.writeHead(200, { "content-type": "audio/x-scpls" });
      res.end(`[playlist]\nnumberofentries=2\nFile1=http://127.0.0.1:1/gone\nTitle1=Gone\nFile2=${base}/live-128-aac\nTitle2=Test: second\nLength2=-1\nVersion=2\n`);
      return;
    }
    if (url === "/dead.pls") { res.writeHead(200, { "content-type": "audio/x-scpls" }); res.end("[playlist]\nFile1=http://127.0.0.1:1/gone\n"); return; }
    if (url === "/radio.m3u") { res.writeHead(200, { "content-type": "audio/x-mpegurl" }); res.end(`#EXTM3U\n#EXTINF:-1,Test M3U\n${base}/live-128-aac\n`); return; }
    if (url === "/radio.xspf") {
      res.writeHead(200, { "content-type": "application/xspf+xml" });
      res.end(`<?xml version="1.0"?><playlist version="1" xmlns="http://xspf.org/ns/0/"><title>X</title><trackList>` +
              `<track><location>${base}/live-128-aac</location><title>Test XSPF</title></track></trackList></playlist>`);
      return;
    }
    if (url === "/live.m3u8") {
      res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" });
      res.end("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:100\n#EXTINF:6.0,\nseg100.aac\n#EXTINF:6.0,\nseg101.aac\n");
      return;
    }
    if (url === "/vod.m3u8") {
      res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" });
      res.end("#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg1.aac\n#EXT-X-ENDLIST\n");
      return;
    }
    if (url === "/master.m3u8") {
      res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" });
      res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000\nlive.m3u8\n");
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  icy = createTcpServer((c) => {
    c.on("error", () => {});
    c.once("data", () => {
      c.write("ICY 200 OK\r\nicy-name: Old Shout\r\ncontent-type: audio/mpeg\r\nicy-br: 128\r\n\r\n");
      c.write(mp3Frames(20));
      setTimeout(() => c.destroy(), 2000);
    });
  });
  await new Promise<void>((r) => icy.listen(0, "127.0.0.1", r));
  icyBase = `http://127.0.0.1:${(icy.address() as AddressInfo).port}`;
  setLiveTuningForTest({ skipMs: 300, windowMs: 1000 });
  setLiveProbeForTest(null);
});
afterAll(async () => {
  setLiveProbeForTest(async () => ({ live: false }));
  setLiveTuningForTest({ skipMs: 1000, windowMs: 3000 });
  await new Promise<void>((r) => server.close(() => r()));
  await new Promise<void>((r) => icy.close(() => r()));
});

const made = () => makeWebSource({ userAgent: "melo/test", dataDir: () => dir, readTags: async () => ({}), isPublic: async () => true });

describe("radio playlists", () => {
  it("reads .pls, .m3u and .xspf stream addresses in order, http(s) only", () => {
    expect(parseList("[playlist]\nFile2=http://b/2\nTitle2=Two\nFile1=http://a/1\nFile3=file:///x\n", "http://x/")).toEqual(
      { kind: "list", title: "", entries: [{ url: "http://a/1", title: "" }, { url: "http://b/2", title: "Two" }] });
    expect(parseList("#EXTM3U\n#EXTINF:-1,Jazz\nhttp://a/s\nrelative/s2\n", "http://x/l/list.m3u")).toEqual(
      { kind: "list", title: "", entries: [{ url: "http://a/s", title: "Jazz" }, { url: "http://x/l/relative/s2", title: "" }] });
    expect(parseList(`<?xml version="1.0"?><playlist><title>T &amp; U</title><trackList><track><location>http://a/s</location>` +
                     `<title>One</title></track></trackList></playlist>`, "http://x/")).toEqual(
      { kind: "list", title: "T & U", entries: [{ url: "http://a/s", title: "One" }] });
    expect(parseList("<html><body>not a list</body></html>", "http://x/")).toBeNull();
  });
  it("tells HLS from a list: live without #EXT-X-ENDLIST, a master by its variants", () => {
    expect(parseList("#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\ns.aac\n", "http://x/")).toMatchObject({ kind: "hls", live: true });
    expect(parseList("#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\ns.aac\n#EXT-X-ENDLIST\n", "http://x/")).toMatchObject({ kind: "hls", live: false });
    expect(parseList("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv/a.m3u8\n", "http://x/m.m3u8"))
      .toEqual({ kind: "hls", live: false, variants: ["http://x/v/a.m3u8"] });
  });
});

describe("a stream's first bytes", () => {
  it("declare a length: MP3 Xing, FLAC's total, a WAV's data size, an MP4 movie; a stream's do not", () => {
    expect(declaresLength(xingMp3(100))).toBe(true);
    expect(declaresLength(mp3Frames(20))).toBe(false);
    expect(declaresLength(adts(20))).toBe(false);
    const flac = (total: number) => { const b = Buffer.alloc(42); b.write("fLaC", 0, "latin1"); b[4] = 0; b[7] = 34; b.writeUInt32BE(total, 22); return b; };
    expect(declaresLength(flac(441000))).toBe(true);
    expect(declaresLength(flac(0))).toBe(false);
    const wav = (size: number) => {
      const b = Buffer.alloc(44); b.write("RIFF", 0, "latin1"); b.writeUInt32LE(size === 0xffffffff ? size : size + 36, 4);
      b.write("WAVE", 8, "latin1"); b.write("fmt ", 12, "latin1"); b.writeUInt32LE(16, 16); b.writeUInt32LE(176400, 28);
      b.write("data", 36, "latin1"); b.writeUInt32LE(size, 40); return b;
    };
    expect(declaresLength(wav(1000))).toBe(true);
    expect(declaresLength(wav(0xffffffff))).toBe(false);
    expect(bitrateOf(wav(0xffffffff))).toBe(176400 * 8);
    const mp4 = (dur: number) => {
      const ftyp = Buffer.alloc(16); ftyp.writeUInt32BE(16, 0); ftyp.write("ftypM4A ", 4, "latin1");
      const mvhd = Buffer.alloc(108); mvhd.writeUInt32BE(108, 0); mvhd.write("mvhd", 4, "latin1"); mvhd.writeUInt32BE(1000, 20); mvhd.writeUInt32BE(dur, 24);
      const moov = Buffer.alloc(8); moov.writeUInt32BE(116, 0); moov.write("moov", 4, "latin1");
      return Buffer.concat([ftyp, moov, mvhd]);
    };
    expect(declaresLength(mp4(180000))).toBe(true);
    expect(declaresLength(mp4(0))).toBe(false);
  });
  it("give the bit rate: MP3 frames, ADTS frames", () => {
    expect(bitrateOf(mp3Frames(5))).toBe(128000);
    expect(Math.abs(bitrateOf(adts(10)) - ADTS_BPS)).toBeLessThan(10);
    expect(bitrateOf(Buffer.alloc(100))).toBe(0);
  });
});

describe("whether a stream is live", () => {
  it("is a station at once by its marks: Icecast's headers, SHOUTcast's ICY status line", async () => {
    expect(await probeLive(`${base}/live-128-aac`)).toEqual({ live: true });
    expect(await probeLive(icyBase + "/")).toEqual({ live: true });
  });
  it("is a file at once by a length", async () => {
    expect(await probeLive(`${base}/file.mp3`)).toEqual({ live: false });
  });
  it("is no station when it arrives faster than real time: a server converting as it sends", async () => {
    const v = await probeLive(`${base}/transcode`);
    expect(v.live).toBe(false);
    const t0 = Date.now();
    expect(await v.later).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500);
  });
  it("is a station when it arrives at real time with no marks", async () => {
    const v = await probeLive(`${base}/unmarked`);
    expect(v.live).toBe(false);
    expect(await v.later).toBe(true);
  });
  it("is no station when its first bytes declare a length, at any rate", async () => {
    const v = await probeLive(`${base}/xing`);
    const t0 = Date.now();
    expect(await v.later).toBe(false);
    expect(Date.now() - t0).toBeLessThan(800);
  });
  it("never probes a row with a length, or one its source marked", () => {
    expect(mayBeLive({ url: `${base}/transcode`, duration: 215 })).toBe(false);
    expect(mayBeLive({ url: `${base}/transcode`, live: false })).toBe(false);
    expect(mayBeLive({ url: `${base}/transcode` })).toBe(true);
  });
});

describe("a pasted station", () => {
  it("is one live row named by icy-name, its site the artist and its site's icon the picture; never asked a range", async () => {
    ranges.length = 0;
    const w = made();
    const r = await w.pasted(`${base}/live-128-aac`);
    expect("song" in r && r.song).toMatchObject({ id: idOf(`${base}/live-128-aac`), source: "web", title: "Test Live [Test]",
                                                  channel: "127.0.0.1", live: true, duration: 0 });
    expect("song" in r && r.song.thumbnail).toMatch(/^file:.*\.png$/);
    expect(ranges.filter((x) => x.startsWith("/live-128-aac"))).toEqual([]);
    expect(await w.resolveStream!(idOf(`${base}/live-128-aac`), {})).toEqual({ url: `${base}/live-128-aac`, live: true });
    expect(await made().resolveStream!(idOf(`${base}/live-128-aac`), {})).toEqual({ url: `${base}/live-128-aac` });
  });
  it("with an audio extension, refusing a range, is asked plainly", async () => {
    const r = await made().pasted(`${base}/station.mp3`);
    expect("song" in r && r.song).toMatchObject({ title: "Test Live [Test]", live: true });
  });
  it("is never a song's copy in Add audio", async () => {
    const w = made();
    const r = await readLink(`${base}/station.mp3`, { youtubeRow: async () => null, catalogues: () => [], searchCatalogue: async () => [],
                                                     log: () => {}, audioLink: async (u) => w.audioLink(u) });
    expect(r).toEqual({ error: "notALink" });
  });
  it("from a .pls: its first stream that answers, under the list's address", async () => {
    const w = made();
    const r = await w.pasted(`${base}/radio.pls`);
    expect("song" in r && r.song).toMatchObject({ id: idOf(`${base}/radio.pls`), title: "Test Live [Test]", live: true, pageUrl: `${base}/radio.pls` });
    expect(await w.resolveStream!(idOf(`${base}/radio.pls`), {})).toEqual({ url: `${base}/live-128-aac`, live: true });
  });
  it("from an .m3u and an .xspf", async () => {
    for (const l of ["radio.m3u", "radio.xspf"]) {
      const r = await made().pasted(`${base}/${l}`);
      expect("song" in r && r.song).toMatchObject({ id: idOf(`${base}/${l}`), live: true, title: "Test Live [Test]" });
    }
  });
  it("from HLS: live without an end, a master by its first variant, an ended one a song", async () => {
    const w = made();
    const at = async (p: string) => { const r = await w.pasted(`${base}/${p}`); return "song" in r ? r.song : null; };
    expect(await at("live.m3u8")).toMatchObject({ live: true, pageUrl: `${base}/live.m3u8` });
    expect(await at("master.m3u8")).toMatchObject({ live: true });
    expect((await at("vod.m3u8"))?.live).toBeUndefined();
    expect(await w.resolveStream!(idOf(`${base}/live.m3u8`), {}))
      .toEqual({ url: `${base}/live.m3u8`, mime: "application/vnd.apple.mpegurl", live: true });
  });
  it("that does not answer says so in one line", async () => {
    const why = (a: string) => made().pasted(a).then(() => "", (e) => pastedLine(String(e.message)));
    expect(await why(`${base}/dead.pls`)).toBe("The site did not answer.");
    expect(await why(`${base}/missing.pls`)).toBe("No music found on this page.");
    expect(await why(`${base}/blocked-page`)).toBe("This site does not allow melo to read the page.");
  });
});
