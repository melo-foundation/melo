import { describe, it, expect } from "vitest";
import { parsePartialJson } from "./partial";

describe("parsePartialJson", () => {
  it("reads what came whole before the cut, each container closed there", () => {
    const whole = { a: [{ id: 1, t: "x" }, { id: 2, t: "y" }], b: "z" };
    const text = JSON.stringify(whole);
    expect(parsePartialJson(text)).toEqual(whole);
    expect(parsePartialJson(text.slice(0, text.indexOf('"y"') + 2))).toEqual({ a: [{ id: 1, t: "x" }, { id: 2 }] });
    expect(parsePartialJson('{"a": [1, 2, 3')).toEqual({ a: [1, 2] });
    expect(parsePartialJson('{"a": [1, 2, 3]')).toEqual({ a: [1, 2, 3] });
    expect(parsePartialJson('{"k": "a\\"b", "n": tr')).toEqual({ k: 'a"b' });
    expect(parsePartialJson('{"ke')).toEqual({});
    expect(parsePartialJson("")).toBeUndefined();
  });
});
