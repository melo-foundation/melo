import { describe, it, expect } from "vitest";
import { resolve } from "path";
import { pathToFileURL } from "url";
import { copiesOf, copyAddress, downloadCopy, rankCopies, rankStreams, playOrder, playSettingsOf, songCover, videoOrder, foldDownloads, type Copy, type CopyLibrary, type PlaySettings } from "./copies";
import { youtubeQuality } from "./quality";
import type { Quality } from "./model";
import type { LibraryTrack } from "../library";
import type { StoredCopy } from "../library-db";

function track(t: Partial<LibraryTrack> & { id: string }): LibraryTrack {
  return { title: t.id, channel: "", duration: 0, thumbnail: "", downloaded: false, addedAt: 0, ...t };
}

function library(tracks: LibraryTrack[], gone: string[] = [], memo: Record<string, Quality> = {},
                 o: { rows?: StoredCopy[]; on?: boolean } = {}): CopyLibrary {
  const rows = (songId: string, state: StoredCopy["state"]) => (o.rows ?? []).filter((r) => r.songId === songId && r.state === state);
  return {
    track: (id) => tracks.find((t) => t.id === id),
    tracksOfSong: (songId) => tracks.filter((t) => t.songId === songId),
    fileExists: (t) => t.downloaded && !gone.includes(t.id),
    streamQuality: (key) => memo[key],
    streamLevels: () => undefined,
    sourceQualities: () => undefined,
    songOf: (t) => tracks.find((x) => x.id === t.id)?.songId ?? `song:${t.id}`,
    matchedCopies: (songId) => rows(songId, "merged"),
    offeredCopies: (songId) => rows(songId, "offered"),
    mergeOn: () => o.on !== false,
  };
}

const likely = { kind: "likely" as const, why: "metadata", at: 5 };
const scRow = (songId: string): StoredCopy => ({
  songId, source: "soundcloud", id: "sc:9", state: "merged", link: likely,
  data: { title: "Song", artists: ["A"], duration: 201, pageUrl: "https://soundcloud.com/a/song" }, used: 5,
});

const keys = (cs: Copy[]) => cs.map((c) => c.key);
const opus = (bitrate: number): Quality => ({ codec: "opus", bitrate, estimated: false });
const defaults: PlaySettings = { playFrom: "order", playOrder: null, hideUnplayable: true };

