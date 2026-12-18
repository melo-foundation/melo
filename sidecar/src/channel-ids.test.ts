import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("./settings", async (orig) => ({
  ...(await orig<typeof import("./settings")>()),
  loadSettings: () => ({ ui: { thumbQuality: "medium" } }),
  localePref: () => ({ hl: "en", gl: "US" }),
}));

import { parseSearchResponse, parseMusicSearch, parseNextResponse, firstChannelId } from "./innertube";
import * as lib from "./library";
import { runBackfill, stopBackfill, channelAnswerOf, type BackfillDeps, type ChannelAnswer } from "./channel-backfill";

const fixture = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "test-fixtures", "ytm", name + ".json"), "utf-8"));

const OAC = "UCUDVBtnOQi4c7E8jebpjc9Q";
const ch = (n: number) => "UC" + String(n).padStart(22, "x");

describe("channel ids in results", () => {
  it("a YouTube video row keeps its owner's channel", () => {
    const r = parseSearchResponse({ contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [
      { itemSectionRenderer: { contents: [{ videoRenderer: {
        videoId: "6hzrDeceEKc", title: { runs: [{ text: "Wonderwall" }] },
        ownerText: { runs: [{ text: "Oasis", navigationEndpoint: { browseEndpoint: { browseId: OAC, canonicalBaseUrl: "/channel/" + OAC } } }] },
        lengthText: { simpleText: "4:39" },
      } }] } },
    ] } } } } });
    expect(r.results[0]).toMatchObject({ id: "6hzrDeceEKc", channel: "Oasis", channelId: OAC });
  });

  it("a lockup keeps the channel its avatar links to, and a mix has none", () => {
    const lockup = (avatar: boolean) => ({
      lockupViewModel: { contentId: "vid1", contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
        metadata: { lockupMetadataViewModel: { title: { content: "A song" },
          ...(avatar ? { image: { decoratedAvatarViewModel: { rendererContext: { commandContext: { onTap: {
            innertubeCommand: { browseEndpoint: { browseId: OAC } } } } } } } } : {}),
          metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "Oasis" } }] }] } } } } },
    });
    const next = (item: object) => ({ contents: { twoColumnWatchNextResults: { secondaryResults: { secondaryResults: { results: [item] } } } } });
    expect(parseNextResponse(next(lockup(true))).suggestions[0].channelId).toBe(OAC);
    expect(parseNextResponse(next(lockup(false))).suggestions[0].channelId).toBeUndefined();
    expect(firstChannelId({ a: [{ browseEndpoint: { browseId: "VLPL123" } }] })).toBe("");
  });

  it("a YouTube Music song keeps an id per artist, the first as its channel", () => {
    const r = parseMusicSearch(fixture("search-songs"));
    const t = r.results[1];
    expect(t.artistIds?.length).toBe(t.artists?.length);
    expect(t.artistIds?.every((x) => /^UC[\w-]{22}$/.test(x))).toBe(true);
    expect(t.channelId).toBe(t.artistIds?.[0]);
  });
});

describe("library channel ids", () => {
  const base = (id: string, channel: string, extra: object = {}) => ({ id, title: id, channel, duration: 1, thumbnail: "", ...extra });
  beforeEach(() => lib.setLibraryForTest({ tracks: [], playlists: [] }));

  it("an added track keeps a channel id and drops one that is not", () => {
    lib.addTrack(base("aaaaaaaaaaa", "Oasis", { channelId: OAC, artistIds: [OAC] }));
    lib.addTrack(base("bbbbbbbbbbb", "X", { channelId: "nope", artistIds: ["nope"] }));
    const [a, b] = lib.getLibrary().tracks;
    expect(a).toMatchObject({ channelId: OAC, artistIds: [OAC] });
    expect(b.channelId).toBeUndefined();
    expect(b.artistIds).toBeUndefined();
  });

  it("adding a track again fills the id an old entry lacked", () => {
    lib.setLibraryForTest({ tracks: [{ ...base("aaaaaaaaaaa", "Oasis"), downloaded: false, addedAt: 1 }], playlists: [] });
    lib.addTrack(base("aaaaaaaaaaa", "Oasis", { channelId: OAC }));
    expect(lib.getLibrary().tracks[0].channelId).toBe(OAC);
  });

  it("adding a track again never rewrites its title or artist", () => {
    lib.setLibraryForTest({ tracks: [{ ...base("aaaaaaaaaaa", "Kikuo"), title: "Histrionic", downloaded: false, addedAt: 1 }], playlists: [] });
    lib.addTrack(base("aaaaaaaaaaa", "きくお", { title: "Butaisei Nanika" }));
    expect(lib.getLibrary().tracks[0]).toMatchObject({ title: "Histrionic", channel: "Kikuo" });
    lib.setLibraryForTest({ tracks: [{ ...base("bbbbbbbbbbb", ""), title: "", downloaded: false, addedAt: 1 }], playlists: [] });
    lib.addTrack(base("bbbbbbbbbbb", "Oasis", { title: "Wonderwall" }));
    expect(lib.getLibrary().tracks[0]).toMatchObject({ title: "Wonderwall", channel: "Oasis" });
  });

  it("a name gives an id only when the library pairs it with one id", () => {
    lib.setLibraryForTest({ tracks: [
      { ...base("a1aaaaaaaaa", "Oasis", { channelId: OAC }), downloaded: false, addedAt: 1 },
      { ...base("a2aaaaaaaaa", "oasis ", { channelId: OAC }), downloaded: false, addedAt: 1 },
      { ...base("b1aaaaaaaaa", "Mix", { channelId: ch(1) }), downloaded: false, addedAt: 1 },
      { ...base("b2aaaaaaaaa", "Mix", { channelId: ch(2) }), downloaded: false, addedAt: 1 },
    ], playlists: [] });
    expect(lib.channelIdForName("Oasis")).toBe(OAC);
    expect(lib.channelIdForName("Mix")).toBe("");
    expect(lib.channelIdForName("Nobody")).toBe("");
  });
});

