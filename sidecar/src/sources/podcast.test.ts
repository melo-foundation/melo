import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { parseFeed, makePodcastSource } from "./podcast";

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
  <title><![CDATA[Song Exploder]]></title>
  <itunes:image href="https://img.example.com/show.jpg"/>
  <item>
    <title>Björk &amp; friends</title>
    <guid isPermaLink="false">ep-2</guid>
    <enclosure url="https://cdn.example.com/2.mp3" type="audio/mpeg" length="1"/>
    <itunes:duration>01:02:03</itunes:duration>
    <pubDate>Tue, 02 Dec 2026 10:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Episode one</title>
    <enclosure url="https://cdn.example.com/1.mp3" type="audio/mpeg"/>
    <itunes:duration>754</itunes:duration>
    <itunes:image href="https://img.example.com/1.jpg"/>
  </item>
  <item><title>No audio</title></item>
</channel></rss>`;

let server: Server, base = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/feed.xml") { res.writeHead(200, { "content-type": "application/rss+xml" }); res.end(RSS); return; }
    if (req.url === "/page") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html></html>"); return; }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("a podcast feed", () => {
  it("reads its title and the episodes that have audio", () => {
    const f = parseFeed(RSS)!;
    expect(f.title).toBe("Song Exploder");
    expect(f.episodes).toEqual([
      { id: "ep-2", title: "Björk & friends", url: "https://cdn.example.com/2.mp3", duration: 3723,
        image: "https://img.example.com/show.jpg", at: Date.UTC(2026, 11, 2, 10) },
      { id: "https://cdn.example.com/1.mp3", title: "Episode one", url: "https://cdn.example.com/1.mp3", duration: 754,
        image: "https://img.example.com/1.jpg" }]);
    expect(parseFeed("<html></html>")).toBeNull();
  });

  it("says the show and how many episodes", async () => {
    const p = makePodcastSource({ userAgent: "melo/test" });
    expect(await p.check!({ feed: `${base}/feed.xml` })).toEqual({ ok: true, account: "Song Exploder · 2 episodes" });
    await expect(p.check!({ feed: `${base}/page` })).rejects.toThrow("No podcast at that address.");
    await expect(p.check!({})).rejects.toThrow("Enter the feed's address.");
  });

  it("lists its episodes newest first, searches them, and plays one", async () => {
    const p = makePodcastSource({ userAgent: "melo/test" });
    const all = (await p.search!("", { feed: `${base}/feed.xml` }, {}) as any).tracks;
    expect(all.map((t: any) => [t.id, t.title, t.channel, t.duration])).toEqual([
      ["ep-2", "Björk & friends", "Song Exploder", 3723], ["https://cdn.example.com/1.mp3", "Episode one", "Song Exploder", 754]]);
    expect((await p.search!("one", { feed: `${base}/feed.xml` }, {}) as any).tracks.map((t: any) => t.id))
      .toEqual(["https://cdn.example.com/1.mp3"]);
    expect(await p.resolveStream!("ep-2", { feed: `${base}/feed.xml` })).toEqual({ url: "https://cdn.example.com/2.mp3" });
  });
});
