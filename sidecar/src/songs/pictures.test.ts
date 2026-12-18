import { describe, it, expect, vi, afterEach } from "vitest";
import { pathToFileURL } from "url";
import { picturesOf, picturesAllowed, rankPictures, pictureFor, songPicture, songMeasured, songVideoMap, songVideoEdit, songPictures, songPictureKeep,
         songPictureDelay, songPicturesLearned, songVideoCheck, songVideoFile, songVideoFileHeight, songVideoLink, songVideoRetry, songVideoUnlink, StillMemo, VideoTypes, type Picture, type PictureDeps, type PictureLibrary, type PictureRequest } from "./pictures";
import type { StoredLink, LinkData, Segment } from "./model";
import { songAddVideo } from "./add-link";
import { copiesOf } from "./copies";
import { MAPPER } from "./syncmap";
import type { LibraryTrack } from "../library";
import type { StoredCopy } from "../library-db";
import type { VideoSettings } from "../settings";

function track(t: Partial<LibraryTrack> & { id: string }): LibraryTrack {
  return { title: t.id, channel: "", duration: 0, thumbnail: "", downloaded: false, addedAt: 0, songId: "song:a", ...t };
}

function library(tracks: LibraryTrack[], o: { rows?: StoredCopy[]; links?: StoredLink[]; still?: string[]; video?: string[] } = {}): PictureLibrary {
  return {
    track: (id) => tracks.find((t) => t.id === id),
    tracksOfSong: (songId) => tracks.filter((t) => t.songId === songId),
    fileExists: (t) => t.downloaded,
    streamQuality: () => undefined,
    streamLevels: () => undefined,
    sourceQualities: () => undefined,
    songOf: (t) => tracks.find((x) => x.id === t.id)?.songId ?? "song:a",
    matchedCopies: (songId) => (o.rows ?? []).filter((r) => r.songId === songId && r.state === "merged"),
    offeredCopies: () => [],
    mergeOn: () => true,
    videoLinks: (songId) => (o.links ?? []).filter((l) => l.songId === songId),
    videoFileOf: (t) => t.videoFile ? `/dl/video/${t.videoFile}` : null,
    isStill: (key) => (o.still ?? []).includes(key),
    videoSources: () => o.video ?? [],
  };
}

const likely = { kind: "likely" as const, why: "metadata", at: 5 };
const row = (source: string, id: string, title = "Song"): StoredCopy => ({
  songId: "song:a", source, id, state: "merged", link: likely, data: { title, artists: ["A"] }, used: 0,
});
const link = (source: string, id: string, data: Partial<LinkData> = {}): StoredLink => ({
  songId: "song:a", source, id, map: [{ from: 0, to: 200, videoAt: 12 }],
  data: { how: "likely", state: "linked", at: 1, title: "Song (Official Video)", mapper: MAPPER, ...data },
});
const settings = (s: Partial<VideoSettings> = {}): VideoSettings =>
  ({ videoRanking: "order", videoOrder: null, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace", ...s });
const keys = (ps: Picture[]) => ps.map((p) => p.key);

describe("picturesOf", () => {
  it("a YouTube track's own video is its picture", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc" })]));
    expect(ps).toEqual([expect.objectContaining({ key: "youtube:abc", kind: "copy", source: "youtube", id: "abc", recording: "same", trackId: "abc" })]);
  });

  it("a still YouTube copy is no picture", () => {
    expect(picturesOf({ id: "abc" }, library([track({ id: "abc" })], { still: ["youtube:abc"] }))).toEqual([]);
  });

  it("a SoundCloud copy of the song has no picture of its own; the song's YouTube copy shows", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc" })], { rows: [row("soundcloud", "1")] }));
    expect(keys(picturesAllowed("soundcloud:1", ps, settings()))).toEqual(["youtube:abc"]);
  });

  it("an unmatched link is no picture", () => {
    const lib = library([track({ id: "abc" })], { links: [link("youtube", "omv1", { state: "unmatched" }),
                                                          link("file", "/v/a.mkv", { how: "file", state: "unmatched" })] });
    expect(keys(picturesOf({ id: "abc" }, lib))).toEqual(["youtube:abc"]);
  });

  it("a downloaded video, a linked file and a link are pictures of their own kinds", () => {
    const lib = library([track({ id: "abc", videoFile: "abc.webm", videoQuality: { codec: "vp9", height: 1080, estimated: false },
                                 localVideo: "/v/a.mkv" })],
                        { links: [link("youtube", "omv1"), link("file", "/v/a.mkv", { how: "file", title: undefined })] });
    const ps = picturesOf({ id: "abc" }, lib);
    expect(ps).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "downloaded:abc", kind: "file", recording: "same", height: 1080, trackId: "abc" }),
      expect.objectContaining({ key: "file:/v/a.mkv", kind: "file", recording: "other", trackId: "abc", name: "a.mkv",
                                link: expect.objectContaining({ map: [{ from: 0, to: 200, videoAt: 12 }] }) }),
      expect.objectContaining({ key: "link:youtube:omv1", kind: "link", source: "youtube", id: "omv1", recording: "other",
                                name: "Song (Official Video)" }),
    ]));
    expect(ps).toHaveLength(4);
  });

  it("a link that is also a copy of the song is no link, only that copy", () => {
    const lib = library([track({ id: "abc" })], { rows: [row("youtube", "omv1")], links: [link("youtube", "omv1")] });
    const ps = picturesOf({ id: "abc" }, lib);
    expect(keys(ps)).toEqual(["youtube:abc", "youtube:omv1"]);
    expect(ps.every((p) => p.kind === "copy")).toBe(true);
  });

  it("a plugin copy is a picture only while its source runs with video", () => {
    const lib = (video: string[]) => library([track({ id: "abc" })], { rows: [row("vimeo", "v1")], video });
    expect(keys(picturesOf({ id: "abc" }, lib([])))).toEqual(["youtube:abc"]);
    expect(keys(picturesOf({ id: "abc" }, lib(["vimeo"])))).toEqual(["youtube:abc", "vimeo:v1"]);
  });
});

describe("picturesAllowed", () => {
  const lib = library([track({ id: "abc", downloaded: true, videoFile: "abc.webm" }),
                       track({ id: "sc:1", source: "soundcloud", localVideo: "/v/b.mkv" })],
                      { links: [link("youtube", "omv1"), link("file", "/v/b.mkv", { how: "file" })] });
  const ps = picturesOf({ id: "abc" }, lib);

  it("a copy with pictures of its own shows only those, a track's file and linked file among them", () => {
    expect(keys(picturesAllowed("youtube:abc", ps, settings()))).toEqual(["youtube:abc", "downloaded:abc"]);
    expect(keys(picturesAllowed("downloaded:abc", ps, settings()))).toEqual(["youtube:abc", "downloaded:abc"]);
    expect(keys(picturesAllowed("soundcloud:sc:1", ps, settings()))).toEqual(["file:/v/b.mkv"]);
  });

  it("a copy with no picture of its own takes the song's pictures", () => {
    expect(keys(picturesAllowed("deezer:9", ps, settings()))).toEqual(keys(ps));
  });

  it("a picked or kept picture of another copy stays beside the copy's own", () => {
    expect(keys(picturesAllowed("youtube:abc", ps, settings(), [undefined, "link:youtube:omv1"])))
      .toEqual(["youtube:abc", "downloaded:abc", "link:youtube:omv1"]);
  });

  it("a stored Video from is ignored", () => {
    for (const videoFrom of ["same", "any"]) {
      const stale = { ...settings(), videoFrom } as VideoSettings;
      expect(keys(picturesAllowed("youtube:abc", ps, stale))).toEqual(["youtube:abc", "downloaded:abc"]);
      expect(keys(picturesAllowed("deezer:9", ps, stale))).toEqual(keys(ps));
    }
  });
});

