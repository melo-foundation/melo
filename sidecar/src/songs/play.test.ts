import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "fs";
import { basename, join } from "path";
import { tmpdir } from "os";
import { addMatchWait, AGE_MATCH_MS, PLAY_MATCH_MS, streamFor, copiesFor, bestDownload, downloadCopies, downloadFrom, keepCopy, keepLoudness, QualityMemo, songTrackOf, userQualities, userSourceQuality, storeCopies, songCandidates, songHeard,
         songLink, songSeparate, songLinks, heardFolder, makeHeardFolder, reportVideoOf, UpgradeHold, UPGRADE_HOLD_MS,
         levelless, PAIR_PLAY_MS, PAIR_PREFETCH_MS, type PlayDeps, type SongCallDeps } from "./play";
import { copiesOf, ownTrack, type Copy, type PlaySettings } from "./copies";
import { songAddCopy, songAddFile } from "./add-link";
import { qualityLabel, youtubeQuality } from "./quality";
import { hasPair, levelsOf, withMeasured, type Levels, type Measure, type Quality, type SourceQualities } from "./model";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import type { StoredCopy } from "../library-db";
import { RpcError } from "../rpc";
import { PluginUnavailableError } from "../plugins/manager";
import { Identity, type Found, type IdentitySettings, type Matcher } from "./identity";
import { MatchQueue, OPEN_GAP_MS, pluginMatcher } from "./matching";
import type { Print } from "./fingerprint";
import type { StoredLink } from "./model";
import type { MatchSide } from "./match";
import { copyLength, songLength, type LengthDeps } from "./length";
import { definitionRuntime } from "../plugins/definition/roles";
import { parseMarkup, readers } from "../plugins/definition/markup";
import { tempDir } from "../test-temp";

function track(t: Partial<LibraryTrack> & { id: string }): LibraryTrack {
  return { title: "Song", channel: "Artist", duration: 200, thumbnail: "", downloaded: false, addedAt: 0, ...t };
}

function print(seed: number, frames = 400): Print {
  let x = seed >>> 0 || 1;
  const raw = Array.from({ length: frames }, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; });
  return { duration: 200, raw, compressed: `p${seed}` };
}

const opus = (bitrate: number): Quality => ({ codec: "opus", bitrate, estimated: false });
const defaults: PlaySettings = { playFrom: "order", playOrder: null, hideUnplayable: true };

interface Setup {
  tracks?: LibraryTrack[];
  gone?: string[];
  settings?: Partial<PlaySettings>;
  streamSources?: string[];
  kept?: Record<string, string>;
  probe?: Record<string, Quality>;
  youtube?: PlayDeps["youtube"];
  plugin?: PlayDeps["plugin"];
  rows?: StoredCopy[];
  merge?: boolean;
  match?: PlayDeps["match"];
  printed?: string[];
  declared?: Record<string, SourceQualities>;
  user?: Record<string, unknown>;
  levels?: Map<string, Measure>;
}

function setup(o: Setup = {}) {
  const tracks = o.tracks ?? [];
  let users: ReturnType<typeof userQualities> | undefined;
  const kept = o.levels ?? new Map<string, Measure>();
  const memo = new QualityMemo(undefined, (s) => users!.user(s), { get: (k) => kept.get(k), put: (k, m) => { kept.set(k, m); } });
  users = userQualities({ ui: () => Object.fromEntries(Object.entries(o.user ?? {}).map(([k, v]) => [`sourceQuality.${k}`, v])),
                          pluginOf: (s) => s, declared: (s) => o.declared?.[s], learned: (s) => memo.last(s) });
  const rows = (songId: string, state: StoredCopy["state"]) => (o.rows ?? []).filter((r) => r.songId === songId && r.state === state);
  const deps = {
    lib: {
      track: (id: string) => tracks.find((t) => t.id === id),
      tracksOfSong: (songId: string) => tracks.filter((t) => t.songId === songId),
      fileExists: (t: LibraryTrack) => t.downloaded && !(o.gone ?? []).includes(t.id),
      streamQuality: (key: string, source: string) => memo.streamQuality(key, source),
      copyQuality: (key: string) => memo.copyQuality(key),
      streamLevels: (key: string) => memo.streamLevels(key),
      sourceQualities: (source: string) => users!.sourceQualities(source),
      songOf: (t: { id: string }) => tracks.find((x) => x.id === t.id)?.songId ?? `song:${t.id}`,
      matchedCopies: (songId: string) => rows(songId, "merged"),
      offeredCopies: (songId: string) => rows(songId, "offered"),
      mergeOn: () => o.merge !== false,
    },
    settings: () => ({ ...defaults, ...o.settings }),
    streamSources: () => o.streamSources ?? [],
    kept: (id: string) => o.kept?.[id],
    fileUrl: (t: LibraryTrack) => `file:///music/${t.id}.opus`,
    fileQuality: vi.fn(async (t: LibraryTrack) => o.probe?.[t.id]),
    youtube: vi.fn<PlayDeps["youtube"]>(o.youtube ?? (async (id: string) => ({
      ok: true as const, url: `https://yt/${id}`, title: "Song", channel: "Artist", duration: 200, thumbnail: "",
      quality: youtubeQuality(251) }))),
    plugin: vi.fn(o.plugin ?? (async (source: string, id: string, _o?: { prefetch: boolean }) => ({ ok: true, url: `https://${source}/${id}` }))),
    remember: vi.fn((c: Copy, q: Quality) => {
      memo.remember(c, q);
      const t = ownTrack(c, deps.lib);
      if (t && c.kind === "stream") t.streamQuality = q;
    }),
    streamLevels: vi.fn((c: Copy, m: Measure) => memo.rememberLevels(c.key, m)),
    noteRev: (key: string, rev: string) => memo.noteRev(key, rev),
    revOf: (key: string) => memo.revOf(key),
    fileRevs: {} as Record<string, string>,
    fileRev: (t: LibraryTrack): string | undefined => t.downloaded ? deps.fileRevs[t.id] ?? `${t.id}@1` : undefined,
    fileLevels: vi.fn(async (id: string, rev: string, levels: Levels) => {
      const t = tracks.find((x) => x.id === id);
      if (!t?.fileQuality || deps.fileRev(t) !== rev) return { ok: false, written: false };
      if (hasPair(t.fileQuality)) return { ok: true, written: false };
      t.fileQuality = withMeasured(t.fileQuality, levels);
      return { ok: true, written: true };
    }),
    sourceName: (id: string) => ({ soundcloud: "SoundCloud", bandcamp: "Bandcamp" } as Record<string, string>)[id] ?? id,
    now: () => Date.now(),
    log: vi.fn(),
    match: vi.fn(o.match ?? (async () => {})),
    hasPrint: (key: string) => (o.printed ?? []).includes(key),
    identity: { played: vi.fn((f: Found) => `song:${f.copy.id}`), link: vi.fn(), separate: vi.fn(), heard: vi.fn() } as
      unknown as PlayDeps["identity"],
  };
  return deps;
}

const likely = { kind: "likely" as const, why: "metadata", at: 5 };
const heardLink = { kind: "sound" as const, why: "fingerprint", at: 5 };
const stored = (songId: string, source: string, id: string, extra: Partial<StoredCopy> = {}): StoredCopy => ({
  songId, source, id, state: "merged", link: heardLink, data: { title: "Song", artists: ["Artist"], duration: 201 }, used: 5, ...extra,
});
const after = <T>(ms: number, v: T) => new Promise<T>((ok) => setTimeout(() => ok(v), ms));
const ytAnswer = (id: string) => ({ ok: true as const, url: `https://yt/${id}`, title: "Song", channel: "Artist", duration: 200,
                                    thumbnail: "", quality: youtubeQuality(251) });
function watch<T>(p: Promise<T>) {
  const w: { done: boolean; value?: T } = { done: false };
  void p.then((v) => { w.done = true; w.value = v; });
  return w;
}

const fail = (code: number, message: string) => async () => { throw new RpcError(code, message); };

describe("streamFor", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("a YouTube track never touched by the settings resolves as yt/getStream did", async () => {
    const d = setup();
    const r = await streamFor({ id: "abc" }, {}, d);
    expect(d.youtube.mock.calls).toEqual([["abc", false]]);
    expect(r).toMatchObject({ ok: true, url: "https://yt/abc", copy: { key: "youtube:abc", kind: "stream", source: "youtube", id: "abc", name: "YouTube" },
                              more: false, tried: [] });
    await streamFor({ id: "abc" }, { fresh: true }, d);
    expect(d.youtube).toHaveBeenLastCalledWith("abc", true);
  });

  it("an answer asked from the playing copy says how far it runs ahead of it", async () => {
    const d = { ...setup({ tracks: [track({ id: "abc", downloaded: true })] }),
                alignment: vi.fn((from: string, to: string) => (from === "youtube:abc" && to === "downloaded:abc" ? 2.5 : undefined)) };
    expect(await streamFor({ id: "abc" }, { pick: "downloaded:abc", from: "youtube:abc" }, d)).toMatchObject({ offset: 2.5 });
    expect(await streamFor({ id: "abc" }, { pick: "downloaded:abc", from: "downloaded:abc" }, d)).toMatchObject({ offset: 0 });
    expect(await streamFor({ id: "abc" }, { pick: "downloaded:abc", from: "soundcloud:1" }, d)).not.toHaveProperty("offset");
    expect(await streamFor({ id: "abc" }, { pick: "downloaded:abc" }, d)).not.toHaveProperty("offset");
    expect(d.alignment).toHaveBeenCalledTimes(2);
  });

  it("a pick made while another copy plays is tried alone: its failure is the answer", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true })],
                      youtube: async () => ({ ok: false as const, error: "This video is unavailable" }) });
    expect(await streamFor({ id: "abc" }, { pick: "youtube:abc" }, d)).toMatchObject({ ok: true, copy: { key: "downloaded:abc" } });
    expect(await streamFor({ id: "abc" }, { pick: "youtube:abc", from: "downloaded:abc" }, d))
      .toMatchObject({ ok: false, error: "This video is unavailable" });
  });

  it("a downloaded track plays its file without resolving", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true, fileQuality: opus(133) })] });
    const r = await streamFor({ id: "abc" }, {}, d);
    expect(d.youtube).not.toHaveBeenCalled();
    expect(r).toMatchObject({ ok: true, url: "file:///music/abc.opus", offline: true, title: "Song", channel: "Artist",
                              duration: 200, copy: { key: "downloaded:abc", kind: "file", name: "YouTube" }, quality: opus(133),
                              more: true, tried: [] });
  });

  describe("linked video of an import", () => {
    const linked = track({ id: "local-1", youtubeId: "xyz", downloaded: true });

    it("the file plays under the default Order", async () => {
      const d = setup({ tracks: [linked] });
      expect(await streamFor({ id: "local-1" }, {}, d)).toMatchObject({ url: "file:///music/local-1.opus", more: true });
      expect(d.youtube).not.toHaveBeenCalled();
    });

    it("the file gone, its linked video plays", async () => {
      const d = setup({ tracks: [linked], gone: ["local-1"] });
      const r = await streamFor({ id: "local-1" }, {}, d);
      expect(d.youtube.mock.calls).toEqual([["xyz", false]]);
      expect(r).toMatchObject({ url: "https://yt/xyz", copy: { key: "youtube:xyz" }, more: false });
    });

    it("YouTube ordered first plays the linked video", async () => {
      const d = setup({ tracks: [linked], settings: { playOrder: ["youtube", "downloaded"] } });
      expect(await streamFor({ id: "local-1" }, {}, d)).toMatchObject({ copy: { key: "youtube:xyz" }, more: true });
    });
  });

  it("a network failure on the first copy plays the file", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true })], settings: { playOrder: ["youtube", "downloaded"] },
                      youtube: fail(-32030, "Network error\nretry later") });
    const r = await streamFor({ id: "abc" }, {}, d);
    expect(r).toMatchObject({ ok: true, url: "file:///music/abc.opus", tried: ["youtube:abc"], more: false });
    expect(d.log.mock.calls).toEqual([["[play] Song: youtube:abc failed: Network error"]]);
  });

  it("a source that is off fails fast and the next copy plays", async () => {
    const sc = track({ id: "sc:1", source: "soundcloud", downloaded: true });
    const off = async () => { throw new PluginUnavailableError("SoundCloud is turned off.", "disabled"); };
    const d = setup({ tracks: [sc], settings: { playOrder: ["soundcloud", "downloaded"] }, streamSources: ["soundcloud"], plugin: off });
    const r = await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d);
    expect(r).toMatchObject({ url: "file:///music/sc:1.opus", tried: ["soundcloud:sc:1"] });
    const d2 = setup({ tracks: [sc], settings: { playOrder: ["soundcloud", "downloaded"] }, plugin: off });
    expect(await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d2)).toMatchObject({ tried: [], more: true });
    expect(d2.plugin).not.toHaveBeenCalled();
  });

  it("a copy with a page names it in the answer", async () => {
    const page = "https://soundcloud.com/a/song";
    const d = setup({ tracks: [track({ id: "abc", songId: "s1" })], streamSources: ["soundcloud"],
                      rows: [stored("s1", "soundcloud", "sc:9", { data: { title: "Song", artists: ["Artist"], duration: 201, pageUrl: page } })],
                      youtube: fail(-32030, "Video unavailable") });
    const r = await streamFor({ id: "abc" }, {}, d);
    expect(r).toMatchObject({ tried: ["youtube:abc"], copy: { key: "soundcloud:sc:9", source: "soundcloud", id: "sc:9", pageUrl: page } });
    expect((await streamFor({ id: "abc" }, { pick: "youtube:abc" }, setup({ tracks: [track({ id: "abc" })] })) as any).copy)
      .not.toHaveProperty("pageUrl");
  });
  it("a private link's page stays out of the answer", async () => {
    const d = setup({ tracks: [track({ id: "abc", songId: "s1" })], streamSources: ["soundcloud"],
                      rows: [stored("s1", "soundcloud", "sc:9", { data: { title: "Song", artists: ["Artist"], duration: 201,
                                                                          pageUrl: "https://soundcloud.com/a/song", privateLink: true } })],
                      youtube: fail(-32030, "Video unavailable") });
    const r = await streamFor({ id: "abc" }, {}, d) as any;
    expect(r.copy.key).toBe("soundcloud:sc:9");
    expect(r.copy).not.toHaveProperty("pageUrl");
    const own = setup({ tracks: [track({ id: "sc:1", source: "soundcloud", pageUrl: "https://soundcloud.com/a/own", privateLink: true })],
                        streamSources: ["soundcloud"] });
    expect(((await streamFor({ id: "sc:1", source: "soundcloud" }, {}, own)) as any).copy).not.toHaveProperty("pageUrl");
  });
  it("a prefetch tells the plugin call it is one", async () => {
    const sc = track({ id: "sc:1", source: "soundcloud" });
    const d = setup({ tracks: [sc], settings: { playOrder: ["soundcloud"] }, streamSources: ["soundcloud"] });
    await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d);
    expect(d.plugin).toHaveBeenLastCalledWith("soundcloud", "sc:1", { prefetch: false });
    await streamFor({ id: "sc:1", source: "soundcloud" }, { prefetch: true }, d);
    expect(d.plugin).toHaveBeenLastCalledWith("soundcloud", "sc:1", { prefetch: true });
  });

  it("every copy failing throws the first copy's error, code kept", async () => {
    const wall = new RpcError(-32040, "Sign in to confirm you're not a bot", { ytdlp: "x" });
    const d = setup({
      tracks: [track({ id: "abc", songId: "s1" }), track({ id: "sc:1", source: "soundcloud", songId: "s1" })],
      streamSources: ["soundcloud"],
      youtube: async () => { throw wall; },
      plugin: async () => { throw new PluginUnavailableError("off", "disabled"); },
    });
    await expect(streamFor({ id: "abc" }, {}, d)).rejects.toBe(wall);
    expect(d.plugin).toHaveBeenCalledTimes(1);
    await expect(streamFor({ id: "abc" }, {}, d)).rejects.toMatchObject({ code: -32040, data: { ytdlp: "x" } });
    const lone = setup({ youtube: async () => { throw wall; } });
    await expect(streamFor({ id: "abc" }, {}, lone)).rejects.toBe(wall);
  });

  it("an ok:false answer counts as a failure", async () => {
    const gone = async () => ({ ok: false as const, error: "Video unavailable\nThis video is private" });
    const d = setup({ tracks: [track({ id: "abc", downloaded: true })], settings: { playOrder: ["youtube", "downloaded"] }, youtube: gone });
    expect(await streamFor({ id: "abc" }, {}, d)).toMatchObject({ url: "file:///music/abc.opus", tried: ["youtube:abc"] });
    expect(d.log).toHaveBeenCalledWith("[play] Song: youtube:abc failed: Video unavailable");
    const lone = setup({ youtube: gone });
    expect(await streamFor({ id: "abc" }, {}, lone)).toEqual({ ok: false, error: "Video unavailable\nThis video is private", source: "youtube" });
  });

  it("a failure names the source of the copy that failed", async () => {
    const sc = track({ id: "sc:1", source: "soundcloud" });
    const late = new RpcError(-32030, "resolveStream timed out");
    const d = setup({ tracks: [sc], settings: { playOrder: ["soundcloud"] }, streamSources: ["soundcloud"], plugin: async () => { throw late; } });
    await expect(streamFor({ id: "sc:1", source: "soundcloud" }, {}, d)).rejects.toMatchObject({ code: -32030, data: { source: "soundcloud" } });
    const off = setup({ tracks: [sc], settings: { playOrder: ["soundcloud"] }, streamSources: ["soundcloud"],
                        plugin: async () => ({ ok: false as const, error: "Track not found" }) });
    expect(await streamFor({ id: "sc:1", source: "soundcloud" }, {}, off)).toMatchObject({ ok: false, source: "soundcloud" });
  });

  it("exclude skips a copy that failed to play", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true })] });
    expect(await streamFor({ id: "abc" }, { exclude: ["downloaded:abc"] }, d))
      .toMatchObject({ copy: { key: "youtube:abc" }, more: false, tried: [] });
  });

  it("pick plays that copy this time", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true })] });
    expect(await streamFor({ id: "abc" }, { pick: "youtube:abc" }, d)).toMatchObject({ copy: { key: "youtube:abc" }, more: true });
    expect(await streamFor({ id: "abc" }, {}, d)).toMatchObject({ copy: { key: "downloaded:abc" } });
  });

  it("a pick of another library track's copy plays as this track's, Merge Off too", async () => {
    for (const merge of [false, true]) {
      const d = setup({ merge, tracks: [track({ id: "abc", songId: "s1" }), track({ id: "def", songId: "s1", downloaded: true })] });
      expect(await streamFor({ id: "abc" }, { pick: "downloaded:def" }, d), String(merge)).toMatchObject({ copy: { key: "downloaded:def" } });
      expect((await streamFor({ id: "abc" }, { pick: "downloaded:nope" }, d) as { copy: { key: string } }).copy.key, String(merge)).not.toBe("downloaded:nope");
    }
    const d = setup({ merge: false, tracks: [track({ id: "abc", songId: "s1" }), track({ id: "ghi", songId: "s2", downloaded: true })] });
    expect(await streamFor({ id: "abc" }, { pick: "downloaded:ghi" }, d)).toMatchObject({ copy: { key: "youtube:abc" } });
  });

  it("a kept copy plays first", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true })], kept: { abc: "youtube:abc" } });
    expect(await streamFor({ id: "abc" }, {}, d)).toMatchObject({ copy: { key: "youtube:abc" }, more: true });
    expect(await streamFor({ id: "abc" }, { pick: "downloaded:abc" }, d)).toMatchObject({ copy: { key: "downloaded:abc" } });
  });

  it("the chain stops after 90 s", async () => {
    vi.useFakeTimers();
    const late = (ms: number) => () => new Promise<never>((_, reject) =>
      setTimeout(() => reject(new RpcError(-32030, "timed out")), ms));
    const two = [track({ id: "abc", songId: "s1" }), track({ id: "sc:1", source: "soundcloud", songId: "s1" })];
    const d = setup({ tracks: two, streamSources: ["soundcloud"], youtube: late(91_000) });
    const r = expect(streamFor({ id: "abc" }, {}, d)).rejects.toMatchObject({ code: -32030 });
    await vi.advanceTimersByTimeAsync(91_000);
    await r;
    expect(d.plugin).not.toHaveBeenCalled();
    const d2 = setup({ tracks: two, streamSources: ["soundcloud"], youtube: late(89_000) });
    const r2 = streamFor({ id: "abc" }, {}, d2);
    await vi.advanceTimersByTimeAsync(89_000);
    expect(await r2).toMatchObject({ copy: { key: "soundcloud:sc:1" }, tried: ["youtube:abc"] });
  });

  it("a resolved quality is remembered for Auto quality", async () => {
    const aac: Quality = { codec: "aac", bitrate: 160, estimated: false };
    const d = setup({ tracks: [track({ id: "sc:1", source: "soundcloud" }), track({ id: "sc:2", source: "soundcloud" })],
                      streamSources: ["soundcloud"],
                      plugin: async (_s, id) => ({ ok: true, url: `https://sc/${id}`, quality: aac }) });
    const r = await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d);
    expect(r).toMatchObject({ quality: aac, copy: { name: "SoundCloud" } });
    expect(d.remember).toHaveBeenCalledWith(expect.objectContaining({ key: "soundcloud:sc:1" }), aac);
    expect((await copiesFor({ id: "sc:1", source: "soundcloud" }, d)).copies[0].quality).toEqual(aac);
    expect((await copiesFor({ id: "sc:2", source: "soundcloud" }, d)).copies[0].quality)
      .toEqual({ ...aac, estimated: true, guess: true });
  });

  it("Auto quality probes a file not measured yet before ranking", async () => {
    const tracks = [track({ id: "abc", downloaded: true })];
    const d = setup({ tracks, settings: { playFrom: "auto" }, probe: { abc: opus(70) } });
    expect(await streamFor({ id: "abc" }, {}, d)).toMatchObject({ copy: { key: "youtube:abc" }, more: true });
    expect(d.fileQuality).toHaveBeenCalledTimes(1);
    const order = setup({ tracks, probe: { abc: opus(70) } });
    await streamFor({ id: "abc" }, {}, order);
    expect(order.fileQuality).not.toHaveBeenCalled();
  });

  it("a song with no copy fails naming it", async () => {
    const d = setup({ tracks: [track({ id: "local-2", title: "Kept Tape" })] });
    await expect(streamFor({ id: "local-2" }, {}, d)).rejects.toMatchObject({ code: -32000, message: "Kept Tape has no copy to play" });
    await expect(streamFor({ id: "local-9", title: "Lost" }, {}, d)).rejects.toBeInstanceOf(RpcError);
    await expect(streamFor({ id: "local-9", title: "Lost" }, {}, d)).rejects.toMatchObject({ message: "Lost has no copy to play" });
    expect(d.youtube).not.toHaveBeenCalled();
  });
});

