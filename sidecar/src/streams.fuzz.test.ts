import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { needsStreamRelay } from "./streams";

// Property runs over the stream-URL check. The relay fetches a URL it says yes
// to with the stream's headers (cookies included), so a yes must mean a
// googlevideo host. FC_RUNS raises the count.
const RUNS = Number(process.env.FC_RUNS ?? 300);

const label = fc.stringMatching(/^[a-zA-Z0-9-]{1,8}$/);
const host = fc.oneof(
  fc.constantFrom("googlevideo.com", "r1---sn-a.googlevideo.com", "GOOGLEVIDEO.COM", "googlevideo.com.",
                  "evilgooglevideo.com", "googlevideo.com.evil.com", "googlevideo.co", "localhost", "127.0.0.1",
                  "[::1]", "xn--googlevideo-xyz.com", "googlevideo%2ecom", "googlevideo\u3002com", "googlevideo.com%00.evil"),
  fc.tuple(fc.array(label, { maxLength: 3 }), fc.constantFrom("googlevideo.com", "evil.com", "googlevideo.com.evil.com"))
    .map(([ls, tail]) => [...ls, tail].join(".")),
);
const url = fc.tuple(fc.constantFrom("https://", "http://", "HTTPS://", "ftp://", "file://", "ws://", "//", ""),
                     fc.constantFrom("", "user@", "googlevideo.com@", "a:b@", "x.googlevideo.com:443@"),
                     host, fc.constantFrom("", ":443", ":0", ":99999"), fc.constantFrom("/videoplayback?x=1", "", "#@evil.com", "\\@evil.com/"))
  .map((p) => p.join(""));

const isGoogleVideo = (h: string) => h === "googlevideo.com" || h.endsWith(".googlevideo.com");

// From the property run: ws://googlevideo.com/... was a yes.
describe("stream-URL check regressions", () => {
  it("says no to a googlevideo host on a non-web scheme", () => {
    for (const s of ["ws", "ftp", "file", "data"]) expect(needsStreamRelay(`${s}://r1.googlevideo.com/videoplayback`)).toBe(false);
    expect(needsStreamRelay("https://r1.googlevideo.com/videoplayback")).toBe(true);
    expect(needsStreamRelay("http://r1.googlevideo.com/videoplayback")).toBe(true);
  });
});

describe("stream-URL check, any input", () => {
  it("never throws, and says yes only for a googlevideo host", () => {
    fc.assert(fc.property(fc.oneof(url, fc.string()), (u) => {
      const yes = needsStreamRelay(u);
      if (!yes) return;
      const parsed = new URL(u);
      expect(isGoogleVideo(parsed.hostname)).toBe(true);
      expect(["https:", "http:"]).toContain(parsed.protocol);
    }), { numRuns: RUNS });
  }, 600_000);
});
