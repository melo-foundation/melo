import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync } from "fs";
import { join } from "path";
import { setEnv } from "../env";
import * as lib from "../library";
import { LibraryDb } from "../library-db";
import { saveSettings } from "../settings";
import type { LibraryTrack } from "../library";
import { tempDir } from "../test-temp";

const USSEEWA = "\u3046\u3063\u305b\u3047\u308f";
const KYOUGEN = "\u72c2\u8a00";
const GUNJOU = "\u7fa4\u9752";

let dir = "";
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: id, channel: "C", duration: 60, thumbnail: "", downloaded: false, addedAt: 1, ...extra });

beforeEach(() => {
  dir = tempDir("melo-names-perf-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  saveSettings({ language: "en", names: undefined, ui: { nameScript: "original" } }, ["nameScriptSeen"]);
});
afterEach(() => { lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

async function tenThousand(): Promise<string | undefined> {
    const d = new LibraryDb(join(dir, "library.db"));
    d.write({ dropTracks: [], playlists: [], dropPlaylists: [], tracks: Array.from({ length: 10_000 }, (_, i) => {
      const id = `t${String(i).padStart(10, "0")}`;
      const own = `${USSEEWA} ${i}`;
      return i % 2 ? t(id, { title: `Ado - ${own}`, channel: "Ado", metadata: { source: "ytmusic", artist: "Ado",
          cleanTitle: `${own} - Usseewa`, album: "Kyougen", names: { original: { artist: "Ado", cleanTitle: own, album: KYOUGEN },
                                                                      app: { artist: "Ado", cleanTitle: `${own} - Usseewa`, album: "Kyougen" } } } })
        : t(id, { title: `${GUNJOU} ${i} (Gunjou)`, channel: `Artist ${i % 500}`,
                  metadata: { source: "deezer", cleanTitle: `${GUNJOU} ${i}`, artist: "YOASOBI", album: "THE BOOK" } });
    }) });
    d.close();
    lib.initLibrary(join(dir, "dl"));
    const log: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    vi.spyOn(process.stderr, "write").mockImplementation((s: any, ...rest: any[]) => { log.push(String(s)); return write(s, ...rest); });
    lib.libraryAnswered();
    await new Promise((ok) => setImmediate(ok));
    await lib.searchSettled();
    return log.find((l) => /names stored/.test(l));
}

describe("names migration budget", () => {
  it("10,000 tracks take their names within 2 s", async () => {
    const line = await tenThousand();
    expect(Number(/in (\d+) ms/.exec(line!)![1])).toBeLessThan(2000);
  });

  it("an artist's names reach the 5,000 rows crediting it within 150 ms at 10,000 tracks", async () => {
    const d = new LibraryDb(join(dir, "library.db"));
    d.write({ dropTracks: [], playlists: [], dropPlaylists: [], tracks: Array.from({ length: 10_000 }, (_, i) =>
      t(`t${String(i).padStart(10, "0")}`, { title: `Song ${i}`, channel: i % 2 ? "Kikuo" : `Other ${i % 500}` })) });
    d.close();
    lib.initLibrary(join(dir, "dl"));
    lib.libraryAnswered();
    await new Promise((ok) => setImmediate(ok));
    await lib.searchSettled();
    lib.__setNamesSettingsForTest(() => ({ list: ["app", "original", "latin"], appLang: "en" }));
    lib.libraryForUi();
    const rows: unknown[] = [];
    lib.onLibraryShown((r) => rows.push(...r));
    const artist = (value: string, lang: string) => ({ field: "artist" as const, value, lang, origin: "ytm" as const, role: "" as const, copy: "", at: 0 });
    const ms = performance.now();
    const rekeyed = lib.storeArtistNames([["artist:yt:UC0000000000000000000001", [artist("Kikuo", "und-Latn"), artist("Kikuo P", "en")]]]);
    const took = performance.now() - ms;
    lib.libraryNames()!.flush();
    lib.onLibraryShown(null);
    lib.__setNamesSettingsForTest(null);
    process.stderr.write(`[perf] artist names landed on ${rows.length} rows in ${Math.round(took)} ms\n`);
    expect(rows).toHaveLength(5000);
    expect(rekeyed).toBe(5000);
    expect(took).toBeLessThan(150);
  });
});