describe("rankPictures", () => {
  const ytTrack = track({ id: "abc", videoFile: "abc.webm" });

  it("a downloaded video ranks first by default", () => {
    const ps = picturesOf({ id: "abc" }, library([ytTrack]));
    expect(keys(ps)).toEqual(["youtube:abc", "downloaded:abc"]);
    expect(keys(rankPictures(ps, settings(), [], {}))).toEqual(["downloaded:abc", "youtube:abc"]);
  });

  it("Video order with YouTube first", () => {
    const ps = picturesOf({ id: "abc" }, library([ytTrack], { rows: [row("vimeo", "v1")], video: ["vimeo"] }));
    expect(keys(rankPictures(ps, settings({ videoOrder: ["vimeo", "youtube"] }), ["vimeo"], {})))
      .toEqual(["vimeo:v1", "youtube:abc", "downloaded:abc"]);
    expect(keys(rankPictures(ps, settings({ videoOrder: ["youtube"] }), ["vimeo"], {})))
      .toEqual(["youtube:abc", "downloaded:abc", "vimeo:v1"]);
  });

  it("a linked file comes before a downloaded video, and copies of the same recording before links of one source", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc", localVideo: "/v/a.mkv", videoFile: "abc.webm" })],
                                                 { links: [link("youtube", "omv1"), link("file", "/v/a.mkv", { how: "file" })] }));
    expect(keys(ps.filter((p) => p.recording === "other"))).toEqual(["file:/v/a.mkv", "link:youtube:omv1"]);
    expect(keys(rankPictures([...ps].reverse(), settings(), [], {})))
      .toEqual(["file:/v/a.mkv", "downloaded:abc", "youtube:abc", "link:youtube:omv1"]);
  });

  it("a linked file stays before a downloaded video under Auto quality", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc", localVideo: "/v/a.mkv", videoFile: "abc.webm",
      localVideoQuality: { codec: "h264", height: 480, estimated: false }, videoQuality: { codec: "vp9", height: 1080, estimated: false } })],
      { links: [link("file", "/v/a.mkv", { how: "file" })] }));
    expect(ps.find((p) => p.key === "file:/v/a.mkv")?.height).toBe(480);
    expect(keys(rankPictures(ps, settings({ videoRanking: "auto" }), [], { cap: 720 })))
      .toEqual(["file:/v/a.mkv", "downloaded:abc", "youtube:abc"]);
  });

  it("a different edit ranks after every picture of the same recording, whatever its source's place", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc" })],
                                                 { rows: [row("vimeo", "v1")], video: ["vimeo"], links: [link("youtube", "omv")] }));
    const order = settings({ videoOrder: ["youtube", "downloaded"] });
    expect(keys(rankPictures(ps, order, ["vimeo"], {}))).toEqual(["youtube:abc", "vimeo:v1", "link:youtube:omv"]);
    expect(keys(rankPictures(ps, { ...order, videoRanking: "auto" }, ["vimeo"], { cap: 720 })))
      .toEqual(["youtube:abc", "vimeo:v1", "link:youtube:omv"]);
  });

  it("a downloaded video of a still YouTube copy is no picture", () => {
    expect(picturesOf({ id: "abc" }, library([ytTrack], { still: ["youtube:abc"] }))).toEqual([]);
    expect(picturesOf({ id: "abc" }, library([{ ...ytTrack, videoStill: true }], { still: ["youtube:abc"] }))).toEqual([]);
    expect(picturesOf({ id: "abc" }, library([{ ...ytTrack, videoStill: true }]))).toEqual([]);
  });

  it("the playing copy's own pictures rank by height within the cap", () => {
    const ps = (height: number) => picturesOf({ id: "abc" }, library([track({ id: "abc", videoFile: "abc.webm",
      videoQuality: { codec: "vp9", height, estimated: false } })]));
    const s = settings();
    expect(keys(rankPictures(picturesAllowed("youtube:abc", ps(480), s), s, [], { cap: 1080, sound: "youtube:abc" })))
      .toEqual(["youtube:abc", "downloaded:abc"]);
    expect(keys(rankPictures(picturesAllowed("youtube:abc", ps(1080), s), s, [], { cap: 720, sound: "youtube:abc" })))
      .toEqual(["downloaded:abc", "youtube:abc"]);
  });

  it("a linked file comes first among the playing copy's own pictures, whatever its height", () => {
    const ps = (height?: number) => picturesOf({ id: "abc" }, library([track({ id: "abc", localVideo: "/v/a.mkv",
      ...(height ? { localVideoQuality: { codec: "h264", height, estimated: false } } : {}) })],
      { links: [link("file", "/v/a.mkv", { how: "file" })] }));
    for (const h of [undefined, 360]) {
      const all = ps(h);
      expect(keys(rankPictures(picturesAllowed("youtube:abc", all, settings()), settings(), [], { cap: 1080, sound: "youtube:abc" })))
        .toEqual(["file:/v/a.mkv", "youtube:abc"]);
      expect(keys(rankPictures(picturesAllowed("youtube:abc", all, settings()), settings(), [], { cap: 1080, sound: "youtube:abc", pick: "youtube:abc" })))
        .toEqual(["youtube:abc", "file:/v/a.mkv"]);
    }
  });

  it("a YouTube link counts at the cap's height, and an unknown height ranks last under Auto quality", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc" })],
                                                 { rows: [row("vimeo", "v1")], video: ["vimeo"], links: [link("vimeo", "x"), link("youtube", "omv")] }));
    const auto = settings({ videoRanking: "auto", videoOrder: ["vimeo", "youtube"] });
    expect(keys(rankPictures(ps, auto, ["vimeo"], { cap: 720 }))).toEqual(["youtube:abc", "vimeo:v1", "link:youtube:omv", "link:vimeo:x"]);
  });

  it("Order ignores height", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc", videoFile: "abc.webm",
      videoQuality: { codec: "vp9", height: 480, estimated: false } })]));
    expect(keys(rankPictures(ps, settings(), [], { cap: 1080 }))).toEqual(["downloaded:abc", "youtube:abc"]);
  });

  it("with no cap a YouTube picture's height is unknown under Auto quality", () => {
    const ps = picturesOf({ id: "abc" }, library([track({ id: "abc", videoFile: "abc.webm",
      videoQuality: { codec: "vp9", height: 480, estimated: false } })]));
    expect(keys(rankPictures(ps, settings({ videoRanking: "auto", videoOrder: ["youtube"] }), [], {})))
      .toEqual(["downloaded:abc", "youtube:abc"]);
  });

  it("Auto quality without a cap says so in the log", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const ps = picturesOf({ id: "abc" }, library([track({ id: "abc" })]));
      rankPictures(ps, settings({ videoRanking: "auto" }), [], { cap: 720 });
      rankPictures(ps, settings(), [], {});
      expect(err).not.toHaveBeenCalled();
      rankPictures(ps, settings({ videoRanking: "auto" }), [], {});
      expect(err).toHaveBeenCalledWith("[video] Auto quality ranks with no Video quality cap: YouTube heights are unknown");
      err.mockClear();
      const files = picturesOf({ id: "abc" }, library([track({ id: "abc", source: "soundcloud", videoFile: "abc.webm" })]));
      expect(keys(files)).toEqual(["downloaded:abc"]);
      rankPictures(files, settings({ videoRanking: "auto" }), [], {});
      expect(err).not.toHaveBeenCalled();
    } finally { err.mockRestore(); }
  });

  it("Auto quality ranks by height, ties by order", () => {
    const file = (height: number) => picturesOf({ id: "abc" }, library([track({ id: "abc", videoFile: "abc.webm",
      videoQuality: { codec: "vp9", height, estimated: false } })]));
    const auto = settings({ videoRanking: "auto", videoOrder: ["youtube", "downloaded"] });
    expect(keys(rankPictures(file(1080), auto, [], { cap: 720 }))).toEqual(["downloaded:abc", "youtube:abc"]);
    expect(keys(rankPictures(file(720), auto, [], { cap: 720 }))).toEqual(["youtube:abc", "downloaded:abc"]);
  });

  it("a kept picture plays first; this time's pick before it", () => {
    const ps = picturesOf({ id: "abc" }, library([ytTrack], { links: [link("youtube", "omv1")] }));
    expect(keys(rankPictures(ps, settings(), [], { kept: "link:youtube:omv1" })))
      .toEqual(["link:youtube:omv1", "downloaded:abc", "youtube:abc"]);
    expect(keys(rankPictures(ps, settings(), [], { kept: "link:youtube:omv1", pick: "youtube:abc" })))
      .toEqual(["youtube:abc", "link:youtube:omv1", "downloaded:abc"]);
  });

  it("a kept picture that is gone is ignored", () => {
    const ps = picturesOf({ id: "abc" }, library([ytTrack]));
    expect(keys(rankPictures(ps, settings(), [], { kept: "link:youtube:gone", pick: "file:/v/gone.mkv" })))
      .toEqual(["downloaded:abc", "youtube:abc"]);
  });
});

function world(tracks: LibraryTrack[], o: {
  rows?: StoredCopy[]; links?: StoredLink[]; video?: string[]; leads?: Record<string, number>; ref?: string;
  settings?: Partial<VideoSettings>; yt?: Record<string, { ok: boolean; still?: boolean; error?: string } | Error>;
  alignment?: (from: string, to: string) => number | undefined; offline?: boolean; files?: string[];
} = {}) {
  const links = [...(o.links ?? [])];
  const leads = new Map(Object.entries(o.leads ?? {}).map(([k, lead]) => [k, { lead, how: "window" }]));
  const data: Record<string, Record<string, unknown>> = { "song:a": o.ref ? { leadRef: o.ref } : {} };
  const memo = new StillMemo(), types = new VideoTypes();
  const lib: PictureLibrary = { ...library(tracks, { rows: o.rows, video: o.video }), videoLinks: (songId) => links.filter((l) => l.songId === songId),
                                isStill: (key) => memo.has(key), videoTypeOf: (key) => types.get(key) };
  const log = vi.fn();
  const deps: PictureDeps = {
    lib, still: memo, types,
    store: {
      songData: (id) => ({ ...(data[id] ?? {}) }),
      setSongData: (id, d) => { data[id] = d; },
      videoLinks: lib.videoLinks,
      putVideoLink: (l) => { const i = links.findIndex((x) => x.source === l.source && x.id === l.id); if (i >= 0) links[i] = l; else links.push(l); },
      setVideoMap: (songId, source, id, map) => { const l = links.find((x) => x.source === source && x.id === id); if (l) l.map = map; },
      dropVideoLink: (songId, source, id) => { const i = links.findIndex((x) => x.source === source && x.id === id); if (i >= 0) links.splice(i, 1); },
      leads: () => new Map(leads),
      putLead: (songId, copy, lead, how) => { data[songId] ??= {}; data[songId].leadRef ??= copy; leads.set(copy, { lead, how }); },
    },
    settings: () => settings(o.settings),
    alignment: o.alignment,
    youtubeVideo: vi.fn(async (id: string) => {
      const a = o.yt?.[id];
      if (a instanceof Error) throw a;
      return a ? { ...a, ...(a.ok ? { url: `https://yt/${id}` } : {}) } : { ok: true, url: `https://yt/${id}`, still: false };
    }),
    plugin: vi.fn(async (source: string, id: string) => ({ url: `https://${source}/${id}` })),
    sound: vi.fn(async (key: string) => `https://snd/${key}`),
    fileExists: (path) => (o.files ?? []).includes(path),
    markStill: vi.fn((id: string) => { const t = tracks.find((x) => x.id === id); if (t) t.videoStill = true; }),
    setVideoOffset: vi.fn(),
    unlinkFile: vi.fn(),
    offline: () => o.offline === true,
    changed: vi.fn(),
    now: () => 1000,
    log,
  };
  return { deps, links, leads, data, log };
}
const ask = (sound: string, x: Partial<PictureRequest> = {}): PictureRequest => ({ sound, maxHeight: 1080, codecs: ["vp9"], ...x });
const omv = (map = [{ from: 0, to: 200, videoAt: 12 }], data: Partial<LinkData> = {}) => ({ ...link("youtube", "omv1", data), map });

