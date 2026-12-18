import { describe, expect, it } from "vitest";
import { SKIP_MS, Skips } from "./skips";

describe("songs skipped past", () => {
  it("a track replaced within 30 s stops its own and its song's work; one heard longer, or played again, does not", () => {
    let now = 0;
    const s = new Skips(() => now);
    const a = s.signal("a"), songA = s.signal("song:a");
    s.played("a", ["song:a"]);
    now += 5_000;
    expect(s.played("b", ["song:b"])).toEqual(["a", "song:a"]);
    expect(a.aborted && songA.aborted).toBe(true);
    const b = s.signal("song:b");
    now += 1_000;
    expect(s.played("b")).toEqual([]);
    now += SKIP_MS;
    expect(s.played("c")).toEqual([]);
    expect(b.aborted).toBe(false);
    s.played("a", ["song:a"]);
    expect(s.signal("a").aborted).toBe(false);
  });
});