describe("a server stream stated without its peak", () => {
  const jf = track({ id: "jellyfin:q", source: "jellyfin" });
  const stated = (q: Partial<Quality>) => async (_s: string, id: string) =>
    ({ ok: true, url: `http://jf/${id}.flac`, duration: 40, quality: { codec: "flac", estimated: false, ...q } });
  const reads = (d: ReturnType<typeof setup>, pair: Measure | undefined) =>
    vi.fn(async (c: Copy) => { if (pair) d.streamLevels(c, pair); });

  it("plays at the pair read from its stream before it starts, and asks again for none", async () => {
    const d = setup({ tracks: [jf], streamSources: ["jellyfin"], plugin: stated({ loudness: -26 }) });
    const streamPair = reads(d, { loudness: -26.02, peak: 0.2 });
    const deps = { ...d, streamPair };
    const r = await streamFor({ id: "jellyfin:q", source: "jellyfin" }, {}, deps);
    expect(r).toMatchObject({ quality: { codec: "flac", loudness: -26.02, peak: 0.2 } });
    expect(streamPair).toHaveBeenCalledWith(expect.objectContaining({ key: "jellyfin:jellyfin:q" }), "http://jf/jellyfin:q.flac",
                                            { budgetMs: PAIR_PLAY_MS, duration: 40 });
    expect(await streamFor({ id: "jellyfin:q", source: "jellyfin" }, {}, deps)).toMatchObject({ quality: { loudness: -26.02, peak: 0.2 } });
    expect(streamPair).toHaveBeenCalledTimes(1);
  });

  it("a prefetch waits longer for it", async () => {
    const d = setup({ tracks: [jf], streamSources: ["jellyfin"], plugin: stated({}) });
    const streamPair = reads(d, undefined);
    await streamFor({ id: "jellyfin:q", source: "jellyfin" }, { prefetch: true }, { ...d, streamPair });
    expect(streamPair).toHaveBeenCalledWith(expect.anything(), "http://jf/jellyfin:q.flac", { budgetMs: PAIR_PREFETCH_MS, duration: 40 });
  });

  it("is not read for a stated pair, a loudness only ever cut, or a YouTube stream", async () => {
    for (const q of [{ loudness: -20, peak: 0.5 }, { loudness: -9 }]) {
      const d = setup({ tracks: [jf], streamSources: ["jellyfin"], plugin: stated(q) });
      const streamPair = reads(d, { loudness: -1, peak: 1 });
      expect(await streamFor({ id: "jellyfin:q", source: "jellyfin" }, {}, { ...d, streamPair })).toMatchObject({ quality: q });
      expect(streamPair).not.toHaveBeenCalled();
    }
    const y = setup({ tracks: [track({ id: "abc" })], youtube: async (id) => ({ ...ytAnswer(id), quality: { ...youtubeQuality(251), estimated: false, loudness: -20 } }) });
    const streamPair = reads(y, { loudness: -1, peak: 1 });
    await streamFor({ id: "abc" }, {}, { ...y, streamPair });
    expect(streamPair).not.toHaveBeenCalled();
  });

  it("a server's conversion plays at the pair read from the server's own file", async () => {
    const plugin = async (_s: string, id: string, o?: { transcode?: { codec: string } }) => o?.transcode
      ? { ok: true, url: `http://jf/${id}.opus`, duration: 40, quality: { codec: "opus", loudness: -19.3, estimated: true } }
      : { ok: true, url: `http://jf/${id}.mpc`, ext: "mpc", duration: 40, quality: { codec: "musepack8", loudness: -19.3, estimated: false } };
    const d = setup({ tracks: [jf], streamSources: ["jellyfin"], plugin });
    const streamPair = reads(d, { loudness: -19.31, peak: 0.37 });
    const r = await streamFor({ id: "jellyfin:q", source: "jellyfin" }, {}, { ...d, streamPair });
    expect(r).toMatchObject({ url: "http://jf/jellyfin:q.opus", quality: { codec: "opus", loudness: -19.31, peak: 0.37 } });
    expect(streamPair).toHaveBeenCalledWith(expect.anything(), "http://jf/jellyfin:q.mpc", expect.anything());
  });

  it("plays without it when the read finds none", async () => {
    const d = setup({ tracks: [jf], streamSources: ["jellyfin"], plugin: stated({ loudness: -26 }) });
    const r = await streamFor({ id: "jellyfin:q", source: "jellyfin" }, {}, { ...d, streamPair: reads(d, undefined) });
    expect(r).toMatchObject({ quality: { loudness: -26 } });
    expect((r as any).quality.peak).toBeUndefined();
  });
});

describe("reportAs", () => {
  const VIDEO = "dQw4w9WgXcQ", OTHER = "abcdefghijk", LATER = "zyxwvutsrqp";
  const scFirst = { playOrder: ["soundcloud", "youtube", "downloaded"] };

  it("a SoundCloud copy of a YouTube track reports as the video", async () => {
    const d = setup({ tracks: [track({ id: VIDEO, songId: "s1" }), track({ id: "sc:1", source: "soundcloud", songId: "s1" })],
                      streamSources: ["soundcloud"], settings: scFirst });
    const r = await streamFor({ id: VIDEO }, {}, d);
    expect(r).toMatchObject({ copy: { key: "soundcloud:sc:1" }, reportAs: VIDEO });
    expect(reportVideoOf({ id: VIDEO }, "soundcloud:sc:1", { mergeOn: () => false, youtubeCopyOf: () => undefined })).toBe(VIDEO);
    expect(reportVideoOf({ id: "local-1", youtubeId: OTHER }, "downloaded:local-1",
                         { mergeOn: () => false, youtubeCopyOf: () => undefined })).toBe(OTHER);
  });

  it("a SoundCloud track whose song has a YouTube copy reports as that copy", async () => {
    const tracks = [track({ id: "sc:1", source: "soundcloud", songId: "s1", addedAt: 1 }),
                    track({ id: LATER, songId: "s1", addedAt: 9 }), track({ id: OTHER, songId: "s1", addedAt: 5 })];
    const d = setup({ tracks, streamSources: ["soundcloud"], settings: scFirst });
    expect(await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d)).toMatchObject({ copy: { key: "soundcloud:sc:1" }, reportAs: OTHER });
    const merged = setup({ tracks: [track({ id: "sc:1", source: "soundcloud", songId: "s1" })], streamSources: ["soundcloud"],
                           settings: scFirst, rows: [stored("s1", "bandcamp", "bc:1"), stored("s1", "youtube", LATER)] });
    expect(await streamFor({ id: "sc:1", source: "soundcloud" }, {}, merged)).toMatchObject({ copy: { key: "soundcloud:sc:1" }, reportAs: LATER });
  });

  describe("a file melo cannot play", () => {
    const jfFirst = { playOrder: ["jellyfin", "youtube"] };
    const tak: Quality = { codec: "tak", lossless: true, sampleRate: 44100, loudness: -14, peak: 0.9, estimated: false };
    const server = (convert?: (t: { codec: string; bitrate?: number }) => Record<string, unknown>) =>
      vi.fn(async (_s: string, id: string, o?: { prefetch: boolean; transcode?: { codec: string; bitrate?: number } }) =>
        o?.transcode ? (convert ?? ((t) => ({ ok: true, url: `https://jf/${id}.${t.codec}`, ext: t.codec,
                                               quality: { codec: t.codec, lossless: t.codec === "flac", estimated: false } })))(o.transcode)
          : { ok: true, url: `https://jf/${id}.tak`, ext: "tak", quality: tak });

    const takSong = (o: Partial<Setup>) => setup({
      tracks: [track({ id: "jellyfin:1", source: "jellyfin", songId: "s1", streamQuality: tak })], streamSources: ["jellyfin"],
      rows: [stored("s1", "youtube", OTHER)], ...o });

    it("plays the server's FLAC conversion of a lossless file over a lossy copy under Auto quality", async () => {
      const plugin = server();
      const d = takSong({ settings: { playFrom: "auto", playOrder: ["youtube", "jellyfin"] }, plugin });
      const r = await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d) as unknown as Record<string, any>;
      expect(r).toMatchObject({ url: "https://jf/jellyfin:1.flac", copy: { key: "jellyfin:jellyfin:1" } });
      expect(plugin.mock.calls[1][2]).toMatchObject({ transcode: { codec: "flac" } });
      expect(d.youtube).not.toHaveBeenCalled();
    });

    it("plays the copy the user's Order puts first", async () => {
      const plugin = server();
      const d = takSong({ settings: { playOrder: ["youtube", "jellyfin"] }, plugin });
      expect(await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d)).toMatchObject({ copy: { key: `youtube:${OTHER}` } });
      expect(plugin).not.toHaveBeenCalled();
      const first = takSong({ settings: jfFirst, plugin: server() });
      expect(await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, first)).toMatchObject({ url: "https://jf/jellyfin:1.flac" });
    });

    it("plays the song's other copy when the server does not convert it", async () => {
      const refused = server(() => { throw new Error("Jellyfin: the server cannot convert this song"); });
      const d = takSong({ settings: { playFrom: "auto" }, plugin: refused });
      expect(await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d)).toMatchObject({ copy: { key: `youtube:${OTHER}` } });
      expect(refused).toHaveBeenCalledTimes(2);
      const same = server(() => ({ ok: true, url: "https://jf/1.tak", ext: "tak" }));
      const e = takSong({ settings: jfFirst, plugin: same });
      expect(await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, e)).toMatchObject({ copy: { key: `youtube:${OTHER}` } });
    });

    describe("never played", () => {
      const listed: Quality = { codec: "tak", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: true };
      const yt = () => track({ id: OTHER, songId: "s1", streamQuality: { ...youtubeQuality(251)!, estimated: false } });
      const auto = { playFrom: "auto" as const, playOrder: ["youtube", "jellyfin"] };

      it("a library track ranks at the quality its server lists", async () => {
        const plugin = server();
        const d = setup({ tracks: [yt(), track({ id: "jellyfin:1", source: "jellyfin", songId: "s1", listedQuality: listed })],
                          streamSources: ["jellyfin"], settings: auto, plugin });
        const r = await streamFor({ id: OTHER }, {}, d) as unknown as Record<string, any>;
        expect(r).toMatchObject({ url: "https://jf/jellyfin:1.flac", copy: { key: "jellyfin:jellyfin:1" } });
        expect(r.quality).toMatchObject({ codec: "flac", lossless: true });
        expect(d.youtube).not.toHaveBeenCalled();
      });

      it("a matched copy ranks at the quality its server lists", async () => {
        const plugin = server();
        const row = stored("s1", "jellyfin", "jf:2");
        const d = setup({ tracks: [yt()], streamSources: ["jellyfin"], settings: auto, plugin,
                          rows: [{ ...row, data: { ...row.data, listedQuality: listed } }] });
        expect(await streamFor({ id: OTHER }, {}, d)).toMatchObject({ url: "https://jf/jf:2.flac", copy: { key: "jellyfin:jf:2" } });
      });

      it("a play's report outranks the listing", async () => {
        const played: Quality = { codec: "mp3", bitrate: 96, estimated: false };
        const d = setup({ tracks: [yt(), track({ id: "jellyfin:1", source: "jellyfin", songId: "s1", listedQuality: listed, streamQuality: played })],
                          streamSources: ["jellyfin"], settings: auto, plugin: server() });
        expect(await streamFor({ id: OTHER }, {}, d)).toMatchObject({ copy: { key: `youtube:${OTHER}` } });
      });
    });

    it("a plain Download stores the copy that plays", () => {
      const d = { ...takSong({ settings: { playFrom: "auto", playOrder: ["youtube", "jellyfin"] } }), downloads: () => true };
      expect(bestDownload({ id: "jellyfin:1" }, d)?.key).toBe("jellyfin:jellyfin:1");
    });

    it("ranks an Opus conversion as Opus at 192 kbps", async () => {
      const mpc: Quality = { codec: "musepack8", bitrate: 160, estimated: false };
      const plugin = vi.fn(async (_s: string, id: string, o?: { prefetch: boolean; transcode?: { codec: string } }) =>
        o?.transcode ? { ok: true, url: `https://jf/${id}.opus`, quality: { codec: "opus", estimated: false } }
          : { ok: true, url: `https://jf/${id}.mpc`, ext: "mpc", quality: mpc });
      const d = takSong({ tracks: [track({ id: "jellyfin:1", source: "jellyfin", songId: "s1", streamQuality: mpc })],
                          settings: { playFrom: "auto", playOrder: ["youtube", "jellyfin"] }, plugin });
      expect(await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d)).toMatchObject({ url: "https://jf/jellyfin:1.opus" });
      expect(plugin.mock.calls[1][2]).toMatchObject({ transcode: { codec: "opus", bitrate: 192 } });
    });

    it("asks the server for FLAC from a lossless original, and keeps the original's loudness", async () => {
      const plugin = server();
      const d = setup({ tracks: [track({ id: "jellyfin:1", source: "jellyfin" })], streamSources: ["jellyfin"], plugin });
      const r = await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d) as unknown as Record<string, any>;
      expect(r).toMatchObject({ ok: true, url: "https://jf/jellyfin:1.flac", ext: "flac", copy: { key: "jellyfin:jellyfin:1" } });
      expect(r.quality).toMatchObject({ codec: "flac", lossless: true, loudness: -14, peak: 0.9 });
      expect(plugin.mock.calls[1][2]).toMatchObject({ transcode: { codec: "flac" } });
      expect(d.remember).toHaveBeenCalledWith(expect.objectContaining({ key: "jellyfin:jellyfin:1" }), expect.objectContaining({ codec: "tak" }));
    });

    it("asks for Opus at 192 kbps from a lossy one", async () => {
      const plugin = vi.fn(async (_s: string, id: string, o?: { prefetch: boolean; transcode?: { codec: string } }) =>
        o?.transcode ? { ok: true, url: `https://jf/${id}.opus`, quality: { codec: "opus", estimated: false } }
          : { ok: true, url: `https://jf/${id}.mpc`, ext: "mpc", quality: { codec: "musepack8", lossless: false, estimated: false } });
      const d = setup({ tracks: [track({ id: "jellyfin:1", source: "jellyfin" })], streamSources: ["jellyfin"], plugin });
      expect(await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d)).toMatchObject({ url: "https://jf/jellyfin:1.opus" });
      expect(plugin.mock.calls[1][2]).toMatchObject({ transcode: { codec: "opus", bitrate: 192 } });
    });

    it("says melo cannot play it when the server does not convert it", async () => {
      const same = server(() => ({ ok: true, url: "https://jf/1.tak", ext: "tak" }));
      const d = setup({ tracks: [track({ id: "jellyfin:1", source: "jellyfin" })], streamSources: ["jellyfin"], plugin: same });
      await expect(streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d))
        .rejects.toMatchObject({ message: "melo can't play TAK, and jellyfin didn't convert this song", data: { source: "jellyfin" } });
      const refused = server(() => { throw new Error("Jellyfin: the server cannot convert this song"); });
      const e = setup({ tracks: [track({ id: "jellyfin:1", source: "jellyfin" })], streamSources: ["jellyfin"], plugin: refused });
      await expect(streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, e))
        .rejects.toMatchObject({ message: "melo can't play TAK, and jellyfin didn't convert this song" });
    });

    it("plays a format the system decodes as it is", async () => {
      const plugin = server();
      const d = { ...setup({ tracks: [track({ id: "jellyfin:1", source: "jellyfin" })], streamSources: ["jellyfin"], plugin }),
                  decodes: () => true };
      expect(await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d)).toMatchObject({ url: "https://jf/jellyfin:1.tak" });
      expect(plugin).toHaveBeenCalledTimes(1);
    });
  });

  it("Merge Off reports only a track's own video", async () => {
    const tracks = [track({ id: "sc:1", source: "soundcloud", songId: "s1" }), track({ id: OTHER, songId: "s1" })];
    const d = setup({ tracks, streamSources: ["soundcloud"], settings: scFirst, merge: false });
    expect(await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d)).not.toHaveProperty("reportAs");
    expect(await streamFor({ id: OTHER }, {}, d)).toMatchObject({ reportAs: OTHER });
    expect(reportVideoOf({ id: "sc:1", source: "soundcloud" }, "soundcloud:sc:1", { mergeOn: () => false, youtubeCopyOf: () => OTHER }))
      .toBe("");
  });

  it("a copy switch keeps the open session while its video is one of the song's copies", async () => {
    const tracks = [track({ id: VIDEO, songId: "s1" }), track({ id: "sc:1", source: "soundcloud", songId: "s1" })];
    const d = setup({ tracks, streamSources: ["soundcloud"], rows: [stored("s1", "youtube", OTHER)] });
    expect(await streamFor({ id: VIDEO }, {}, d)).toMatchObject({ reportAs: VIDEO });
    expect(await streamFor({ id: VIDEO }, { pick: `youtube:${OTHER}`, reporting: VIDEO, reported: [VIDEO] }, d))
      .toMatchObject({ copy: { key: `youtube:${OTHER}` }, reportAs: OTHER });
    expect(await streamFor({ id: VIDEO }, { pick: "soundcloud:sc:1", reporting: OTHER, reported: [VIDEO, OTHER] }, d))
      .toMatchObject({ copy: { key: "soundcloud:sc:1" }, reportAs: OTHER });
    expect(await streamFor({ id: VIDEO }, { pick: `youtube:${VIDEO}`, reporting: OTHER, reported: [VIDEO, OTHER] }, d))
      .toMatchObject({ copy: { key: `youtube:${VIDEO}` }, reportAs: OTHER });
    expect(await streamFor({ id: VIDEO }, { pick: "soundcloud:sc:1", reporting: LATER, reported: [LATER] }, d))
      .toMatchObject({ reportAs: VIDEO });
    expect(await streamFor({ id: VIDEO }, { pick: "soundcloud:sc:1", reporting: LATER, reported: [VIDEO, LATER] }, d))
      .not.toHaveProperty("reportAs");
  });

  it("a lookup that fails reports nothing and the copy still plays", async () => {
    let resolved = false;
    const d = setup({ tracks: [track({ id: "sc:1", source: "soundcloud", songId: "s1" })], streamSources: ["soundcloud"], settings: scFirst,
                      plugin: async (source, id) => { resolved = true; return { ok: true, url: `https://${source}/${id}` }; } });
    const rows = d.lib.matchedCopies;
    d.lib.matchedCopies = (songId: string) => { if (resolved) throw new Error("db closed"); return rows(songId); };
    const r = await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d);
    expect(r).toMatchObject({ ok: true, copy: { key: "soundcloud:sc:1" } });
    expect(r).not.toHaveProperty("reportAs");
    expect(d.log).toHaveBeenCalledWith("[play] sc:1: db closed");
  });

  it("a song without a YouTube copy reports nothing", async () => {
    const d = setup({ tracks: [track({ id: "sc:1", source: "soundcloud", songId: "s1" })], streamSources: ["soundcloud"],
                      rows: [stored("s1", "youtube", "smp:1")] });
    expect(await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d)).not.toHaveProperty("reportAs");
    expect(reportVideoOf({ id: "sc:1", source: "soundcloud" }, `youtube:${OTHER}`, { mergeOn: () => false, youtubeCopyOf: () => undefined }))
      .toBe(OTHER);
  });
});