describe("channel backfill", () => {
  const entry = (id: string, extra: Partial<lib.LibraryTrack> = {}): lib.LibraryTrack =>
    ({ id, title: id, channel: "C " + id, duration: 1, thumbnail: "", downloaded: true, addedAt: 1, ...extra });

  function fake(tracks: lib.LibraryTrack[], answers: Record<string, ChannelAnswer>, opts: { busyFor?: number; onAsk?: (v: string) => void } = {}) {
    const asked: string[] = [];
    let saves = 0, busy = opts.busyFor ?? 0;
    const saved: string[] = [];
    const deps: BackfillDeps = {
      tracks: () => tracks,
      lookup: async (v) => { asked.push(v); opts.onAsk?.(v); return answers[v] ?? { kind: "later" }; },
      mark: (id, c) => { const t = tracks.find((x) => x.id === id)!; if (c) t.channelId = c; t.channelChecked = 1; },
      save: () => { saves++; saved.push(JSON.stringify(tracks)); },
      changed: () => {},
      busy: () => busy-- > 0,
      sleep: async () => {},
    };
    return { deps, asked, saves: () => saves, saved };
  }

  it("fills found ids, marks gone videos, skips what is done and what is not YouTube", async () => {
    const tracks = [entry("v1aaaaaaaaa"), entry("v2aaaaaaaaa"), entry("v3aaaaaaaaa", { channelId: OAC }),
                    entry("v4aaaaaaaaa", { channelChecked: 5 }), entry("local-x"), entry("local-y", { youtubeId: "v5aaaaaaaaa" })];
    const f = fake(tracks, { v1aaaaaaaaa: { kind: "found", channelId: ch(1) }, v2aaaaaaaaa: { kind: "gone" },
                             v5aaaaaaaaa: { kind: "found", channelId: ch(5) } });
    const r = await runBackfill(f.deps);
    expect(f.asked).toEqual(["v1aaaaaaaaa", "v2aaaaaaaaa", "v5aaaaaaaaa"]);
    expect(r).toMatchObject({ asked: 3, found: 2, gone: 1, later: 0, stopped: false });
    expect(tracks[0].channelId).toBe(ch(1));
    expect(tracks[1]).toMatchObject({ channelChecked: 1 });
    expect(tracks[1].channelId).toBeUndefined();
    expect(tracks[5].channelId).toBe(ch(5));
    expect(f.saves()).toBe(2);
  });

  it("never asks again about a video that is gone", async () => {
    const tracks = [entry("v1aaaaaaaaa")];
    const f = fake(tracks, { v1aaaaaaaaa: { kind: "gone" } });
    await runBackfill(f.deps);
    await runBackfill(f.deps);
    expect(f.asked).toEqual(["v1aaaaaaaaa"]);
  });

  it("an unanswered video is asked again on the next run", async () => {
    const tracks = [entry("v1aaaaaaaaa")];
    const answers: Record<string, ChannelAnswer> = {};
    const f = fake(tracks, answers);
    await runBackfill(f.deps);
    expect(tracks[0].channelChecked).toBeUndefined();
    answers.v1aaaaaaaaa = { kind: "found", channelId: ch(1) };
    await runBackfill(f.deps);
    expect(f.asked).toEqual(["v1aaaaaaaaa", "v1aaaaaaaaa"]);
    expect(tracks[0].channelId).toBe(ch(1));
  });

  it("three unanswered in a row stop the run", async () => {
    const tracks = ["a", "b", "c", "d", "e"].map((x) => entry(x.repeat(11)));
    const f = fake(tracks, {});
    const r = await runBackfill(f.deps);
    expect(r.stopped).toBe(true);
    expect(f.asked.length).toBe(3);
  });

  it("an interrupted run resumes where it stopped, from what was saved", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `v${String(i).padStart(2, "0")}aaaaaaaa`);
    const answers = Object.fromEntries(ids.map((v, i) => [v, { kind: "found", channelId: ch(i) } as ChannelAnswer]));
    const tracks = ids.map((v) => entry(v));
    const f = fake(tracks, answers, { onAsk: (v) => { if (v === ids[14]) stopBackfill(); } });
    const first = await runBackfill(f.deps);
    expect(first.stopped).toBe(true);
    const reloaded: lib.LibraryTrack[] = JSON.parse(f.saved[f.saved.length - 1]);
    expect(reloaded.filter((t) => t.channelId).length).toBe(15);
    const g = fake(reloaded, answers);
    const second = await runBackfill(g.deps);
    expect(g.asked).toEqual(ids.slice(15));
    expect(second).toMatchObject({ found: 10, stopped: false });
    expect(reloaded.every((t, i) => t.channelId === ch(i))).toBe(true);
  });

  it("waits while a track is starting to play", async () => {
    const tracks = [entry("v1aaaaaaaaa")];
    const f = fake(tracks, { v1aaaaaaaaa: { kind: "found", channelId: ch(1) } }, { busyFor: 3 });
    let slept = 0;
    f.deps.sleep = async () => { slept++; };
    await runBackfill(f.deps);
    expect(slept).toBe(3);
    expect(tracks[0].channelId).toBe(ch(1));
  });

  it("a gone video takes the one id its channel name pairs with", async () => {
    const tracks = [entry("v1aaaaaaaaa")];
    const f = fake(tracks, { v1aaaaaaaaa: { kind: "gone" } });
    f.deps.byName = (n) => (n === "C v1aaaaaaaaa" ? ch(9) : "");
    await runBackfill(f.deps);
    expect(tracks[0].channelId).toBe(ch(9));
  });

  it("asks about the newest entries first, the ones the Library shows at the top", async () => {
    const tracks = [entry("v1aaaaaaaaa", { addedAt: 1 }), entry("v2aaaaaaaaa", { addedAt: 3 }),
                    entry("v3aaaaaaaaa", { addedAt: 2 })];
    const found = { kind: "found", channelId: ch(1) } as ChannelAnswer;
    const f = fake(tracks, { v1aaaaaaaaa: found, v2aaaaaaaaa: found, v3aaaaaaaaa: found });
    await runBackfill(f.deps);
    expect(f.asked).toEqual(["v2aaaaaaaaa", "v3aaaaaaaaa", "v1aaaaaaaaa"]);
  });

  it("the first answer reaches the Library at once, later ones every 10", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `v${String(i).padStart(2, "0")}aaaaaaaa`);
    const tracks = ids.map((v) => entry(v));
    const answers = Object.fromEntries(ids.map((v, i) => [v, { kind: "found", channelId: ch(i) } as ChannelAnswer]));
    const f = fake(tracks, answers);
    const seen: number[] = [];
    f.deps.changed = () => { seen.push(tracks.filter((t) => t.channelId).length); };
    await runBackfill(f.deps);
    expect(seen).toEqual([1, 11, 12]);
  });
});

describe("the player answer", () => {
  it("reads the channel even when the video does not play, and tells gone from no answer", () => {
    expect(channelAnswerOf(200, { playabilityStatus: { status: "UNPLAYABLE" }, videoDetails: { channelId: OAC } }))
      .toEqual({ kind: "found", channelId: OAC });
    expect(channelAnswerOf(200, { playabilityStatus: { status: "ERROR", reason: "Video unavailable" } })).toEqual({ kind: "gone" });
    expect(channelAnswerOf(200, { playabilityStatus: { status: "LOGIN_REQUIRED", reason: "This video is private" } })).toEqual({ kind: "gone" });
    expect(channelAnswerOf(200, { playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you're not a bot" } })).toEqual({ kind: "later" });
    expect(channelAnswerOf(429, null)).toEqual({ kind: "later" });
    expect(channelAnswerOf(503, {})).toEqual({ kind: "later" });
  });
});
