import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lowPriorityNow } from "../low-priority";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import type { Print } from "./fingerprint";
import { Identity, type IdentitySettings } from "./identity";
import { ADD_SHARE, addHooks, LEVEL_ADD_SHARE, LibraryScan, LOOKUP_FAILED_WAIT_MS, LOOKUP_STALE_MS, lookupDue, SCAN_SHARE, wantsLevel, type FetchedHead,
         type ScanDeps, type ScanState, type SongLookups } from "./scan";
import { LookupQueue } from "./auto-lookup";
import { HeadLog, LISTEN_DAILY } from "./listen-ahead";
import { FINE_RATE } from "./finecheck";

const fixture: Record<string, { duration: number; skipEnd: number; raw: number[] }> =
  JSON.parse(readFileSync(join(__dirname, "fixtures", "scan-prints.json"), "utf-8"));
const print = (name: string): Print => ({ duration: fixture[name].duration, raw: fixture[name].raw, compressed: `c-${name}` });

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Song", channel: "A - Topic", artists: ["A"], duration: 100, thumbnail: "", downloaded: false, addedAt: 1, ...extra });

function pcm(seed: number, intro = 0): Float32Array {
  const out = new Float32Array((60 + intro) * FINE_RATE);
  for (let i = 0; i < out.length; i++) {
    const s = i / FINE_RATE - intro, k = Math.floor(2 * s);
    if (s < 0) { out[i] = 0.2 * Math.sin(2 * Math.PI * 90 * s); continue; }
    const f = 400 * 2 ** ((Math.floor(Math.abs(Math.sin(k * 12.9898 + seed * 78.233)) * 43758.5453) % 12) / 12);
    out[i] = 0.3 * Math.sin(2 * Math.PI * f * s) + 0.1 * Math.sin(2 * Math.PI * 130 * s);
  }
  return out;
}

let clock = 1_000_000;
let settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
const store = () => ({ ...lib.songStore(), now: () => 1000 });
const songOf = (id: string) => lib.trackById(id)?.songId || `song:${id}`;
const offered = (songId: string) => {
  expect(store().copiesOfSong(songId).filter((c) => c.state === "offered")).toEqual([]);
  return store().suggestionsOf(songId).map((x) => `${x.source}:${x.id}`);
};