describe("copiesOf", () => {
  it("a downloaded YouTube track is one copy: its file, holding the stream it was stored from", () => {
    const lib = library([track({ id: "abc", downloaded: true, fileQuality: opus(133) })]);
    expect(keys(copiesOf({ id: "abc" }, lib))).toEqual(["downloaded:abc", "youtube:abc"]);
    const cs = foldDownloads(copiesOf({ id: "abc" }, lib), lib);
    expect(keys(cs)).toEqual(["downloaded:abc"]);
    expect(cs[0]).toMatchObject({ kind: "file", origin: "youtube", quality: opus(133), trackId: "abc" });
    expect(cs[0].stream).toMatchObject({ key: "youtube:abc", kind: "stream", quality: youtubeQuality(251), trackId: "abc" });
  });

  it("a file the user put in place is a copy beside the stream", () => {
    const lib = library([track({ id: "abc", downloaded: true, ownFile: true, fileFrom: "youtube:abc" })]);
    const cs = foldDownloads(copiesOf({ id: "abc" }, lib), lib);
    expect(keys(cs)).toEqual(["downloaded:abc", "youtube:abc"]);
    expect(cs[0].origin).toBeUndefined();
  });

  it("a file stored from a matched copy holds that copy, and the track's own stream stays", () => {
    const lib = library([track({ id: "abc", songId: "song:abc", downloaded: true, fileFrom: "soundcloud:sc:9" })], [], {},
                        { rows: [scRow("song:abc")] });
    const cs = foldDownloads(copiesOf({ id: "abc" }, lib), lib);
    expect(keys(cs)).toEqual(["downloaded:abc", "youtube:abc"]);
    expect([cs[0].origin, cs[0].stream?.key]).toEqual(["soundcloud", "soundcloud:sc:9"]);
    const offLib = library([track({ id: "abc", downloaded: true, fileFrom: "soundcloud:sc:9" })], [], {}, { on: false });
    const off = foldDownloads(copiesOf({ id: "abc" }, offLib), offLib);
    expect(keys(off)).toEqual(["downloaded:abc", "youtube:abc"]);
    expect(off[0].origin).toBe("soundcloud");
  });

  it("a file that is gone is no copy", () => {
    const lib = library([track({ id: "abc", downloaded: true })], ["abc"]);
    expect(keys(copiesOf({ id: "abc" }, lib))).toEqual(["youtube:abc"]);
  });

  it("an imported file's linked video is a copy", () => {
    const linked = track({ id: "local-1", youtubeId: "xyz", downloaded: true });
    const cs = copiesOf({ id: "local-1" }, library([linked]));
    expect(keys(cs)).toEqual(["downloaded:local-1", "youtube:xyz"]);
    expect(cs[1].trackId).toBe("local-1");
    expect(keys(copiesOf({ id: "local-1" }, library([track({ id: "local-1", downloaded: true })]))))
      .toEqual(["downloaded:local-1"]);
    expect(keys(copiesOf({ id: "local-1" }, library([linked], ["local-1"])))).toEqual(["youtube:xyz"]);
  });

  it("a plugin track's stream copy is its source's", () => {
    const lib = library([track({ id: "sc:1", source: "soundcloud", downloaded: true })]);
    const cs = copiesOf({ id: "sc:1", source: "soundcloud" }, lib);
    expect(keys(cs)).toEqual(["downloaded:sc:1", "soundcloud:sc:1"]);
    expect(cs[0].origin).toBe("soundcloud");
    expect(cs[1].quality).toBeUndefined();
  });

  it("a stream copy takes the quality its source last reported", () => {
    const lib = library([track({ id: "sc:1", source: "soundcloud" })], [], { "soundcloud:sc:1": opus(64) });
    expect(copiesOf({ id: "sc:1", source: "soundcloud" }, lib)[0].quality).toEqual(opus(64));
  });

  it("a stream copy takes its track's own stored quality first", () => {
    const aac: Quality = { codec: "aac", bitrate: 128, sampleRate: 44100, estimated: true };
    const linked = track({ id: "local-1", youtubeId: "xyz", streamQuality: aac });
    expect(copiesOf({ id: "local-1" }, library([linked], [], { "youtube:xyz": opus(64) }))[0].quality).toEqual(aac);
    expect(copiesOf({ id: "abc" }, library([track({ id: "abc", streamQuality: aac })]))[0].quality).toEqual(aac);
  });

  it("a track outside the library has its stream alone", () => {
    const lib = library([]);
    const yt = copiesOf({ id: "abc" }, lib);
    expect(keys(yt)).toEqual(["youtube:abc"]);
    expect(yt[0].trackId).toBe("abc");
    expect(keys(copiesOf({ id: "sc:9", source: "soundcloud" }, lib))).toEqual(["soundcloud:sc:9"]);
  });

  it("another track of the same song adds its copies", () => {
    const lib = library([
      track({ id: "def", downloaded: true, songId: "s1" }),
      track({ id: "abc", downloaded: true, songId: "s1" }),
    ]);
    const cs = copiesOf({ id: "abc" }, lib);
    expect(keys(cs)).toEqual(["downloaded:abc", "youtube:abc", "downloaded:def", "youtube:def"]);
    expect(cs.map((c) => c.trackId)).toEqual(["abc", "abc", "def", "def"]);
  });

  it("a matched copy is a copy of the song", () => {
    const rows = [scRow("song:abc")];
    const lib = library([track({ id: "abc", songId: "song:abc" })], [], { "soundcloud:sc:9": opus(256) }, { rows });
    const cs = copiesOf({ id: "abc" }, lib);
    expect(keys(cs)).toEqual(["youtube:abc", "soundcloud:sc:9"]);
    expect(cs[1]).toEqual({ source: "soundcloud", id: "sc:9", key: "soundcloud:sc:9", kind: "stream", trackId: "abc", media: "sound",
                            pageUrl: "https://soundcloud.com/a/song", quality: opus(256), link: likely, guess: true });
    expect(keys(copiesOf({ id: "abc" }, library([], [], {}, { rows })))).toEqual(["youtube:abc", "soundcloud:sc:9"]);
    expect(keys(copiesOf({ id: "abc" }, library([], [], {}, { rows: [{ ...rows[0], state: "offered" }] })))).toEqual(["youtube:abc"]);
  });

  it("a sibling track's copies carry the link that joined it", () => {
    const user = { kind: "user" as const, why: "linked", at: 9 };
    const lib = library([track({ id: "abc", songId: "s1" }), track({ id: "def", songId: "s1", songLink: user })]);
    expect(copiesOf({ id: "abc" }, lib).map((c) => c.link)).toEqual([undefined, user]);
  });

  it("Off plays a track's own copies only", () => {
    const tracks = [track({ id: "abc", songId: "song:abc" }), track({ id: "def", songId: "song:abc", downloaded: true })];
    const rows = [scRow("song:abc")];
    expect(keys(copiesOf({ id: "abc" }, library(tracks, [], {}, { rows }))))
      .toEqual(["youtube:abc", "downloaded:def", "youtube:def", "soundcloud:sc:9"]);
    const lib = library(tracks, [], {}, { rows, on: false });
    expect(keys(copiesOf({ id: "abc" }, lib))).toEqual(["youtube:abc"]);
    expect(keys(copiesOf({ id: "abc" }, library([], [], {}, { rows: [scRow("song:abc")], on: false })))).toEqual(["youtube:abc"]);
  });
});