describe("song/picture", () => {
  it("a mapped link answers its map in the sound copy's time", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv()], leads: { "youtube:abc": 0, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1", { pick: "link:youtube:omv1" }), w.deps)).toEqual({
      ok: true, key: "link:youtube:omv1", kind: "link", source: "youtube", name: "Song (Official Video)", url: "https://yt/omv1",
      map: [{ from: 0, to: 201.3, videoAt: 10.7 }] });
  });

  it("a linked video played as its own version shows itself in step", async () => {
    const w = world([track({ id: "abc" })], { links: [omv([], { state: "unmatched", delay: 40 })] });
    expect(await pictureFor({ id: "abc" }, ask("link:youtube:omv1"), w.deps)).toEqual({
      ok: true, key: "link:youtube:omv1", kind: "link", source: "youtube", name: "Song (Official Video)", url: "https://yt/omv1",
      map: [{ from: 0, to: 0, videoAt: 0.04 }], delay: 40 });
  });

  it("Video extras: Play answers a mapped link's own sound beside its map; Skip, a copy or an unmapped link do not", async () => {
    const tracks = () => [track({ id: "abc" })];
    const at = (o: Parameters<typeof world>[1]) => world(tracks(), { leads: { "youtube:abc": 0 }, ref: "youtube:abc", ...o });
    const play = at({ links: [omv()], settings: { videoExtras: "play" } });
    play.deps.listen = vi.fn(async (key: string) => `https://listen/${key}`);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), play.deps))
      .toMatchObject({ key: "link:youtube:omv1", map: [{ from: 0, to: 200, videoAt: 12 }], extras: "https://listen/youtube:omv1" });
    const skip = at({ links: [omv()] });
    skip.deps.listen = vi.fn(async (key: string) => `https://listen/${key}`);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), skip.deps)).not.toHaveProperty("extras");
    expect(skip.deps.listen).not.toHaveBeenCalled();
    const copy = at({ settings: { videoExtras: "play" } });
    copy.deps.listen = vi.fn(async (key: string) => `https://listen/${key}`);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), copy.deps)).not.toHaveProperty("extras");
    const unmapped = at({ links: [omv([])], settings: { videoExtras: "play" } });
    unmapped.deps.listen = vi.fn(async (key: string) => `https://listen/${key}`);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), unmapped.deps)).not.toHaveProperty("extras");
    const version = at({ links: [omv()], settings: { videoExtras: "play" } });
    version.deps.listen = vi.fn(async (key: string) => `https://listen/${key}`);
    expect(await pictureFor({ id: "abc" }, ask("link:youtube:omv1"), version.deps)).not.toHaveProperty("extras");
    const gone = at({ links: [omv()], settings: { videoExtras: "play" } });
    gone.deps.listen = vi.fn(async () => undefined);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), gone.deps))
      .toMatchObject({ ok: true, key: "link:youtube:omv1" });
  });

  it("a picture copy answers one open segment from the leads", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], leads: { "youtube:abc": 0, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps))
      .toMatchObject({ ok: true, key: "youtube:abc", url: "https://yt/abc", map: [{ from: 0, to: 0, videoAt: -1.3 }] });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ key: "youtube:abc", map: [{ from: 0, to: 0, videoAt: 0 }] });
  });

  it("an unmapped link asks for a map", async () => {
    const w = world([track({ id: "abc" })], { links: [omv([])], ref: "youtube:abc", leads: { "youtube:abc": 0 } });
    const r = await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps);
    expect(r).toMatchObject({ ok: true, key: "link:youtube:omv1", url: "https://yt/omv1",
                              measure: { what: "map", audio: "https://snd/youtube:omv1", against: "link:youtube:omv1" } });
    expect(r).not.toHaveProperty("map");
  });

  it("a picture copy with an unknown lead asks for one window", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    const r = await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps);
    expect(r).toMatchObject({ ok: true, key: "youtube:abc", measure: { what: "lead", audio: "https://snd/youtube:abc", against: "youtube:abc" } });
    expect(r).not.toHaveProperty("map");
  });

  it("print alignment fills an unknown lead without asking", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], leads: { "youtube:abc": 0 }, ref: "youtube:abc",
                                              alignment: (from, to) => from === "youtube:abc" && to === "soundcloud:1" ? 1.3 : undefined });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps)).toMatchObject({ key: "youtube:abc", map: [{ from: 0, to: 0, videoAt: -1.3 }] });
    expect(w.leads.get("soundcloud:1")).toEqual({ lead: 1.3, how: "print" });
  });

  it("the answer names the song song/pictureChanged names, picture or none", async () => {
    const w = world([track({ id: "abc", songId: "song:abc" })], { rows: [row("soundcloud", "1")], leads: { "youtube:abc": 0, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    expect(await songPicture({ id: "abc" }, ask("soundcloud:1"), w.deps)).toMatchObject({ ok: true, key: "youtube:abc", songId: "song:abc" });
    const none = world([track({ id: "abc", songId: "song:abc" })], { links: [omv(undefined, { state: "unmatched" })], yt: { abc: { ok: true, still: true } } });
    expect(await songPicture({ id: "abc" }, ask("youtube:abc"), none.deps)).toEqual({ ok: false, songId: "song:abc" });
  });

  it("an unmatched link is no picture over the copy it was measured against", async () => {
    const w = world([track({ id: "abc" })], { links: [omv(undefined, { state: "unmatched", triedOver: ["youtube:abc"] })], yt: { abc: { ok: true, still: true } } });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps)).toEqual({ ok: false });
  });

  it("a still YouTube answer falls through to the next picture and is remembered", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("youtube", "xyz")], links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc",
                                              yt: { abc: { ok: true, still: true }, xyz: { ok: true, still: true } } });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ key: "link:youtube:omv1" });
    expect(w.deps.markStill).toHaveBeenCalledWith("abc");
    expect(w.deps.still.has("youtube:xyz")).toBe(true);
    vi.mocked(w.deps.youtubeVideo).mockClear();
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ key: "link:youtube:omv1" });
    expect(vi.mocked(w.deps.youtubeVideo).mock.calls.map((c) => c[0])).toEqual(["omv1"]);
  });

  it("a plugin picture is resolved for \"picture\"", async () => {
    const w = world([track({ id: "abc", videoStill: true })], { rows: [row("vimeo", "v1")], video: ["vimeo"] });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "vimeo:v1" }), w.deps))
      .toMatchObject({ key: "vimeo:v1", kind: "copy", url: "https://vimeo/v1" });
    expect(w.deps.plugin).toHaveBeenCalledWith("vimeo", "v1", { for: "picture" });
  });

  it("a failing picture falls through, all failing answers none", async () => {
    const w = world([track({ id: "abc", title: "Song" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc",
                                                             yt: { abc: new Error("boom\nstack") } });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ key: "link:youtube:omv1" });
    expect(w.log).toHaveBeenCalledWith("[video] Song: youtube:abc failed: boom");
    const none = world([track({ id: "abc", title: "Song" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc",
                                                                yt: { abc: { ok: false, error: "No video" }, omv1: new Error("gone") } });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), none.deps)).toEqual({ ok: false });
    expect(none.log).toHaveBeenCalledWith("[video] Song: link:youtube:omv1 failed: gone");
  });

  it("a copy with a picture of its own shows it; a copy with none shows another copy's, in step", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("vimeo", "v1"), row("soundcloud", "1")], video: ["vimeo"],
                                              leads: { "youtube:abc": 0, "vimeo:v1": 0.5, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    expect(await pictureFor({ id: "abc" }, ask("vimeo:v1"), w.deps)).toMatchObject({ ok: true, key: "vimeo:v1" });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "youtube:abc" });
    const borrowed = await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps) as { key: string; map: Segment[] };
    expect(borrowed).toMatchObject({ ok: true, key: "youtube:abc" });
    expect(borrowed.map[0].videoAt - borrowed.map[0].from).toBeCloseTo(-1.3, 9);
  });

  it("a picked picture of another copy shows over the playing copy's own", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("vimeo", "v1")], video: ["vimeo"],
                                              leads: { "youtube:abc": 0, "vimeo:v1": 0.5 }, ref: "youtube:abc" });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "vimeo:v1" }), w.deps)).toMatchObject({ ok: true, key: "vimeo:v1" });
  });

  it("a stored Video from is ignored", async () => {
    for (const videoFrom of ["same", "any"]) {
      const w = world([track({ id: "abc" })], { rows: [row("vimeo", "v1"), row("soundcloud", "1")], video: ["vimeo"],
                                                leads: { "youtube:abc": 0, "vimeo:v1": 0.5, "soundcloud:1": 1.3 }, ref: "youtube:abc",
                                                settings: { videoFrom } as Partial<VideoSettings> });
      expect(await pictureFor({ id: "abc" }, ask("vimeo:v1"), w.deps)).toMatchObject({ ok: true, key: "vimeo:v1" });
      expect(await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps)).toMatchObject({ ok: true, key: "youtube:abc" });
    }
  });

  it("a linked file that is gone is no picture", async () => {
    const w = world([track({ id: "abc", localVideo: "/v/a.mkv", videoStill: true })], { links: [link("file", "/v/a.mkv", { how: "file" })] });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toEqual({ ok: false });
  });

  it("offline, a downloaded video of the chosen picture plays; with neither, the artwork", async () => {
    const dl = world([track({ id: "abc", videoFile: "abc.webm" })], { offline: true, settings: { videoOrder: ["youtube", "downloaded"] } });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), dl.deps)).toMatchObject({ key: "downloaded:abc", url: pathToFileURL("/dl/video/abc.webm").href });
    expect(dl.deps.youtubeVideo).not.toHaveBeenCalled();
    const none = world([track({ id: "abc" }), track({ id: "def", videoFile: "def.webm", songId: "song:b" })], { links: [omv()], offline: true });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), none.deps)).toEqual({ ok: false });
    expect(none.deps.youtubeVideo).not.toHaveBeenCalled();
  });
});