describe("scan library", () => {
  let identity: Identity;
  let heads: Record<string, string>;
  let files: Record<string, string>;
  let sound: Record<string, [number, number]>;
  let fetched: string[];
  let requests: number;
  let ask: boolean;
  let progress: ScanState[];
  let remembered: boolean[];
  let logs: string[];
  let hold: Promise<void> | undefined;
  const deps = (extra: Partial<ScanDeps> = {}): ScanDeps => ({
    identity, store: store(), settings: () => settings, ask: () => ask, open: () => true,
    fileOf: (x) => x.downloaded ? `/music/${x.id}.opus` : undefined,
    printFile: async (x) => {
      const p = print(files[`/music/${x.id}.opus`]);
      identity.heard(`downloaded:${x.id}`, p);
      return "done";
    },
    queue: { requests: () => () => { requests++; }, working: () => false },
    plays: () => true,
    fetchHead: async (c, request): Promise<FetchedHead> => {
      request();
      fetched.push(c.key);
      if (hold) await hold;
      return { file: `/heads/${c.id}`, duration: fixture[heads[c.id]].duration };
    },
    printOf: async (file) => print(heads[file.slice("/heads/".length)]),
    decode: async (file) => pcm(...(sound[file] ?? [0, 0])),
    drop: () => {},
    busy: () => false, downloading: () => false, metered: () => false,
    changed: () => {}, progress: (s) => progress.push(s), finished: () => {}, remember: (r) => remembered.push(r),
    now: () => clock, sleep: async (ms) => { clock += ms; await new Promise((ok) => setImmediate(ok)); }, log: (m) => logs.push(m),
    ...extra,
  });

  beforeEach(() => {
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
    heads = {}; files = {}; sound = {}; fetched = []; requests = 0; ask = false; progress = []; remembered = []; logs = [];
    hold = undefined;
  });
  afterEach(() => lib.closeLibrary());

  const mvPair = (mv: Partial<LibraryTrack> = {}) => {
    lib.setLibraryForTest({ tracks: [t("a", { downloaded: true, fileName: "a.opus" }),
                                     t("mv", { title: "A - Song (Lyrics)", channel: "A", duration: 130, addedAt: 2, ...mv })],
                            playlists: [] });
    files["/music/a.opus"] = "song";
    heads.mv = "intro30";
  };

  it("an official video is printed, its head counted, and never merged into the audio track nor suggested", async () => {
    mvPair({ title: "A - Song (Official Video)" });
    const scan = new LibraryScan(deps());
    expect(scan.start()).toBe(true);
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual([]);
    expect(offered(songOf("a"))).toEqual([]);
    expect(fetched).toEqual(["youtube:mv"]);
    expect(requests).toBe(1);
    expect(scan.state()).toMatchObject({ running: false, done: 2, total: 2, merged: 0, suggested: 0 });
    expect(progress.at(-1)).toMatchObject({ done: 2, total: 2 });
    expect(logs.at(-1)).toBe("[scan] 2 of 2 tracks: 2 printed, 0 skipped, 0 merged, 0 suggested");
  });

  it("merges a lyrics re-upload with an intro into the audio track, its head counted", async () => {
    mvPair();
    const scan = new LibraryScan(deps());
    expect(scan.start()).toBe(true);
    await scan.whenDone();
    expect(songOf("mv")).toBe(songOf("a"));
    expect(lib.trackById("mv")!.songLink).toMatchObject({ kind: "sound", why: "scan" });
    expect(fetched).toEqual(["youtube:mv"]);
    expect(scan.state()).toMatchObject({ running: false, done: 2, total: 2, merged: 1, suggested: 0 });
    expect(remembered).toEqual([true, false]);
    expect(logs).toContain('[scan] merged "A - Song (Lyrics)" and "Song"');
  });

  it("a stream's print the scan makes is looked up; one printed before is not", async () => {
    mvPair();
    const looked: Array<[string, boolean]> = [];
    const scan = new LibraryScan(deps({ lookup: async (key, p) => { looked.push([key, p.head === true && p.duration === 130]); } }));
    scan.start();
    await scan.whenDone();
    expect(looked).toEqual([["youtube:mv", true]]);
    const again = new LibraryScan(deps({ lookup: async (key) => { looked.push([key, false]); } }));
    again.start();
    await again.whenDone();
    expect(looked).toHaveLength(1);
  });

  it("a stream's head the scan prints gives its copy a level, before the head is dropped", async () => {
    mvPair();
    const got: Array<[string, string, number]> = [], dropped: string[] = [];
    const scan = new LibraryScan(deps({ drop: (f) => dropped.push(f),
                                        headLevels: async (key, file, duration) => { got.push([key, file, duration]); expect(dropped).not.toContain(file); } }));
    scan.start();
    await scan.whenDone();
    expect(got).toEqual([["youtube:mv", "/heads/mv", 130]]);
    expect(dropped).toContain("/heads/mv");
  });

  describe("levels", () => {
    let levelled: Record<string, { loudness: number; peak: number }>;
    let whole: string[];
    let measured: string[];
    const levels = (): NonNullable<ScanDeps["levels"]> => ({
      wanting: (x) => {
        const key = `youtube:${x.id}`;
        return x.downloaded || levelled[key] ? [] : [{ key, kind: "stream", source: "youtube", id: x.id, media: "both", trackId: x.id }];
      },
      fetchWhole: async (c, request) => {
        request();
        whole.push(c.key);
        return { file: `/whole/${c.id}`, duration: fixture[heads[c.id]].duration };
      },
      measure: async (file) => { measured.push(file); return { loudness: -9, peak: 0.9 }; },
      keep: (c, l) => { levelled[c.key] = l; },
    });
    const shareCopy = (id: string) => ({ key: `share:${id}`, kind: "stream" as const, source: "share", id, media: "sound" as const, trackId: id });
    const localLevels = (): NonNullable<ScanDeps["levels"]> => ({
      ...levels(),
      wanting: (x) => x.downloaded || levelled[`share:${x.id}`] ? [] : [shareCopy(x.id)],
      tags: async (_c, request) => { request(); return { local: true }; },
    });
    beforeEach(() => { levelled = {}; whole = []; measured = []; });

    it("the scan merges first and measures in a pass after it", async () => {
      mvPair();
      const scan = new LibraryScan(deps({ levels: levels() }));
      scan.start();
      await scan.whenDone();
      expect(fetched).toEqual(["youtube:mv"]);
      expect(whole).toEqual(["youtube:mv"]);
      expect(requests).toBe(2);
      expect(levelled).toEqual({ "youtube:mv": { loudness: -9, peak: 0.9 } });
      expect(songOf("mv")).toBe(songOf("a"));
      const merged = logs.indexOf('[scan] merged "A - Song (Lyrics)" and "Song"');
      const level = logs.indexOf("[scan] youtube:mv: -9.00 LUFS, peak 0.9000");
      expect(merged).toBeGreaterThanOrEqual(0);
      expect(level).toBeGreaterThan(merged);
      expect(progress.map((x) => `${x.done}/${x.total}`)).toEqual(["0/4", "1/4", "2/4", "2/4", "3/4", "4/4"]);
      expect(progress.map((x) => `${x.pass} ${x.passDone}/${x.passTotal}`))
        .toEqual(["merge 0/2", "merge 1/2", "merge 2/2", "levels 0/2", "levels 1/2", "levels 2/2"]);
      const again = new LibraryScan(deps({ levels: levels() }));
      again.start();
      await again.whenDone();
      expect(whole).toEqual(["youtube:mv"]);
      expect(requests).toBe(2);
    });

    it("Merge turned on during a loudness-only scan starts it again as a merge scan", async () => {
      mvPair();
      settings = { ...settings, merge: "off" };
      const scan = new LibraryScan(deps({ levels: { ...levels(),
        measure: async (file) => { measured.push(file); settings = { ...settings, merge: "likely" }; return { loudness: -9, peak: 0.9 }; } } }));
      scan.start();
      await vi.waitFor(() => expect(songOf("mv")).toBe(songOf("a")));
      await vi.waitFor(() => expect(scan.state().running).toBe(false));
      expect(fetched).toEqual(["youtube:mv"]);
      expect(scan.state()).toMatchObject({ printed: 2, merged: 1 });
    });

    it("an added song's measure waits for the added prints, under its own share", async () => {
      for (const n of [20, 500]) {
        const ids = Array.from({ length: n }, (_, i) => `n${i}`);
        lib.setLibraryForTest({ tracks: ids.map((id, i) => t(id, { addedAt: i })), playlists: [] });
        const order: string[] = [];
        whole = []; levelled = {};
        const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
        const scan = new LibraryScan(deps({ heads: shared,
          sleep: async (ms) => { if (ms < 60_000) clock += ms; await new Promise((ok) => setImmediate(ok)); },
          fetchHead: async (c, request) => { request(); order.push(`print ${c.id}`); return { fault: "copy", why: "gone" }; },
          levels: { ...localLevels(),
            fetchWhole: async (c, request) => { request(); order.push(`level ${c.id}`); return { file: `/whole/${c.id}`, duration: 100 }; } } }));
        scan.added(ids);
        await ticks(n * 40);
        const prints = order.filter((x) => x.startsWith("print")).length;
        const firstLevel = order.findIndex((x) => x.startsWith("level"));
        if (n === 20) {
          expect(prints).toBe(20);
          expect(firstLevel).toBe(20);
          await scan.whenLevelled();
          expect(order.filter((x) => x.startsWith("level"))).toHaveLength(20);
        } else {
          expect(prints).toBe(ADD_SHARE);
          expect(firstLevel).toBe(-1);
        }
        lib.closeLibrary();
      }
    });

    it("an added song's measure past its share sleeps until a head frees", async () => {
      lib.setLibraryForTest({ tracks: [t("mv", { addedAt: 2 })], playlists: [] });
      heads.mv = "intro30";
      settings = { ...settings, merge: "off" };
      const sleeps: number[] = [];
      const s = store();
      for (let i = 0; i < LEVEL_ADD_SHARE; i++) s.noteRequest("scan:+levels", clock);
      const until = clock + 86_400_000;
      const scan = new LibraryScan(deps({ levels: localLevels(),
        sleep: async (ms) => { sleeps.push(ms); clock += ms; await new Promise((ok) => setImmediate(ok)); } }));
      scan.added(["mv"]);
      await vi.waitFor(() => expect(levelled["share:mv"]).toBeDefined());
      expect(sleeps.filter((ms) => ms > 1000)).toHaveLength(1);
      expect(clock).toBeGreaterThanOrEqual(until);
    });

    it("a printed track with no level is downloaded for its level alone", async () => {
      mvPair();
      const first = new LibraryScan(deps());
      first.start();
      await first.whenDone();
      expect(fetched).toEqual(["youtube:mv"]);
      const scan = new LibraryScan(deps({ levels: levels() }));
      scan.start();
      await scan.whenDone();
      expect(whole).toEqual(["youtube:mv"]);
      expect(levelled["youtube:mv"]).toEqual({ loudness: -9, peak: 0.9 });
      expect(requests).toBe(2);
    });

    const twoFiles = () => {
      lib.setLibraryForTest({ tracks: [t("a", { downloaded: true, fileName: "a.opus" }), t("b", { downloaded: true, fileName: "b.opus", addedAt: 2 })],
                              playlists: [] });
      files["/music/a.opus"] = "song"; files["/music/b.opus"] = "song";
    };
    const everyStream = (): NonNullable<ScanDeps["levels"]> => ({
      ...levels(),
      wanting: (x) => levelled[`youtube:${x.id}`] ? [] : [{ key: `youtube:${x.id}`, kind: "stream", source: "youtube", id: x.id, media: "both", trackId: x.id }],
    });
    const ticks = async (n: number) => { for (let i = 0; i < n; i++) await new Promise((ok) => setImmediate(ok)); };

    it("a copy wants its level unless it has a pair, or a loudness only ever cut", () => {
      const c = (quality?: object) => ({ key: "youtube:v", kind: "stream" as const, source: "youtube", id: "v", media: "both" as const,
                                          trackId: "v", ...(quality ? { quality: { estimated: true, ...quality } } : {}) });
      expect(wantsLevel(c())).toBe(true);
      expect(wantsLevel(c({ loudness: -15 }))).toBe(true);
      expect(wantsLevel(c({ loudness: -11.5 }))).toBe(true);
      expect(wantsLevel(c({ loudness: -11 }))).toBe(false);
      expect(wantsLevel(c({ loudness: -7.6 }))).toBe(false);
      expect(wantsLevel(c({ loudness: -20, peak: 0.3 }))).toBe(false);
      expect(wantsLevel(c({ peak: 0.3 }))).toBe(true);
    });

    it("with Merge off the scan measures loudness alone: no print, no lookup", async () => {
      mvPair();
      settings = { ...settings, merge: "off" };
      const looked: string[] = [];
      const scan = new LibraryScan(deps({ levels: levels(), lookup: async (key) => { looked.push(key); } }));
      expect(scan.start()).toBe(true);
      await scan.whenDone();
      expect(whole).toEqual(["youtube:mv"]);
      expect(fetched).toEqual([]);
      expect(looked).toEqual([]);
      expect(levelled["youtube:mv"]).toEqual({ loudness: -9, peak: 0.9 });
      expect(songOf("mv")).not.toBe(songOf("a"));
      expect(scan.state()).toMatchObject({ running: false, done: 2, total: 2, printed: 0 });
      expect(new LibraryScan(deps()).start()).toBe(false);
    });

    it("an added song's YouTube copy is never downloaded in the background", async () => {
      lib.setLibraryForTest({ tracks: [t("mv", { addedAt: 2 })], playlists: [] });
      heads.mv = "intro30";
      settings = { ...settings, merge: "off" };
      const scan = new LibraryScan(deps({ levels: { ...levels(), tags: async () => ({ local: true }) } }));
      scan.added(["mv"]);
      await scan.whenLevelled();
      await ticks(30);
      expect(whole).toEqual([]);
      expect(levelled).toEqual({});
    });

    it("an added song's copy on the local network is measured once, with Merge off too", async () => {
      for (const merge of ["likely", "off"] as const) {
        lib.setLibraryForTest({ tracks: [t("mv", { addedAt: 2 })], playlists: [] });
        heads.mv = "intro30";
        settings = { ...settings, merge };
        whole = []; levelled = {};
        const scan = new LibraryScan(deps({ levels: localLevels() }));
        scan.added(["mv"]);
        await vi.waitFor(() => expect(levelled["share:mv"]).toEqual({ loudness: -9, peak: 0.9 }));
        await scan.whenLevelled();
        scan.added(["mv"]);
        await ticks(30);
        expect(whole, merge).toEqual(["share:mv"]);
      }
    });

    it("with the day's heads spent, the scan merges first and measures once heads free", async () => {
      twoFiles();
      const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
      for (let i = 0; i < LISTEN_DAILY; i++) shared.note(clock);
      const day = clock + 86_400_000;
      const scan = new LibraryScan(deps({ heads: shared, levels: everyStream() }));
      scan.start();
      await vi.waitFor(() => expect(songOf("b")).toBe(songOf("a")));
      await scan.whenDone();
      expect(whole).toEqual(["youtube:a", "youtube:b"]);
      expect(clock).toBeGreaterThan(day);
      expect(scan.state()).toMatchObject({ running: false, done: 4, total: 4, merged: 1 });
    });

    describe("a server copy", () => {
      let tagged: string[];
      const serverSong = () => {
        lib.setLibraryForTest({ tracks: [t("jf", { source: "jellyfin" }), t("mv", { addedAt: 2 })], playlists: [] });
        heads.jf = "intro30"; heads.mv = "intro30";
        settings = { ...settings, merge: "off" };
      };
      const copyOf = (x: LibraryTrack) => x.source === "jellyfin"
        ? { key: `jellyfin:${x.id}`, kind: "stream" as const, source: "jellyfin", id: x.id, media: "sound" as const, trackId: x.id }
        : { key: `youtube:${x.id}`, kind: "stream" as const, source: "youtube", id: x.id, media: "both" as const, trackId: x.id };
      const withTags = (pair: { loudness: number; peak: number } | undefined, local = true): NonNullable<ScanDeps["levels"]> => ({
        ...levels(),
        wanting: (x) => levelled[copyOf(x).key] ? [] : [copyOf(x)],
        tags: async (c, request) => { request(); tagged.push(c.key); return { local, ...(pair ? { levels: pair } : {}) }; },
      });
      beforeEach(() => { tagged = []; });

      it("keeps its tags' pair without downloading it, and reads no YouTube copy's tags", async () => {
        serverSong();
        const scan = new LibraryScan(deps({ levels: withTags({ loudness: -20.1, peak: 0.32 }) }));
        scan.start();
        await scan.whenDone();
        expect(tagged).toEqual(["jellyfin:jf"]);
        expect(levelled["jellyfin:jf"]).toEqual({ loudness: -20.1, peak: 0.32 });
        expect(whole).toEqual(["youtube:mv"]);
        expect(logs).toContain("[scan] jellyfin:jf: -20.10 LUFS, peak 0.3200, from its tags");
        expect(store().requestsSince(0).filter((r) => r.source === "scan:jellyfin")).toHaveLength(1);
        const again = new LibraryScan(deps({ levels: withTags({ loudness: -1, peak: 1 }) }));
        again.start();
        await again.whenDone();
        expect(tagged).toEqual(["jellyfin:jf"]);
      });

      it("is downloaded whole and measured when its tags state no pair, on the internet too", async () => {
        serverSong();
        const scan = new LibraryScan(deps({ levels: withTags(undefined, false) }));
        scan.start();
        await scan.whenDone();
        expect(tagged).toEqual(["jellyfin:jf"]);
        expect(whole).toEqual(["jellyfin:jf", "youtube:mv"]);
        expect(levelled["jellyfin:jf"]).toEqual({ loudness: -9, peak: 0.9 });
      });

      it("reads nothing on a metered network", async () => {
        serverSong();
        const scan = new LibraryScan(deps({ metered: () => true, levels: withTags({ loudness: -20.1, peak: 0.32 }) }));
        scan.start();
        await ticks(60);
        expect(scan.state().running).toBe(false);
        expect(tagged).toEqual([]);
        expect(whole).toEqual([]);
      });

      it("an added server song keeps its tags' pair without a download; an added YouTube one is never downloaded", async () => {
        serverSong();
        const scan = new LibraryScan(deps({ levels: withTags({ loudness: -20.1, peak: 0.32 }) }));
        scan.added(["jf", "mv"]);
        await vi.waitFor(() => expect(levelled["jellyfin:jf"]).toBeDefined());
        await scan.whenLevelled();
        expect(tagged).toEqual(["jellyfin:jf"]);
        expect(levelled["jellyfin:jf"]).toEqual({ loudness: -20.1, peak: 0.32 });
        expect(levelled["youtube:mv"]).toBeUndefined();
        expect(whole).toEqual([]);
        expect(logs).toContain("[level] jellyfin:jf: -20.10 LUFS, peak 0.3200, from its tags");
        scan.added(["jf"]);
        await ticks(30);
        expect(tagged).toEqual(["jellyfin:jf"]);
      });

      it("an added server song on the internet whose tags state no pair is left to its play", async () => {
        serverSong();
        const scan = new LibraryScan(deps({ levels: withTags(undefined, false) }));
        scan.added(["jf"]);
        await vi.waitFor(() => expect(tagged).toEqual(["jellyfin:jf"]));
        await scan.whenLevelled();
        expect(whole).toEqual([]);
        expect(levelled["jellyfin:jf"]).toBeUndefined();
      });

      it("an added server song on the local network whose tags state no pair is downloaded whole", async () => {
        serverSong();
        const scan = new LibraryScan(deps({ levels: withTags(undefined) }));
        scan.added(["jf"]);
        await vi.waitFor(() => expect(levelled["jellyfin:jf"]).toEqual({ loudness: -9, peak: 0.9 }));
        expect(tagged).toEqual(["jellyfin:jf"]);
        expect(whole).toEqual(["jellyfin:jf"]);
      });

      it("an added server song's tags are not read on a metered network", async () => {
        serverSong();
        const scan = new LibraryScan(deps({ metered: () => true, levels: withTags({ loudness: -20.1, peak: 0.32 }) }));
        scan.added(["jf"]);
        await ticks(60);
        expect(tagged).toEqual([]);
        expect(whole).toEqual([]);
        scan.stopLevels();
        await scan.whenLevelled();
      });

      it("waits while its source's share of the day is spent", async () => {
        serverSong();
        const s = store();
        for (let i = 0; i < SCAN_SHARE; i++) s.noteRequest("scan:jellyfin", clock);
        const day = clock + 86_400_000;
        const at: number[] = [];
        const scan = new LibraryScan(deps({ levels: { ...withTags({ loudness: -20.1, peak: 0.32 }),
          tags: async (c, request) => { request(); at.push(clock); tagged.push(c.key); return { local: true, levels: { loudness: -20.1, peak: 0.32 } }; } } }));
        scan.start();
        await scan.whenDone();
        expect(tagged).toEqual(["jellyfin:jf"]);
        expect(at[0]).toBeGreaterThanOrEqual(day);
      });
    });

    it("on a metered network the scan merges and measures nothing", async () => {
      twoFiles();
      const scan = new LibraryScan(deps({ metered: () => true, levels: everyStream() }));
      scan.start();
      await ticks(60);
      expect(songOf("b")).toBe(songOf("a"));
      expect(scan.state()).toMatchObject({ running: false, done: 4, total: 4, merged: 1 });
      expect(whole).toEqual([]);
    });

    it("Scan pressed during a download batch measures once the batch ends", async () => {
      mvPair();
      settings = { ...settings, merge: "off" };
      let downloading = true;
      const scan = new LibraryScan(deps({ levels: levels(), downloading: () => downloading }));
      scan.start();
      await ticks(60);
      expect(whole).toEqual([]);
      expect(scan.state().running).toBe(true);
      downloading = false;
      await scan.whenDone();
      expect(whole).toEqual(["youtube:mv"]);
      expect(scan.state()).toMatchObject({ done: 2, total: 2 });
    });

    it("a 300-copy library measures 200 today and the rest tomorrow, from one press", async () => {
      const ids = Array.from({ length: 300 }, (_, i) => `n${i}`);
      lib.setLibraryForTest({ tracks: ids.map((id, i) => t(id, { addedAt: i })), playlists: [] });
      settings = { ...settings, merge: "off" };
      const at: number[] = [];
      const scan = new LibraryScan(deps({ levels: { ...levels(),
        fetchWhole: async (c, request) => { request(); at.push(clock); whole.push(c.key); return { file: `/whole/${c.id}`, duration: 100 }; } } }));
      scan.start();
      await scan.whenDone();
      expect(whole).toHaveLength(300);
      expect(at[LISTEN_DAILY] - at[0]).toBeGreaterThanOrEqual(86_400_000);
      expect(at[LISTEN_DAILY - 1] - at[0]).toBeLessThan(86_400_000);
      expect(scan.state()).toMatchObject({ done: 300, total: 300 });
    });

    it("Merge turned off during the level pass carries on measuring", async () => {
      mvPair();
      const scan = new LibraryScan(deps({ levels: levels(),
        progress: (st) => { progress.push(st); if (st.done === 2) settings = { ...settings, merge: "off" }; } }));
      scan.start();
      await scan.whenDone();
      expect(whole).toEqual(["youtube:mv"]);
      expect(scan.state()).toMatchObject({ done: 4, total: 4 });
    });

    it("an added song waiting on its source goes to the back: the next is measured without a sleep", async () => {
      lib.setLibraryForTest({ tracks: [t("x1"), t("x2", { addedAt: 2 })], playlists: [] });
      settings = { ...settings, merge: "off" };
      heads.x2 = "intro30";
      const sleeps: number[] = [];
      const scan = new LibraryScan(deps({
        queue: { requests: (source) => source === "soundcloud" ? undefined : () => { requests++; }, working: () => false },
        sleep: async (ms) => { sleeps.push(ms); clock += ms; await new Promise((ok) => setImmediate(ok)); },
        levels: { ...localLevels(),
          wanting: (x) => levelled[x.id === "x1" ? "soundcloud:x1" : "share:x2"] ? []
            : [x.id === "x1" ? { key: "soundcloud:x1", kind: "stream", source: "soundcloud", id: "x1", media: "sound", trackId: "x1" }
                             : shareCopy("x2")],
          keep: (c, l) => { levelled[c.key] = l; if (c.key === "share:x2") sleepsAtX2 = [...sleeps]; } } }));
      let sleepsAtX2: number[] = [];
      scan.added(["x1", "x2"]);
      await vi.waitFor(() => expect(levelled["share:x2"]).toBeDefined());
      expect(sleepsAtX2.filter((ms) => ms > 2000)).toEqual([]);
      scan.stopLevels();
    });

    it("a whole print that cannot be had counts once against the adds' share", async () => {
      lib.setLibraryForTest({ tracks: [t("mv", { addedAt: 2 })], playlists: [] });
      heads.mv = "intro30";
      const scan = new LibraryScan(deps({ levels: { ...levels(),
        fetchWhole: async (c, request) => { request(); whole.push(c.key); return { fault: "copy", why: "longer than 64 MB" }; } } }));
      scan.added(["mv"]);
      await scan.whenPaired();
      await scan.whenLevelled();
      expect(whole).toEqual(["youtube:mv"]);
      expect(fetched).toEqual(["youtube:mv"]);
      expect(store().requestsSince(0).filter((r) => r.source === "scan:+added")).toHaveLength(1);
    });

    describe("backfill", () => {
      const WEEK = 7 * 86_400_000;
      let got: Array<[string, string, number]>;
      let dropped: string[];
      const printedOne = async () => {
        lib.setLibraryForTest({ tracks: [t("mv", { title: "A - Song (Lyrics)" }), t("np", { addedAt: 2 })], playlists: [] });
        heads.mv = "intro30";
        const first = new LibraryScan(deps({ fetchHead: async (c, request) => {
          request();
          return c.id === "mv" ? { file: "/heads/mv", duration: 130 } : { fault: "copy", why: "no head" };
        } }));
        first.start();
        await first.whenDone();
        fetched = []; requests = 0;
      };
      const backfill = (extra: Partial<ScanDeps> = {}) => new LibraryScan(deps({
        levels: { ...levels(), levelless: (x) => [{ key: `youtube:${x.id}`, kind: "stream", source: "youtube", id: x.id, media: "both", trackId: x.id }] },
        headLevels: async (key, file, duration) => { got.push([key, file, duration]); expect(dropped).not.toContain(file); },
        drop: (f) => dropped.push(f), ...extra,
      }));
      beforeEach(() => { got = []; dropped = []; });

      it("a printed copy with no level has its head fetched, measured and dropped, once", async () => {
        await printedOne();
        const scan = backfill();
        scan.backfillLevels();
        await scan.whenBackfilled();
        expect(fetched).toEqual(["youtube:mv"]);
        expect(got).toEqual([["youtube:mv", "/heads/mv", 130]]);
        expect(dropped).toEqual(["/heads/mv"]);
        expect(whole).toEqual([]);
        expect(requests).toBe(1);
        expect(store().requestsSince(0).filter((r) => r.source === "scan:+levels")).toHaveLength(0);
        const again = backfill();
        again.backfillLevels();
        await again.whenBackfilled();
        clock += 30 * 86_400_000;
        const later = backfill();
        later.backfillLevels();
        await later.whenBackfilled();
        expect(fetched).toEqual(["youtube:mv"]);
      });

      it("a copy whose head cannot be had is tried again a week later", async () => {
        await printedOne();
        const gone = () => backfill({ fetchHead: async (c, request) => { request(); fetched.push(c.key); return { fault: "copy", why: "This video is unavailable" }; } });
        const scan = gone();
        scan.backfillLevels();
        await scan.whenBackfilled();
        expect(fetched).toEqual(["youtube:mv"]);
        const again = gone();
        again.backfillLevels();
        await again.whenBackfilled();
        expect(fetched).toEqual(["youtube:mv"]);
        clock += WEEK;
        const later = backfill();
        later.backfillLevels();
        await later.whenBackfilled();
        expect(fetched).toEqual(["youtube:mv", "youtube:mv"]);
        expect(got).toEqual([["youtube:mv", "/heads/mv", 130]]);
      });

      it("with the day's heads spent it waits for them to free", async () => {
        await printedOne();
        const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
        for (let i = 0; i < LISTEN_DAILY; i++) shared.note(clock);
        const day = clock + 86_400_000;
        const scan = backfill({ heads: shared });
        scan.backfillLevels();
        await scan.whenBackfilled();
        expect(fetched).toEqual(["youtube:mv"]);
        expect(clock).toBeGreaterThanOrEqual(day);
      });

      it("an added song's level share spent leaves it free to use the day's heads", async () => {
        await printedOne();
        const s = store();
        for (let i = 0; i < LEVEL_ADD_SHARE; i++) s.noteRequest("scan:+levels", clock);
        const start = clock;
        const scan = backfill();
        scan.backfillLevels();
        await scan.whenBackfilled();
        expect(fetched).toEqual(["youtube:mv"]);
        expect(clock - start).toBeLessThan(86_400_000);
      });

      it("a copy whose source does not play here, or that has a level, is not fetched", async () => {
        await printedOne();
        const off = backfill({ plays: () => false });
        off.backfillLevels();
        await off.whenBackfilled();
        const levelled = backfill({ levels: { ...levels(), levelless: () => [] } });
        levelled.backfillLevels();
        await levelled.whenBackfilled();
        expect(fetched).toEqual([]);
      });
    });

  });

  it("a second scan prints nothing it printed before", async () => {
    mvPair({ title: "Other Words" });
    sound["/music/a.opus"] = [1, 0]; sound["/heads/mv"] = [2, 30];
    const first = new LibraryScan(deps());
    first.start();
    await first.whenDone();
    expect(fetched).toEqual(["youtube:mv"]);
    let printed = 0;
    const again = new LibraryScan(deps({ printFile: async () => { printed++; return "done"; } }));
    again.start();
    await again.whenDone();
    expect(printed).toBe(0);
    expect(fetched).toEqual(["youtube:mv"]);
    expect(requests).toBe(1);
  });

  it("the finer check fetches a printed stream's head again, counted", async () => {
    mvPair({ title: "Something Else Entirely" });
    identity.heard("youtube:mv", { ...print("intro30"), head: true });
    sound["/music/a.opus"] = [3, 0]; sound["/heads/mv"] = [3, 30];
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).toBe(songOf("a"));
    expect(fetched).toEqual(["youtube:mv"]);
    expect(requests).toBe(1);
  });

  it("a separated pair stays apart, with nothing offered", async () => {
    mvPair();
    store().setApart("downloaded:a", "youtube:mv", 5);
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("a"))).toEqual([]);
    expect(offered(songOf("mv"))).toEqual([]);
  });

  it("titles naming different versions are offered, never merged", async () => {
    mvPair({ title: "曲名 (Live)", channel: "A - Topic", artists: ["A"] });
    lib.trackById("a")!.title = "曲名";
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
    expect(scan.state()).toMatchObject({ merged: 0, suggested: 1 });
  });

  it("titles that disagree merge when the finer check confirms, and are offered when it does not", async () => {
    mvPair({ title: "Something Else Entirely" });
    sound["/music/a.opus"] = [3, 0]; sound["/heads/mv"] = [3, 30];
    let scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).toBe(songOf("a"));

    mvPair({ title: "Something Else Entirely" });
    sound["/music/a.opus"] = [3, 0]; sound["/heads/mv"] = [4, 30];
    scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
  });

  it("titles that agree only through another name go to the finer check", async () => {
    mvPair({ title: "Something Else Entirely" });
    store().putNames("song:a", [{ field: "title", value: "Something Else Entirely", lang: "en", origin: "youtube", role: "original",
                                  copy: "youtube:a", at: 1 }]);
    sound["/music/a.opus"] = [3, 0]; sound["/heads/mv"] = [4, 30];
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
  });

  it("a suggestion stays one when either song is heard, printed or listened to ahead", async () => {
    mvPair({ title: "Something Else Entirely" });
    sound["/music/a.opus"] = [3, 0]; sound["/heads/mv"] = [4, 30];
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
    for (const key of ["youtube:mv", "youtube:a", "downloaded:a"]) identity.heard(key, print(key === "youtube:mv" ? "intro30" : "song"));
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(store().copiesOfSong(songOf("mv"))).toEqual([]);
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
  });

  it("one track is offered to two songs at once", () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { addedAt: 2 }), t("c", { addedAt: 3 })], playlists: [] });
    expect(identity.offerBySound("song:a", lib.trackById("b")!, "different")).toBe(true);
    expect(identity.offerBySound("song:c", lib.trackById("b")!, "different")).toBe(true);
    expect(offered("song:a")).toEqual(["youtube:b"]);
    expect(offered("song:c")).toEqual(["youtube:b"]);
    expect(store().suggestionsOf("song:a")[0]).toMatchObject({ track: "b", fine: "different" });
    expect(identity.offerBySound("song:b", lib.trackById("a")!, "")).toBe(false);
  });

  it("a pair suggested once is never merged by a later scan", async () => {
    mvPair();
    ask = true;
    let scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
    ask = false;
    scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(scan.state()).toMatchObject({ merged: 0, suggested: 0 });
  });

  it("two songs the user arranged are offered, never merged", async () => {
    mvPair({ songLink: { kind: "user", why: "linked", at: 1 } });
    lib.trackById("a")!.songLink = { kind: "user", why: "linked", at: 1 };
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
  });

  it("Ask me offers a pair whose titles agree", async () => {
    mvPair();
    ask = true;
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
  });

  it("a cover by another credited artist is left to the finer check", async () => {
    mvPair({ title: "Song", artists: ["B"], channel: "B" });
    sound["/music/a.opus"] = [3, 0]; sound["/heads/mv"] = [4, 30];
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(store().suggestionsOf(songOf("mv"))).toMatchObject([{ source: "youtube", id: "a", fine: "different" }]);
  });

  it("recordings named different by MBID are suggested, never merged", async () => {
    mvPair();
    store().addKey(songOf("a"), { kind: "mbid", value: "11111111-1111-4111-8111-111111111111", how: "declared", copy: "downloaded:a" });
    store().addKey(songOf("mv"), { kind: "mbid", value: "22222222-2222-4222-8222-222222222222", how: "sound", copy: "youtube:mv" });
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual(["youtube:a"]);
  });

  it("a pair Chromaprint is unsure of is left alone", async () => {
    mvPair();
    const raw = fixture.intro30.raw.map((v, i) => (v ^ (i % 2 ? 0xfff : 0xaaa)) >>> 0);
    identity.heard("youtube:mv", { duration: 130, raw, compressed: "x", head: true });
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf("mv")).not.toBe(songOf("a"));
    expect(offered(songOf("mv"))).toEqual([]);
    expect(offered(songOf("a"))).toEqual([]);
  });

  it("a stream waits for its source's share and keeps its place, never counted done unprinted", async () => {
    mvPair();
    let open = false;
    const scan = new LibraryScan(deps({
      queue: { requests: () => open ? () => { requests++; } : undefined, working: () => false },
      sleep: async (ms) => { clock += ms; if (ms >= 60_000) open = true; await new Promise((ok) => setImmediate(ok)); },
    }));
    scan.start();
    await scan.whenDone();
    expect(progress.map((x) => x.done)).toEqual([0, 1, 2]);
    expect(fetched).toEqual(["youtube:mv"]);
    expect(songOf("mv")).toBe(songOf("a"));
    expect(scan.state()).toMatchObject({ done: 2, printed: 2, skipped: 0 });
  });

  it("the day's heads and the scan's half of the browse share hold a stream back", async () => {
    for (const fill of ["heads", "share"] as const) {
      mvPair();
      fetched = []; progress = [];
      const s = store();
      if (fill === "heads") for (let i = 0; i < LISTEN_DAILY; i++) s.noteCheck(`youtube:x${i}`, "listen", true, clock);
      else for (let i = 0; i < SCAN_SHARE; i++) s.noteRequest("scan:youtube", clock);
      const scan = new LibraryScan(deps());
      scan.start();
      for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok));
      expect(fetched, fill).toEqual([]);
      expect(scan.state(), fill).toMatchObject({ running: true, done: 1, total: 2 });
      scan.stop();
      await scan.whenDone();
      expect(logs.at(-1), fill).toBe("[scan] stopped: 1 of 2 tracks: 1 printed, 0 skipped, 0 merged, 0 suggested");
    }
  });

  it("the day's heads are one count the scan and Match by sound Always both read and bump", async () => {
    lib.setLibraryForTest({ tracks: ["x1", "x2"].map((id, i) => t(id, { addedAt: i })), playlists: [] });
    for (const id of ["x1", "x2"]) heads[id] = "other-song";
    const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
    for (let i = 0; i < LISTEN_DAILY - 1; i++) shared.note(clock);
    const scan = new LibraryScan(deps({ heads: shared }));
    scan.start();
    for (let i = 0; i < 30; i++) await new Promise((ok) => setImmediate(ok));
    expect(fetched).toEqual(["youtube:x1"]);
    expect(shared.today()).toBe(LISTEN_DAILY);
    scan.stop();
    await scan.whenDone();
  });

  it("a source that fails three heads in a row rests, its tracks waiting", async () => {
    lib.setLibraryForTest({ tracks: ["x1", "x2", "x3", "x4"].map((id, i) => t(id, { addedAt: i })), playlists: [] });
    const scan = new LibraryScan(deps({ fetchHead: async (c, request) => { request(); fetched.push(c.key); return { fault: "source", why: "HTTP 503" }; } }));
    scan.start();
    for (let i = 0; i < 40; i++) await new Promise((ok) => setImmediate(ok));
    expect(logs).toContain("[scan] youtube is not answering; its tracks wait 1 h");
    expect(scan.state()).toMatchObject({ done: 0 });
    scan.stop();
    await scan.whenDone();
  });

  it("a track on a source that does not play here is skipped, and the scan ends", async () => {
    lib.setLibraryForTest({ tracks: [t("y1"), t("sc1", { source: "soundcloud", addedAt: 2 })], playlists: [] });
    heads.y1 = "other-song";
    const scan = new LibraryScan(deps({ plays: (source) => source === "youtube" }));
    scan.start();
    await scan.whenDone();
    expect(scan.state()).toMatchObject({ running: false, done: 2, total: 2, printed: 1, skipped: 1 });
    expect(remembered).toEqual([true, false]);
  });

  it("a file waits while melo is busy, and the scanned track's sound is read once", async () => {
    lib.setLibraryForTest({ tracks: [t("a", { downloaded: true, fileName: "a.opus" }),
                                     t("b", { title: "Other Words", artists: ["B"], channel: "B", duration: 110, downloaded: true, addedAt: 2 }),
                                     t("c", { title: "Third Words", artists: ["C"], channel: "C", duration: 110, downloaded: true, addedAt: 3 })],
                            playlists: [] });
    files["/music/a.opus"] = "song"; files["/music/b.opus"] = "intro10"; files["/music/c.opus"] = "silence5";
    sound["/music/a.opus"] = [3, 0]; sound["/music/b.opus"] = [4, 10]; sound["/music/c.opus"] = [5, 5];
    let busy = 3;
    const decoded: string[] = [], printed: string[] = [];
    const scan = new LibraryScan(deps({
      busy: () => busy-- > 0,
      printFile: async (x) => { printed.push(`${x.id}@${busy}`); identity.heard(`downloaded:${x.id}`, print(files[`/music/${x.id}.opus`])); return "done"; },
      decode: async (file) => { decoded.push(file); return pcm(...(sound[file] ?? [0, 0])); },
    }));
    scan.start();
    await scan.whenDone();
    expect(printed[0]).toBe("a@-1");
    expect(decoded.filter((f) => f === "/music/c.opus")).toHaveLength(1);
    expect(offered(songOf("c")).sort()).toEqual(["youtube:a", "youtube:b"]);
  });

  it("a library closed mid-scan stops it in one line", async () => {
    lib.setLibraryForTest({ tracks: ["x1", "x2"].map((id, i) => t(id, { addedAt: i })), playlists: [] });
    for (const id of ["x1", "x2"]) heads[id] = "other-song";
    let isOpen = true;
    const scan = new LibraryScan(deps({ open: () => isOpen,
      fetchHead: async (c) => { isOpen = false; return { file: `/heads/${c.id}`, duration: 100 }; } }));
    scan.start();
    await scan.whenDone();
    expect(logs.filter((l) => l.startsWith("[scan]"))).toEqual(["[scan] the library closed: 0 of 2 tracks: 0 printed, 0 skipped, 0 merged, 0 suggested"]);
    expect(remembered).toEqual([true]);
  });

  it("a scan reads again the recordings MusicBrainz owes beside its own walk", async () => {
    mvPair();
    let settled = 0, release!: () => void;
    const owed = new Promise<void>((ok) => { release = ok; });
    const scan = new LibraryScan(deps({ settle: async () => { settled++; await owed; } }));
    scan.start();
    await scan.whenDone();
    expect(settled).toBe(1);
    expect(scan.state()).toMatchObject({ done: 2, total: 2, merged: 1 });
    release();
  });

  it("runs everything it starts at the lowest priority, and nothing outside it", async () => {
    mvPair();
    const low: boolean[] = [];
    const scan = new LibraryScan(deps({
      fetchHead: async (c, request) => { request(); low.push(lowPriorityNow()); return { file: `/heads/${c.id}`, duration: 130 }; },
    }));
    expect(lowPriorityNow()).toBe(false);
    scan.start();
    await scan.whenDone();
    expect(low.length).toBeGreaterThan(0);
    expect(low.every(Boolean)).toBe(true);
    expect(lowPriorityNow()).toBe(false);
  });

  it("is not resumed at launch by itself: it only notes that it runs", async () => {
    mvPair();
    const scan = new LibraryScan(deps());
    expect(remembered).toEqual([]);
    scan.start();
    await scan.whenDone();
    expect(remembered).toEqual([true, false]);
  });

  it("Stop stops after the track in hand, and Merge Off starts nothing", async () => {
    lib.setLibraryForTest({ tracks: ["x1", "x2", "x3"].map((id, i) => t(id, { addedAt: i })), playlists: [] });
    for (const id of ["x1", "x2", "x3"]) heads[id] = "other-song";
    let release!: () => void;
    hold = new Promise((ok) => { release = ok; });
    const scan = new LibraryScan(deps());
    scan.start();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(fetched).toEqual(["youtube:x1"]);
    scan.stop();
    release();
    await scan.whenDone();
    expect(scan.state()).toMatchObject({ running: false, done: 0, total: 3 });
    expect(fetched).toEqual(["youtube:x1"]);
    expect(remembered).toEqual([true, false]);
    settings = { ...settings, merge: "off" };
    expect(new LibraryScan(deps()).start()).toBe(false);
  });
  const YT = "bmbAm-fKnbQ", NB = "nb:444834941";
  const acoustid = (copy: string) => ({ kind: "acoustid" as const, value: "5c146b4d-b715-4805-ad32-79f92f037651", how: "sound" as const, copy });
  const clonePair = (nb: Partial<LibraryTrack> = {}, o: { ytPrint?: boolean } = {}) => {
    identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
    lib.setLibraryForTest({ tracks: [
      t(YT, { title: "Clone Clone / GUMI, Kagamine Rin", channel: "Atena", artists: ["Atena"], duration: 150 }),
      t(NB, { source: "nullbeat", title: "Clone Clone (feat. GUMI & KAGAMINE RIN) [Hi-Res]", channel: "Atena",
              artists: ["Atena", "Gumi", "KAGAMINE RIN"], duration: 146, downloaded: true, fileName: "nb.flac", addedAt: 2, ...nb }),
    ], playlists: [] });
    if (o.ytPrint !== false) identity.heard(`youtube:${YT}`, { ...print("song"), head: true });
    identity.learned(`youtube:${YT}`, [acoustid(`youtube:${YT}`)]);
    heads[YT] = "song";
  };
  const download = (name: string, o: { lookup?: boolean } = {}) => {
    identity.heard(`downloaded:${NB}`, print(name));
    if (o.lookup !== false) identity.learned(`downloaded:${NB}`, [acoustid(`downloaded:${NB}`)]);
  };
  const watching = () => {
    const scan = new LibraryScan(deps());
    identity.watchSound(scan);
    return scan;
  };

  it("a download's print merges it into the library song it sounds like, with no scan", async () => {
    clonePair();
    const scan = watching();
    download("fade4");
    await scan.whenPaired();
    expect(songOf(NB)).toBe(`song:${YT}`);
    expect(lib.trackById(NB)!.songLink).toMatchObject({ kind: "sound" });
    expect(logs.filter((l) => l.includes("merged"))).toHaveLength(1);
    expect(scan.state()).toMatchObject({ running: false, merged: 0 });
  });

  it("a print alone pairs through the print index", async () => {
    clonePair();
    const scan = watching();
    download("fade4", { lookup: false });
    await scan.whenPaired();
    expect(songOf(NB)).toBe(`song:${YT}`);
  });

  it("an AcoustID another library song holds merges on agreeing titles when that song has no print", async () => {
    clonePair({}, { ytPrint: false });
    const scan = watching();
    download("other-song");
    await scan.whenPaired();
    expect(songOf(NB)).toBe(`song:${YT}`);
    expect(lib.trackById(NB)!.songLink).toMatchObject({ kind: "sound", why: "acoustid" });
  });

  it("an AcoustID pair Chromaprint calls different is suggested, never merged", async () => {
    clonePair();
    const scan = watching();
    download("other-song");
    await scan.whenPaired();
    expect(songOf(NB)).toBe(`song:${NB}`);
    expect(offered(songOf(NB))).toEqual([`youtube:${YT}`]);
  });

  it("an AcoustID pair Chromaprint is unsure of gets no finer check and is suggested", async () => {
    clonePair({ title: "Something Else Entirely" });
    sound[`/music/${NB}.opus`] = [3, 0]; sound[`/heads/${YT}`] = [3, 0];
    const scan = watching();
    const raw = fixture.song.raw.map((v, i) => (v ^ (i % 2 ? 0xfff : 0xaaa)) >>> 0);
    identity.heard(`downloaded:${NB}`, { duration: 146, raw, compressed: "x" });
    identity.learned(`downloaded:${NB}`, [acoustid(`downloaded:${NB}`)]);
    await scan.whenPaired();
    expect(songOf(NB)).toBe(`song:${NB}`);
    expect(offered(songOf(NB))).toEqual([`youtube:${YT}`]);
    expect(fetched).toEqual([]);
  });

  it("an AcoustID pair of two user-arranged songs, or of recordings named different, is suggested", async () => {
    for (const why of ["user", "mbid"]) {
      clonePair({}, { ytPrint: false });
      if (why === "user") for (const id of [YT, NB]) lib.trackById(id)!.songLink = { kind: "user", why: "linked", at: 1 };
      else {
        store().addKey(`song:${YT}`, { kind: "mbid", value: "11111111-1111-4111-8111-111111111111", how: "sound", copy: `youtube:${YT}` });
        store().addKey(`song:${NB}`, { kind: "mbid", value: "22222222-2222-4222-8222-222222222222", how: "declared", copy: `downloaded:${NB}` });
      }
      const scan = watching();
      download("other-song");
      await scan.whenPaired();
      expect(songOf(NB), why).toBe(`song:${NB}`);
      expect(offered(songOf(NB)), why).toEqual([`youtube:${YT}`]);
      lib.closeLibrary();
    }
  });

  it("a pair the background suggested is never merged by a later scan", async () => {
    clonePair();
    ask = true;
    const watcher = watching();
    download("fade4");
    await watcher.whenPaired();
    expect(offered(songOf(NB))).toEqual([`youtube:${YT}`]);
    ask = false;
    files[`/music/${NB}.opus`] = "fade4";
    const scan = new LibraryScan(deps());
    scan.start();
    await scan.whenDone();
    expect(songOf(NB)).toBe(`song:${NB}`);
    expect(scan.state()).toMatchObject({ merged: 0, suggested: 0 });
  });

  it("a pairing waiting when melo quit runs after the restart", async () => {
    clonePair();
    const before = new LibraryScan(deps({ open: () => false }));
    identity.watchSound(before);
    download("fade4");
    await before.whenPaired();
    expect(songOf(NB)).toBe(`song:${NB}`);
    expect(store().pairings().map((x) => x.track)).toEqual([NB]);
    const after = new LibraryScan(deps());
    after.resumePairings();
    await after.whenPaired();
    expect(songOf(NB)).toBe(`song:${YT}`);
    expect(store().pairings()).toEqual([]);
  });

  it("pairs between the downloads of a batch, and waits while a play starts", async () => {
    clonePair();
    let busy = 3;
    const scan = new LibraryScan(deps({ downloading: () => true, busy: () => busy-- > 0 }));
    identity.watchSound(scan);
    download("fade4");
    await scan.whenPaired();
    expect(busy).toBe(-1);
    expect(songOf(NB)).toBe(`song:${YT}`);
  });

  it("pairings that read files for the finer check run 2 s apart", async () => {
    identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
    lib.setLibraryForTest({ tracks: [t("a", { downloaded: true, fileName: "a.opus" }),
                                     t("b", { title: "Other Words", artists: ["B"], channel: "B", duration: 110, downloaded: true, addedAt: 2 }),
                                     t("c", { title: "Third Words", artists: ["C"], channel: "C", duration: 110, downloaded: true, addedAt: 3 })],
                            playlists: [] });
    identity.heard("downloaded:a", print("song"));
    sound["/music/a.opus"] = [3, 0]; sound["/music/b.opus"] = [4, 10]; sound["/music/c.opus"] = [5, 5];
    const decoded: Array<[string, number]> = [];
    const scan = new LibraryScan(deps({ decode: async (file) => { decoded.push([file, clock]); return pcm(...(sound[file] ?? [0, 0])); } }));
    identity.watchSound(scan);
    identity.heard("downloaded:b", print("intro10"));
    identity.heard("downloaded:c", print("silence5"));
    await scan.whenPaired();
    const times = [...new Set(decoded.map(([, at]) => at))];
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(2000);
    expect(offered(songOf("b")).sort()).toEqual(["youtube:a", "youtube:c"]);
    expect(offered(songOf("c"))).toEqual(["youtube:a"]);
  });

  it("a version word in one title suggests the pair, never merges it", async () => {
    for (const name of ["fade4", "other-song"]) {
      clonePair({ title: "Clone Clone (Off Vocal)" });
      const scan = watching();
      download(name);
      await scan.whenPaired();
      expect(songOf(NB), name).toBe(`song:${NB}`);
      expect(offered(songOf(NB)), name).toEqual([`youtube:${YT}`]);
      expect(fetched, name).toEqual([]);
    }
  });

  it("titles that disagree go to the finer check, its head counted", async () => {
    for (const [seed, merged] of [[3, true], [4, false]] as const) {
      clonePair({ title: "Something Else Entirely" });
      fetched = []; requests = 0;
      sound[`/music/${NB}.opus`] = [3, 0]; sound[`/heads/${YT}`] = [seed, 0];
      const scan = watching();
      download("fade4");
      await scan.whenPaired();
      expect(songOf(NB) === `song:${YT}`, String(seed)).toBe(merged);
      if (!merged) expect(offered(songOf(NB))).toEqual([`youtube:${YT}`]);
      expect(fetched, String(seed)).toEqual([`youtube:${YT}`]);
      expect(requests, String(seed)).toBe(1);
      expect(store().requestsSince(0).filter((r) => r.source === "scan:youtube"), String(seed)).toHaveLength(1);
      lib.closeLibrary();
    }
  });

  it("Ask me suggests the pair", async () => {
    clonePair();
    ask = true;
    const scan = watching();
    download("fade4");
    await scan.whenPaired();
    expect(songOf(NB)).toBe(`song:${NB}`);
    expect(offered(songOf(NB))).toEqual([`youtube:${YT}`]);
  });

  it("a separated pair is left alone", async () => {
    clonePair();
    store().setApart(`downloaded:${NB}`, `youtube:${YT}`, 5);
    const scan = watching();
    download("fade4");
    await scan.whenPaired();
    expect(songOf(NB)).toBe(`song:${NB}`);
    expect(offered(songOf(NB))).toEqual([]);
    expect(offered(`song:${YT}`)).toEqual([]);
  });

  it("Merge Off pairs nothing, even a print heard before it was turned off", async () => {
    for (const before of [false, true]) {
      clonePair();
      const scan = watching();
      if (!before) settings = { ...settings, merge: "off" };
      download("fade4");
      settings = { ...settings, merge: "off" };
      await scan.whenPaired();
      settings = { ...settings, merge: "likely" };
      expect(songOf(NB), String(before)).toBe(`song:${NB}`);
      expect(offered(songOf(NB)), String(before)).toEqual([]);
      lib.closeLibrary();
    }
  });

  const HOLE = "qe29NgNqJZw", ADD = "nb:409274067";
  const added = { source: "nullbeat", title: "the Hole (feat. Rei Adachi) [Hi-Res]", channel: "r-906", artists: ["r-906"], duration: 233 };
  const holePair = () => {
    identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
    lib.setLibraryForTest({ tracks: [t(HOLE, { title: "the Hole / 足立レイ", channel: "r-906", artists: ["r-906"], duration: 237,
                                               downloaded: true, fileName: "hole.opus" }),
                                     t(ADD, { ...added, addedAt: 2 })], playlists: [] });
    identity.heard(`downloaded:${HOLE}`, print("song"));
    heads[ADD] = "fade4";
  };
  const addStreamed = (id = ADD, extra: Partial<LibraryTrack> = {}) => lib.addTrack({ id, ...added, thumbnail: "", ...extra });
  const turns = async (n: number) => { for (let i = 0; i < n; i++) await new Promise((ok) => setImmediate(ok)); };

  it("a streamed track added is printed and paired at once, its head counted", async () => {
    for (const [seed, merged] of [[3, true], [4, false]] as const) {
      holePair();
      fetched = []; requests = 0;
      sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${ADD}`] = [seed, 0];
      const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
      const scan = new LibraryScan(deps({ heads: shared }));
      identity.watchSound(scan);
      addStreamed();
      scan.added([ADD]);
      await scan.whenPaired();
      expect(songOf(ADD) === `song:${HOLE}`, String(seed)).toBe(merged);
      if (!merged) expect(offered(songOf(ADD)), String(seed)).toEqual([`youtube:${HOLE}`]);
      expect(store().storedPrint(`nullbeat:${ADD}`)?.head, String(seed)).toBe(true);
      expect(fetched, String(seed)).toEqual([`nullbeat:${ADD}`]);
      expect(requests, String(seed)).toBe(1);
      expect(store().requestsSince(0).filter((r) => r.source === "scan:nullbeat"), String(seed)).toHaveLength(1);
      expect(shared.today(), String(seed)).toBe(1);
      expect(store().pairings(), String(seed)).toEqual([]);
      lib.closeLibrary();
    }
  });

  it("an add under Ask me is suggested, and one across a separated pair left alone", async () => {
    for (const rule of ["ask", "apart"] as const) {
      holePair();
      sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${ADD}`] = [3, 0];
      ask = rule === "ask";
      if (rule === "apart") store().setApart(`downloaded:${HOLE}`, `nullbeat:${ADD}`, 5);
      const scan = watching();
      addStreamed();
      scan.added([ADD]);
      await scan.whenPaired();
      expect(songOf(ADD), rule).toBe(`song:${ADD}`);
      expect(offered(songOf(ADD)), rule).toEqual(rule === "ask" ? [`youtube:${HOLE}`] : []);
      lib.closeLibrary();
    }
  });

  it("an add under Merge Off fetches nothing; a file, a printed stream or an unplayable source neither", async () => {
    holePair();
    settings = { ...settings, merge: "off" };
    let scan = watching();
    addStreamed();
    scan.added([ADD]);
    await scan.whenPaired();
    expect(fetched).toEqual([]);
    expect(store().pairings()).toEqual([]);
    settings = { ...settings, merge: "likely" };
    identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
    identity.heard(`nullbeat:${ADD}`, { ...print("fade4"), head: true });
    lib.addTrack({ id: "file1", title: "Other", channel: "B", duration: 100, thumbnail: "" });
    lib.trackById("file1")!.downloaded = true;
    addStreamed("sc1", { source: "soundcloud" });
    scan = new LibraryScan(deps({ plays: (source) => source !== "soundcloud" }));
    scan.added([ADD, "file1", "sc1"]);
    await scan.whenPaired();
    expect(fetched).toEqual([]);
    expect(store().pairings()).toEqual([]);
  });

  it("an add of 50 tracks fetches one head at a time, paced, under the day's cap", async () => {
    holePair();
    let at = 0, most = 0;
    const started: number[] = [];
    const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
    for (let i = 0; i < LISTEN_DAILY - 30; i++) shared.note(clock);
    let isOpen = true;
    const scan = new LibraryScan(deps({
      heads: shared, open: () => isOpen,
      sleep: async (ms) => { if (ms < 60_000) clock += ms; await new Promise((ok) => setImmediate(ok)); },
      fetchHead: async (c, request) => {
        request();
        fetched.push(c.key);
        started.push(clock);
        most = Math.max(most, ++at);
        await new Promise((ok) => setImmediate(ok));
        at--;
        return { file: `/heads/${c.id}`, duration: 100 };
      },
      printOf: async (file) => {
        let x = [...file].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261);
        const raw = Array.from({ length: 800 }, () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0));
        return { duration: 100, raw, compressed: file };
      },
    }));
    identity.watchSound(scan);
    const ids = Array.from({ length: 50 }, (_, i) => `nb:${i}`);
    for (const id of ids) addStreamed(id, { title: `Song ${id}` });
    scan.added(ids);
    await turns(2000);
    expect(fetched).toHaveLength(30);
    expect(most).toBe(1);
    expect(started.slice(1).every((x, i) => x - started[i] >= 2000)).toBe(true);
    expect(shared.today()).toBe(LISTEN_DAILY);
    expect(store().requestsSince(0).filter((r) => r.source === "scan:nullbeat")).toHaveLength(30);
    expect(store().pairings()).toHaveLength(20);
    clock += 86_400_000;
    await turns(2000);
    expect(fetched).toHaveLength(50);
    expect(most).toBe(1);
    expect(store().pairings()).toEqual([]);
    isOpen = false;
    await scan.whenPaired();
  }, 30_000);

  it("a scan and an add never fetch two heads at once", async () => {
    lib.setLibraryForTest({ tracks: ["x1", "x2", "x3"].map((id, i) => t(id, { title: `Song ${id}`, addedAt: i })), playlists: [] });
    let at = 0, most = 0;
    const scan = new LibraryScan(deps({
      fetchHead: async (c, request) => {
        request();
        fetched.push(c.key);
        most = Math.max(most, ++at);
        for (let i = 0; i < 5; i++) { clock += 1000; await new Promise((ok) => setImmediate(ok)); }
        at--;
        return { fault: "copy", why: "gone" };
      },
    }));
    identity.watchSound(scan);
    scan.start();
    for (const id of ["a1", "a2", "a3"]) addStreamed(id, { title: `Song ${id}` });
    scan.added(["a1", "a2", "a3"]);
    await scan.whenDone();
    await scan.whenPaired();
    expect(fetched).toHaveLength(6);
    expect(most).toBe(1);
  });

  const MATCHED = "6-tGjL9rM8E";
  const matchedCopy = (state: "merged" | "offered" = "merged", kind: "likely" | "sound" = "sound") => {
    addStreamed();
    store().putCopy({ songId: `song:${ADD}`, source: "youtube", id: MATCHED, state, link: { kind, why: kind === "sound" ? "fingerprint" : "metadata", at: 1 },
                      data: { title: "the Hole (feat. Rei Adachi)", artists: ["r-906"], channel: "r-906", duration: 234 }, used: 1 });
    heads[MATCHED] = "fade4";
  };

  it("a print heard on a sound-linked matched copy pairs its song with the library song it sounds like", async () => {
    for (const [seed, merged] of [[3, true], [4, false]] as const) {
      holePair();
      fetched = []; requests = 0;
      sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${MATCHED}`] = [seed, 0];
      const scan = watching();
      matchedCopy();
      identity.heard(`youtube:${MATCHED}`, { ...print("fade4"), head: true });
      await scan.whenPaired();
      expect(songOf(ADD) === `song:${HOLE}`, String(seed)).toBe(merged);
      if (!merged) expect(offered(songOf(ADD)), String(seed)).toEqual([`youtube:${HOLE}`]);
      expect(fetched, String(seed)).toEqual([`youtube:${MATCHED}`]);
      expect(store().requestsSince(0).filter((r) => r.source === "scan:youtube"), String(seed)).toHaveLength(1);
      expect(store().pairings(), String(seed)).toEqual([]);
      lib.closeLibrary();
    }
  });

  it("a library track printed later meets a song's matched copy printed before", async () => {
    identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
    lib.setLibraryForTest({ tracks: [t(HOLE, { title: "the Hole / 足立レイ", channel: "r-906", artists: ["r-906"], duration: 237,
                                               downloaded: true, fileName: "hole.opus" })], playlists: [] });
    matchedCopy();
    identity.heard(`youtube:${MATCHED}`, { ...print("fade4"), head: true });
    sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${MATCHED}`] = [3, 0];
    const scan = watching();
    identity.heard(`downloaded:${HOLE}`, print("song"));
    await scan.whenPaired();
    expect(songOf(ADD)).toBe(`song:${HOLE}`);
    expect(fetched).toEqual([`youtube:${MATCHED}`]);
  });

  it("a matched copy's pair keeps every guard: Ask me, apart, a version word, Merge Off, an offered copy", async () => {
    for (const rule of ["ask", "apart", "veto", "off", "offered"] as const) {
      holePair();
      fetched = [];
      sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${MATCHED}`] = [3, 0];
      ask = rule === "ask";
      const scan = watching();
      matchedCopy(rule === "offered" ? "offered" : "merged");
      if (rule === "apart") store().setApart(`downloaded:${HOLE}`, `youtube:${MATCHED}`, 5);
      if (rule === "veto") lib.trackById(ADD)!.title = "the Hole (Off Vocal)";
      if (rule === "off") settings = { ...settings, merge: "off" };
      identity.heard(`youtube:${MATCHED}`, { ...print("fade4"), head: true });
      settings = { ...settings, merge: "off" === rule ? "off" : "likely" };
      await scan.whenPaired();
      settings = { ...settings, merge: "likely" };
      expect(songOf(ADD), rule).toBe(`song:${ADD}`);
      const suggested = store().suggestionsOf(songOf(ADD)).map((x) => `${x.source}:${x.id}`);
      expect(suggested, rule).toEqual(rule === "ask" || rule === "veto" ? [`youtube:${HOLE}`] : []);
      expect(store().suggestionsOf(`song:${HOLE}`), rule).toEqual([]);
      if (rule !== "ask" && rule !== "veto") expect(fetched, rule).toEqual([]);
      lib.closeLibrary();
    }
  });

  it("an add is checking from its head's fetch until its pair is done or it fails; one held on the day's cap never is", async () => {
    for (const end of ["paired", "failed", "capped", "off"] as const) {
      holePair();
      sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${ADD}`] = [3, 0];
      const seen: Array<[string[], boolean]> = [];
      const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
      if (end === "capped") for (let i = 0; i < LISTEN_DAILY; i++) shared.note(clock);
      let pairs = 0;
      const scan = new LibraryScan(deps({
        heads: shared,
        checking: (ids, on) => seen.push([[...ids], on]),
        changed: () => { pairs++; },
        fetchHead: async (c, request): Promise<FetchedHead> => {
          request();
          expect(seen, end).toEqual([[[ADD], true]]);
          if (end === "off") settings = { ...settings, merge: "off" };
          if (end === "failed") return { fault: "copy", why: "HTTP 410" };
          return { file: `/heads/${c.id}`, duration: fixture[heads[c.id]].duration };
        },
      }));
      identity.watchSound(scan);
      addStreamed();
      scan.added([ADD]);
      expect(seen, end).toEqual([]);
      if (end === "capped") await turns(50);
      else await scan.whenPaired();
      expect(seen, end).toEqual(end === "capped" ? [] : [[[ADD], true], [[ADD], false]]);
      if (end === "paired") expect(pairs, end).toBe(1);
      settings = { ...settings, merge: "likely" };
      if (end === "capped") { lib.closeLibrary(); await scan.whenPaired(); }
      else lib.closeLibrary();
    }
  });

  it("an add of several tracks checks one at a time: a track waiting its turn is not checking", async () => {
    holePair();
    const seen: Array<[string[], boolean]> = [];
    const gates: Array<() => void> = [];
    const scan = new LibraryScan(deps({ checking: (ids, on) => seen.push([[...ids], on]),
                                        fetchHead: async (c, request) => {
                                          request(); fetched.push(c.key);
                                          await new Promise<void>((ok) => gates.push(ok));
                                          return { fault: "copy", why: "gone" };
                                        } }));
    identity.watchSound(scan);
    for (const id of ["a1", "a2", "a3"]) addStreamed(id, { title: `Song ${id}` });
    scan.added(["a1", "a2", "a3"]);
    expect(seen).toEqual([]);
    await turns(10);
    expect(fetched).toEqual(["nullbeat:a1"]);
    expect(seen).toEqual([[["a1"], true]]);
    gates.shift()!();
    await turns(20);
    expect(fetched).toEqual(["nullbeat:a1", "nullbeat:a2"]);
    expect(seen).toEqual([[["a1"], true], [["a1"], false], [["a2"], true]]);
    gates.shift()!();
    await turns(20);
    gates.shift()!();
    await scan.whenPaired();
    expect(seen).toEqual([[["a1"], true], [["a1"], false], [["a2"], true], [["a2"], false], [["a3"], true], [["a3"], false]]);
  });

  it("an add held by a metered network says nothing until its check starts", async () => {
    holePair();
    sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${ADD}`] = [3, 0];
    const seen: Array<[string[], boolean]> = [];
    let metered = true;
    const scan = new LibraryScan(deps({ metered: () => metered, checking: (ids, on) => seen.push([[...ids], on]),
                                        sleep: async () => { await new Promise((ok) => setImmediate(ok)); } }));
    identity.watchSound(scan);
    addStreamed();
    scan.added([ADD]);
    await turns(30);
    expect(seen).toEqual([]);
    expect(fetched).toEqual([]);
    metered = false;
    await scan.whenPaired();
    expect(seen).toEqual([[[ADD], true], [[ADD], false]]);
  });

  it("a check held by a download while it waits says nothing until it runs", async () => {
    holePair();
    sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${ADD}`] = [3, 0];
    const seen: Array<[string[], boolean]> = [];
    let downloading = false;
    const scan = new LibraryScan(deps({ downloading: () => downloading, checking: (ids, on) => seen.push([[...ids], on]),
                                        sleep: async () => { await new Promise((ok) => setImmediate(ok)); } }));
    identity.watchSound(scan);
    addStreamed();
    scan.added([ADD]);
    downloading = true;
    await turns(30);
    expect(seen).toEqual([]);
    downloading = false;
    await scan.whenPaired();
    expect(seen).toEqual([[[ADD], true], [[ADD], false]]);
  });

  it("an add made again while its pairing runs keeps checking until the second turn ends", async () => {
    holePair();
    const seen: Array<[string[], boolean]> = [];
    const gates: Array<() => void> = [];
    const scan = new LibraryScan(deps({ checking: (ids, on) => seen.push([[...ids], on]),
                                        fetchHead: async (c, request): Promise<FetchedHead> => {
                                          request(); fetched.push(c.key);
                                          await new Promise<void>((ok) => gates.push(ok));
                                          return { fault: "copy", why: "gone" };
                                        } }));
    identity.watchSound(scan);
    addStreamed();
    scan.added([ADD]);
    await turns(10);
    expect(fetched).toEqual([`nullbeat:${ADD}`]);
    scan.added([ADD]);
    gates.shift()!();
    await turns(20);
    expect(fetched).toHaveLength(2);
    expect(seen).toEqual([[[ADD], true]]);
    gates.shift()!();
    await scan.whenPaired();
    expect(seen).toEqual([[[ADD], true], [[ADD], false]]);
  });

  it("a track that cannot be read is told done and the pairing goes on", async () => {
    holePair();
    const seen: Array<[string[], boolean]> = [];
    let reads = 0;
    const s = store();
    const scan = new LibraryScan(deps({
      store: { ...s, trackById: (id: string) => {
        if (id === "a1" && reads++ > 0) throw new Error("locked");
        return s.trackById(id);
      } },
      checking: (ids, on) => seen.push([[...ids], on]),
      fetchHead: async (c, request) => { request(); fetched.push(c.key); return { fault: "copy", why: "gone" }; },
    }));
    for (const id of ["a1", "a2"]) addStreamed(id, { title: `Song ${id}` });
    scan.added(["a1", "a2"]);
    await scan.whenPaired();
    expect(fetched).toEqual(["nullbeat:a2"]);
    expect(seen).toEqual([[["a2"], true], [["a2"], false]]);
  });

  it("an add with nothing to check says nothing", async () => {
    holePair();
    const seen: Array<[string[], boolean]> = [];
    identity.heard(`nullbeat:${ADD}`, { ...print("fade4"), head: true });
    const scan = new LibraryScan(deps({ checking: (ids, on) => seen.push([[...ids], on]) }));
    addStreamed();
    scan.added([ADD]);
    await scan.whenPaired();
    expect(seen).toEqual([]);
  });

  it("a head an add fetches logs under its own tag", async () => {
    holePair();
    const scan = new LibraryScan(deps({ fetchHead: async (c, request) => { request(); fetched.push(c.key); return { fault: "copy", why: "HTTP 410" }; } }));
    identity.watchSound(scan);
    addStreamed();
    scan.added([ADD]);
    await scan.whenPaired();
    expect(logs).toContain(`[sound] nullbeat:${ADD}: HTTP 410`);
    expect(logs.filter((l) => l.startsWith("[scan]"))).toEqual([]);
  });

  it("a head in flight elsewhere holds the scan's", async () => {
    lib.setLibraryForTest({ tracks: [t("x1")], playlists: [] });
    heads.x1 = "other-song";
    const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
    const release = shared.claim()!;
    const scan = new LibraryScan(deps({ heads: shared }));
    scan.start();
    await turns(30);
    expect(fetched).toEqual([]);
    release();
    await scan.whenDone();
    expect(fetched).toEqual(["youtube:x1"]);
  });

  it("a likely matched copy gives at most a suggestion, never pulls two library songs together", async () => {
    for (const aPrinted of [false, true]) {
      identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
      lib.setLibraryForTest({ tracks: [t("studio", { title: "Song", duration: 100 }),
                                       t("live", { title: "Song", duration: 100, downloaded: true, fileName: "live.opus", addedAt: 2 })], playlists: [] });
      store().putCopy({ songId: "song:studio", source: "youtube", id: "XXXXXXXXXXX", state: "merged", link: { kind: "likely", why: "metadata", at: 1 },
                        data: { title: "Song", artists: ["A"], duration: 101 }, used: 1 });
      if (aPrinted) identity.heard("youtube:studio", { ...print("other-song"), head: true });
      const scan = watching();
      identity.heard("youtube:XXXXXXXXXXX", { ...print("fade4"), head: true });
      await scan.whenPaired();
      identity.heard("downloaded:live", print("song"));
      await scan.whenPaired();
      expect(songOf("live"), String(aPrinted)).toBe("song:live");
      expect(songOf("studio"), String(aPrinted)).toBe("song:studio");
      expect(logs.filter((l) => l.includes("merged")), String(aPrinted)).toEqual([]);
      lib.closeLibrary(); logs = [];
    }
  });

  it("a print heard on a likely matched copy is suggested, never merged", async () => {
    holePair();
    sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${MATCHED}`] = [3, 0];
    const scan = watching();
    matchedCopy("merged", "likely");
    identity.heard(`youtube:${MATCHED}`, { ...print("fade4"), head: true });
    await scan.whenPaired();
    expect(songOf(ADD)).toBe(`song:${ADD}`);
    expect(store().suggestionsOf(songOf(ADD)).map((x) => `${x.source}:${x.id}`)).toEqual([`youtube:${HOLE}`]);
    expect(fetched).toEqual([]);
  });

  it("the user's race: a likely copy's suggestion is paired again once the add's own head confirms the copy", async () => {
    for (const asked of [false, true]) {
      holePair();
      ask = asked;
      sound[`/music/${HOLE}.opus`] = [3, 0]; sound[`/heads/${ADD}`] = [3, 0];
      const scan = watching();
      matchedCopy("merged", "likely");
      identity.heard(`youtube:${MATCHED}`, { ...print("fade4"), head: true });
      await scan.whenPaired();
      expect(store().suggestionsOf(songOf(ADD)).map((x) => [`${x.source}:${x.id}`, x.cap ?? ""]), String(asked))
        .toEqual([[`youtube:${HOLE}`, asked ? "" : `youtube:${MATCHED}`]]);
      scan.added([ADD]);
      await scan.whenPaired();
      expect(store().storedCopy("youtube", MATCHED)?.link.kind, String(asked)).toBe("sound");
      expect(songOf(ADD), String(asked)).toBe(asked ? `song:${ADD}` : `song:${HOLE}`);
      expect(store().suggestionsOf(songOf(ADD)).map((x) => `${x.source}:${x.id}`), String(asked)).toEqual(asked ? [`youtube:${HOLE}`] : []);
      lib.closeLibrary();
    }
  });

  it("saving a 1,000-track playlist queues no heads; Add to Library does", async () => {
    lib.setLibraryForTest({ tracks: [], playlists: [] });
    const scan = watching();
    const listed: string[] = [];
    const library = addHooks({ onTracksAdded: lib.onTracksAdded, listed: (ids) => listed.push(...ids), scan });
    try {
      lib.addPlaylist("PL1", "Big", "", Array.from({ length: 1000 }, (_, i) =>
        ({ id: `pl${i}`, title: `Song ${i}`, channel: "C", duration: 100, thumbnail: "" })));
      await scan.whenPaired();
      expect(listed).toHaveLength(1000);
      expect(fetched).toEqual([]);
      expect(store().pairings()).toEqual([]);
      heads.one = "other-song";
      lib.addTrack({ id: "one", title: "One", channel: "C", duration: 100, thumbnail: "" });
      library(["one"]);
      await scan.whenPaired();
      expect(fetched).toEqual(["youtube:one"]);
    } finally { lib.onTracksAdded(null); }
  });

  it("300 Library adds use at most half a day's heads and leave the rest", async () => {
    lib.setLibraryForTest({ tracks: [t("x1", { title: "Scanned" })], playlists: [] });
    const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
    let isOpen = true;
    const scan = new LibraryScan(deps({
      heads: shared, open: () => isOpen,
      sleep: async (ms) => { if (ms < 60_000) clock += ms; await new Promise((ok) => setImmediate(ok)); },
      fetchHead: async (c, request) => { request(); fetched.push(c.key); return { file: `/heads/${c.id}`, duration: 100 }; },
      printOf: async (file) => {
        let x = [...file].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261);
        return { duration: 100, raw: Array.from({ length: 800 }, () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0)), compressed: file };
      },
    }));
    identity.watchSound(scan);
    const ids = Array.from({ length: 300 }, (_, i) => `a${i}`);
    for (const id of ids) lib.addTrack({ id, title: `Song ${id}`, channel: "C", duration: 100, thumbnail: "" });
    scan.added(ids);
    await turns(8000);
    expect(ADD_SHARE).toBe(LISTEN_DAILY / 2);
    expect(fetched).toHaveLength(ADD_SHARE);
    expect(shared.today()).toBe(ADD_SHARE);
    expect(store().pairings()).toHaveLength(300 - ADD_SHARE);
    scan.start();
    await turns(200);
    expect(fetched.length).toBeGreaterThan(ADD_SHARE);
    scan.stop();
    isOpen = false;
    await scan.whenDone();
  }, 60_000);

  it("two head fetchers woken in the same turn fetch one at a time", async () => {
    lib.setLibraryForTest({ tracks: ["x1", "x2", "x3"].map((id, i) => t(id, { title: `Song ${id}`, addedAt: i })), playlists: [] });
    for (const id of ["x1", "x2", "x3"]) heads[id] = "other-song";
    const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
    let open!: () => void, gate = new Promise<void>((ok) => { open = ok; });
    const tick = () => { const o = open; gate = new Promise<void>((ok) => { open = ok; }); o(); };
    let busy = true, at = 0, most = 0;
    const make = () => new LibraryScan(deps({
      heads: shared, busy: () => busy,
      sleep: async (ms) => { clock += ms; await gate; },
      fetchHead: async (c, request) => {
        request();
        fetched.push(c.key);
        most = Math.max(most, ++at);
        await new Promise((ok) => setImmediate(ok));
        at--;
        return { file: `/heads/${c.id}`, duration: 100 };
      },
    }));
    const a = make(), b = make();
    a.start(); b.start();
    await turns(5);
    busy = false;
    for (let i = 0; i < 300 && (a.state().running || b.state().running); i++) { tick(); await turns(3); }
    expect(fetched.length).toBeGreaterThan(1);
    expect(most).toBe(1);
    a.stop(); b.stop();
  });

  it("a new print is paired while added tracks wait on the day's cap", async () => {
    clonePair();
    const shared = new HeadLog({ checks: store(), now: () => clock, log: () => {} });
    for (let i = 0; i < LISTEN_DAILY; i++) shared.note(clock);
    const scan = new LibraryScan(deps({ heads: shared,
      sleep: (ms) => ms >= 60_000 ? new Promise<void>(() => {}) : (clock += ms, new Promise((ok) => setImmediate(ok))) }));
    identity.watchSound(scan);
    addStreamed();
    scan.added([ADD]);
    await turns(50);
    expect(fetched).toEqual([]);
    download("fade4");
    await turns(50);
    expect(songOf(NB)).toBe(`song:${YT}`);
  });

  describe("Look up", () => {
    let ran: string[], paced: boolean[], answers: Record<string, "found" | "none" | "unanswered">, wait: Promise<void> | undefined;
    const found = (x: LibraryTrack) => {
      if (lib.trackById(x.id)) lib.applyLookup(x.id, { source: "musicbrainz", cleanTitle: "Song", artist: "Artist", confidence: 0.95 });
      else lib.applyOutsideLookup(x, { source: "musicbrainz", cleanTitle: "Song", artist: "Artist", confidence: 0.95 });
      lib.noteLookup(x, true);
    };
    const lookups = (): SongLookups => ({
      last: (x) => lib.lastLookup(x),
      run: async (x) => {
        ran.push(x.id);
        if (wait) await wait;
        const r = answers[x.id] ?? "found";
        if (r === "found") found(x);
        else if (r !== "unanswered") lib.noteLookup(x, false);
        else lib.noteLookupFailed(x);
        return r;
      },
      pace: (on) => paced.push(on),
    });
    beforeEach(() => {
      ran = []; paced = []; answers = {}; wait = undefined;
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { songId: "song:b" }), t("c", { songId: "song:b", addedAt: 2 }), t("d", { addedAt: 3 })],
                              playlists: [] });
      found(lib.trackById("d")!);
    });

    it("runs on each song never looked up, once a song, with Merge off too, and counts what it found", async () => {
      settings = { ...settings, merge: "off" };
      answers.b = "none";
      const scan = new LibraryScan(deps({ songLookup: lookups() }));
      expect(scan.start()).toBe(true);
      await scan.whenDone();
      expect(ran).toEqual(["a", "b"]);
      expect(paced).toEqual([true, false]);
      expect(scan.state()).toMatchObject({ done: 4, total: 4, lookedUp: 2, found: 1, notFound: 1 });
      expect(logs.at(-1)).toBe("[scan] 4 of 4 tracks: 0 printed, 0 skipped, 0 merged, 0 suggested; 2 looked up: 1 found, 1 nothing found");
      ran = [];
      scan.start();
      await scan.whenDone();
      expect(ran).toEqual([]);
      expect(scan.state()).toMatchObject({ done: 4, total: 4, lookedUp: 0 });
    });

    it("a song added, then played, then scanned asks each source once", async () => {
      settings = { ...settings, merge: "off" };
      const asked: string[] = [];
      const L = new LookupQueue({
        enabled: () => true, track: (id) => lib.trackById(id), songOf: (x) => x.songId || `song:${x.id}`, last: (x) => lib.lastLookup(x),
        run: async (x) => { for (const s of ["ytmusic", "musicbrainz", "deezer", "acoustid"]) asked.push(`${x.id} ${s}`); found(x); return "found" as const; },
        busy: () => false, now: () => clock, sleep: async () => {}, log: () => {},
      });
      await L.added("a");
      L.play("a");
      await L.whenIdle();
      const scan = new LibraryScan(deps({ songLookup: { last: (x) => lib.lastLookup(x), run: (x) => L.lookUp(x) } }));
      scan.start();
      await scan.whenDone();
      expect(asked.filter((x) => x.startsWith("a "))).toEqual(["a ytmusic", "a musicbrainz", "a deezer", "a acoustid"]);
      expect(scan.state()).toMatchObject({ lookedUp: 1 });
    });

    it("a song played outside the Library, then added, played and scanned asks each source once", async () => {
      settings = { ...settings, merge: "off" };
      const asked: string[] = [];
      const id = "vidOUTSIDE1", row = { id, title: "Artist - Song", channel: "Artist", duration: 200 };
      lib.songStore().putCopy({ songId: `song:${id}`, source: "youtube", id, state: "merged", link: { kind: "own", why: "played", at: clock },
                                data: { title: row.title, artists: [], channel: row.channel }, used: clock });
      const L = new LookupQueue({
        enabled: () => true, track: (x) => lib.trackById(x), outside: (r) => lib.outsideTrack(r), songOf: (x) => x.songId || `song:${x.id}`,
        last: (x) => lib.lastLookup(x),
        run: async (x) => { for (const s of ["ytmusic", "musicbrainz", "deezer", "acoustid"]) asked.push(`${x.id} ${s}`); found(x); return "found" as const; },
        busy: () => false, now: () => clock, sleep: async () => {}, log: () => {},
      });
      L.play(id, row);
      await L.whenIdle();
      expect(asked).toHaveLength(4);
      lib.addTrack({ ...row, thumbnail: "" });
      await L.added(id);
      L.play(id, row);
      await L.whenIdle();
      const scan = new LibraryScan(deps({ songLookup: { last: (x) => lib.lastLookup(x), run: (x) => L.lookUp(x) } }));
      scan.start();
      await scan.whenDone();
      expect(asked.filter((x) => x.startsWith(`${id} `))).toEqual(["ytmusic", "musicbrainz", "deezer", "acoustid"].map((s) => `${id} ${s}`));
    });

    it("counts each pass on its own: the pass, its done and its total", async () => {
      settings = { ...settings, merge: "off" };
      const scan = new LibraryScan(deps({ songLookup: lookups() }));
      scan.start();
      await scan.whenDone();
      expect(progress.some((p) => p.pass === "lookup" && p.passDone === 2 && p.passTotal === 4)).toBe(true);
      expect(scan.state()).toMatchObject({ pass: "lookup", passDone: 4, passTotal: 4 });
    });

    it("says when it holds and why, and when it goes on", async () => {
      settings = { ...settings, merge: "off" };
      let busyUntil = clock + 10_000;
      const scan = new LibraryScan(deps({ songLookup: lookups(), busy: () => clock < busyUntil, busyWhy: () => "song starting" }));
      scan.start();
      await scan.whenDone();
      expect(logs.filter((m) => m.startsWith("[scan] waiting") || m === "[scan] resuming"))
        .toEqual(["[scan] waiting: song starting", "[scan] resuming"]);
      expect(progress.some((p) => p.waiting === "song starting")).toBe(true);
      expect(scan.state().waiting).toBe("");
      logs = []; progress = []; busyUntil = clock + 1000;
      lib.setLibraryForTest({ tracks: [t("e")], playlists: [] });
      scan.start();
      await scan.whenDone();
      expect(logs.filter((m) => m.startsWith("[scan] waiting"))).toEqual([]);
      expect(progress.every((p) => p.waiting === "")).toBe(true);
    });

    it("comes after the merge walk, each track counted once a pass", async () => {
      const scan = new LibraryScan(deps({ songLookup: lookups(), fetchHead: async (): Promise<FetchedHead> => ({ fault: "copy", why: "gone" }) }));
      scan.start();
      await scan.whenDone();
      expect(ran).toEqual(["a", "b"]);
      expect(scan.state()).toMatchObject({ done: 8, total: 8, lookedUp: 2 });
    });

    it("stopped with a song in hand, it ends after it; started again it skips the songs looked up", async () => {
      settings = { ...settings, merge: "off" };
      let go!: () => void;
      wait = new Promise((ok) => { go = ok; });
      const scan = new LibraryScan(deps({ songLookup: lookups() }));
      scan.start();
      for (let i = 0; i < 10 && !ran.length; i++) await new Promise((ok) => setImmediate(ok));
      expect(ran).toEqual(["a"]);
      scan.stop();
      go(); wait = undefined;
      await scan.whenDone();
      expect(ran).toEqual(["a"]);
      expect(paced).toEqual([true, false]);
      scan.start();
      await scan.whenDone();
      expect(ran).toEqual(["a", "b"]);
    });

    it("an unanswered lookup is said and asked again by a scan an hour later; a busy melo holds it", async () => {
      settings = { ...settings, merge: "off" };
      answers.a = "unanswered";
      let busy = true;
      const scan = new LibraryScan(deps({ songLookup: lookups(), busy: () => busy }));
      scan.start();
      for (let i = 0; i < 10; i++) await new Promise((ok) => setImmediate(ok));
      expect(ran).toEqual([]);
      busy = false;
      await scan.whenDone();
      expect(logs.at(-1)).toBe("[scan] 4 of 4 tracks: 0 printed, 0 skipped, 0 merged, 0 suggested; 2 looked up: 1 found, 0 nothing found, 1 unanswered");
      ran = [];
      clock = Date.now();
      scan.start();
      await scan.whenDone();
      expect(ran).toEqual([]);
      clock = Date.now() + LOOKUP_FAILED_WAIT_MS[0];
      scan.start();
      await scan.whenDone();
      expect(ran).toEqual(["a"]);
    });

    it("a song that found nothing is asked again after a day, then a week, then 30 days: 10CzO1Zk2yk", async () => {
      settings = { ...settings, merge: "off" };
      lib.setLibraryForTest({ tracks: [t("10CzO1Zk2yk", { title: "Backyard | バックヤード / Wisteria [Original Video]", channel: "wisteriairoha" })],
                              playlists: [] });
      answers["10CzO1Zk2yk"] = "none";
      const scan = new LibraryScan(deps({ songLookup: lookups() }));
      const pass = async (at: number) => { ran = []; clock = at; scan.start(); await scan.whenDone(); return ran.length; };
      const day = 86_400_000, start = Date.now();
      expect(await pass(start)).toBe(1);
      expect(lib.lastLookup(lib.trackById("10CzO1Zk2yk")!)).toMatchObject({ misses: 1 });
      expect(await pass(start + day / 2)).toBe(0);
      expect(await pass(Date.now() + day)).toBe(1);
      expect(lib.lastLookup(lib.trackById("10CzO1Zk2yk")!)).toMatchObject({ misses: 2 });
      expect(await pass(Date.now() + 2 * day)).toBe(0);
      expect(await pass(Date.now() + 7 * day)).toBe(1);
      expect(await pass(Date.now() + 8 * day)).toBe(0);
      expect(await pass(Date.now() + 30 * day)).toBe(1);
      expect(lib.lastLookup(lib.trackById("10CzO1Zk2yk")!)).toMatchObject({ misses: 4 });
      answers["10CzO1Zk2yk"] = "found";
      expect(await pass(Date.now() + 30 * day)).toBe(1);
      expect(lib.lastLookup(lib.trackById("10CzO1Zk2yk")!).misses).toBeUndefined();
    });

    it("is due for a song never looked up, one that found nothing over a day ago, or found something 180 days ago", () => {
      const now = 1_000 * 86_400_000, day = 86_400_000;
      expect(lookupDue({}, now)).toBe(true);
      expect(lookupDue({ missed: now - day / 2 }, now)).toBe(false);
      expect(lookupDue({ missed: now - 2 * day }, now)).toBe(true);
      expect(lookupDue({ found: now - 2 * day }, now)).toBe(false);
      expect(lookupDue({ found: now - LOOKUP_STALE_MS }, now)).toBe(true);
      expect(lookupDue({ found: now - LOOKUP_STALE_MS, missed: now - day / 2 }, now)).toBe(false);
      expect(lookupDue({ missed: now - 2 * day, misses: 2 }, now)).toBe(false);
      expect(lookupDue({ missed: now - 7 * day, misses: 2 }, now)).toBe(true);
      expect(lookupDue({ missed: now - 20 * day, misses: 5 }, now)).toBe(false);
      expect(lookupDue({ missed: now - 30 * day, misses: 5 }, now)).toBe(true);
      expect(lookupDue({ failed: now - day / 48, fails: 1 }, now)).toBe(false);
      expect(lookupDue({ failed: now - day / 24, fails: 1 }, now)).toBe(true);
      expect(lookupDue({ failed: now - day / 24, fails: 2 }, now)).toBe(false);
      expect(lookupDue({ failed: now - day / 2, fails: 9 }, now)).toBe(false);
      expect(lookupDue({ failed: now - day, fails: 9 }, now)).toBe(true);
    });
  });
});
