import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { Identity, type Found, type IdentitySettings, type MatchCall, type Matcher } from "./identity";
import type { Print } from "./fingerprint";
import type { MatchSide, Recording } from "./match";
import type { SongDescription } from "./model";
import { MATCH_RULES } from "./match";
import { findVideo, pictureMatchers, type FindDeps } from "./video-find";
import { youtubeVideoMatcher } from "./youtube-match";
import { BROWSE_CAP, DAILY_CAP, BACKGROUND_GAP_MS, FAILED_RETRY_MS, MATCH_TIMEOUT_MS, MatchQueue, MISS_TTL_MS, OPEN_GAP_MS, PAGE_MATCH_MS, pluginMatcher, pluginVideoMatcher,
         listTracksAdded, resolveDescriptions, type MatchDeps } from "./matching";

const DAY = 86_400_000;
const X = "USRC17607839";
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Song", channel: "A", artists: ["A"], duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
const found = (source: string, id: string, extra: Partial<MatchSide> = {}): Found => ({
  source, copy: { source, id, media: "sound" }, side: { title: "Song", artists: ["A"], duration: 201, keys: [], ...extra },
});

interface Fake extends Matcher { calls: Array<{ title: string; at: number }> }
function print(seed: number, frames = 400): Print {
  let x = seed >>> 0 || 1;
  const raw = Array.from({ length: frames }, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; });
  return { duration: 200, raw, compressed: `p${seed}` };
}
function coverOf(raw: number[], seed = 7): number[] {
  let x = seed;
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
  return raw.map((v) => { let mask = 0; for (let i = 0; i < 4; i++) mask |= 1 << (next() % 32); return (v ^ mask) >>> 0; });
}
function fake(source: string, answer: (side: MatchSide) => Found[] | Promise<Found[]> = () => [], delayMs = 0): Fake {
  const calls: Fake["calls"] = [];
  return {
    source, calls,
    async match(side) {
      calls.push({ title: side.title, at: Date.now() });
      if (delayMs) await new Promise((ok) => setTimeout(ok, delayMs));
      return answer(side);
    },
  };
}

