import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import type { Recording } from "./model";
import { __resetAcoustidForTest, acoustidRetry } from "../acoustid";
import type { Print } from "./fingerprint";
import { Identity, type IdentitySettings } from "./identity";
import type { SongDescription } from "./model";
import { MATCH_RULES } from "./match";
import { aliasNames } from "../names/sources";
import { NamesQueue } from "../names/queue";
import { mbRecordingOf } from "../metadata";
import { mergeSongs, separateCopy } from "./merge";
import { fileKeys, identifyWith, lookupCopy, lookupFile, lookupStale, lookupStaleStreams, payRecordings, printFile, recheckRecordings,
         taggedIsrc, type PrintDeps } from "./identifiers";
import { tempDir } from "../test-temp";

const X = "GBARL9300135";
const M1 = "11111111-1111-4111-8111-111111111111", M2 = "22222222-2222-4222-8222-222222222222";
const AID = "9ff43b6a-4f16-427c-93c2-92307ca505e0";
const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Song", channel: "A", artists: ["A"], duration: 200, thumbnail: "", downloaded: true, fileName: `${id}.opus`,
     addedAt: 1, ...extra });
const P: Print = { duration: 200, raw: [1, 2, 3, 4], compressed: "AQADtFMm" };

let settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
const store = () => lib.songStore();
const identity = () => new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
const realFetch = globalThis.fetch;

