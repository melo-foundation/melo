import { describe, it, expect } from "vitest";
import { parseTemplate, placeholdersOf, fillText, fillUrl, fillJson, isTemplate, valueText } from "./template";

const values: Record<string, unknown> = {
  server: "http://127.0.0.1:4533", base: "http://127.0.0.1:4533/rest", query: "blue moon & co/2", id: "a b",
  "play.atSeconds": 1700000000, "liked.on": true, "song.artists": ["A", "B"], "song.album": "", "pick.name": "Blue Moon - X.flac",
};
const get = (n: string) => values[n];

describe("templates", () => {
  it("finds placeholders, with {{ and }} as braces", () => {
    expect(placeholdersOf("{base}/x?q={query}&y={{z}}")).toEqual(["base", "query"]);
    expect(parseTemplate("a{{b}}c")).toEqual(["a{b}c"]);
    expect(isTemplate("{row.id}")).toBe(true);
    expect(isTemplate("files[format=Flac]")).toBe(false);
  });

  it("refuses an open brace or a stray close brace", () => {
    expect(() => parseTemplate("{query")).toThrow(/\{ without \}/);
    expect(() => parseTemplate("{query}}")).toThrow(/\} without \{/);
    expect(() => parseTemplate("{}")).toThrow(/empty/);
  });

  it("writes values as text: lists joined, missing as empty", () => {
    expect(fillText("{query}|{song.artists}|{nothing}|{liked.on}", get)).toBe("blue moon & co/2|A, B||true");
    expect(valueText(302)).toBe("302");
  });

  it("encodes each placeholder in a URL, but not a leading {server} or {base}", () => {
    expect(fillUrl("{base}/search3?query={query}", get)).toBe("http://127.0.0.1:4533/rest/search3?query=blue%20moon%20%26%20co%2F2");
    expect(fillUrl("https://archive.org/download/{id}/{pick.name}", get))
      .toBe("https://archive.org/download/a%20b/Blue%20Moon%20-%20X.flac");
    expect(fillUrl("https://x.org/{base}", get)).toBe("https://x.org/http%3A%2F%2F127.0.0.1%3A4533%2Frest");
  });

  it("keeps a lone placeholder's type in a JSON body", () => {
    expect(fillJson({ listened_at: "{play.atSeconds}", on: "{liked.on}", artists: "{song.artists}", t: "at {play.atSeconds}" }, get))
      .toEqual({ listened_at: 1700000000, on: true, artists: ["A", "B"], t: "at 1700000000" });
  });

  it("leaves out a field whose lone placeholder has no value", () => {
    expect(fillJson({ release_name: "{song.album}", x: "{nothing}", keep: "x{nothing}" }, get)).toEqual({ keep: "x" });
  });

  it("writes one entry per item for each", () => {
    const plays = [{ "song.title": "a", "play.atSeconds": 1 }, { "song.title": "b", "play.atSeconds": 2 }];
    const body = { payload: { each: "plays", as: { t: "{song.title}", at: "{play.atSeconds}" } } };
    expect(fillJson(body, get, (name) => (name === "plays" ? plays.map((p) => (n: string) => (p as any)[n]) : [])))
      .toEqual({ payload: [{ t: "a", at: 1 }, { t: "b", at: 2 }] });
  });

  it("passes a lookup's error through", () => {
    expect(() => fillText("{setting.password}", () => { throw new Error("keyring"); })).toThrow("keyring");
  });
});
