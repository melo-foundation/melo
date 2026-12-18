import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmSync } from "fs";
import { join } from "path";
import { setEnv } from "./env";
import * as lib from "./library";
import { tempDir } from "./test-temp";

let dir = "";
const row = (i: number) => ({ id: `jellyfin:${i}`, source: "jellyfin", title: `T${i}`, channel: "A", artists: ["A"], duration: 60, thumbnail: "" });
const open = () => { lib.closeLibrary(); lib.initLibrary(join(dir, "dl")); };
beforeEach(() => {
  dir = tempDir("melo-libimport-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
  open();
});
afterEach(() => { lib.onTracksAdded(null); lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("a source import's rows", () => {
  it("are added as a saved list's are: told once, counted, and kept after a restart", () => {
    const told: string[][] = [];
    lib.onTracksAdded((ids) => told.push(ids));
    lib.addTrack(row(1));
    expect(lib.addTracks([row(1), row(2), row(3)])).toBe(2);
    expect(told).toEqual([["jellyfin:2", "jellyfin:3"]]);
    open();
    expect(lib.getLibrary().tracks.map((t) => t.id).sort()).toEqual(["jellyfin:1", "jellyfin:2", "jellyfin:3"]);
  });

  it("what a source listed is kept by source", () => {
    expect(lib.importSeen("jellyfin")).toBeNull();
    lib.noteImportSeen("jellyfin", { songs: ["jellyfin:1"], playlists: ["p"] });
    open();
    expect(lib.importSeen("jellyfin")).toEqual({ songs: ["jellyfin:1"], playlists: ["p"] });
    expect(lib.importSeen("plex")).toBeNull();
  });

  it("an imported playlist is marked edited by the user's changes, and the mark goes with the list", async () => {
    const id = "jellyfin:pl:42";
    lib.addPlaylist(id, "Road", "", [row(1), row(2)]);
    lib.addPlaylist("local-x", "Mine", "", [row(1)]);
    lib.addPlaylist(id, "Road", "", [row(1), row(2), row(3)]);
    expect(lib.importEdited(id)).toBe(false);
    lib.removeTrackFromPlaylist(id, "jellyfin:2");
    expect(lib.importEdited(id)).toBe(true);
    open();
    expect(lib.importEdited(id)).toBe(true);
    lib.removePlaylist(id);
    expect(lib.importEdited(id)).toBe(false);
    for (const edit of [
      () => lib.renamePlaylist(id, "Mine"),
      () => lib.addTrackToPlaylist(id, row(9)),
      () => lib.removeTrack("jellyfin:1", false),
    ]) {
      lib.addPlaylist(id, "Road", "", [row(1), row(2)]);
      expect(lib.importEdited(id)).toBe(false);
      await edit();
      expect(lib.importEdited(id)).toBe(true);
      lib.removePlaylist(id);
    }
    expect(lib.importEdited("local-x")).toBe(false);
  });
});
