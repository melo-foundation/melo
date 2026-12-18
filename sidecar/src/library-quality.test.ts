import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmSync, writeFileSync } from "fs";
import { join } from "path";
import { setEnv } from "./env";
import * as lib from "./library";
import { tempDir } from "./test-temp";

let dir = "";
beforeEach(() => {
  dir = tempDir("melo-libquality-");
  setEnv({ dataDir: dir, musicDir: dir, ytdlpPath: "", osPrefersDark: false, appVersion: "test" });
});
afterEach(() => { lib.closeLibrary(); rmSync(dir, { recursive: true, force: true }); });

describe("a stream quality saved by an earlier build", () => {
  it("loads with what no stream could have dropped", () => {
    const track = { id: "aaaaaaaaaaa", title: "Song", channel: "A", duration: 60, thumbnail: "", addedAt: 1,
                    streamQuality: { codec: "mp3", lossless: true, bitrate: 320, sampleRate: 1e9, estimated: false } };
    const odd = { ...track, id: "bbbbbbbbbbb", streamQuality: "flac" };
    writeFileSync(join(dir, "library.v2.json"), JSON.stringify({ tracks: [track, odd], playlists: [] }));
    lib.closeLibrary(); lib.initLibrary(join(dir, "dl"));
    expect(lib.trackById("aaaaaaaaaaa")!.streamQuality).toEqual({ codec: "mp3", bitrate: 320, estimated: false });
    expect(lib.trackById("bbbbbbbbbbb")!.streamQuality).toBeUndefined();
    lib.migrateLibrary();
    lib.closeLibrary(); lib.initLibrary(join(dir, "dl"));
    expect(lib.trackById("aaaaaaaaaaa")!.streamQuality).toEqual({ codec: "mp3", bitrate: 320, estimated: false });
  });
});
