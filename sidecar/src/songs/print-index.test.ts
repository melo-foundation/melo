import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LibraryDb } from "../library-db";
import { alignedOffset, bestOffset, soundVerdict, FRAMES_PER_SECOND, MAX_OFFSET, type Print } from "./fingerprint";
import { piecesOf, PIECE_STEP, MIN_SHARED } from "./print-index";
import { tempDir } from "../test-temp";

type Fixture = Record<string, { duration: number; skipEnd: number; raw: number[] }>;
const fixture: Fixture = JSON.parse(readFileSync(join(__dirname, "fixtures", "scan-prints.json"), "utf-8"));
const loop: Fixture = JSON.parse(readFileSync(join(__dirname, "fixtures", "loop-prints.json"), "utf-8"));
const print = (name: string, from: Fixture = fixture): Print =>
  ({ duration: from[name].duration, skipEnd: from[name].skipEnd, raw: from[name].raw, compressed: "" });
const looped = (name: string) => print(name, loop);
const frames = (s: number) => Math.round(s * FRAMES_PER_SECOND);

let dir = "";
beforeEach(() => { dir = tempDir("melo-pieces-"); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe("pieces", () => {
  it("are every 8th frame's top 20 bits at its position; a frame held from the one before is left out", () => {
    const raw = Array.from({ length: 40 }, (_, i) => ((i + 1) * 0x9e3779b1) >>> 0);
    raw[16] = raw[15];
    expect(PIECE_STEP).toBe(8);
    expect(piecesOf(raw)).toEqual([[raw[0] >>> 12, 0], [raw[8] >>> 12, 8], [raw[24] >>> 12, 24], [raw[32] >>> 12, 32]]);
  });
});

describe("candidates by sound", () => {
  const altered: Array<[string, number]> = [["intro10", 10], ["intro30", 30], ["silence5", 5], ["fade4", 0]];

  function indexed(): LibraryDb {
    const db = new LibraryDb(":memory:");
    for (const name of Object.keys(fixture)) db.putPrint(`file:${name}`, print(name), 1);
    return db;
  }

  it("an altered copy of a song is a candidate, aligned where its song starts, and sounds the same", () => {
    const db = indexed();
    for (const [name, lead] of altered) {
      const found = db.soundCandidates(print("song").raw, "file:song");
      const c = found.find((x) => x.copy === `file:${name}`);
      expect(c, name).toBeDefined();
      expect(c!.shared, name).toBeGreaterThanOrEqual(MIN_SHARED);
      expect(Math.abs(alignedOffset(print("song").raw, print(name).raw, c!.offsets).offset - frames(lead)), name).toBeLessThanOrEqual(2);
      expect(soundVerdict(print("song"), print(name), c!.offsets), name).toBe("same");
      const back = db.soundCandidates(print(name).raw, `file:${name}`).find((x) => x.copy === "file:song");
      expect(back, name).toBeDefined();
      expect(soundVerdict(print(name), print("song"), back!.offsets), name).toBe("same");
    }
    db.close();
  });

  it("another song of the same length is not a candidate and sounds different", () => {
    const db = indexed();
    expect(db.soundCandidates(print("song").raw, "file:song").map((c) => c.copy)).not.toContain("file:other-song");
    expect(db.soundCandidates(print("other-song").raw, "file:other-song")).toEqual([]);
    expect(soundVerdict(print("song"), print("other-song"), [0])).toBe("different");
    db.close();
  });

  it("copies padded with silence or faded early are one length by where their sound ends", () => {
    const db = indexed();
    for (const [a, b] of [["silence5", "fade4"], ["fade4", "silence5"]]) {
      const c = db.soundCandidates(print(a).raw, `file:${a}`).find((x) => x.copy === `file:${b}`)!;
      expect(soundVerdict(print(a), print(b), c.offsets), `${a} ${b}`).toBe("same");
      const whole = (x: Print) => ({ ...x, skipEnd: undefined });
      expect(soundVerdict(whole(print(a)), whole(print(b)), c.offsets), `${a} ${b}`).toBe("unsure");
    }
    db.close();
  });

  it("10 s of silence after a song on a loop, and a fade 4 s earlier, are the same", () => {
    const db = new LibraryDb(":memory:");
    for (const name of Object.keys(loop)) db.putPrint(`file:${name}`, looped(name), 1);
    for (const [a, b] of [["A", "A_pad10"], ["A_pad10", "A_fade4"], ["A", "A_fade4"]]) {
      const c = db.soundCandidates(looped(a).raw, `file:${a}`).find((x) => x.copy === `file:${b}`)!;
      expect(c, `${a} ${b}`).toBeDefined();
      expect(soundVerdict(looped(a), looped(b), c.offsets), `${a} ${b}`).toBe("same");
    }
    db.close();
  });

  it("a song on a loop is aligned where it matches best, not where most pieces repeat", () => {
    const db = new LibraryDb(":memory:");
    for (const name of Object.keys(loop)) db.putPrint(`file:${name}`, looped(name), 1);
    const c = db.soundCandidates(looped("A").raw, "file:A").find((x) => x.copy === "file:A_cut30")!;
    const at = alignedOffset(looped("A").raw, looped("A_cut30").raw, c.offsets);
    expect(Math.abs(at.offset + frames(30))).toBeLessThanOrEqual(2);
    expect(at.similarity).toBeGreaterThan(0.95);
    expect(soundVerdict(looped("A"), looped("A_cut30"), c.offsets)).toBe("same");
    db.close();
  });

  it("two encodings of one looped bar meet at their start, not a bar later", () => {
    const db = new LibraryDb(":memory:");
    for (const name of Object.keys(loop)) db.putPrint(`file:${name}`, looped(name), 1);
    const c = db.soundCandidates(looped("T").raw, "file:T").find((x) => x.copy === "file:T_mp3")!;
    for (const [i, x] of c.offsets.entries())
      for (const y of c.offsets.slice(i + 1)) expect(Math.abs(x - y)).toBeGreaterThan(MAX_OFFSET);
    expect(Math.abs(alignedOffset(looped("T").raw, looped("T_mp3").raw, c.offsets).offset)).toBeLessThanOrEqual(2);
    expect(soundVerdict(looped("T"), looped("T_mp3"), c.offsets)).toBe("same");
    db.close();
  });

  it("an instrumental of a song on a loop sounds the same: the known limit", () => {
    const db = new LibraryDb(":memory:");
    for (const name of Object.keys(loop)) db.putPrint(`file:${name}`, looped(name), 1);
    const c = db.soundCandidates(looped("A").raw, "file:A").find((x) => x.copy === "file:C")!;
    expect(alignedOffset(looped("A").raw, looped("C").raw, c.offsets).similarity).toBeCloseTo(0.936, 2);
    expect(soundVerdict(looped("A"), looped("C"), c.offsets)).toBe("same");
    db.close();
  });

  it("a 30 s intro is out of reach of the start-shift search alone", () => {
    expect(soundVerdict(print("song"), print("intro30"))).not.toBe("same");
    expect(bestOffset(print("song").raw, print("intro30").raw).similarity).toBeLessThan(0.65);
  });

  it("a print is not its own candidate when it is excluded", () => {
    const db = indexed();
    expect(db.soundCandidates(print("song").raw).map((c) => c.copy)).toContain("file:song");
    expect(db.soundCandidates(print("song").raw, "file:song").map((c) => c.copy)).not.toContain("file:song");
    db.close();
  });

  it("2,000 prints answer a lookup in a few ms", () => {
    let seed = 7;
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
    const db = new LibraryDb(join(dir, "library.db"));
    const raws: number[][] = [];
    db.tx(() => {
      for (let i = 0; i < 2_000; i++) {
        const raw = Array.from({ length: 968 }, rand);
        raws.push(raw);
        db.putPrint(`youtube:${i}`, { duration: 200, raw, compressed: "" }, 1);
      }
    });
    const late = [...Array.from({ length: frames(20) }, rand), ...raws[5].slice(0, 968 - frames(20))].map((v, i) => (v ^ (1 << (i % 16))) >>> 0);
    const found = db.soundCandidates(late);
    expect(found[0]).toMatchObject({ copy: "youtube:5" });
    expect(found[0].offsets[0]).toBe(-frames(20));
    const runs = 100, start = performance.now();
    for (let i = 0; i < runs; i++) db.soundCandidates(raws[i * 20], `youtube:${i * 20}`);
    const ms = (performance.now() - start) / runs;
    console.log(`[print-index] 2,000 prints: ${ms.toFixed(2)} ms a lookup`);
    expect(ms).toBeLessThan(10);
    db.close();
  }, 30_000);
});

describe("the pieces table", () => {
  const p = (seed: number): Print =>
    ({ duration: 200, raw: Array.from({ length: 400 }, (_, i) => (Math.imul(i + seed * 1000, 0x9e3779b1) ^ seed) >>> 0), compressed: "" });
  const raw = <T>(f: (d: DatabaseSync) => T): T => { const d = new DatabaseSync(join(dir, "library.db")); try { return f(d); } finally { d.close(); } };

  it("follows each stored print: replaced, dropped and cleared", () => {
    const db = new LibraryDb(join(dir, "library.db"));
    db.putPrint("youtube:a", p(1), 1);
    expect(db.soundCandidates(p(1).raw).map((c) => c.copy)).toEqual(["youtube:a"]);
    db.putPrint("youtube:a", p(2), 2);
    expect(db.soundCandidates(p(1).raw)).toEqual([]);
    expect(db.soundCandidates(p(2).raw).map((c) => c.copy)).toEqual(["youtube:a"]);
    db.dropPrint("youtube:a");
    expect(db.soundCandidates(p(2).raw)).toEqual([]);
    db.putPrint("youtube:b", p(3), 1);
    db.replaceAll({ tracks: [], playlists: [] });
    expect(db.soundCandidates(p(3).raw)).toEqual([]);
    expect(raw((d) => (d.prepare("SELECT COUNT(*) AS n FROM pieces").get() as { n: number }).n)).toBe(0);
    db.close();
  });

  it("keeps where a print's sound ends until an older build replaces the print", () => {
    const db = new LibraryDb(join(dir, "library.db"));
    db.putPrint("youtube:a", { ...p(1), skipEnd: 190.25 }, 1);
    db.putPrint("youtube:b", p(2), 1);
    expect(db.storedPrint("youtube:a")?.skipEnd).toBe(190.25);
    expect(db.storedPrint("youtube:b")?.skipEnd).toBeUndefined();
    db.close();
    raw((d) => d.prepare(`INSERT INTO prints (copy, duration, raw, compressed, at) VALUES ('youtube:a', 200, NULL, 'AQ', 5)
      ON CONFLICT(copy) DO UPDATE SET duration = excluded.duration, raw = excluded.raw, compressed = excluded.compressed, at = excluded.at`).run());
    const again = new LibraryDb(join(dir, "library.db"));
    expect(again.storedPrint("youtube:a")?.skipEnd).toBeUndefined();
    again.close();
  });

  it("finds the prints to index through an index", () => {
    new LibraryDb(join(dir, "library.db")).close();
    raw((d) => {
      const plan = d.prepare(`EXPLAIN QUERY PLAN SELECT p.copy, p.at FROM prints p LEFT JOIN print_ids i ON i.copy = p.copy
        WHERE i.at IS NOT p.at LIMIT 20`).all() as Array<{ detail: string }>;
      expect(plan.map((r) => r.detail).join(" ")).toContain("prints_at");
    });
  });

  it("leaves library.db at schema 3 for an older build, and prints that build stores are indexed by the backfill", () => {
    const db = new LibraryDb(join(dir, "library.db"));
    db.putPrint("youtube:kept", p(1), 1);
    db.putPrint("youtube:replaced", p(2), 1);
    db.putPrint("youtube:gone", p(3), 1);
    db.close();
    raw((d) => {
      expect(Number((d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version)).toBe(3);
      const put = d.prepare(`INSERT INTO prints (copy, duration, raw, compressed, at, head, start) VALUES (?, ?, ?, ?, ?, 0, 0)
        ON CONFLICT(copy) DO UPDATE SET duration = excluded.duration, raw = excluded.raw, compressed = excluded.compressed, at = excluded.at`);
      const blob = (x: Print) => new Uint8Array(new Uint32Array(x.raw).buffer);
      put.run("youtube:replaced", 200, blob(p(4)), "", 5);
      put.run("youtube:new", 200, blob(p(5)), "", 5);
      put.run("youtube:raw-less", 200, null, "AQ", 5);
      d.prepare("DELETE FROM prints WHERE copy = 'youtube:gone'").run();
    });
    const again = new LibraryDb(join(dir, "library.db"));
    expect(again.soundCandidates(p(2).raw)).toEqual([]);
    expect(again.soundCandidates(p(3).raw)).toEqual([]);
    expect(again.soundCandidates(p(1).raw).map((c) => c.copy)).toEqual(["youtube:kept"]);
    expect(again.indexPrints(2)).toBe(3);
    expect(again.indexPrints(2)).toBe(1);
    expect(again.indexPrints(2)).toBe(0);
    expect(again.soundCandidates(p(4).raw).map((c) => c.copy)).toEqual(["youtube:replaced"]);
    expect(again.soundCandidates(p(5).raw).map((c) => c.copy)).toEqual(["youtube:new"]);
    expect(raw((d) => (d.prepare("SELECT COUNT(*) AS n FROM pieces").get() as { n: number }).n))
      .toBe(3 * piecesOf(p(1).raw).length);
    again.close();
  });
});
