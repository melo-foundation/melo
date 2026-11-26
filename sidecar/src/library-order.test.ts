import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { setEnv } from "./env";
import * as lib from "./library";
import type { LibraryDelta } from "./library";
import type { SortKey } from "./library-db";

// A delta says where each changed track now stands in the page's order: the same index a whole new
// query gives, under every sort, direction and filter.
let dir = "";
let got: LibraryDelta[] = [];
const words = ["night", "city", "blue", "rain", "夜光", "été", "o'brien"];
const sent = (i: number) => ({ id: `t${String(i).padStart(10, "0")}`, title: `${words[i % 7]} ${words[(i * 3) % 7]} ${i}`,
  channel: words[(i * 5) % 7], duration: (i * 37) % 11, thumbnail: "" });

beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), "melo-liborder-"));
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks: [], playlists: [] }));
  got = [];
  lib.onLibraryDelta((d) => got.push(JSON.parse(JSON.stringify(d))));
  lib.closeLibrary(); lib.initLibrary(join(dir, "dl"));
  lib.migrateLibrary();
  for (let i = 0; i < 60; i++) lib.addTrack(sent(i));
  lib.flushDelta(); got = [];
});
afterEach(() => { vi.useRealTimers(); lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("a delta's places in the page's order", () => {
  for (const sort of ["addedAt", "title", "channel", "duration"] as SortKey[])
    for (const asc of [true, false])
      for (const filter of ["", "n", "ni", "night", "夜光", "zzz"])
        it(`${sort} ${asc ? "up" : "down"} ${JSON.stringify(filter)}`, () => {
          lib.queryLibrary(sort, asc, filter);
          lib.addTrack(sent(100));
          lib.addTrack({ ...sent(7), title: "renamed night zebra" });
          lib.updateTrackMetadata(sent(12).id, { cleanTitle: "aaa first", artist: "zz", source: "manual" });
          lib.removeTrack(sent(20).id, false);
          lib.flushDelta();
          const d = got[got.length - 1];
          expect(d.order?.view).toBe(`${sort}|${asc ? 1 : 0}|${filter}`);
          const now = lib.queryLibrary(sort, asc, filter);
          const ids = now ? now.split("\n") : [];
          for (const [id, at] of d.order!.at) expect([id, at]).toEqual([id, ids.indexOf(id)]);
          expect(d.tracks.remove).toEqual([sent(20).id]);
        });
});
