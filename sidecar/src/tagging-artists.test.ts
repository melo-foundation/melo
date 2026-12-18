import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mbArtistOf, mbRecordingOf } from "./metadata";
import { artistLookupNames, mbHitNames } from "./names/sources";
import type { StoredName } from "./names/model";
import { __resetLearnedRecordingsForTest, learnArtists, learnRecordings, type RecordingLearning } from "./tagging";
import type { LearnedNames } from "./names/sources";

const KIKUO_ID = "23987750-a64d-4241-a147-2213890464a2";
const read = (f: string) => JSON.parse(readFileSync(join(__dirname, f), "utf-8"));

describe("a tagging hit's artists", () => {
  it("are each looked up once and stored with what the lookup says", async () => {
    const learned = mbHitNames(read("names/fixtures/mb-search-27fe9c66.json").recordings[0]);
    learned.artists.push({ owner: "artist:yt:UC1", names: [] }, { ...learned.artists[0] });
    const kikuo = mbArtistOf(read("songs/fixtures/mb-artist-23987750.json"))!;
    const lookup = vi.fn(async () => kikuo);
    const stored: Array<[string, StoredName[]]> = [];
    await learnArtists(learned, { lookup, store: (o) => { stored.push(...o); return 0; }, now: () => 7, log: () => {} });
    expect(lookup.mock.calls).toEqual([[KIKUO_ID]]);
    expect(stored).toEqual([[`artist:mb:${KIKUO_ID}`, artistLookupNames(kikuo, 7).names]]);
  });

  it("a failed lookup stores nothing and stops the run", async () => {
    const learned = mbHitNames(read("names/fixtures/mb-search-27fe9c66.json").recordings[0]);
    learned.artists.push({ owner: "artist:mb:b37cf6ba-11e6-4f15-ae35-561d89816b35", names: [] });
    const log: string[] = [];
    const store = vi.fn(() => 0);
    const lookup = vi.fn(async () => { throw new Error("MusicBrainz HTTP 503"); });
    await learnArtists(learned, { lookup, store, now: () => 7, log: (m) => log.push(m) });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(store).not.toHaveBeenCalled();
    expect(log).toEqual([`[tagging] artist ${KIKUO_ID}: Error: MusicBrainz HTTP 503`]);
  });
});

describe("a song's recordings' names", () => {
  const MEME = "37fb25ca-ecf5-4b08-940a-f629eb2b4f05", WORK = "09edcacd-80c1-407a-9779-d6c34cd77ea0";
  const track = { id: "q_mvEsO_yiM", title: "memeしい/重音テト", channel: "Aoris", duration: 160, thumbnail: "", downloaded: false, addedAt: 1 } as any;
  const deps = (o: Partial<RecordingLearning> = {}) => {
    const stored: Array<[string, LearnedNames]> = [], log: string[] = [];
    const d: RecordingLearning = {
      recording: vi.fn(async () => mbRecordingOf(read("names/fixtures/mb-recording-37fb25ca.json"))),
      work: vi.fn(async () => [{ name: "Memeísmo", locale: "es", primary: true, ended: false }]),
      held: () => [MEME], store: (copy, l) => { stored.push([copy, l]); }, now: () => 7, log: (m) => log.push(m), ...o,
    };
    return { d, stored, log };
  };
  beforeEach(() => __resetLearnedRecordingsForTest());

  it("each held or found recording is read once a session, its work's aliases with its own", async () => {
    const { d, stored } = deps();
    await learnRecordings(track, [MEME.toUpperCase()], d);
    await learnRecordings(track, [], d);
    expect(d.recording).toHaveBeenCalledTimes(1);
    expect(d.work).toHaveBeenCalledWith(WORK);
    expect(stored).toHaveLength(1);
    const [copy, learned] = stored[0];
    expect(copy).toBe("youtube:q_mvEsO_yiM");
    expect(learned.song.find((n) => n.value === "memeism")).toMatchObject({ lang: "en", role: "translation", copy, at: 7 });
    expect(learned.song.find((n) => n.value === "Memeísmo")).toMatchObject({ lang: "es", role: "translation" });
  });

  it("a work MusicBrainz cannot answer leaves the recording's names; a recording it cannot answer stops the run", async () => {
    const work = deps({ work: async () => { throw new Error("MusicBrainz HTTP 503"); } });
    await learnRecordings(track, [], work.d);
    expect(work.stored[0][1].song.map((n) => n.value)).toContain("memeism");
    expect(work.log).toEqual([`[tagging] work ${WORK}: Error: MusicBrainz HTTP 503`]);
    __resetLearnedRecordingsForTest();
    const rec = deps({ recording: vi.fn(async () => { throw new Error("MusicBrainz HTTP 503"); }) });
    await learnRecordings(track, ["5af46061-0000-4000-8000-000000000000"], rec.d);
    expect(rec.d.recording).toHaveBeenCalledTimes(1);
    expect(rec.stored).toEqual([]);
  });
});