describe("identifiers", () => {
  let dir = "";
  let file = "";
  let asked: string[] = [];
  let printed = 0;
  const deps = (extra: Partial<PrintDeps> = {}): PrintDeps => ({
    identity: identity(), settings: () => settings, fileOf: () => file, userKey: () => "", appKey: () => "", slot: async () => {},
    log: () => {}, printOf: async () => { printed++; return P; }, storedPrint: (c) => store().storedPrint(c),
    noteLookup: (c, found, rules) => store().noteCheck(c, "acoustid", found, 1000, rules), ...extra,
  });
  const reply = (status: number, body: unknown) => {
    globalThis.fetch = (async (_u: any, init: any) => {
      asked.push(String(init?.body ?? ""));
      return new Response(JSON.stringify(body), { status });
    }) as any;
  };
  const answer = (results: unknown[]) => reply(200, { status: "ok", results });

  beforeEach(() => {
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    dir = tempDir("melo-identifiers-");
    file = join(dir, "a.opus");
    writeFileSync(file, "audio");
    asked = [];
    printed = 0;
    answer([]);
    lib.setLibraryForTest({ tracks: [t("a"), t("local-1"), t("sc1", { source: "soundcloud" }), t("own", { ownFile: true })],
                            playlists: [] });
  });
  afterEach(() => {
    lib.closeLibrary();
    rmSync(dir, { recursive: true, force: true });
    globalThis.fetch = realFetch;
    __resetAcoustidForTest();
  });

  it("an import's tags are declared, a download's inferred", () => {
    const tags = { isrc: X, mbid: M1 };
    expect(fileKeys(t("local-1"), tags)).toEqual([
      { kind: "isrc", value: X, how: "declared", copy: "downloaded:local-1" },
      { kind: "mbid", value: M1, how: "declared", copy: "downloaded:local-1" }]);
    expect(fileKeys(t("own", { ownFile: true }), tags).map((k) => k.how)).toEqual(["declared", "declared"]);
    expect(fileKeys(t("a"), tags)).toEqual([
      { kind: "isrc", value: X, how: "inferred", copy: "downloaded:a" },
      { kind: "mbid", value: M1, how: "inferred", copy: "downloaded:a" }]);
    expect(fileKeys(t("a"), {})).toEqual([]);
  });

  it("a file's print keeps where its sound ends", async () => {
    const s = store();
    const ends: Array<[string, number]> = [];
    const silenceOf = async (f: string, duration: number) => { ends.push([f, duration]); return 191.5; };
    expect(await printFile(lib.trackById("a")!, deps({ silenceOf }))).toBe("done");
    expect(ends).toEqual([[file, 200]]);
    expect(s.storedPrint("downloaded:a")).toEqual({ ...P, skipEnd: 191.5 });
  });

  it("a download's print stands for its stream too", async () => {
    const s = store();
    expect(await printFile(lib.trackById("a")!, deps())).toBe("done");
    expect(s.storedPrint("downloaded:a")).toEqual(P);
    expect(s.storedPrint("youtube:a")).toEqual(P);
    expect(await printFile(lib.trackById("sc1")!, deps())).toBe("done");
    expect(s.storedPrint("soundcloud:sc1")).toEqual(P);
    expect(await printFile(lib.trackById("local-1")!, deps())).toBe("done");
    expect(s.storedPrint("downloaded:local-1")).toEqual(P);
    expect(s.storedPrint("youtube:local-1")).toBeUndefined();
    expect(await printFile(lib.trackById("own")!, deps())).toBe("done");
    expect(s.storedPrint("youtube:own")).toBeUndefined();
  });

  it("a print taken while the file changes is dropped", async () => {
    const a = lib.trackById("a")!;
    const replaced = deps({ printOf: async () => { writeFileSync(file, "another file"); return P; } });
    expect(await printFile(a, replaced)).toBe("failed");
    const renamed = deps({ printOf: async () => { a.fileName = "a.m4a"; return P; } });
    expect(await printFile(a, renamed)).toBe("failed");
    expect(store().storedPrint("downloaded:a")).toBeUndefined();
    expect(await printFile(a, deps({ printOf: async () => null }))).toBe("failed");
    expect(await printFile(a, deps({ printOf: async () => "missing" }))).toBe("missing");
    expect(store().storedPrint("downloaded:a")).toBeUndefined();
  });

  it("Off fingerprints nothing", async () => {
    settings = { ...settings, merge: "off" };
    expect(await printFile(lib.trackById("a")!, deps({ userKey: () => "uk" }))).toBe("skipped");
    expect(printed).toBe(0);
    expect(asked).toHaveLength(0);
  });

  it("AcoustID gives a sound key only above 0.9", async () => {
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }, { id: "5d1b8f3c-0000-4000-8000-000000000000", score: 0.5 }]);
    expect(await printFile(lib.trackById("a")!, deps({ userKey: () => "uk" }))).toBe("done");
    expect(asked).toHaveLength(1);
    expect(store().keysOfSong("song:a")).toEqual([
      { kind: "acoustid", value: AID, how: "sound", copy: "downloaded:a" },
      { kind: "mbid", value: M1, how: "sound", copy: "downloaded:a" }]);

    answer([{ id: AID.replace("9ff", "aff"), score: 0.85, recordings: [{ id: M2 }] }]);
    expect(await printFile(lib.trackById("sc1")!, deps({ userKey: () => "uk" }))).toBe("done");
    expect(asked).toHaveLength(2);
    expect(store().keysOfSong("song:sc1")).toEqual([]);
  });

  const mb = (isrcs: string[]) => async (id: string) =>
    id === M1 ? { title: "Song", artists: ["A"], duration: 200, keys: isrcs.map((value) => ({ kind: "isrc" as const, value, how: "inferred" as const, copy: "" })),
               aliases: [], credits: [] } : null;

  it("a scanned stream's print stores its MBID and the recording's ISRCs as sound keys", async () => {
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:a", { ...P, head: true }, 1000);
    expect(await lookupCopy("youtube:a", { ...P, head: true }, deps({ userKey: () => "uk", mb: mb([X]) }))).toBe(true);
    expect(asked).toHaveLength(1);
    expect(store().keysOfSong("song:a")).toEqual([
      { kind: "acoustid", value: AID, how: "sound", copy: "youtube:a" },
      { kind: "mbid", value: M1, how: "sound", copy: "youtube:a" },
      { kind: "isrc", value: X, how: "sound", copy: "youtube:a" }]);
    expect(store().checkOf("youtube:a", "acoustid")).toMatchObject({ found: true });
  });

  it("a song's Deezer ISRC gives way to the sound one", async () => {
    store().addKey("song:a", { kind: "isrc", value: "GBUM71029604", how: "deezer", copy: "youtube:a" });
    store().addKey("song:a", { kind: "isrc", value: "USUM71029605", how: "deezer", copy: "youtube:a" });
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    expect(await printFile(lib.trackById("a")!, deps({ userKey: () => "uk", mb: mb([X, "USUM71029605"]) }))).toBe("done");
    expect(store().keysOfSong("song:a").filter((k) => k.kind === "isrc").map((k) => [k.value, k.how]).sort())
      .toEqual([["USUM71029605", "sound"], [X, "sound"]].sort());
  });

  it("an MBID the song holds that names another recording brings none of the recording's ISRCs", async () => {
    store().addKey("song:a", { kind: "mbid", value: M2, how: "declared", copy: "downloaded:a" });
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:a", P, 1000);
    const lines: string[] = [];
    expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: mb([X]), log: (m) => lines.push(m) }))).toBe(true);
    expect(store().keysOfSong("song:a").map((k) => [k.kind, k.value])).toEqual([["mbid", M2], ["acoustid", AID]]);
    expect(lines).toEqual([`[identity] mbid ${M1} from youtube:a: the song's mbid ${M2} names another recording`]);
  });

  it("a recording whose title differs is taken: the fingerprint is the stronger fact, and its ISRCs come with it", async () => {
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:a", P, 1000);
    const other = async () => ({ title: "Another Song Entirely", artists: ["A"], duration: 200,
                                 keys: [{ kind: "isrc" as const, value: X, how: "inferred" as const, copy: "" }], aliases: [], credits: [] });
    const lines: string[] = [];
    expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: other, log: (m) => lines.push(m) }))).toBe(true);
    expect(store().keysOfSong("song:a").map((k) => [k.kind, k.value])).toEqual([["acoustid", AID], ["mbid", M1], ["isrc", X]]);
    expect(lines).toEqual([`[identity] mbid ${M1} from youtube:a is song:a's recording: Another Song Entirely`]);
  });

  it("MusicBrainz not answering keeps the AcoustID and owes the recording, asked again later", async () => {
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:a", P, 1000);
    const owing = { owe: lib.oweRecording, owed: lib.owedRecordings, paid: lib.paidRecording };
    const busy = async () => { throw new Error("MusicBrainz HTTP 503"); };
    expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: busy, ...owing }))).toBe(true);
    expect(store().checkOf("youtube:a", "acoustid")).toMatchObject({ found: true });
    expect(store().keysOfSong("song:a").map((k) => [k.kind, k.value])).toEqual([["acoustid", AID]]);
    expect(lib.owedRecordings()).toEqual({ "youtube:a": M1 });
    await payRecordings(deps({ mb: busy, ...owing }));
    expect(lib.owedRecordings()).toEqual({ "youtube:a": M1 });
    await payRecordings(deps({ mb: mb([X]), ...owing }));
    expect(lib.owedRecordings()).toEqual({});
    expect(store().keysOfSong("song:a").map((k) => [k.kind, k.value, k.how])).toEqual([
      ["acoustid", AID, "sound"], ["mbid", M1, "sound"], ["isrc", X, "sound"]]);
    expect(asked).toHaveLength(1);
  });

  it("a recording that is the copy's tells its names; one the song's MBID names another tells none", async () => {
    const told: Array<[string, string]> = [];
    const named = (copy: string, rec: { title: string }) => { told.push([copy, rec.title]); };
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:a", P, 1000);
    expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: mb([X]), named }))).toBe(true);
    expect(told).toEqual([["youtube:a", "Song"]]);
    __resetAcoustidForTest();
    answer([{ id: AID, score: 0.95, recordings: [{ id: M2 }] }]);
    const other = async () => ({ title: "Another Song Entirely", artists: ["A"], duration: 200, keys: [], aliases: [], credits: [] });
    expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: other, named }))).toBe(true);
    expect(told).toHaveLength(1);
  });

  it("a recording's names and work language move with its copy on a merge and a separate", async () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { songId: "song:b", addedAt: 2 })], playlists: [] });
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:a", P, 1000);
    const rec = async () => ({ title: "Song", artists: ["A"], duration: 200, keys: [], workLanguage: "jpn", credits: [],
                               aliases: [{ name: "Uta", locale: "ja", primary: true, ended: false }] });
    const named = (copy: string, r: Parameters<typeof aliasNames>[0]) => lib.storeRecordingNames(copy, aliasNames(r, copy, 1));
    expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: rec, named }))).toBe(true);
    expect(store().namesOf("song:a").map((n) => n.value)).toContain("Uta");
    mergeSongs("song:b", "song:a", { kind: "key", why: "isrc X", at: 1000 }, store());
    expect(store().namesOf("song:b").map((n) => n.value)).toContain("Uta");
    expect(lib.workLanguagesOf("song:b")).toEqual(["jpn"]);
    expect(store().namesOf("song:a")).toEqual([]);
    expect(lib.workLanguagesOf("song:a")).toEqual([]);
    const back = separateCopy("song:b", "youtube:a", store()).songId;
    expect(store().namesOf(back).map((n) => n.value)).toContain("Uta");
    expect(store().namesOf("song:b").map((n) => n.value)).not.toContain("Uta");
    expect(lib.workLanguagesOf(back)).toEqual(["jpn"]);
    expect(lib.workLanguagesOf("song:b")).toEqual([]);
  });

  it("owed recordings are read again at most 20 at a time, kept in their own table", async () => {
    for (let i = 0; i < 25; i++) lib.oweRecording(`youtube:x${i}`, M1);
    expect(Object.keys(lib.owedRecordings())).toHaveLength(20);
    let read = 0;
    await payRecordings(deps({ mb: async () => { read++; return null; }, owe: lib.oweRecording, owed: lib.owedRecordings, paid: lib.paidRecording }));
    expect(read).toBe(20);
    expect(Object.keys(lib.owedRecordings())).toHaveLength(5);
  });

  it("a recording is held against the copy its print came from, not the song's first track", async () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("v", { title: "Song (Official Video)", duration: 230, songId: "song:a", addedAt: 2 })], playlists: [] });
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:v", P, 1000);
    const rec = async () => ({ title: "Song", artists: ["A"], duration: 230, keys: [], aliases: [], credits: [] });
    expect(await lookupCopy("youtube:v", P, deps({ userKey: () => "uk", mb: rec }))).toBe(true);
    expect(store().keysOfSong("song:a").map((k) => k.kind)).toEqual(["acoustid", "mbid"]);
  });

  it("an official video's recording is taken by its own words, and by the audio track YouTube Music pairs it with", async () => {
    const raw = "Aiobahn +81 feat. ななひら & P丸様。- 天天天国地獄国 (Official Music Video)";
    lib.setLibraryForTest({ tracks: [t("eTplxWaAD8o", { title: raw, channel: "Aiobahn", artists: [], duration: 234 })], playlists: [] });
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    const rec = async () => ({ title: "天天天国地獄国", artists: ["Aiobahn +81", "ななひら", "P丸様｡"], duration: 228.4,
                               keys: [{ kind: "isrc" as const, value: "JPB602500081", how: "inferred" as const, copy: "" }],
                               aliases: [], credits: [] });
    const askedVideos: string[] = [];
    const paired = async (video: string) => {
      askedVideos.push(video);
      return { videoId: "GFHtlz-wqW4", type: "ATV", title: "天天天国地獄国 - Tententengokujigokugoku", artist: "Aiobahn +81, Nanahira & Pmarusama",
               artists: ["Aiobahn +81", "Nanahira", "Pmarusama"], cover: "", album: "Tententengokujigokugoku", duration: 229 };
    };
    store().putPrint("youtube:eTplxWaAD8o", P, 1000);
    expect(await lookupCopy("youtube:eTplxWaAD8o", P, deps({ userKey: () => "uk", mb: rec }))).toBe(true);
    expect(store().keysOfSong("song:eTplxWaAD8o").map((k) => [k.kind, k.value])).toEqual([["acoustid", AID], ["mbid", M1], ["isrc", "JPB602500081"]]);
    __resetAcoustidForTest();
    expect(await printFile(lib.trackById("eTplxWaAD8o")!, deps({ userKey: () => "uk", mb: rec, paired }))).toBe("done");
    expect(askedVideos).toEqual(["eTplxWaAD8o"]);
    expect(store().keysOfSong("song:eTplxWaAD8o").map((k) => [k.kind, k.value, k.copy])).toEqual([
      ["acoustid", AID, "youtube:eTplxWaAD8o"], ["mbid", M1, "youtube:eTplxWaAD8o"], ["isrc", "JPB602500081", "youtube:eTplxWaAD8o"]]);
    __resetAcoustidForTest();
    store().putPrint("soundcloud:sc1", P, 1000);
    expect(await lookupCopy("soundcloud:sc1", P, deps({ userKey: () => "uk", mb: rec, paired }))).toBe(true);
    expect(askedVideos).toEqual(["eTplxWaAD8o"]);
  });

  const PAIRS = {
    meme: { video: "q_mvEsO_yiM", title: "memeしい/重音テト", channel: "Aoris", duration: 160, mbid: "37fb25ca-ecf5-4b08-940a-f629eb2b4f05",
            audio: { title: "memeしい - memeism", artists: ["Aoris"], duration: 159 },
            tidal: { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158 }, isrcs: ["TCJPL2553442"] },
    rinne: { video: "3iUgKH8c7p4", title: "いますぐ輪廻（Retry Now）/ NAKISO feat. Hatsune Miku", channel: "NAKISO", duration: 123,
             mbid: "a64aec31-4ce6-44ca-9ca4-c3be8f8809ce",
             audio: { title: "いますぐ輪廻 - Retry Now", artists: ["NAKISO"], duration: 123 },
             tidal: { title: "Retry Now [Hi-Res]", artists: ["Nakiso"], duration: 122 }, isrcs: ["TCJPK2544079"] },
    hadal: { video: "IJN0piNZhBE", title: "inabakumori -  Hadal Abyss Zone (Vo. Kaai Yuki) / 稲葉曇『超深淵帯』Vo. 歌愛ユキ", channel: "inabakumori", duration: 162,
             mbid: "2361c7b8-0a69-44f5-9ae4-2539d11108d3",
             audio: { title: "超深淵帯 - Hadal Abyss Zone", artists: ["inabakumori"], duration: 162 },
             tidal: { title: "inabakumori - Hadal Abyss Zone (超深淵帯)", artists: ["inabakumori"], duration: 161 }, isrcs: [] },
  };
  type Pair = (typeof PAIRS)[keyof typeof PAIRS];
  const pairs = () => Object.entries(PAIRS) as Array<[keyof typeof PAIRS, Pair]>;
  const recording = (name: keyof typeof PAIRS): (() => Promise<Recording>) => {
    const r = mbRecordingOf(JSON.parse(readFileSync(join(__dirname, "fixtures", `mb-recording-${name}.json`), "utf8")));
    expect(r).not.toBeNull();
    return async () => r!;
  };
  const keysOf = (song: string) => store().keysOfSong(song).map((k) => [k.kind, k.value]);
  const found = (copy: string, name: keyof typeof PAIRS, lines: string[]) => {
    answer([{ id: AID, score: 0.95, recordings: [{ id: PAIRS[name].mbid }] }]);
    store().putPrint(copy, P, 1000);
    return deps({ userKey: () => "uk", mb: recording(name), log: (m) => lines.push(m) });
  };
  const learned = (p: Pair) => [["acoustid", AID], ["mbid", p.mbid], ...p.isrcs.map((v) => ["isrc", v])];

  it("a video's recording is taken by the audio track YouTube Music pairs it with", async () => {
    for (const [name, p] of pairs()) {
      lib.setLibraryForTest({ tracks: [t(p.video, { title: p.title, channel: p.channel, artists: [], duration: p.duration })], playlists: [] });
      const copy = `youtube:${p.video}`, lines: string[] = [];
      const paired = async (video: string) => {
        expect(video, name).toBe(p.video);
        return { videoId: "atv", type: "ATV", title: p.audio.title, artists: [...p.audio.artists], artist: p.audio.artists[0], cover: "", album: "A",
                 duration: p.audio.duration };
      };
      expect(await lookupCopy(copy, P, { ...found(copy, name, lines), paired }), name).toBe(true);
      expect(keysOf(`song:${p.video}`), name).toEqual(learned(p));
      __resetAcoustidForTest();
    }
  });

  it("a video's recording is taken by its own words: a title's segment, an artist's Latin name", async () => {
    for (const [name, p] of pairs()) {
      lib.setLibraryForTest({ tracks: [t(p.video, { title: p.title, channel: p.channel, artists: [], duration: p.duration })], playlists: [] });
      const copy = `youtube:${p.video}`, lines: string[] = [];
      expect(await lookupCopy(copy, P, found(copy, name, lines)), name).toBe(true);
      expect(keysOf(`song:${p.video}`), name).toEqual(learned(p));
      expect(lines.some((l) => l.includes(`from ${copy} is not`)), name).toBe(false);
      __resetAcoustidForTest();
    }
  });

  it("the Tidal copy's recording is taken though its title is no reading of the recording's: Retry Now is いますぐ輪廻", async () => {
    for (const [name, p] of pairs()) {
      lib.setLibraryForTest({ tracks: [], playlists: [] });
      const copy = `nullbeat:nb:${name}`, lines: string[] = [];
      store().putCopy({ songId: `song:nb:${name}`, source: "nullbeat", id: `nb:${name}`, state: "merged", used: 1,
                        link: { kind: "likely", why: "metadata", at: 1 },
                        data: { title: p.tidal.title, artists: [...p.tidal.artists], duration: p.tidal.duration } });
      expect(await lookupCopy(copy, P, found(copy, name, lines)), name).toBe(true);
      expect(keysOf(`song:nb:${name}`), name).toEqual(learned(p));
      expect(lines, name).toEqual([expect.stringContaining(`mbid ${PAIRS[name].mbid} from ${copy} is song:nb:${name}'s recording`)]);
      expect(store().recordingsOf([p.mbid]).map((r) => r.names.title), name).toEqual([(await recording(name)()).title]);
      __resetAcoustidForTest();
    }
  });

  it("a recording whose title, aliases and artists fit none of the copy's readings is taken by the fingerprint alone", async () => {
    const p = PAIRS.hadal;
    lib.setLibraryForTest({ tracks: [t(p.video, { title: p.title, channel: p.channel, artists: [], duration: p.duration })], playlists: [] });
    const copy = `youtube:${p.video}`, lines: string[] = [];
    const other = async (): Promise<Recording> => ({ title: "Another Song Entirely", artists: ["Someone Else"],
      aliases: ["Nothing Like It", "Hadal Abyss Zone"].map((name) => ({ name, primary: false, ended: false })), credits: [],
      artistAliases: [["Somebody"]], duration: 161, keys: [{ kind: "isrc", value: "TCJPL2553442", how: "inferred", copy: "" }] });
    expect(await lookupCopy(copy, P, { ...found(copy, "hadal", lines), mb: other })).toBe(true);
    expect(keysOf(`song:${p.video}`)).toEqual([["acoustid", AID], ["mbid", p.mbid], ["isrc", "TCJPL2553442"]]);
    expect(lines).toEqual([`[identity] mbid ${p.mbid} from ${copy} is song:${p.video}'s recording: Another Song Entirely`]);
  });

  it("a video titled in English alone has its recording taken by its own words, and by the audio track YouTube Music pairs it with", async () => {
    const video = "7Ucwpeg9iXM", mbid = "bb683537-6eb4-442d-9401-17406cf8bf23";
    lib.setLibraryForTest({ tracks: [t(video, { title: "DREAMMODE / Otomachi Una, Kaai Yuki", channel: "Atena", artists: [], duration: 144 })], playlists: [] });
    const copy = `youtube:${video}`, lines: string[] = [], taken = [["acoustid", AID], ["mbid", mbid], ["isrc", "JPR502513132"]];
    const rec = mbRecordingOf(JSON.parse(readFileSync(join(__dirname, "fixtures", "mb-recording-dream.json"), "utf8")));
    expect(rec).toMatchObject({ title: "どりーむもーど", artists: ["Atena"], duration: 140.597 });
    answer([{ id: AID, score: 0.95, recordings: [{ id: mbid }] }]);
    store().putPrint(copy, P, 1000);
    expect(await lookupCopy(copy, P, deps({ userKey: () => "uk", mb: async () => rec, log: (m) => lines.push(m) }))).toBe(true);
    expect(keysOf(`song:${video}`)).toEqual(taken);
    expect(lines).toEqual([`[identity] mbid ${mbid} from ${copy} is song:${video}'s recording: どりーむもーど`]);
    __resetAcoustidForTest();
    const askedVideos: string[] = [];
    const paired = async (v: string) => {
      askedVideos.push(v);
      return { videoId: "XjVDmU0gGSY", type: "ATV", title: "どりーむもーど", artist: "Atena", artists: ["Atena"], cover: "", album: "DREAMMODE", duration: 141 };
    };
    expect(await lookupCopy(copy, P, deps({ userKey: () => "uk", mb: async () => rec, paired }))).toBe(true);
    expect(askedVideos).toEqual([video]);
    expect(keysOf(`song:${video}`)).toEqual(taken);
    __resetAcoustidForTest();
    lib.setLibraryForTest({ tracks: [t(video, { title: "DREAMMODE / Otomachi Una, Kaai Yuki", channel: "Atena", artists: [], duration: 144 }),
                                  t("nb:464639109", { source: "nullbeat", title: "どりーむもーど [Hi-Res]", channel: "Atena", artists: [], duration: 142 })], playlists: [] });
    store().putPrint("nullbeat:nb:464639109", P, 1000);
    lines.length = 0;
    expect(await lookupCopy("nullbeat:nb:464639109", P, deps({ userKey: () => "uk", mb: async () => rec, log: (m) => lines.push(m) }))).toBe(true);
    expect(keysOf("song:nb:464639109").map((k) => k[0])).toEqual(["acoustid", "mbid", "isrc"]);
    expect(lines.some((l) => l.includes("is not song:nb:464639109"))).toBe(false);
  });

  const okusuri = () => mbRecordingOf(JSON.parse(readFileSync(join(__dirname, "fixtures", "mb-recording-okusuri.json"), "utf8")))!;

  it("a segment of a video's title takes its recording when another part of the title names the recording's artist", async () => {
    const video = "GWAtnzcbfFQ", mbid = "eaf7014d-178d-4c35-a0d0-e77e2e326f0d", rec = okusuri();
    expect(rec).toMatchObject({ title: "おくすり飲んで寝よう", artists: ["もちうつね"], aliases: [{ name: "Okusuri nonde neyo" }], duration: 188 });
    for (const title of ["おくすり飲んで寝よう / 初音ミク - もちうつね", "おくすり飲んで寝よう / もちうつね"]) {
      lib.setLibraryForTest({ tracks: [t(video, { title, channel: "mochiutsune", artists: [], duration: 189 })], playlists: [] });
      const copy = `youtube:${video}`, lines: string[] = [];
      answer([{ id: AID, score: 0.95, recordings: [{ id: mbid }] }]);
      store().putPrint(copy, P, 1000);
      expect(await lookupCopy(copy, P, deps({ userKey: () => "uk", mb: async () => rec, log: (m) => lines.push(m) })), title).toBe(true);
      expect(keysOf(`song:${video}`), title).toEqual([["acoustid", AID], ["mbid", mbid], ["isrc", "TCJPT2247411"]]);
      expect(lines.some((l) => l.includes(`from ${copy} is not`)), title).toBe(false);
      __resetAcoustidForTest();
    }
  });

  it("a recording is taken though the copy's words name another artist: a credit is no stronger than a title", async () => {
    const video = "GWAtnzcbfFQ", mbid = "eaf7014d-178d-4c35-a0d0-e77e2e326f0d", rec = okusuri(), taken = [["acoustid", AID], ["mbid", mbid], ["isrc", "TCJPT2247411"]];
    for (const [title, channel] of [["おくすり飲んで寝よう / 初音ミク - Someone Else", "Someone Else"], ["おくすり飲んで寝よう", "Someone Else"]] as const) {
      lib.setLibraryForTest({ tracks: [t(video, { title, channel, artists: [], duration: 189 })], playlists: [] });
      const copy = `youtube:${video}`, lines: string[] = [];
      answer([{ id: AID, score: 0.95, recordings: [{ id: mbid }] }]);
      store().putPrint(copy, P, 1000);
      expect(await lookupCopy(copy, P, deps({ userKey: () => "uk", mb: async () => rec, log: (m) => lines.push(m) })), title).toBe(true);
      expect(keysOf(`song:${video}`), title).toEqual(taken);
      expect(lines, title).toEqual([expect.stringContaining(`from ${copy} is song:${video}'s recording`)]);
      __resetAcoustidForTest();
    }
  });

  it("a recording with no length is held by its words, and a version in its disambiguation is another song", async () => {
    for (const [disambiguation, kept] of [[undefined, true], ["live", false], ["live, 2019-05-04: Tokyo", false]] as const) {
      lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
      answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
      store().putPrint("youtube:a", P, 1000);
      const rec = async () => ({ title: "Song", artists: ["A"], keys: [], aliases: [], credits: [], ...(disambiguation ? { disambiguation } : {}) });
      expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: rec }))).toBe(true);
      expect(store().keysOfSong("song:a").some((k) => k.kind === "mbid"), String(disambiguation)).toBe(kept);
      __resetAcoustidForTest();
    }
  });

  const songAt = (extra: Partial<LibraryTrack> = {}) => {
    lib.setLibraryForTest({ tracks: [t("a", extra)], playlists: [] });
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    store().putPrint("youtube:a", P, 1000);
  };
  const take = async (rec: Recording, extra: Partial<PrintDeps> = {}) => {
    const lines: string[] = [];
    expect(await lookupCopy("youtube:a", P, deps({ userKey: () => "uk", mb: async () => rec, log: (m) => lines.push(m), ...extra }))).toBe(true);
    return { lines, taken: store().keysOfSong("song:a").some((k) => k.kind === "mbid" && k.value === M1) };
  };
  const isRecording = `[identity] mbid ${M1} from youtube:a is song:a's recording`;
  const recordingWith = (isrcs: string[]): Recording => ({ title: "Song", artists: ["A"], duration: 200, aliases: [], credits: [],
                                                      keys: isrcs.map((value) => ({ kind: "isrc" as const, value, how: "inferred" as const, copy: "" })) });

  it("a fingerprint's recording is taken though the copy's title shares nothing with the recording's names, in either script", async () => {
    const unaliased = async (r: Recording): Promise<Recording> => ({ ...r, aliases: [] });
    const okusuriMbid = "eaf7014d-178d-4c35-a0d0-e77e2e326f0d";
    const shapes = [
      { id: "nb:456372158", title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158, mbid: PAIRS.meme.mbid, rec: unaliased(await recording("meme")()), keys: learned(PAIRS.meme) },
      { id: "nb:254387633", title: "Okusuri nonde neyo (feat. HATSUNE MIKU)", artists: ["もちうつね"], duration: 189, mbid: okusuriMbid, rec: unaliased(okusuri()!), keys: [["acoustid", AID], ["mbid", okusuriMbid], ["isrc", "TCJPT2247411"]] },
      { id: "nb:450848766", title: "Retry Now [Hi-Res]", artists: ["Nakiso"], duration: 122, mbid: PAIRS.rinne.mbid, rec: (await recording("rinne")()), keys: learned(PAIRS.rinne) },
    ];
    for (const s of shapes) {
      const copy = `nullbeat:${s.id}`, song = `song:${s.id}`, lines: string[] = [];
      lib.setLibraryForTest({ tracks: [t(s.id, { source: "nullbeat", title: s.title, channel: s.artists[0], artists: s.artists, duration: s.duration })], playlists: [] });
      answer([{ id: AID, score: 0.95, recordings: [{ id: s.mbid }] }]);
      store().putPrint(copy, P, 1000);
      expect(await lookupCopy(copy, P, deps({ userKey: () => "uk", mb: async () => s.rec, log: (m) => lines.push(m) })), s.title).toBe(true);
      expect(keysOf(song), s.title).toEqual(s.keys);
      expect(lines, s.title).toEqual([expect.stringContaining(`mbid ${s.mbid} from ${copy} is ${song}'s recording`)]);
      __resetAcoustidForTest();
    }
  });

  it("a trusted MBID the song holds refuses the fingerprint's recording, and the log names it; an inferred one does not", async () => {
    for (const [how, taken] of [["declared", false], ["sound", false], ["inferred", true]] as const) {
      songAt();
      store().addKey("song:a", { kind: "mbid", value: M2, how, copy: "downloaded:a" });
      const r = await take(recordingWith([X]));
      expect(r.taken, how).toBe(taken);
      expect(r.lines, how).toEqual(taken ? [`${isRecording}: Song`] : [`[identity] mbid ${M1} from youtube:a: the song's mbid ${M2} names another recording`]);
      expect(keysOf("song:a"), how).toEqual(taken ? [["mbid", M2], ["acoustid", AID], ["mbid", M1], ["isrc", X]] : [["mbid", M2], ["acoustid", AID]]);
      __resetAcoustidForTest();
    }
  });

  it("a known copy's ISRCs refuse a recording whose ISRCs share none of them; a Deezer guess, or a recording without ISRCs, does not", async () => {
    for (const [how, isrcs, taken] of [["declared", [X], false], ["declared", ["GBAAA0000001", X], true], ["declared", [], true], ["deezer", [X], true]] as const) {
      songAt();
      store().addKey("song:a", { kind: "isrc", value: "GBAAA0000001", how, copy: "downloaded:a" });
      const r = await take(recordingWith([...isrcs]));
      expect(r.taken, `${how} ${isrcs.join(",")}`).toBe(taken);
      expect(r.lines, `${how} ${isrcs.join(",")}`).toEqual(taken ? [`${isRecording}: Song`] : [`[identity] mbid ${M1} from youtube:a: a known copy's ISRCs differ`]);
      __resetAcoustidForTest();
    }
  });

  it("a version the copy's title names and the recording does not refuses it, and so does the reverse", async () => {
    const plain: Recording = { title: "Song", artists: ["A"], duration: 200, keys: [], aliases: [], credits: [] };
    const cases: Array<[string, string, string | undefined, string | undefined, string]> = [
      ["Song (Live)", "Song", undefined, undefined, "version differs (live)"],
      ["Song", "Song", "live", undefined, "version differs (live)"],
      ["Song (TV size)", "Song", undefined, undefined, "version differs (tvsize)"],
      ["Song (Live)", "Song", "live, 2019-05-04: Tokyo", undefined, ""],
      ["Song (Live)", "Song (Live at Budokan)", undefined, undefined, ""],
      ["Song (Live)", "Song (acoustic)", undefined, undefined, "version differs (live)"],
      ["Song (Live)", "Song", undefined, "Song", ""],
      ["Song", "Song (live)", undefined, "Song (Live)", ""],
    ];
    for (const [title, recTitle, disambiguation, paired, why] of cases) {
      songAt({ title });
      const r = await take({ ...plain, title: recTitle, ...(disambiguation ? { disambiguation } : {}) },
        paired ? { paired: async () => ({ videoId: "atv", type: "ATV", title: paired, artist: "A", artists: ["A"], cover: "", album: "A", duration: 200 }) } : {});
      expect(r.taken, title).toBe(!why);
      expect(r.lines, title).toEqual([why ? `[identity] mbid ${M1} from youtube:a: ${why}` : `${isRecording}: ${recTitle}`]);
      __resetAcoustidForTest();
    }
  });

  it("a recording that links the copy's own video is taken whatever the words, versions or a known copy's ISRCs say", async () => {
    const linked: Recording = { title: "Other", artists: ["B"], duration: 200, keys: [{ kind: "isrc", value: X, how: "inferred", copy: "" }],
                                aliases: [], credits: [], videos: ["a"] };
    songAt({ title: "Song (Live)", channel: "C" });
    store().addKey("song:a", { kind: "isrc", value: "GBAAA0000001", how: "declared", copy: "downloaded:a" });
    const r = await take(linked);
    expect(r.taken).toBe(true);
    expect(r.lines).toEqual([`[identity] mbid ${M1} from youtube:a is song:a's recording by its link to the video: Other`]);
    __resetAcoustidForTest();
    songAt({ title: "Song (Live)" });
    expect((await take({ ...linked, title: "Song", videos: ["b"] })).lines).toEqual([`[identity] mbid ${M1} from youtube:a: version differs (live)`]);
    __resetAcoustidForTest();
    songAt();
    store().addKey("song:a", { kind: "mbid", value: M2, how: "declared", copy: "downloaded:a" });
    expect((await take(linked)).taken).toBe(false);
    __resetAcoustidForTest();
  });

  it("a lone \"(cover)\" refuses the original's recording unless the recording's first credit is the copy's performer", async () => {
    const cases: Array<[string[], string, string[], string[][] | undefined, boolean]> = [
      [[], "Saba", ["Original"], undefined, false],
      [[], "Saba", ["Saba"], undefined, true],
      [["Saba"], "X", ["Saba"], undefined, true],
      [["Saba"], "X", ["Original"], undefined, false],
      [[], "Saba", ["鯖"], [["Saba"]], true],
    ];
    for (const [artists, channel, credits, artistAliases, taken] of cases) {
      songAt({ title: "Song (cover)", artists, channel });
      const r = await take({ title: "Song", artists: credits, ...(artistAliases ? { artistAliases } : {}), duration: 200, keys: [], aliases: [], credits: [] });
      expect(r.taken, `${artists.join(",") || channel}/${credits.join(",")}`).toBe(taken);
      expect(r.lines).toEqual(taken ? [`${isRecording}: Song`] : [`[identity] mbid ${M1} from youtube:a: version differs (cover)`]);
      __resetAcoustidForTest();
    }
    songAt({ title: "Song (Live Cover)" });
    expect((await take({ title: "Song", artists: ["A"], duration: 200, keys: [], aliases: [], credits: [] })).lines).toEqual([`[identity] mbid ${M1} from youtube:a: version differs (cover, live)`]);
  });

  it("no length refuses a recording: a copy may run longer or shorter than it when its other facts agree", async () => {
    const rec = okusuri()!, mbid = "eaf7014d-178d-4c35-a0d0-e77e2e326f0d", copy = "youtube:GWAtnzcbfFQ", song = "song:GWAtnzcbfFQ";
    expect(rec.duration).toBe(188);
    for (const [duration, skipEnd, taken] of [[240, 235, true], [240, 180, true], [240, 140, true], [240, 128, true], [100, undefined, true]] as const) {
      lib.setLibraryForTest({ tracks: [t("GWAtnzcbfFQ", { title: "おくすり飲んで寝よう / 初音ミク - もちうつね", channel: "mochiutsune", duration })], playlists: [] });
      const print: Print = { ...P, duration, ...(skipEnd !== undefined ? { skipEnd } : {}) };
      answer([{ id: AID, score: 0.95, recordings: [{ id: mbid }] }]);
      store().putPrint(copy, print, 1000);
      const lines: string[] = [];
      expect(await lookupCopy(copy, print, deps({ userKey: () => "uk", mb: async () => rec, log: (m) => lines.push(m) }))).toBe(true);
      expect(keysOf(song).some((k) => k[0] === "mbid"), String(skipEnd)).toBe(taken);
      expect(lines, String(skipEnd)).toEqual(taken ? [`[identity] mbid ${mbid} from ${copy} is ${song}'s recording: おくすり飲んで寝よう`]
                                                   : [`[identity] mbid ${mbid} from ${copy}: the copy's sound ends ${188 - skipEnd!} s before the recording`]);
      __resetAcoustidForTest();
    }
  });

  it("the fingerprint's single answer is certain: a recording is taken on it alone; a result naming two recordings names none, and refuses nothing", async () => {
    const video = "7Ucwpeg9iXM", mbid = "bb683537-6eb4-442d-9401-17406cf8bf23", copy = `youtube:${video}`;
    const track = () => t(video, { title: "DREAMMODE / Otomachi Una, Kaai Yuki", channel: "Atena", artists: [], duration: 144 });
    const rec = mbRecordingOf(JSON.parse(readFileSync(join(__dirname, "fixtures", "mb-recording-dream.json"), "utf8")))!;
    let read = 0;
    const mb = async () => { read++; return rec; };
    const lines: string[] = [];
    lib.setLibraryForTest({ tracks: [track()], playlists: [] });
    store().putPrint(copy, P, 1000);
    answer([{ id: AID, score: 0.95, recordings: [{ id: mbid }] }]);
    expect(await lookupCopy(copy, P, deps({ userKey: () => "uk", mb, log: (m) => lines.push(m) }))).toBe(true);
    expect(keysOf(`song:${video}`).map((k) => k[0])).toEqual(["acoustid", "mbid", "isrc"]);
    expect(lines).toEqual([`[identity] mbid ${mbid} from ${copy} is song:${video}'s recording: どりーむもーど`]);
    __resetAcoustidForTest();
    lib.setLibraryForTest({ tracks: [track()], playlists: [] });
    store().putPrint(copy, P, 1000);
    answer([{ id: AID, score: 0.97, recordings: [{ id: mbid }, { id: M2 }] }]);
    expect(await lookupCopy(copy, P, deps({ userKey: () => "uk", mb, log: (m) => lines.push(m) }))).toBe(true);
    expect(read).toBe(1);
    expect(keysOf(`song:${video}`)).toEqual([["acoustid", AID]]);
    expect(lines).toHaveLength(1);
  });

  it("a recording taken gives the song its names, and every source that found nothing is asked again", async () => {
    const p = PAIRS.meme, copy = `youtube:${p.video}`, song = `song:${p.video}`, lines: string[] = [], again: string[] = [];
    lib.setLibraryForTest({ tracks: [t(p.video, { title: p.title, channel: p.channel, artists: [], duration: p.duration })], playlists: [] });
    store().noteCheck(copy, "nullbeat", false, Date.now(), MATCH_RULES);
    store().noteCheck(copy, "soundcloud", false, Date.now(), 8);
    store().noteCheck(copy, "deezer", true, Date.now(), MATCH_RULES);
    const id = new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: (m) => lines.push(m),
                              matchers: () => ["nullbeat", "soundcloud", "deezer"], renamed: (s) => again.push(s) });
    expect(id.otherNames(song).map((r) => r.title)).not.toContain("memeism");
    expect(await lookupCopy(copy, P, { ...found(copy, "meme", lines), identity: id })).toBe(true);
    expect(id.otherNames(song)).toEqual(expect.arrayContaining([{ title: "memeしい", artists: ["Aoris", "重音テト"] }, { title: "memeism", artists: ["Aoris", "重音テト"] }]));
    expect(again).toEqual([song]);
    expect(lines.filter((l) => l.includes("a new name asks"))).toEqual([`[identity] ${copy}: a new name asks nullbeat, soundcloud again`]);
    expect(store().checkOf(copy, "nullbeat")).toMatchObject({ found: false, rules: MATCH_RULES });
    expect(store().checkOf(copy, "soundcloud")).toMatchObject({ found: false, rules: MATCH_RULES });
    expect(store().checkOf(copy, "deezer")).toMatchObject({ found: true });
  });

  describe("answers under older rules", () => {
    it("a copy AcoustID answered under older matching rules, whose song holds the AcoustID and no MBID, is looked up again once", async () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { addedAt: 2 }), t("c", { addedAt: 3 }), t("d", { addedAt: 4 })], playlists: [] });
      for (const id of ["a", "b", "c", "d"]) { store().putPrint(`downloaded:${id}`, P, 1); store().noteCheck(`downloaded:${id}`, "acoustid", true, 1); }
      store().addKey("song:a", { kind: "acoustid", value: AID, how: "sound", copy: "downloaded:a" });
      store().addKey("song:b", { kind: "acoustid", value: AID.replace("9ff", "bff"), how: "sound", copy: "downloaded:b" });
      store().addKey("song:b", { kind: "mbid", value: M2, how: "sound", copy: "downloaded:b" });
      store().addKey("song:c", { kind: "acoustid", value: AID.replace("9ff", "cff"), how: "sound", copy: "downloaded:c" });
      store().noteCheck("downloaded:c", "acoustid", true, 1, MATCH_RULES);
      store().noteCheck("downloaded:d", "acoustid", false, 1);
      const d = deps({ userKey: () => "uk", mb: mb([X]), store: store() });
      const stale = () => ["a", "b", "c", "d"].map((id) => lookupStale(`downloaded:${id}`, d));
      expect(stale()).toEqual([true, false, false, false]);
      answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
      expect(await lookupFile(lib.trackById("a")!, d)).toBe("done");
      expect(asked).toHaveLength(1);
      expect(keysOf("song:a")).toEqual([["acoustid", AID], ["mbid", M1], ["isrc", X]]);
      expect(store().checkOf("downloaded:a", "acoustid")).toMatchObject({ found: true, rules: MATCH_RULES });
      expect(stale()).toEqual([false, false, false, false]);
    });

    it("stream copies answered under older rules are looked up again from their prints, one at a time; files are the pass's", async () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { addedAt: 2 })], playlists: [] });
      for (const id of ["a", "b"]) {
        store().putPrint(`youtube:${id}`, { ...P, head: true }, 1);
        store().noteCheck(`youtube:${id}`, "acoustid", true, 1);
        store().putPrint(`downloaded:${id}`, P, 1);
        store().noteCheck(`downloaded:${id}`, "acoustid", true, 1);
      }
      store().addKey("song:a", { kind: "acoustid", value: AID, how: "sound", copy: "youtube:a" });
      store().addKey("song:b", { kind: "acoustid", value: AID.replace("9ff", "bff"), how: "sound", copy: "youtube:b" });
      store().addKey("song:b", { kind: "mbid", value: M2, how: "sound", copy: "youtube:b" });
      let paced = 0;
      const d = deps({ userKey: () => "uk", mb: mb([X]), store: store(), slot: async () => { paced++; } });
      answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
      await lookupStaleStreams(d);
      expect(asked).toHaveLength(1);
      expect(paced).toBe(1);
      expect(store().checkOf("youtube:a", "acoustid")).toMatchObject({ found: true, rules: MATCH_RULES });
      expect(keysOf("song:a")).toEqual([["acoustid", AID], ["mbid", M1], ["isrc", X]]);
      expect(store().checkOf("downloaded:a", "acoustid")).toEqual({ at: 1, found: true });
      await lookupStaleStreams(d);
      expect(asked).toHaveLength(1);
    });
  });

  it("without a user key a scanned print asks nothing", async () => {
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    let read = 0;
    expect(await lookupCopy("youtube:a", P, deps({ mb: async () => { read++; return null; } }))).toBe(false);
    expect(asked).toHaveLength(0);
    expect(read).toBe(0);
    expect(store().keysOfSong("song:a")).toEqual([]);
  });

  it("an AcoustID with two recordings gives no MBID", async () => {
    answer([{ id: AID, score: 0.97, recordings: [{ id: M1 }, { id: M2 }] }]);
    expect(await printFile(lib.trackById("a")!, deps({ userKey: () => "uk" }))).toBe("done");
    expect(store().keysOfSong("song:a")).toEqual([{ kind: "acoustid", value: AID, how: "sound", copy: "downloaded:a" }]);
  });

  it("no user key, no call", async () => {
    answer([{ id: AID, score: 0.97, recordings: [{ id: M1 }] }]);
    expect(await printFile(lib.trackById("a")!, deps())).toBe("done");
    expect(await printFile(lib.trackById("a")!, deps({ userKey: () => "  " }))).toBe("done");
    expect(asked).toHaveLength(0);
    expect(store().keysOfSong("song:a")).toEqual([]);
  });

  it("an answered lookup is noted, found or not; one that got no answer is not", async () => {
    answer([]);
    await printFile(lib.trackById("a")!, deps({ userKey: () => "uk" }));
    expect(store().checkOf("downloaded:a", "acoustid")).toMatchObject({ found: false });
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    await printFile(lib.trackById("sc1")!, deps({ userKey: () => "uk" }));
    expect(store().checkOf("downloaded:sc1", "acoustid")).toMatchObject({ found: true });
    for (const status of [500, 429]) {
      reply(status, { status: "error", error: { code: 5, message: "busy" } });
      await printFile(lib.trackById("local-1")!, deps({ userKey: () => "uk" }));
    }
    globalThis.fetch = (async () => { throw new Error("offline"); }) as any;
    await printFile(lib.trackById("local-1")!, deps({ userKey: () => "uk" }));
    expect(store().checkOf("downloaded:local-1", "acoustid")).toBeUndefined();
  });

  it("a stored print is looked up without fpcalc", async () => {
    store().putPrint("downloaded:a", P, 1);
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    expect(await lookupFile(lib.trackById("a")!, deps())).toBe("skipped");
    expect(asked).toHaveLength(0);
    expect(await lookupFile(lib.trackById("a")!, deps({ userKey: () => "uk" }))).toBe("done");
    expect(printed).toBe(0);
    expect(new URLSearchParams(asked[0]).get("fingerprint")).toBe(P.compressed);
    expect(store().keysOfSong("song:a").map((k) => [k.kind, k.how, k.copy])).toEqual([
      ["acoustid", "sound", "downloaded:a"], ["mbid", "sound", "downloaded:a"]]);
    expect(store().checkOf("downloaded:a", "acoustid")).toMatchObject({ found: true });
    expect(await lookupFile(lib.trackById("sc1")!, deps({ userKey: () => "uk" }))).toBe("skipped");
    settings = { ...settings, merge: "off" };
    expect(await lookupFile(lib.trackById("a")!, deps({ userKey: () => "uk" }))).toBe("skipped");
    expect(asked).toHaveLength(1);
  });

  it("a head of unknown length is looked up by the copy's own length, and keeps none for sound", async () => {
    lib.setLibraryForTest({ tracks: [t("nb:1", { source: "nullbeat", title: "MIRINAE (Original Mix)", artists: ["HIRO"], duration: 258, downloaded: false })], playlists: [] });
    const head: Print = { ...P, duration: 0, head: true };
    store().putPrint("nullbeat:nb:1", head, 1);
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    const rec = async () => ({ title: "MIRINAE", artists: ["HIRO"], duration: 258, aliases: [], credits: [], keys: [] });
    expect(await lookupCopy("nullbeat:nb:1", head, deps({ userKey: () => "uk", mb: rec }))).toBe(true);
    expect(new URLSearchParams(asked[0]).get("duration")).toBe("258");
    expect(store().keysOfSong("song:nb:1").map((k) => k.kind)).toEqual(["acoustid", "mbid"]);
    expect(store().checkOf("nullbeat:nb:1", "acoustid")).toMatchObject({ found: true });
    expect(store().storedPrint("nullbeat:nb:1")).toMatchObject({ head: true, duration: 0 });
    store().putCopy({ songId: "song:nb:2", source: "nullbeat", id: "nb:2", state: "merged", used: 1, link: { kind: "likely", why: "metadata", at: 1 },
                      data: { title: "MIRINAE (Original Mix)", artists: ["HIRO"], duration: 258 } });
    store().putPrint("nullbeat:nb:2", head, 1);
    __resetAcoustidForTest();
    expect(await lookupCopy("nullbeat:nb:2", head, deps({ userKey: () => "uk", mb: rec }))).toBe(true);
    expect(new URLSearchParams(asked[1]).get("duration")).toBe("258");
  });

  it("a refused user key stops lookups for the session, in one line", async () => {
    for (const id of ["a", "sc1", "own"]) store().putPrint(`downloaded:${id}`, P, 1);
    const logs: string[] = [];
    const spy = (await import("vitest")).vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
    reply(400, { status: "error", error: { code: 6, message: "invalid user API key" } });
    for (const id of ["a", "sc1", "own"]) await lookupFile(lib.trackById(id)!, deps({ userKey: () => "bad-key" }));
    expect(asked).toHaveLength(1);
    expect(logs.filter((l) => l.includes("AcoustID"))).toHaveLength(1);
    expect(logs.join("\n")).not.toContain("bad-key");
    expect(store().checkOf("downloaded:a", "acoustid")).toBeUndefined();
    answer([]);
    expect(await lookupFile(lib.trackById("a")!, deps({ userKey: () => "good-key" }))).toBe("done");
    expect(asked).toHaveLength(2);
    spy.mockRestore();
  });

  it("lookups rest after three in a row got no answer, until a resweep", async () => {
    for (const id of ["a", "sc1", "own", "local-1"]) store().putPrint(`downloaded:${id}`, P, 1);
    const logs: string[] = [];
    const spy = (await import("vitest")).vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
    reply(503, { status: "error", error: { code: 5, message: "busy" } });
    for (const id of ["a", "sc1", "own"]) expect(await lookupFile(lib.trackById(id)!, deps({ userKey: () => "uk" }))).toBe("failed");
    expect(await lookupFile(lib.trackById("local-1")!, deps({ userKey: () => "uk" }))).toBe("skipped");
    expect(asked).toHaveLength(3);
    expect(logs.filter((l) => l.includes("AcoustID is not answering"))).toHaveLength(1);
    expect(store().checkOf("downloaded:a", "acoustid")).toBeUndefined();
    acoustidRetry();
    answer([]);
    expect(await lookupFile(lib.trackById("local-1")!, deps({ userKey: () => "uk" }))).toBe("done");
    expect(asked).toHaveLength(4);
    spy.mockRestore();
  });

  it("an answer about a file replaced during the lookup is dropped", async () => {
    store().putPrint("downloaded:a", P, 1);
    answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
    let reads = 0;
    const storedPrint = (c: string) => (reads++ === 0 ? store().storedPrint(c) : undefined);
    expect(await lookupFile(lib.trackById("a")!, deps({ userKey: () => "uk", storedPrint }))).toBe("done");
    expect(asked).toHaveLength(1);
    expect(store().checkOf("downloaded:a", "acoustid")).toBeUndefined();
    expect(store().keysOfSong("song:a")).toEqual([]);
    const other: Print = { ...P, compressed: "AQADother" };
    reads = 0;
    expect(await lookupFile(lib.trackById("a")!, deps({ userKey: () => "uk",
      storedPrint: (c) => (reads++ === 0 ? store().storedPrint(c) : other) }))).toBe("done");
    expect(store().checkOf("downloaded:a", "acoustid")).toBeUndefined();
    expect(store().keysOfSong("song:a")).toEqual([]);
  });

  it("lookups send the application key the settings name", async () => {
    answer([]);
    await printFile(lib.trackById("a")!, deps({ userKey: () => "uk", appKey: () => "theirs" }));
    expect(new URLSearchParams(asked[0]).get("client")).toBe("theirs");
  });

  describe("the recording check reads every name", () => {
    const KIKUO_MB = "27fe9c66-ac54-4f04-b348-0889ec6ab0d3", CRAB_MB = "dc7a233c-c386-4b50-bd9d-57bb260e3394";
    const recording = (mbid: string) => mbRecordingOf(JSON.parse(readFileSync(join(__dirname, "fixtures", `mb-recording-${mbid.slice(0, 8)}.json`), "utf8")));
    const oembed = (id: string) => {
      const j = JSON.parse(readFileSync(join(__dirname, "..", "names", "fixtures", `oembed-${id}.json`), "utf8"));
      return { title: j.title as string, author: j.author_name as string };
    };
    const kikuo = (extra: Partial<LibraryTrack> = {}) => t("sDxIrvjSbFg", { title: "Kikuo - Histrionic (Vocaloid ver.)", channel: "Kikuo",
      artists: ["Kikuo"], duration: 305, metadata: { source: "heuristic", cleanTitle: "Histrionic (Vocaloid ver.)", artist: "Kikuo" }, ...extra });
    const crab = (extra: Partial<LibraryTrack> = {}) => t("9bQmwjT-1mw", { title: "I love you - Shanghai Crab - / Nachoneko (cover)",
      channel: "Nachoneko ", artists: [], duration: 112, ...extra });
    const queue = () => new NamesQueue({ library: lib.namesLibrary, names: { land: lib.landNames }, videoTitle: async (id) => oembed(id),
      busy: () => false, checks: store(), now: () => 1000, sleep: async () => {}, log: () => {} });
    let reads = 0;
    const checking = (extra: Partial<PrintDeps> = {}) => deps({ userKey: () => "uk", store: store(), now: () => 1000,
      mb: async (id) => { reads++; return recording(id); }, ...extra });
    const check = async (track: LibraryTrack, mbid: string, d = checking(),
                         print: Print = { ...P, duration: track.duration, skipEnd: track.duration }) => {
      lib.setLibraryForTest({ tracks: [track], playlists: [] });
      answer([{ id: AID, score: 0.95, recordings: [{ id: mbid }] }]);
      store().putPrint(`downloaded:${track.id}`, print, 1000);
      return lookupFile(lib.trackById(track.id)!, d);
    };
    const keys = (id: string) => store().keysOfSong(`song:${id}`).map((k) => [k.kind, k.value, k.how]);
    beforeEach(() => { reads = 0; });

    it("the Kikuo recording fits through its names", async () => {
      lib.setLibraryForTest({ tracks: [kikuo()], playlists: [] });
      expect(await queue().recheck("youtube:sDxIrvjSbFg")).toBe(true);
      answer([{ id: AID, score: 0.95, recordings: [{ id: KIKUO_MB }] }]);
      store().putPrint("downloaded:sDxIrvjSbFg", P, 1000);
      expect(await lookupFile(lib.trackById("sDxIrvjSbFg")!, checking())).toBe("done");
      expect(keys("sDxIrvjSbFg")).toEqual([["acoustid", AID, "sound"], ["mbid", KIKUO_MB, "sound"], ["isrc", "JPE561905977", "sound"]]);
      expect(store().rejectedRecordings()).toEqual([]);
    });

    it("the Kikuo recording fits through its alias alone", async () => {
      expect(await check(kikuo(), KIKUO_MB)).toBe("done");
      expect(keys("sDxIrvjSbFg")).toEqual([["acoustid", AID, "sound"], ["mbid", KIKUO_MB, "sound"], ["isrc", "JPE561905977", "sound"]]);
    });

    it("names from the recording neither confirm nor refuse it: a translated cover is taken when the recording's first credit performs it", async () => {
      lib.setLibraryForTest({ tracks: [crab({ artists: ["Nachoneko"] })], playlists: [] });
      lib.landNames("song:9bQmwjT-1mw", [{ field: "title", value: "\u6211\u611b\u4f60-\u4e0a\u6d77\u87f9- (Wo Ai Ni -Shanghai Crab-)",
        lang: "zh-Hani", origin: "mb", role: "", copy: "downloaded:9bQmwjT-1mw", at: 1 }]);
      answer([{ id: AID, score: 0.95, recordings: [{ id: CRAB_MB }] }]);
      store().putPrint("downloaded:9bQmwjT-1mw", P, 1000);
      expect(await lookupFile(lib.trackById("9bQmwjT-1mw")!, checking())).toBe("done");
      expect(keys("9bQmwjT-1mw")).toEqual([["acoustid", AID, "sound"], ["mbid", CRAB_MB, "sound"]]);
      expect(store().rejectedRecordings()).toEqual([]);
    });

    it("the Shanghai Crab recording is taken at once: a cover the uploader performs, the copy's own title asked for nothing", async () => {
      lib.setLibraryForTest({ tracks: [crab()], playlists: [] });
      answer([{ id: AID, score: 0.95, recordings: [{ id: CRAB_MB }] }]);
      store().putPrint("downloaded:9bQmwjT-1mw", P, 1000);
      expect(await lookupFile(lib.trackById("9bQmwjT-1mw")!, checking())).toBe("done");
      expect(keys("9bQmwjT-1mw")).toEqual([["acoustid", AID, "sound"], ["mbid", CRAB_MB, "sound"]]);
      expect(store().rejectedRecordings()).toEqual([]);
      expect(reads).toBe(1);
      expect(store().checkOf("youtube:9bQmwjT-1mw", "names:youtube")).toBeUndefined();
    });

    it("a recording an older build turned down is taken when its song's recordings are read again", async () => {
      lib.setLibraryForTest({ tracks: [crab()], playlists: [] });
      store().putPrint("downloaded:9bQmwjT-1mw", P, 1000);
      store().addKey("song:9bQmwjT-1mw", { kind: "acoustid", value: AID, how: "sound", copy: "downloaded:9bQmwjT-1mw" });
      store().rejectRecording("downloaded:9bQmwjT-1mw", CRAB_MB, "title differs", 1);
      await recheckRecordings("song:9bQmwjT-1mw", checking());
      expect(store().rejectedRecordings()).toEqual([]);
      expect(keys("9bQmwjT-1mw")).toEqual([["acoustid", AID, "sound"], ["mbid", CRAB_MB, "sound"]]);
      expect(reads).toBe(1);
    });

    it("a cover by someone else stays rejected", async () => {
      expect(await check(t("saba", { title: "\u6211\u611b\u4f60-\u4e0a\u6d77\u87f9- / Saba (cover)", channel: "Saba", artists: [],
                                     duration: 112 }), CRAB_MB)).toBe("done");
      expect(keys("saba")).toEqual([["acoustid", AID, "sound"]]);
      expect(store().rejectedRecordings()).toEqual([{ copy: "downloaded:saba", mbid: CRAB_MB, why: "version differs (cover)" }]);
    });

    it("a copy may run as long or as short as it likes against its recording: no length refuses it", async () => {
      for (const [duration, ends] of [[322.2, undefined], [292.1, undefined], [330, 292.1], [330, 240]] as const) {
        const print: Print | undefined = ends === undefined ? undefined : { ...P, duration, skipEnd: ends };
        expect(await check(kikuo({ duration }), KIKUO_MB, checking(), print)).toBe("done");
        expect(keys("sDxIrvjSbFg"), `${duration} ${ends}`).toEqual([["acoustid", AID, "sound"], ["mbid", KIKUO_MB, "sound"], ["isrc", "JPE561905977", "sound"]]);
      }
      expect(store().rejectedRecordings()).toEqual([]);
    });

    it("names another copy of the recording gave refuse nothing either: the copy's cover is taken as the recording's", async () => {
      lib.setLibraryForTest({ tracks: [crab({ artists: ["Nachoneko"] })], playlists: [] });
      store().putCopy({ songId: "song:9bQmwjT-1mw", source: "soundcloud", id: "y", state: "merged", used: 1,
                        link: { kind: "sound", why: "fingerprint", at: 1 }, data: { title: "Wo Ai Ni", artists: ["Nachoneko"] } });
      store().addKey("song:9bQmwjT-1mw", { kind: "mbid", value: CRAB_MB, how: "sound", copy: "soundcloud:y" });
      lib.landNames("song:9bQmwjT-1mw", [{ field: "title", value: "\u6211\u611b\u4f60-\u4e0a\u6d77\u87f9- (Wo Ai Ni -Shanghai Crab-)",
        lang: "zh-Hani", origin: "mb", role: "", copy: "soundcloud:y", at: 1 }]);
      answer([{ id: AID, score: 0.95, recordings: [{ id: CRAB_MB }] }]);
      store().putPrint("downloaded:9bQmwjT-1mw", P, 1000);
      expect(await lookupFile(lib.trackById("9bQmwjT-1mw")!, checking())).toBe("done");
      expect(store().rejectedRecordings()).toEqual([]);
      expect(store().keysOfSong("song:9bQmwjT-1mw").map((k) => [k.kind, k.copy])).toEqual(expect.arrayContaining([
        ["mbid", "soundcloud:y"], ["acoustid", "downloaded:9bQmwjT-1mw"]]));
    });

    it("a lone cover is the recording only when the recording's first credit is the copy's", async () => {
      const rec = (artists: string[]) => async () => ({ title: "Song", artists, duration: 200, keys: [], aliases: [], credits: [] });
      const mine = t("c", { title: "Song (cover)", artists: ["A", "B"], channel: "X" });
      expect(await check(mine, M1, checking({ mb: rec(["B", "A"]) }))).toBe("done");
      expect(store().rejectedRecordings()).toEqual([{ copy: "downloaded:c", mbid: M1, why: "version differs (cover)" }]);
      expect(await check(mine, M1, checking({ mb: rec(["A", "B"]) }))).toBe("done");
      expect(store().keysOfSong("song:c").map((k) => k.kind)).toEqual(["acoustid", "mbid"]);
    });

    it("an unchanged verdict is logged once, and a song's rejections are its own", async () => {
      const logs: string[] = [];
      const d = checking({ log: (m) => logs.push(m) });
      lib.setLibraryForTest({ tracks: [t("live", { title: "Song (Live)", channel: "Nachoneko", artists: ["A"], duration: 112 }),
                                       kikuo({ duration: 330, metadata: { source: "heuristic", cleanTitle: "Histrionic (Instrumental)", artist: "Kikuo" } })],
                              playlists: [] });
      answer([{ id: AID, score: 0.95, recordings: [{ id: CRAB_MB }] }]);
      store().putPrint("downloaded:live", P, 1000);
      await lookupFile(lib.trackById("live")!, d);
      answer([{ id: AID, score: 0.95, recordings: [{ id: KIKUO_MB }] }]);
      store().putPrint("downloaded:sDxIrvjSbFg", { ...P, duration: 330, skipEnd: 292.1 }, 1000);
      await lookupFile(lib.trackById("sDxIrvjSbFg")!, d);
      expect(store().rejectedRecordings("song:live").map((r) => r.why)).toEqual(["version differs (live)"]);
      expect(store().rejectedRecordings("song:sDxIrvjSbFg").map((r) => r.why)).toEqual(["version differs (instrumental)"]);
      const refused = () => logs.filter((m) => / from downloaded:[^:]+: /.test(m)).length;
      expect(refused()).toBe(2);
      await recheckRecordings("song:live", d);
      await recheckRecordings("song:sDxIrvjSbFg", d);
      expect(refused()).toBe(2);
      expect(reads).toBe(2);
    });

    it("rejections from before this build are looked up again once", async () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { addedAt: 2 })], playlists: [] });
      for (const id of ["a", "b"]) {
        store().putPrint(`downloaded:${id}`, P, 1);
        store().noteCheck(`downloaded:${id}`, "acoustid", true, 1);
      }
      store().addKey("song:a", { kind: "acoustid", value: AID, how: "sound", copy: "downloaded:a" });
      store().addKey("song:b", { kind: "acoustid", value: AID.replace("9ff", "aff"), how: "sound", copy: "downloaded:b" });
      store().addKey("song:b", { kind: "mbid", value: M2, how: "sound", copy: "downloaded:b" });
      const d = checking({ mb: mb([X]) });
      const start = async () => {
        let n = 0;
        for (const x of store().libraryTracks()) if (lookupStale(`downloaded:${x.id}`, d)) { n++; await lookupFile(x, d); }
        return n;
      };
      answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
      expect(await start()).toBe(1);
      expect(asked).toHaveLength(1);
      expect(store().checkOf("downloaded:a", "acoustid")).toMatchObject({ found: true, rules: MATCH_RULES });
      expect(keys("a")).toEqual([["acoustid", AID, "sound"], ["mbid", M1, "sound"], ["isrc", X, "sound"]]);
      expect(await start()).toBe(0);
      expect(asked).toHaveLength(1);
    });

    it("stream copies AcoustID answered under older rules are looked up again once, paced", async () => {
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { addedAt: 2 })], playlists: [] });
      for (const id of ["a", "b"]) {
        store().putPrint(`youtube:${id}`, { ...P, head: true }, 1);
        store().noteCheck(`youtube:${id}`, "acoustid", true, 1);
      }
      store().addKey("song:a", { kind: "acoustid", value: AID, how: "sound", copy: "youtube:a" });
      let paced = 0;
      const d = checking({ mb: mb([X]), slot: async () => { paced++; } });
      answer([{ id: AID, score: 0.95, recordings: [{ id: M1 }] }]);
      await lookupStaleStreams(d);
      expect(asked).toHaveLength(1);
      expect(paced).toBe(1);
      expect(store().checkOf("youtube:a", "acoustid")).toMatchObject({ found: true, rules: MATCH_RULES });
      expect(keys("a")).toEqual([["acoustid", AID, "sound"], ["mbid", M1, "sound"], ["isrc", X, "sound"]]);
      await lookupStaleStreams(d);
      expect(asked).toHaveLength(1);
    });
  });

  it("an identifier about its own copy is declared, about another source's inferred", async () => {
    const s = store();
    s.putCopy({ songId: "song:a", source: "soundcloud", id: "sc:9", state: "merged", link: { kind: "likely", why: "t", at: 1 },
                data: { title: "Song", artists: ["A"] }, used: 1 });
    const sent: Array<[string, SongDescription]> = [];
    const identify = async (sourceId: string, song: SongDescription) => {
      sent.push([sourceId, song]);
      return sourceId === "soundcloud" ? { keys: [{ kind: "isrc" as const, value: X }] }
        : { keys: [{ kind: "mbid" as const, value: M1 }], url: "https://www.last.fm/music/A/_/Song" };
    };
    const pages: string[][] = [];
    const d = { identify, identity: identity(), store: s, settings: () => settings,
                page: (copy: string, origin: string, url: string) => { pages.push([copy, origin, url]); } };
    await identifyWith("soundcloud", "song:a", d);
    await identifyWith("lastfm", "song:a", d);
    expect(sent.map(([src, song]) => [src, song.copy?.source, song.copy?.id, song.title])).toEqual([
      ["soundcloud", "soundcloud", "sc:9", "Song"], ["lastfm", "youtube", "a", "Song"]]);
    expect(s.keysOfSong("song:a")).toEqual([
      { kind: "isrc", value: X, how: "declared", copy: "soundcloud:sc:9" },
      { kind: "mbid", value: M1, how: "inferred", copy: "youtube:a" }]);
    expect(pages).toEqual([["youtube:a", "lastfm", "https://www.last.fm/music/A/_/Song"]]);
    expect(sent.length).toBe(2);
    await identifyWith("soundcloud", "song:a", d);
    expect(sent[2][1].keys).toEqual([{ kind: "isrc", value: X }, { kind: "mbid", value: M1 }]);

    settings = { ...settings, merge: "off" };
    await identifyWith("soundcloud", "song:a", d);
    expect(sent.length).toBe(3);
  });
});

