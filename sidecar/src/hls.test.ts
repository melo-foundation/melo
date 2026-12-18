import { describe, it, expect, afterAll } from "vitest";
import http from "node:http";
import { isHlsUrl, isHlsType, isHlsSource, noteStreamType, parsePlaylist, edgeSlices, renderSlice, openHls, partRange, mapUri,
         type Media } from "./hls";

const BASE = "https://cdn.example/a/aac_160k/x/playlist.m3u8?sig=1";

const media = (n: number, dur = 10, extra = "", seg = (i: number) => `data${String(i).padStart(3, "0")}.m4s?sig=1`) => [
  "#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-TARGETDURATION:10", "#EXT-X-PLAYLIST-TYPE:VOD",
  '#EXT-X-MAP:URI="init.mp4?sig=1"', extra,
  ...Array.from({ length: n }, (_, i) => [`#EXTINF:${dur},`, seg(i)]).flat(),
  "#EXT-X-ENDLIST", "",
].filter((l) => l !== "").join("\n");

const asMedia = (m: ReturnType<typeof parsePlaylist>): Media => {
  if (m.kind !== "media") throw new Error("expected a media playlist");
  return m;
};

describe("isHlsUrl", () => {
  it("knows a playlist by its path", () => {
    expect(isHlsUrl(BASE)).toBe(true);
    expect(isHlsUrl("https://rr1.googlevideo.com/videoplayback?mime=audio%2Fwebm")).toBe(false);
    expect(isHlsUrl("https://cdn.example/a.m4a?x=.m3u8")).toBe(false);
    expect(isHlsUrl("not a url")).toBe(false);
  });
});

describe("isHlsType", () => {
  it("knows the HLS content types, with or without parameters", () => {
    for (const t of ["application/vnd.apple.mpegurl", "audio/mpegurl", "application/x-mpegurl",
                     "audio/x-mpegurl", "Application/VND.Apple.MpegURL; charset=utf-8"])
      expect(isHlsType(t)).toBe(true);
    for (const t of ["audio/mp4", "audio/mpeg", "text/plain", "", null, undefined]) expect(isHlsType(t)).toBe(false);
  });
});