describe("song/loudness", () => {
  const stated = (loudness: number, peak?: number): Quality =>
    ({ ...youtubeQuality(251)!, estimated: false, loudness, ...(peak !== undefined ? { peak } : {}) });
  const answer = (id: string, quality?: Quality, format = "251") => ({ ok: true as const, url: `https://yt/${id}`, title: "Song",
    channel: "Artist", duration: 200, thumbnail: "", format, ...(quality ? { quality } : {}) });
  const ytdlpAnswer = async (id: string) => answer(id, youtubeQuality(251));
  type Answer = { ok: true; copy: { key: string; rev?: string }; quality?: Quality };
  const play = async (d: ReturnType<typeof setup>, id: string, o: { pick?: string } = {}) =>
    await streamFor({ id }, o, d) as unknown as Answer;
  const measured = (r: Answer, loudness: number, peak: number) => ({ copy: r.copy.key, rev: r.copy.rev, loudness, peak });

  it("a measured loudness is stored for the next play", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true, fileQuality: opus(133) })], youtube: ytdlpAnswer });
    const s1 = await play(d, "abc", { pick: "youtube:abc" });
    expect(s1.copy.rev).toBe("format:251");
    expect(await keepLoudness({ id: "abc" }, measured(s1, -11.2, 0.93), d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc", { pick: "youtube:abc" })).quality).toEqual({ ...youtubeQuality(251), loudness: -11.2, peak: 0.93 });
    const f1 = await play(d, "abc");
    expect(f1.copy).toMatchObject({ key: "downloaded:abc", rev: "abc@1" });
    expect(await keepLoudness({ id: "abc" }, measured(f1, -12, 0.9), d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc")).quality).toEqual({ ...opus(133), loudness: -12, peak: 0.9 });
  });

  it("a matched copy's levels are its own, never the asked track's", async () => {
    const own = { loudness: -10, peak: 0.9 };
    const abc = track({ id: "abc", songId: "s1", streamQuality: { ...youtubeQuality(251)!, ...own } });
    const d = setup({ tracks: [abc], streamSources: ["soundcloud"], rows: [stored("s1", "soundcloud", "sc:9")],
                      plugin: async (_s, id) => ({ ok: true, url: `https://sc/${id}`, quality: { codec: "aac", bitrate: 160, estimated: false } }) });
    const sc = await play(d, "abc", { pick: "soundcloud:sc:9" });
    expect(sc.copy.key).toBe("soundcloud:sc:9");
    expect(sc.quality).toEqual({ codec: "aac", bitrate: 160, estimated: false, loudness: -10 });
    expect(abc.streamQuality).toEqual({ ...youtubeQuality(251), ...own });
    expect(await keepLoudness({ id: "abc" }, measured(sc, -14, 0.7), d)).toEqual({ ok: true, written: true });
    expect(d.lib.streamLevels("youtube:abc")).toBeUndefined();
    expect((await play(d, "abc", { pick: "soundcloud:sc:9" })).quality).toMatchObject({ loudness: -14, peak: 0.7 });
    expect((await play(d, "abc", { pick: "youtube:abc" })).quality).toMatchObject(own);
  });

  it("a matched YouTube copy's peak stays off a server track's file", async () => {
    const flac: Quality = { codec: "flac", lossless: true, sampleRate: 44100, estimated: false };
    const d = setup({ tracks: [track({ id: "ss:1", source: "subsonic", songId: "s1", downloaded: true, fileQuality: flac })],
                      streamSources: ["subsonic"], rows: [stored("s1", "youtube", "vid1")] });
    d.lib.streamLevels = (key: string) => key === "youtube:vid1" ? { loudness: -7, peak: 0.95 } : undefined;
    const r = await play(d, "ss:1", { pick: "downloaded:ss:1" });
    expect(r.copy.key).toBe("downloaded:ss:1");
    expect(r.quality).toEqual({ ...flac, loudness: -7 });
    expect((await copiesFor({ id: "ss:1", source: "subsonic" }, d)).copies.find((c) => c.key === "downloaded:ss:1")?.quality).toEqual(flac);
  });

  it("a copy with no level plays at its sound-joined copy's loudness, without its peak", async () => {
    const sc = (link: StoredCopy["link"]) => {
      const d = setup({ tracks: [track({ id: "abc", songId: "s1" })], youtube: ytdlpAnswer, streamSources: ["soundcloud"],
                        rows: [stored("s1", "soundcloud", "sc:9", { link })] });
      d.lib.streamLevels = (key: string) => key === "soundcloud:sc:9" ? { loudness: -8, peak: 0.9 } : undefined;
      return d;
    };
    for (const link of [{ kind: "sound" as const, why: "fingerprint", at: 5 }, { kind: "key" as const, why: "isrc", at: 5 },
                        { kind: "user" as const, why: "user", at: 5 }]) {
      expect((await play(sc(link), "abc", { pick: "youtube:abc" })).quality).toEqual({ ...youtubeQuality(251), loudness: -8 });
    }
    expect((await play(sc({ kind: "likely", why: "metadata", at: 5 }), "abc", { pick: "youtube:abc" })).quality).toEqual(youtubeQuality(251));
    const own = sc({ kind: "sound", why: "fingerprint", at: 5 });
    own.lib.streamLevels = (key: string) => ({ loudness: key === "youtube:abc" ? -11 : -8, peak: 0.9, estimate: true as const, seconds: 90 });
    expect((await play(own, "abc", { pick: "youtube:abc" })).quality).toEqual({ ...youtubeQuality(251), loudness: -11 });
  });

  it("a stream copy is levelless with no loudness stated, measured or estimated, and none to borrow", () => {
    const abc = track({ id: "abc", songId: "s1" });
    const d = setup({ tracks: [abc], streamSources: ["soundcloud", "nullbeat"],
                      rows: [stored("s1", "soundcloud", "sc:9", { link: likely }), stored("s1", "nullbeat", "nb:1", { link: likely })] });
    const keys = () => levelless(copiesOf({ id: "abc" }, d.lib), d.lib).map((c) => c.key);
    expect(keys()).toEqual(["youtube:abc", "soundcloud:sc:9", "nullbeat:nb:1"]);
    const kept: Record<string, Measure> = { "soundcloud:sc:9": { loudness: -8, peak: 0.9 } };
    d.lib.streamLevels = (key: string) => kept[key];
    expect(keys()).toEqual(["youtube:abc", "nullbeat:nb:1"]);
    kept["nullbeat:nb:1"] = { loudness: -9, peak: 0.8, estimate: true, seconds: 90 };
    expect(keys()).toEqual(["youtube:abc"]);
    d.lib.matchedCopies = () => [stored("s1", "nullbeat", "nb:1")];
    expect(keys()).toEqual([]);
    d.lib.matchedCopies = () => [];
    expect(keys()).toEqual(["youtube:abc"]);
    abc.streamQuality = { ...youtubeQuality(251), estimated: false, loudness: -7.5 };
    expect(keys()).toEqual([]);
  });

  it("a Versions pick of another track's copy keeps its measure, Merge Off too", async () => {
    const d = setup({ merge: false, youtube: ytdlpAnswer,
                      tracks: [track({ id: "abc", songId: "s1" }), track({ id: "def", songId: "s1" })] });
    const r = await play(d, "abc", { pick: "youtube:def" });
    expect(r.copy.key).toBe("youtube:def");
    expect(await keepLoudness({ id: "abc" }, measured(r, -9, 0.8), d)).toEqual({ ok: true, written: true });
    expect(d.lib.streamLevels("youtube:def")).toEqual({ loudness: -9, peak: 0.8 });
    expect(d.lib.streamLevels("youtube:abc")).toBeUndefined();
  });

  it("a stream's measured pair plays in place of the stated one; an estimate does not", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true, ownFile: true, fileQuality: { ...opus(133), loudness: -9 } })],
                      youtube: async (id) => answer(id, stated(-8.5, 0.98)) });
    const s1 = await play(d, "abc", { pick: "youtube:abc" });
    expect(await keepLoudness({ id: "abc" }, { ...measured(s1, -10, 0.7), whole: false, seconds: 40 }, d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc", { pick: "youtube:abc" })).quality).toMatchObject({ loudness: -8.5, peak: 0.98 });
    expect(await keepLoudness({ id: "abc" }, measured(s1, -11, 0.9), d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc", { pick: "youtube:abc" })).quality).toMatchObject({ loudness: -11, peak: 0.9 });
    expect((await copiesFor({ id: "abc" }, d)).copies.find((c) => c.key === "youtube:abc")?.quality).toMatchObject({ loudness: -11, peak: 0.9 });
    const m = setup({ youtube: ytdlpAnswer });
    const r = await play(m, "abc");
    expect(await keepLoudness({ id: "abc" }, measured(r, -11, 0.9), m)).toEqual({ ok: true, written: true });
    expect(await keepLoudness({ id: "abc" }, measured(r, -11.8, 1), m)).toEqual({ ok: true, written: false });
    expect((await play(m, "abc")).quality).toMatchObject({ loudness: -11, peak: 0.9 });
    expect(await keepLoudness({ id: "abc" }, measured(r, -6, 1), m)).toEqual({ ok: true, written: true });
    expect((await play(m, "abc")).quality).toMatchObject({ loudness: -6, peak: 1 });
  });

  it("a plugin stream's whole measure plays in place of the loudness its server states; an estimate does not", async () => {
    const server: Quality = { codec: "flac", lossless: true, loudness: -10.5, peak: 0.98, albumLoudness: -9.75, albumPeak: 1, estimated: false };
    const d = setup({ streamSources: ["jellyfin"], plugin: async (_s, id) => ({ ok: true, url: `https://jf/${id}`, quality: server }) });
    const at = async () => await streamFor({ id: "jellyfin:1", source: "jellyfin" }, {}, d) as unknown as Answer;
    const r = await at();
    expect(r.quality).toMatchObject({ loudness: -10.5, peak: 0.98, estimated: false });
    expect(await keepLoudness({ id: "jellyfin:1", source: "jellyfin" }, { ...measured(r, -14, 0.7), whole: false, seconds: 40 }, d))
      .toEqual({ ok: true, written: true });
    expect((await at()).quality).toMatchObject({ loudness: -10.5, peak: 0.98 });
    expect(await keepLoudness({ id: "jellyfin:1", source: "jellyfin" }, measured(r, -12, 0.9), d)).toEqual({ ok: true, written: true });
    expect((await at()).quality).toMatchObject({ loudness: -12, peak: 0.9, albumLoudness: -9.75, albumPeak: 1 });
  });

  it("a measured pair stands in for a loudness stated without a peak", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true, ownFile: true, fileQuality: { ...opus(133), loudness: -20 } })],
                      youtube: async (id) => answer(id, stated(-20)) });
    const s1 = await play(d, "abc", { pick: "youtube:abc" });
    expect(s1.quality).toEqual({ ...youtubeQuality(251), estimated: false, loudness: -20 });
    expect(await keepLoudness({ id: "abc" }, measured(s1, -20.1, 0.3), d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc", { pick: "youtube:abc" })).quality).toEqual({ ...youtubeQuality(251), estimated: false, loudness: -20.1, peak: 0.3 });
    expect((await copiesFor({ id: "abc" }, d)).copies.find((c) => c.key === "youtube:abc")?.quality).toMatchObject({ loudness: -20.1, peak: 0.3 });
    const f1 = await play(d, "abc");
    expect(await keepLoudness({ id: "abc" }, measured(f1, -19.8, 0.32), d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc")).quality).toEqual({ ...opus(133), loudness: -19.8, peak: 0.32 });
  });

  it("a peak stated without its loudness takes the measured pair", async () => {
    const d = setup({ youtube: async (id) => answer(id, { ...youtubeQuality(251)!, estimated: false, peak: 0.5 }) });
    const r = await play(d, "abc");
    expect(await keepLoudness({ id: "abc" }, measured(r, -15, 0.45), d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc")).quality).toEqual({ ...youtubeQuality(251), estimated: false, loudness: -15, peak: 0.45 });
  });

  it("a resolve without loudness takes the stored one", async () => {
    const t = track({ id: "abc", streamQuality: stated(-8.5) });
    const d = setup({ tracks: [t], youtube: ytdlpAnswer });
    expect((await play(d, "abc")).quality).toEqual({ ...youtubeQuality(251), loudness: -8.5 });
    expect(t.streamQuality).toEqual({ ...youtubeQuality(251), loudness: -8.5 });
    const m = setup({ youtube: ytdlpAnswer });
    m.remember({ key: "youtube:abc", source: "youtube", trackId: "abc" } as Copy, stated(-8.5));
    expect((await play(m, "abc")).quality).toEqual({ ...youtubeQuality(251), loudness: -8.5 });
    expect(m.remember).toHaveBeenLastCalledWith(expect.objectContaining({ key: "youtube:abc" }), { ...youtubeQuality(251), loudness: -8.5 });
  });

  it("a resolve that states its own loudness takes no stored peak", async () => {
    const t = track({ id: "abc", streamQuality: stated(-8.5, 0.9) });
    const d = setup({ tracks: [t], youtube: async (id) => answer(id, { ...youtubeQuality(251)!, loudness: -10 }) });
    expect((await play(d, "abc")).quality).toEqual({ ...youtubeQuality(251), loudness: -10 });
    expect(t.streamQuality).toEqual({ ...youtubeQuality(251), loudness: -10 });
  });

  it("a loudness that lands during a resolve is in its answer and stays stored", async () => {
    const d = setup({ youtube: ytdlpAnswer });
    const r = await play(d, "abc");
    let release = () => {};
    d.youtube.mockImplementationOnce(async (id) => { await new Promise<void>((ok) => { release = ok; }); return ytdlpAnswer(id); });
    const next = play(d, "abc");
    await vi.waitFor(() => expect(d.youtube).toHaveBeenCalledTimes(2));
    expect(await keepLoudness({ id: "abc" }, measured(r, -11, 0.9), d)).toEqual({ ok: true, written: true });
    release();
    expect((await next).quality).toEqual({ ...youtubeQuality(251), loudness: -11, peak: 0.9 });
    expect((await play(d, "abc")).quality).toEqual({ ...youtubeQuality(251), loudness: -11, peak: 0.9 });
  });

  it("a source's guess is never stored with the levels", async () => {
    const aac: Quality = { codec: "aac", bitrate: 160, estimated: false };
    const sc2 = track({ id: "sc:2", source: "soundcloud" });
    const reports: Record<string, Quality> = { "sc:1": aac, "sc:3": opus(64) };
    const d = setup({ tracks: [sc2], streamSources: ["soundcloud"],
                      plugin: async (_s, id) => ({ ok: true, url: `https://sc/${id}`, ...(reports[id] ? { quality: reports[id] } : {}) }) });
    await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d);
    const r = await streamFor({ id: "sc:2", source: "soundcloud" }, {}, d) as unknown as Answer;
    expect(r.quality).toEqual({ ...aac, estimated: true, guess: true });
    expect(await keepLoudness({ id: "sc:2", source: "soundcloud" }, measured(r, -11, 0.9), d)).toEqual({ ok: true, written: true });
    expect(sc2.streamQuality).toBeUndefined();
    expect(d.lib.streamLevels("soundcloud:sc:2")).toEqual({ loudness: -11, peak: 0.9 });
    await streamFor({ id: "sc:3", source: "soundcloud" }, {}, d);
    expect((await copiesFor({ id: "sc:2", source: "soundcloud" }, d)).copies[0].quality)
      .toEqual({ ...opus(64), estimated: true, guess: true, loudness: -11, peak: 0.9 });
  });

  it("a copy with no figures lists none and plays at its measured loudness", async () => {
    const d = setup({ streamSources: ["soundcloud"] });
    const r = await streamFor({ id: "sc:9", source: "soundcloud" }, {}, d) as unknown as Answer;
    expect(r.quality).toBeUndefined();
    expect(await keepLoudness({ id: "sc:9", source: "soundcloud" }, measured(r, -11, 0.9), d)).toEqual({ ok: true, written: true });
    expect((await copiesFor({ id: "sc:9", source: "soundcloud" }, d)).copies[0].quality).toBeUndefined();
    expect((await streamFor({ id: "sc:9", source: "soundcloud" }, {}, d) as unknown as Answer).quality)
      .toEqual({ estimated: true, loudness: -11, peak: 0.9 });
  });

  it("a downloaded YouTube file plays at its stream's loudness until its own is read", async () => {
    const t = track({ id: "abc", downloaded: true, fileQuality: opus(133), streamQuality: stated(-8.5, 0.98) });
    const d = setup({ tracks: [t], youtube: ytdlpAnswer });
    const f1 = await play(d, "abc");
    expect(f1.copy.key).toBe("downloaded:abc");
    expect(f1.quality).toEqual({ ...opus(133), loudness: -8.5, peak: 0.98 });
    expect(t.fileQuality).toEqual(opus(133));
    expect(await keepLoudness({ id: "abc" }, measured(f1, -12, 0.9), d)).toEqual({ ok: true, written: true });
    expect((await play(d, "abc")).quality).toEqual({ ...opus(133), loudness: -12, peak: 0.9 });
    const sc = track({ id: "sc:1", source: "soundcloud", downloaded: true, fileQuality: opus(133), streamQuality: stated(-8.5, 0.98) });
    const p = setup({ tracks: [sc], streamSources: ["soundcloud"] });
    expect((await streamFor({ id: "sc:1", source: "soundcloud" }, {}, p) as unknown as Answer).quality).toEqual({ ...opus(133), loudness: -8.5 });
  });

  it("an imported file linked to a video keeps its own figures, with its video's loudness alone", async () => {
    const t = track({ id: "local-1", youtubeId: "xyz", downloaded: true, fileQuality: opus(133), streamQuality: stated(-8.5, 0.98) });
    const d = setup({ tracks: [t], youtube: ytdlpAnswer });
    const f = await play(d, "local-1");
    expect(f.copy.key).toBe("downloaded:local-1");
    expect(f.quality).toEqual({ ...opus(133), loudness: -8.5 });
    const own = track({ id: "abc", downloaded: true, ownFile: true, fileQuality: opus(133), streamQuality: stated(-8.5, 0.98) });
    expect((await play(setup({ tracks: [own], youtube: ytdlpAnswer }), "abc")).quality).toEqual({ ...opus(133), loudness: -8.5 });
  });

  it("a stream URL's query names its encode only through the encode's own fields", async () => {
    const urls: string[] = [];
    const d = setup({ streamSources: ["navidrome"], plugin: async () => ({ ok: true, url: urls.shift()! }) });
    const rev = async (url: string) => {
      urls.push(url);
      return (await streamFor({ id: "nd:1", source: "navidrome" }, {}, d) as unknown as Answer).copy.rev;
    };
    const base = "https://music.example/rest/stream.view?id=1&u=me";
    const flac = await rev(`${base}&format=raw&t=aa&s=11`);
    expect(await rev(`${base}&t=bb&s=22&format=raw`)).toBe(flac);
    expect(await rev(`${base}&format=mp3&maxBitRate=320&t=aa&s=11`)).not.toBe(flac);
    const mp3 = await rev(`${base}&format=mp3&maxBitRate=320&t=cc&s=33`);
    expect(await rev(`${base}&format=mp3&maxBitRate=128&t=cc&s=33`)).not.toBe(mp3);
    expect(await rev(`${base}&format=opus&bitrate=96&codec=opus&t=dd`)).not.toBe(await rev(`${base}&format=opus&bitrate=128&codec=opus&t=dd`));
  });

  it("a re-signed stream URL keeps its rev", async () => {
    let sig = 1;
    const d = setup({ streamSources: ["soundcloud"],
                      plugin: async (_s, id) => ({ ok: true, url: `https://cdn.sc/${id}.mp3?sig=${sig++}#t=0` }) });
    const r1 = await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d) as unknown as Answer;
    const r2 = await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d) as unknown as Answer;
    expect(r1.copy.rev).toMatch(/^url:/);
    expect(r2.copy.rev).toBe(r1.copy.rev);
    expect(await keepLoudness({ id: "sc:1", source: "soundcloud" }, measured(r1, -11, 0.9), d)).toEqual({ ok: true, written: true });
    d.plugin.mockImplementationOnce(async (_s: string, id: string, _o?: { prefetch: boolean }) => ({ ok: true, url: `https://cdn.sc/${id}-v2.mp3?sig=9` }));
    const r3 = await streamFor({ id: "sc:1", source: "soundcloud" }, {}, d) as unknown as Answer;
    expect(r3.copy.rev).not.toBe(r1.copy.rev);
  });

  it("a rev that is not the copy's current one is refused", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true, fileQuality: opus(133) })], youtube: ytdlpAnswer });
    const f1 = await play(d, "abc");
    d.fileRevs.abc = "abc@2";
    expect(await keepLoudness({ id: "abc" }, measured(f1, -12, 0.9), d)).toEqual({ ok: false, written: false });
    expect(levelsOf(d.lib.track("abc")!.fileQuality)).toBeUndefined();
    const s1 = await play(d, "abc", { pick: "youtube:abc" });
    d.youtube.mockImplementationOnce(async (id) => answer(id, youtubeQuality(140), "140"));
    await play(d, "abc", { pick: "youtube:abc" });
    expect(await keepLoudness({ id: "abc" }, measured(s1, -12, 0.9), d)).toEqual({ ok: false, written: false });
    expect(await keepLoudness({ id: "abc" }, { copy: "youtube:abc", rev: "format:999", loudness: -12, peak: 0.9 }, d)).toEqual({ ok: false, written: false });
    expect(await keepLoudness({ id: "abc" }, { copy: "downloaded:abc", loudness: -12, peak: 0.9 }, d)).toEqual({ ok: false, written: false });
    expect(d.streamLevels).not.toHaveBeenCalled();
  });

  it("a value out of range is refused", async () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true, fileQuality: opus(133) })] });
    const s1 = await play(d, "abc", { pick: "youtube:abc" });
    const at = (loudness: unknown, peak: unknown, copy: unknown = "youtube:abc") => ({ copy, rev: s1.copy.rev, loudness, peak });
    for (const p of [at(3, 0.9), at(-80, 0.9), at(-11, 0), at(-11, Number.NaN), at("-11", 0.9), at(-11, undefined),
                     at(-11, 0.9, "soundcloud:x"), at(-11, 0.9, 7)])
      expect(await keepLoudness({ id: "abc" }, p, d), JSON.stringify(p)).toEqual({ ok: false, written: false });
    expect(d.streamLevels).not.toHaveBeenCalled();
    expect(d.fileLevels).not.toHaveBeenCalled();
    await expect(keepLoudness({ id: "nocopy:0123456789abcdef" }, at(-11, 0.9, "youtube:nocopy:0123456789abcdef"), d))
      .rejects.toMatchObject({ code: -32000 });
  });
});

