import { describe, expect, it } from "vitest";
import "./library";
import { LibraryDb } from "./library-db";
import type { StoredName } from "./names/model";
import type { LibraryTrack } from "./library";

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const name = (field: StoredName["field"], value: string, extra: Partial<StoredName> = {}): StoredName =>
  ({ field, value, lang: "", origin: "ytm", role: "", copy: "", at: 1, ...extra });
const median = (f: () => unknown) => {
  f();
  const ms: number[] = [];
  for (let k = 0; k < 7; k++) { const at = performance.now(); f(); ms.push(performance.now() - at); }
  return ms.sort((a, b) => a - b)[3];
};

describe("library search budgets", () => {
  it("one row per track at 10,000 tracks, two a song: 25 ms", () => {
    const db = new LibraryDb(":memory:");
    db.replaceAll({ playlists: [], tracks: Array.from({ length: 10_000 }, (_, i) =>
      t(`t${i}`, { title: `Song ${i}`, channel: `Artist ${i % 500}`, addedAt: i, songId: `song:s${i >> 1}` })) });
    db.settleSearch();
    db.tx(() => { for (let i = 0; i < 5_000; i++) db.putNames(`song:s${i}`, [name("title", `Name ${i}`)]); });
    const off = median(() => db.query("addedAt", true, "song"));
    console.log(`one row per track at 10,000, 2 a song: "song" ${off.toFixed(1)} ms (25)`);
    expect(off).toBeLessThanOrEqual(25);
    db.close();
  });

  it("search at 10,000 songs: 25 ms for 3 code points, 10 for 2 CJK, 150 to reconcile", () => {
    const KANJI = [..."\u6625\u590f\u79cb\u51ac\u96e8\u96ea\u98a8\u82b1\u6708\u661f\u7a7a\u6d77\u5c71\u5ddd\u68ee\u706b\u6c34\u5149\u5f71\u591c"];
    const SYL = ["sa", "ku", "ra", "yo", "ru", "ka", "ze", "mi", "na", "to", "hi", "so", "ni", "ta", "ma", "ko", "no", "he", "ri", "su"];
    const pick = <T>(xs: T[], i: number, k: number) => xs[(i * k + (i >> 3)) % xs.length];
    const db = new LibraryDb(":memory:");
    db.replaceAll({ playlists: [], tracks: Array.from({ length: 10_000 }, (_, i) =>
      t(`t${i}`, { title: `Song ${i}`, channel: `Artist ${i % 500}`, addedAt: i })) });
    db.settleSearch();
    db.tx(() => {
      for (let i = 0; i < 10_000; i++) db.putNames(`song:t${i}`, [
        name("title", pick(KANJI, i, 7) + pick(KANJI, i, 11) + pick(KANJI, i, 13), { lang: "ja" }),
        name("title", pick(SYL, i, 3) + pick(SYL, i, 7) + pick(SYL, i, 17), { lang: "ja-Latn" }),
        name("title", `English ${i}`, { lang: "en" }),
      ]);
    });
    const romaji = pick(SYL, 123, 3) + pick(SYL, 123, 7), kanji = pick(KANJI, 123, 7) + pick(KANJI, 123, 11);
    const three = median(() => db.query("addedAt", true, romaji.slice(0, 3)));
    const two = median(() => db.query("addedAt", true, kanji));
    const reconcile = median(() => db.reconcileSearch());
    console.log(`names search at 10,000: 3 code points ${three.toFixed(1)} ms (25), 2 CJK ${two.toFixed(1)} ms (10), ` +
      `reconcile ${reconcile.toFixed(1)} ms (150)`);
    expect(three).toBeLessThanOrEqual(25);
    expect(two).toBeLessThanOrEqual(10);
    expect(reconcile).toBeLessThanOrEqual(150);
    db.close();
  });

  it("near search at 20,000 songs: 50 ms a keystroke", () => {
    const EN = "love night star rain heart dream light fire city summer blue moon world time lonely paper ghost clone".split(" ");
    const SYL = ["sa", "ku", "ra", "yo", "ru", "ka", "ze", "mi", "na", "to", "hi", "so", "ni", "ta", "ma", "ko", "no", "shi", "ri", "su"];
    const KANA = [..."\u3042\u3044\u3046\u304b\u304d\u304f\u3055\u3057\u3059\u305f\u3061\u3064\u306a\u306b\u306c\u307e\u307f\u3080\u3089\u308a"];
    const pick = <T>(xs: T[], i: number, k: number) => xs[(i * k + (i >> 3)) % xs.length];
    const db = new LibraryDb(":memory:");
    db.replaceAll({ playlists: [], tracks: Array.from({ length: 20_000 }, (_, i) =>
      t(`t${i}`, { title: `${pick(EN, i, 7)} ${pick(EN, i, 11)} ${i}`, channel: `${pick(SYL, i, 3)}${pick(SYL, i, 5)} ${pick(SYL, i, 13)}${i % 500}`,
                   metadata: { cleanTitle: `${pick(EN, i, 7)} ${pick(EN, i, 11)}`, artist: `Artist ${i % 500}`, album: `Album ${i % 2000}` },
                   addedAt: i })) });
    db.settleSearch();
    db.tx(() => {
      for (let i = 0; i < 20_000; i++) db.putNames(`song:t${i}`, [
        name("title", pick(KANA, i, 7) + pick(KANA, i, 11) + pick(KANA, i, 13) + pick(KANA, i, 17), { lang: "ja" }),
        name("title", `${pick(SYL, i, 3)}${pick(SYL, i, 7)} ${pick(SYL, i, 17)}${pick(SYL, i, 19)}`, { lang: "ja-Latn", origin: "generated" }),
      ]);
    });
    const reconcile = median(() => db.reconcileSearch());
    const exact = median(() => db.query("addedAt", true, "lonely ghost"));
    const joined = median(() => db.query("addedAt", true, "lonelyghost"));
    let at = performance.now();
    db.nearWords(true);
    const cold = performance.now() - at;
    const coldIds = db.query("addedAt", true, "lonley ghots");
    const once = (f: string) => { const t0 = performance.now(); db.query("addedAt", true, f); return performance.now() - t0; };
    const typing = ["l", "lo", "lon", "lonl", "lonle", "lonley", "lonley g", "lonley gh", "lonley gho", "lonley ghot", "lonley ghots"];
    const keys = typing.map(once);
    const perKey = keys.reduce((a, b) => a + b, 0) / keys.length, worst = Math.max(...keys);
    const near = once("drem paper"), none = once("qwxzvbnmkj"), long = once("summerbluemoonworld");
    console.log(`near search at 20,000: reconcile ${reconcile.toFixed(1)} ms, exact ${exact.toFixed(1)}, joined ${joined.toFixed(1)}, ` +
      `words ${cold.toFixed(1)}, near (${coldIds.split("\n").length} rows) ${near.toFixed(1)}, typing ${perKey.toFixed(1)} a key, ` +
      `worst ${worst.toFixed(1)}, nothing near ${none.toFixed(1)}, 19 letters ${long.toFixed(1)} (50)`);
    expect(coldIds.length).toBeGreaterThan(0);
    expect(Math.max(exact, joined, near, worst, none, long)).toBeLessThanOrEqual(50);
    expect(cold).toBeLessThanOrEqual(200);
    db.close();
  });
});