describe("song/measured and song/videoMap", () => {
  it("the first measure makes its copy the reference", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")] });
    expect(songMeasured({ id: "abc" }, { a: "soundcloud:1", b: "youtube:abc", offset: -1.3, how: "window" }, w.deps)).toEqual({ ok: true, changed: true });
    expect(w.data["song:a"].leadRef).toBe("soundcloud:1");
    expect(Object.fromEntries(w.leads)).toEqual({ "soundcloud:1": { lead: 0, how: "window" }, "youtube:abc": { lead: -1.3, how: "window" } });
    expect(w.deps.changed).toHaveBeenCalledWith("song:a");
  });

  it("a switch's offset stores the new copy's lead", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], leads: { "youtube:abc": 0.5 }, ref: "youtube:abc" });
    songMeasured({ id: "abc" }, { a: "youtube:abc", b: "soundcloud:1", offset: 1.3, how: "switch" }, w.deps);
    expect(w.leads.get("soundcloud:1")).toEqual({ lead: 1.8, how: "switch" });
    expect(w.leads.get("youtube:abc")).toEqual({ lead: 0.5, how: "window" });
    expect(songMeasured({ id: "abc" }, { a: "youtube:abc", b: "soundcloud:1", offset: 1.4, how: "switch" }, w.deps)).toEqual({ ok: true, changed: false });
    expect(w.leads.get("soundcloud:1")).toEqual({ lead: 1.8, how: "switch" });
  });

  it("a window against a mapped video gives the sound copy's lead", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([{ from: 10, to: 70, videoAt: 30 }])],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    songMeasured({ id: "abc" }, { a: "soundcloud:1", b: "link:youtube:omv1", offset: 21.3, at: 40, how: "window" }, w.deps);
    expect(w.leads.get("soundcloud:1")?.lead).toBeCloseTo(-1.3, 9);
    expect(w.leads.get("soundcloud:1")?.how).toBe("window");
  });

  it("a map under 30 % coverage is stored unmatched", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([])], leads: { "youtube:abc": 0, "soundcloud:1": 1.3 },
                                              ref: "youtube:abc" });
    expect(songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "soundcloud:1", map: [{ from: 1.3, to: 51.3, videoAt: 3 }], duration: 200 }, w.deps))
      .toEqual({ ok: true, state: "unmatched" });
    expect(w.links[0]).toMatchObject({ map: [{ from: 0, to: 50, videoAt: 3 }], data: { state: "unmatched" } });
    expect(songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "soundcloud:1", map: [{ from: 11.3, to: 131.3, videoAt: 20 }], duration: 200 }, w.deps))
      .toEqual({ ok: true, state: "linked" });
    expect(w.links[0]).toMatchObject({ map: [{ from: 10, to: 130, videoAt: 20 }], data: { state: "linked" } });
    expect(w.deps.changed).toHaveBeenCalledWith("song:a");
    expect(songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "soundcloud:1", map: [{ from: 1.3, to: 51.3, videoAt: 3 }], duration: 200,
                                       unmatchedFrom: 51.3 }, w.deps)).toEqual({ ok: true, state: "unmatched" });
    expect(w.links[0].data).not.toHaveProperty("unmatchedFrom");
  });

  it("a map's unmatched tail is stored with it in recording time, listed in the track's own, and gone with the next map", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv()], leads: { "youtube:abc": 0.5, "soundcloud:1": 1.5 },
                                              ref: "youtube:abc" });
    const built = { link: "link:youtube:omv1", sound: "soundcloud:1", duration: 246 };
    const tail = { map: [{ from: 1.5, to: 181.5, videoAt: 3 }], unmatchedFrom: 181.5 };
    expect(songVideoMap({ id: "abc" }, { ...built, ...tail }, w.deps)).toEqual({ ok: true, state: "linked" });
    expect(w.links[0].map).toEqual([{ from: 0, to: 180, videoAt: 3 }]);
    expect(w.links[0].data).toMatchObject({ state: "linked", unmatchedFrom: 180 });
    const listed = songPictures({ id: "abc" }, w.deps).pictures.find((p) => p.key === "link:youtube:omv1")!;
    expect(listed.map).toEqual([{ from: 0, to: 180.5, videoAt: 2.5 }]);
    expect(listed.unmatchedFrom).toBe(180.5);
    songVideoMap({ id: "abc" }, { ...built, map: [{ from: 1.5, to: 247.5, videoAt: 3 }] }, w.deps);
    expect(w.links[0].data).not.toHaveProperty("unmatchedFrom");
    songVideoMap({ id: "abc" }, { ...built, map: tail.map, unmatchedFrom: NaN }, w.deps);
    expect(w.links[0].data).not.toHaveProperty("unmatchedFrom");
    songVideoMap({ id: "abc" }, { ...built, ...tail }, w.deps);
    expect(w.links[0].data.unmatchedFrom).toBe(180);
    songVideoEdit({ id: "abc" }, { key: "link:youtube:omv1", sound: "soundcloud:1", map: tail.map }, w.deps);
    expect(w.links[0].data).not.toHaveProperty("unmatchedFrom");
  });

  it("a tail built over a copy whose lead is not known waits in that copy's time, and moves once the lead is", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "soundcloud:1", map: [{ from: 1.5, to: 181.5, videoAt: 3 }], duration: 246,
                                       unmatchedFrom: 181.5 }, w.deps)).toEqual({ ok: true, state: "linked" });
    expect(w.links[0].map).toEqual([{ from: 1.5, to: 181.5, videoAt: 3 }]);
    expect(w.links[0].data).toMatchObject({ reanchor: "soundcloud:1", unmatchedFrom: 181.5 });
    songMeasured({ id: "abc" }, { a: "youtube:abc", b: "soundcloud:1", offset: 1.5, how: "window" }, w.deps);
    await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps);
    expect(w.links[0].map).toEqual([{ from: 0, to: 180, videoAt: 3 }]);
    expect(w.links[0].data.unmatchedFrom).toBe(180);
    expect(w.links[0].data).not.toHaveProperty("reanchor");
  });
});

describe("edges", () => {
  const old = (map: Segment[]) => omv(map, { mapper: undefined });
  const scored = (s: Segment): Segment => ({ ...s, score: 0.9 });

  it("a built map is stamped with the mapper that built it", () => {
    const w = world([track({ id: "abc" })], { links: [old([])], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "youtube:abc", map: [{ from: 0, to: 190, videoAt: 7 }], duration: 200 }, w.deps);
    expect(w.links[0].data.mapper).toBe(MAPPER);
  });

  it("an older mapper's map plays from the video's start while it is built again", async () => {
    const w = world([track({ id: "abc" })], { links: [old([scored({ from: 1.5, to: 197.1, videoAt: 7.05 })])],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    const r = await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps) as { map: Segment[]; measure: unknown };
    expect(r.map.map((g) => [g.from, g.to, +g.videoAt.toFixed(6)])).toEqual([[0, 197.1, 5.55]]);
    expect(r.measure).toEqual({ what: "map", against: "link:youtube:omv1", audio: "https://snd/youtube:omv1", maxVideo: 1200 });
    const v = world([track({ id: "abc" })], { links: [old([scored({ from: 8.2, to: 80, videoAt: 7.91 })])], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    const s = await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), v.deps) as { map: Segment[] };
    expect(s.map.map((g) => [+g.from.toFixed(6), g.to, g.videoAt])).toEqual([[0.29, 80, 0]]);
  });

  it("a current map, the user's and a linked file's plain one are not built again", async () => {
    for (const l of [omv([scored({ from: 1.5, to: 197, videoAt: 7 })]),
                     old([{ from: 1.5, to: 197, videoAt: 7, user: true }]),
                     old([{ from: 0, to: 0, videoAt: 0.25 }])]) {
      const w = world([track({ id: "abc" })], { links: [l], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
      const r = await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps);
      expect(r).not.toHaveProperty("measure");
      expect((r as { map: Segment[] }).map[0].from).toBe(l.map[0].from);
    }
  });
});

describe("leads", () => {
  it("a second copy's lead over a mapped link is measured against the reference copy", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([{ from: 0, to: 200, videoAt: 70 }])],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    const r = await pictureFor({ id: "abc" }, ask("soundcloud:1", { pick: "link:youtube:omv1" }), w.deps);
    expect(r).toMatchObject({ key: "link:youtube:omv1", measure: { what: "lead", against: "youtube:abc", audio: "https://snd/youtube:abc" } });
    expect((r as { measure: object }).measure).not.toHaveProperty("map");
  });

  it("with the reference copy's sound out of reach, the lead is measured against the mapped video", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([{ from: 0, to: 200, videoAt: 70 }])],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    w.deps.sound = vi.fn(async (key: string) => key === "youtube:abc" ? undefined : `https://snd/${key}`);
    const r = await pictureFor({ id: "abc" }, ask("soundcloud:1", { pick: "link:youtube:omv1" }), w.deps);
    expect(r).toMatchObject({ key: "link:youtube:omv1", measure: { what: "lead", against: "link:youtube:omv1", audio: "https://snd/youtube:omv1",
                                                                     map: [{ from: 0, to: 200, videoAt: 70 }] } });
  });
});

