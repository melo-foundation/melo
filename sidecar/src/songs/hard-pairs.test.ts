import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as lib from "../library";
import type { LibraryTrack } from "../library";
import { bestSim, SAME_SOUND, STRICT_EXACT, strictScore, strictVerdict, type Print } from "./fingerprint";
import { Identity, type Found, type IdentitySettings } from "./identity";
import { fileKeys } from "./identifiers";
import { normalizeSide } from "./match";
import { pluginMatcher } from "./matching";
import type { Quality, SourceQualities } from "./model";
import { copiesOf, rankCopies, type PlaySettings } from "./copies";
import { storeCopies } from "./play";
import { annotateRows, type Row } from "./search-rows";
import { linkVerdict } from "./video-find";
import { youtubeMatcher } from "./youtube-match";

interface Side {
  source: "youtube" | "soundcloud" | "nullbeat" | "file"; id: string; title: string; artists: string[]; channel?: string;
  duration: number; videoType?: "atv" | "omv" | "ugc"; isrc?: string; mbid?: string; url?: string; from: string;
  print?: { heard: number; frames: number; b64: string } | null;
}
interface Pair { id: string; category: string; truth: "same" | "different"; path: "copy" | "picture"; song: string; found: string; why: string }
const FX: { sides: Record<string, Side>; pairs: Pair[] } = JSON.parse(readFileSync(join(__dirname, "fixtures", "hard-pairs.json"), "utf8"));

type Merge = IdentitySettings["merge"];
const MERGES: Merge[] = ["exact", "likely", "off"];
type State = "merged" | "offered" | "none";
interface Outcome {
  words: State; sound: State;
  auto: string; order: string;
  grouped: boolean;
  link?: boolean;
  sweep?: State;
}

const QUALITIES: Record<string, SourceQualities> = {
  nullbeat: { typical: { codec: "flac", lossless: true, sampleRate: 44100, estimated: true }, streams: [] },
  soundcloud: { typical: { codec: "aac", bitrate: 160, estimated: true }, streams: [] },
};
const FILE_QUALITY: Quality = { codec: "flac", lossless: true, sampleRate: 44100, estimated: false };
const STREAM_SOURCES = ["soundcloud", "nullbeat"];
const isFile = (s: Side) => s.source === "file";
const keyOf = (s: Side) => isFile(s) ? `downloaded:${s.id}` : `${s.source}:${s.id}`;
const declares = (s: Side) => (s.source === "nullbeat" || isFile(s)) && !!s.isrc;

function printOf(s: Side): Print | undefined {
  if (!s.print) return undefined;
  const b = Buffer.from(s.print.b64, "base64");
  const raw = Array.from(new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4));
  return { duration: s.duration, raw, compressed: "", head: true };
}

function trackOf(s: Side): LibraryTrack {
  const base = { id: s.id, title: s.title, artists: s.artists, channel: s.channel ?? s.artists[0] ?? "", duration: s.duration, thumbnail: "",
                 addedAt: 1 };
  if (isFile(s)) return { ...base, downloaded: true, ownFile: true, fileQuality: FILE_QUALITY } as LibraryTrack;
  return { ...base, downloaded: false, ...(s.source !== "youtube" ? { source: s.source } : {}) } as LibraryTrack;
}

function searchRow(s: Side) {
  return { id: s.id, title: s.title, artists: s.artists, channel: s.channel ?? "", duration: s.duration, thumbnail: "" } as any;
}
function pluginFound(s: Side): Found {
  const key = keyOf(s);
  return { source: s.source, copy: { source: s.source, id: s.id, media: "sound", ...(s.url ? { pageUrl: s.url } : {}) },
           side: { title: s.title, artists: s.artists, artistsMayBeUploaders: true, duration: s.duration,
                   keys: declares(s) ? [{ kind: "isrc", value: s.isrc!, how: "declared", copy: key }] : [] } };
}
function shownRow(s: Side): Row {
  return { ...searchRow(s), ...(s.source !== "youtube" ? { source: s.source } : {}), ...(declares(s) ? { isrc: s.isrc } : {}) };
}

const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

