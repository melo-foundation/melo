import { describe, it, expect } from "vitest";
import { liveMark, looksLive, mayBeLive } from "./live-stream";

const h = (o: Record<string, string>) => new Headers(o);

describe("live streams", () => {
  it("knows a station by its protocol's marks: icy headers, an Icecast or SHOUTcast server", () => {
    expect(looksLive(200, h({ "content-type": "audio/mpeg", "icy-name": "Jazz" }))).toBe(true);
    expect(looksLive(200, h({ "content-type": "text/plain", "icy-metaint": "16000" }))).toBe(true);
    expect(looksLive(200, h({ "content-type": "audio/aac", server: "Icecast 2.4.0-kh22" }))).toBe(true);
    expect(looksLive(200, h({ "content-type": "audio/mpeg", server: "SHOUTcast Distributed Network Audio Server" }))).toBe(true);
  });
  it("leaves audio with no length, no ranges and no marks to the rate test: a station or a server converting", () => {
    expect(liveMark(200, h({ "content-type": "audio/aacp" }))).toBe("unknown");
    expect(liveMark(200, h({ "content-type": "application/ogg", "accept-ranges": "none" }))).toBe("unknown");
    expect(looksLive(200, h({ "content-type": "audio/mpeg" }))).toBe(false);
  });
  it("takes a file for a file: a length, a range, ranges offered, a ranged answer, HLS, or not audio", () => {
    expect(liveMark(200, h({ "content-type": "audio/mpeg", "content-length": "123" }))).toBe("file");
    expect(liveMark(206, h({ "content-type": "audio/mpeg", "icy-name": "x" }))).toBe("file");
    expect(liveMark(200, h({ "content-type": "audio/mpeg", "accept-ranges": "bytes" }))).toBe("file");
    expect(liveMark(200, h({ "content-type": "application/vnd.apple.mpegurl" }))).toBe("file");
    expect(liveMark(200, h({ "content-type": "text/html" }))).toBe("file");
    expect(liveMark(404, h({ "icy-name": "x" }))).toBe("file");
  });
  it("probes only an http stream with no length that is not marked and not HLS", () => {
    expect(mayBeLive({ url: "http://radio.example/stream" })).toBe(true);
    expect(mayBeLive({ url: "http://radio.example/stream", duration: 0 })).toBe(true);
    expect(mayBeLive({ url: "http://radio.example/a.mp3", duration: 200 })).toBe(false);
    expect(mayBeLive({ url: "http://radio.example/stream", live: true })).toBe(false);
    expect(mayBeLive({ url: "http://radio.example/stream", live: false })).toBe(false);
    expect(mayBeLive({ url: "https://cdn.example/live.m3u8" })).toBe(false);
    expect(mayBeLive({ url: "file:///x.mp3" })).toBe(false);
  });
});