describe("measures kept by copy", () => {
  type Answer = { ok: true; copy: { key: string; rev?: string }; quality?: Quality };
  const nullbeat = (levels?: Map<string, Measure>) => setup({
    tracks: [track({ id: "abc", songId: "s1" })], streamSources: ["nullbeat"], rows: [stored("s1", "nullbeat", "nb:1")], levels,
    plugin: async (_s, id) => ({ ok: true, url: `https://nb/${id}` }) });
  const play = async (d: ReturnType<typeof setup>) => await streamFor({ id: "abc" }, { pick: "nullbeat:nb:1" }, d) as unknown as Answer;
  const at = (r: Answer, loudness: number, peak: number, seconds?: number) =>
    ({ copy: r.copy.key, rev: r.copy.rev, loudness, peak, ...(seconds !== undefined ? { whole: false, seconds } : {}) });

  it("a matched copy's measure outlives a restart", async () => {
    const kept = new Map<string, Measure>();
    const d = nullbeat(kept);
    expect(await keepLoudness({ id: "abc" }, at(await play(d), -7.77, 0.9648), d)).toEqual({ ok: true, written: true });
    expect((await play(nullbeat(kept))).quality).toEqual({ estimated: true, loudness: -7.77, peak: 0.9648 });
  });

  it("a next track from a plugin copy with a stored measure plays at it after a restart", async () => {
    const kept = new Map<string, Measure>();
    const make = () => setup({
      tracks: [track({ id: "abc", songId: "s1" })], streamSources: ["nullbeat"], rows: [stored("s1", "nullbeat", "nb:1")],
      levels: kept, settings: { playOrder: ["nullbeat", "youtube"] },
      plugin: async (_s, id) => ({ ok: true, url: `https://nb/${id}`, quality: { codec: "flac", lossless: true, estimated: false } }) });
    const d = make();
    const first = await streamFor({ id: "abc" }, {}, d) as unknown as Answer;
    expect(first.copy.key).toBe("nullbeat:nb:1");
    expect(first.quality).toEqual({ codec: "flac", lossless: true, estimated: false });
    expect(await keepLoudness({ id: "abc" }, at(first, -7.77, 0.9648), d)).toEqual({ ok: true, written: true });
    const next = await streamFor({ id: "abc" }, { prefetch: true }, make()) as unknown as Answer;
    expect(next.copy.key).toBe("nullbeat:nb:1");
    expect(next.quality).toEqual({ codec: "flac", lossless: true, estimated: false, loudness: -7.77, peak: 0.9648 });
  });

  it("a partial play's estimate stands until a longer one or a whole measure", async () => {
    const d = nullbeat();
    const r = await play(d);
    expect(await keepLoudness({ id: "abc" }, at(r, -9, 0.5, 30), d)).toEqual({ ok: true, written: true });
    expect((await play(d)).quality).toEqual({ estimated: true, loudness: -9 });
    expect(await keepLoudness({ id: "abc" }, at(r, -10, 0.5, 20), d)).toEqual({ ok: true, written: false });
    expect(await keepLoudness({ id: "abc" }, at(r, -9.5, 0.6, 60), d)).toEqual({ ok: true, written: true });
    expect((await play(d)).quality).toEqual({ estimated: true, loudness: -9.5 });
    expect(await keepLoudness({ id: "abc" }, at(r, -8, 0.9), d)).toEqual({ ok: true, written: true });
    expect((await play(d)).quality).toEqual({ estimated: true, loudness: -8, peak: 0.9 });
    expect(await keepLoudness({ id: "abc" }, at(r, -6, 1, 120), d)).toEqual({ ok: true, written: false });
    expect(await keepLoudness({ id: "abc" }, { ...at(r, -6, 1), whole: false }, d)).toEqual({ ok: false, written: false });
  });
});

describe("copiesFor", () => {
  it("copiesFor lists copies ranked with names and the kept mark", async () => {
    const d = setup({
      tracks: [track({ id: "abc", songId: "s1", downloaded: true, ownFile: true }), track({ id: "sc:1", source: "soundcloud", songId: "s1" })],
      streamSources: ["soundcloud"], kept: { abc: "youtube:abc" }, probe: { abc: opus(133) },
    });
    const about = { title: "Song", artist: "Artist", duration: 200 };
    expect(await copiesFor({ id: "abc" }, d)).toEqual({ copies: [
      { key: "youtube:abc", kind: "stream", source: "youtube", name: "YouTube", ...about, quality: youtubeQuality(251), kept: true },
      { key: "downloaded:abc", kind: "file", source: "downloaded", name: "Downloaded", ...about, quality: opus(133), kept: false },
      { key: "soundcloud:sc:1", kind: "stream", source: "soundcloud", name: "SoundCloud", ...about, kept: false },
    ], offered: [] });
    expect(d.youtube).not.toHaveBeenCalled();
    expect(d.plugin).not.toHaveBeenCalled();
  });

  it("each copy carries its own title, artist and length", async () => {
    const d = setup({
      tracks: [track({ id: "abc", songId: "s1", downloaded: true, title: "Song (Official Video)", artists: ["Artist", "Guest"],
                       duration: 214 }),
               track({ id: "sc:1", source: "soundcloud", songId: "s1", title: "song (lossless)", channel: "NullBeat", duration: 0 }),
               track({ id: "local-1", songId: "s1", downloaded: true, youtubeId: "dQw4w9WgXcQ", title: "Song", channel: "" })],
      streamSources: ["soundcloud", "bandcamp"],
      rows: [stored("s1", "bandcamp", "bc:2", { data: { title: "Song", artists: [], channel: "Label", duration: 213 } }),
             stored("s1", "soundcloud", "sc:7", { state: "offered", data: { title: "Song (Live)", artists: ["Artist"], duration: 240 } })],
    });
    const r = await copiesFor({ id: "abc" }, d);
    const about = (key: string) => {
      const c = r.copies.find((x) => x.key === key)!;
      return { title: c.title, artist: c.artist, duration: c.duration };
    };
    expect(about("downloaded:abc")).toEqual({ title: "Song (Official Video)", artist: "Artist, Guest", duration: 214 });
    expect(about("soundcloud:sc:1")).toEqual({ title: "song (lossless)", artist: "NullBeat", duration: undefined });
    expect(about("bandcamp:bc:2")).toEqual({ title: "Song", artist: "Label", duration: 213 });
    expect(about("downloaded:local-1")).toEqual({ title: "Song", artist: undefined, duration: 200 });
    expect(about("youtube:dQw4w9WgXcQ")).toEqual({ title: undefined, artist: undefined, duration: undefined });
    expect(r.offered).toEqual([{ key: "soundcloud:sc:7", source: "soundcloud", name: "SoundCloud", title: "Song (Live)",
                                 artist: "Artist", duration: 240 }]);
    const both = setup({ tracks: [track({ id: "local-1", songId: "s1", downloaded: true, youtubeId: "dQw4w9WgXcQ", title: "Song" }),
                                  track({ id: "dQw4w9WgXcQ", songId: "s1", title: "Song (Video)", channel: "Uploader", duration: 212 })] });
    const linked = (await copiesFor({ id: "local-1" }, both)).copies.find((c) => c.key === "youtube:dQw4w9WgXcQ")!;
    expect([linked.title, linked.artist, linked.duration]).toEqual(["Song (Video)", "Uploader", 212]);
    const row = await copiesFor({ id: "zzz", title: "Other", channel: "Uploader", duration: 99 }, setup());
    expect(row.copies).toEqual([expect.objectContaining({ key: "youtube:zzz", title: "Other", artist: "Uploader", duration: 99 })]);
  });
});

describe("a downloaded copy is one copy", () => {
  const song = (t: Partial<LibraryTrack> = {}) => ({
    tracks: [track({ id: "abc", songId: "s1", downloaded: true, ...t })],
    streamSources: ["soundcloud"], rows: [stored("s1", "soundcloud", "sc:9")],
  });

  it("a file stored from a SoundCloud copy lists one SoundCloud row, not two", async () => {
    const r = await copiesFor({ id: "abc" }, setup(song({ fileFrom: "soundcloud:sc:9" })));
    expect(r.copies.map((c) => [c.key, c.name])).toEqual([["downloaded:abc", "SoundCloud"], ["youtube:abc", "YouTube"]]);
  });

  it("a file stored from the track's own stream is that one copy", async () => {
    const own = await copiesFor({ id: "abc" }, setup(song({ fileFrom: "youtube:abc" })));
    expect(own.copies.map((c) => [c.key, c.name])).toEqual([["downloaded:abc", "YouTube"], ["soundcloud:sc:9", "SoundCloud"]]);
    const old = await copiesFor({ id: "abc" }, setup(song()));
    expect(old.copies.map((c) => c.key)).toEqual(["downloaded:abc", "soundcloud:sc:9"]);
  });

  it("an import and a file the user put in place stay copies of their own", async () => {
    const own = await copiesFor({ id: "abc" }, setup(song({ ownFile: true, fileFrom: "youtube:abc" })));
    expect(own.copies.map((c) => [c.key, c.name])).toEqual([["downloaded:abc", "Downloaded"], ["youtube:abc", "YouTube"],
                                                            ["soundcloud:sc:9", "SoundCloud"]]);
    const local = await copiesFor({ id: "local-1" }, setup({ tracks: [track({ id: "local-1", downloaded: true, youtubeId: "dQw4w9WgXcQ" })] }));
    expect(local.copies.map((c) => c.key)).toEqual(["downloaded:local-1", "youtube:dQw4w9WgXcQ"]);
  });

  it("the file plays where the Order puts Downloaded, its stream where it puts the source; the answer names its source", async () => {
    const d = setup(song({ fileFrom: "soundcloud:sc:9" }));
    expect(((await streamFor({ id: "abc" }, {}, d)) as any).copy).toMatchObject({ key: "downloaded:abc", name: "SoundCloud" });
    const first = setup({ ...song({ fileFrom: "soundcloud:sc:9" }), settings: { playOrder: ["soundcloud", "youtube", "downloaded"] } });
    expect(((await streamFor({ id: "abc" }, {}, first)) as any).copy).toMatchObject({ key: "soundcloud:sc:9" });
    const auto = setup({ ...song({ fileFrom: "youtube:abc", fileQuality: opus(70) }), settings: { playFrom: "auto" } });
    expect(((await streamFor({ id: "abc" }, {}, auto)) as any).copy).toMatchObject({ key: "youtube:abc" });
  });

  it("a copy kept before it was downloaded stays kept as the file", async () => {
    const d = setup({ ...song({ fileFrom: "soundcloud:sc:9" }), kept: { abc: "soundcloud:sc:9" }, settings: { playOrder: ["youtube"] } });
    const r = await copiesFor({ id: "abc" }, d);
    expect(r.copies.map((c) => [c.key, c.kept])).toEqual([["downloaded:abc", true], ["youtube:abc", false]]);
  });
});

describe("downloading a chosen copy", () => {
  const dl = (o: Setup) => ({ ...setup(o), downloads: (s: string) => s === "youtube" || s === "soundcloud" });
  const song = {
    tracks: [track({ id: "abc", songId: "s1", downloaded: true }), track({ id: "def", songId: "s1" })],
    streamSources: ["soundcloud", "bandcamp"],
    rows: [stored("s1", "soundcloud", "sc:9"), stored("s1", "bandcamp", "bc:2")],
  };

  it("song/copies marks the streams a download can store from, and Best is the first of them melo would play", async () => {
    const r = await copiesFor({ id: "abc" }, dl(song));
    expect(Object.fromEntries(r.copies.map((c) => [c.key, c.download]))).toEqual({
      "downloaded:abc": true, "youtube:def": true, "soundcloud:sc:9": true, "bandcamp:bc:2": undefined });
    expect(r.best).toBe("downloaded:abc");
    expect(bestDownload({ id: "abc" }, dl(song))?.key).toBe("youtube:abc");
    const order = dl({ ...song, settings: { playOrder: ["soundcloud", "youtube"] } });
    expect((await copiesFor({ id: "abc" }, order)).best).toBe("soundcloud:sc:9");
    expect(bestDownload({ id: "abc" }, order)).toMatchObject({ key: "soundcloud:sc:9", source: "soundcloud", id: "sc:9" });
    expect(downloadFrom({ id: "abc" }, "best", order)?.key).toBe("soundcloud:sc:9");
    const kept = dl({ ...song, kept: { abc: "youtube:def" } });
    expect((await copiesFor({ id: "abc" }, kept)).best).toBe("youtube:def");
    expect(bestDownload({ id: "abc" }, kept)?.key).toBe("youtube:def");
    const bc = dl({ ...song, settings: { playOrder: ["bandcamp", "soundcloud"] } });
    expect(bestDownload({ id: "abc" }, bc)?.key).toBe("soundcloud:sc:9");
    expect(downloadCopies({ id: "abc" }, bc).map((c) => c.key)).toEqual(["soundcloud:sc:9", "youtube:abc", "youtube:def"]);
    const auto = dl({ ...song, settings: { playFrom: "auto" },
                      rows: [stored("s1", "soundcloud", "sc:9"), stored("s1", "bandcamp", "bc:2")],
                      declared: { soundcloud: { typical: { codec: "flac", lossless: true, sampleRate: 44100, estimated: true }, streams: [] } } });
    expect((await copiesFor({ id: "abc" }, auto)).best).toBe("soundcloud:sc:9");
    expect(bestDownload({ id: "abc" }, auto)?.key).toBe("soundcloud:sc:9");
  });

  it("downloadFrom takes one of the song's streams by key, a downloaded file as its stream, and refuses an import, another song's copy or an unknown key", () => {
    const d = dl(song);
    expect(downloadFrom({ id: "abc" }, "soundcloud:sc:9", d)).toMatchObject({ key: "soundcloud:sc:9", source: "soundcloud", id: "sc:9" });
    expect(downloadFrom({ id: "abc" }, "youtube:def", d)).toMatchObject({ source: "youtube", id: "def" });
    expect(downloadFrom({ id: "abc" }, "downloaded:abc", d)).toMatchObject({ key: "youtube:abc" });
    expect(downloadFrom({ id: "abc" }, "youtube:abc", d)).toMatchObject({ key: "youtube:abc" });
    const local = dl({ tracks: [track({ id: "local-1", songId: "s1", downloaded: true }), track({ id: "def", songId: "s1" })] });
    expect(downloadFrom({ id: "def" }, "downloaded:local-1", local)).toBeUndefined();
    expect(downloadFrom({ id: "abc" }, "youtube:zzz", d)).toBeUndefined();
    expect(downloadFrom({ id: "abc" }, 7, d)).toBeUndefined();
    const off = dl({ ...song, merge: false });
    expect(downloadFrom({ id: "abc" }, "soundcloud:sc:9", off)).toBeUndefined();
    expect(downloadFrom({ id: "abc" }, "youtube:abc", off)).toMatchObject({ key: "youtube:abc" });
  });
});

describe("songLinks", () => {
  const YT = "dQw4w9WgXcQ";
  const page = "https://soundcloud.com/a/song";
  const songs = () => setup({
    tracks: [track({ id: YT, songId: "s1", downloaded: true }),
             track({ id: "bc:2", source: "bandcamp", songId: "s1", pageUrl: "https://bandcamp.com/track/b" })],
    streamSources: ["bandcamp", "soundcloud"], settings: { playOrder: ["soundcloud", "bandcamp"] },
    rows: [stored("s1", "soundcloud", "sc:9", { data: { title: "Song", artists: ["Artist"], duration: 201, pageUrl: page } })],
  });
  const yt = { key: `youtube:${YT}`, source: "youtube", name: "YouTube", url: `https://www.youtube.com/watch?v=${YT}`, kind: "stream" };
  const sc = { key: "soundcloud:sc:9", source: "soundcloud", name: "SoundCloud", url: page, kind: "stream" };
  const bc = { key: "bandcamp:bc:2", source: "bandcamp", name: "Bandcamp", url: "https://bandcamp.com/track/b", kind: "stream" };

  it("lists the YouTube copy's watch page and each stream copy's own page, the track's source first, then the Order", () => {
    expect(songLinks({ id: YT }, songs())).toEqual([yt, sc, bc]);
    expect(songLinks({ id: "bc:2", source: "bandcamp" }, songs())).toEqual([bc, sc, yt]);
    const late = setup({ tracks: [track({ id: YT, songId: "s1" }), track({ id: "nd:1", source: "navidrome", songId: "s1", pageUrl: "https://nd.home/1" })],
                         streamSources: ["navidrome"] });
    expect(songLinks({ id: YT }, late).map((l) => l.source)).toEqual(["youtube", "navidrome"]);
  });

  it("leaves out a private link's page, a page that is not https and files", () => {
    const d = setup({
      tracks: [track({ id: YT, songId: "s1", downloaded: true }),
               track({ id: "tidal:1", source: "tidal", songId: "s1", pageUrl: "http://tidal.com/browse/track/1" }),
               track({ id: "sc:2", source: "soundcloud", songId: "s1", pageUrl: "https://soundcloud.com/a/own-private", privateLink: true }),
               track({ id: "sc:3", source: "soundcloud", songId: "s1", pageUrl: "https://soundcloud.com/a/own" }),
               track({ id: "local-7", songId: "s1", downloaded: true, youtubeId: YT })],
      streamSources: ["tidal", "soundcloud"],
      rows: [stored("s1", "soundcloud", "sc:9", { data: { title: "Song", artists: ["Artist"], duration: 201, pageUrl: page, privateLink: true } })],
    });
    expect(songLinks({ id: YT }, d)).toEqual([yt, { key: "soundcloud:sc:3", source: "soundcloud", name: "SoundCloud", url: "https://soundcloud.com/a/own", kind: "stream" }]);
    expect(songLinks({ id: "local-7" }, setup({ tracks: [track({ id: "local-7", songId: "s1", downloaded: true })] }))).toEqual([]);
  });

  it("lists only the track's own copies under Merge Off", () => {
    const d = setup({ merge: false, tracks: [track({ id: YT, songId: "s1" }), track({ id: "bc:2", source: "bandcamp", songId: "s1", pageUrl: "https://bandcamp.com/track/b" })],
                      streamSources: ["bandcamp"],
                      rows: [stored("s1", "soundcloud", "sc:9", { data: { title: "Song", artists: ["Artist"], duration: 201, pageUrl: page } })] });
    expect(songLinks({ id: YT }, d)).toEqual([yt]);
    expect(songLinks({ id: "bc:2", source: "bandcamp" }, d)).toEqual([bc]);
    expect(songLinks({ id: "bc:3", source: "bandcamp" }, d)).toEqual([]);
  });

  it("gives a source's id filed as YouTube no watch page", () => {
    for (const id of ["sc:2457299583", "nb:abc", "myplugin:track/1", "local-7"]) {
      const d = setup({ tracks: [track({ id, songId: "s1" })], rows: [stored("s1", "youtube", "nb:12345678901")] });
      expect(JSON.stringify(songLinks({ id }, d))).not.toMatch(/youtube\.com|youtu\.be/);
    }
  });

  it("refuses a nocopy row", () => {
    expect(() => songLinks({ id: "nocopy:0123456789abcdef", title: "Gone" }, setup())).toThrow(expect.objectContaining({ code: -32000 }));
  });
});

describe("keepCopy", () => {
  it("keeps one of the song's copies, clears on an empty key, refuses anything else", () => {
    const d = setup({ tracks: [track({ id: "abc", downloaded: true })] });
    const setKept = vi.fn(() => true);
    const deps = { lib: d.lib, setKept };
    expect(keepCopy({ id: "abc" }, "youtube:abc", deps)).toEqual({ ok: true });
    expect(keepCopy({ id: "abc" }, "", deps)).toEqual({ ok: true });
    expect(setKept.mock.calls).toEqual([["abc", "youtube:abc"], ["abc", null]]);
    expect(keepCopy({ id: "abc" }, "soundcloud:x", deps)).toEqual({ ok: false });
    expect(keepCopy({ id: "abc" }, 7, deps)).toEqual({ ok: false });
    expect(setKept).toHaveBeenCalledTimes(2);
  });
});

describe("QualityMemo", () => {
  it("holds the last 500 copies", () => {
    const m = new QualityMemo();
    const copy = (i: number) => ({ key: `youtube:v${i}`, source: "youtube" }) as Copy;
    for (let i = 0; i <= 500; i++) m.remember(copy(i), opus(i + 1));
    expect(m.streamQuality("youtube:v0", "youtube")).toBeUndefined();
    expect(m.streamQuality("youtube:v1", "youtube")).toEqual(opus(2));
    expect(m.streamQuality("youtube:v500", "youtube")).toEqual(opus(501));
    expect(m.streamQuality("youtube:other", "youtube")).toBeUndefined();
  });
});

describe("QualityMemo for a copy not resolved yet", () => {
  it("takes its source's last figures but not that song's levels", () => {
    const m = new QualityMemo();
    m.remember({ key: "soundcloud:sc:1", source: "soundcloud" } as Copy,
      { codec: "aac", bitrate: 160, sampleRate: 44100, channels: 2, bitDepth: 16, estimated: false,
        loudness: -9, peak: 0.98, albumLoudness: -10, albumPeak: 1 });
    expect(m.streamQuality("soundcloud:sc:2", "soundcloud"))
      .toEqual({ codec: "aac", bitrate: 160, sampleRate: 44100, channels: 2, bitDepth: 16, estimated: true, guess: true });
    expect(m.streamQuality("soundcloud:sc:1", "soundcloud")).toMatchObject({ loudness: -9, peak: 0.98 });
  });
});