async function run(p: Pair, merge: Merge): Promise<Outcome> {
  const a = FX.sides[p.song], b = FX.sides[p.found];
  let settings: IdentitySettings = { merge, matchBySound: "played", groupInSearch: true };
  const store = () => lib.songStore();
  const identity = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
  lib.setLibraryForTest({ tracks: [trackOf(a)], playlists: [] });
  const songId = `song:${a.id}`;
  if (isFile(a)) identity.learned(keyOf(a), fileKeys(trackOf(a), { isrc: a.isrc, mbid: a.mbid }));
  const pa = printOf(a);
  if (pa) identity.heard(keyOf(a), pa);

  let found: Found | undefined;
  if (b.source === "youtube") {
    const m = youtubeMatcher({ search: async (q) => ISRC.test(q) ? [] : [searchRow(b)] });
    found = (await m.match(identity.matchTarget(songId).side)).find((f) => f.copy.id === b.id);
    if (b.videoType && found) found.side.videoType = b.videoType;
  } else {
    const m = pluginMatcher(b.source, async () => [pluginFound(b)]);
    found = (await m.match(identity.matchTarget(songId).side)).find((f) => f.copy.id === b.id);
  }
  const state = (): State => {
    if (merge === "off") return "none";
    const row = store().copiesOfSong(songId).find((c) => c.source === b.source && c.id === b.id);
    return row ? row.state : "none";
  };
  if (found) identity.consider(songId, found);
  const words = state();
  const pb = printOf(b);
  if (pb) identity.heard(keyOf(b), pb);
  const sound = state();

  const lib2 = storeCopies({ store: store(), identity, mergeOn: () => merge !== "off", fileExists: () => true, streamQuality: () => undefined,
                             streamLevels: () => undefined, sourceQualities: (s) => QUALITIES[s] });
  const copies = copiesOf({ id: a.id, ...(isFile(a) || a.source === "youtube" ? {} : { source: a.source }) }, lib2);
  const play = (playFrom: PlaySettings["playFrom"]) =>
    rankCopies(copies, { playFrom, playOrder: null, hideUnplayable: true }, STREAM_SOURCES, {})[0]?.key ?? "";
  const auto = play("auto"), order = play("order");

  let link: boolean | undefined;
  if (p.path === "picture") {
    const t = identity.matchTarget(songId).side;
    link = linkVerdict(normalizeSide(t), normalizeSide({ title: b.title, artists: b.artists, channel: b.channel, duration: b.duration,
                                                         videoType: b.videoType, keys: [] }), store().keysOfSong(songId), merge).link;
  }

  lib.setLibraryForTest({ tracks: [], playlists: [] });
  let grouped = false;
  if (!isFile(a)) {
    const d = { identity: new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} }), settings: () => settings };
    const q = `${a.artists[0] ?? ""} ${a.title}`;
    const ra = annotateRows(q, a.source, [shownRow(a)], d)[0] as Row;
    const rb = annotateRows(q, b.source, [shownRow(b)], d)[0] as Row;
    grouped = !!ra.songId && ra.songId === rb.songId;
  }
  let sweep: State | undefined;
  if (pa && pb) {
    lib.setLibraryForTest({ tracks: [trackOf(a), { ...trackOf(b), addedAt: 2 }], playlists: [] });
    const id = new Identity({ store: store(), settings: () => settings, now: () => 1000, log: () => {} });
    id.heard(keyOf(a), pa);
    id.heard(keyOf(b), pb);
    sweep = id.soundPair(keyOf(a), keyOf(b)).songId ? "merged" : "none";
  }
  lib.closeLibrary();
  return { words, sound, auto, order, grouped, ...(link !== undefined ? { link } : {}), ...(sweep ? { sweep } : {}) };
}

const MERGE_NAME: Record<Merge, string> = { exact: "Exact only", likely: "Likely", off: "Off" };
const wrong = (o: Outcome, p: Pair) => (p.truth === "different" || p.path === "picture")
  && (o.sound === "merged" || o.sweep === "merged" || (p.truth === "different" && !!o.link));
const missed = (o: Outcome, p: Pair) => p.truth === "same" && (p.path === "picture" ? !o.link : o.sound !== "merged");

