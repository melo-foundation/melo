import { afterEach, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { setEnv } from "./env";
import { LibraryDb } from "./library-db";
import * as lib from "./library";
import { tempDir } from "./test-temp";

describe("generated names at open", () => {
  let dir = "";
  afterEach(() => { lib.closeLibrary(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

  it("are joined again once, and never again", () => {
    dir = tempDir("melo-tidy-");
    setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "/bin/false", osPrefersDark: false, appVersion: "t" } as any);
    const db = new LibraryDb(join(dir, "library.db"));
    db.write({ tracks: [{ id: "a", title: "x", channel: "y", duration: 1, thumbnail: "", downloaded: false, addedAt: 1 } as any],
               dropTracks: [], playlists: [], dropPlaylists: [] });
    db.putNames("song:a", [{ field: "title", value: "Bureinrotto Feat . Juuoto Teto", lang: "ja-Latn", origin: "generated", role: "", copy: "", at: 1 }]);
    db.close();
    lib.initLibrary(join(dir, "dl"));
    const now = () => lib.songStore().namesOf("song:a").map((n) => n.value);
    expect(now()).toEqual(["Bureinrotto feat. Juuoto Teto"]);
    lib.songStore().putNames("song:a", [{ field: "title", value: "Later ( X )", lang: "ja-Latn", origin: "generated", role: "", copy: "", at: 2 }]);
    lib.closeLibrary();
    lib.initLibrary(join(dir, "dl"));
    expect(now().sort()).toEqual(["Bureinrotto feat. Juuoto Teto", "Later ( X )"]);
  });
});
