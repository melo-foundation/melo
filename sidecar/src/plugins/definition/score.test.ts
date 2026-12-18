import { describe, it, expect } from "vitest";
import { scoreRows } from "./score";

const song = { title: "Get Lucky", artists: ["Daft Punk"], duration: 369, keys: [{ kind: "isrc", value: "USQX91300108" }] };

describe("the built-in match scorer", () => {
  it("scores by melo's rules: exact on a key with agreeing titles, likely on words and length", () => {
    const rows = [
      { id: "a", title: "Get Lucky", artists: ["Daft Punk"], duration: 369 },
      { id: "b", title: "Get Lucky", artists: ["Daft Punk"], duration: 300 },
      { id: "c", title: "Get Lucky (feat. Pharrell Williams)", artists: ["Daft Punk"], duration: 369, isrc: "USQX91300108" },
      { id: "d", title: "Lose Yourself to Dance", artists: ["Daft Punk"], duration: 353 },
      { id: "e", title: "Get Lucky", artists: ["Someone"], duration: 369 },
    ];
    expect(scoreRows(song, rows).map((r) => [r.id, r.confidence])).toEqual([["c", 1], ["a", 0.9], ["b", 0.6]]);
  });

  it("needs both lengths for a likely match", () => {
    expect(scoreRows({ ...song, keys: [] }, [{ id: "a", title: "Get Lucky", artists: ["Daft Punk"] }])).toEqual([]);
  });

  it("takes any row shape without throwing", () => {
    expect(scoreRows({} as any, [{}, { title: 1, artists: "x" } as any])).toEqual([]);
  });
});