describe("playOrder", () => {
  it("is Downloaded, YouTube, then the running stream sources", () => {
    expect(playOrder(null, ["soundcloud"])).toEqual(["downloaded", "youtube", "soundcloud"]);
  });
  it("a stored list wins and the ids it lacks join at the end", () => {
    expect(playOrder(["youtube", "downloaded"], ["soundcloud", "jellyfin"]))
      .toEqual(["youtube", "downloaded", "soundcloud", "jellyfin"]);
  });
  it("stored ids not running stay in place", () => {
    expect(playOrder(["soundcloud", "youtube", "downloaded"], [])).toEqual(["soundcloud", "youtube", "downloaded"]);
  });
});

describe("videoOrder", () => {
  it("is Downloaded, YouTube, then the running sources with video", () => {
    expect(videoOrder(null, ["niconico"])).toEqual(["downloaded", "youtube", "niconico"]);
  });
  it("a stored list wins and the ids it lacks join at the end", () => {
    expect(videoOrder(["youtube", "downloaded"], ["niconico", "vimeo"]))
      .toEqual(["youtube", "downloaded", "niconico", "vimeo"]);
  });
  it("stored ids not running stay in place", () => {
    expect(videoOrder(["niconico", "youtube", "downloaded"], [])).toEqual(["niconico", "youtube", "downloaded"]);
  });
});

describe("rankStreams", () => {
  it("streams of one song rank as Play from plays them: by the Order, or by quality", () => {
    const lib = library([], [], { "soundcloud:sc1": opus(64), "jellyfin:j1": { codec: "flac", lossless: true, estimated: false } });
    const rows = [{ source: "soundcloud", id: "sc1" }, { id: "y1" }, { source: "jellyfin", id: "j1" }];
    const ids = (s: PlaySettings) => rankStreams(rows, s, ["soundcloud", "jellyfin"], lib).map((r) => r.id);
    expect(ids(playSettingsOf({ playOrder: ["jellyfin", "youtube", "soundcloud"] }))).toEqual(["j1", "y1", "sc1"]);
    expect(ids(playSettingsOf({ playFrom: "auto", playOrder: ["soundcloud", "youtube", "jellyfin"] }))).toEqual(["j1", "y1", "sc1"]);
  });
});