describe("parsePlaylist", () => {
  it("reads an fMP4 media playlist with its map, relative and absolute URIs", () => {
    const m = asMedia(parsePlaylist(media(3, 9.5, "", (i) => i === 1 ? "https://other.example/s1.m4s" : `s${i}.m4s`), BASE));
    expect(m.ended).toBe(true);
    expect(m.segments.map((s) => s.uri)).toEqual([
      "https://cdn.example/a/aac_160k/x/s0.m4s", "https://other.example/s1.m4s", "https://cdn.example/a/aac_160k/x/s2.m4s"]);
    expect(m.segments[2].dur).toBe(9.5);
    expect(m.segments[2].map).toBe('#EXT-X-MAP:URI="https://cdn.example/a/aac_160k/x/init.mp4?sig=1"');
    expect(m.segments.map((s) => s.seq)).toEqual([0, 1, 2]);
  });

  it("reads MPEG-TS segments and the media sequence", () => {
    const text = ["#EXTM3U", "#EXT-X-TARGETDURATION:6", "#EXT-X-MEDIA-SEQUENCE:40",
                  "#EXTINF:6.0,", "/ts/a.ts", "#EXTINF:6.0,", "b.ts", "#EXT-X-ENDLIST"].join("\n");
    const m = asMedia(parsePlaylist(text, BASE));
    expect(m.segments.map((s) => [s.uri, s.seq, s.map])).toEqual([
      ["https://cdn.example/ts/a.ts", 40, undefined], ["https://cdn.example/a/aac_160k/x/b.ts", 41, undefined]]);
  });

  it("carries an AES-128 key to every segment after it, and NONE ends it", () => {
    const text = ["#EXTM3U", "#EXT-X-TARGETDURATION:6", '#EXT-X-KEY:METHOD=AES-128,URI="k1.key"',
                  "#EXTINF:6,", "a.ts", "#EXTINF:6,", "b.ts", "#EXT-X-KEY:METHOD=NONE", "#EXTINF:6,", "c.ts",
                  "#EXT-X-ENDLIST"].join("\n");
    const m = asMedia(parsePlaylist(text, BASE));
    expect(m.segments.map((s) => s.key)).toEqual([
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example/a/aac_160k/x/k1.key"',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example/a/aac_160k/x/k1.key"', undefined]);
  });

  it("refuses a key only a DRM system can open", () => {
    const text = media(2, 10, '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"');
    expect(() => parsePlaylist(text, BASE)).toThrow(/DRM/);
  });

  it("gives every byte range its offset", () => {
    const text = ["#EXTM3U", "#EXT-X-TARGETDURATION:6", "#EXTINF:6,", "#EXT-X-BYTERANGE:100@0", "all.ts",
                  "#EXTINF:6,", "#EXT-X-BYTERANGE:50", "all.ts", "#EXT-X-ENDLIST"].join("\n");
    const m = asMedia(parsePlaylist(text, BASE));
    expect(m.segments.map((s) => s.tags)).toEqual([
      ["#EXTINF:6,", "#EXT-X-BYTERANGE:100@0"], ["#EXTINF:6,", "#EXT-X-BYTERANGE:50@100"]]);
  });

  it("knows a live playlist by its missing end", () => {
    expect(asMedia(parsePlaylist(media(2).replace("#EXT-X-ENDLIST", ""), BASE)).ended).toBe(false);
  });

  it("drops tags it does not use, with any URI in them", () => {
    const m = asMedia(parsePlaylist(media(1, 10, '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="p.m4s"\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z'), BASE));
    expect(m.header).toEqual(["#EXT-X-VERSION:7", "#EXT-X-TARGETDURATION:10"]);
    expect(m.segments[0].tags).toEqual(["#EXTINF:10,"]);
  });

  it("refuses what is not a playlist, or has no segments", () => {
    expect(() => parsePlaylist("<html>", BASE)).toThrow(/not an HLS playlist/);
    expect(() => parsePlaylist(media(0), BASE)).toThrow(/no segments/);
  });

  describe("a master playlist", () => {
    it("takes the default audio rendition", () => {
      const text = ["#EXTM3U",
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en",DEFAULT=NO,URI="audio/en.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="main",DEFAULT=YES,URI="audio/main.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=800000,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="a"', "v/720.m3u8"].join("\n");
      expect(parsePlaylist(text, BASE)).toEqual({ kind: "master", variant: "https://cdn.example/a/aac_160k/x/audio/main.m3u8" });
    });

    it("takes an audio-only variant over the video ones", () => {
      const text = ["#EXTM3U",
        '#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="avc1.4d401f,mp4a.40.2"', "v/low.m3u8",
        '#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.2"', "https://a.example/aac.m3u8"].join("\n");
      expect(parsePlaylist(text, BASE)).toEqual({ kind: "master", variant: "https://a.example/aac.m3u8" });
    });

    it("takes the smallest variant when every one has video", () => {
      const text = ["#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=900000", "hi.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=300000", "lo.m3u8"].join("\n");
      expect(parsePlaylist(text, BASE)).toEqual({ kind: "master", variant: "https://cdn.example/a/aac_160k/x/lo.m3u8" });
    });
  });
});

describe("partRange", () => {
  it("names a segment's byte range and a map's, with or without its offset", () => {
    const m = parsePlaylist(["#EXTM3U", '#EXT-X-MAP:URI="all.mp4",BYTERANGE="700"', "#EXTINF:10,", "#EXT-X-BYTERANGE:1000@700", "all.mp4",
                             "#EXTINF:10,", "#EXT-X-BYTERANGE:500", "all.mp4", "#EXT-X-ENDLIST"].join("\n"), BASE) as Media;
    expect(m.segments.map((s) => partRange(s.tags))).toEqual(["bytes=700-1699", "bytes=1700-2199"]);
    expect(partRange(m.segments[0].map!)).toBe("bytes=0-699");
    expect(mapUri(m.segments[0].map!)).toBe("https://cdn.example/a/aac_160k/x/all.mp4");
    expect(partRange(["#EXTINF:10,"])).toBeUndefined();
  });
});

describe("edgeSlices", () => {
  const m = asMedia(parsePlaylist(media(27), BASE));

  it("takes enough segments to cover each end", () => {
    expect(edgeSlices(m, 15, 15)).toEqual({ head: [0, 2], tail: [25, 27] });
    expect(edgeSlices(m, 10, 5)).toEqual({ head: [0, 1], tail: [26, 27] });
  });

  it("covers a track shorter than the scan with every segment", () => {
    expect(edgeSlices(asMedia(parsePlaylist(media(2, 4), BASE)), 15, 15)).toEqual({ head: [0, 2], tail: [0, 2] });
  });
});

describe("renderSlice", () => {
  const link = (u: string) => `http://127.0.0.1:1/h/x/${encodeURIComponent(u)}`;

  it("writes one end as a finished playlist with its sequence, key and map, every URI a relay link", () => {
    const text = ["#EXTM3U", "#EXT-X-VERSION:6", "#EXT-X-TARGETDURATION:6", "#EXT-X-MEDIA-SEQUENCE:7",
                  '#EXT-X-MAP:URI="init.mp4"', '#EXT-X-KEY:METHOD=AES-128,URI="k.key"',
                  ...[0, 1, 2, 3].flatMap((i) => ["#EXTINF:6,", `s${i}.m4s`])].join("\n");
    const m = asMedia(parsePlaylist(text, BASE));
    const out = renderSlice(m, 2, 4, link).split("\n");
    expect(out).toEqual([
      "#EXTM3U", "#EXT-X-VERSION:6", "#EXT-X-TARGETDURATION:6", "#EXT-X-MEDIA-SEQUENCE:9", "#EXT-X-PLAYLIST-TYPE:VOD",
      `#EXT-X-KEY:METHOD=AES-128,URI="${link("https://cdn.example/a/aac_160k/x/k.key")}"`,
      `#EXT-X-MAP:URI="${link("https://cdn.example/a/aac_160k/x/init.mp4")}"`,
      "#EXTINF:6,", link("https://cdn.example/a/aac_160k/x/s2.m4s"),
      "#EXTINF:6,", link("https://cdn.example/a/aac_160k/x/s3.m4s"),
      "#EXT-X-ENDLIST",
    ]);
  });

  it("ends a key inside the slice with METHOD=NONE", () => {
    const text = ["#EXTM3U", "#EXT-X-TARGETDURATION:6", '#EXT-X-KEY:METHOD=AES-128,URI="k.key"', "#EXTINF:6,", "a.ts",
                  "#EXT-X-KEY:METHOD=NONE", "#EXTINF:6,", "b.ts", "#EXT-X-ENDLIST"].join("\n");
    const out = renderSlice(asMedia(parsePlaylist(text, BASE)), 0, 2, link);
    expect(out).toContain(`#EXTINF:6,\n${link("https://cdn.example/a/aac_160k/x/a.ts")}\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:6,`);
  });
});

describe("the relay's HLS", () => {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    const u = req.url ?? "";
    hits.push(u);
    if (u === "/master") { res.setHeader("content-type", "application/vnd.apple.mpegurl");
                           res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv/playlist.m3u8\n"); return; }
    if (u === "/v/playlist.m3u8") { res.end(media(5)); return; }
    if (u === "/v/live.m3u8") { res.end(media(5).replace("#EXT-X-ENDLIST", "")); return; }
    if (u === "/v/broken.m3u8") { res.end(media(2, 10, "", (i) => i ? "gone.m4s" : "data000.m4s?sig=1")); return; }
    if (u === "/v/init.mp4?sig=1") { res.end("I"); return; }
    if (u === "/plain.mp3") { res.setHeader("content-type", "audio/mpeg"); res.end("ID3"); return; }
    const m = /^\/v\/data00(\d)\.m4s/.exec(u);
    if (m) { res.end(m[1]); return; }
    res.writeHead(404); res.end();
  });
  const ready = new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
  afterAll(() => { server.close(); });
  const anyHost = async () => true;
  const uris = (text: string) => text.split("\n").filter((l) => l && !l.startsWith("#"))
    .concat([...text.matchAll(/URI="([^"]+)"/g)].map((m) => m[1]));

  it("serves each end as a playlist of relay links that fetch the real parts", async () => {
    const port = await ready;
    const scan = await openHls(`http://127.0.0.1:${port}/master`, 15, 15, anyHost);
    try {
      const head = await (await fetch(scan.head)).text();
      const tail = await (await fetch(scan.tail!)).text();
      for (const u of [...uris(head), ...uris(tail)]) expect(u).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/h\//);
      const parts = async (t: string) => (await Promise.all(uris(t).map(async (u) => (await fetch(u)).text()))).join("");
      expect(await parts(head)).toBe("01I");
      expect(await parts(tail)).toBe("34I");
      expect(head).toContain("#EXT-X-ENDLIST");
      expect(scan.error()).toBeUndefined();
    } finally { scan.close(); }
    expect((await fetch(scan.head)).status).toBe(404);
  });

  it("serves a live playlist's start only", async () => {
    const port = await ready;
    const scan = await openHls(`http://127.0.0.1:${port}/v/live.m3u8`, 15, 15, anyHost);
    try {
      expect(scan.tail).toBeUndefined();
      expect(await (await fetch(scan.head)).text()).toContain("#EXT-X-ENDLIST");
    } finally { scan.close(); }
  });

  it("names a failed part's status", async () => {
    const port = await ready;
    const scan = await openHls(`http://127.0.0.1:${port}/v/broken.m3u8`, 15, 15, anyHost);
    try {
      const all = uris(await (await fetch(scan.head)).text());
      const statuses = await Promise.all(all.map(async (u) => (await fetch(u)).status));
      expect(statuses.sort()).toEqual([200, 200, 502]);
      expect(scan.error()).toBe("HTTP 404");
    } finally { scan.close(); }
  });

  it("fetches nothing from a local address by default", async () => {
    const port = await ready;
    hits.length = 0;
    await expect(openHls(`http://127.0.0.1:${port}/master`, 15, 15)).rejects.toThrow(/local or private/);
    expect(hits).toHaveLength(0);
  });

  it("names a missing playlist's status", async () => {
    const port = await ready;
    await expect(openHls(`http://127.0.0.1:${port}/gone.m3u8`, 15, 15, anyHost)).rejects.toThrow(/HTTP 404/);
  });

  describe("isHlsSource", () => {
    it("takes the plugin's content type, then the path", async () => {
      noteStreamType("https://cdn.example/stream?id=1", "application/vnd.apple.mpegurl");
      expect(await isHlsSource("https://cdn.example/stream?id=1", anyHost)).toBe(true);
      noteStreamType("https://cdn.example/a.m3u8", "audio/mp4");
      expect(await isHlsSource("https://cdn.example/a.m3u8", anyHost)).toBe(true);
    });

    it("asks the server when a plugin named no type", async () => {
      const port = await ready;
      noteStreamType(`http://127.0.0.1:${port}/master`, undefined);
      noteStreamType(`http://127.0.0.1:${port}/plain.mp3`);
      expect(await isHlsSource(`http://127.0.0.1:${port}/master`, anyHost)).toBe(true);
      expect(await isHlsSource(`http://127.0.0.1:${port}/plain.mp3`, anyHost)).toBe(false);
    });

    it("asks nothing for a stream no plugin gave", async () => {
      const port = await ready;
      hits.length = 0;
      expect(await isHlsSource(`http://127.0.0.1:${port}/elsewhere`, anyHost)).toBe(false);
      expect(await isHlsSource("https://rr1.googlevideo.com/videoplayback?x=1", anyHost)).toBe(false);
      expect(hits).toHaveLength(0);
    });
  });
});
