import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { clientRange, byteCount, openHead } from "./stream-relay";

// Property runs over the relay's answer to a player's Range. FC_RUNS raises the count.
const RUNS = Number(process.env.FC_RUNS ?? 300);

const digits = fc.oneof(fc.nat({ max: 1e7 }).map(String), fc.stringMatching(/^[0-9]{1,25}$/));
const header = fc.oneof(
  fc.tuple(fc.constantFrom("bytes=", "BYTES=", "bytes= ", "x bytes="), digits, fc.constantFrom("-", "--", ""),
           fc.option(digits, { nil: "" }), fc.constantFrom("", ",0-1", " ", "x"))
    .map((p) => p.join("")),
  fc.string(), fc.constant(undefined));

describe("relay range answers, any input", () => {
  it("parses any Range header to a forward range, none, or inverted", () => {
    fc.assert(fc.property(header, (h) => {
      const r = clientRange(h);
      if (r === null || r === "inverted") return;
      expect(r.start).toBeLessThanOrEqual(r.end);
    }), { numRuns: RUNS });
  }, 600_000);

  it("answers 416 exactly when the range starts at or past the end, else a consistent 206 or 200", () => {
    const size = fc.oneof(fc.nat({ max: 1e7 }), fc.constant(Number.MAX_SAFE_INTEGER), fc.constant(0));
    fc.assert(fc.property(fc.boolean(), fc.nat({ max: 2e7 }), fc.option(fc.nat({ max: 2e7 }), { nil: Infinity }), size,
      (ranged, start, endRaw, total) => {
        const end = Math.max(start, endRaw);
        const { status, headers } = openHead(ranged, start, end, total);
        if (ranged && start >= total) {
          expect(status).toBe(416);
          expect(headers["content-range"]).toBe(`bytes */${total}`);
          return;
        }
        const len = byteCount(headers["content-length"]);
        expect(len).toBeDefined();
        if (!ranged) { expect(status).toBe(200); expect(len).toBe(total); return; }
        expect(status).toBe(206);
        const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers["content-range"])!;
        expect(m).not.toBeNull();
        const [s, l, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
        expect(s).toBe(start);
        expect(l).toBeLessThan(t);
        expect(len).toBe(l - s + 1);
        expect(len!).toBeGreaterThan(0);
      }), { numRuns: RUNS });
  }, 600_000);

  // RFC 9110 14.1.1: a last byte before the first makes the range invalid
  it("calls a range ending before it starts inverted", () => {
    expect(clientRange("bytes=100-50")).toBe("inverted");
    expect(clientRange("bytes=5-5")).toEqual({ start: 5, end: 5 });
    expect(clientRange("bytes=5-")).toEqual({ start: 5, end: Infinity });
  });
});