describe("rankCopies", () => {
  const ytLib = library([track({ id: "abc", downloaded: true })]);
  const scLib = library([track({ id: "sc:1", source: "soundcloud", downloaded: true })]);
  const song = library([
    track({ id: "abc", downloaded: true, songId: "s1" }),
    track({ id: "def", downloaded: true, songId: "s1" }),
  ]);

  it("a downloaded copy ranks at Downloaded's place in the Order, not its source's", () => {
    const lib = library([track({ id: "abc", songId: "s1", downloaded: true, fileFrom: "soundcloud:sc:9" }),
                         track({ id: "bc:1", source: "bandcamp", songId: "s1" })], [], {}, { rows: [scRow("s1")] });
    const cs = foldDownloads(copiesOf({ id: "abc" }, lib), lib);
    const ranked = (order: string[]) => keys(rankCopies(cs, playSettingsOf({ playOrder: order }), ["soundcloud", "bandcamp"], {}));
    expect(ranked(["soundcloud", "bandcamp", "youtube", "downloaded"])).toEqual(["bandcamp:bc:1", "youtube:abc", "downloaded:abc"]);
    expect(ranked(["downloaded", "bandcamp", "youtube", "soundcloud"])).toEqual(["downloaded:abc", "bandcamp:bc:1", "youtube:abc"]);
  });


  it("never touched ranks as today", () => {
    const s = playSettingsOf({});
    expect(keys(rankCopies(copiesOf({ id: "abc" }, ytLib), s, [], {}))).toEqual(["downloaded:abc", "youtube:abc"]);
    const sc = copiesOf({ id: "sc:1", source: "soundcloud" }, scLib);
    expect(keys(rankCopies(sc, s, ["soundcloud"], {}))).toEqual(["downloaded:sc:1", "soundcloud:sc:1"]);
    expect(keys(rankCopies(sc, s, [], {}))).toEqual(["downloaded:sc:1", "soundcloud:sc:1"]);
  });

  it("Order with YouTube above Downloaded streams first", () => {
    const s = playSettingsOf({ playOrder: ["youtube", "downloaded"] });
    expect(keys(rankCopies(copiesOf({ id: "abc" }, ytLib), s, [], {}))).toEqual(["youtube:abc", "downloaded:abc"]);
  });

  it("a source missing from the Order follows every known one", () => {
    const s = playSettingsOf({ playOrder: ["youtube", "downloaded"] });
    const sc = copiesOf({ id: "sc:1", source: "soundcloud" }, scLib);
    expect(keys(rankCopies([...sc].reverse(), s, [], {}))).toEqual(["downloaded:sc:1", "soundcloud:sc:1"]);
    const auto = { ...s, playFrom: "auto" as const };
    expect(keys(rankCopies([...sc].reverse(), auto, [], {}))).toEqual(["downloaded:sc:1", "soundcloud:sc:1"]);
  });

  it("Auto quality: a smaller download loses to the stream", () => {
    const s = playSettingsOf({ playFrom: "auto" });
    const memo = { "youtube:abc": youtubeQuality(251)! };
    const small = library([track({ id: "abc", downloaded: true, fileQuality: opus(70) })], [], memo);
    expect(keys(rankCopies(copiesOf({ id: "abc" }, small), s, [], {}))).toEqual(["youtube:abc", "downloaded:abc"]);
    const same = library([track({ id: "abc", downloaded: true, fileQuality: opus(130) })], [], memo);
    expect(keys(rankCopies(copiesOf({ id: "abc" }, same), s, [], {}))).toEqual(["downloaded:abc", "youtube:abc"]);
  });

  it("a stream from a source that is off ranks after every other copy", () => {
    const mixed = library([
      track({ id: "sc:1", source: "soundcloud", downloaded: true, songId: "s1" }),
      track({ id: "abc", downloaded: true, songId: "s1" }),
    ], [], { "soundcloud:sc:1": opus(256) });
    const cs = copiesOf({ id: "sc:1", source: "soundcloud" }, mixed);
    const order = playSettingsOf({ playOrder: ["soundcloud", "youtube", "downloaded"] });
    expect(keys(rankCopies(cs, order, [], {})))
      .toEqual(["youtube:abc", "downloaded:sc:1", "downloaded:abc", "soundcloud:sc:1"]);
    expect(keys(rankCopies(cs, order, ["soundcloud"], {}))[0]).toBe("soundcloud:sc:1");
    const auto = { ...order, playFrom: "auto" as const };
    expect(keys(rankCopies(cs, auto, [], {})).at(-1)).toBe("soundcloud:sc:1");
    expect(keys(rankCopies(cs, auto, ["soundcloud"], {}))[0]).toBe("soundcloud:sc:1");
    expect(keys(rankCopies(cs, order, [], { kept: "soundcloud:sc:1" }))[0]).toBe("soundcloud:sc:1");
    expect(keys(rankCopies(cs, auto, [], { pick: "soundcloud:sc:1" }))[0]).toBe("soundcloud:sc:1");
  });

  it("a copy joined by its words alone waits behind every confirmed copy until its sound confirms it", () => {
    const rows = [scRow("s1")], memo = { "soundcloud:sc:9": { codec: "flac", lossless: true, estimated: false } as Quality };
    const lib = library([track({ id: "abc", songId: "s1" })], [], memo, { rows });
    const cs = copiesOf({ id: "abc" }, lib);
    expect(cs[1].guess).toBe(true);
    for (const playFrom of ["auto", "order"] as const)
      expect(keys(rankCopies(cs, playSettingsOf({ playFrom, playOrder: ["soundcloud", "youtube"] }), ["soundcloud"], {})))
        .toEqual(["youtube:abc", "soundcloud:sc:9"]);
    expect(keys(rankCopies(cs, defaults, ["soundcloud"], { kept: "soundcloud:sc:9" }))[0]).toBe("soundcloud:sc:9");
    const heard = library([track({ id: "abc", songId: "s1" })], [], memo, { rows: [{ ...rows[0], link: { kind: "sound", why: "fingerprint", at: 6 } }] });
    expect(keys(rankCopies(copiesOf({ id: "abc" }, heard), playSettingsOf({ playFrom: "auto" }), ["soundcloud"], {}))[0]).toBe("soundcloud:sc:9");
  });

  it("a kept copy plays first and the rest follow the ranking", () => {
    expect(keys(rankCopies(copiesOf({ id: "abc" }, song), defaults, [], { kept: "youtube:abc" })))
      .toEqual(["youtube:abc", "downloaded:abc", "downloaded:def", "youtube:def"]);
  });

  it("a kept copy that is gone is ignored", () => {
    expect(keys(rankCopies(copiesOf({ id: "abc" }, song), defaults, [], { kept: "downloaded:zzz" })))
      .toEqual(["downloaded:abc", "downloaded:def", "youtube:abc", "youtube:def"]);
  });

  it("this time's pick comes before the kept copy", () => {
    expect(keys(rankCopies(copiesOf({ id: "abc" }, song), defaults, [], { kept: "youtube:abc", pick: "downloaded:def" })))
      .toEqual(["downloaded:def", "youtube:abc", "downloaded:abc", "youtube:def"]);
  });
});

