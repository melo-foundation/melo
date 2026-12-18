import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmSync } from "fs";
import { join } from "path";
import { setEnv } from "../env";
import * as lib from "../library";
import { LibraryDb } from "../library-db";
import { saveSettings } from "../settings";
import type { LibraryTrack } from "../library";
import { ReadingQueue } from "./queue";
import type { ReadItem } from "../readings/other";
import { tempDir } from "../test-temp";

const KANA = "\u3050\u3093\u3058\u3087\u3046";
const ARTIST = "\u30e8\u30a2\u30bd\u30d3";

let dir = "";
const t = (i: number, title: string, artist: string): LibraryTrack => {
  const id = `t${String(i).padStart(10, "0")}`;
  return { id, title, channel: artist, duration: 60, thumbnail: "", downloaded: false, addedAt: 1,
           metadata: { source: "heuristic", cleanTitle: title, artist } };
};

beforeEach(() => {
  dir = tempDir("melo-readings-perf-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  saveSettings({ language: "en" });
});
afterEach(() => { lib.onSongNamesChanged(null); lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

async function open(tracks: LibraryTrack[]): Promise<void> {
  const d = new LibraryDb(join(dir, "library.db"));
  d.write({ dropTracks: [], playlists: [], dropPlaylists: [], tracks });
  d.close();
  lib.initLibrary(join(dir, "dl"));
  lib.libraryAnswered();
  await new Promise((ok) => setImmediate(ok));
  await lib.searchSettled();
}

async function pass(): Promise<{ ms: number; texts: number }> {
  let texts = 0;
  const q = new ReadingQueue({
    library: lib.readingsLibrary,
    reader: { read: async (items: ReadItem[]) => { texts += items.length; return items.map((i) => ({ latin: `R ${i.text}` })); } },
    busy: () => false, now: () => Date.now(), sleep: () => new Promise((ok) => setImmediate(ok)), log: () => {},
  });
  const ms = performance.now();
  q.startBackground();
  while (q.running()) await new Promise((ok) => setImmediate(ok));
  return { ms: performance.now() - ms, texts };
}

describe("readings pass budget", () => {
  it("10,000 songs in Latin letters are looked at in under 400 ms and read nothing", async () => {
    await open(Array.from({ length: 10_000 }, (_, i) => t(i, `Song ${i}`, `Band ${i % 500}`)));
    const r = await pass();
    process.stderr.write(`[perf] readings pass, 10,000 Latin songs: ${Math.round(r.ms)} ms\n`);
    expect(r.texts).toBe(0);
    expect(r.ms).toBeLessThan(400);
  });

  it("10,000 Japanese songs are read and stored in under 12 s", async () => {
    await open(Array.from({ length: 10_000 }, (_, i) => t(i, `${KANA}${i}`, `${ARTIST}${i % 500}`)));
    const r = await pass();
    process.stderr.write(`[perf] readings pass, 10,000 Japanese songs: ${Math.round(r.ms)} ms\n`);
    expect(r.texts).toBe(20_000);
    const again = await pass();
    process.stderr.write(`[perf] readings pass again: ${Math.round(again.ms)} ms\n`);
    expect(again.texts).toBe(0);
    expect(r.ms).toBeLessThan(12_000);
    expect(again.ms).toBeLessThan(1_000);
  });
});