describe("an identifier plugin", () => {
  beforeEach(() => { settings = { merge: "likely", matchBySound: "played", groupInSearch: true }; });
  afterEach(() => lib.closeLibrary());

  it("is one more source: its title, artists and album are its claims about the copy it described", async () => {
    lib.setLibraryForTest({ tracks: [{ id: "a", title: "Song", channel: "A", duration: 200, thumbnail: "", downloaded: false, addedAt: 1,
                                       metadata: { cleanTitle: "Song", artist: "A", source: "heuristic" } } as LibraryTrack], playlists: [] });
    const identify = async () => ({ keys: [], title: "Song (Remastered)", artists: ["A", "B"], album: "The LP" });
    await identifyWith("idplug", "song:a", { identify, identity: identity(), store: store(), settings: () => settings, claim: lib.claimFields });
    const db = lib.libraryDbForTest();
    expect(db.claimsOf(["youtube:a"], "album").map((c) => [c.origin, c.value, c.via])).toEqual([["idplug", "The LP", "kept"]]);
    expect(db.claimsOf(["youtube:a"], "title").map((c) => [c.origin, c.value]).sort()).toEqual([["heuristic", "Song"], ["idplug", "Song (Remastered)"]]);
    expect(lib.trackById("a")?.metadata).toEqual({ cleanTitle: "Song", artist: "A", source: "heuristic" });
  });
});

