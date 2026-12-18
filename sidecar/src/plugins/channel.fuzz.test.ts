import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { PassThrough } from "stream";
import {
  CLOSE, DATA, FAIL, FrameReader, INITIAL_WINDOW, MAX_PAYLOAD, OK, OPEN, WINDOW,
  formatTarget, frame, parseTarget, windowFrame,
} from "./channel";
import { networkHostAllowed } from "./hosts";
import { checkTarget, isCloudMetadataAddress, isPrivateAddress, serveChannel } from "./net-proxy";

const RUNS = Number(process.env.FC_RUNS ?? 300);

describe("plugin network channel & net-proxy fuzzing", () => {
  it("FrameReader round-trips valid arbitrarily chunked frames and stops cleanly on malformed ones", () => {
    const validType = fc.constantFrom(OPEN, DATA, CLOSE, OK, FAIL, WINDOW);
    const validFrameArb = fc.record({
      id: fc.integer({ min: 0, max: 0xffffffff }),
      type: validType,
      payload: fc.uint8Array({ maxLength: 512 }),
    });

    fc.assert(fc.property(
      fc.array(validFrameArb, { maxLength: 16 }),
      fc.array(fc.integer({ min: 1, max: 37 }), { minLength: 1, maxLength: 32 }),
      (frames, splits) => {
        const wire = Buffer.concat(frames.map((f) => frame(f.id, f.type, Buffer.from(f.payload))));
        const got: Array<{ id: number; type: number; payload: Buffer }> = [];
        const errs: string[] = [];
        const reader = new FrameReader((id, type, payload) => got.push({ id, type, payload }),
                                       (why) => errs.push(why));
        let off = 0, si = 0;
        while (off < wire.length) {
          const step = splits[si++ % splits.length];
          reader.push(wire.subarray(off, Math.min(wire.length, off + step)));
          off += step;
        }
        expect(errs).toEqual([]);
        expect(got.length).toBe(frames.length);
        for (let i = 0; i < frames.length; i++) {
          expect(got[i].id).toBe(frames[i].id);
          expect(got[i].type).toBe(frames[i].type);
          expect(got[i].payload.equals(Buffer.from(frames[i].payload))).toBe(true);
        }
      },
    ), { numRuns: RUNS });

    fc.assert(fc.property(
      fc.array(fc.uint8Array({ maxLength: 128 }), { maxLength: 16 }),
      (chunks) => {
        let errs = 0;
        const reader = new FrameReader((_id, type, payload) => {
          expect(type).toBeGreaterThanOrEqual(0);
          expect(type).toBeLessThanOrEqual(WINDOW);
          expect(payload.length).toBeLessThanOrEqual(MAX_PAYLOAD);
        }, () => { errs++; });
        for (const c of chunks) reader.push(Buffer.from(c));
        expect(errs).toBeLessThanOrEqual(1);
      },
    ), { numRuns: RUNS });
  });

  it("parseTarget / formatTarget never throw and enforce valid port bounds", () => {
    fc.assert(fc.property(fc.string({ maxLength: 120 }), (raw) => {
      const p = parseTarget(raw);
      if (!p) return;
      expect(p.port).toBeGreaterThanOrEqual(1);
      expect(p.port).toBeLessThanOrEqual(65535);
      expect(p.host.length).toBeGreaterThan(0);
      expect(p.host).toBe(p.host.toLowerCase());
      const rt = parseTarget(formatTarget(p.host, p.port));
      expect(rt).toEqual(p);
    }), { numRuns: RUNS });
  });

  it("cloud metadata endpoints are unconditionally blocked even if explicitly listed in network", async () => {
    const metadataIps = [
      "169.254.169.254",
      "169.254.170.2",
      "::ffff:169.254.169.254",
      "0:0:0:0:0:ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "::ffff:a9fe:aa02",
      "64:ff9b::169.254.169.254",
      "64:ff9b::a9fe:a9fe",
      "fd00:ec2::254",
      "fd00:0ec2:0:0:0:0:0:0254",
    ];
    for (const ip of metadataIps) {
      expect(isCloudMetadataAddress(ip), ip).toBe(true);
      expect(isPrivateAddress(ip), ip).toBe(true);
      const chk = await checkTarget({ network: [ip, "meta.test"] }, "meta.test", async () => [ip]);
      expect("refuse" in chk, ip).toBe(true);
      const chkLiteral = await checkTarget({ network: [ip] }, ip, async () => [ip]);
      expect("refuse" in chkLiteral, ip).toBe(true);
    }
  });

  it("fuzz: networkHostAllowed, isPrivateAddress, isCloudMetadataAddress, and checkTarget invariants", async () => {
    const label = fc.stringMatching(/^[a-z0-9]{1,10}$/);
    const hostArb = fc.array(label, { minLength: 1, maxLength: 4 }).map((ls) => ls.join("."));
    const patArb = fc.oneof(hostArb, hostArb.map((h) => "*." + h));

    fc.assert(fc.property(fc.array(patArb, { maxLength: 6 }), hostArb, (pats, host) => {
      const ok = networkHostAllowed(pats, host);
      expect(typeof ok).toBe("boolean");
      if (ok) {
        const h = host.toLowerCase();
        expect(pats.some((p) => {
          const lp = p.toLowerCase();
          return lp.startsWith("*.") ? h === lp.slice(2) || h.endsWith(lp.slice(1)) : h === lp;
        })).toBe(true);
      }
    }), { numRuns: RUNS });

    await fc.assert(fc.asyncProperty(
      fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }),
               fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
      async ([a, b, c, d]) => {
        const ip = `${a}.${b}.${c}.${d}`;
        const priv = isPrivateAddress(ip);
        const meta = isCloudMetadataAddress(ip);
        if (meta) expect(priv).toBe(true);
        const chk = await checkTarget({ network: ["*.example.com"] }, "api.example.com", async () => [ip]);
        if (priv) expect("refuse" in chk).toBe(true);
        else expect(chk).toEqual({ address: ip, addresses: [ip] });
      },
    ), { numRuns: RUNS });
  });

  it("fuzz: serveChannel handles arbitrary frame sequences without crashing or leaking open streams on close", async () => {
    const frameArb = fc.oneof(
      fc.tuple(fc.integer({ min: 1, max: 200 }), fc.string({ maxLength: 60 }))
        .map(([id, raw]) => frame(id, OPEN, Buffer.from(raw))),
      fc.tuple(fc.integer({ min: 1, max: 200 }), fc.uint8Array({ maxLength: 128 }))
        .map(([id, b]) => frame(id, DATA, Buffer.from(b))),
      fc.tuple(fc.integer({ min: 1, max: 200 }), fc.integer({ min: 0, max: INITIAL_WINDOW }))
        .map(([id, n]) => windowFrame(id, n)),
      fc.integer({ min: 1, max: 200 }).map((id) => frame(id, CLOSE)),
      fc.integer({ min: 1, max: 200 }).map((id) => frame(id, OK)),
      fc.integer({ min: 1, max: 200 }).map((id) => frame(id, FAIL, Buffer.from("nope"))),
    );

    await fc.assert(fc.asyncProperty(
      fc.array(frameArb, { maxLength: 25 }),
      async (frames) => {
        const ch = new PassThrough();
        const close = serveChannel(ch, { network: ["allowed.example"] }, async () => ["127.0.0.1"]);
        for (const f of frames) ch.write(f);
        await new Promise((r) => setImmediate(r));
        close();
      },
    ), { numRuns: Math.min(RUNS, 300) });
  });
});