describe("audio delay", () => {
  it("a picture's delay moves its map, and survives the next song/picture", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([{ from: 0, to: 200, videoAt: 12 }])],
                                              leads: { "youtube:abc": 0, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    expect(songPictureDelay({ id: "abc" }, { key: "link:youtube:omv1", ms: 50 }, w.deps)).toEqual({ ok: true });
    expect(w.links[0].data.delay).toBe(50);
    const r = await pictureFor({ id: "abc" }, ask("soundcloud:1", { pick: "link:youtube:omv1" }), w.deps) as { map: Segment[]; delay: number };
    expect(r.delay).toBe(50);
    expect(r.map.map((g) => +g.videoAt.toFixed(6))).toEqual([10.75]);
    songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "youtube:abc", map: [{ from: 0, to: 200, videoAt: 12, score: 0.9 }], duration: 200 }, w.deps);
    expect(w.links[0].data.delay).toBe(50);
  });

  it("a copy's picture keeps its delay with the song; 0 removes it", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], leads: { "youtube:abc": 0, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    songPictureDelay({ id: "abc" }, { key: "youtube:abc", ms: -40 }, w.deps);
    const r = await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps) as { map: Segment[]; delay: number };
    expect(r.delay).toBe(-40);
    expect(r.map.map((g) => +g.videoAt.toFixed(6))).toEqual([-1.34]);
    songPictureDelay({ id: "abc" }, { key: "youtube:abc", ms: 0 }, w.deps);
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps)).not.toHaveProperty("delay");
  });

  it("a linked file's delay is its track's; an unknown key or a bad figure is refused", () => {
    const w = world([track({ id: "abc", localVideo: "/v/a.mkv" })], { links: [link("file", "/v/a.mkv", { how: "file" })], files: ["/v/a.mkv"] });
    expect(songPictureDelay({ id: "abc" }, { key: "file:/v/a.mkv", ms: 50 }, w.deps)).toEqual({ ok: false });
    expect(songPictureDelay({ id: "abc" }, { key: "link:youtube:gone", ms: 50 }, w.deps)).toEqual({ ok: false });
    expect(songPictureDelay({ id: "abc" }, { key: "youtube:abc", ms: Number.NaN }, w.deps)).toEqual({ ok: false });
  });
});

describe("a copy's own lead", () => {
  it("comes before its sibling's", async () => {
    const w = world([track({ id: "abc", downloaded: true, fileFrom: "youtube:abc" })], { links: [omv([{ from: 0, to: 200, videoAt: 12 }])],
                                                                                         leads: { "youtube:abc": 0, "downloaded:abc": 0.4 }, ref: "youtube:abc" });
    const r = await pictureFor({ id: "abc" }, ask("downloaded:abc", { pick: "link:youtube:omv1" }), w.deps) as { map: Segment[] };
    expect(r.map.map((g) => [g.from, +g.videoAt.toFixed(6)])).toEqual([[0, 11.6]]);
  });
});

describe("unmatched", () => {
  const unmatched = (over: string[], data: Partial<LinkData> = {}) => omv([], { state: "unmatched", triedOver: over, ...data });

  it("an unmatched verdict over one copy is offered again over another", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [unmatched(["youtube:abc"])],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1", { pick: "link:youtube:omv1" }), w.deps))
      .toMatchObject({ key: "link:youtube:omv1", measure: { what: "map", against: "link:youtube:omv1" } });
    for (const sound of ["youtube:abc", "downloaded:abc"])
      expect(await pictureFor({ id: "abc" }, ask(sound, { pick: "link:youtube:omv1" }), w.deps)).not.toMatchObject({ key: "link:youtube:omv1" });
  });

  it("a verdict remembers every copy it was reached over, and a match forgets them", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [unmatched(["youtube:abc"])],
                                              leads: { "youtube:abc": 0, "soundcloud:1": 1 }, ref: "youtube:abc" });
    const built = { link: "link:youtube:omv1", sound: "soundcloud:1", duration: 200 };
    expect(songVideoMap({ id: "abc" }, { ...built, map: [{ from: 1, to: 11, videoAt: 3 }] }, w.deps)).toEqual({ ok: true, state: "unmatched" });
    expect(w.links[0].data).toMatchObject({ state: "unmatched", mapper: MAPPER, triedOver: ["youtube:abc", "soundcloud:1"] });
    expect(songVideoMap({ id: "abc" }, { ...built, map: [{ from: 1, to: 181, videoAt: 3 }] }, w.deps)).toEqual({ ok: true, state: "linked" });
    expect(w.links[0].data).not.toHaveProperty("triedOver");
  });

  it("an older mapper's verdict is retried once over any copy", async () => {
    const w = world([track({ id: "abc" })], { links: [unmatched(["youtube:abc"], { mapper: undefined })], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps)).toMatchObject({ measure: { what: "map" } });
  });

  it("Retry offers it again over every copy", async () => {
    const w = world([track({ id: "abc" })], { links: [unmatched(["youtube:abc"])], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(songVideoRetry({ id: "abc" }, "link:youtube:omv1", w.deps)).toEqual({ ok: true });
    expect(w.deps.changed).toHaveBeenCalledWith("song:a");
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps)).toMatchObject({ measure: { what: "map" } });
    expect(songVideoRetry({ id: "abc" }, "link:youtube:none", w.deps)).toEqual({ ok: false });
  });
});

describe("too long", () => {
  const long = (over: string[], data: Partial<LinkData> = {}) => omv([], { state: "tooLong", triedOver: over, ...data });
  const built = { link: "link:youtube:omv1", sound: "youtube:abc", duration: 200, map: [] };

  it("a video too long to map is recorded with the copy and mapper, and its map stays", () => {
    const w = world([track({ id: "abc" })], { links: [omv([])], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(songVideoMap({ id: "abc" }, { ...built, tooLong: true }, w.deps)).toEqual({ ok: true, state: "tooLong" });
    expect(w.links[0].map).toEqual([]);
    expect(w.links[0].data).toMatchObject({ state: "tooLong", mapper: MAPPER, triedOver: ["youtube:abc"] });
  });

  it("is not mapped again over that copy, but is over another, and under Map over every copy", async () => {
    const opts = { rows: [row("soundcloud", "1")], links: [long(["youtube:abc"])], leads: { "youtube:abc": 0 }, ref: "youtube:abc" };
    const w = world([track({ id: "abc" })], opts);
    for (const sound of ["youtube:abc", "downloaded:abc"])
      expect(await pictureFor({ id: "abc" }, ask(sound, { pick: "link:youtube:omv1" }), w.deps)).not.toMatchObject({ key: "link:youtube:omv1" });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1", { pick: "link:youtube:omv1" }), w.deps))
      .toMatchObject({ key: "link:youtube:omv1", measure: { what: "map", maxVideo: 1200 } });
    const map = world([track({ id: "abc" })], { ...opts, links: [long(["youtube:abc"])], settings: { videoLong: "map" } });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), map.deps))
      .toMatchObject({ key: "link:youtube:omv1", measure: { what: "map", maxVideo: 0 } });
  });

  it("an older mapper's verdict is tried again, and Versions lists it with its state", async () => {
    const w = world([track({ id: "abc" })], { links: [long(["youtube:abc"], { mapper: MAPPER - 1 })], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps)).toMatchObject({ measure: { what: "map" } });
    const listed = world([track({ id: "abc" })], { links: [long(["youtube:abc"])] });
    expect(songPictures({ id: "abc" }, listed.deps).pictures.find((p) => p.key === "link:youtube:omv1")).toMatchObject({ state: "tooLong" });
  });

  it("Retry offers it again", async () => {
    const w = world([track({ id: "abc" })], { links: [long(["youtube:abc"])], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(songVideoRetry({ id: "abc" }, "link:youtube:omv1", w.deps)).toEqual({ ok: true });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps)).toMatchObject({ measure: { what: "map" } });
  });
});

describe("a rebuilt map", () => {
  it("keeps the user's segments, and with them the link stays matched", () => {
    const mine = { from: 100, to: 130, videoAt: 150, user: true as const };
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([{ from: 0, to: 100, videoAt: 12 }, mine])],
                                              leads: { "youtube:abc": 0, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    expect(songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "soundcloud:1", map: [{ from: 1.3, to: 41.3, videoAt: 10 }], duration: 200 }, w.deps))
      .toEqual({ ok: true, state: "linked" });
    expect(w.links[0].map).toEqual([{ from: 0, to: 40, videoAt: 10 }, mine]);
  });
});

describe("the picture calls of Versions", () => {
  it("editing a linked file's single segment mirrors videoOffsetMs", () => {
    const w = world([track({ id: "abc", localVideo: "/v/a.mkv" })], { links: [link("file", "/v/a.mkv", { how: "file" })] });
    expect(songVideoEdit({ id: "abc" }, { key: "file:/v/a.mkv", sound: "youtube:abc", map: [{ from: 0, to: 200, videoAt: 0.5 }] }, w.deps)).toEqual({ ok: true });
    expect(w.links[0].map).toEqual([{ from: 0, to: 200, videoAt: 0.5, user: true }]);
    expect(w.deps.setVideoOffset).toHaveBeenCalledWith("abc", 500);
    vi.mocked(w.deps.setVideoOffset).mockClear();
    songVideoEdit({ id: "abc" }, { key: "file:/v/a.mkv", sound: "youtube:abc", map: [{ from: 0, to: 60, videoAt: 0.5 }, { from: 70, to: 200, videoAt: 90 }] }, w.deps);
    expect(w.deps.setVideoOffset).not.toHaveBeenCalled();
  });

  it("a track that is not the reference mirrors its map through its lead", () => {
    const w = world([track({ id: "abc", localVideo: "/v/a.mkv" })], { rows: [row("soundcloud", "1")], links: [link("file", "/v/a.mkv", { how: "file" })],
                                                                      leads: { "soundcloud:1": 0, "youtube:abc": 1.5 }, ref: "soundcloud:1" });
    songVideoEdit({ id: "abc" }, { key: "file:/v/a.mkv", sound: "soundcloud:1", map: [{ from: -1.5, to: 198.5, videoAt: 0.25 }] }, w.deps);
    expect(w.deps.setVideoOffset).toHaveBeenCalledWith("abc", 250);
  });

  it("Versions lists every picture in Auto's order, the unmatched last and the kept one marked where it ranks", () => {
    const w = world([track({ id: "abc" })], { links: [omv(), link("youtube", "live", { state: "unmatched", title: "Live" })],
                                              leads: { "youtube:abc": 1 }, ref: "youtube:abc" });
    expect(songPictureKeep({ id: "abc" }, "link:youtube:omv1", w.deps)).toEqual({ ok: true });
    expect(w.data["song:a"].pictureFrom).toBe("link:youtube:omv1");
    expect(songPictures({ id: "abc" }, w.deps).pictures).toEqual([
      { key: "youtube:abc", kind: "copy", source: "youtube", name: "abc", recording: "same", kept: false },
      { key: "link:youtube:omv1", kind: "link", source: "youtube", name: "Song (Official Video)", recording: "other", kept: true, map: [{ from: 0, to: 201, videoAt: 11 }] },
      { key: "link:youtube:live", kind: "link", source: "youtube", name: "Live", recording: "other", kept: false, state: "unmatched", map: [{ from: 0, to: 201, videoAt: 11 }] },
    ]);
    expect(songPictureKeep({ id: "abc" }, "link:youtube:gone", w.deps)).toEqual({ ok: false });
    songPictureKeep({ id: "abc" }, "", w.deps);
    expect(w.data["song:a"]).not.toHaveProperty("pictureFrom");
  });

  it("a user's link waits for its map, and unlinking it forgets the kept picture", () => {
    const w = world([track({ id: "abc" })]);
    expect(songVideoLink({ id: "abc" }, { source: "youtube", id: "omv2", title: "Song (Video)", duration: 230 }, w.deps)).toEqual({ ok: true });
    expect(w.links).toEqual([{ songId: "song:a", source: "youtube", id: "omv2", map: [],
                               data: { how: "user", state: "linked", at: 1000, title: "Song (Video)", duration: 230 } }]);
    songPictureKeep({ id: "abc" }, "link:youtube:omv2", w.deps);
    expect(songVideoUnlink({ id: "abc" }, "link:youtube:omv2", w.deps)).toEqual({ ok: true });
    expect(w.links).toEqual([]);
    expect(w.data["song:a"]).not.toHaveProperty("pictureFrom");
    expect(w.deps.changed).toHaveBeenCalledTimes(3);
  });
});