describe("songCover", () => {
  const folder = track({ id: "folder:a.mp3", source: "folder", songId: "s1" });
  const jf = track({ id: "jf:1", source: "jellyfin", songId: "s1", thumbnail: "http://jf.lan/pic/1.jpg" });
  const sc: StoredCopy = { ...scRow("s1"), link: { kind: "key", why: "isrc", at: 5 },
                           data: { ...scRow("s1").data, thumbnail: "https://i1.sndcdn.com/a.jpg" } };
  const yt: StoredCopy = { ...scRow("s1"), source: "youtube", id: "vid12345678", data: { title: "Song", artists: ["A"] } };
  const streams = ["soundcloud", "jellyfin", "folder"];
  const pic = (lib: CopyLibrary, order: string[], o: { kept?: string; playFrom?: "auto" } = {}) =>
    songCover({ id: "folder:a.mp3" }, lib, playSettingsOf({ playOrder: order, ...(o.playFrom ? { playFrom: o.playFrom } : {}) }),
                streams, o.kept);

  it("is the picture of the first copy in play order that has one", () => {
    const lib = library([folder, jf], [], {}, { rows: [sc] });
    expect(pic(lib, ["soundcloud", "jellyfin", "folder", "youtube"])).toBe("https://i1.sndcdn.com/a.jpg");
    expect(pic(lib, ["jellyfin", "soundcloud", "folder", "youtube"])).toBe("http://jf.lan/pic/1.jpg");
    expect(pic(library([folder, track({ ...jf, thumbnail: "" })], [], {}, { rows: [sc] }), ["jellyfin", "soundcloud"]))
      .toBe("https://i1.sndcdn.com/a.jpg");
  });

  it("the copy kept to play comes first", () => {
    const lib = library([folder, jf], [], {}, { rows: [sc] });
    expect(pic(lib, ["jellyfin", "soundcloud"], { kept: "soundcloud:sc:9" })).toBe("https://i1.sndcdn.com/a.jpg");
  });

  it("a YouTube copy shows its video's picture", () => {
    expect(pic(library([folder], [], {}, { rows: [yt] }), ["youtube"])).toBe("https://i.ytimg.com/vi/vid12345678/hqdefault.jpg");
  });

  it("none with Merge off or no other copy", () => {
    expect(pic(library([folder, jf], [], {}, { rows: [sc], on: false }), ["jellyfin"])).toBeUndefined();
    expect(pic(library([folder]), ["folder"])).toBeUndefined();
  });
});

