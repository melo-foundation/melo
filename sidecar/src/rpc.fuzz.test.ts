import { describe, it, expect, beforeAll } from "vitest";
import fc from "fast-check";
import { handleLine, method, RpcError } from "./rpc";

// Property runs over one line of the sidecar's stdin. FC_RUNS raises the count.
const RUNS = Number(process.env.FC_RUNS ?? 300);

beforeAll(() => {
  method("fuzz/echo", (p) => p);
  method("fuzz/throw", (p) => { throw new RpcError(-32040, "wall", p); });
  method("fuzz/fail", () => { throw new Error("plain"); });
});

const hostile = fc.constantFrom<unknown>({ toString: 1 }, { toString: 1, valueOf: 1 }, null, [], {}, "__proto__",
                                         "constructor", "hasOwnProperty", 1e300, -0, "");
const name = fc.oneof(fc.constantFrom("fuzz/echo", "fuzz/throw", "fuzz/fail", "no/such"), hostile, fc.string());
const anyJson = fc.oneof(fc.jsonValue({ maxDepth: 3 }), hostile);
const request = fc.record({ jsonrpc: fc.constant("2.0"), id: anyJson, method: name, params: anyJson },
                          { requiredKeys: ["method"] });
const line = fc.oneof(
  { weight: 6, arbitrary: request.map((r) => JSON.stringify(r)) },
  { weight: 2, arbitrary: anyJson.map((v) => JSON.stringify(v) ?? "") },
  { weight: 1, arbitrary: fc.string() },
);

// From the property run: an unknown method named by an object whose own
// toString is not a function threw building its error, so the request got no
// reply and melo waited out its timeout; "null" threw on destructuring.
describe("sidecar rpc regressions", () => {
  const reply = async (l: string) => { const out: string[] = []; await handleLine(l, (s) => out.push(s)); return out.map((s) => JSON.parse(s)); };
  it("answers an unknown method it cannot print", async () => {
    const [r] = await reply('{"id":{"toString":1},"method":{"toString":1}}');
    expect(r.id).toEqual({ toString: 1 });
    expect(r.error.code).toBe(-32601);
    expect(r.error.message).toContain('{"toString":1}');
  });
  it("answers JSON that is not a request object as an invalid request", async () => {
    for (const l of ["null", "[]", "5", '"x"']) {
      const [r] = await reply(l);
      expect(r.id).toBeNull();
      expect(r.error.code).toBe(-32600);
    }
  });
});

describe("sidecar rpc, any line", () => {
  it("never rejects, writes at most one reply, and answers every request that has an id", async () => {
    await fc.assert(fc.asyncProperty(line, async (l) => {
      const out: string[] = [];
      await handleLine(l, (s) => out.push(s));
      expect(out.length).toBeLessThanOrEqual(1);
      for (const s of out) {
        expect(s.endsWith("\n")).toBe(true);
        expect(s.slice(0, -1)).not.toContain("\n");
        expect(JSON.parse(s).jsonrpc).toBe("2.0");
      }
      let msg: any;
      try { msg = JSON.parse(l); } catch { return; }
      if (msg !== null && typeof msg === "object" && !Array.isArray(msg) && msg.id !== undefined) {
        expect(out.length).toBe(1);
        expect(JSON.parse(out[0]).id).toEqual(msg.id);
      }
    }), { numRuns: RUNS });
  }, 600_000);
});
