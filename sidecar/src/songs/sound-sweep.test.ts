import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { strictVerdict, type Print } from "./fingerprint";
import { Identity, type IdentitySettings, type SoundPair } from "./identity";
import { OPEN_GAP_MS } from "./matching";
import { SoundSweep, type SweepDeps } from "./sound-sweep";

const t = (id: string, extra: Partial<LibraryTrack> = {}): LibraryTrack =>
  ({ id, title: "Song", channel: "A", artists: ["A"], duration: 200, thumbnail: "", downloaded: false, addedAt: 1, ...extra });
function print(seed: number, frames = 948): Print {
  let x = seed >>> 0 || 1;
  const raw = Array.from({ length: frames }, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; });
  return { duration: 200, raw, compressed: `p${seed}` };
}
function coverOf(raw: number[], seed = 7): number[] {
  let x = seed;
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
  return raw.map((v) => { let mask = 0; for (let i = 0; i < 4; i++) mask |= 1 << (next() % 32); return (v ^ mask) >>> 0; });
}
const whole = (seed: number): Print => print(seed);
const sound = { kind: "sound", why: "fingerprint", at: 1000 };

let clock = 1000;
let settings: IdentitySettings = { merge: "likely", matchBySound: "played", groupInSearch: true };
let busy = false, open = true, indexed = true;
const logs: string[] = [];
const changed: string[][] = [];
const store = () => ({ ...lib.songStore(), now: () => clock });
const identity = () => new Identity({ store: store(), settings: () => settings, now: () => clock, log: (m) => logs.push(m) });
const make = (id = identity(), more: Partial<SweepDeps> = {}) => {
  const s = store();
  return new SoundSweep({ identity: id, store: { storedPrint: (k) => s.storedPrint(k), soundCandidates: (raw, x) => indexed ? s.soundCandidates(raw, x) : [],
                                                   printedCopies: () => s.printedCopies(), wasSoundChecked: (a, b) => s.wasSoundChecked(a, b) },
                          settings: () => settings, busy: () => busy, open: () => open, now: () => clock,
                          sleep: async (ms) => { clock += ms; await new Promise<void>((ok) => setImmediate(ok)); },
                          log: (m) => logs.push(m), changed: (ids) => changed.push(ids), ...more });
};
const songOf = (id: string) => lib.trackById(id)?.songId;
const rows = (songId: string) => store().copiesOfSong(songId).map((c) => [`${c.source}:${c.id}`, c.state, c.link.kind]);
const checked = (a: string, b: string) => store().wasSoundChecked(a, b);

const MEME = "song:q_mvEsO_yiM", TIDAL = "song:nb:456372158";
const memeism = () => {
  lib.setLibraryForTest({ tracks: [t("q_mvEsO_yiM", { title: "memeしい/重音テト", channel: "Aoris", artists: undefined, duration: 160 }),
                                    t("rdAC68BzKVY", { title: "【Vietsub】Aoris feat. Kasane Teto - memeism", channel: "Kasane Teto VietSub", artists: undefined,
                                                       duration: 160, songId: TIDAL, songLink: { kind: "likely", why: "metadata", at: 1 }, addedAt: 2 })],
                          playlists: [] });
  const s = store();
  s.putCopy({ songId: TIDAL, source: "nullbeat", id: "nb:456372158", state: "merged", used: 1,
              link: { kind: "key", why: "played", at: 1 }, data: { title: "memeism [Hi-Res]", artists: ["Aoris"], duration: 158 } });
  s.putPrint("youtube:q_mvEsO_yiM", whole(1), 1);
  s.putPrint("nullbeat:nb:456372158", whole(1), 1);
};
const two = (a: Print, b: Print) => {
  lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "Other", channel: "B", artists: ["B"], addedAt: 2 })], playlists: [] });
  store().putPrint("youtube:a", a, 1);
  store().putPrint("youtube:b", b, 1);
};

