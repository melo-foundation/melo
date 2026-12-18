import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { __resetAcoustidForTest } from "../acoustid";
import { mbRecordingOf } from "../metadata";
import type { VideoRow } from "./youtube-match";
import { Identity, type Found } from "./identity";
import { lookupCopy, type PrintDeps } from "./identifiers";
import { normalizeSide, type MatchSide } from "./match";
import type { Recording } from "./model";
import { pluginMatcher } from "./matching";
import { linkVerdict } from "./video-find";
import { youtubeVideoMatcher } from "./youtube-match";

const AID = "9ff43b6a-4f16-427c-93c2-92307ca505e0";
const print = (duration: number) => ({ duration, raw: [1, 2, 3, 4], compressed: "AQADtFMm" });

interface Pair {
  video: string; title: string; channel: string; duration: number;
  recording: { mbid: string; fixture: string };
  tidal: { id: string; title: string; artists: string[]; duration: number; isrc?: string };
  byWords: "merged" | "none";
  videos?: { raw: VideoRow[]; bare: VideoRow[] };
}

const row = (id: string, title: string, by: string, duration: number, videoType: string): VideoRow =>
  ({ id, title, channel: by, artists: [by], duration, thumbnail: "", videoType });
const PAIRS: Pair[] = [
  { video: "q_mvEsO_yiM", title: "memeしい/重音テト", channel: "Aoris", duration: 160, recording: { mbid: "37fb25ca-ecf5-4b08-940a-f629eb2b4f05", fixture: "mb-recording-meme.json" },
    tidal: { id: "nb:456372158", title: "memeism", artists: ["Aoris"], duration: 158, isrc: "TCJPL2553442" },
    byWords: "none",
    videos: { raw: [row("cE1x", "【Vietsub】Aoris feat. Kasane Teto - memeism", "Kasane Teto VietSub", 160, "UGC")],
              bare: [row("q_mvEsO_yiM", "memeしい/重音テト", "Aoris", 160, "OMV"), row("tP6f_kSpgKc", "memeしい / ゲシュタルト【歌ってみた】", "게슈탈트", 160, "UGC")] } },
  { video: "3iUgKH8c7p4", title: "いますぐ輪廻（Retry Now）/ NAKISO feat. Hatsune Miku", channel: "NAKISO", duration: 123,
    recording: { mbid: "a64aec31-4ce6-44ca-9ca4-c3be8f8809ce", fixture: "mb-recording-rinne.json" },
    tidal: { id: "nb:450848766", title: "Retry Now", artists: ["Nakiso"], duration: 122, isrc: "TCJPK2544079" },
    byWords: "merged",
    videos: { raw: [row("28HegbSt6Kw", "【MMD】 Retry Now / いますぐ輪廻 (Nakiso) 【YYB 初音ミク】", "The Soda Wave", 124, "UGC")],
              bare: [row("3iUgKH8c7p4", "いますぐ輪廻 (feat. Hatsune Miku)", "Nakiso", 123, "OMV"), row("oNS-GI-Y5Y4", "[Piano Duo] NAKISO - いますぐ輪廻", "Yanny the Laurel", 128, "UGC")] } },
  { video: "IJN0piNZhBE", title: "inabakumori -  Hadal Abyss Zone (Vo. Kaai Yuki) / 稲葉曇『超深淵帯』Vo. 歌愛ユキ", channel: "inabakumori", duration: 162,
    recording: { mbid: "2361c7b8-0a69-44f5-9ae4-2539d11108d3", fixture: "mb-recording-hadal.json" },
    tidal: { id: "nb:569105920", title: "inabakumori - Hadal Abyss Zone (超深淵帯)", artists: ["inabakumori"], duration: 161 },
    byWords: "none",
    videos: { raw: [row("IJN0piNZhBE", "稲葉曇『超深淵帯』Vo. 歌愛ユキ", "inabakumori", 162, "OMV"), row("v3G_HlW42Wc", "HADAL ABYSS ZONE 超深淵帯 - English Cover | inabakumori 稲葉曇", "Moonlit Star", 162, "UGC")],
              bare: [] } },
  { video: "GWAtnzcbfFQ", title: "おくすり飲んで寝よう / 初音ミク - もちうつね", channel: "mochiutsune", duration: 189,
    recording: { mbid: "eaf7014d-178d-4c35-a0d0-e77e2e326f0d", fixture: "mb-recording-okusuri.json" },
    tidal: { id: "nb:254387633", title: "Okusuri nonde neyo (feat. HATSUNE MIKU)", artists: ["もちうつね"], duration: 189, isrc: "TCJPT2247411" },
    byWords: "none" },
];

const realFetch = globalThis.fetch;