describe("Edit song's Add video", () => {
  const read = (w: ReturnType<typeof world>) => ({
    ...w.deps,
    youtubeRow: vi.fn(async (id: string) => id === "dQw4w9WgXcQ" ? { title: "Song (Fan Video)", channel: "Fan", duration: 215 } : null),
    catalogues: () => ["soundcloud", "vimeo"],
    searchCatalogue: vi.fn(async (source: string) => source === "vimeo" ? [{ id: "v1", title: "Song", pageUrl: "https://vimeo.com/1" }] : []),
  });

  it("a pasted video joins the pictures, never the copies, and waits for its map", async () => {
    const w = world([track({ id: "abc" })], { video: ["vimeo"] });
    expect(await songAddVideo({ id: "abc" }, "https://www.youtube.com/watch?v=dQw4w9WgXcQ", read(w))).toEqual({ ok: true, key: "link:youtube:dQw4w9WgXcQ" });
    expect(await songAddVideo({ id: "abc" }, "https://vimeo.com/1", read(w))).toEqual({ ok: true, key: "link:vimeo:v1" });
    expect(w.links.map((l) => [l.source, l.id, l.map, l.data.how, l.data.title])).toEqual([
      ["youtube", "dQw4w9WgXcQ", [], "user", "Song (Fan Video)"], ["vimeo", "v1", [], "user", "Song"]]);
    expect(copiesOf({ id: "abc" }, w.deps.lib).map((c) => c.key)).toEqual(["youtube:abc"]);
    const listed = songPictures({ id: "abc" }, w.deps).pictures;
    expect(listed.find((p) => p.key === "link:youtube:dQw4w9WgXcQ")?.url).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(listed.find((p) => p.key === "link:vimeo:v1")?.url).toBe("https://vimeo.com/1");
  });

  it("a video it has, the song's own, one no source with video plays, and words are refused", async () => {
    const w = world([track({ id: "abc" })], { links: [link("youtube", "dQw4w9WgXcQ")] });
    expect(await songAddVideo({ id: "abc" }, "https://youtu.be/dQw4w9WgXcQ", read(w))).toEqual({ ok: false, error: "already" });
    expect(await songAddVideo({ id: "abc" }, "https://youtu.be/abcdefghijk", read(w))).toEqual({ ok: false, error: "unavailable" });
    expect(await songAddVideo({ id: "abc" }, "https://vimeo.com/1", read(w))).toEqual({ ok: false, error: "notALink" });
    expect(await songAddVideo({ id: "abc" }, "a song", read(w))).toEqual({ ok: false, error: "notALink" });
    expect(w.links).toHaveLength(1);
  });

  it("a check hands Qt the track's own sound, its file first, and the link's sound", async () => {
    const w = world([track({ id: "abc", downloaded: true, duration: 201 })], { links: [link("youtube", "fan1")] });
    expect(await songVideoCheck({ id: "abc" }, "link:youtube:fan1", w.deps)).toEqual({
      ok: true, sound: "downloaded:abc", soundUrl: "https://snd/downloaded:abc", videoUrl: "https://snd/youtube:fan1", duration: 201, maxVideo: 1200 });
    const s = world([track({ id: "abc", duration: 201 })], { links: [link("youtube", "fan1")], settings: { videoLong: "map" } });
    expect(await songVideoCheck({ id: "abc" }, "link:youtube:fan1", s.deps)).toMatchObject({ sound: "youtube:abc", maxVideo: 0 });
    expect(await songVideoCheck({ id: "abc" }, "link:youtube:gone", s.deps)).toEqual({ ok: false, error: "gone" });
    s.deps.sound = vi.fn(async (key: string) => key === "youtube:abc" ? "https://snd/a" : undefined);
    expect(await songVideoCheck({ id: "abc" }, "link:youtube:fan1", s.deps)).toEqual({ ok: false, error: "no video sound" });
  });

  it("a check that fails leaves the video unmatched and out of the pictures", () => {
    const w = world([track({ id: "abc", duration: 200 })], { links: [link("youtube", "fan1")] });
    expect(songVideoMap({ id: "abc" }, { link: "link:youtube:fan1", sound: "youtube:abc", map: [], duration: 200 }, w.deps)).toEqual({ ok: true, state: "unmatched" });
    expect(songPictures({ id: "abc" }, w.deps).pictures.find((p) => p.key === "link:youtube:fan1")).toMatchObject({ state: "unmatched" });
  });
});

describe("Edit song's video files", () => {
  const ok = (_: string) => "";
  it("two files both join the pictures, each checked, chosen, delayed and removed on its own; neither is a copy", async () => {
    const w = world([track({ id: "abc", duration: 200 })], { files: ["/v/one.mkv", "/v/two.mp4"] });
    const deps = { ...w.deps, videoFileError: ok };
    expect(songVideoFile({ id: "abc" }, "/v/one.mkv", deps)).toEqual({ ok: true, key: "file:/v/one.mkv" });
    expect(songVideoFile({ id: "abc" }, "/v/two.mp4", deps)).toEqual({ ok: true, key: "file:/v/two.mp4" });
    expect(songVideoFile({ id: "abc" }, "/v/one.mkv", deps)).toEqual({ ok: false, error: "already" });
    expect(songVideoFile({ id: "abc" }, "/v/three.mkv", { ...w.deps, videoFileError: () => "file not found" })).toEqual({ ok: false, error: "file not found" });
    expect(w.links.map((l) => [l.source, l.id, l.map, l.data.how])).toEqual([["file", "/v/one.mkv", [], "file"], ["file", "/v/two.mp4", [], "file"]]);
    expect(copiesOf({ id: "abc" }, w.deps.lib).map((c) => c.key)).toEqual(["youtube:abc"]);
    expect(await songVideoCheck({ id: "abc" }, "file:/v/two.mp4", w.deps)).toMatchObject({ ok: true, sound: "youtube:abc", videoUrl: pathToFileURL("/v/two.mp4").href });
    songVideoMap({ id: "abc" }, { link: "file:/v/one.mkv", sound: "youtube:abc", map: [{ from: 0, to: 200, videoAt: 3 }], duration: 200 }, w.deps);
    songVideoMap({ id: "abc" }, { link: "file:/v/two.mp4", sound: "youtube:abc", map: [{ from: 0, to: 200, videoAt: 1 }], duration: 200 }, w.deps);
    songVideoFileHeight(w.deps.lib.songOf({ id: "abc" }), "/v/two.mp4", 1080, w.deps);
    const listed = songPictures({ id: "abc" }, w.deps).pictures;
    expect(listed.filter((p) => p.kind === "file").map((p) => [p.key, p.name, p.height]).sort()).toEqual([
      ["file:/v/one.mkv", "one.mkv", undefined], ["file:/v/two.mp4", "two.mp4", 1080]]);
    expect(songPictureKeep({ id: "abc" }, "file:/v/one.mkv", w.deps)).toEqual({ ok: true });
    expect((await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps))).toMatchObject({ ok: true, key: "file:/v/one.mkv" });
    expect(songPictureDelay({ id: "abc" }, { key: "file:/v/one.mkv", ms: 120 }, w.deps)).toEqual({ ok: true });
    expect((await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps))).toMatchObject({ key: "file:/v/one.mkv", delay: 120 });
    expect(songVideoUnlink({ id: "abc" }, "file:/v/one.mkv", w.deps)).toEqual({ ok: true });
    expect(w.links.map((l) => l.id)).toEqual(["/v/two.mp4"]);
    expect((await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps))).toMatchObject({ ok: true, key: "file:/v/two.mp4" });
  });
});