describe("playSettingsOf", () => {
  it("reads nothing set as the defaults", () => {
    expect(playSettingsOf({})).toEqual(defaults);
  });

  it("reads what is set", () => {
    expect(playSettingsOf({ playFrom: "auto", playOrder: ["youtube"], hideUnplayable: false }))
      .toEqual({ playFrom: "auto", playOrder: ["youtube"], hideUnplayable: false });
    expect(playSettingsOf({ downloadQuality: "low" } as any)).toEqual(defaults);
  });

  it("garbage settings rank as unset", () => {
    expect(playSettingsOf({ playFrom: "best", playOrder: "x", hideUnplayable: "yes" } as any))
      .toEqual(defaults);
    expect(playSettingsOf({ playOrder: ["youtube", 3] } as any).playOrder).toBeNull();
  });
});

describe("downloadCopy", () => {
  const song = library([
    track({ id: "abc", downloaded: true, fileQuality: opus(320), songId: "s1" }),
    track({ id: "sc:1", source: "soundcloud", songId: "s1" }),
  ], [], { "youtube:abc": opus(64), "soundcloud:sc:1": opus(130) });
  const cs = copiesOf({ id: "abc" }, song);
  const order = playOrder(null, ["soundcloud"]);

  it("stores the best stream", () => {
    expect(downloadCopy(cs, order)?.key).toBe("soundcloud:sc:1");
    const near = library([
      track({ id: "abc", songId: "s1" }),
      track({ id: "sc:1", source: "soundcloud", songId: "s1" }),
    ], [], { "youtube:abc": opus(130), "soundcloud:sc:1": { codec: "aac", bitrate: 160, estimated: false } });
    expect(downloadCopy(copiesOf({ id: "abc" }, near), ["youtube", "soundcloud"])?.key).toBe("soundcloud:sc:1");
  });

  it("with no scored stream stores the first in order", () => {
    const unscored = library([
      track({ id: "sc:1", source: "soundcloud", songId: "s1" }),
      track({ id: "bc:1", source: "bandcamp", songId: "s1" }),
    ]);
    const both = copiesOf({ id: "sc:1", source: "soundcloud" }, unscored);
    expect(downloadCopy(both, ["bandcamp", "soundcloud"])?.key).toBe("bandcamp:bc:1");
  });

  it("no stream copy is nothing to download", () => {
    const fileOnly = library([track({ id: "local-1", downloaded: true })]);
    expect(downloadCopy(copiesOf({ id: "local-1" }, fileOnly), order)).toBeUndefined();
    expect(downloadCopy([], order)).toBeUndefined();
  });
});

describe("a copy's address", () => {
  it("is a file's path, YouTube's watch page or the source's page; none otherwise", () => {
    expect(copyAddress("youtube", "dQw4w9WgXcQ")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(copyAddress("youtube", "local-abc", undefined, "/music/a.flac")).toBe("/music/a.flac");
    expect(copyAddress("youtube", "local-abc")).toBe("");
    expect(copyAddress("soundcloud", "sc:1", "https://soundcloud.com/x/y")).toBe("https://soundcloud.com/x/y");
    expect(copyAddress("jellyfin", "j1", "http://192.168.1.5:8096/web/#/details?id=j1")).toBe("http://192.168.1.5:8096/web/#/details?id=j1");
    const file = resolve("/music/a b.mp3");
    expect(pathToFileURL(file).href).toContain("a%20b.mp3");
    expect(copyAddress("web", "w1", pathToFileURL(file).href)).toBe(file);
    expect(copyAddress("web", "w1", "javascript:alert(1)")).toBe("");
    expect(copyAddress("plex", "p1")).toBe("");
  });
});