describe("songTrackOf", () => {
  it("takes a track as Qt sends it", () => {
    expect(songTrackOf({ id: "abc", source: "", title: "T", youtubeId: 5, extra: 1 })).toEqual({ id: "abc", title: "T" });
    expect(songTrackOf({ id: "local-1", youtubeId: "xyz" })).toEqual({ id: "local-1", youtubeId: "xyz" });
    expect(songTrackOf({ id: "sc:1", source: "soundcloud", pageUrl: "https://soundcloud.com/a/b", privateLink: true }))
      .toEqual({ id: "sc:1", source: "soundcloud", pageUrl: "https://soundcloud.com/a/b", privateLink: true });
    expect(songTrackOf({ id: "sc:1", privateLink: false })).toEqual({ id: "sc:1" });
    expect(songTrackOf({ id: "" })).toBeNull();
    expect(songTrackOf(null)).toBeNull();
  });
  it("takes the playing track as the bar sends it", () => {
    expect(songTrackOf({ id: "H7PR6K7xff0", title: "T", channel: "C", duration: 175, thumbnail: "", source: "",
                         pageUrl: "", youtubeId: "", channelId: "UC1", artists: ["A"], artistIds: ["UC1"], songId: "",
                         songSources: [], songVideoId: "", playable: true }))
      .toEqual({ id: "H7PR6K7xff0", title: "T", channel: "C", duration: 175, artists: ["A"] });
  });
});

describe("a nocopy row", () => {
  it("is refused by song/stream, song/copies and song/keep; a real id is unaffected", async () => {
    const d = setup();
    const row = { id: "nocopy:0123456789abcdef", title: "Gone" };
    await expect(streamFor(row, {}, d)).rejects.toMatchObject({ code: -32000, message: "Gone has no copy to play" });
    await expect(copiesFor(row, d)).rejects.toMatchObject({ code: -32000, message: "Gone has no copy to play" });
    const setKept = vi.fn(() => true);
    expect(() => keepCopy(row, "", { lib: d.lib, setKept })).toThrow(expect.objectContaining({ code: -32000 }));
    expect(setKept).not.toHaveBeenCalled();
    expect(d.youtube).not.toHaveBeenCalled();

    await expect(streamFor({ id: "dQw4w9WgXcQ" }, {}, d)).resolves.toMatchObject({ url: "https://yt/dQw4w9WgXcQ" });
    expect((await copiesFor({ id: "dQw4w9WgXcQ" }, d)).copies.length).toBe(1);
    expect(keepCopy({ id: "dQw4w9WgXcQ" }, "", { lib: d.lib, setKept })).toEqual({ ok: true });
  });
});

describe("fast start", () => {
  afterEach(() => { vi.useRealTimers(); });
  const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
  const nbFirst = { settings: { playOrder: ["nullbeat", "youtube"] }, streamSources: ["nullbeat"],
                    rows: [stored("song:abc", "nullbeat", "nb:1")] };

  it("a click plays YouTube at once while the better copy resolves, and names that copy", async () => {
    vi.useFakeTimers();
    const d = { ...setup({ ...nbFirst, youtube: () => after(2000, ytAnswer("abc")),
                           plugin: () => after(10_000, { ok: true, url: "https://nullbeat/nb:1" }) }), held: new UpgradeHold() };
    const r = watch(streamFor(row, { fast: true }, d));
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.value).toMatchObject({ ok: true, copy: { key: "youtube:abc" }, upgrade: "nullbeat:nb:1", more: true });
    expect(d.plugin).toHaveBeenCalledTimes(1);
    const s = watch(streamFor(row, { pick: "nullbeat:nb:1", from: "youtube:abc" }, d));
    await vi.advanceTimersByTimeAsync(8000);
    expect(s.value).toMatchObject({ ok: true, copy: { key: "nullbeat:nb:1" }, url: "https://nullbeat/nb:1" });
    expect(d.plugin).toHaveBeenCalledTimes(1);
  });

  it("a better copy that answers first plays without an upgrade", async () => {
    vi.useFakeTimers();
    const d = { ...setup({ ...nbFirst, youtube: () => after(2000, ytAnswer("abc")),
                           plugin: () => after(500, { ok: true, url: "https://nullbeat/nb:1" }) }), held: new UpgradeHold() };
    const r = watch(streamFor(row, { fast: true }, d));
    await vi.advanceTimersByTimeAsync(500);
    expect(r.value).toMatchObject({ ok: true, copy: { key: "nullbeat:nb:1" } });
    expect(r.value).not.toHaveProperty("upgrade");
  });

  it("the better copy failing first plays the quick one with no upgrade", async () => {
    vi.useFakeTimers();
    const d = { ...setup({ ...nbFirst, youtube: () => after(2000, ytAnswer("abc")),
                           plugin: () => after(100, { ok: false, error: "TorBox slots occupied" }) }), held: new UpgradeHold() };
    const r = watch(streamFor(row, { fast: true }, d));
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.value).toMatchObject({ ok: true, copy: { key: "youtube:abc" }, tried: ["nullbeat:nb:1"] });
    expect(r.value).not.toHaveProperty("upgrade");
  });

  it("a prefetch, a pick and a play without fast wait for the best copy", async () => {
    vi.useFakeTimers();
    const d = { ...setup({ ...nbFirst, youtube: () => after(2000, ytAnswer("abc")),
                           plugin: () => after(10_000, { ok: true, url: "https://nullbeat/nb:1" }) }), held: new UpgradeHold() };
    for (const o of [{ prefetch: true, fast: true }, { pick: "nullbeat:nb:1", fast: true }, {}]) {
      const r = watch(streamFor(row, o, d));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(r.value).toMatchObject({ copy: { key: "nullbeat:nb:1" } });
      expect(r.value).not.toHaveProperty("upgrade");
    }
  });

  it("a file or a top copy that starts fast is played directly", async () => {
    vi.useFakeTimers();
    const d = { ...setup({ tracks: [track({ id: "abc", downloaded: true })], streamSources: ["nullbeat"],
                           settings: { playOrder: ["downloaded", "nullbeat", "youtube"] } }), held: new UpgradeHold() };
    const r = watch(streamFor({ id: "abc" }, { fast: true }, d));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toMatchObject({ copy: { key: "downloaded:abc" } });
    expect(r.value).not.toHaveProperty("upgrade");
    expect(d.youtube).not.toHaveBeenCalled();
  });

  it("a held resolve no switch takes is dropped after its hold", async () => {
    vi.useFakeTimers();
    const hold = new UpgradeHold();
    hold.hold("nullbeat:nb:1", Promise.resolve({ ok: true, url: "u" }));
    await vi.advanceTimersByTimeAsync(UPGRADE_HOLD_MS + 1);
    expect(hold.take("nullbeat:nb:1")).toBeUndefined();
    hold.hold("nullbeat:nb:1", Promise.resolve({ ok: true, url: "u" }));
    expect(hold.take("nullbeat:nb:1")).toBeDefined();
    expect(hold.take("nullbeat:nb:1")).toBeUndefined();
  });
});