describe("a tagged track's Deezer ISRC", () => {
  const Y = "USRC17607839";
  const check = (copy: string) => store().checkOf(copy, "deezer");
  beforeEach(() => {
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    lib.setLibraryForTest({ tracks: [t("a", { songId: "song:a" }), t("b", { songId: "song:b", title: "Other" })], playlists: [] });
  });
  afterEach(() => lib.closeLibrary());
  const d = () => ({ identity: identity(), checks: store(), now: () => 1000 });

  it("goes to its song, and Deezer is not asked about it again", () => {
    taggedIsrc(lib.trackById("a")!, Y, d());
    expect(store().keysOfSong("song:a")).toEqual([{ kind: "isrc", value: Y, how: "deezer", copy: "youtube:a" }]);
    expect(check("youtube:a")).toMatchObject({ found: true });
  });

  it("notes nothing when the song does not take it: Merge Off, or another song holds it", () => {
    settings = { ...settings, merge: "off" };
    taggedIsrc(lib.trackById("a")!, Y, d());
    expect(store().keysOfSong("song:a")).toEqual([]);
    expect(check("youtube:a")).toBeUndefined();
    settings = { ...settings, merge: "likely" };
    store().addKey("song:b", { kind: "isrc", value: Y, how: "declared", copy: "youtube:b" });
    taggedIsrc(lib.trackById("a")!, Y, d());
    expect(store().keysOfSong("song:a")).toEqual([]);
    expect(check("youtube:a")).toBeUndefined();
  });
});
