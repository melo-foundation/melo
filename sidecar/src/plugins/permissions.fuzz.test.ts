import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { validatePermissions, isRefusedStorageSite, isPublicSuffix, storageSiteOf, REFUSED_STORAGE_SITES,
         INTERCEPT_ACTIONS } from "./permissions";

// Property runs over a plugin's permissions block. FC_RUNS raises the count.
const RUNS = Number(process.env.FC_RUNS ?? 300);

const hostile = fc.constantFrom<unknown>({ toString: 1 }, null, [], {}, 0, true, "", "__proto__");
const label = fc.stringMatching(/^[a-z0-9-]{1,10}$/);
const site = fc.oneof(
  fc.constantFrom(...REFUSED_STORAGE_SITES, "example.com", "music.example.co.uk", "github.io", "x.github.io",
                  "com", "co.uk", "localhost", "127.0.0.1", "[::1]", "soundcloud.com", "api.soundcloud.com"),
  fc.array(label, { minLength: 1, maxLength: 3 }).map((ls) => ls.join(".") + ".com"),
);
// what a manifest author might write around a host
const written = fc.tuple(site, fc.constantFrom("", ".", "..", " ", "\t", "。", "/"), fc.constantFrom("", "*.", " ", "."),
                         fc.boolean())
  .map(([s, tail, head, upper]) => { const w = head + s + tail; return upper ? w.toUpperCase() : w; });
const list = fc.array(fc.oneof({ weight: 8, arbitrary: written }, { weight: 1, arbitrary: hostile }), { maxLength: 5 });
const hosts = fc.array(written, { minLength: 1, maxLength: 5 });
const perms = fc.oneof(
  { weight: 1, arbitrary: fc.oneof(fc.jsonValue({ maxDepth: 2 }), hostile) },
  { weight: 2, arbitrary: fc.record({
      network: fc.oneof(list, hostile),
      browserStorage: fc.oneof(list, hostile),
      intercept: fc.oneof(fc.array(fc.oneof(fc.constantFrom(...INTERCEPT_ACTIONS, "Play", "play "), hostile), { maxLength: 4 }), hostile),
      rawNetwork: fc.oneof(fc.boolean(), hostile),
    }, { requiredKeys: [] }) },
  // storage sites drawn from the plugin's own hosts, so most get past the allowlist
  { weight: 8, arbitrary: hosts.chain((network) => fc.record({
      network: fc.constant(network),
      browserStorage: fc.subarray(network, { minLength: 1 }),
    })) },
);

// a host as browsers store it: lower case, no trailing dot
const canonical = (s: string) => s.toLowerCase().trim().replace(/\.+$/, "");

describe("plugin permissions, any input", () => {
  it("never throws, and never grants a refused site or a public suffix in any spelling", () => {
    fc.assert(fc.property(perms, (raw) => {
      const r = validatePermissions(raw);
      if (r.error !== null) { expect(typeof r.error).toBe("string"); return; }
      for (const a of r.permissions.intercept ?? []) expect(INTERCEPT_ACTIONS).toContain(a);
      for (const s of r.permissions.browserStorage ?? []) {
        expect(isRefusedStorageSite(canonical(s))).toBe(false);
        expect(isPublicSuffix(canonical(s))).toBe(false);
        // a granted site is one a browser origin can be read under
        expect(storageSiteOf(canonical(s), [s])).toBe(s);
      }
    }), { numRuns: RUNS });
  }, 600_000);
});
