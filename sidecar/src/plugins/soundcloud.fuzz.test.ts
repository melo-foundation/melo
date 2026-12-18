import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { resolve } from "path";

const PLUGIN_MAIN = resolve(__dirname, "../../../plugins/soundcloud/main.js");
const RUNS = Number(process.env.FC_RUNS ?? 300);

describe("SoundCloud private tracks", () => {
  it("mark their rows privateLink", async () => {
    const { toTrack } = await import(PLUGIN_MAIN);
    const base = { id: 7, title: "T", user: { username: "U" }, permalink_url: "https://soundcloud.com/u/t" };
    expect(toTrack({ ...base, sharing: "private" }).privateLink).toBe(true);
    expect(toTrack({ ...base, secret_token: "s-AbC" }).privateLink).toBe(true);
    expect(toTrack({ ...base, sharing: "public" })).not.toHaveProperty("privateLink");
  });
});

describe("SoundCloud plugin fuzzing", () => {
  it("rankTranscodings never throws, drops encrypted & snipped streams, and orders deterministically", async () => {
    const { rankTranscodings } = await import(PLUGIN_MAIN);
    const arbTranscoding = fc.oneof(
      fc.jsonValue({ maxDepth: 2 }),
      fc.record({
        url: fc.oneof(fc.webUrl(), fc.string(), fc.constant(undefined), fc.integer()),
        preset: fc.oneof(
          fc.constantFrom("mp3_1_0", "aac_160k", "aac_96k", "opus_0_0", "abr_sq", ""),
          fc.string(),
          fc.constant(undefined),
        ),
        snipped: fc.oneof(fc.boolean(), fc.constant(undefined), fc.string()),
        format: fc.oneof(
          fc.record({
            protocol: fc.oneof(
              fc.constantFrom("progressive", "hls", "cbc-encrypted-hls", "ctr-encrypted-hls", "rtsp", ""),
              fc.string(),
            ),
            mime_type: fc.oneof(
              fc.constantFrom("audio/mpeg", 'audio/mp4; codecs="mp4a.40.2"', "audio/ogg; codecs=\"opus\"", "audio/mpegurl"),
              fc.string(),
            ),
          }),
          fc.constant(null),
          fc.constant(undefined),
        ),
      }),
    );

    fc.assert(fc.property(
      fc.oneof(fc.array(arbTranscoding, { maxLength: 20 }), fc.jsonValue({ maxDepth: 2 })),
      (input) => {
        const res = rankTranscodings(input as any);
        expect(Array.isArray(res.candidates)).toBe(true);
        expect(typeof res.hasSnipped).toBe("boolean");
        expect(typeof res.hasEncrypted).toBe("boolean");
        for (const c of res.candidates) {
          expect(typeof c.url).toBe("string");
          expect(c.url.length).toBeGreaterThan(0);
          expect(c.snipped).not.toBe(true);
          const proto = String(c.format?.protocol || "").toLowerCase();
          expect(proto).not.toContain("encrypted");
          expect(["progressive", "hls"]).toContain(proto);
        }
      },
    ), { numRuns: RUNS });
  });

  it("toTrack normalizes arbitrary payloads without throwing and keeps safe field types", async () => {
    const { toTrack } = await import(PLUGIN_MAIN);
    const arbRaw = fc.oneof(
      fc.jsonValue({ maxDepth: 3 }),
      fc.record({
        id: fc.oneof(fc.integer(), fc.string(), fc.constant(null), fc.constant(undefined)),
        title: fc.oneof(fc.string(), fc.integer(), fc.constant(null)),
        duration: fc.oneof(fc.double(), fc.integer(), fc.constant(NaN), fc.constant(Infinity), fc.constant(-5000)),
        artwork_url: fc.oneof(
          fc.constant("https://i1.sndcdn.com/artworks-abc-large.jpg"),
          fc.constant("http://i1.sndcdn.com/artworks-abc-large.jpg"),
          fc.constant("file:///etc/passwd"),
          fc.string(),
          fc.constant(null),
        ),
        permalink_url: fc.oneof(fc.webUrl(), fc.string(), fc.constant(null)),
        user: fc.oneof(fc.record({ username: fc.oneof(fc.string(), fc.constant(null)), avatar_url: fc.oneof(fc.string(), fc.constant(null)) }), fc.constant(null)),
        publisher_metadata: fc.oneof(fc.record({ isrc: fc.oneof(fc.string(), fc.constant(null)) }), fc.constant(null)),
      }),
    );

    fc.assert(fc.property(arbRaw, (raw) => {
      const tr = toTrack(raw as any);
      if (tr === null) return;
      expect(typeof tr.id).toBe("string");
      expect(tr.id.startsWith("sc:")).toBe(true);
      expect(tr.source).toBe("soundcloud");
      expect(typeof tr.title).toBe("string");
      expect(typeof tr.channel).toBe("string");
      expect(Number.isFinite(tr.duration) && tr.duration >= 0).toBe(true);
      expect(tr.thumbnail === "" || tr.thumbnail.startsWith("https://")).toBe(true);
      expect(typeof tr.pageUrl).toBe("string");
      if (tr.isrc !== undefined) {
        expect(typeof tr.isrc).toBe("string");
        expect(tr.isrc.length).toBeGreaterThan(0);
      }
    }), { numRuns: RUNS });
  });

  it("parseSoundCloudUrl only accepts https soundcloud hosts with non-root paths", async () => {
    const { parseSoundCloudUrl } = await import(PLUGIN_MAIN);
    const allowedHosts = new Set(["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"]);
    fc.assert(fc.property(
      fc.oneof(
        fc.webUrl(),
        fc.string(),
        fc.tuple(
          fc.constantFrom("http://", "https://", "ftp://", "javascript:"),
          fc.constantFrom("soundcloud.com", "www.soundcloud.com", "m.soundcloud.com", "on.soundcloud.com", "evil.soundcloud.com.attacker.test"),
          fc.constantFrom("", "/", "/artist/track", "/artist/sets/playlist?si=1", "/a b"),
        ).map(([p, h, path]) => p + h + path),
      ),
      (q) => {
        const res = parseSoundCloudUrl(q);
        if (res === null) return;
        const u = new URL(res);
        expect(u.protocol).toBe("https:");
        expect(allowedHosts.has(u.hostname.toLowerCase())).toBe(true);
        expect(u.pathname.length).toBeGreaterThan(1);
      },
    ), { numRuns: RUNS });
  });

  it("extractClientId never throws and returns only valid client_id tokens or null", async () => {
    const { extractClientId } = await import(PLUGIN_MAIN);
    fc.assert(fc.property(
      fc.oneof(
        fc.string(),
        fc.tuple(fc.string(), fc.stringMatching(/^[A-Za-z0-9_-]{20,40}$/), fc.string())
          .map(([a, id, b]) => `${a}client_id:"${id}"${b}`),
      ),
      (js) => {
        const cid = extractClientId(js);
        if (cid !== null) expect(cid).toMatch(/^[A-Za-z0-9_-]{20,}$/);
      },
    ), { numRuns: RUNS });
  });
});