describe("the sound sweep", () => {
  beforeEach(() => {
    clock = 1000;
    logs.length = 0;
    changed.length = 0;
    busy = false;
    open = true;
    indexed = true;
    settings = { merge: "likely", matchBySound: "played", groupInSearch: true };
    lib.setLibraryForTest({ tracks: [t("a")], playlists: [] });
  });
  afterEach(() => lib.closeLibrary());

  it("two songs whose stored prints are one recording merge with no matcher's answer", async () => {
    memeism();
    const sweep = make();
    expect(strictVerdict(whole(1), whole(1))).toBe("same");
    sweep.start();
    await sweep.whenDone();
    expect(store().songOfCopy("nullbeat", "nb:456372158")).toBe(MEME);
    expect(rows(MEME)).toEqual([["nullbeat:nb:456372158", "merged", "key"]]);
    expect(lib.trackById("rdAC68BzKVY")).toMatchObject({ songId: MEME, songLink: sound });
    expect(store().copiesOfSong(TIDAL)).toEqual([]);
    expect(checked("nullbeat:nb:456372158", "youtube:q_mvEsO_yiM")).toBe(1000);
    expect(logs).toEqual([`[identity] ${TIDAL} joins ${MEME} by sound: nullbeat:nb:456372158 and youtube:q_mvEsO_yiM`]);
    expect(changed).toEqual([[MEME, TIDAL]]);
  });

  it("a print stored compares its copy at once, idle", async () => {
    memeism();
    store().putPrint("nullbeat:nb:456372158", whole(1), 900);
    const sweep = make();
    sweep.printed("nullbeat:nb:456372158");
    await sweep.whenDone();
    expect(store().songOfCopy("nullbeat", "nb:456372158")).toBe(MEME);
  });

  it("different recordings stay apart, marked compared and never apart", async () => {
    two(whole(1), { ...whole(1), raw: coverOf(whole(1).raw) });
    expect(strictVerdict(whole(1), { ...whole(1), raw: coverOf(whole(1).raw) })).toBe("different");
    const sweep = make();
    sweep.start();
    await sweep.whenDone();
    expect([songOf("a"), songOf("b")]).toEqual(["song:a", "song:b"]);
    expect(store().isApart("youtube:a", "youtube:b")).toBe(false);
    expect(checked("youtube:a", "youtube:b")).toBe(1000);
    expect(logs).toEqual([]);
    expect(changed).toEqual([]);
  });

  it("one recording under another version word is suggested, never merged", async () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "Song -TV ver.-", duration: 90, addedAt: 2 })], playlists: [] });
    store().putPrint("youtube:a", whole(1), 1);
    store().putPrint("youtube:b", { ...whole(1), duration: 90 }, 1);
    const sweep = make();
    sweep.start();
    await sweep.whenDone();
    expect([songOf("a"), songOf("b")]).toEqual(["song:a", "song:b"]);
    expect(store().suggestionsOf("song:a").map((x) => x.track)).toEqual(["b"]);
    expect(checked("youtube:a", "youtube:b")).toBe(1000);
    expect(changed).toEqual([["song:a"]]);
  });

  it("an official music video is never merged as a copy by its sound", async () => {
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "Song (Official Music Video)", duration: 214, addedAt: 2 })], playlists: [] });
    store().putPrint("youtube:a", whole(1), 1);
    store().putPrint("youtube:b", { ...whole(1), duration: 214 }, 1);
    const sweep = make();
    sweep.start();
    await sweep.whenDone();
    expect([songOf("a"), songOf("b")]).toEqual(["song:a", "song:b"]);
    expect(store().suggestionsOf("song:a")).toEqual([]);
    expect(store().suggestionsOf("song:b")).toEqual([]);
    expect(checked("youtube:a", "youtube:b")).toBe(1000);
  });

  it("a strict match far apart in length merges by agreeing words under Likely, and is suggested otherwise", () => {
    const far = (title: string, merge: IdentitySettings["merge"]) => {
      settings = { ...settings, merge };
      lib.setLibraryForTest({ tracks: [t("a"), t("b", { title, channel: "B", artists: title === "Song" ? ["A"] : ["B"], duration: 290, addedAt: 2 })],
                              playlists: [] });
      store().putPrint("youtube:a", whole(1), 1);
      store().putPrint("youtube:b", { ...whole(1), duration: 290 }, 1);
      return identity().soundPair("youtube:a", "youtube:b");
    };
    expect(far("Song", "likely")).toMatchObject({ checked: true, verdict: "same", songId: "song:a", from: "song:b" });
    expect(far("Song", "exact")).toEqual({ checked: true, verdict: "same", suggested: "song:a" });
    expect(songOf("b")).toBe("song:b");
    expect(far("Other", "likely")).toEqual({ checked: true, verdict: "same", suggested: "song:a" });
    settings = { ...settings, merge: "exact" };
    two(whole(1), whole(1));
    expect(identity().soundPair("youtube:a", "youtube:b")).toMatchObject({ songId: "song:a", from: "song:b" });
  });

  it("under Scan library merges: Ask me one recording is suggested, never merged", async () => {
    two(whole(1), whole(1));
    const sweep = make(identity(), { ask: () => true });
    sweep.start();
    await sweep.whenDone();
    expect([songOf("a"), songOf("b")]).toEqual(["song:a", "song:b"]);
    expect(store().suggestionsOf("song:a").map((x) => x.track)).toEqual(["b"]);
    expect(changed).toEqual([["song:a"]]);
  });

  it("the sweep is idempotent, and compares a pair again only once a print changes", async () => {
    two(whole(1), { ...whole(1), raw: coverOf(whole(1).raw) });
    const sweep = make();
    sweep.start();
    await sweep.whenDone();
    expect(checked("youtube:a", "youtube:b")).toBe(1000);
    expect(songOf("b")).toBe("song:b");
    clock = 5000;
    sweep.start();
    await sweep.whenDone();
    expect(checked("youtube:a", "youtube:b")).toBe(1000);
    store().putPrint("youtube:b", { ...whole(1), raw: coverOf(whole(1).raw, 9) }, clock);
    expect(checked("youtube:a", "youtube:b")).toBeUndefined();
    await sweep.ask("song:a");
    expect(checked("youtube:a", "youtube:b")).toBe(5000);
    expect(songOf("b")).toBe("song:b");
    clock = 6000;
    store().putPrint("youtube:b", whole(1), clock);
    expect(checked("youtube:a", "youtube:b")).toBeUndefined();
    sweep.printed("youtube:b");
    await sweep.whenDone();
    expect(checked("youtube:a", "youtube:b")).toBe(6000);
    expect(songOf("b")).toBe("song:a");
    sweep.start();
    await sweep.whenDone();
    expect(songOf("b")).toBe("song:a");
    expect(logs).toHaveLength(1);
  });

  it("a pair the user separated stays apart", async () => {
    two(whole(1), whole(1));
    store().setApart("youtube:a", "youtube:b", 1);
    const sweep = make();
    sweep.start();
    await sweep.whenDone();
    expect([songOf("a"), songOf("b")]).toEqual(["song:a", "song:b"]);
    expect(checked("youtube:a", "youtube:b")).toBeUndefined();
  });

  it("two songs the user arranged stay apart; one the user arranged takes the other", async () => {
    const id = identity();
    two(whole(1), whole(1));
    lib.setLibraryForTest({ tracks: [t("a"), t("b", { title: "Other", channel: "B", artists: ["B"], addedAt: 2 }), t("c"), t("d", { title: "Fourth" })], playlists: [] });
    store().putPrint("youtube:a", whole(1), 1);
    store().putPrint("youtube:b", whole(1), 1);
    id.link("song:a", { source: "youtube", copy: { source: "youtube", id: "c", media: "both" }, side: { title: "Song", artists: ["A"], duration: 200, keys: [] } });
    id.link("song:b", { source: "youtube", copy: { source: "youtube", id: "d", media: "both" }, side: { title: "Other", artists: ["B"], duration: 200, keys: [] } });
    const sweep = make(id);
    sweep.start();
    await sweep.whenDone();
    expect([songOf("a"), songOf("b")]).toEqual(["song:a", "song:b"]);
    expect(logs).toContain(`[identity] song:b stays apart from song:a: both songs hold user links`);
    store().setSongOf(["d"], "song:d", null);
    clock = 2000;
    sweep.start();
    await sweep.whenDone();
    expect([songOf("a"), songOf("b"), songOf("c")]).toEqual(["song:a", "song:a", "song:a"]);
    expect(lib.trackById("c")?.songLink).toMatchObject({ kind: "user" });
    expect(lib.trackById("b")).toMatchObject({ songId: "song:a", songLink: { ...sound, at: 2000 } });
  });

  it("Versions opened compares the song with every other song, paced once a minute", async () => {
    memeism();
    indexed = false;
    const sweep = make();
    sweep.start();
    await sweep.whenDone();
    expect(store().songOfCopy("nullbeat", "nb:456372158")).toBe(TIDAL);
    const ask = sweep.ask(MEME);
    expect(ask).toBeDefined();
    await ask;
    expect(store().songOfCopy("nullbeat", "nb:456372158")).toBe(MEME);
    expect(checked("nullbeat:nb:456372158", "youtube:q_mvEsO_yiM")).toBe(1000);
    clock += OPEN_GAP_MS - 1000;
    expect(sweep.ask(MEME)).toBeUndefined();
    clock += 1000;
    expect(sweep.ask(MEME)).toBeDefined();
  });

  it("the sweep waits while melo is busy, and stops when the library closes", async () => {
    memeism();
    busy = true;
    const sweep = make();
    sweep.start();
    for (let i = 0; i < 20; i++) await new Promise<void>((ok) => setImmediate(ok));
    expect(store().songOfCopy("nullbeat", "nb:456372158")).toBe(TIDAL);
    busy = false;
    await sweep.whenDone();
    expect(store().songOfCopy("nullbeat", "nb:456372158")).toBe(MEME);

    two(whole(1), whole(1));
    open = false;
    sweep.start();
    await sweep.whenDone();
    expect(songOf("b")).toBe("song:b");
    open = true;
    sweep.start();
    await sweep.whenDone();
    expect(songOf("b")).toBe("song:a");
  });

  it("Off sweeps nothing", async () => {
    settings = { ...settings, merge: "off" };
    two(whole(1), whole(1));
    const sweep = make();
    sweep.start();
    await sweep.whenDone();
    expect(songOf("b")).toBe("song:b");
    expect(checked("youtube:a", "youtube:b")).toBeUndefined();
  });

  describe("Identity.soundPair", () => {
    it("recordings named different stay apart, their comparison kept", () => {
      two(whole(1), whole(1));
      const s = store();
      s.addKey("song:a", { kind: "mbid", value: "11111111-1111-4111-8111-111111111111", how: "declared", copy: "youtube:a" });
      s.addKey("song:b", { kind: "mbid", value: "22222222-2222-4222-8222-222222222222", how: "declared", copy: "youtube:b" });
      const r: SoundPair = identity().soundPair("youtube:a", "youtube:b");
      expect(r).toEqual({ checked: true });
      expect(songOf("b")).toBe("song:b");
      expect(logs).toEqual(["[identity] youtube:a names another recording than song:b"]);
      s.putPrint("youtube:b", whole(1), 2);
      expect(identity().soundPair("youtube:a", "youtube:b").checked).toBe(true);
    });

    it("one song's own copies, an offer, a missing print or Off: nothing compared", () => {
      const id = identity();
      expect(id.soundPair("youtube:a", "youtube:a")).toEqual({ checked: false });
      store().putPrint("youtube:a", whole(1), 1);
      expect(id.soundPair("youtube:a", "youtube:b")).toEqual({ checked: false });
      store().putPrint("downloaded:a", whole(1), 1);
      expect(id.soundPair("youtube:a", "downloaded:a")).toEqual({ checked: false });
      store().putCopy({ songId: "song:a", source: "soundcloud", id: "sc:1", state: "offered", link: { kind: "likely", why: "metadata", at: 1 },
                        data: { title: "Song", artists: ["A"] }, used: 1 });
      store().putPrint("soundcloud:sc:1", whole(1), 1);
      expect(id.soundPair("youtube:a", "soundcloud:sc:1")).toEqual({ checked: false });
      expect(checked("youtube:a", "soundcloud:sc:1")).toBeUndefined();
      settings = { ...settings, merge: "off" };
      store().putPrint("youtube:b", whole(1), 1);
      expect(id.soundPair("youtube:a", "youtube:b")).toEqual({ checked: false });
    });
  });
});
