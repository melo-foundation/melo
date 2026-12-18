import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { readFileSync } from "fs";
import { join } from "path";
import { validateDefinition, type ManifestFacts } from "./validate";
import { definitionRuntime } from "./roles";
import { DefinitionError } from "./request";

const RUNS = Number(process.env.FC_RUNS ?? 300);

const FIX = join(__dirname, "../../../test-fixtures/definitions");
const json = (p: string) => JSON.parse(readFileSync(join(FIX, p), "utf8"));
const BASES: Array<[unknown, ManifestFacts, any]> = [
  [json("internet-archive/plugin/source.json"),
   { file: "source.json", network: ["archive.org"], settingKeys: [], roles: ["catalogue", "stream", "matcher"], hasCode: false },
   json("internet-archive/plugin/manifest.json")],
  [json("navidrome/plugin/source.json"),
   { file: "source.json", network: [], serverKey: "server", settingKeys: ["server", "user", "password", "apiKey"],
     roles: ["catalogue", "stream", "matcher"], hasCode: false },
   json("navidrome/plugin/manifest.json")],
];

const hostile = fc.constantFrom<unknown>(
  { toString: 1 }, null, [], [[]], {}, "__proto__", "constructor", "", " ", "{", "}", "{}", "{{", "a".repeat(300), "{server}",
  "{base}", "{setting.__proto__}", "{row.__proto__}", "{pick.constructor}", "[", "a[", "|", "a | ", "//a[", "javascript:alert(1)",
  "http://user:pass@host/", "file:///etc/passwd", "https://evil.example/{query}", 0, -1, 1.5, 1e300, true, false,
  { each: "plays", as: "{song.title}" }, { form: { a: "{x}" } }, { path: "a", unit: "h" }, { type: "login" }, { type: "cursor" });
const anyValue = fc.oneof(fc.jsonValue({ maxDepth: 3 }), hostile, hostile);

function paths(v: unknown, at: Array<string | number> = []): Array<Array<string | number>> {
  if (v === null || typeof v !== "object") return [at];
  const kids = Array.isArray(v) ? v.map((x, i) => paths(x, [...at, i])) : Object.entries(v).map(([k, x]) => paths(x, [...at, k]));
  return [at, ...kids.flat()];
}
function put(root: any, at: Array<string | number>, value: unknown): any {
  if (!at.length) return value;
  const out = structuredClone(root);
  let cur = out;
  for (const k of at.slice(0, -1)) cur = cur[k];
  cur[at[at.length - 1]] = value;
  return out;
}

describe("definition checks under any input", () => {
  for (const [i, [base, facts, manifest]] of BASES.entries()) {
    const all = paths(base).filter((p) => p.length);
    it(`never throw, and what they accept builds handlers (${manifest.name})`, () => {
      fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom(...all), anyValue), { minLength: 1, maxLength: 3 }), (edits) => {
        let def: any = base;
        for (const [at, value] of edits) { try { def = put(def, at, value); } catch { } }
        const why = validateDefinition(def, facts);
        expect(why === null || (typeof why === "string" && why.startsWith("source.json"))).toBe(true);
        if (why !== null) return;
        const rt = definitionRuntime(def, {
          id: manifest.id, name: manifest.name, fetch: (async () => new Response("{}")) as typeof fetch, settings: { get: () => "x" },
          rows: manifest.settings, serverKey: manifest.permissions?.server, storage: { get: () => undefined, set: () => {} },
        });
        expect(typeof rt.handlers()).toBe("object");
      }), { numRuns: RUNS, seed: 4242 + i });
    });
  }

  it("calls never throw anything but a DefinitionError on any answer", async () => {
    const [base, , manifest] = BASES[1];
    await fc.assert(fc.asyncProperty(fc.jsonValue({ maxDepth: 4 }), fc.integer({ min: 100, max: 599 }), async (answer, status) => {
      const rt = definitionRuntime(base as any, {
        id: manifest.id, name: manifest.name, settings: { get: (k) => (k === "server" ? "http://127.0.0.1:9" : "x") },
        fetch: (async () => new Response(status === 204 || status === 304 || status < 200 ? null : JSON.stringify(answer),
                                         { status: status < 200 ? 200 : status })) as typeof fetch,
        rows: manifest.settings, serverKey: "server", storage: { get: () => undefined, set: () => {} },
      });
      const h = rt.handlers() as any;
      for (const call of [() => h.search("q", {}), () => h.resolveStream("id", {}), () => h.check({}),
                          () => h.match({ title: "t", artists: ["a"], keys: [] }, {})]) {
        try { await call(); } catch (e) { expect(e).toBeInstanceOf(DefinitionError); }
      }
    }), { numRuns: Math.min(RUNS, 100), seed: 77 });
  });
});