describe("time bases", () => {
  const fileLink = (data: Partial<LinkData> = {}) => link("file", "/v/a.mkv", { how: "file", ...data });

  it("a linked file measured against another copy is read in that copy's time", async () => {
    const w = world([track({ id: "abc", localVideo: "/v/a.mkv" })], { rows: [row("soundcloud", "1")], links: [fileLink()], files: ["/v/a.mkv"] });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps)).toMatchObject({ key: "file:/v/a.mkv", measure: { what: "lead" } });
    songMeasured({ id: "abc" }, { a: "soundcloud:1", b: "youtube:abc", offset: 1.3, how: "window" }, w.deps);
    expect(w.links[0].data.reanchor).toBe("youtube:abc");
    const sc = await pictureFor({ id: "abc" }, ask("soundcloud:1"), w.deps);
    expect(sc).toMatchObject({ key: "file:/v/a.mkv" });
    expect((sc as { map: Segment[] }).map[0].from).toBeCloseTo(-1.3, 9);
    expect(w.links[0].map[0].from).toBeCloseTo(-1.3, 9);
    expect(w.links[0].data).not.toHaveProperty("reanchor");
    const own = await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps);
    expect((own as { map: Segment[] }).map[0].from).toBeCloseTo(0, 9);
  });

  it("a track's own linked file plays over its own sound, whatever the reference", async () => {
    const w = world([track({ id: "abc", localVideo: "/v/a.mkv", localVideoQuality: { codec: "h264", height: 1080, estimated: false } })], { rows: [row("soundcloud", "1")], files: ["/v/a.mkv"],
                    links: [fileLink({ reanchor: "youtube:abc" })], leads: { "soundcloud:1": 0 }, ref: "soundcloud:1" });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ key: "file:/v/a.mkv", map: [{ from: 0, to: 200, videoAt: 12 }] });
  });

  it("a linked file in recording time is read through its track's lead", async () => {
    const w = world([track({ id: "abc", localVideo: "/v/a.mkv", localVideoQuality: { codec: "h264", height: 1080, estimated: false } })], { rows: [row("soundcloud", "1")], files: ["/v/a.mkv"],
                    links: [fileLink()], leads: { "soundcloud:1": 0, "youtube:abc": 1.5 }, ref: "soundcloud:1" });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ map: [{ from: 0, to: 201.5, videoAt: 10.5 }] });
  });

  it("a pending re-anchor asks for a lead and attaches nothing", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv(undefined, { reanchor: "soundcloud:1" })],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    const r = await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps);
    expect(r).toMatchObject({ key: "link:youtube:omv1", measure: { what: "lead", against: "link:youtube:omv1" } });
    expect(r).not.toHaveProperty("map");
  });

  it("a re-anchored map is written in recording time once its copy's lead is known", async () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv(undefined, { reanchor: "soundcloud:1" })],
                                              leads: { "youtube:abc": 0, "soundcloud:1": 1.3 }, ref: "youtube:abc" });
    const r = await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), w.deps);
    expect((r as { map: Segment[] }).map[0].from).toBeCloseTo(-1.3, 9);
    expect(w.links[0].map[0].from).toBeCloseTo(-1.3, 9);
    expect(w.links[0].data).not.toHaveProperty("reanchor");
  });

  it("with both leads unknown the sound is measured against the reference", async () => {
    const copy = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], leads: { "deezer:9": 0 }, ref: "deezer:9" });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1"), copy.deps))
      .toMatchObject({ key: "youtube:abc", measure: { what: "lead", against: "deezer:9", audio: "https://snd/deezer:9" } });
    const linked = world([track({ id: "abc", videoStill: true })], { rows: [row("soundcloud", "1")], links: [omv(undefined, { reanchor: "" })],
                                                                    leads: { "deezer:9": 0 }, ref: "deezer:9" });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1"), linked.deps))
      .toMatchObject({ key: "link:youtube:omv1", measure: { what: "lead", against: "deezer:9", audio: "https://snd/deezer:9" } });
  });

  it("a window re-anchors a map whose time is not known", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([{ from: 10, to: 70, videoAt: 30 }], { reanchor: "", unmatchedFrom: 60 })],
                                              leads: { "soundcloud:1": 0 }, ref: "soundcloud:1" });
    expect(songMeasured({ id: "abc" }, { a: "soundcloud:1", b: "link:youtube:omv1", offset: 21.3, at: 40, how: "window" }, w.deps))
      .toEqual({ ok: true, changed: true });
    expect(w.links[0].map[0].from).toBeCloseTo(8.7, 9);
    expect(w.links[0].data.unmatchedFrom).toBeCloseTo(58.7, 9);
    expect(w.links[0].data).not.toHaveProperty("reanchor");
  });

  it("a rebuilt map keeps the user's segments in their own time when that time is not known", () => {
    const mine = { from: 100, to: 130, videoAt: 150, user: true as const };
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([mine], { reanchor: "soundcloud:1" })],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    expect(songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "youtube:abc", map: [{ from: 0, to: 90, videoAt: 10 }], duration: 200 }, w.deps))
      .toEqual({ ok: true, state: "linked" });
    expect(w.links[0].map).toEqual([mine]);
    expect(w.links[0].data.reanchor).toBe("soundcloud:1");
  });

  it("a map built for a link whose time is not known replaces it when the user has no segments there", () => {
    const w = world([track({ id: "abc" })], { rows: [row("soundcloud", "1")], links: [omv([{ from: 0, to: 50, videoAt: 1 }], { reanchor: "" })],
                                              leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    songVideoMap({ id: "abc" }, { link: "link:youtube:omv1", sound: "youtube:abc", map: [{ from: 0, to: 90, videoAt: 10 }], duration: 200 }, w.deps);
    expect(w.links[0].map).toEqual([{ from: 0, to: 90, videoAt: 10 }]);
    expect(w.links[0].data).not.toHaveProperty("reanchor");
  });

  it("a file downloaded from another copy plays in that copy's time", async () => {
    const w = world([track({ id: "abc", downloaded: true, fileName: "abc.opus", fileFrom: "soundcloud:1" })],
                    { rows: [row("soundcloud", "1")], leads: { "soundcloud:1": 0, "youtube:abc": 1.3 }, ref: "soundcloud:1" });
    expect(await pictureFor({ id: "abc" }, ask("downloaded:abc"), w.deps)).toMatchObject({ key: "youtube:abc", map: [{ from: 0, to: 0, videoAt: 1.3 }] });
    const old = world([track({ id: "abc", downloaded: true, fileName: "abc.opus" })],
                      { rows: [row("soundcloud", "1")], leads: { "soundcloud:1": 0, "youtube:abc": 1.3 }, ref: "soundcloud:1" });
    expect(await pictureFor({ id: "abc" }, ask("downloaded:abc"), old.deps)).toMatchObject({ key: "youtube:abc", map: [{ from: 0, to: 0, videoAt: 0 }] });
  });

  it("a downloaded video is timed by its track's stream, whatever copy its sound came from", async () => {
    const w = world([track({ id: "abc", downloaded: true, fileName: "abc.opus", fileFrom: "soundcloud:1", videoFile: "abc.webm" })],
                    { rows: [row("soundcloud", "1")], leads: { "soundcloud:1": 0, "youtube:abc": 1.3 }, ref: "soundcloud:1" });
    expect(await pictureFor({ id: "abc" }, ask("soundcloud:1", { pick: "downloaded:abc" }), w.deps))
      .toMatchObject({ key: "downloaded:abc", map: [{ from: 0, to: 0, videoAt: 1.3 }] });
  });

  it("an incoming play's plugin picture asks nothing of the user", async () => {
    const w = world([track({ id: "abc", videoStill: true })], { rows: [row("vimeo", "v1")], video: ["vimeo"] });
    await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "vimeo:v1", incoming: true }), w.deps);
    expect(w.deps.plugin).toHaveBeenCalledWith("vimeo", "v1", { for: "picture", incoming: true });
  });
});

describe("finding a picture", () => {
  afterEach(() => { vi.useRealTimers(); });
  const still = () => world([track({ id: "abc", videoStill: true })]);

  it("a song with no picture looks for one, and plays what it finds within 3 s", async () => {
    const w = still();
    w.deps.find = vi.fn(async () => { w.links.push(omv([])); return "link" as const; });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps))
      .toMatchObject({ ok: true, key: "link:youtube:omv1", measure: { what: "map" } });
    expect(w.deps.find).toHaveBeenCalledTimes(1);
    expect(w.deps.changed).not.toHaveBeenCalled();
  });

  it("a find that lands after 3 s answers the artwork, then says the picture changed", async () => {
    vi.useFakeTimers();
    const w = still();
    let land: (r: "link") => void = () => {};
    w.deps.find = vi.fn(() => new Promise<"link">((ok) => { land = ok; }));
    const answer = pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await answer).toEqual({ ok: false });
    expect(w.deps.changed).not.toHaveBeenCalled();
    land("link");
    await vi.advanceTimersByTimeAsync(0);
    expect(w.deps.changed).toHaveBeenCalledWith("song:a");
  });

  it("nothing found is the artwork; offline never looks", async () => {
    const none = still();
    none.deps.find = vi.fn(async () => "none" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), none.deps)).toEqual({ ok: false });
    expect(none.deps.changed).not.toHaveBeenCalled();
    const offline = world([track({ id: "abc", videoStill: true })], { offline: true });
    offline.deps.find = vi.fn(async () => "link" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), offline.deps)).toEqual({ ok: false });
    expect(offline.deps.find).not.toHaveBeenCalled();
  });

  it("a find that merges a copy answers again with its picture", async () => {
    const rows: StoredCopy[] = [];
    const w = world([track({ id: "abc", videoStill: true })], { rows, video: ["vimeo"] });
    w.deps.find = vi.fn(async () => { rows.push(row("vimeo", "v1")); return "copy" as const; });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "vimeo:v1", url: "https://vimeo/v1" });
  });

  it("a prefetch never looks", async () => {
    const w = still();
    w.deps.find = vi.fn(async () => "link" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { incoming: true }), w.deps)).toEqual({ ok: false });
    expect(w.deps.find).not.toHaveBeenCalled();
  });

  it("a song whose pictures failed to resolve does not look", async () => {
    const w = world([track({ id: "abc" })], { yt: { abc: new Error("403") } });
    w.deps.find = vi.fn(async () => "link" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toEqual({ ok: false });
    expect(w.deps.find).not.toHaveBeenCalled();
  });

  it("a song with a picture never looks", async () => {
    const w = world([track({ id: "abc" })]);
    w.deps.find = vi.fn(async () => "link" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "youtube:abc" });
    expect(w.deps.find).not.toHaveBeenCalled();
  });
});

