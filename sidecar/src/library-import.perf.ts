import { afterAll, beforeAll, expect, it } from "vitest";
import { rmSync } from "fs";
import { join } from "path";
import { setEnv } from "./env";
import * as lib from "./library";
import { tempDir } from "./test-temp";

let dir = "";
beforeAll(() => {
  dir = tempDir("melo-importperf-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  lib.initLibrary(join(dir, "dl"));
});
afterAll(() => { lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

it("50,000 songs: each 500-row page under 400 ms, the heap grows under 300 MB", () => {
  global.gc?.();
  const heap0 = process.memoryUsage().heapUsed, rss0 = process.memoryUsage().rss;
  let worst = 0;
  const t0 = performance.now();
  for (let p = 0; p < 100; p++) {
    const page = Array.from({ length: 500 }, (_, i) => {
      const n = p * 500 + i;
      return { id: `jellyfin:${n.toString(16).padStart(32, "0")}`, source: "jellyfin", title: `Song ${n}`, channel: `Artist ${n % 3000}`,
               artists: [`Artist ${n % 3000}`], album: `Album ${n % 4000}`, duration: 200 + (n % 100),
               thumbnail: "", quality: { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 16 } };
    });
    const t = performance.now();
    lib.addTracks(page);
    worst = Math.max(worst, performance.now() - t);
  }
  lib.flushDelta();
  const all = performance.now() - t0;
  global.gc?.();
  const heap = (process.memoryUsage().heapUsed - heap0) / 1048576, rss = (process.memoryUsage().rss - rss0) / 1048576;
  console.log(`[import perf] 50,000 songs in ${Math.round(all)} ms, worst page ${Math.round(worst)} ms, heap +${heap.toFixed(1)} MB, rss +${rss.toFixed(1)} MB`);
  expect(lib.getLibrary().tracks).toHaveLength(50000);
  expect(worst).toBeLessThan(400);
  expect(heap).toBeLessThan(300);
});
