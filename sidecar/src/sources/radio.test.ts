import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { firstEntry, makeRadioSource } from "./radio";

let server: Server, base = "";
const seen: string[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(req.url!);
    const u = req.url!;
    if (u === "/stream") { res.writeHead(200, { "content-type": "audio/mpeg", "icy-name": "Jazz FM" }); res.write("x"); return; }
    if (u === "/list.pls") { res.writeHead(200, { "content-type": "audio/x-scpls" }); res.end(`[playlist]\nFile1=${base}/stream\nTitle1=J\n`); return; }
    if (u === "/list.m3u") { res.writeHead(200, { "content-type": "audio/x-mpegurl" }); res.end(`#EXTM3U\n#EXTINF:-1,J\n${base}/stream\n`); return; }
    if (u === "/live.m3u8") { res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }); res.end("#EXTM3U\n#EXT-X-VERSION:3\n"); return; }
    if (u === "/page") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html></html>"); return; }
    if (u.startsWith("/json/stations/search")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ stationuuid: "u1", name: " Jazz 24 ", url_resolved: `${base}/stream`, country: "US", tags: "jazz,smooth" },
                              { stationuuid: "u2", name: "Bad", url_resolved: "", country: "", tags: "" }]));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));

const radio = () => makeRadioSource({ directory: () => base, userAgent: "melo/test" });

describe("a playlist's first entry", () => {
  it("reads .pls and .m3u", () => {
    expect(firstEntry("[playlist]\nNumberOfEntries=2\nFile1=http://a/1\nFile2=http://a/2\n")).toBe("http://a/1");
    expect(firstEntry("#EXTM3U\n#EXTINF:-1,X\nhttp://a/1\nhttp://a/2\n")).toBe("http://a/1");
    expect(firstEntry("nothing here")).toBeNull();
  });
});

describe("a radio station", () => {
  it("plays a stream address, named by its icy-name", async () => {
    const r = radio();
    expect(await r.check!({ address: `${base}/stream` })).toEqual({ ok: true, account: "Jazz FM" });
    expect(await r.resolveStream!("saved", { address: `${base}/stream` })).toEqual({ url: `${base}/stream`, live: true, title: "Jazz FM" });
  });

  it("takes a playlist's first entry", async () => {
    const r = radio();
    expect(await r.check!({ address: `${base}/list.pls` })).toEqual({ ok: true, account: "Jazz FM" });
    expect((await r.resolveStream!("saved", { address: `${base}/list.m3u` }) as any).url).toBe(`${base}/stream`);
  });

  it("plays an HLS address as HLS", async () => {
    expect(await radio().resolveStream!("saved", { address: `${base}/live.m3u8` })).toEqual({ url: `${base}/live.m3u8`, live: true });
  });

  it("the name typed wins over icy-name", async () => {
    expect(await radio().check!({ address: `${base}/stream`, name: "My jazz" })).toEqual({ ok: true, account: "My jazz" });
  });

  it("refuses a web page", async () => {
    await expect(radio().check!({ address: `${base}/page` })).rejects.toThrow("No radio station at that address.");
  });

  it("with no address it searches stations only", async () => {
    expect(await radio().check!({})).toEqual({ ok: true });
  });

  it("searches radio-browser.info by name and plays what it found", async () => {
    const r = radio();
    const rows = (await r.search!("jazz", {}, {}) as any).tracks;
    expect(rows).toEqual([{ id: "rb:u1", source: "radio", title: "Jazz 24", channel: "US · jazz, smooth", thumbnail: "", live: true }]);
    expect(seen.some((u) => u.startsWith("/json/stations/search?name=jazz&"))).toBe(true);
    expect(await r.resolveStream!("rb:u1", {})).toEqual({ url: `${base}/stream`, title: "Jazz 24", live: true });
  });

  it("lists the station typed in first, with a search that matches it", async () => {
    const rows = (await radio().search!("my", { address: `${base}/stream`, name: "My jazz" }, {}) as any).tracks;
    expect(rows[0]).toMatchObject({ id: "saved", title: "My jazz" });
  });
});