describe("four pairs that missed, end to end offline", () => {
  let logs: string[] = [];
  const settings = { merge: "likely" as const, matchBySound: "played" as const, groupInSearch: true };
  const store = () => lib.songStore();
  let shared: string[] = [];
  const identity = () => {
    const id = new Identity({ store: store(), settings: () => settings, now: () => Date.now(), log: (m) => logs.push(m) });
    id.watchSound({ soundPrinted: () => {}, soundShared: (copy, holder) => shared.push(`${copy}>${holder}`) });
    return id;
  };
  const recording = (p: Pair) => mbRecordingOf(JSON.parse(readFileSync(join(__dirname, "fixtures", p.recording.fixture), "utf8"))) as Recording;
  const keysOf = (song: string) => store().keysOfSong(song).map((k) => `${k.kind}:${k.value}`);
  const printed = async (copy: string, p: Pair, duration: number, id = identity()) => {
    const rec = recording(p);
    __resetAcoustidForTest();
    globalThis.fetch = (async () => new Response(JSON.stringify({ status: "ok", results: [{ id: AID, score: 0.95, recordings: [{ id: p.recording.mbid }] }] }), { status: 200 })) as typeof fetch;
    const print = { duration, raw: [1, 2, 3, 4], compressed: "AQADtFMm" };
    store().putPrint(copy, print, 1);
    const d: PrintDeps = { identity: id, settings: () => settings, fileOf: () => undefined, userKey: () => "uk", appKey: () => "", slot: async () => {},
                           log: (m) => logs.push(m), storedPrint: (c) => store().storedPrint(c), noteLookup: () => {}, mb: async () => rec };
    return await lookupCopy(copy, print, d);
  };
  const tidalRow = (p: Pair, withIsrc: boolean): Found => ({
    source: "nullbeat", copy: { source: "nullbeat", id: p.tidal.id, media: "sound", pageUrl: `https://tidal.com/browse/track/${p.tidal.id.slice(3)}` },
    side: { title: p.tidal.title, artists: p.tidal.artists, artistsMayBeUploaders: true, duration: p.tidal.duration,
            keys: withIsrc && p.tidal.isrc ? [{ kind: "isrc", value: p.tidal.isrc, how: "declared", copy: `nullbeat:${p.tidal.id}` }] : [] },
  });
  const tidalTrack = (p: Pair): LibraryTrack =>
    ({ id: p.tidal.id, source: "nullbeat", title: `${p.tidal.title} [Hi-Res]`, channel: p.tidal.artists[0], artists: p.tidal.artists, duration: p.tidal.duration,
       thumbnail: "", downloaded: false, addedAt: 2, pageUrl: `https://tidal.com/browse/track/${p.tidal.id.slice(3)}` } as LibraryTrack);

  const library = () => { logs = []; shared = []; return lib.setLibraryForTest({ tracks: PAIRS.flatMap((p) => [tidalTrack(p), { ...tidalTrack(p), id: p.video, source: "youtube",
    title: p.title, channel: p.channel, artists: [], duration: p.duration, pageUrl: undefined } as LibraryTrack]), playlists: [] }); };
  beforeEach(library);
  afterEach(() => { lib.closeLibrary(); globalThis.fetch = realFetch; __resetAcoustidForTest(); });

  const considerRow = async (id: Identity, p: Pair, withIsrc: boolean) => {
    const m = pluginMatcher("nullbeat", async () => [tidalRow(p, withIsrc)]);
    const found = await m.match(id.matchTarget(`song:${p.video}`).side);
    return id.consider(`song:${p.video}`, found[0]).result;
  };

  it("the video's fingerprint takes its recording; the Tidal copy joins by the ISRC it declares, else by melo's words alone", async () => {
    for (const p of PAIRS) {
      for (const withIsrc of [true, false]) {
        library();
        const id = identity(), song = `song:${p.video}`;
        expect(await printed(`youtube:${p.video}`, p, p.duration), p.video).toBe(true);
        const rec = recording(p);
        expect(keysOf(song), p.video).toEqual([`acoustid:${AID}`, `mbid:${p.recording.mbid}`, ...rec.keys.map((k) => `${k.kind}:${k.value}`)]);
        const r = await considerRow(id, p, withIsrc);
        expect(r, `${p.video} isrc=${withIsrc}`).toBe(withIsrc && p.tidal.isrc ? "merged" : p.byWords);
      }
    }
  });

  it("a fingerprint of the Tidal copy takes the same recording, titled as Tidal is or as no name of it; either way the AcoustID both hold makes them a sound pair", async () => {
    for (const p of PAIRS) {
      library();
      const id = identity(), song = `song:${p.tidal.id}`;
      expect(await printed(`youtube:${p.video}`, p, p.duration, id), p.video).toBe(true);
      expect(await printed(`nullbeat:${p.tidal.id}`, p, p.tidal.duration, id), p.tidal.id).toBe(true);
      expect(logs.filter((l) => l.includes(`from nullbeat:${p.tidal.id} is `)), p.tidal.id)
        .toEqual([expect.stringContaining(`mbid ${p.recording.mbid} from nullbeat:${p.tidal.id} is ${song}'s recording`)]);
      expect(keysOf(song), p.tidal.id).toEqual([]);
      expect(shared, p.tidal.id).toEqual([`nullbeat:${p.tidal.id}>song:${p.video}`]);
    }
  });

  it("the Tidal copy's picture search finds the official upload, the Vietsub upload after it; the link still wants a shared key or agreeing words", async () => {
    for (const p of PAIRS) {
      if (!p.videos) continue;
      const { videos } = p, id = identity(), song = `song:${p.tidal.id}`;
      const queries: string[] = [];
      const m = youtubeVideoMatcher({ searchVideos: async (q) => {
        queries.push(q);
        const own = `${p.tidal.artists[0]} ${p.tidal.title} [Hi-Res] official video`;
        return q === own ? videos.raw : videos.bare;
      } });
      const found = await m.match(id.matchTarget(song).side, { picture: true });
      expect(found[0]?.copy.id, p.tidal.id).toBe(p.video);
      expect(found.map((f) => f.side.videoType).filter((v) => v !== "ugc").length, p.tidal.id).toBeGreaterThan(0);
      const keys = store().keysOfSong(song);
      const v = linkVerdict(normalizeSide(id.matchTarget(song).side), normalizeSide(found[0].side), keys, "likely");
      expect([v.link, v.why], p.tidal.id).toEqual([false, "title differs"]);
    }
  });
});