function report(results: Record<string, Record<Merge, Outcome>>): string {
  const pairs = FX.pairs, side = (k: string) => FX.sides[k];
  const short = (key: string, p: Pair) => key === keyOf(side(p.song)) ? "own" : key === keyOf(side(p.found)) ? "found" : key;
  const printed = (p: Pair) => !!(side(p.song).print && side(p.found).print);
  const out: string[] = ["# Hard pairs under each Merge setting", "",
    `${pairs.length} real pairs: \`sidecar/src/songs/fixtures/hard-pairs.json\`, run by \`sidecar/src/songs/hard-pairs.test.ts\`.`, "",
    "- Words: the found copy after its matcher's answer. Sound: after both heads are heard. Sweep: both in the Library, the sound sweep's verdict.",
    "- Plays: the song's first copy under Auto quality (`own` or `found`).",
    "- Tidal rows are Deezer's words and ISRCs; NullBeat is taken as lossless.", ""];
  for (const m of MERGES) {
    const rows = pairs.map((p) => ({ p, o: results[p.id][m] }));
    const list = (f: (o: Outcome, p: Pair) => boolean) => rows.filter(({ o, p }) => f(o, p)).map(({ p }) => p.id);
    const w = list(wrong), x = list(missed), offers = list((o) => o.sound === "offered");
    out.push(`## ${MERGE_NAME[m]}`, "",
      `- Wrong merges or links: ${w.length}${w.length ? ` (${w.join(", ")})` : ""}`,
      `- Missed merges or links: ${x.length}`,
      `- Offers: ${offers.length}`, "",
      "| Pair | Category | Truth | Words | Sound | Sweep | Link | Search | Plays |", "|---|---|---|---|---|---|---|---|---|");
    for (const { p, o } of rows) {
      const mark = wrong(o, p) ? " **wrong**" : missed(o, p) ? " (missed)" : "";
      out.push(`| ${p.id} | ${p.category} | ${p.truth}${mark} | ${o.words} | ${o.sound} | ${o.sweep ?? ""} | ${o.link === undefined ? "" : o.link ? "yes" : "no"} | ${o.grouped ? "one" : "two"} | ${short(o.auto, p)} |`);
    }
    out.push("");
  }
  const differ = pairs.filter((p) => results[p.id].exact.auto !== results[p.id].likely.auto || results[p.id].exact.order !== results[p.id].likely.order);
  out.push("## Exact only and Likely play different copies", "");
  if (!differ.length) out.push("None.");
  else {
    out.push("| Pair | Truth | Exact only: Auto / Order | Likely: Auto / Order |", "|---|---|---|---|");
    for (const p of differ) {
      const e = results[p.id].exact, l = results[p.id].likely;
      out.push(`| ${p.id} | ${p.truth} | ${short(e.auto, p)} / ${short(e.order, p)} | ${short(l.auto, p)} / ${short(l.order, p)} |`);
    }
  }
  out.push("", "## Sound facts", "",
    `Pairs with a print on both sides; similarity is 1 − the bit error rate at the best alignment; score is the strict match weighed with the lengths (${STRICT_EXACT} and above joins by sound alone); versions: the titles name different versions.`, "",
    "| Pair | Truth | Strict | Score | Similarity | Versions |", "|---|---|---|---|---|---|");
  for (const p of pairs.filter(printed)) {
    const a = printOf(side(p.song))!, b = printOf(side(p.found))!;
    const differ = normalizeSide({ title: side(p.song).title, keys: [] }).versions.join(",") !== normalizeSide({ title: side(p.found).title, keys: [] }).versions.join(",");
    out.push(`| ${p.id} | ${p.truth} | ${strictVerdict(a, b)} | ${strictScore(a, b).toFixed(2)} | ${bestSim(a, b).toFixed(3)} | ${differ ? "differ" : ""} |`);
  }
  const none = pairs.filter((p) => !printed(p)).map((p) => p.id);
  out.push("", `No sound facts (a side has no print): ${none.join(", ")}.`, "");
  const wrongOf = (m: Merge) => pairs.filter((p) => wrong(results[p.id][m], p)).map((p) => p.id);
  out.push("## Summary", "",
    ...MERGES.map((m) => `- ${MERGE_NAME[m]}: ${wrongOf(m).length} wrong merges or links${wrongOf(m).length ? ` (${wrongOf(m).join(", ")})` : ""}.`),
    `- Exact only and Likely play different copies in ${differ.length} pairs.`,
    `- Different recordings that print strictly the same: ${pairs.filter((p) => printed(p) && p.truth === "different" && strictVerdict(printOf(side(p.song))!, printOf(side(p.found))!) === "same").map((p) => p.id).join(", ") || "none"}.`,
    `- Different recordings alike at SAME_SOUND (${SAME_SOUND}): ${pairs.filter((p) => printed(p) && p.truth === "different" && bestSim(printOf(side(p.song))!, printOf(side(p.found))!) >= SAME_SOUND).map((p) => p.id).join(", ") || "none"}.`,
    `- ${pairs.filter(printed).length} of ${pairs.length} pairs carry prints on both sides.`, "");
  return out.join("\n");
}

describe("hard pairs", () => {
  afterEach(() => lib.closeLibrary());

  it("every pair under Exact only, Likely and Off, as today's code judges it", async () => {
    const results: Record<string, Record<Merge, Outcome>> = {};
    for (const p of FX.pairs) {
      results[p.id] = {} as Record<Merge, Outcome>;
      for (const m of MERGES) results[p.id][m] = await run(p, m);
    }
    for (const p of FX.pairs) expect(results[p.id].off.sound, p.id).toBe("none");
    if (process.env.HARD_PAIRS_REPORT) writeFileSync(process.env.HARD_PAIRS_REPORT, report(results));
    await expect(JSON.stringify(results, null, 1) + "\n").toMatchFileSnapshot("fixtures/hard-pairs.results.json");
  }, 120_000);
});