describe("a copy joined by its words alone that would play first", () => {
  afterEach(() => { vi.useRealTimers(); });
  const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
  const guessFirst = { settings: { playOrder: ["nullbeat", "youtube"] }, streamSources: ["nullbeat"],
                       rows: [stored("song:abc", "nullbeat", "nb:1", { link: likely })] };

  it("is heard first while the sure copy plays, then follows as the better copy", async () => {
    let heard!: (ok: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>((ok) => { heard = ok; }));
    const d = { ...setup(guessFirst), held: new UpgradeHold(), confirm };
    const r = await streamFor(row, {}, d);
    expect(r).toMatchObject({ ok: true, copy: { key: "youtube:abc" }, upgrade: "nullbeat:nb:1" });
    expect(confirm).toHaveBeenCalledWith("song:abc", "nullbeat:nb:1");
    expect(d.plugin).not.toHaveBeenCalled();
    const s = watch(streamFor(row, { pick: "nullbeat:nb:1", from: "youtube:abc" }, d));
    await after(0, 0);
    expect(s.done).toBe(false);
    heard(true);
    await vi.waitFor(() => expect(s.value).toMatchObject({ ok: true, copy: { key: "nullbeat:nb:1" } }));
  });

  it("stays behind when its sound is not the song's", async () => {
    const d = { ...setup(guessFirst), held: new UpgradeHold(), confirm: vi.fn(async () => false) };
    expect(await streamFor(row, {}, d)).toMatchObject({ copy: { key: "youtube:abc" }, upgrade: "nullbeat:nb:1" });
    await expect(streamFor(row, { pick: "nullbeat:nb:1", from: "youtube:abc" }, d)).rejects.toThrow();
    expect(d.plugin).not.toHaveBeenCalled();
  });

  it("is not heard when it would play after the sure copy, nor for a pick", async () => {
    const confirm = vi.fn(async () => true);
    const d = { ...setup({ ...guessFirst, settings: { playOrder: ["youtube", "nullbeat"] } }), held: new UpgradeHold(), confirm };
    expect(await streamFor(row, {}, d)).not.toHaveProperty("upgrade");
    expect(confirm).not.toHaveBeenCalled();
    const e = { ...setup(guessFirst), held: new UpgradeHold(), confirm };
    expect(await streamFor(row, { pick: "youtube:abc" }, e)).not.toHaveProperty("upgrade");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("is heard from a prefetch and follows the prefetched play once confirmed", async () => {
    let heard!: (ok: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>((ok) => { heard = ok; }));
    const d = { ...setup(guessFirst), held: new UpgradeHold(), confirm };
    expect(await streamFor(row, { prefetch: true }, d)).toMatchObject({ copy: { key: "youtube:abc" }, upgrade: "nullbeat:nb:1" });
    expect(d.plugin).not.toHaveBeenCalled();
    const s = watch(streamFor(row, { pick: "nullbeat:nb:1", from: "youtube:abc", upgrade: true }, d));
    await after(0, 0);
    expect(s.done).toBe(false);
    heard(true);
    await vi.waitFor(() => expect(s.value).toMatchObject({ ok: true, copy: { key: "nullbeat:nb:1" } }));
  });

  it("stays behind a prefetched play when its sound is not the song's", async () => {
    const d = { ...setup(guessFirst), held: new UpgradeHold(), confirm: vi.fn(async () => false) };
    expect(await streamFor(row, { prefetch: true }, d)).toMatchObject({ upgrade: "nullbeat:nb:1" });
    await expect(streamFor(row, { pick: "nullbeat:nb:1", from: "youtube:abc", upgrade: true }, d)).rejects.toThrow();
    expect(d.plugin).not.toHaveBeenCalled();
    expect(await streamFor(row, { pick: "nullbeat:nb:1", from: "youtube:abc" }, d)).toMatchObject({ copy: { key: "nullbeat:nb:1" } });
  });
});

describe("playing from matched copies", () => {
  afterEach(() => { vi.useRealTimers(); });
  const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
  const scFirst = { settings: { playOrder: ["soundcloud", "youtube"] }, streamSources: ["soundcloud"] };

  const ageCheck = fail(-32043, "This video is age-restricted. Sign in to YouTube.");
  it("an age-restricted YouTube copy has the song looked for on the other sources, and plays one found", async () => {
    const rows: StoredCopy[] = [];
    const d = setup({ streamSources: ["soundcloud"], rows, youtube: ageCheck,
                      match: async (_s, m) => { if (m.sources.length) rows.push(stored("song:abc", "soundcloud", "sc:9")); } });
    expect(await streamFor(row, {}, d)).toMatchObject({ ok: true, copy: { key: "soundcloud:sc:9" }, tried: ["youtube:abc"] });
    expect(d.match.mock.calls.at(-1)).toEqual(["song:abc", { priority: "play", sources: ["soundcloud"], budgetMs: AGE_MATCH_MS }]);
  });

  it("an age-restricted copy with nothing found elsewhere keeps the age error", async () => {
    const d = setup({ streamSources: ["soundcloud"], youtube: ageCheck });
    await expect(streamFor(row, {}, d)).rejects.toMatchObject({ code: -32043 });
    const other = setup({ streamSources: ["soundcloud"], youtube: fail(-32040, "Sign in to confirm you're not a bot") });
    await expect(streamFor(row, {}, other)).rejects.toMatchObject({ code: -32040 });
    expect(other.match.mock.calls.every(([, m]) => m.sources.length === 0)).toBe(true);
  });

  it("a click on a YouTube row plays SoundCloud when it ranks higher", async () => {
    vi.useFakeTimers();
    const rows: StoredCopy[] = [];
    const d = setup({ ...scFirst, rows, youtube: () => after(500, ytAnswer("abc")),
                      match: async () => { await after(300, 0); rows.push(stored("song:abc", "soundcloud", "sc:9")); } });
    const r = watch(streamFor(row, {}, d));
    await vi.advanceTimersByTimeAsync(300);
    expect(r.done).toBe(true);
    expect(r.value).toMatchObject({ ok: true, url: "https://soundcloud/sc:9", copy: { key: "soundcloud:sc:9", name: "SoundCloud" },
                                    more: true, tried: [] });
    expect(d.match.mock.calls).toEqual([["song:abc", { priority: "play", sources: ["soundcloud"], budgetMs: 2000 }]]);
    expect(d.identity.played).toHaveBeenCalledWith({ source: "youtube", copy: { source: "youtube", id: "abc", media: "both" },
                                                     side: { title: "Song", artists: ["Artist"], duration: 200, keys: [] } },
                                                   expect.any(Function));
    expect(d.youtube).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
  });

  it("a hanging matcher holds the play at most 2 s", async () => {
    vi.useFakeTimers();
    const d = setup({ ...scFirst, match: () => new Promise<void>(() => {}) });
    const r = watch(streamFor(row, {}, d));
    await vi.advanceTimersByTimeAsync(1999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.value).toMatchObject({ copy: { key: "youtube:abc" }, more: false });
    expect(d.youtube).toHaveBeenCalledTimes(1);
  });

  it("a matcher that cannot outrank is not waited for", async () => {
    vi.useFakeTimers();
    const d = setup({ settings: { playOrder: ["youtube", "soundcloud"] }, streamSources: ["soundcloud"],
                      match: () => new Promise<void>(() => {}) });
    const r = watch(streamFor(row, {}, d));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toMatchObject({ copy: { key: "youtube:abc" } });
    expect(d.match.mock.calls).toEqual([["song:abc", { priority: "play", sources: [], budgetMs: 2000 }]]);
  });

  it("the sources asked are those that could outrank the top copy", async () => {
    const opusAt = (bitrate: number) => ({ ok: true, url: "u", quality: opus(bitrate) });
    const lib2 = [track({ id: "abc", songId: "s1" }), track({ id: "bc:1", source: "bandcamp", songId: "s1" })];
    const d = setup({ tracks: lib2, settings: { playOrder: ["bandcamp", "soundcloud", "youtube"] }, streamSources: ["soundcloud", "bandcamp"] });
    await streamFor({ id: "abc" }, { exclude: ["bandcamp:bc:1"] }, d);
    expect(d.match.mock.lastCall![1].sources).toEqual(["soundcloud"]);
    await streamFor({ id: "abc" }, { pick: "youtube:abc" }, d);
    expect(d.match.mock.lastCall![1].sources).toEqual([]);
    const auto = setup({ settings: { playFrom: "auto" }, streamSources: ["soundcloud", "bandcamp"],
                         plugin: async (source) => opusAt(source === "soundcloud" ? 256 : 32) });
    await streamFor({ id: "sc:1", source: "soundcloud" }, {}, auto);
    await streamFor({ id: "bc:1", source: "bandcamp" }, {}, auto);
    await streamFor({ id: "abc" }, {}, auto);
    expect(auto.match.mock.lastCall![1].sources).toEqual(["soundcloud"]);
    const fresh = setup({ settings: { playFrom: "auto" }, streamSources: ["soundcloud"] });
    await streamFor({ id: "abc" }, {}, fresh);
    expect(fresh.match.mock.lastCall![1].sources).toEqual([]);
  });

  it("an unplayed source declaring a lossless stream is asked under Auto", async () => {
    const flac: Quality = { codec: "flac", lossless: true, sampleRate: 44100, estimated: true };
    const mp3: Quality = { codec: "mp3", bitrate: 96, estimated: true };
    const aac: Quality = { codec: "aac", bitrate: 96, estimated: true };
    const d = setup({ settings: { playFrom: "auto" }, streamSources: ["subsonic", "soundcloud"],
                      declared: { subsonic: { typical: mp3, streams: [mp3, flac] }, soundcloud: { typical: aac, streams: [aac] } } });
    await streamFor(row, {}, d);
    expect(d.match.mock.lastCall![1].sources).toEqual(["subsonic"]);
  });

  it("a source that gave a lossy stream is still asked for its declared lossless one", async () => {
    const flac: Quality = { codec: "flac", lossless: true, sampleRate: 44100, estimated: true };
    const d = setup({ tracks: [track({ id: "ss:1", source: "subsonic" })], settings: { playFrom: "auto" }, streamSources: ["subsonic"],
                      declared: { subsonic: { typical: flac, streams: [flac] } },
                      plugin: async (_s, id) => ({ ok: true, url: `https://ss/${id}`, quality: { codec: "mp3", bitrate: 128, estimated: false } }) });
    await streamFor({ id: "ss:1", source: "subsonic" }, {}, d);
    await streamFor(row, {}, d);
    expect(d.match.mock.lastCall![1].sources).toEqual(["subsonic"]);
  });

  it("SoundCloud's declared AAC 160 outranks a YouTube top copy; a typical alone counts too", async () => {
    const aac: Quality = { codec: "aac", bitrate: 160, estimated: true };
    const d = setup({ settings: { playFrom: "auto" }, streamSources: ["soundcloud", "bandcamp"],
                      declared: { soundcloud: { typical: aac, streams: [aac, { codec: "opus", bitrate: 64, estimated: true }] },
                                  bandcamp: { typical: { codec: "mp3", bitrate: 320, estimated: true }, streams: [] } } });
    await streamFor(row, {}, d);
    expect(d.match.mock.lastCall![1].sources).toEqual(["soundcloud", "bandcamp"]);
  });

  it("a user's Lossless makes Auto ask that source", async () => {
    const aac: Quality = { codec: "aac", bitrate: 64, estimated: true };
    const declared = { soundcloud: { typical: aac, streams: [aac] } };
    const plain = setup({ settings: { playFrom: "auto" }, streamSources: ["soundcloud"], declared });
    await streamFor(row, {}, plain);
    expect(plain.match.mock.lastCall![1].sources).toEqual([]);
    const lossless = setup({ settings: { playFrom: "auto" }, streamSources: ["soundcloud"], declared, user: { soundcloud: { lossless: true } } });
    await streamFor(row, {}, lossless);
    expect(lossless.match.mock.lastCall![1].sources).toEqual(["soundcloud"]);
    const bare = setup({ settings: { playFrom: "auto" }, streamSources: ["soundcloud"], user: { soundcloud: { lossless: true } } });
    await streamFor(row, {}, bare);
    expect(bare.match.mock.lastCall![1].sources).toEqual(["soundcloud"]);
  });

  it("a user's 44.1 kHz 16-bit lowers a source that declared 96/24; a copy's own quality still wins", async () => {
    const hires: Quality = { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: true };
    const file: Quality = { codec: "flac", sampleRate: 48000, estimated: false };
    const tracks = [track({ id: "abc", songId: "s1", downloaded: true, ownFile: true, fileQuality: file }),
                    track({ id: "ss:2", source: "subsonic", songId: "s1" })];
    const o = { tracks, settings: { playFrom: "auto" as const }, streamSources: ["subsonic"], declared: { subsonic: { typical: hires, streams: [hires] } } };
    const declared = setup(o);
    expect((await copiesFor({ id: "abc" }, declared)).copies.map((c) => c.key)).toEqual(["subsonic:ss:2", "downloaded:abc", "youtube:abc"]);
    const cd = { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 16, estimated: true };
    const user = setup({ ...o, user: { subsonic: { sampleRate: 44100, bitDepth: 16 } } });
    const ranked = (await copiesFor({ id: "abc" }, user)).copies;
    expect(ranked.map((c) => [c.key, c.quality])).toEqual([["downloaded:abc", file], ["subsonic:ss:2", cd], ["youtube:abc", youtubeQuality(251)]]);
    const own = setup({ ...o, tracks: [track({ id: "abc", downloaded: true, fileQuality: file })] });
    await streamFor({ id: "abc" }, {}, own);
    expect(own.match.mock.lastCall![1].sources).toEqual(["subsonic"]);
    const lowered = setup({ ...o, tracks: [track({ id: "abc", downloaded: true, fileQuality: file })], user: { subsonic: { sampleRate: 44100, bitDepth: 16 } } });
    await streamFor({ id: "abc" }, {}, lowered);
    expect(lowered.match.mock.lastCall![1].sources).toEqual([]);
    user.plugin.mockImplementation(async () => ({ ok: true, url: "https://ss/2", quality: { ...hires, estimated: false } }));
    await streamFor({ id: "ss:2", source: "subsonic" }, { pick: "subsonic:ss:2" }, user);
    expect((await copiesFor({ id: "abc" }, user)).copies[0]).toMatchObject({ key: "subsonic:ss:2", quality: { ...hires, estimated: false } });
  });

  it("a user's quality takes only figures a stream could have", () => {
    const aac: Quality = { codec: "aac", bitrate: 160, estimated: true };
    expect(userSourceQuality({ lossless: true }, aac)).toEqual({ codec: "aac", bitrate: 160, lossless: true, estimated: true });
    expect(userSourceQuality({ sampleRate: 48000, bitDepth: 24 }, undefined)).toEqual({ sampleRate: 48000, bitDepth: 24, estimated: true });
    expect(userSourceQuality({ lossless: false }, { codec: "flac", estimated: true }))
      .toEqual({ codec: "flac", lossless: false, lossyBest: true, estimated: true });
    expect(userSourceQuality({ lossless: false }, aac)).toEqual({ ...aac, lossless: false });
    expect(userSourceQuality({ sampleRate: 1e9, bitDepth: 7, lossless: "yes" }, aac)).toBeUndefined();
    expect(userSourceQuality(undefined, aac)).toBeUndefined();
    expect(userSourceQuality("flac", aac)).toBeUndefined();
  });

  it("a user's pick applies to each declared stream: a lossless one is still asked for", async () => {
    const mp3: Quality = { codec: "mp3", bitrate: 96, estimated: true };
    const flac: Quality = { codec: "flac", lossless: true, estimated: true };
    const d = setup({ tracks: [track({ id: "abc", songId: "s1" }), track({ id: "ss:2", source: "subsonic", songId: "s1" })],
                      settings: { playFrom: "auto" }, streamSources: ["subsonic"],
                      declared: { subsonic: { typical: mp3, streams: [mp3, flac] } }, user: { subsonic: { sampleRate: 48000 } } });
    const bare = setup({ settings: { playFrom: "auto" }, streamSources: ["subsonic"],
                         declared: { subsonic: { typical: mp3, streams: [mp3, flac] } }, user: { subsonic: { sampleRate: 48000 } } });
    await streamFor(row, {}, bare);
    expect(bare.match.mock.lastCall![1].sources).toEqual(["subsonic"]);
    expect((await copiesFor({ id: "abc" }, d)).copies.map((c) => [c.key, c.quality]))
      .toEqual([["youtube:abc", youtubeQuality(251)], ["subsonic:ss:2", { ...mp3, sampleRate: 48000 }]]);
  });

  it("a user's Lossless Off ranks a source as lossy 320 kbps", async () => {
    const flac: Quality = { codec: "flac", lossless: true, estimated: true };
    const o = { settings: { playFrom: "auto" as const }, streamSources: ["subsonic"], declared: { subsonic: { typical: flac, streams: [flac] } },
                user: { subsonic: { lossless: false } } };
    const yt = setup(o);
    await streamFor(row, {}, yt);
    expect(yt.match.mock.lastCall![1].sources).toEqual(["subsonic"]);
    const file = setup({ ...o, tracks: [track({ id: "abc", downloaded: true, fileQuality: { codec: "flac", sampleRate: 44100, estimated: false } })] });
    await streamFor({ id: "abc" }, {}, file);
    expect(file.match.mock.lastCall![1].sources).toEqual([]);
  });

  it("the user's pick is read from ui.sourceQuality.<plugin id>, for every source of that plugin", () => {
    const ui: Record<string, unknown> = { "sourceQuality.soundcloud": { lossless: true }, "sourceQuality.sc-alt": { lossless: false } };
    const users = userQualities({ ui: () => ui, pluginOf: (s) => ({ "sc-alt": "soundcloud", soundcloud: "soundcloud" } as Record<string, string>)[s] ?? "",
                                  declared: () => undefined, learned: () => undefined });
    expect(users.user("sc-alt")).toEqual({ lossless: true, estimated: true });
    expect(users.user("soundcloud")).toEqual({ lossless: true, estimated: true });
    expect(users.user("nowhere")).toBeUndefined();
    expect(userQualities({ ui: () => undefined, pluginOf: () => "soundcloud", declared: () => undefined, learned: () => undefined })
      .user("soundcloud")).toBeUndefined();
  });

  it("a learned lossy quality replaces the typical estimate for ranking", async () => {
    const flac: Quality = { codec: "flac", lossless: true, sampleRate: 44100, estimated: true };
    const mp3: Quality = { codec: "mp3", bitrate: 128, estimated: false };
    const d = setup({ tracks: [track({ id: "abc", songId: "s1" }), track({ id: "ss:2", source: "subsonic", songId: "s1" }),
                               track({ id: "ss:1", source: "subsonic" })],
                      settings: { playFrom: "auto" }, streamSources: ["subsonic"],
                      declared: { subsonic: { typical: flac, streams: [flac] } },
                      plugin: async (_s, id) => ({ ok: true, url: `https://ss/${id}`, quality: mp3 }) });
    const before = (await copiesFor({ id: "abc" }, d)).copies;
    expect(before.map((c) => [c.key, c.quality])).toEqual([["subsonic:ss:2", flac], ["youtube:abc", youtubeQuality(251)]]);
    await streamFor({ id: "ss:1", source: "subsonic" }, {}, d);
    const after = (await copiesFor({ id: "abc" }, d)).copies;
    expect(after.map((c) => [c.key, c.quality])).toEqual([["youtube:abc", youtubeQuality(251)], ["subsonic:ss:2", { ...mp3, estimated: true, guess: true }]]);
  });

  it("an offered copy shows its source's typical quality", async () => {
    const aac: Quality = { codec: "aac", bitrate: 160, estimated: true };
    const d = setup({ streamSources: ["soundcloud"], declared: { soundcloud: { typical: aac, streams: [aac] } },
                      rows: [stored("song:abc", "soundcloud", "sc:7", { state: "offered" })] });
    expect((await copiesFor({ id: "abc" }, d)).offered[0].quality).toEqual(aac);
  });

  it("a prefetch waits for matches", async () => {
    vi.useFakeTimers();
    const rows: StoredCopy[] = [];
    const d = setup({ ...scFirst, rows, match: async () => { await after(5000, 0); rows.push(stored("song:abc", "soundcloud", "sc:9")); } });
    const r = watch(streamFor(row, { prefetch: true }, d));
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.value).toMatchObject({ copy: { key: "soundcloud:sc:9" } });
    expect(d.match.mock.calls).toEqual([["song:abc", { priority: "prefetch", sources: ["soundcloud"], budgetMs: 8000 }]]);
    expect(d.youtube).not.toHaveBeenCalled();
    const hang = setup({ ...scFirst, match: () => new Promise<void>(() => {}) });
    const late = watch(streamFor(row, { prefetch: true }, hang));
    await vi.advanceTimersByTimeAsync(7999);
    expect(late.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(late.value).toMatchObject({ copy: { key: "youtube:abc" } });
  });

  it("Off asks no matcher and founds no song", async () => {
    const d = setup({ ...scFirst, merge: false, rows: [stored("song:abc", "soundcloud", "sc:9")] });
    expect(await streamFor(row, {}, d)).toMatchObject({ copy: { key: "youtube:abc" } });
    expect(d.match).not.toHaveBeenCalled();
    expect(d.identity.played).not.toHaveBeenCalled();
  });

  it("listen is asked for a stream copy without a print", async () => {
    expect(await streamFor({ id: "abc" }, {}, setup())).toMatchObject({ listen: true });
    expect(await streamFor({ id: "abc" }, {}, setup({ printed: ["youtube:abc"] }))).not.toHaveProperty("listen");
    expect(await streamFor({ id: "abc" }, {}, setup({ merge: false }))).not.toHaveProperty("listen");
    const file = setup({ tracks: [track({ id: "abc", downloaded: true })] });
    expect(await streamFor({ id: "abc" }, {}, file)).not.toHaveProperty("listen");
  });

  it("heard founds nothing for a copy that is not the song's", async () => {
    const d = { ...setup(), changed: vi.fn(), printOf: vi.fn(), searchSongs: vi.fn(), catalogues: () => [], searchCatalogue: vi.fn(),
                counted: vi.fn(), heardDir: () => "/nowhere" };
    expect(await songHeard(row, "soundcloud:zz", "/nowhere/x.wav", d)).toEqual({ ok: false });
    expect(d.identity.played).not.toHaveBeenCalled();
    expect(d.printOf).not.toHaveBeenCalled();
  });

  it("a founder copy shows no link in Versions", async () => {
    const d = setup({
      tracks: [track({ id: "abc", songId: "s1" })], streamSources: ["soundcloud"],
      rows: [stored("s1", "soundcloud", "sc:1", { link: { kind: "own", why: "played", at: 1 } }),
             stored("s1", "soundcloud", "sc:9", { link: { kind: "sound", why: "fingerprint", at: 6 } })],
    });
    const r = await copiesFor({ id: "abc" }, d);
    expect(r.copies.map((c) => [c.key, c.link])).toEqual([
      ["youtube:abc", undefined], ["soundcloud:sc:1", undefined], ["soundcloud:sc:9", "exact"]]);
  });

  it("Versions says what each copy was judged on", async () => {
    const d = setup({ tracks: [track({ id: "abc", songId: "s1" })], streamSources: ["soundcloud"],
                      rows: [stored("s1", "soundcloud", "sc:9", { link: { kind: "key", why: "isrc", at: 6 } })] });
    (d.lib as any).why = (song: string, key: string) => song === "s1" && key === "soundcloud:sc:9" ? ["isrc shared", "title equal"] : [];
    const r = await copiesFor({ id: "abc" }, d);
    expect(r.copies.map((c) => [c.key, c.why])).toEqual([["youtube:abc", undefined], ["soundcloud:sc:9", ["isrc shared", "title equal"]]]);
  });

  it("copiesFor lists links and offered copies", async () => {
    const user = { kind: "user" as const, why: "linked", at: 9 };
    const d = setup({
      tracks: [track({ id: "abc", songId: "s1" }), track({ id: "def", songId: "s1", songLink: user })],
      streamSources: ["soundcloud", "bandcamp"],
      rows: [stored("s1", "soundcloud", "sc:9", { link: { kind: "sound", why: "fingerprint", at: 6 } }),
             stored("s1", "bandcamp", "bc:2", { link: likely }),
             stored("s1", "soundcloud", "sc:7", { state: "offered", data: { title: "Song (Live)", artists: ["Artist"], duration: 240 } })],
    });
    const r = await copiesFor({ id: "abc" }, d);
    expect(r.copies.map((c) => [c.key, c.link])).toEqual([
      ["youtube:abc", undefined], ["youtube:def", "user"], ["soundcloud:sc:9", "exact"], ["bandcamp:bc:2", "likely"]]);
    expect(r.offered).toEqual([{ key: "soundcloud:sc:7", source: "soundcloud", name: "SoundCloud", title: "Song (Live)", artist: "Artist",
                                 duration: 240 }]);
    const off = await copiesFor({ id: "abc" }, setup({ merge: false, tracks: [track({ id: "abc", songId: "s1" })],
                                                        rows: [stored("s1", "soundcloud", "sc:7", { state: "offered" })] }));
    expect(off).toEqual({ copies: [expect.objectContaining({ key: "youtube:abc" })], offered: [] });
  });

  it("a store that fails never fails the play", async () => {
    const d = setup({ ...scFirst });
    (d.identity.played as any).mockImplementation(() => { throw new Error("database is locked"); });
    d.match.mockImplementation(() => { throw new Error("database is locked"); });
    expect(await streamFor(row, {}, d)).toMatchObject({ copy: { key: "youtube:abc" } });
    expect(d.log).toHaveBeenCalledWith("[play] abc: database is locked");
    const broken = { trackById: () => undefined, tracksOfSong: () => [],
                     copiesOfSong: () => { throw new Error("database is locked"); } };
    const lib2 = storeCopies({ store: broken, identity: { songOf: () => { throw new Error("database is locked"); } },
                               mergeOn: () => true, fileExists: () => false, streamQuality: () => undefined, streamLevels: () => undefined, sourceQualities: () => undefined });
    expect(lib2.songOf({ id: "abc" })).toBe("song:abc");
    expect(lib2.matchedCopies("song:abc")).toEqual([]);
    expect(lib2.offeredCopies("song:abc")).toEqual([]);
  });

  it("a print lookup that fails never fails the play", async () => {
    const d = setup();
    d.hasPrint = () => { throw new Error("database is locked"); };
    const r = await streamFor({ id: "abc" }, {}, d);
    expect(r).toMatchObject({ ok: true, copy: { key: "youtube:abc" } });
    expect(r).not.toHaveProperty("listen");
    expect(d.log.mock.calls.filter(([m]) => String(m).includes("database is locked"))).toEqual([["[play] abc: database is locked"]]);
  });

  it("a stored source quality comes back with the per-source fields only", () => {
    const memo = new QualityMemo({ load: () => ({
      flac: { codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 24, estimated: false, loudness: -9, peak: 0.9 } as Quality,
      junk: "x" as unknown as Quality,
      bad: { codec: 7, bitrate: "high" } as unknown as Quality,
      old: { codec: "mp3", lossless: true, bitrate: 320, sampleRate: 1e9, estimated: false },
    }), save: () => {} });
    expect(memo.streamQuality("old:", "old")).toEqual({ codec: "mp3", bitrate: 320, estimated: true, guess: true });
    expect(memo.streamQuality("flac:", "flac")).toEqual({ codec: "flac", lossless: true, sampleRate: 44100, bitDepth: 24, estimated: true, guess: true });
    expect(memo.streamQuality("junk:", "junk")).toBeUndefined();
    expect(memo.streamQuality("bad:", "bad")).toEqual({ estimated: true, guess: true });
    const saved: Quality[] = [];
    new QualityMemo({ load: () => ({}), save: (_s, q) => { saved.push(q); } })
      .remember({ key: "sc:1", source: "soundcloud" }, { codec: "opus", bitrate: 256, estimated: false, loudness: -7, peak: 0.8, albumLoudness: -8 });
    expect(saved).toEqual([{ codec: "opus", bitrate: 256, estimated: false }]);
  });

  it("a resolve's bit depth reaches the source's other copies and their label", async () => {
    const hires: Quality = { codec: "flac", lossless: true, sampleRate: 96000, bitDepth: 24, estimated: false };
    const saved = new Map<string, Quality>();
    const d = setup({ tracks: [track({ id: "ss:1", source: "subsonic" })], streamSources: ["subsonic"],
                      plugin: async (_s, id) => ({ ok: true, url: `https://ss/${id}`, quality: hires }) });
    const memo = new QualityMemo({ load: () => Object.fromEntries(saved), save: (s, q) => { saved.set(s, q); } });
    d.lib.streamQuality = (key: string, source: string) => memo.streamQuality(key, source);
    d.remember = vi.fn((c: Copy, q: Quality) => memo.remember(c, q));
    expect((await streamFor({ id: "ss:1", source: "subsonic" }, {}, d) as { quality?: Quality }).quality).toEqual(hires);
    expect(saved.get("subsonic")).toEqual(hires);
    const other = new QualityMemo({ load: () => Object.fromEntries(saved), save: () => {} }).streamQuality("subsonic:ss:2", "subsonic");
    expect(other).toEqual({ ...hires, estimated: true, guess: true });
    expect(qualityLabel(other)).toBe("FLAC 24-bit ~96 kHz");
  });

  it("a source's last quality outlives a restart", async () => {
    const saved = new Map<string, Quality>();
    const stored = { load: () => Object.fromEntries(saved), save: (source: string, q: Quality) => { saved.set(source, q); } };
    const before = new QualityMemo(stored);
    before.remember({ key: "flac:1", source: "flac" }, { codec: "flac", lossless: true, sampleRate: 44100, estimated: false });
    before.remember({ key: "youtube:x", source: "youtube" }, opus(160));
    expect([...saved.keys()]).toEqual(["flac"]);
    const after = new QualityMemo(stored);
    expect(after.streamQuality("flac:", "flac")).toEqual({ codec: "flac", lossless: true, sampleRate: 44100, estimated: true, guess: true });
    const d = setup({ settings: { playFrom: "auto" }, streamSources: ["flac"] });
    d.lib.streamQuality = (key: string, source: string) => after.streamQuality(key, source);
    await streamFor(row, {}, d);
    expect(d.match.mock.lastCall![1].sources).toEqual(["flac"]);
  });

  it("song/* calls refuse a nocopy row", async () => {
    const d = { ...setup(), changed: vi.fn(), printOf: vi.fn(), searchSongs: vi.fn(), catalogues: () => [], searchCatalogue: vi.fn(),
                counted: vi.fn(), heardDir: () => "" };
    const nocopy = { id: "nocopy:0123456789abcdef", title: "Gone" };
    expect(() => songLink(nocopy, { source: "soundcloud", id: "sc:1", title: "Song" }, d)).toThrow(expect.objectContaining({ code: -32000 }));
    expect(() => songSeparate(nocopy, "soundcloud:sc:1", d)).toThrow(expect.objectContaining({ code: -32000 }));
  });
});

describe("song/* calls on the library", () => {
  const DAY = 86_400_000;
  let settings: IdentitySettings;
  let dir = "";
  const store = () => lib.songStore();
  const identity = (privatePage?: (url: string) => boolean) =>
    new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: () => {}, ...(privatePage ? { privatePage } : {}) });
  const rows = (songId: string) => store().copiesOfSong(songId).map((c) => `${c.source}:${c.id} ${c.state} ${c.link.kind}`);

  function stack(o: { matchers?: Matcher[]; youtube?: PlayDeps["youtube"]; streamSources?: string[]; playOrder?: string[];
                      privatePage?: (url: string) => boolean } = {}) {
    const id = identity(o.privatePage);
    const queue = new MatchQueue({
      matchers: () => o.matchers ?? [], identity: id, settings: () => settings, busy: () => false, checks: store(),
      now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: () => {},
    });
    const base = setup({ youtube: o.youtube, streamSources: o.streamSources ?? ["soundcloud"],
                         settings: { playOrder: o.playOrder ?? ["soundcloud", "youtube"] } });
    const deps: SongCallDeps = {
      ...base,
      lib: storeCopies({ store: store(), identity: id, mergeOn: () => settings.merge !== "off",
                         fileExists: () => false, streamQuality: () => undefined, streamLevels: () => undefined, sourceQualities: () => undefined }),
      identity: id,
      match: (songId, m) => Promise.race([queue.matchSong(songId, m), after(m.budgetMs, undefined)]),
      ask: (songId) => queue.askOnOpen(songId),
      asking: (songId) => queue.openAsk(songId),
      checking: (songId) => queue.openSources(songId),
      changed: vi.fn(),
      printOf: vi.fn(async (): Promise<Print | "missing" | null> => ({ duration: 200, raw: [1, 2, 3], compressed: "p" })),
      searchSongs: vi.fn(async () => []),
      catalogues: () => ["soundcloud"],
      searchCatalogue: vi.fn(async () => []),
      counted: (source) => queue.countRequest(source),
      heardDir: () => dir,
    };
    return { deps, queue, id };
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: 10 * DAY });
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    lib.setLibraryForTest({ tracks: [], playlists: [] });
  });
  afterEach(() => {
    lib.closeLibrary();
    vi.useRealTimers();
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = ""; }
  });

  it("a YouTube search row's SoundCloud match joins its song and waits behind the row until its sound confirms it", async () => {
    const sc: Matcher = { source: "soundcloud", match: async (side) => {
      await after(300, 0);
      return [{ source: "soundcloud", copy: { source: "soundcloud", id: "sc:9", media: "sound" },
                side: { title: side.title, artists: ["Artist"], duration: 201, keys: [] } }];
    } };
    const { deps, queue } = stack({ matchers: [sc], youtube: () => after(500, ytAnswer("abc")) });
    const r = watch(streamFor({ id: "abc", title: "Song", channel: "Artist - Topic", duration: 200 }, {}, deps));
    await vi.advanceTimersByTimeAsync(500);
    expect(r.value).toMatchObject({ copy: { key: "youtube:abc" }, more: true });
    expect(deps.plugin).not.toHaveBeenCalled();
    expect(rows("song:abc")).toEqual(["youtube:abc merged own", "soundcloud:sc:9 merged likely"]);
    queue.stop();
  });

  it("a pasted video joins the SoundCloud upload that names its producer before feat., which waits for its sound", async () => {
    const answer = JSON.parse(readFileSync(join(__dirname, "fixtures/soundcloud-vacancy.json"), "utf8"));
    const sc: Matcher = { source: "soundcloud", match: async () => answer.collection.map((t: any): Found => ({
      source: "soundcloud", copy: { source: "soundcloud", id: `sc:${t.id}`, media: "sound" },
      side: { title: t.title, artists: [t.publisher_metadata?.artist || t.user.username], duration: Math.round(t.duration / 1000), keys: [] },
    })) };
    const { deps, queue } = stack({ matchers: [sc], youtube: () => after(500, ytAnswer("CIHfIkMpe5M")) });
    const r = watch(streamFor({ id: "CIHfIkMpe5M", title: "Vacancy / koshumu ft. Miku", channel: "koshumu", duration: 160 }, {}, deps));
    await vi.advanceTimersByTimeAsync(500);
    expect(r.value).toMatchObject({ copy: { key: "youtube:CIHfIkMpe5M" }, more: true });
    expect(rows("song:CIHfIkMpe5M")).toEqual(["youtube:CIHfIkMpe5M merged own", "soundcloud:sc:2447213748 merged likely"]);
    queue.stop();
  });

  it("song/copies with ask lists at once and asks the matchers once a day; wait answers once the ask is done", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 })], playlists: [] });
    const asked: string[] = [];
    const sc: Matcher = { source: "soundcloud", match: async (side) => {
      asked.push(side.title);
      await after(1000, 0);
      return [{ source: "soundcloud", copy: { source: "soundcloud", id: "sc:9", media: "sound" },
                side: { title: side.title, artists: ["Artist"], duration: 201, keys: [] } }];
    } };
    const { deps, queue } = stack({ matchers: [sc] });
    const first = await copiesFor({ id: "abc" }, deps, { ask: true });
    expect(first).toMatchObject({ asking: true });
    expect(first.copies.map((c) => c.key)).toEqual(["youtube:abc"]);
    expect(asked).toEqual(["Song"]);
    const done = watch(copiesFor({ id: "abc" }, deps, { wait: true }));
    await vi.advanceTimersByTimeAsync(999);
    expect(done.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done.value!.copies.map((c) => c.key)).toEqual(["youtube:abc", "soundcloud:sc:9"]);
    const again = await copiesFor({ id: "abc" }, deps, { ask: true });
    expect(again).toMatchObject({ asking: false });
    expect((await copiesFor({ id: "abc" }, deps)).asking).toBeUndefined();
    expect(asked).toEqual(["Song"]);
    expect((await copiesFor({ id: "abc" }, deps, { wait: true })).copies).toHaveLength(2);
    queue.stop();
  });

  it("song/copies asks again after a minute, or once the matching rules change", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 })], playlists: [] });
    const asked: string[] = [];
    const sc: Matcher = { source: "soundcloud", match: async (side) => { asked.push(side.title); return []; } };
    const { deps, queue } = stack({ matchers: [sc] });
    expect(await copiesFor({ id: "abc" }, deps, { ask: true })).toMatchObject({ asking: true });
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + OPEN_GAP_MS - 1000);
    expect(await copiesFor({ id: "abc" }, deps, { ask: true })).toMatchObject({ asking: false });
    vi.setSystemTime(Date.now() + 1000);
    expect(await copiesFor({ id: "abc" }, deps, { ask: true })).toMatchObject({ asking: true });
    await vi.advanceTimersByTimeAsync(0);
    store().noteCheck("youtube:abc", "soundcloud", false, Date.now(), 0);
    expect(await copiesFor({ id: "abc" }, deps, { ask: true })).toMatchObject({ asking: false });
    vi.setSystemTime(Date.now() + OPEN_GAP_MS);
    expect(await copiesFor({ id: "abc" }, deps, { ask: true })).toMatchObject({ asking: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(3);
    settings = { ...settings, merge: "off" };
    store().noteCheck("youtube:abc", "soundcloud", false, Date.now(), 0);
    expect(await copiesFor({ id: "abc" }, deps, { ask: true })).toMatchObject({ asking: false });
    queue.stop();
  });

  it("song/copies names each source it is asking, with its name, until the ask answers", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 })], playlists: [] });
    const slow = (source: string): Matcher => ({ source, match: async () => { await after(1000, 0); return []; } });
    const { deps, queue } = stack({ matchers: [slow("soundcloud"), slow("bandcamp")] });
    const first = await copiesFor({ id: "abc" }, deps, { ask: true });
    expect(first).toMatchObject({ asking: true, checking: [{ source: "soundcloud", name: "SoundCloud" }, { source: "bandcamp", name: "Bandcamp" }] });
    expect((await copiesFor({ id: "abc" }, deps)).checking).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await copiesFor({ id: "abc" }, deps, { ask: true })).toMatchObject({ asking: false, checking: [] });
    queue.stop();
  });

  it("song/copies asks for a song outside the library (Home, search, radio) and adds it to no library", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 })], playlists: [] });
    const asked: string[] = [];
    const sc: Matcher = { source: "soundcloud", match: async (side) => { asked.push(side.title); return []; } };
    const { deps, queue } = stack({ matchers: [sc] });
    const rows = {
      home: { id: "home1", title: "Home Song", artists: ["A"], channel: "A - Topic", duration: 200 },
      search: { id: "srch1", title: "Search Song", artists: ["B"], channel: "B", duration: 180 },
      radio: { id: "rad1", title: "Radio Song", artists: ["C"], duration: 210 },
    };
    for (const [where, t] of Object.entries(rows)) {
      expect(await copiesFor(t, deps, { ask: true }), where).toMatchObject({ asking: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(lib.trackById(t.id), where).toBeUndefined();
    }
    expect(asked).toEqual(["Home Song", "Search Song", "Radio Song"]);
    expect(await copiesFor(rows.home, deps, { ask: true })).toMatchObject({ asking: false });
    vi.setSystemTime(Date.now() + OPEN_GAP_MS);
    expect(await copiesFor(rows.home, deps, { ask: true })).toMatchObject({ asking: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(4);
    expect(lib.getLibrary().tracks.map((x: { id: string }) => x.id)).toEqual(["abc"]);
    queue.stop();
  });

  it("separate and link round-trip through the RPC functions", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 })], playlists: [] });
    const { deps, queue } = stack();
    const copy = { source: "soundcloud", id: "sc:9", title: "Another Song", artists: ["B"], duration: 100,
                   pageUrl: "https://soundcloud.com/b/another" };
    expect(songLink({ id: "abc" }, copy, deps)).toEqual({ ok: true });
    expect(rows("song:abc")).toEqual(["soundcloud:sc:9 merged user"]);
    expect(deps.changed).toHaveBeenLastCalledWith(["song:abc"]);
    expect((await copiesFor({ id: "abc" }, deps)).copies.map((c) => [c.key, c.link]))
      .toEqual([["soundcloud:sc:9", "user"], ["youtube:abc", undefined]]);

    const r = songSeparate({ id: "abc" }, "soundcloud:sc:9", deps);
    expect(r.ok).toBe(true);
    expect(rows("song:abc")).toEqual([]);
    expect(store().isApart("soundcloud:sc:9", "youtube:abc")).toBe(true);
    expect(deps.changed).toHaveBeenLastCalledWith(["song:abc", r.songId]);
    expect((await copiesFor({ id: "abc" }, deps)).copies.map((c) => c.key)).toEqual(["youtube:abc"]);
    songLink({ id: "abc" }, copy, deps);
    expect(store().isApart("soundcloud:sc:9", "youtube:abc")).toBe(false);

    deps.changed = vi.fn();
    expect(songLink({ id: "abc" }, { source: "soundcloud", id: "", title: "x" }, deps)).toEqual({ ok: false });
    expect(songLink({ id: "abc" }, { source: "youtube", id: "abc", title: "Song" }, deps)).toEqual({ ok: false });
    expect(songLink({ id: "abc" }, { source: "jellyfin", id: "j1", title: "Song" }, deps)).toEqual({ ok: false });
    expect(songSeparate({ id: "abc" }, "bandcamp:nope", deps)).toEqual({ ok: false, songId: "song:abc" });
    expect(deps.changed).not.toHaveBeenCalled();
    queue.stop();
  });

  it("Add audio links the copy a pasted link names, as Link another… does, and Separate takes it out", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 })], playlists: [] });
    const { deps, queue } = stack();
    const sc = { id: "sc:9", title: "Another Song", artists: ["B"], duration: 100, pageUrl: "https://soundcloud.com/b/another" };
    deps.searchCatalogue = vi.fn(async (_s: string, q: string) => q.includes("soundcloud.com/b/another") ? [sc] : []);
    const read = { ...deps, youtubeRow: vi.fn(async (id: string) => id === "dQw4w9WgXcQ" ? { title: "Song (Upload)", channel: "Fan", duration: 212 } : null),
                   log: () => {} };
    expect(await songAddCopy({ id: "abc" }, "https://soundcloud.com/b/another?si=x", read)).toEqual({ ok: true, key: "soundcloud:sc:9" });
    expect(await songAddCopy({ id: "abc" }, "https://youtu.be/dQw4w9WgXcQ", read)).toEqual({ ok: true, key: "youtube:dQw4w9WgXcQ" });
    expect(rows("song:abc")).toEqual(["soundcloud:sc:9 merged user", "youtube:dQw4w9WgXcQ merged user"]);
    expect((await copiesFor({ id: "abc" }, deps)).copies.map((c) => c.key)).toContain("youtube:dQw4w9WgXcQ");
    expect(await songAddCopy({ id: "abc" }, "https://www.youtube.com/watch?v=abcdefghijk", read)).toMatchObject({ ok: false });
    expect(await songAddCopy({ id: "abc" }, "https://soundcloud.com/b/another", read)).toEqual({ ok: false, error: "already" });
    expect(await songAddCopy({ id: "abc" }, "https://example.com/song.mp3", read)).toEqual({ ok: false, error: "notALink" });
    expect(await songAddCopy({ id: "abc" }, "some words", read)).toEqual({ ok: false, error: "notALink" });
    expect(await songAddCopy({ id: "abc" }, "https://youtu.be/zzzzzzzzzzz", read)).toEqual({ ok: false, error: "unavailable" });
    expect(songSeparate({ id: "abc" }, "youtube:dQw4w9WgXcQ", deps).ok).toBe(true);
    expect(rows("song:abc")).toEqual(["soundcloud:sc:9 merged user"]);
    queue.stop();
  });

  it("a copy the user linked shows as its sound says: Exact, Likely, or Linked with a different sound", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 })], playlists: [] });
    const { deps, queue } = stack();
    for (const id of ["dQw4w9WgXcQ", "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"])
      expect(songLink({ id: "abc" }, { source: "youtube", id, title: "Song", artists: ["A"], album: "LP", duration: 200 }, deps).ok).toBe(true);
    const s = store(), put = (id: string, sound?: "exact" | "likely" | "different") => {
      const c = s.storedCopy("youtube", id)!;
      s.putCopy({ ...c, link: { ...c.link, ...(sound ? { sound } : {}) } });
    };
    put("dQw4w9WgXcQ", "exact"); put("aaaaaaaaaaa", "likely"); put("bbbbbbbbbbb", "different");
    expect(s.storedCopy("youtube", "aaaaaaaaaaa")?.data.album).toBe("LP");
    const shown = (await copiesFor({ id: "abc" }, deps)).copies.map((c) => [c.key, c.link, c.sound]);
    expect(shown).toEqual(expect.arrayContaining([["youtube:dQw4w9WgXcQ", "exact", undefined], ["youtube:aaaaaaaaaaa", "likely", undefined],
                                                  ["youtube:bbbbbbbbbbb", "user", "different"], ["youtube:ccccccccccc", "user", undefined]]));
    queue.stop();
  });

  it("Add audio's file joins the song as a library track's file", () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 }),
                                     track({ id: "local-1", songId: "song:local-1", addedAt: 2, title: "Song", downloaded: true, fileName: "local-1.flac" })],
                            playlists: [] });
    const { deps, queue } = stack();
    expect(songAddFile({ id: "abc" }, lib.trackById("local-1"), deps)).toEqual({ ok: true, key: "downloaded:local-1" });
    expect(lib.trackById("local-1")?.songId).toBe("song:abc");
    expect(songAddFile({ id: "abc" }, undefined, deps)).toEqual({ ok: false, error: "notALink" });
    queue.stop();
  });

  it("a sound scan's offer of a library track lists, plays and links like any offer", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", addedAt: 1 }),
                                     track({ id: "local-1", songId: "song:local-1", title: "Other", downloaded: true, fileName: "l.flac", addedAt: 2 }),
                                     track({ id: "def", songId: "song:def", title: "Third", addedAt: 3 })], playlists: [] });
    const { deps, queue, id } = stack();
    expect(id.offerBySound("song:abc", lib.trackById("local-1")!, "")).toBe(true);
    expect(id.offerBySound("song:abc", lib.trackById("def")!, "different")).toBe(true);
    expect((await copiesFor({ id: "abc" }, deps)).offered.map((o) => [o.key, o.suggested])).toEqual([["downloaded:local-1", true], ["youtube:def", true]]);
    expect(await streamFor({ id: "abc" }, { pick: "youtube:def" }, deps)).toMatchObject({ copy: { key: "youtube:def" } });
    expect(songLink({ id: "abc" }, { source: "downloaded", id: "local-1", title: "Other" }, deps)).toEqual({ ok: true });
    expect(lib.trackById("local-1")!.songId).toBe("song:abc");
    expect((await copiesFor({ id: "abc" }, deps)).offered.map((o) => o.key)).toEqual(["youtube:def"]);
    expect(songLink({ id: "abc" }, { source: "downloaded", id: "nope", title: "x" }, deps)).toEqual({ ok: false });
    expect(songLink({ id: "abc" }, { source: "downloaded", id: "abc", title: "x" }, deps)).toEqual({ ok: false });
    queue.stop();
  });

  it("a search row's link founds its song, and separating the row itself takes it out", async () => {
    const { deps, queue } = stack();
    const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
    songLink(row, { source: "soundcloud", id: "sc:9", title: "Song", artists: ["Artist"], duration: 201 }, deps);
    expect(rows("song:abc")).toEqual(["youtube:abc merged own", "soundcloud:sc:9 merged user"]);
    const r = songSeparate(row, "youtube:abc", deps);
    expect(r.ok).toBe(true);
    expect((await copiesFor(row, deps)).copies.map((c) => c.key)).toEqual(["youtube:abc"]);
    expect(store().isApart("youtube:abc", "soundcloud:sc:9")).toBe(true);
    queue.stop();
  });

  it("heard deletes the file", async () => {
    vi.useRealTimers();
    dir = tempDir("melo-heard-");
    const file = (name: string) => { const f = join(dir, name); writeFileSync(f, "x"); return f; };
    const { deps, id } = stack();
    const heard = vi.spyOn(id, "heard");
    const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
    const ok = file("ok.wav");
    expect(await songHeard(row, "youtube:abc", ok, deps)).toEqual({ ok: true });
    expect(existsSync(ok)).toBe(false);
    expect(heard).toHaveBeenCalledWith("youtube:abc", expect.objectContaining({ compressed: "p" }));
    expect(store().storedPrint("youtube:abc")).toMatchObject({ compressed: "p" });
    deps.printOf = vi.fn(async () => null);
    const bad = file("bad.wav");
    expect(await songHeard(row, "youtube:abc", bad, deps)).toEqual({ ok: false });
    expect(existsSync(bad)).toBe(false);
    const other = file("other.wav");
    expect(await songHeard(row, "soundcloud:zz", other, deps)).toEqual({ ok: false });
    expect(existsSync(other)).toBe(false);
    deps.printOf = vi.fn(async () => null);
    const none = file("none.wav");
    await expect(songHeard(null, "youtube:abc", none, deps)).rejects.toMatchObject({ code: -32602 });
    expect(existsSync(none)).toBe(false);
    settings = { ...settings, merge: "off" };
    const off = file("off.wav");
    expect(await songHeard(row, "youtube:abc", off, deps)).toEqual({ ok: false });
    expect(existsSync(off)).toBe(false);
    expect(deps.printOf).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("a heard recording is a head at the copy's real length", async () => {
    vi.useRealTimers();
    dir = tempDir("melo-heard-");
    const file = (name: string) => { const f = join(dir, name); writeFileSync(f, "x"); return f; };
    const { deps, id } = stack();
    const heard = vi.spyOn(id, "heard");
    const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
    deps.printOf = vi.fn(async () => ({ duration: 120, raw: [1], compressed: "p" }));
    expect(await songHeard(row, "youtube:abc", file("a.wav"), deps, 216)).toEqual({ ok: true });
    expect(heard).toHaveBeenLastCalledWith("youtube:abc", expect.objectContaining({ duration: 216, head: true }));
    expect(store().storedPrint("youtube:abc")).toMatchObject({ duration: 216, head: true });
    expect(await songHeard(row, "youtube:abc", file("b.wav"), deps)).toEqual({ ok: true });
    expect(heard).toHaveBeenLastCalledWith("youtube:abc", expect.objectContaining({ duration: 0, head: true }));
    expect(await songHeard(row, "youtube:abc", file("d.wav"), deps, 216, 7.25)).toEqual({ ok: true });
    expect(heard).toHaveBeenLastCalledWith("youtube:abc", expect.objectContaining({ duration: 216, head: true, from: 7.25 }));
    expect(store().storedPrint("youtube:abc")).toMatchObject({ from: 7.25 });
    const bare = { id: "abc", title: "Song", artists: ["Artist"] };
    expect(await songHeard(bare, "youtube:abc", file("c.wav"), deps, "x")).toEqual({ ok: true });
    expect(heard).toHaveBeenLastCalledWith("youtube:abc", expect.objectContaining({ duration: 0, head: true }));
  });

  it("heard touches no file outside melo's recording folder", async () => {
    vi.useRealTimers();
    dir = tempDir("melo-heard-");
    const elsewhere = tempDir("melo-elsewhere-");
    try {
      const { deps } = stack();
      const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
      const outside = join(elsewhere, "keep.wav");
      writeFileSync(outside, "x");
      expect(await songHeard(row, "youtube:abc", outside, deps)).toEqual({ ok: false });
      expect(existsSync(outside)).toBe(true);
      const link = join(dir, "link.wav");
      symlinkSync(outside, link);
      expect(await songHeard(row, "youtube:abc", link, deps)).toEqual({ ok: false });
      expect(await songHeard(row, "youtube:abc", join(dir, "..", basename(elsewhere), "keep.wav"), deps)).toEqual({ ok: false });
      expect(existsSync(outside)).toBe(true);
      expect(deps.printOf).not.toHaveBeenCalled();
      expect(await songHeard(row, "youtube:abc", join(dir, "gone.wav"), deps)).toEqual({ ok: false });
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("heard refuses a recording folder anyone else could have made", async () => {
    vi.useRealTimers();
    dir = tempDir("melo-heard-");
    const { deps } = stack();
    const row = { id: "abc", title: "Song", artists: ["Artist"], duration: 200 };
    const real = join(dir, "real");
    mkdirSync(real, { mode: 0o700 });
    const f = join(real, "x.wav");
    writeFileSync(f, "x");
    const linked = join(dir, "linked");
    symlinkSync(real, linked);
    deps.heardDir = () => linked;
    expect(await songHeard(row, "youtube:abc", join(linked, "x.wav"), deps)).toEqual({ ok: false });
    expect(existsSync(f)).toBe(true);
    deps.heardDir = () => real;
    if (process.platform !== "win32") {
      chmodSync(real, 0o755);
      expect(await songHeard(row, "youtube:abc", f, deps)).toEqual({ ok: false });
      expect(existsSync(f)).toBe(true);
    }
    chmodSync(real, 0o700);
    const fileLink = join(real, "link.wav");
    symlinkSync(f, fileLink);
    expect(await songHeard(row, "youtube:abc", fileLink, deps)).toEqual({ ok: false });
    mkdirSync(join(real, "sub"));
    expect(await songHeard(row, "youtube:abc", join(real, "sub"), deps)).toEqual({ ok: false });
    expect(existsSync(f) && existsSync(join(real, "sub"))).toBe(true);
    expect(deps.printOf).not.toHaveBeenCalled();
    expect(await songHeard(row, "youtube:abc", f, deps)).toEqual({ ok: true });
    expect(existsSync(f)).toBe(false);
  });

  it("the recording folder is the user's runtime folder, made private", () => {
    vi.useRealTimers();
    dir = tempDir("melo-heard-");
    expect(heardFolder({ XDG_RUNTIME_DIR: dir })).toBe(join(dir, "melo-heard"));
    expect(heardFolder({})).toBe(join(tmpdir(), `melo-heard-${process.getuid?.() ?? 0}`));
    const made = heardFolder({ XDG_RUNTIME_DIR: dir });
    expect(makeHeardFolder(made)).toBe(true);
    expect(makeHeardFolder(made)).toBe(true);
    if (process.platform === "win32") return;
    expect(statSync(made).mode & 0o777).toBe(0o700);
    const open = join(dir, "open");
    mkdirSync(open, { mode: 0o755 });
    chmodSync(open, 0o755);
    expect(makeHeardFolder(open)).toBe(false);
    expect(statSync(open).mode & 0o777).toBe(0o755);
  });

  it("a linked copy is bounded, and a YouTube one needs a video id", () => {
    lib.setLibraryForTest({ tracks: [track({ id: "dQw4w9WgXcQ", songId: "song:dQw4w9WgXcQ", addedAt: 1 })], playlists: [] });
    const { deps, queue } = stack();
    const me = { id: "dQw4w9WgXcQ" };
    expect(songLink(me, { source: "youtube", id: "dQw4w9WgXcQ", title: "Song" }, deps)).toEqual({ ok: false });
    expect(songLink(me, { source: "youtube", id: "not a video", title: "Song" }, deps)).toEqual({ ok: false });
    expect(songLink(me, { source: "soundcloud", id: "x".repeat(513), title: "Song" }, deps)).toEqual({ ok: false });
    const long = "t".repeat(600);
    expect(songLink(me, { source: "soundcloud", id: "sc:1", title: long, artists: Array.from({ length: 30 }, () => long),
                          pageUrl: "https://soundcloud.com/" + "p".repeat(600) }, deps)).toEqual({ ok: true });
    const data = store().storedCopy("soundcloud", "sc:1")!.data;
    expect(data.title.length).toBe(512);
    expect(data.artists.length).toBe(20);
    expect(data.artists.every((a) => a.length === 512)).toBe(true);
    expect(data.pageUrl).toBeUndefined();
    expect(songLink(me, { source: "youtube", id: "aaaaaaaaaaa", title: "Song" }, deps)).toEqual({ ok: true });
    queue.stop();
  });

  it("source qualities are stored in the library", () => {
    lib.noteSourceQuality("soundcloud", opus(256));
    lib.noteSourceQuality("flac", { codec: "flac", lossless: true, estimated: false });
    expect(lib.sourceQualities()).toEqual({ soundcloud: opus(256), flac: { codec: "flac", lossless: true, estimated: false } });
  });

  it("a split heard sends the song's library tracks again", async () => {
    vi.useRealTimers();
    dir = tempDir("melo-heard-");
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", artists: ["Artist"], addedAt: 1 })], playlists: [] });
    const { deps, id } = stack();
    expect(id.consider("song:abc", { source: "soundcloud", copy: { source: "soundcloud", id: "sc:9", media: "sound" },
                              side: { title: "Song", artists: ["Artist"], duration: 201, keys: [] } }).result).toBe("merged");
    vi.spyOn(id, "heard").mockReturnValue("split");
    const f = join(dir, "x.wav");
    writeFileSync(f, "x");
    await songHeard({ id: "abc" }, "soundcloud:sc:9", f, deps);
    expect(deps.changed).toHaveBeenCalledWith(["song:abc"]);
  });

  it("a played private row merged into a library song stays private", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", artists: ["Artist"], addedAt: 1 })], playlists: [] });
    const known = "https://soundcloud.com/a/known-private";
    const { deps, id } = stack({ privatePage: (u) => u === known });
    const row = (source: string, rid: string): Found => ({ source, copy: { source, id: rid, media: source === "youtube" ? "both" : "sound" },
                                                           side: { title: "Song", artists: ["Artist"], duration: 201, keys: [] } });
    id.pairUnplayed(row("youtube", "v1"), row("soundcloud", "sc:1"));
    expect(id.consider("song:abc", row("youtube", "v1")).result).toBe("merged");
    for (const [rid, extra] of [["sc:1", { pageUrl: "https://soundcloud.com/a/marked", privateLink: true }], ["sc:2", { pageUrl: known }]] as const) {
      if (rid === "sc:2") { id.pairUnplayed(row("youtube", "v1"), row("soundcloud", "sc:2")); }
      const r = watch(streamFor({ id: rid, source: "soundcloud", title: "Song", artists: ["Artist"], duration: 201, ...extra }, {}, deps));
      await vi.advanceTimersByTimeAsync(2000);
      expect(r.done).toBe(true);
      expect(store().storedCopy("soundcloud", rid)?.data, rid).toMatchObject({ pageUrl: extra.pageUrl, privateLink: true });
      expect(lib.privatePages(), rid).toContain(extra.pageUrl);
    }
  });

  it("a play that joins a library song sends its library tracks again", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", artists: ["Artist"], addedAt: 1 })], playlists: [] });
    const { deps, id } = stack();
    const row = (source: string, rid: string): Found => ({ source, copy: { source, id: rid, media: source === "youtube" ? "both" : "sound" },
                                                           side: { title: "Song", artists: ["Artist"], duration: 201, keys: [] } });
    id.pairUnplayed(row("youtube", "v1"), row("soundcloud", "sc:1"));
    expect(id.consider("song:abc", row("youtube", "v1")).result).toBe("merged");
    const r = watch(streamFor({ id: "sc:1", source: "soundcloud", title: "Song", artists: ["Artist"], duration: 201 }, {}, deps));
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.done).toBe(true);
    expect(store().songOfCopy("soundcloud", "sc:1")).toBe("song:abc");
    expect(deps.changed).toHaveBeenCalledWith(["song:abc"]);
  });

  it("a private row linked through Versions stays private", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", artists: ["Artist"], addedAt: 1 })], playlists: [] });
    const { deps, id } = stack();
    const page = "https://soundcloud.com/a/private-song";
    deps.searchCatalogue = vi.fn(async () => [{ id: "sc:9", title: "Song", artists: ["Artist"], duration: 201, pageUrl: page, privateLink: true }]);
    const row = (await songCandidates({ id: "abc" }, "", deps)).rows.find((x) => x.id === "sc:9")!;
    expect(row.privateLink).toBe(true);
    expect(songLink({ id: "abc" }, { ...row, artists: ["Artist"] }, deps)).toEqual({ ok: true });
    expect(store().storedCopy("soundcloud", "sc:9")?.data).toMatchObject({ pageUrl: page, privateLink: true });
    expect(lib.privatePages()).toContain(page);
    store().addKey("song:abc", { kind: "isrc", value: "USRC17607839", how: "declared", copy: "soundcloud:sc:9" });
    expect(id.copyOfKeys([{ kind: "isrc", value: "USRC17607839" }], (x) => x === "soundcloud")?.copy)
      .toEqual({ source: "soundcloud", id: "sc:9", pageUrl: page, privateLink: true, media: "sound" });
    const played = watch(streamFor({ id: "abc" }, {}, deps));
    await vi.advanceTimersByTimeAsync(2000);
    expect((played.value as any).copy.key).toBe("soundcloud:sc:9");
    expect((played.value as any).copy).not.toHaveProperty("pageUrl");
  });

  it("candidates come from YouTube Music and each catalogue, minus the song's own copies", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", artists: ["Artist"] })], playlists: [] });
    const { deps } = stack();
    deps.searchSongs = vi.fn(async () => [
      { id: "abc", title: "Song", channel: "Artist", artists: ["Artist"], duration: 200, thumbnail: "" },
      { id: "untitled", title: "", channel: "C", duration: 100, thumbnail: "" },
      ...Array.from({ length: 12 }, (_, i) => ({ id: `v${i}`, title: `Song ${i}`, channel: "C", duration: 100 + i, thumbnail: "" })),
    ]);
    deps.searchCatalogue = vi.fn(async () => [
      { id: "sc:1", title: "Song", artists: ["Artist"], duration: 201, pageUrl: "https://soundcloud.com/a/song" },
      { id: "sc:2", title: "Song (Live)", channel: "Artist" },
      { title: "no id" },
    ]);
    const r = await songCandidates({ id: "abc" }, "", deps);
    expect(deps.searchSongs).toHaveBeenCalledWith("Artist Song");
    expect(deps.searchCatalogue).toHaveBeenCalledWith("soundcloud", "Artist Song");
    const yt = r.rows.filter((x) => x.source === "youtube");
    expect(yt.length).toBe(10);
    expect(yt[0]).toEqual({ source: "youtube", name: "YouTube", id: "v0", title: "Song 0", artists: ["C"], duration: 100 });
    expect(r.rows.filter((x) => x.source === "soundcloud")).toEqual([
      { source: "soundcloud", name: "SoundCloud", id: "sc:1", title: "Song", artists: ["Artist"], duration: 201,
        pageUrl: "https://soundcloud.com/a/song" },
      { source: "soundcloud", name: "SoundCloud", id: "sc:2", title: "Song (Live)", artists: ["Artist"], duration: 0 },
    ]);
    deps.searchSongs = vi.fn(async () => { throw new Error("wall"); });
    const typed = await songCandidates({ id: "abc" }, "  other words ", deps);
    expect(deps.searchCatalogue).toHaveBeenLastCalledWith("soundcloud", "other words");
    expect(typed.rows.map((x) => x.id)).toEqual(["sc:1", "sc:2"]);
    expect(store().requestsSince(0).map((r) => r.source).sort()).toEqual(["soundcloud", "soundcloud", "youtube", "youtube"]);
  });

  it("Link another… lists YouTube Music's official music videos of the words, marked, minus the ones linked", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", artists: ["Artist"] })], playlists: [] });
    const { deps } = stack();
    deps.searchSongs = vi.fn(async () => [{ id: "v1", title: "Song", channel: "Artist", duration: 200, thumbnail: "" }]);
    deps.searchVideos = vi.fn(async () => [
      { id: "omv00000001", title: "Song (Official Video)", channel: "Artist", artists: ["Artist"], duration: 230, thumbnail: "", videoType: "OMV" },
      { id: "ugc00000001", title: "Song (cover)", channel: "Someone", duration: 210, thumbnail: "", videoType: "UGC" },
      { id: "omv00000002", title: "Song (Live)", channel: "Artist", duration: 260, thumbnail: "", videoType: "OMV" },
    ]);
    deps.videoLinks = () => [{ songId: "song:abc", source: "youtube", id: "omv00000002", map: [], data: { how: "user", state: "linked", at: 1 } }];
    const r = await songCandidates({ id: "abc" }, "", deps);
    expect(deps.searchVideos).toHaveBeenCalledWith("Artist Song");
    expect(r.rows.filter((x) => x.source === "youtube")).toEqual([
      { source: "youtube", name: "YouTube", id: "v1", title: "Song", artists: ["Artist"], duration: 200 },
      { source: "youtube", name: "YouTube", id: "omv00000001", title: "Song (Official Video)", artists: ["Artist"], duration: 230, musicVideo: true },
    ]);
  });

  const MEMEISM = "37fb25ca-ecf5-4b08-940a-f629eb2b4f05";
  const memeism = (id: Identity) => {
    lib.setLibraryForTest({ tracks: [track({ id: "q_mvEsO_yiM", songId: "song:q_mvEsO_yiM", title: "memeしい/重音テト", channel: "Aoris", artists: undefined, duration: 160, addedAt: 1 })],
                            playlists: [] });
    id.learnedRecording(MEMEISM, { title: "memeしい", artists: ["青栗鼠", "重音テト"], duration: 158.1, aliases: [{ name: "memeism", primary: false, ended: false }], credits: [],
                                  artistAliases: [["Aoris"], ["Kasane Teto"]], keys: [] });
    store().addKey("song:q_mvEsO_yiM", { kind: "mbid", value: MEMEISM, how: "sound", copy: "youtube:q_mvEsO_yiM" });
  };

  it("an empty Link another… field tries each of the song's readings on every source until one answers; a typed one is searched as typed", async () => {
    const { deps, queue, id } = stack();
    memeism(id);
    const tidal = "https://tidal.com/browse/track/456372158";
    const songs = vi.fn(async (q: string) => q.includes("memeism") ? []
      : [{ id: "rdAC68BzKVY", title: "【Vietsub】Aoris feat. Kasane Teto - memeism", channel: "Hành Hồng", duration: 160, thumbnail: "" }]);
    const catalogue = vi.fn(async (_source: string, q: string) => q.endsWith(" memeism")
      ? [{ id: "nb:456372158", title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158, pageUrl: tidal }] : []);
    deps.searchSongs = songs;
    deps.searchCatalogue = catalogue;
    const r = await songCandidates({ id: "q_mvEsO_yiM" }, "", deps);
    expect(songs.mock.calls).toEqual([["Aoris memeしい/重音テト"]]);
    expect(catalogue.mock.calls).toEqual([["soundcloud", "Aoris memeしい/重音テト"], ["soundcloud", "Aoris memeしい"], ["soundcloud", "Aoris memeism"]]);
    expect(r.rows).toEqual([
      { source: "youtube", name: "YouTube", id: "rdAC68BzKVY", title: "【Vietsub】Aoris feat. Kasane Teto - memeism", artists: ["Hành Hồng"], duration: 160 },
      { source: "soundcloud", name: "SoundCloud", id: "nb:456372158", title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158, pageUrl: tidal },
    ]);
    expect(r.readings).toEqual(["Aoris memeしい/重音テト", "Aoris memeしい", "Aoris memeism", "Aoris 重音テト"]);
    expect(store().requestsSince(0).map((x) => x.source)).toEqual(["youtube", "soundcloud", "soundcloud", "soundcloud"]);
    songs.mockClear();
    catalogue.mockClear();
    const typed = await songCandidates({ id: "q_mvEsO_yiM" }, "memeism", deps);
    expect([songs.mock.calls, catalogue.mock.calls]).toEqual([[["memeism"]], [["soundcloud", "memeism"]]]);
    expect(typed.readings).toEqual(["memeism"]);
    queue.stop();
  });

  it("a song with no other reading is searched once on each source, as before", async () => {
    lib.setLibraryForTest({ tracks: [track({ id: "abc", songId: "song:abc", artists: ["Artist"], addedAt: 1 })], playlists: [] });
    const { deps, queue } = stack();
    const songs = vi.fn(async () => []), catalogue = vi.fn(async () => []);
    deps.searchSongs = songs;
    deps.searchCatalogue = catalogue;
    expect(await songCandidates({ id: "abc" }, "", deps)).toEqual({ rows: [], readings: ["Artist Song"] });
    expect([songs.mock.calls, catalogue.mock.calls]).toEqual([[["Artist Song"]], [["soundcloud", "Artist Song"]]]);
    queue.stop();
  });

  it("Versions opened asks a matcher by the song's other readings until one answers, and the copy joins by its sound", async () => {
    const asked: string[] = [];
    const tidal: Matcher = pluginMatcher("nullbeat", async (sourceId, song) => {
      asked.push(song.title);
      return song.title === "memeism"
        ? [{ source: sourceId, copy: { source: sourceId, id: "nb:456372158", media: "sound" }, side: { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158, keys: [] } }]
        : [];
    });
    const { deps, queue, id } = stack({ matchers: [tidal], streamSources: ["soundcloud", "nullbeat"] });
    memeism(id);
    store().putPrint("youtube:q_mvEsO_yiM", print(1), 1);
    store().putPrint("nullbeat:nb:456372158", print(1), 1);
    expect(await copiesFor({ id: "q_mvEsO_yiM" }, deps, { ask: true })).toMatchObject({ asking: true, checking: [{ source: "nullbeat", name: "nullbeat" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toEqual(["memeしい/重音テト", "memeしい", "memeism"]);
    expect(rows("song:q_mvEsO_yiM")).toEqual(["nullbeat:nb:456372158 merged sound"]);
    expect(store().checkOf("youtube:q_mvEsO_yiM", "nullbeat")).toMatchObject({ found: true });
    expect((await copiesFor({ id: "q_mvEsO_yiM" }, deps)).copies.map((c) => [c.key, c.link])).toEqual([["youtube:q_mvEsO_yiM", undefined], ["nullbeat:nb:456372158", "exact"]]);
    queue.stop();
  });

  describe("a source that lists no length", () => {
    const FIX = join(__dirname, "../../test-fixtures/definitions/internet-archive");
    const json = (f: string) => JSON.parse(readFileSync(join(FIX, f), "utf8"));
    const BLUE_MOON = "78_blue-moon_johnny-long-and-his-orchestra-junie-mays-rodgers-hart_gbia0010739a";
    const archive = (u: URL) => new Response(JSON.stringify(
      u.pathname === "/advancedsearch.php" ? json("search.json") : u.pathname === `/metadata/${BLUE_MOON}` ? json("metadata.json") : json("metadata-unknown.json")),
      { headers: { "content-type": "application/json" } });
    const manifest = json("plugin/manifest.json");
    const ia = definitionRuntime(json("plugin/source.json"), {
      id: manifest.id, name: manifest.name, fetch: (async (u: any) => archive(new URL(String(u)))) as typeof fetch,
      settings: { get: () => undefined }, rows: manifest.settings, serverKey: undefined,
      storage: { get: () => undefined, set: () => {} }, markup: async () => ({ parseMarkup, readers }),
    }).handlers() as any;
    const youtube = (calls: MatchSide[]): Matcher => ({ source: "youtube", match: async (side) => {
      calls.push(side);
      return [{ source: "youtube", copy: { source: "youtube", id: "bm1", media: "both" },
                side: { title: "Blue Moon", artists: side.artists ?? [], duration: 177, keys: [] } }];
    } });
    const iaStack = (calls: MatchSide[]) => {
      const s = stack({ matchers: [youtube(calls)], streamSources: ["great-78"], playOrder: ["great-78", "youtube"] });
      (s.deps.plugin as any).mockImplementation(async (_src: string, id: string) => ({ ok: true, ...(await ia.resolveStream(id, { for: "play" })) }));
      const lengths: LengthDeps = { store: store(), identity: s.id, trackLength: lib.keepTrackLength, log: () => {},
                                    match: (songId) => { void s.queue.matchSong(songId, { priority: "play", ttl: 0 }); } };
      s.deps.length = (key, seconds) => { copyLength(key, seconds, lengths); };
      return { ...s, lengths };
    };

    it("its row is matched once its stream's length is known", async () => {
      const row = (await ia.search("blue moon", {})).tracks.find((t: any) => t.id === BLUE_MOON);
      expect(row.duration).toBeUndefined();
      const calls: MatchSide[] = [];
      const { deps, queue } = iaStack(calls);
      const r = await streamFor({ ...row, source: "great-78" }, {}, deps);
      expect(r).toMatchObject({ copy: { key: `great-78:${BLUE_MOON}` }, duration: 176.81 });
      await vi.advanceTimersByTimeAsync(0);
      expect(calls.map((c) => c.duration)).toEqual([176.81]);
      expect(store().storedCopy("great-78", BLUE_MOON)?.data.duration).toBe(176.81);
      expect(rows(`song:${BLUE_MOON}`)).toEqual([`great-78:${BLUE_MOON} merged own`, "youtube:bm1 merged likely"]);
      await streamFor({ ...row, source: "great-78" }, {}, deps);
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(1);
      queue.stop();
    });

    it("a library track gets its length from the decoder through song/length", async () => {
      const row = (await ia.search("blue moon", {})).tracks.find((t: any) => t.id === BLUE_MOON);
      lib.setLibraryForTest({ tracks: [track({ ...row, source: "great-78", duration: 0, songId: `song:${BLUE_MOON}`, addedAt: 1 })], playlists: [] });
      const calls: MatchSide[] = [];
      const { queue, lengths } = iaStack(calls);
      await queue.matchSong(`song:${BLUE_MOON}`, { priority: "add" });
      expect(calls).toHaveLength(0);
      expect(songLength({ id: BLUE_MOON, source: "great-78" }, `great-78:${BLUE_MOON}`, 176.8, lengths)).toEqual({ ok: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(lib.trackById(BLUE_MOON)?.duration).toBe(176.8);
      expect(calls.map((c) => c.duration)).toEqual([176.8]);
      expect(rows(`song:${BLUE_MOON}`)).toEqual(["youtube:bm1 merged likely"]);
      expect(songLength({ id: BLUE_MOON, source: "great-78" }, `great-78:${BLUE_MOON}`, 180, lengths)).toEqual({ ok: false });
      expect(lib.trackById(BLUE_MOON)?.duration).toBe(176.8);
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(1);
      queue.stop();
    });
  });
});

describe("a linked music video is a version of its own", () => {
  const MV = "mvmvmvmvmv1";
  const link = (o: Partial<StoredLink> & { data?: Partial<StoredLink["data"]> } = {}): StoredLink => ({
    songId: "s1", source: "youtube", id: MV, map: [{ from: 0, to: 180, videoAt: 20 }], ...o,
    data: { how: "counterpart", state: "linked", at: 1, title: "Song (Official Music Video)", duration: 260, ...o.data },
  });
  const withLinks = (links: StoredLink[], o: Setup = {}) =>
    ({ ...setup({ tracks: [track({ id: "abc", songId: "s1" })], ...o }), videoLinks: (songId: string) => links.filter((l) => l.songId === songId) });

  it("Versions lists the linked video apart from the copies", async () => {
    const r = await copiesFor({ id: "abc" }, withLinks([link(), link({ source: "file", id: "/v/song.mkv" })]));
    expect(r.copies.map((c) => c.key)).toEqual(["youtube:abc"]);
    expect(r.videos).toEqual([{ key: `link:youtube:${MV}`, source: "youtube", name: "YouTube", title: "Song (Official Music Video)",
                                duration: 260 }]);
  });

  it("a video the song already has as a copy is listed once", async () => {
    const d = withLinks([link()], { rows: [stored("s1", "youtube", MV)] });
    const r = await copiesFor({ id: "abc" }, d);
    expect(r.copies.map((c) => c.key)).toContain(`youtube:${MV}`);
    expect(r.videos).toBeUndefined();
  });

  it("picking it plays the video's own sound, unheard by the matchers", async () => {
    const d = withLinks([link()], { printed: [] });
    const r = await streamFor({ id: "abc" }, { pick: `link:youtube:${MV}` }, d);
    expect(r).toMatchObject({ ok: true, url: `https://yt/${MV}`, copy: { key: `link:youtube:${MV}`, kind: "stream", source: "youtube",
                                                                          id: MV, name: "YouTube" }, reportAs: MV });
    expect(r).not.toHaveProperty("listen");
    expect(d.youtube).toHaveBeenCalledWith(MV, false);
  });

  it("a pick of a link the song does not have plays the song", async () => {
    const r = await streamFor({ id: "abc" }, { pick: "link:youtube:zzzzzzzzzzz" }, withLinks([link()]));
    expect(r).toMatchObject({ ok: true, copy: { key: "youtube:abc" } });
  });
});

describe("Add + download's wait", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("ends when matching does, or at the play's 2 s", async () => {
    vi.useFakeTimers();
    let ended = false;
    void addMatchWait(new Promise(() => {})).then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(PLAY_MATCH_MS - 1);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toBe(true);
    await expect(addMatchWait(Promise.reject(new Error("x")))).resolves.toBeUndefined();
  });
});

describe("a station", () => {
  it("plays its own stream: no copies looked for, no merge, no listen, no length, no level read", async () => {
    const d = setup({ streamSources: ["radio"], plugin: async (_s: string, id: string) => ({ ok: true, url: `http://radio/${id}`, live: true }) });
    const streamPair = vi.fn(async () => {});
    const length = vi.fn();
    const r = await streamFor({ id: "rb:1", source: "radio", title: "Jazz FM", live: true }, {}, { ...d, streamPair, length });
    expect(r).toMatchObject({ ok: true, url: "http://radio/rb:1", live: true });
    expect((r as any).listen).toBeUndefined();
    expect(d.match).not.toHaveBeenCalled();
    expect(d.identity.played).not.toHaveBeenCalled();
    expect(streamPair).not.toHaveBeenCalled();
    expect(length).not.toHaveBeenCalled();
  });
  it("found live by its stream's answer is not listened to, measured or given a length", async () => {
    const d = setup({ streamSources: ["web"], plugin: async () => ({ ok: true, url: "http://radio/s", duration: 5, live: true }) });
    const streamPair = vi.fn(async () => {});
    const length = vi.fn();
    const r = await streamFor({ id: "w1", source: "web", title: "A page" }, {}, { ...d, streamPair, length });
    expect(r).toMatchObject({ live: true });
    expect((r as any).listen).toBeUndefined();
    expect(streamPair).not.toHaveBeenCalled();
    expect(length).not.toHaveBeenCalled();
  });
  it("keeps live and drops a length on the track a call names", () => {
    expect(songTrackOf({ id: "x", live: true, duration: 30 })).toEqual({ id: "x", live: true });
  });
});