describe("when matching runs", () => {
  let settings: IdentitySettings;
  let busy = false;
  let matchers: Matcher[] = [];
  let paused = new Set<string>();
  let queue: MatchQueue | undefined;
  const logs: string[] = [];
  const store = () => lib.songStore();
  const identity = () => new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: (m) => logs.push(m) });
  const make = (id = identity(), more: Partial<MatchDeps> = {}) => {
    const d: MatchDeps = {
      matchers: () => matchers, identity: id, settings: () => settings, busy: () => busy,
      checks: store(), now: () => Date.now(), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: (m) => logs.push(m),
      paused: (source) => paused.has(source), ...more,
    };
    return queue = new MatchQueue(d);
  };
  const many = (n: number) => lib.setLibraryForTest({
    tracks: Array.from({ length: n }, (_, i) => t(`t${i}`, { title: `Song ${i}`, addedAt: n - i })), playlists: [] });
  const rows = (songId: string) => store().copiesOfSong(songId).map((c) => `${c.source}:${c.id} ${c.state}`);

  beforeEach(() => {
    vi.useFakeTimers({ now: 10 * DAY });
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    busy = false;
    matchers = [];
    paused = new Set();
    logs.length = 0;
    lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
  });
  afterEach(() => {
    queue?.stop();
    queue = undefined;
    lib.closeLibrary();
    vi.useRealTimers();
  });

  it("adding a track asks each matcher once", async () => {
    const sc = fake("soundcloud", () => [found("soundcloud", "sc:1")]), bc = fake("bandcamp");
    matchers = [sc, bc];
    const q = make();
    await q.matchSong("song:a", { priority: "add" });
    expect([sc.calls.length, bc.calls.length]).toEqual([1, 1]);
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged"]);
    await q.matchSong("song:a", { priority: "add" });
    expect([sc.calls.length, bc.calls.length]).toEqual([1, 1]);
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: true });
    expect(store().checkOf("youtube:a", "bandcamp")).toMatchObject({ found: false });
  });

  it("a song with no length and no trusted key asks no matcher", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { duration: 0 })], playlists: [] });
    const sc = fake("soundcloud", () => [found("soundcloud", "sc:1")]);
    matchers = [sc];
    const q = make();
    await q.matchSong("song:a", { priority: "play" });
    expect(sc.calls).toHaveLength(0);
    expect(store().checkOf("youtube:a", "soundcloud")).toBeUndefined();
    store().addKey("song:a", { kind: "isrc", value: X, how: "declared", copy: "youtube:a" });
    await q.matchSong("song:a", { priority: "play" });
    expect(sc.calls).toHaveLength(1);
  });

  describe("an ISRC an uploader typed", () => {
    const upload = () => found("soundcloud", "sc:1", { artistsMayBeUploaders: true,
                                                      keys: [{ kind: "isrc", value: X, how: "declared", copy: "soundcloud:sc:1" }] });
    const keyOf = () => store().keysOfSong("song:a").find((k) => k.kind === "isrc");
    const run = async (answer: { title: string; artists: string[]; duration?: number } | null | "fail") => {
      const asked: string[] = [];
      matchers = [fake("soundcloud", () => [upload()])];
      await make(identity(), { isrcRecord: async (code) => { asked.push(code); if (answer === "fail") throw new Error("Deezer HTTP 503"); return answer; } })
        .matchSong("song:a", { priority: "add" });
      return asked;
    };

    it("is looked up: agreeing words keep it whole", async () => {
      expect(await run({ title: "Song", artists: ["A"], duration: 200 })).toEqual([X]);
      expect(keyOf()).toMatchObject({ value: X, how: "declared" });
    });

    it("naming another song, it leaves the copy", async () => {
      await run({ title: "Other", artists: ["B"], duration: 200 });
      expect(keyOf()).toBeUndefined();
      expect(logs.join("\n")).toMatch(/isrc USRC17607839 of soundcloud:sc:1 names another song/);
    });

    it("unanswered, it counts as a guess", async () => {
      for (const answer of [null, "fail"] as const) {
        lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
        await run(answer);
        expect(keyOf()).toMatchObject({ value: X, how: "inferred" });
      }
    });

    it("one a source's manifest calls its uploaders' arrives a guess, and agreeing words make it whole", async () => {
      matchers = [fake("bandcamp", () => [found("bandcamp", "bc:1", { keysByUploader: true,
        keys: [{ kind: "isrc", value: X, how: "inferred", copy: "bandcamp:bc:1" }] })])];
      const asked: string[] = [];
      await make(identity(), { isrcRecord: async (code) => { asked.push(code); return { title: "Song", artists: ["A"], duration: 200 }; } })
        .matchSong("song:a", { priority: "add" });
      expect(asked).toEqual([X]);
      expect(keyOf()).toMatchObject({ value: X, how: "declared" });
    });

    it("a catalogue's own ISRC is not looked up", async () => {
      const asked: string[] = [];
      matchers = [fake("nullbeat", () => [found("nullbeat", "nb:1", { keys: [{ kind: "isrc", value: X, how: "declared", copy: "nullbeat:nb:1" }] })])];
      await make(identity(), { isrcRecord: async (code) => { asked.push(code); return null; } }).matchSong("song:a", { priority: "add" });
      expect(asked).toEqual([]);
      expect(keyOf()).toMatchObject({ value: X, how: "declared" });
    });
  });

  it("a song on its producer's channel joins a SoundCloud upload with the producer appended to its title", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { title: "まにまに / 初音ミク", channel: "r-906", artists: undefined, duration: 269 })],
                            playlists: [] });
    matchers = [fake("soundcloud", () => [
      found("soundcloud", "sc:1", { title: "r-906 - まにまに / 初音ミク (slowstoop Remix)", artists: ["r-906, slowstoop"], duration: 170 }),
      found("soundcloud", "sc:2", { title: "まにまに   初音ミク  r-906", artists: [":>"], duration: 269 }),
    ])];
    await make().matchSong("song:a", { priority: "add" });
    expect(rows("song:a")).toEqual(["soundcloud:sc:2 merged"]);
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: true });
  });

  it("a matcher's copy that agrees with a copy the song holds is merged, and the check is a hit", async () => {
    lib.setLibraryForTest({ tracks: [t("7Ucwpeg9iXM", { title: "DREAMMODE / Otomachi Una, Kaai Yuki", artists: undefined, channel: "Atena", duration: 144 })],
                            playlists: [] });
    store().putCopy({ songId: "song:7Ucwpeg9iXM", source: "soundcloud", id: "sc:2196744787", state: "merged", used: 1,
                      link: { kind: "sound", why: "fingerprint", at: 1 },
                      data: { title: "Atena - どりーむもーど (DREAMMODE) feat. Otomachi Una & Kaai Yuki", artists: ["Atena feat. 音街ウナ・歌愛ユキ"], duration: 142 } });
    matchers = [fake("nullbeat", () => [
      found("nullbeat", "nb:9", { title: "Another Song", artists: ["Atena"], duration: 142 }),
      found("nullbeat", "nb:464639109", { title: "どりーむもーど [Hi-Res]", artists: [], channel: "Atena", duration: 142 }),
    ])];
    await make().matchSong("song:7Ucwpeg9iXM", { priority: "add" });
    expect(rows("song:7Ucwpeg9iXM")).toEqual(["soundcloud:sc:2196744787 merged", "nullbeat:nb:464639109 merged"]);
    expect(store().checkOf("youtube:7Ucwpeg9iXM", "nullbeat")).toMatchObject({ found: true });
  });

  it("a matcher's copy whose words differ joins by a strict sound match, and the check is a hit", async () => {
    lib.setLibraryForTest({ tracks: [t("SHf0h8TEBlQ", { title: "MIRINAE", artists: ["TAK", "Zekk"], duration: 258 })], playlists: [] });
    store().putPrint("youtube:SHf0h8TEBlQ", print(1), 1);
    store().putPrint("nullbeat:nb:494309715", print(1), 1);
    const mirinae = () => [found("nullbeat", "nb:494309715", { title: "MIRINAE", artists: ["HIRO"], duration: 254 })];
    matchers = [fake("nullbeat", mirinae)];
    await make().matchSong("song:SHf0h8TEBlQ", { priority: "add" });
    expect(rows("song:SHf0h8TEBlQ")).toEqual(["nullbeat:nb:494309715 merged"]);
    expect(store().copiesOfSong("song:SHf0h8TEBlQ")[0].link).toMatchObject({ kind: "sound", why: "fingerprint" });
    expect(store().checkOf("youtube:SHf0h8TEBlQ", "nullbeat")).toMatchObject({ found: true });
    lib.setLibraryForTest({ tracks: [t("b", { title: "MIRINAE", artists: ["TAK", "Zekk"], duration: 258 })], playlists: [] });
    store().putPrint("youtube:b", print(1), 1);
    store().putPrint("nullbeat:nb:2", { ...print(1), raw: coverOf(print(1).raw) }, 1);
    matchers = [fake("nullbeat", () => [found("nullbeat", "nb:2", { title: "MIRINAE", artists: ["HIRO"], duration: 254 })])];
    await make().matchSong("song:b", { priority: "add" });
    expect(rows("song:b")).toEqual([]);
    expect(store().checkOf("youtube:b", "nullbeat")).toMatchObject({ found: false });
  });

  it("a matcher's copy more than 3 s from the song is held for its print, and the song's heads are asked for", async () => {
    const asked: string[] = [];
    matchers = [fake("soundcloud", () => [found("soundcloud", "sc:1", { duration: 206 })])];
    const joined: string[] = [];
    const id = new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: (m) => logs.push(m),
                              hear: (songId) => { asked.push(songId); }, joined: (songId, copy) => { joined.push(`${songId} ${copy}`); } });
    await make(id).matchSong("song:a", { priority: "add" });
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 offered"]);
    expect(asked).toEqual(["song:a"]);
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: true });
    await make(id).matchSong("song:a", { priority: "add" });
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 offered"]);
    id.heard("youtube:a", print(1));
    expect(id.heard("soundcloud:sc:1", print(1))).toBe("merged");
    expect(store().copiesOfSong("song:a")[0].link).toMatchObject({ kind: "sound", why: "fingerprint" });
    expect(joined).toEqual(["song:a soundcloud:sc:1"]);
  });

  it("a miss recorded under older matching rules is asked again; a hit is not", async () => {
    const sc = fake("soundcloud"), bc = fake("bandcamp");
    matchers = [sc, bc];
    store().noteCheck("youtube:a", "soundcloud", false, Date.now(), MATCH_RULES - 1);
    store().noteCheck("youtube:a", "bandcamp", true, Date.now(), MATCH_RULES - 1);
    await make().matchSong("song:a", { priority: "add" });
    expect([sc.calls.length, bc.calls.length]).toEqual([1, 0]);
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: false, rules: MATCH_RULES });
  });

  it("a miss recorded by a build with newer matching rules is asked again too: the rules never fall", async () => {
    const sc = fake("soundcloud");
    matchers = [sc];
    store().noteCheck("youtube:a", "soundcloud", false, Date.now(), MATCH_RULES + 1);
    await make().matchSong("song:a", { priority: "add" });
    expect(sc.calls.length).toBe(1);
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: false, rules: MATCH_RULES });
  });

  it("misses noted under the first matching rules are asked again when Versions opens and at a play, within the cap", async () => {
    many(2);
    const sc = fake("soundcloud");
    matchers = [sc];
    for (const copy of ["youtube:t0", "youtube:t1"]) store().noteCheck(copy, "soundcloud", false, Date.now(), 1);
    const q = make();
    const ask = q.askOnOpen("song:t0");
    expect(ask).toBeDefined();
    await ask;
    expect(sc.calls.map((c) => c.title)).toEqual(["Song 0"]);
    expect(store().checkOf("youtube:t0", "soundcloud")).toMatchObject({ found: false, rules: MATCH_RULES });
    q.stop();
    for (let i = 0; i < DAILY_CAP; i++) store().noteRequest("soundcloud", Date.now() - 60_000);
    await make().matchSong("song:t1", { priority: "play" });
    expect(sc.calls).toHaveLength(1);
  });

  it("Versions opened twice within a minute asks once; opened after asks again", async () => {
    const sc = fake("soundcloud");
    matchers = [sc];
    const q = make();
    await q.askOnOpen("song:a");
    expect(sc.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + OPEN_GAP_MS - 1000);
    expect(q.askOnOpen("song:a")).toBeUndefined();
    expect(sc.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1000);
    const again = q.askOnOpen("song:a");
    expect(again).toBeDefined();
    await again;
    expect(sc.calls).toHaveLength(2);
    vi.setSystemTime(Date.now() + OPEN_GAP_MS);
    await q.matchSong("song:a", { priority: "play" });
    expect(sc.calls).toHaveLength(2);
  });

  it("Versions asks again a source that found nothing under these rules or failed, at most once a minute; a hit is left alone", async () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "B" })], playlists: [] });
    const sc = fake("soundcloud"), bc = fake("bandcamp");
    matchers = [sc, bc];
    store().noteCheck("youtube:a", "soundcloud", false, Date.now() - 2 * 60_000, MATCH_RULES);
    store().noteFailed("youtube:a", "bandcamp", Date.now() - 2 * 60_000);
    store().noteCheck("youtube:b", "soundcloud", true, Date.now() - 20 * 60_000, MATCH_RULES);
    store().noteCheck("youtube:b", "bandcamp", true, Date.now() - 20 * 60_000, MATCH_RULES);
    const q = make();
    expect(q.openSources("song:a")).toEqual([]);
    const ask = q.askOnOpen("song:a");
    expect(q.openSources("song:a")).toEqual(["soundcloud", "bandcamp"]);
    await ask;
    expect([sc.calls.length, bc.calls.length]).toEqual([1, 1]);
    expect(q.openSources("song:a")).toEqual([]);
    expect(q.askOnOpen("song:a")).toBeUndefined();
    expect(q.askOnOpen("song:b")).toBeUndefined();
    vi.setSystemTime(Date.now() + OPEN_GAP_MS);
    const again = q.askOnOpen("song:a");
    expect(again).toBeDefined();
    await again;
    expect([sc.calls.length, bc.calls.length]).toEqual([2, 2]);
  });

  it("Versions asks a resting source; a play does not", async () => {
    const sc = fake("soundcloud", () => { throw new Error("offline"); });
    matchers = [sc];
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "B" }), t("c", { title: "C" }), t("d", { title: "D" })], playlists: [] });
    const q = make();
    for (const s of ["song:a", "song:b", "song:c"]) await q.matchSong(s, { priority: "play" });
    expect(sc.calls).toHaveLength(3);
    expect(logs.some((l) => l.includes("soundcloud is not answering"))).toBe(true);
    await q.matchSong("song:d", { priority: "play" });
    expect(sc.calls).toHaveLength(3);
    expect(q.askOnOpen("song:d")).toBeDefined();
    await q.askOnOpen("song:d");
    expect(sc.calls).toHaveLength(4);
    expect(q.askOnOpen("song:d")).toBeUndefined();
    vi.setSystemTime(Date.now() + OPEN_GAP_MS);
    await q.askOnOpen("song:d");
    expect(sc.calls).toHaveLength(5);
  });

  it("an open ask joining a waiting play, and a play joining a waiting open ask, are both asked once", async () => {
    for (const first of ["play", "open"] as const) {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "B" }), t("c", { title: "C" })], playlists: [] });
      const gates: Array<() => void> = [];
      const sc = fake("soundcloud", (side) => side.title === "Song" ? [] : new Promise<Found[]>((ok) => gates.push(() => ok([]))));
      matchers = [sc];
      const q = make();
      store().noteCheck("youtube:a", "soundcloud", false, Date.now() - 15 * 60_000, MATCH_RULES);
      const busy = [q.matchSong("song:b", { priority: "play" }), q.matchSong("song:c", { priority: "play" })];
      await vi.advanceTimersByTimeAsync(0);
      const asks = first === "play"
        ? [q.matchSong("song:a", { priority: "play" }), q.askOnOpen("song:a")]
        : [q.askOnOpen("song:a"), q.matchSong("song:a", { priority: "play" })];
      expect(asks[first === "play" ? 1 : 0], first).toBeDefined();
      for (const g of gates.splice(0)) g();
      await Promise.all([...busy, ...asks]);
      expect(sc.calls.map((c) => c.title), first).toEqual(["B", "C", "Song"]);
      q.stop();
      sc.calls.length = 0;
    }
  });

  it("a source the song already has a copy on is not asked", async () => {
    const yt = fake("youtube"), sc = fake("soundcloud");
    matchers = [yt, sc];
    await make().matchSong("song:a", { priority: "add" });
    expect([yt.calls.length, sc.calls.length]).toEqual([0, 1]);
  });

  it("a miss is not asked again within a day", async () => {
    const sc = fake("soundcloud");
    matchers = [sc];
    const q = make();
    await q.matchSong("song:a", { priority: "add" });
    vi.setSystemTime(Date.now() + MISS_TTL_MS - 1000);
    await q.matchSong("song:a", { priority: "play" });
    expect(sc.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1000);
    await q.matchSong("song:a", { priority: "play" });
    expect(sc.calls).toHaveLength(2);
  });

  it("a matcher that throws or times out is a failed ask, not a miss: nothing asks again within a minute, a play does after", async () => {
    let fail: "throw" | "hang" | "" = "throw";
    const sc = fake("soundcloud", () => {
      if (fail === "throw") throw new Error("offline");
      if (fail === "hang") return new Promise<Found[]>(() => {});
      return [];
    });
    matchers = [sc];
    const q = make();
    await q.matchSong("song:a", { priority: "play" });
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: false, fails: 1 });
    await q.matchSong("song:a", { priority: "play" });
    expect(q.askOnOpen("song:a")).toBeUndefined();
    const pass = q.matchSong("song:a", { priority: "background" });
    await vi.advanceTimersByTimeAsync(0);
    await pass;
    expect(sc.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + FAILED_RETRY_MS[0]);
    fail = "hang";
    const done = q.matchSong("song:a", { priority: "play" });
    await vi.advanceTimersByTimeAsync(MATCH_TIMEOUT_MS);
    await done;
    expect(sc.calls).toHaveLength(2);
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: false, fails: 2 });
    fail = "";
    vi.setSystemTime(Date.now() + FAILED_RETRY_MS[1]);
    await q.matchSong("song:a", { priority: "play" });
    expect(sc.calls).toHaveLength(3);
    expect(store().checkOf("youtube:a", "soundcloud")).toEqual({ at: Date.now(), found: false, rules: MATCH_RULES });
    await q.matchSong("song:a", { priority: "play" });
    expect(sc.calls).toHaveLength(3);
  });

  it("a failed ask is asked again after 1 min, then 5, 15, then each hour", async () => {
    const sc = fake("soundcloud");
    matchers = [sc];
    const q = make();
    let asked = 0;
    for (const [fails, wait] of [[1, 60_000], [2, 300_000], [3, 900_000], [4, 3_600_000], [9, 3_600_000]] as const) {
      for (const late of [1000, 0]) {
        store().noteCheck("youtube:a", "soundcloud", true, 0);
        for (let i = 0; i < fails; i++) store().noteFailed("youtube:a", "soundcloud", Date.now() - wait + late);
        await q.matchSong("song:a", { priority: "play" });
        expect(sc.calls, `${fails} failures, ${late} ms short of ${wait}`).toHaveLength(asked + (late ? 0 : 1));
        if (!late) asked++;
      }
    }
  });

  it("a song whose only Latin name is a MusicBrainz alias is searched by it, and a hit through it is offered", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { title: "夜に駆ける", channel: "YOASOBI", artists: ["YOASOBI"], duration: 261 })], playlists: [] });
    lib.landNames("song:a", [{ field: "title", value: "Racing into the Night", lang: "en", origin: "mb", role: "", copy: "", at: 1 }]);
    const asked: MatchSide[] = [];
    matchers = [fake("soundcloud", (side) => {
      asked.push(side);
      const readings = [side.title, ...(side.aka ?? []).map((a) => a.title)];
      return readings.includes("Racing into the Night")
        ? [found("soundcloud", "sc:1", { title: "Racing into the Night", artists: ["YOASOBI"], duration: 262 })] : [];
    })];
    await make().matchSong("song:a", { priority: "add" });
    expect(asked[0].aka?.map((a) => a.title)).toContain("Racing into the Night");
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 offered"]);
  });

  it("two answers that tie and are one recording take the first: a single and its album track by one ISRC", async () => {
    store().addKey("song:a", { kind: "isrc", value: X, how: "declared", copy: "youtube:a" });
    const key = (id: string) => [{ kind: "isrc" as const, value: X, how: "declared" as const, copy: `soundcloud:${id}` }];
    matchers = [fake("soundcloud", () => [found("soundcloud", "sc:1", { keys: key("sc:1") }), found("soundcloud", "sc:2", { duration: 230, keys: key("sc:2") })])];
    await make().matchSong("song:a", { priority: "add" });
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged"]);
  });

  it("two answers that tie by the same words and length take the first", async () => {
    matchers = [fake("soundcloud", () => [{ ...found("soundcloud", "sc:1"), linkKey: true }, { ...found("soundcloud", "sc:2"), linkKey: true }])];
    await make().matchSong("song:a", { priority: "add" });
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged"]);
  });

  it("two answers that tie and are not one recording are both offered, and no miss is noted", async () => {
    matchers = [fake("soundcloud", () => [found("soundcloud", "sc:1"), found("soundcloud", "sc:2", { duration: 230 })])];
    await make().matchSong("song:a", { priority: "add" });
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 offered", "soundcloud:sc:2 offered"]);
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: true });
  });

  it("the background asks misses again after 7 days", async () => {
    const sc = fake("soundcloud");
    matchers = [sc];
    const q = make();
    await q.matchSong("song:a", { priority: "add" });
    vi.setSystemTime(Date.now() + 2 * DAY);
    q.startBackground();
    await vi.advanceTimersByTimeAsync(4 * DAY);
    expect(sc.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(sc.calls).toHaveLength(2);
  });

  it("play goes ahead of background", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { title: "First", addedAt: 2 }), t("b", { title: "Second", addedAt: 1 })], playlists: [] });
    const sc = fake("soundcloud", () => [], 3000);
    matchers = [sc];
    const q = make();
    q.startBackground();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sc.calls.map((c) => c.title)).toEqual(["First"]);
    lib.addTrack({ id: "c", title: "Played", channel: "A", duration: 200, thumbnail: "" });
    void q.matchSong("song:c", { priority: "play" });
    await vi.advanceTimersByTimeAsync(10);
    expect(sc.calls.map((c) => c.title)).toEqual(["First", "Played"]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(sc.calls.map((c) => c.title)).toEqual(["First", "Played"]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sc.calls.map((c) => c.title)).toEqual(["First", "Played", "Second"]);
  });

  it("a budget ends the wait, the answer still lands", async () => {
    matchers = [fake("soundcloud", () => [found("soundcloud", "sc:1")], 3000)];
    const q = make();
    let resolvedAt = 0;
    const start = Date.now();
    void q.matchSong("song:a", { priority: "play", budgetMs: 2000 }).then(() => { resolvedAt = Date.now() - start; });
    await vi.advanceTimersByTimeAsync(2000);
    expect(resolvedAt).toBe(2000);
    expect(rows("song:a")).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(rows("song:a")).toEqual(["soundcloud:sc:1 merged"]);
  });

  it("only the sources asked for are asked", async () => {
    const sc = fake("soundcloud"), bc = fake("bandcamp");
    matchers = [sc, bc];
    const q = make();
    await q.matchSong("song:a", { priority: "play", sources: ["bandcamp"] });
    await q.matchSong("song:a", { priority: "play", sources: [] });
    expect([sc.calls.length, bc.calls.length]).toEqual([0, 1]);
  });

  it("a saved list's tracks wait for the background, newest first and paced", async () => {
    const sc = fake("soundcloud");
    matchers = [sc];
    const q = make(), id = identity();
    lib.onTracksAdded((ids) => listTracksAdded(ids, { identity: id, queue: q, log: () => {} }));
    try {
      lib.addPlaylist("local-1", "P", "", Array.from({ length: 300 }, (_, i) =>
        ({ id: `n${i}`, title: `Saved ${i}`, channel: "A", duration: 200, thumbnail: "" })));
      await vi.advanceTimersByTimeAsync(10);
      expect(sc.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS);
      expect(sc.calls).toHaveLength(2);
      expect(sc.calls.every((c) => c.title.startsWith("Saved "))).toBe(true);
    } finally { lib.onTracksAdded(null); }
  });

  it("the background keeps its pace and daily cap and pauses while busy", async () => {
    const n = DAILY_CAP + 5;
    lib.setLibraryForTest({ tracks: Array.from({ length: n }, (_, i) => t(`t${i}`, { title: `Song ${i}`, addedAt: n - i })),
                            playlists: [] });
    const sc = fake("soundcloud");
    matchers = [sc];
    const q = make();
    q.startBackground();
    await vi.advanceTimersByTimeAsync(10);
    expect(sc.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS - 100);
    expect(sc.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(sc.calls).toHaveLength(2);
    expect(sc.calls.map((c) => c.title)).toEqual(["Song 0", "Song 1"]);
    busy = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sc.calls).toHaveLength(2);
    busy = false;
    await vi.advanceTimersByTimeAsync(BACKGROUND_GAP_MS * (DAILY_CAP + 10));
    expect(sc.calls).toHaveLength(BROWSE_CAP);
    const gaps = sc.calls.slice(1).map((c, i) => c.at - sc.calls[i].at);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(BACKGROUND_GAP_MS);
    await vi.advanceTimersByTimeAsync(DAY + 3_600_000);
    expect(sc.calls).toHaveLength(n);
  });

  it("Off stops everything", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { title: "One" }), t("b", { title: "Two" }), t("c", { title: "Three" })], playlists: [] });
    const sc = fake("soundcloud", () => [found("soundcloud", "sc:1")], 1000);
    matchers = [sc];
    const q = make();
    q.startBackground();
    await vi.advanceTimersByTimeAsync(10);
    expect(sc.calls).toHaveLength(1);
    settings = { ...settings, merge: "off" };
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sc.calls).toHaveLength(1);
    expect(store().copiesOfSong("song:a")).toEqual([]);
    expect(store().checkOf("youtube:a", "soundcloud")).toBeUndefined();
    await q.matchSong("song:b", { priority: "play" });
    expect(sc.calls).toHaveLength(1);
    settings = { ...settings, merge: "likely" };
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sc.calls).toHaveLength(1);
    q.startBackground();
    await vi.advanceTimersByTimeAsync(10);
    expect(sc.calls).toHaveLength(2);
  });

  it("library songs match each other without a network call", async () => {
    const sc = fake("soundcloud");
    matchers = [];
    lib.setLibraryForTest({ tracks: [t("a", { addedAt: 1 }), t("sc9", { source: "soundcloud", addedAt: 2, duration: 201 })], playlists: [] });
    const id = identity();
    id.added("a", [{ kind: "isrc", value: X, how: "declared", copy: "youtube:a" }]);
    id.added("sc9", [{ kind: "isrc", value: X, how: "declared", copy: "soundcloud:sc9" }]);
    await make(id).matchSong("song:sc9", { priority: "add" });
    expect(sc.calls).toHaveLength(0);
    expect(lib.trackById("sc9")!.songId).toBe(lib.trackById("a")!.songId);
  });

  it("a library song and its copy under another script by the same producer combine in the background", async () => {
    matchers = [];
    lib.setLibraryForTest({ tracks: [
      t("v", { title: "voidroid [Hi-Res]", channel: "r-906", artists: undefined, duration: 129, addedAt: 1 }),
      t("b", { title: "r-906 - ボイドロイド (ft. 羽累 , miku , una)", channel: "r-906", artists: undefined, duration: 130, addedAt: 2 }),
    ], playlists: [] });
    const q = make();
    q.startBackground();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(lib.trackById("v")!.songId).toBe(lib.trackById("b")!.songId);
  });

  it("one song that cannot be matched never ends the background", async () => {
    many(3);
    const sc = fake("soundcloud");
    matchers = [sc];
    const id = identity(), target = id.matchTarget.bind(id);
    id.matchTarget = (songId) => { if (songId === "song:t0") throw new Error("broken row"); return target(songId); };
    make(id).startBackground();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sc.calls.map((c) => c.title)).toEqual(["Song 1", "Song 2"]);
    expect(logs.filter((l) => l.includes("broken row"))).toHaveLength(1);
  });

  it("the daily cap counts the last 24 h of requests across a restart, one by one", async () => {
    many(3);
    vi.setSystemTime(Date.now() - 23 * 3_600_000);
    for (let i = 0; i < BROWSE_CAP - 2; i++) store().noteRequest("soundcloud", Date.now());
    vi.setSystemTime(Date.now() + 23 * 3_600_000);
    const calls: string[] = [];
    matchers = [{ source: "soundcloud", async match(side: MatchSide, call?: MatchCall) { calls.push(side.title); call?.request?.(); call?.request?.(); return []; } }];
    make().startBackground();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(calls).toEqual(["Song 0"]);
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(calls).toEqual(["Song 0", "Song 1", "Song 2"]);
  });

  it("a paused source is left alone by the background", async () => {
    many(2);
    const sc = fake("soundcloud");
    matchers = [sc];
    paused.add("soundcloud");
    const q = make();
    q.startBackground();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(sc.calls).toHaveLength(0);
    await q.matchSong("song:t0", { priority: "play" });
    expect(sc.calls).toHaveLength(1);
    paused.clear();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(sc.calls.map((c) => c.title)).toEqual(["Song 0", "Song 1"]);
  });

  it("a source that does not answer rests 1 h, then 4 h, then 24 h", async () => {
    many(40);
    const sc = fake("soundcloud", () => { throw new Error("503"); });
    matchers = [sc];
    make().startBackground();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sc.calls).toHaveLength(3);
    expect(logs.filter((l) => l.includes("leaves it for 1 h"))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(sc.calls).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    expect(sc.calls).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(sc.calls).toHaveLength(9);
    await vi.advanceTimersByTimeAsync(23 * 3_600_000);
    expect(sc.calls).toHaveLength(9);
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(sc.calls).toHaveLength(12);
    expect(store().checkOf("youtube:t0", "soundcloud")).toMatchObject({ found: false, fails: 4 });
  });

  it("empty answers in a row from a matcher that may be walled count as no answer", async () => {
    many(10);
    let rows = false;
    const yt: Fake = fake("ytm", () => (rows ? [found("ytm", "v1", { title: "Nothing alike" })] : []));
    let canaries = 0;
    yt.canary = async () => { canaries++; return false; };
    matchers = [yt];
    const q = make();
    await q.matchSong("song:t0", { priority: "add" });
    await q.matchSong("song:t1", { priority: "add" });
    expect(store().checkOf("youtube:t0", "ytm")).toBeUndefined();
    rows = true;
    await q.matchSong("song:t2", { priority: "add" });
    expect(["t0", "t1", "t2"].map((id) => store().checkOf(`youtube:${id}`, "ytm")?.found)).toEqual([false, false, false]);
    rows = false;
    for (const id of ["t3", "t4", "t5"]) await q.matchSong(`song:${id}`, { priority: "add" });
    expect(["t3", "t4", "t5"].map((id) => store().checkOf(`youtube:${id}`, "ytm"))).toEqual([undefined, undefined, undefined]);
    expect(logs.filter((l) => l.includes("leaves it for 1 h"))).toHaveLength(1);
    expect(canaries).toBe(1);
    const before = yt.calls.length;
    q.startBackground();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(yt.calls).toHaveLength(before);
  });

  it("three songs with no rows are misses when the canary has rows", async () => {
    lib.setLibraryForTest({ tracks: Array.from({ length: 10 }, (_, i) => t(`t${i}`, { source: "soundcloud", title: `Song ${i}`, addedAt: 10 - i })),
                            playlists: [] });
    const asked: string[] = [];
    let canaries = 0;
    let requests = 0;
    const yt: Matcher = {
      source: "youtube",
      async match(side, call) { call?.request?.(); asked.push(side.title); return /Song [012]$/.test(side.title) ? [] : [found("youtube", `v${side.title}`, { title: "Nothing alike" })]; },
      async canary(call) { call?.request?.(); requests++; canaries++; return true; },
    };
    matchers = [yt];
    make().startBackground();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toEqual(Array.from({ length: 10 }, (_, i) => `Song ${i}`));
    expect([canaries, requests]).toEqual([1, 1]);
    expect(["t0", "t1", "t2"].map((id) => store().checkOf(`soundcloud:${id}`, "youtube")?.found)).toEqual([false, false, false]);
    expect(logs.filter((l) => l.includes("leaves it"))).toEqual([]);
    await vi.advanceTimersByTimeAsync(3 * DAY);
    expect(asked).toHaveLength(10);
  });

  it("a slow search never cuts the canary short", async () => {
    many(3);
    let aborted = 0;
    const yt: Fake = fake("ytm", () => [], 7000);
    yt.canary = (call) => new Promise<boolean>((ok, no) => {
      const timer = setTimeout(() => ok(true), 2000);
      call?.signal?.addEventListener("abort", () => { aborted++; clearTimeout(timer); no(new Error("aborted")); });
    });
    matchers = [yt];
    const q = make();
    for (const id of ["t0", "t1", "t2"]) {
      const done = q.matchSong(`song:${id}`, { priority: "add" });
      await vi.advanceTimersByTimeAsync(10_000);
      await done;
    }
    expect(aborted).toBe(0);
    expect(["t0", "t1", "t2"].map((id) => store().checkOf(`youtube:${id}`, "ytm")?.found)).toEqual([false, false, false]);
    expect(logs.filter((l) => l.includes("leaves it"))).toEqual([]);
  });

  it("play and prefetch match two songs at once", async () => {
    many(3);
    const sc = fake("soundcloud", () => [], 3000);
    matchers = [sc];
    const q = make();
    for (const id of ["t0", "t1", "t2"]) void q.matchSong(`song:${id}`, { priority: "play" });
    await vi.advanceTimersByTimeAsync(10);
    expect(sc.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(sc.calls).toHaveLength(3);
  });

  it("a call that times out is aborted", async () => {
    let signal: AbortSignal | undefined;
    matchers = [{ source: "soundcloud", match: (_side, call) => { signal = call?.signal; return new Promise<Found[]>(() => {}); } }];
    const done = make().matchSong("song:a", { priority: "play" });
    await vi.advanceTimersByTimeAsync(MATCH_TIMEOUT_MS - 10);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10);
    await done;
    expect(signal?.aborted).toBe(true);
  });

  it("Merge on again wakes a background waiting for work", async () => {
    const sc = fake("soundcloud");
    matchers = [sc];
    const q = make();
    q.startBackground();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sc.calls).toHaveLength(1);
    settings = { ...settings, merge: "off" };
    await vi.advanceTimersByTimeAsync(10_000);
    settings = { ...settings, merge: "likely" };
    lib.addTrack({ id: "b", title: "Other", channel: "A", duration: 200, thumbnail: "" });
    q.startBackground();
    await vi.advanceTimersByTimeAsync(100);
    expect(sc.calls.map((c) => c.title)).toEqual(["Song", "Other"]);
  });

  it("a play skips a source at its daily cap or resting, and its requests count", async () => {
    many(2);
    for (let i = 0; i < DAILY_CAP; i++) store().noteRequest("soundcloud", Date.now() - 60_000);
    const sc = fake("soundcloud"), bc = fake("bandcamp");
    matchers = [sc, bc];
    const q = make();
    await q.matchSong("song:t0", { priority: "play" });
    expect([sc.calls.length, bc.calls.length]).toEqual([0, 1]);
  });

  describe("Deezer ISRCs", () => {
    const deezer = (answer: (side: MatchSide) => string | null = () => X) => {
      const asked: string[] = [];
      const isrc = async (side: MatchSide, call?: MatchCall) => {
        asked.push(side.title);
        call?.request?.();
        call?.request?.();
        return answer(side);
      };
      return { asked, isrc };
    };
    const requests = (source: string) => store().requestsSince(0).filter((r) => r.source === source).length;
    const keys = (songId: string) => store().keysOfSong(songId).map((k) => `${k.kind} ${k.value} ${k.how}`);

    it("the background keeps Deezer's ISRC and searches it; what it finds links as Likely, its requests counted", async () => {
      const dz = deezer();
      const sides: MatchSide[] = [];
      matchers = [fake("youtube", (side) => { sides.push(side); return side.keys.length ? [found("youtube", "v")] : []; })];
      lib.setLibraryForTest({ tracks: [t("a", { source: "soundcloud" })], playlists: [] });
      make(identity(), { isrc: dz.isrc }).startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dz.asked).toEqual(["Song"]);
      expect(keys("song:a")).toEqual([`isrc ${X} deezer`]);
      expect(sides.map((x) => x.keys.map((k) => k.how))).toEqual([["deezer"]]);
      expect(rows("song:a")).toEqual(["youtube:v merged"]);
      expect(store().copiesOfSong("song:a")[0].link.kind).toBe("likely");
      expect(store().checkOf("soundcloud:a", "deezer")).toMatchObject({ found: true, rules: MATCH_RULES });
      expect(requests("deezer")).toBe(2);
      await vi.advanceTimersByTimeAsync(8 * DAY);
      expect(dz.asked).toEqual(["Song"]);
    });

    it("under Exact a copy declaring the ISRC Deezer gave is only offered", async () => {
      settings = { ...settings, merge: "exact" };
      matchers = [fake("bandcamp", (side) => side.keys.length
        ? [found("bandcamp", "bc:1", { keys: [{ kind: "isrc", value: X, how: "declared", copy: "bandcamp:bc:1" }] })] : [])];
      make(identity(), { isrc: deezer().isrc }).startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(rows("song:a")).toEqual(["bandcamp:bc:1 offered"]);
    });

    it("no ISRC from Deezer stores nothing and is asked again after 7 days; a song with an ISRC is never asked", async () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "Keyed", addedAt: 0 })], playlists: [] });
      store().addKey("song:b", { kind: "isrc", value: "GBAYE0601498", how: "declared", copy: "youtube:b" });
      const dz = deezer(() => null);
      make(identity(), { isrc: dz.isrc }).startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dz.asked).toEqual(["Song"]);
      expect(keys("song:a")).toEqual([]);
      expect(store().checkOf("youtube:a", "deezer")).toMatchObject({ found: false });
      await vi.advanceTimersByTimeAsync(7 * DAY + 2 * 3_600_000);
      expect(dz.asked).toEqual(["Song", "Song"]);
    });

    it("a song played from search is asked in the background, never inside the play", async () => {
      const dz = deezer((side) => side.title === "Played" ? "GBAYE0601498" : X);
      matchers = [fake("soundcloud", () => [], 3000)];
      const id = identity(), q = make(id, { isrc: dz.isrc });
      q.startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dz.asked).toEqual(["Song"]);
      const song = id.played(found("youtube", "v", { title: "Played", duration: 200 }));
      const play = q.matchSong(song, { priority: "play", budgetMs: 2000 });
      await vi.advanceTimersByTimeAsync(2000);
      await play;
      expect(dz.asked).toEqual(["Song"]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dz.asked).toEqual(["Song", "Played"]);
      expect(keys(song)).toEqual(["isrc GBAYE0601498 deezer"]);
    });

    it("a play before the background starts waits for it", async () => {
      const dz = deezer();
      const id = identity(), q = make(id, { isrc: dz.isrc });
      const song = id.played(found("youtube", "v", { title: "Played", duration: 200 }));
      await q.matchSong(song, { priority: "play" });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dz.asked).toEqual([]);
      q.startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dz.asked).toEqual(["Played", "Song"]);
    });

    it("an answer that sent no request counts none", async () => {
      make(identity(), { isrc: async () => null }).startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(store().checkOf("youtube:a", "deezer")).toMatchObject({ found: false });
      expect(requests("deezer")).toBe(0);
    });

    it("a new ISRC asks again only the matchers that search by keys", async () => {
      const plain = fake("bandcamp"), keyed: Fake = { ...fake("soundcloud"), usesKeys: true };
      matchers = [plain, keyed];
      store().noteCheck("youtube:a", "bandcamp", false, Date.now() - DAY, MATCH_RULES);
      store().noteCheck("youtube:a", "soundcloud", false, Date.now() - DAY, MATCH_RULES);
      make(identity(), { isrc: deezer().isrc }).startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect([plain.calls.length, keyed.calls.length]).toEqual([0, 1]);
    });

    it("Deezer not answering rests it", async () => {
      many(6);
      const dz = deezer(() => { throw new Error("HTTP 503"); });
      make(identity(), { isrc: dz.isrc }).startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dz.asked).toHaveLength(3);
      expect(logs.some((m) => m.includes("deezer is not answering"))).toBe(true);
    });
  });

  describe("resolveDescriptions", () => {
    const M = "33333333-3333-4333-8333-333333333333";
    const desc = (title: string, extra: Partial<SongDescription> = {}): SongDescription =>
      ({ title, artists: ["A"], duration: 200, keys: [], ...extra });
    const setup = (mb: (mbid: string) => Promise<Recording | null> = async () => null) => {
      const id = identity(), q = make(id);
      const mbCalls: string[] = [];
      const run = (ds: SongDescription[], budget?: number, stale?: () => boolean) =>
        resolveDescriptions(ds, { identity: id, queue: q, mb: (m) => { mbCalls.push(m); return mb(m); }, ...(stale ? { stale } : {}) }, budget);
      return { id, q, run, mbCalls };
    };
    const copies = (ds: SongDescription[]) => ds.map((x) => (x.copy ? `${x.copy.source}:${x.copy.id}` : "-"));
    const sides: MatchSide[] = [];
    const ytm = (answer: (side: MatchSide) => Found[] = (side) => [found("youtube", `v-${side.title}`, { title: side.title, duration: 200 })], delayMs = 0) =>
      fake("youtube", (side) => { sides.push(side); return answer(side); }, delayMs);
    beforeEach(() => { sides.length = 0; });

    it("an upload's words with no artists are searched as their parse, the upload title beside them", async () => {
      matchers = [ytm(() => [])];
      const { run } = setup();
      await run([desc("YOASOBI「群青」Official Music Video", { artists: [], uploader: "YOASOBI" })]);
      expect(sides[0]).toMatchObject({ title: "群青", artists: ["YOASOBI"], aka: [{ title: "YOASOBI「群青」Official Music Video" }] });
    });

    it("a description from a source whose artists may be uploaders is matched as that source's", async () => {
      matchers = [ytm(() => [])];
      const { run } = setup();
      await run([desc("Vacancy - koshumu feat. Hatsune Miku", { artists: ["Kira Soruto"], artistsMayBeUploaders: true }), desc("Plain")]);
      expect(sides.map((x) => [x.title, x.artistsMayBeUploaders])).toEqual([
        ["Vacancy - koshumu feat. Hatsune Miku", true], ["Plain", undefined]]);
    });

    it("a description with no length and no ISRC asks no matcher", async () => {
      const yt = ytm();
      matchers = [yt];
      const { run } = setup();
      const out = await run([desc("Plain", { duration: undefined })]);
      expect(copies(out)).toEqual(["-"]);
      expect(yt.calls).toHaveLength(0);
    });

    it("a key a song holds gives that song's copy with no request", async () => {
      store().addKey("song:a", { kind: "isrc", value: X, how: "inferred", copy: "youtube:a" });
      const yt = ytm();
      matchers = [yt];
      const { run } = setup();
      const out = await run([desc("Other", { keys: [{ kind: "isrc", value: X }] }), desc("Has", { copy: { source: "sc", id: "1", media: "sound" } })]);
      expect(copies(out)).toEqual(["youtube:a", "sc:1"]);
      expect(yt.calls).toHaveLength(0);
    });

    it("an ISRC is searched as declared; an MBID is read from MusicBrainz for its ISRC and length", async () => {
      const yt = ytm((side) => [{ ...found("youtube", "a", { title: side.title, duration: 200 }), linkKey: true }]);
      matchers = [yt];
      const { run, mbCalls, id } = setup(async () => ({ title: "Song", artists: ["A"], duration: 199,
                                                       keys: [{ kind: "isrc", value: X, how: "inferred", copy: "" }], aliases: [], credits: [] }));
      const out = await run([desc("Song", { duration: undefined, keys: [{ kind: "mbid", value: M }] })]);
      expect(mbCalls).toEqual([M]);
      expect(copies(out)).toEqual(["youtube:a"]);
      expect(sides[0]).toMatchObject({ duration: 199, keys: expect.arrayContaining([{ kind: "isrc", value: X, how: "declared", copy: "" }]) });
      expect(store().keysOfSong("song:a").map((k) => [k.kind, k.value, k.how])).toEqual(
        expect.arrayContaining([["mbid", M, "inferred"], ["isrc", X, "inferred"]]));
      expect(id.copyOfKeys([{ kind: "mbid", value: M }])?.copy).toMatchObject({ source: "youtube", id: "a" });
      expect(out[0].keys).toEqual([]);
    });

    it("a likely match is taken under Likely only, and stores no key", async () => {
      matchers = [ytm()];
      const { run } = setup();
      const isrc = { kind: "isrc" as const, value: X };
      expect(copies(await run([desc("Song", { keys: [isrc] })]))).toEqual(["youtube:v-Song"]);
      expect(store().songOfKey(isrc)).toBeUndefined();
      settings = { ...settings, merge: "exact" };
      expect(copies(await run([desc("Other")]))).toEqual(["-"]);
      settings = { ...settings, merge: "off" };
      const off = ytm();
      matchers = [off];
      expect(copies(await run([desc("Third")]))).toEqual(["-"]);
      expect(off.calls).toHaveLength(0);
    });

    it("a page waits 5 s at most, 4 at once, and a late answer serves the next page", async () => {
      const yt = ytm(undefined, 6000);
      matchers = [yt];
      const { run } = setup();
      const ds = Array.from({ length: 6 }, (_, i) => desc(`Song ${i}`));
      let done = false;
      const page = run(ds).then((r) => { done = true; return r; });
      await vi.advanceTimersByTimeAsync(PAGE_MATCH_MS - 1);
      expect(done).toBe(false);
      expect(yt.calls).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(1);
      expect(copies(await page)).toEqual(["-", "-", "-", "-", "-", "-"]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(yt.calls).toHaveLength(4);
      expect(copies(await run(ds.slice(0, 4)))).toEqual(["youtube:v-Song 0", "youtube:v-Song 1", "youtube:v-Song 2", "youtube:v-Song 3"]);
      expect(yt.calls).toHaveLength(4);
    });

    it("a miss is remembered for a day", async () => {
      const yt = ytm(() => []);
      matchers = [yt];
      const { run } = setup();
      await run([desc("Song")]);
      await run([desc("Song")]);
      expect(yt.calls).toHaveLength(1);
      vi.setSystemTime(Date.now() + MISS_TTL_MS);
      await run([desc("Song")]);
      expect(yt.calls).toHaveLength(2);
    });

    it("lookups stop at the daily cap and while a source rests", async () => {
      for (let i = 0; i < BROWSE_CAP - 10; i++) store().noteRequest("youtube", Date.now() - 60_000);
      const yt = ytm(() => []);
      matchers = [yt];
      const { run } = setup();
      const out = await run(Array.from({ length: 20 }, (_, i) => desc(`Song ${i}`)));
      expect(yt.calls).toHaveLength(10);
      expect(copies(out).every((c) => c === "-")).toBe(true);
      vi.setSystemTime(Date.now() + DAY);
      await run([desc("Song 19")]);
      expect(yt.calls).toHaveLength(11);

      const down = fake("soundcloud", () => { throw new Error("503"); });
      matchers = [down];
      await run(Array.from({ length: 8 }, (_, i) => desc(`Down ${i}`)));
      expect(down.calls).toHaveLength(4);
      expect(logs.filter((l) => l.includes("soundcloud is not answering"))).toHaveLength(1);
    });

    it("a matched description keeps only the keys it was matched exactly through", async () => {
      const isrc = { kind: "isrc" as const, value: X }, mbid = { kind: "mbid" as const, value: M };
      matchers = [ytm((side) => side.keys.length && side.title === "Exact"
        ? [{ ...found("youtube", "v1", { title: "Exact", duration: 200 }), linkKey: true }]
        : [found("youtube", `v-${side.title}`, { title: side.title, duration: 200 })])];
      const { run } = setup();
      const out = await run([desc("Exact", { keys: [isrc, mbid] }), desc("Text", { keys: [isrc, mbid] })]);
      expect(out.map((x) => [x.copy?.id, x.keys])).toEqual([["v1", [isrc]], ["v-Text", []]]);
      store().addKey("song:a", { kind: "isrc", value: "GBAYE0601498", how: "inferred", copy: "" });
      store().addKey("song:a", { kind: "acoustid", value: M, how: "sound", copy: "youtube:a" });
      const held = await run([desc("Held", { keys: [{ kind: "isrc", value: "GBAYE0601498" }] }),
                              desc("Sound", { keys: [{ kind: "acoustid", value: M }] })]);
      expect(held.map((x) => [x.copy?.id, x.keys])).toEqual([["a", []], ["a", [{ kind: "acoustid", value: M }]]]);
    });

    it("a restart keeps page requests counted; pages stop at the browse cap while a play still asks", async () => {
      lib.setLibraryForTest({ tracks: [t("a", { source: "soundcloud" })], playlists: [] });
      for (let i = 0; i < BROWSE_CAP - 5; i++) store().noteRequest("youtube", Date.now() - 60_000);
      const yt = ytm(() => []);
      matchers = [yt];
      await setup().run(Array.from({ length: 5 }, (_, i) => desc(`Song ${i}`)));
      expect(yt.calls).toHaveLength(5);
      queue!.stop();
      const { run, q } = setup();
      await run([desc("New")]);
      expect(yt.calls).toHaveLength(5);
      await q.matchSong("song:a", { priority: "play" });
      expect(yt.calls).toHaveLength(6);
    });

    it("a request log keeps pages under the browse cap across restarts, and a play still asks", async () => {
      lib.setLibraryForTest({ tracks: [t("a", { source: "soundcloud" })], playlists: [] });
      let real = 0;
      const yt: Matcher = { source: "youtube", async match(side, call) {
        call?.request?.(); call?.request?.(); real += 2;
        return [found("youtube", `v-${side.title}`, { title: side.title, duration: 200 })];
      } };
      matchers = [yt];
      const ds = Array.from({ length: 600 }, (_, i) => desc(`Song ${i}`, { keys: [{ kind: "isrc", value: `USRC1760${String(i).padStart(4, "0")}` }] }));
      for (let session = 0; session < 4; session++) {
        const { run } = setup();
        for (let at = 0; at < ds.length; at += 20) await run(ds.slice(at, at + 20), 60_000);
        queue!.stop();
      }
      expect(real).toBeLessThanOrEqual(BROWSE_CAP);
      expect(real).toBeGreaterThanOrEqual(BROWSE_CAP - 2);
      const before = real;
      await setup().q.matchSong("song:a", { priority: "play" });
      expect(real).toBe(before + 2);
      vi.setSystemTime(Date.now() + DAY + 1);
      expect(store().requestsSince(Date.now() - DAY)).toEqual([]);
    });

    it("an empty answer is a miss for the session until the canary says the source answers", async () => {
      let canaries = 0;
      const yt: Fake = fake("youtube", () => []);
      yt.canary = async () => { canaries++; return true; };
      matchers = [yt];
      const { run } = setup();
      await run([desc("One")]);
      await run([desc("Two")]);
      expect(store().checksSince(0)).toEqual([]);
      await run([desc("Three")]);
      expect(canaries).toBe(1);
      expect(store().checksSince(0)).toHaveLength(1);
      queue!.stop();
      const again = setup();
      await again.run([desc("One"), desc("Two"), desc("Three")]);
      expect(yt.calls.map((c) => c.title)).toEqual(["One", "Two", "Three", "One", "Two"]);
    });

    it("a known key keeps the description's key only for the copy that declared it", async () => {
      lib.setLibraryForTest({ tracks: [t("sc:9", { source: "soundcloud", artists: ["A"], duration: 201 })], playlists: [] });
      const { id } = setup();
      store().addKey("song:sc:9", { kind: "isrc", value: X, how: "declared", copy: "soundcloud:sc:9" });
      expect(id.consider("song:sc:9", found("youtube", "v1", { duration: 200 })).result).toBe("merged");
      const isrc = { kind: "isrc" as const, value: X };
      const ds = [desc("Song", { keys: [isrc] })];
      const all = await resolveDescriptions(ds, { identity: id, queue: queue!, mb: async () => null });
      expect([all[0].copy?.id, all[0].keys]).toEqual(["sc:9", [isrc]]);
      const yt = await resolveDescriptions(ds, { identity: id, queue: queue!, mb: async () => null, plays: (s) => s === "youtube" });
      expect([yt[0].copy?.id, yt[0].keys]).toEqual(["v1", []]);
    });

    it("page lookups are noted as checks", async () => {
      matchers = [ytm(() => [])];
      await setup().run([desc("Song")]);
      expect(store().checksSince(0).filter((c) => c.source === "youtube")).toHaveLength(1);
    });

    it("a lookup remembered under one Merge level is asked again under another", async () => {
      const yt = ytm();
      matchers = [yt];
      const { run } = setup();
      settings = { ...settings, merge: "exact" };
      expect((await run([desc("Song")]))[0].copy).toBeUndefined();
      settings = { ...settings, merge: "likely" };
      expect((await run([desc("Song")]))[0].copy?.id).toBe("v-Song");
      expect(yt.calls).toHaveLength(2);
    });

    it("a superseded page starts no more lookups", async () => {
      const yt = ytm(undefined, 1000);
      matchers = [yt];
      const { run } = setup();
      let stale = false;
      const page = run(Array.from({ length: 8 }, (_, i) => desc(`Song ${i}`)), undefined, () => stale);
      await vi.advanceTimersByTimeAsync(10);
      stale = true;
      await vi.advanceTimersByTimeAsync(PAGE_MATCH_MS);
      await page;
      expect(yt.calls).toHaveLength(4);
    });

    it("a MusicBrainz read that fails is tried again after a while", async () => {
      let fail = true;
      matchers = [ytm(() => [])];
      const { run, mbCalls } = setup(async () => { if (fail) throw new Error("offline"); return null; });
      await run([desc("Song", { keys: [{ kind: "mbid", value: M }] })]);
      await run([desc("Other", { keys: [{ kind: "mbid", value: M }] })]);
      expect(mbCalls).toHaveLength(1);
      fail = false;
      vi.setSystemTime(Date.now() + 10 * 60_000);
      await run([desc("Third", { keys: [{ kind: "mbid", value: M }] })]);
      expect(mbCalls).toHaveLength(2);
      vi.setSystemTime(Date.now() + DAY);
      await run([desc("Fourth", { keys: [{ kind: "mbid", value: M }] })]);
      expect(mbCalls).toHaveLength(2);
    });

    it("a source that cannot play here is not asked", async () => {
      const sc = fake("soundcloud", () => [found("soundcloud", "sc:1")]);
      matchers = [sc];
      const id = identity(), q = make(id);
      const out = await resolveDescriptions([desc("Song")], { identity: id, queue: q, mb: async () => null, plays: (s) => s === "youtube" });
      expect(copies(out)).toEqual(["-"]);
      expect(sc.calls).toHaveLength(0);
    });
  });

  it("three songs whose videos searches hold only uploads are each marked searched, and no canary is asked", async () => {
    let canaries = 0;
    const yt = fake("youtube");
    yt.canary = async () => { canaries++; return true; };
    matchers = [yt];
    const q = make();
    const youtube = youtubeVideoMatcher({ searchVideos: async (query) =>
      [{ id: `u-${query}`, title: "Song (Lyric Video)", channel: "A", artists: ["A"], duration: 200, thumbnail: "", videoType: "UGC" }] });
    const marks: string[] = [];
    const deps = (songId: string): FindDeps => ({
      song: () => ({ songId, side: { title: `Song ${songId}`, artists: ["A"], duration: 200, keys: [] }, linked: [] }),
      matchers: () => pictureMatchers({ sources: [], youtube, plugin: () => youtube,
                                        gate: (source, ask) => q.pictureSearch(source, ask) }),
      counterpart: async () => undefined,
      consider: async () => ({ result: "none", songId }),
      link: () => {},
      settings: () => ({ ...settings, videoRanking: "order", videoOrder: null, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace" }),
      searched: () => undefined, markSearched: (id) => marks.push(id), now: () => Date.now(), log: () => {},
    });
    for (const id of ["song:1", "song:2", "song:3"]) expect(await findVideo({ id }, deps(id))).toBe("none");
    expect(marks).toEqual(["song:1", "song:2", "song:3"]);
    expect(canaries).toBe(0);
  });

  it("a picture search asks at the play cap, counted; a source at its cap, resting or paused is skipped", async () => {
    const q = make();
    const requests = (source: string) => store().requestsSince(0).filter((r) => r.source === source).length;
    const ask = vi.fn(async (call: MatchCall) => { call.request?.(); return [found("vimeo", "v:1")]; });
    expect(await q.pictureSearch("vimeo", ask)).toEqual([found("vimeo", "v:1")]);
    expect(requests("vimeo")).toBe(1);
    for (let i = 0; i < BROWSE_CAP; i++) q.countRequest("vimeo");
    expect(await q.pictureSearch("vimeo", ask)).toHaveLength(1);
    for (let i = 0; i < DAILY_CAP; i++) q.countRequest("vimeo");
    await expect(q.pictureSearch("vimeo", ask)).rejects.toThrow(/cap|resting|paused/);
    paused.add("youtube");
    await expect(q.pictureSearch("youtube", ask)).rejects.toThrow(/cap|resting|paused/);
    expect(ask).toHaveBeenCalledTimes(2);
    const down = vi.fn(async (): Promise<Found[]> => { throw new Error("503"); });
    for (let i = 0; i < 3; i++) await expect(q.pictureSearch("bandcamp", down)).rejects.toThrow();
    await expect(q.pictureSearch("bandcamp", down)).rejects.toThrow(/cap|resting|paused/);
    expect(down).toHaveBeenCalledTimes(3);
  });

  it("empty YouTube picture searches ask its canary, and a wall rests YouTube", async () => {
    let canaries = 0;
    const yt = fake("youtube");
    yt.canary = async () => { canaries++; return false; };
    matchers = [yt];
    const q = make();
    const empty = async () => [] as Found[];
    for (let i = 0; i < 3; i++) await expect(q.pictureSearch("youtube", empty)).rejects.toThrow();
    expect(canaries).toBe(1);
    await expect(q.pictureSearch("youtube", empty)).rejects.toThrow(/cap|resting|paused/);
    yt.canary = async () => { canaries++; return true; };
    vi.setSystemTime(Date.now() + DAY);
    for (let i = 0; i < 2; i++) await expect(q.pictureSearch("youtube", empty)).rejects.toThrow();
    expect(await q.pictureSearch("youtube", empty)).toEqual([]);
  });

  it("a plugin matcher is told the uploader's name", async () => {
    const asked: SongDescription[] = [];
    const m = pluginMatcher("soundcloud", async (sourceId, song) => { asked.push(song); return [found(sourceId, "sc:1")]; });
    await m.match({ title: "Vacancy", artists: [], channel: "koshumu - Topic", duration: 160, keys: [] });
    await m.match({ title: "Vacancy", artists: ["A"], channel: "koshumu", keys: [] });
    await m.match({ title: "Vacancy", artists: ["A"], keys: [] });
    expect(asked).toEqual([{ title: "Vacancy", artists: [], uploader: "koshumu", duration: 160, keys: [] },
                           { title: "Vacancy", artists: ["A"], uploader: "koshumu", keys: [] },
                           { title: "Vacancy", artists: ["A"], keys: [] }]);
  });

  it("a plugin matcher with no rows for the uploader is asked once more without it, counted", async () => {
    const asked: SongDescription[] = [];
    let requests = 0;
    const m = pluginMatcher("soundcloud", async (_sourceId, song) => { asked.push(song); return song.uploader ? [] : [found("soundcloud", "sc:1")]; });
    const out = await m.match({ title: "Vacancy", artists: [], channel: "koshumu", keys: [] }, { request: () => requests++ });
    expect(asked.map((s) => s.uploader ?? "-")).toEqual(["koshumu", "-"]);
    expect([requests, out.length]).toEqual([2, 1]);
    asked.length = 0;
    await m.match({ title: "Vacancy / koshumu", artists: [], channel: "koshumu", keys: [] });
    await m.match({ title: "Vacancy", artists: ["A"], channel: "koshumu", keys: [] });
    expect(asked).toHaveLength(2);
  });

  it("a plugin's picture matcher asks for videos with the song's description", async () => {
    const asked: Array<[SongDescription, unknown]> = [];
    const m = pluginVideoMatcher("vimeo", async (sourceId, song, o) => { asked.push([song, o]); return [found(sourceId, "v:1")]; });
    let requests = 0;
    const out = await m.match({ title: "Song", artists: ["A"], channel: "A - Topic", duration: 200, keys: [] },
                              { picture: true, request: () => requests++ });
    expect(m.source).toBe("vimeo");
    expect(requests).toBe(1);
    expect(out.map((f) => f.copy.id)).toEqual(["v:1"]);
    expect(asked).toEqual([[{ title: "Song", artists: ["A"], uploader: "A", duration: 200, keys: [] }, { picture: true }]]);
  });

  it("a plugin matcher is asked with the song's description", async () => {
    const asked: SongDescription[] = [];
    const m = pluginMatcher("soundcloud", async (sourceId, song) => { asked.push(song); return [found(sourceId, "sc:1")]; });
    const side: MatchSide = { title: "Song", artists: ["A"], duration: 200, keys: [{ kind: "isrc", value: X, how: "declared", copy: "youtube:a" }] };
    expect((await m.match(side)).map((f) => f.copy.id)).toEqual(["sc:1"]);
    expect(asked).toEqual([{ title: "Song", artists: ["A"], duration: 200, keys: [{ kind: "isrc", value: X }] }]);
  });

  it("a plugin is told the song's other readings: its raw title beside its tags, a merged copy's row, a taken recording's names", async () => {
    const raw = "いますぐ輪廻（Retry Now）/ NAKISO feat. Hatsune Miku";
    lib.setLibraryForTest({ tracks: [t("3iUgKH8c7p4", { title: raw, channel: "NAKISO", artists: [], duration: 123,
                                               metadata: { artist: "NAKISO", cleanTitle: "いますぐ輪廻", source: "heuristic", confidence: 1 } })], playlists: [] });
    const id = identity(), asked: SongDescription[] = [];
    const m = pluginMatcher("nullbeat", async (sourceId, song) => { asked.push(song); return [found(sourceId, "nb:1")]; });
    await m.match(id.matchTarget("song:3iUgKH8c7p4").side);
    expect(asked[0]).toMatchObject({ title: "いますぐ輪廻", artists: ["NAKISO"], uploader: "NAKISO", aka: [{ title: raw }, { title: "Retry Now" }] });
    const M = "37fb25ca-ecf5-4b08-940a-f629eb2b4f05";
    lib.setLibraryForTest({ tracks: [t("q_mvEsO_yiM", { title: "memeしい/重音テト", channel: "Aoris", artists: [], duration: 160 })], playlists: [] });
    store().putCopy({ songId: "song:q_mvEsO_yiM", source: "nullbeat", id: "nb:1", state: "merged", used: 1, link: { kind: "likely", why: "metadata", at: 1 },
                      data: { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158 } });
    id.learnedRecording(M, { title: "memeしい", artists: ["青栗鼠", "重音テト"], duration: 158.1, aliases: [{ name: "memeism", primary: false, ended: false }],
                           credits: [], artistAliases: [["Aoris"], ["Kasane Teto"]], keys: [] });
    store().addKey("song:q_mvEsO_yiM", { kind: "mbid", value: M, how: "sound", copy: "youtube:q_mvEsO_yiM" });
    const aka = [{ title: "memeism [Hi-Res]", artists: ["Aoris"] }, { title: "memeしい", artists: ["Aoris", "重音テト"] }, { title: "memeism", artists: ["Aoris", "重音テト"] },
                 { title: "重音テト", artists: ["Aoris"] }];
    expect(id.matchTarget("song:q_mvEsO_yiM").side.aka).toEqual(aka);
    expect(id.otherNames("song:q_mvEsO_yiM")).toEqual(aka);
    store().addKey("song:q_mvEsO_yiM", { kind: "isrc", value: "TCJPL2553442", how: "deezer", copy: "nullbeat:nb:1" });
    expect(id.otherNames("song:q_mvEsO_yiM")).toEqual(aka);
    asked.length = 0;
    const v = pluginVideoMatcher("vimeo", async (sourceId, song, o) => { asked.push(song); return [found(sourceId, "v:1")]; });
    await v.match(id.matchTarget("song:q_mvEsO_yiM").side, { picture: true });
    expect(asked[0].aka).toEqual(aka);
    expect(id.matchTarget("song:a").side.aka).toBeUndefined();
  });

  it("a plugin that finds nothing by the song's own words is asked by its other readings, each as the song's own, at most 2 more calls", async () => {
    const side: MatchSide = { title: "memeしい/重音テト", artists: [], channel: "Aoris", duration: 160, keys: [],
                              aka: [{ title: "memeしい", artists: ["Aoris", "重音テト"] }, { title: "memeism", artists: ["Aoris", "重音テト"] }, { title: "重音テト" }] };
    const asked: SongDescription[] = [];
    let requests = 0;
    const m = pluginMatcher("nullbeat", async (sourceId, song) => {
      asked.push(song);
      return song.title === "memeism" ? [found(sourceId, "nb:456372158", { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158 })] : [];
    });
    expect((await m.match(side, { request: () => requests++ })).map((f) => f.copy.id)).toEqual(["nb:456372158"]);
    expect(asked).toEqual([
      { title: "memeしい/重音テト", artists: [], uploader: "Aoris", duration: 160, keys: [], aka: side.aka },
      { title: "memeしい", artists: ["Aoris", "重音テト"], uploader: "Aoris", duration: 160, keys: [] },
      { title: "memeism", artists: ["Aoris", "重音テト"], uploader: "Aoris", duration: 160, keys: [] },
    ]);
    expect(requests).toBe(3);
    asked.length = 0;
    const none = pluginMatcher("nullbeat", async (sourceId, song) => { asked.push(song); return []; });
    expect(await none.match(side, { request: () => requests++ })).toEqual([]);
    expect(asked.map((s) => [s.title, s.artists, s.uploader])).toEqual([
      ["memeしい/重音テト", [], "Aoris"], ["memeしい", ["Aoris", "重音テト"], "Aoris"], ["memeism", ["Aoris", "重音テト"], "Aoris"],
      ["memeしい/重音テト", [], undefined],
    ]);
    expect(requests).toBe(7);
    asked.length = 0;
    await m.match({ ...side, artists: ["青栗鼠"], aka: [{ title: "memeism" }] });
    expect(asked.map((s) => [s.title, s.artists])).toEqual([["memeしい/重音テト", ["青栗鼠"]], ["memeism", ["青栗鼠"]]]);
    asked.length = 0;
    const hit = pluginMatcher("nullbeat", async (sourceId, song) => { asked.push(song); return [found(sourceId, "nb:1")]; });
    await hit.match(side);
    await hit.match({ ...side, aka: undefined });
    expect(asked.map((s) => s.title)).toEqual(["memeしい/重音テト", "memeしい/重音テト"]);
    asked.length = 0;
    const stop = new AbortController();
    await pluginMatcher("nullbeat", async (sourceId, song) => { asked.push(song); stop.abort(); return []; }).match(side, { signal: stop.signal });
    expect(asked).toHaveLength(1);
  });

  it("a plugin matcher with a timeout of its own is given that long; one without, 8 s", async () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "B" })], playlists: [] });
    const slow = pluginMatcher("soundcloud", () => new Promise<Found[]>(() => {}), 20_000);
    matchers = [slow];
    const q = make();
    const done = q.matchSong("song:a", { priority: "play" });
    await vi.advanceTimersByTimeAsync(MATCH_TIMEOUT_MS);
    expect(store().checkOf("youtube:a", "soundcloud")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20_000 - MATCH_TIMEOUT_MS);
    await done;
    expect(store().checkOf("youtube:a", "soundcloud")).toMatchObject({ found: false, fails: 1 });
    matchers = [pluginMatcher("bandcamp", () => new Promise<Found[]>(() => {}))];
    const quick = q.matchSong("song:b", { priority: "play" });
    await vi.advanceTimersByTimeAsync(MATCH_TIMEOUT_MS);
    await quick;
    expect(store().checkOf("youtube:b", "bandcamp")).toMatchObject({ found: false, fails: 1 });
  });
  describe("a song an upload alone holds", () => {
    const VID = "ZRtdQ81jPUQ", SONG = `song:${VID}`, RAW = "YOASOBI「アイドル」 Official Music Video";
    const STUDIO = "JPP302300147", LIVE = "JPP302600820";
    const studio = (title = "アイドル"): MatchSide => ({ title, artists: ["YOASOBI"], duration: 213, keys: [{ kind: "isrc", value: STUDIO, how: "declared", copy: "" }] });
    const live: MatchSide = { title: "アイドル (YOASOBI 5th ANNIVERSARY DOME LIVE 2024 “超現実”)", artists: ["YOASOBI"], duration: 236,
                              keys: [{ kind: "isrc", value: LIVE, how: "declared", copy: "" }] };
    let looked: { title: string; artist: string } | undefined, again: Promise<void> | undefined;
    const played = (duration = 226) => {
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      store().putCopy({ songId: SONG, source: "youtube", id: VID, state: "merged", used: Date.now(), link: { kind: "own", why: "played", at: Date.now() },
                        data: { title: RAW, artists: [], channel: "Ayase / YOASOBI", duration } });
    };
    const makeOne = () => {
      let q: MatchQueue | undefined;
      const id = new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: (m) => logs.push(m),
                                matchers: () => matchers.map((m) => m.source),
                                renamed: (songId) => { again = q!.matchSong(songId, { priority: "play" }); },
                                wordsOf: () => looked ?? { title: "アイドル", artist: "YOASOBI" } });
      q = make(id);
      return { q, id };
    };
    beforeEach(() => { looked = undefined; again = undefined; });

    it("is searched by its parsed words first, its upload title a reading beside them", async () => {
      played();
      const asked: SongDescription[] = [];
      matchers = [pluginMatcher("textsrc", async (source, song) => {
        asked.push(song);
        const rows = song.title === "アイドル" ? [live, studio()] : [live];
        return rows.map((side, i) => ({ source, copy: { source, id: `ts:${i}`, media: "sound" as const }, side }));
      })];
      const { q } = makeOne();
      await q.matchSong(SONG, { priority: "play" });
      expect(asked[0]).toMatchObject({ title: "アイドル", artists: ["YOASOBI"], aka: [{ title: RAW }] });
      expect(rows(SONG)).toContain("textsrc:ts:1 merged");
      expect(rows(SONG).some((r) => r.startsWith("textsrc:ts:0"))).toBe(false);
    });

    it("a lookup asks again with its words and ISRC, and a copy found then joins the song for the play to follow", async () => {
      played(214);
      const asked: SongDescription[] = [];
      matchers = [pluginMatcher("textsrc", async (source, song) => {
        asked.push(song);
        return (asked.length === 1 ? [live] : [live, studio()]).map((side, i) => ({ source, copy: { source, id: `ts:${i}`, media: "sound" as const }, side }));
      })];
      const { q, id } = makeOne();
      await q.matchSong(SONG, { priority: "play" });
      expect(rows(SONG)).toEqual([`youtube:${VID} merged`]);
      expect(store().checkOf(`youtube:${VID}`, "textsrc")).toMatchObject({ found: false });
      looked = { title: "アイドル", artist: "YOASOBI" };
      store().addKey(SONG, { kind: "isrc", value: STUDIO, how: "deezer", copy: `youtube:${VID}` });
      id.lookedUp(SONG);
      expect(logs).toContain(`[identity] youtube:${VID}: a lookup asks textsrc again`);
      await again;
      expect(asked).toHaveLength(2);
      expect(asked[1]).toMatchObject({ title: "アイドル", artists: ["YOASOBI"] });
      expect(asked[1].keys).toContainEqual({ kind: "isrc", value: STUDIO });
      expect(rows(SONG)).toEqual([`youtube:${VID} merged`, "textsrc:ts:1 merged"]);
    });
  });

  describe("a music video's song", () => {
    const VID = "x8VYWazR5mE", SONG = `song:${VID}`, MV = `youtube:${VID}`, ISRC = "JPP301900376";
    const library = () => lib.setLibraryForTest({ tracks: [t(VID, { title: "YOASOBI「夜に駆ける」 Official Music Video", channel: "Ayase / YOASOBI",
      artists: ["Ayase / YOASOBI"], duration: 275, metadata: { source: "heuristic", cleanTitle: "夜に駆ける", artist: "YOASOBI" } as LibraryTrack["metadata"] })], playlists: [] });
    const nb = (id: string, duration: number, how: "declared" | "inferred" | "none" = "declared"): Found => ({
      source: "nullbeat", copy: { source: "nullbeat", id, media: "sound" },
      side: { title: "夜に駆ける", artists: ["YOASOBI"], duration, keys: how === "none" ? [] : [{ kind: "isrc", value: ISRC, how, copy: "" }] },
    });
    const linkOf = (id: string) => store().storedCopy("nullbeat", id)?.link;
    const run = async (f: Found, id = identity()) => {
      matchers = [fake("nullbeat", () => [f])];
      await make(id).matchSong(SONG, { priority: "play" });
    };

    it("a copy up to 60 s shorter joins by its words; a longer one, or one further off, waits for its print", async () => {
      library();
      await run(nb("nb:4:21", 261));
      expect(rows(SONG)).toEqual(["nullbeat:nb:4:21 merged"]);
      expect(linkOf("nb:4:21")).toMatchObject({ kind: "likely", why: "metadata" });
      for (const [id, d] of [["nb:4:53", 293], ["nb:3:34", 214]] as const) {
        library();
        await run(nb(id, d));
        expect(rows(SONG), id).toContain(`nullbeat:${id} offered`);
        expect(linkOf(id), id).toMatchObject({ kind: "likely", why: "checking" });
      }
    });

    it("a copy held for its print before this rule joins when the rules are read again", () => {
      library();
      const id = identity();
      store().putCopy({ songId: SONG, source: "nullbeat", id: "nb:4:21", state: "offered", used: Date.now(),
                        link: { kind: "likely", why: "checking", at: Date.now() }, data: { title: "夜に駆ける", artists: ["YOASOBI"], duration: 261 } });
      store().putCopy({ songId: SONG, source: "nullbeat", id: "nb:4:53", state: "offered", used: Date.now(),
                        link: { kind: "likely", why: "checking", at: Date.now() }, data: { title: "夜に駆ける", artists: ["YOASOBI"], duration: 293 } });
      expect(id.rejudgeHeld()).toEqual([SONG]);
      expect(rows(SONG)).toEqual(["nullbeat:nb:4:21 merged", "nullbeat:nb:4:53 offered"]);
      expect(linkOf("nb:4:53")).toMatchObject({ why: "checking" });
    });

    it("Deezer's ISRC for the video, declared by a copy within its window, links that copy by key", async () => {
      settings = { ...settings, merge: "exact" };
      library();
      store().addKey(SONG, { kind: "isrc", value: ISRC, how: "deezer", copy: MV });
      await run(nb("nb:4:21", 261));
      expect(rows(SONG)).toEqual(["nullbeat:nb:4:21 merged"]);
      expect(linkOf("nb:4:21")).toMatchObject({ kind: "key", why: "isrc" });
      for (const [id, f] of [["nb:g", nb("nb:g", 261, "inferred")], ["nb:4:53", nb("nb:4:53", 293)]] as const) {
        library();
        await run(f);
        expect(rows(SONG), id).toContain(`nullbeat:${id} offered`);
      }
    });

    it("a lookup's ISRC counts for nothing: only Deezer's names the video's recording", async () => {
      settings = { ...settings, merge: "exact" };
      library();
      store().addKey(SONG, { kind: "isrc", value: ISRC, how: "inferred", copy: MV });
      await run(nb("nb:4:21", 261));
      expect(rows(SONG)).toEqual(["nullbeat:nb:4:21 offered"]);
    });

    it("a copy its words joined links by key once Deezer gives the video the copy's ISRC", async () => {
      library();
      const id = identity();
      await run(nb("nb:4:21", 261), id);
      expect(linkOf("nb:4:21")).toMatchObject({ kind: "likely" });
      id.learned(MV, [{ kind: "isrc", value: ISRC, how: "deezer", copy: MV }]);
      expect(linkOf("nb:4:21")).toMatchObject({ kind: "key", why: "isrc" });
    });

    it("the background asks Deezer past the ISRC a copy its words joined brought, and that copy then links by key", async () => {
      library();
      const id = identity();
      await run(nb("nb:4:21", 261), id);
      expect(linkOf("nb:4:21")).toMatchObject({ kind: "likely" });
      const asked: Array<{ duration?: number; mv?: boolean }> = [];
      make(id, { isrc: async (side) => { asked.push({ duration: side.duration, mv: side.mv }); return ISRC; } }).startBackground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(asked).toEqual([{ duration: 275, mv: true }]);
      expect(linkOf("nb:4:21")).toMatchObject({ kind: "key", why: "isrc" });
    });
  });

  describe("a new name", () => {
    const M = "37fb25ca-ecf5-4b08-940a-f629eb2b4f05";
    const recording = { title: "memeしい", artists: ["青栗鼠", "重音テト"], duration: 158.1, aliases: [{ name: "memeism", primary: false, ended: false }],
                       credits: [], artistAliases: [["Aoris"], ["Kasane Teto"]], keys: [] };
    const memeism = () => lib.setLibraryForTest({ tracks: [t("q_mvEsO_yiM", { title: "memeしい/重音テト", channel: "Aoris", artists: ["Aoris"], duration: 160 })], playlists: [] });
    let again: Promise<void> | undefined;
    const makeBoth = () => {
      let q: MatchQueue | undefined;
      const id = new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: (m) => logs.push(m),
                                matchers: () => matchers.map((m) => m.source),
                                renamed: (songId) => { again = q!.matchSong(songId, { priority: "play" }); } });
      q = make(id);
      return { q, id };
    };
    const learns = (id: Identity) => {
      id.learnedRecording(M, recording);
      return id.learned("youtube:q_mvEsO_yiM", [{ kind: "mbid", value: M, how: "sound", copy: "youtube:q_mvEsO_yiM" }]);
    };

    beforeEach(() => { again = undefined; });

    it("a recording learned after a miss asks again every source that found nothing or failed, with the new reading", async () => {
      memeism();
      const asked: SongDescription[] = [];
      const nb = pluginMatcher("nullbeat", async (sourceId, song) => { asked.push(song); return []; });
      const bc = fake("bandcamp", () => { throw new Error("offline"); });
      matchers = [nb, bc];
      const { q, id } = makeBoth();
      await q.matchSong("song:q_mvEsO_yiM", { priority: "add" });
      expect(asked.map((s) => s.title)).toEqual(["memeしい/重音テト", "memeしい", "重音テト"]);
      expect(asked[0].aka?.map((a) => a.title)).not.toContain("memeism");
      expect(store().checkOf("youtube:q_mvEsO_yiM", "nullbeat")).toMatchObject({ found: false });
      expect(store().checkOf("youtube:q_mvEsO_yiM", "bandcamp")).toMatchObject({ found: false, fails: 1 });
      await q.matchSong("song:q_mvEsO_yiM", { priority: "play" });
      expect([asked.length, bc.calls.length]).toEqual([3, 1]);
      store().noteCheck("youtube:q_mvEsO_yiM", "deezer", false, Date.now(), MATCH_RULES);
      expect(learns(id)).toBe("song:q_mvEsO_yiM");
      expect(again).toBeDefined();
      await again;
      expect(asked.map((s) => s.title)).toEqual(["memeしい/重音テト", "memeしい", "重音テト", "memeしい/重音テト", "memeしい", "memeism"]);
      expect(asked[3].aka).toContainEqual({ title: "memeism", artists: ["Aoris", "重音テト"] });
      expect(bc.calls).toHaveLength(2);
      expect(store().checkOf("youtube:q_mvEsO_yiM", "deezer")).toMatchObject({ at: Date.now() });
      expect(store().checkOf("youtube:q_mvEsO_yiM", "nullbeat")).toMatchObject({ found: false, rules: MATCH_RULES });
      expect(logs.filter((l) => l.includes("a new name"))).toEqual(["[identity] youtube:q_mvEsO_yiM: a new name asks bandcamp, nullbeat again"]);
    });

    it("no source found nothing: a new name asks no one", async () => {
      memeism();
      const hit = { title: "memeしい/重音テト", artists: ["Aoris"], duration: 160 };
      const nb = fake("nullbeat", () => [found("nullbeat", "nb:1", hit)]), bc = fake("bandcamp", () => [found("bandcamp", "bc:1", hit)]);
      matchers = [nb, bc];
      const { q, id } = makeBoth();
      await q.matchSong("song:q_mvEsO_yiM", { priority: "add" });
      learns(id);
      expect(again).toBeUndefined();
      expect([nb.calls.length, bc.calls.length]).toEqual([1, 1]);
      expect(logs.filter((l) => l.includes("a new name"))).toEqual([]);
    });

    it("learning the same name twice asks once", async () => {
      memeism();
      const nb = fake("nullbeat");
      matchers = [nb];
      const { q, id } = makeBoth();
      await q.matchSong("song:q_mvEsO_yiM", { priority: "add" });
      learns(id);
      await again;
      learns(id);
      expect(nb.calls).toHaveLength(2);
      expect(logs.filter((l) => l.includes("a new name"))).toHaveLength(1);
    });

    it("a source the song holds a copy on, and a hit, are left alone", async () => {
      memeism();
      const nb = fake("nullbeat"), td = fake("tidal"), bc = fake("bandcamp", () => [found("bandcamp", "bc:1", { title: "memeしい/重音テト", artists: ["Aoris"], duration: 160 })]);
      matchers = [nb, td, bc];
      const { q, id } = makeBoth();
      await q.matchSong("song:q_mvEsO_yiM", { priority: "add" });
      expect([nb.calls.length, td.calls.length, bc.calls.length]).toEqual([1, 1, 1]);
      store().putCopy({ songId: "song:q_mvEsO_yiM", source: "tidal", id: "td:1", state: "merged", used: 1,
                        link: { kind: "key", why: "played", at: 1 }, data: { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158 } });
      learns(id);
      await again;
      expect(logs.filter((l) => l.includes("a new name"))).toEqual(["[identity] youtube:q_mvEsO_yiM: a new name asks nullbeat again"]);
      expect([nb.calls.length, td.calls.length, bc.calls.length]).toEqual([2, 1, 1]);
    });

    it("the paired audio track's tags landing are a new name too", async () => {
      memeism();
      const nb = fake("nullbeat");
      matchers = [nb];
      const { q, id } = makeBoth();
      await q.matchSong("song:q_mvEsO_yiM", { priority: "add" });
      const off = lib.onTrackTags((track, change) => id.tagged(track, change));
      try { lib.updateTrackMetadata("q_mvEsO_yiM", { source: "ytmusic", cleanTitle: "memeism", artist: "Aoris", duration: 158 }); }
      finally { off(); }
      expect(again).toBeDefined();
      await again;
      expect(nb.calls).toHaveLength(2);
      expect(lib.trackById("q_mvEsO_yiM")?.metadata?.cleanTitle).toBe("memeism");
      again = undefined;
      lib.updateTrackMetadata("q_mvEsO_yiM", { source: "ytmusic", cleanTitle: "memeism", artist: "Aoris", duration: 158, album: "memeism" });
      expect(again).toBeUndefined();
    });
  });
});