describe("artwork", () => {
  afterEach(() => { vi.useRealTimers(); });
  const typed = (types: Record<string, "atv" | "omv" | "ugc">, tracks: LibraryTrack[], o: Parameters<typeof library>[1] = {}) =>
    ({ ...library(tracks, o), videoTypeOf: (key: string) => types[key] });

  it("a YouTube copy YouTube Music calls an art track is artwork, and so is its download; a stored copy's type counts too", () => {
    const lib = typed({ "youtube:abc": "atv" }, [track({ id: "abc", videoFile: "abc.webm" })],
                      { rows: [{ ...row("youtube", "def"), data: { title: "Song", artists: ["A"], videoType: "atv" } }, row("youtube", "ghi")] });
    const ps = picturesOf({ id: "abc" }, lib);
    expect(ps.filter((p) => p.artwork).map((p) => p.key)).toEqual(["youtube:abc", "youtube:def", "downloaded:abc"]);
    expect(ps.find((p) => p.key === "youtube:ghi")?.artwork).toBeUndefined();
  });

  it("a linked music video ranks above artwork under Order and Auto quality; a kept or picked picture still comes first", () => {
    const lib = typed({ "youtube:abc": "atv" }, [track({ id: "abc", videoFile: "abc.webm" })], { links: [link("youtube", "omv1")] });
    const ps = picturesOf({ id: "abc" }, lib);
    expect(keys(rankPictures(ps, settings(), [], {}))).toEqual(["link:youtube:omv1", "downloaded:abc", "youtube:abc"]);
    expect(keys(rankPictures(ps, settings({ videoRanking: "auto" }), [], { cap: 720 }))).toEqual(["link:youtube:omv1", "youtube:abc", "downloaded:abc"]);
    expect(keys(rankPictures(ps, settings(), [], { kept: "youtube:abc" }))).toEqual(["youtube:abc", "link:youtube:omv1", "downloaded:abc"]);
    expect(keys(rankPictures(ps, settings(), [], { kept: "youtube:abc", pick: "downloaded:abc" })))
      .toEqual(["downloaded:abc", "youtube:abc", "link:youtube:omv1"]);
  });

  it("Artwork videos: Keep ranks the art track with its recording, above the music video", () => {
    const lib = typed({ "youtube:abc": "atv" }, [track({ id: "abc", videoFile: "abc.webm" })], { links: [link("youtube", "omv1")] });
    const ps = picturesOf({ id: "abc" }, lib);
    expect(keys(rankPictures(ps, settings({ videoArtwork: "keep" }), [], {}))).toEqual(["downloaded:abc", "youtube:abc", "link:youtube:omv1"]);
  });

  it("under Replace an art track is no picture of the copy's own, so the music video shows; Keep shows the art track", () => {
    const lib = typed({ "youtube:abc": "atv" }, [track({ id: "abc" })], { links: [link("youtube", "omv1")] });
    const ps = picturesOf({ id: "abc" }, lib);
    const replace = settings(), keep = settings({ videoArtwork: "keep" });
    expect(keys(rankPictures(picturesAllowed("youtube:abc", ps, replace), replace, [], { sound: "youtube:abc" })))
      .toEqual(["link:youtube:omv1", "youtube:abc"]);
    expect(keys(rankPictures(picturesAllowed("youtube:abc", ps, keep), keep, [], { sound: "youtube:abc" }))).toEqual(["youtube:abc"]);
  });

  it("under Replace the playing copy's type is asked and the music video shows", async () => {
    const w = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    w.deps.videoType = vi.fn(async () => "atv" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "link:youtube:omv1" });
    expect(w.deps.videoType).toHaveBeenCalledWith("abc");
  });

  it("under Keep the art track shows", async () => {
    const w = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc",
                                              settings: { videoArtwork: "keep" } });
    w.deps.videoType = vi.fn(async () => "atv" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "youtube:abc" });
  });

  it("a still art track: Replace shows the music video, Keep the artwork; a kept or picked music video shows under Keep", async () => {
    const at = (videoArtwork: "keep" | "replace") => {
      const w = world([track({ id: "abc", videoStill: true })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc",
                                                                  settings: { videoArtwork } });
      w.deps.videoType = vi.fn(async () => "atv" as const);
      w.deps.find = vi.fn(async () => "none" as const);
      return w;
    };
    const replace = at("replace");
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), replace.deps)).toMatchObject({ ok: true, key: "link:youtube:omv1" });
    const keep = at("keep");
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), keep.deps)).toEqual({ ok: false });
    expect(keep.deps.videoType).toHaveBeenCalledWith("abc");
    expect(keep.deps.find).not.toHaveBeenCalled();
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc", { pick: "link:youtube:omv1" }), keep.deps))
      .toMatchObject({ ok: true, key: "link:youtube:omv1" });
    keep.data["song:a"] = { ...keep.data["song:a"], pictureFrom: "link:youtube:omv1" };
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), keep.deps)).toMatchObject({ ok: true, key: "link:youtube:omv1" });
  });

  it("Versions lists a music video Keep leaves out after the art track", async () => {
    const w = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 1 }, ref: "youtube:abc",
                                              settings: { videoArtwork: "keep" } });
    w.deps.videoType = vi.fn(async () => "atv" as const);
    expect((await songPicturesLearned({ id: "abc" }, w.deps)).pictures.map((p) => p.key)).toEqual(["youtube:abc", "link:youtube:omv1"]);
  });

  it("a play links YouTube Music's pairing first: Replace shows it, asked only by a play under Replace", async () => {
    const w = world([track({ id: "abc" })], { leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    w.deps.videoType = vi.fn(async () => "atv" as const);
    w.deps.pair = vi.fn(async (_t, ask: boolean) => { w.deps.store.putVideoLink(omv()); return ask; });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "link:youtube:omv1" });
    expect(w.deps.pair).toHaveBeenCalledWith({ id: "abc" }, true);
    const keep = world([track({ id: "abc" })], { leads: { "youtube:abc": 0 }, ref: "youtube:abc", settings: { videoArtwork: "keep" } });
    keep.deps.pair = vi.fn(async () => false);
    await pictureFor({ id: "abc" }, ask("youtube:abc"), keep.deps);
    await pictureFor({ id: "abc" }, ask("youtube:abc", { incoming: true }), w.deps);
    expect(keep.deps.pair).toHaveBeenCalledWith({ id: "abc" }, false);
    expect(w.deps.pair).toHaveBeenLastCalledWith({ id: "abc" }, false);
  });

  it("a pairing slower than 2 s is not waited for, and says the picture changed once linked", async () => {
    vi.useFakeTimers();
    const w = world([track({ id: "abc" })], { leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    let done = (_: boolean) => {};
    w.deps.pair = vi.fn(() => new Promise<boolean>((ok) => { done = ok; }));
    const answer = pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await answer).toMatchObject({ ok: true, key: "youtube:abc" });
    done(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.deps.changed).toHaveBeenCalledWith("song:a");
  });

  it("a real picture of the same recording still ranks above the music video", () => {
    const lib = typed({ "youtube:abc": "atv", "youtube:def": "omv" }, [track({ id: "abc" })],
                      { rows: [row("youtube", "def")], links: [link("youtube", "omv1")] });
    expect(keys(rankPictures(picturesOf({ id: "abc" }, lib), settings(), [], {}))).toEqual(["youtube:def", "link:youtube:omv1", "youtube:abc"]);
  });

  it("a song with a link asks YouTube Music what its YouTube copy is once, then shows the music video", async () => {
    const w = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    w.deps.videoType = vi.fn(async () => "atv" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "link:youtube:omv1" });
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "link:youtube:omv1" });
    expect(w.deps.videoType).toHaveBeenCalledTimes(1);
    expect(w.deps.videoType).toHaveBeenCalledWith("abc");
    expect(w.log).toHaveBeenCalledWith("[video] abc: youtube:abc is an art track");
  });

  it("an OMV or an unanswered type keeps the copy first; a type slower than 2 s is not waited for", async () => {
    const w = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    w.deps.videoType = vi.fn(async () => "omv" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), w.deps)).toMatchObject({ ok: true, key: "youtube:abc" });
    vi.useFakeTimers();
    const slow = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    slow.deps.videoType = vi.fn(() => new Promise<undefined>(() => {}));
    const answer = pictureFor({ id: "abc" }, ask("youtube:abc"), slow.deps);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await answer).toMatchObject({ ok: true, key: "youtube:abc" });
  });

  it("a song with no link asks nothing", async () => {
    const none = world([track({ id: "abc" })]);
    none.deps.videoType = vi.fn(async () => "atv" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), none.deps)).toMatchObject({ ok: true, key: "youtube:abc" });
    expect(none.deps.videoType).not.toHaveBeenCalled();
  });

  it("Versions lists the art track as artwork after the music video, and a kept art track stays first after a restart", async () => {
    const w = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 1 }, ref: "youtube:abc" });
    w.deps.videoType = vi.fn(async () => "atv" as const);
    const listed = await songPicturesLearned({ id: "abc" }, w.deps);
    expect(listed.pictures.map((p) => [p.key, p.source, p.artwork === true, p.kept])).toEqual([
      ["link:youtube:omv1", "youtube", false, false], ["youtube:abc", "youtube", true, false]]);
    expect(songPictureKeep({ id: "abc" }, "youtube:abc", w.deps)).toEqual({ ok: true });
    const again = world([track({ id: "abc" })], { links: [omv()], leads: { "youtube:abc": 0 }, ref: "youtube:abc" });
    again.data["song:a"] = { ...again.data["song:a"], pictureFrom: w.data["song:a"].pictureFrom };
    again.deps.videoType = vi.fn(async () => "atv" as const);
    expect(await pictureFor({ id: "abc" }, ask("youtube:abc"), again.deps)).toMatchObject({ ok: true, key: "youtube:abc" });
  });
});
