import { statSync } from "node:fs";
import { acoustidAsks, lookupPrint } from "../acoustid";
import type { ReadTags } from "../file-tags";
import type { MusicWatchInfo } from "../innertube";
import type { LibraryTrack, PrintResult } from "../library";
import { printOf as fpPrintOf, type Print } from "./fingerprint";
import type { Identity, IdentitySettings, IdentityStore } from "./identity";
import { MATCH_RULES, normalizeSide, sameVersions, type MatchSide, type Normalized } from "./match";
import { DEEZER, trustedHow, type CopyRef, type Identity as Identified, type KeyHow, type Recording, type SongDescription, type StoredKey } from "./model";

const fileKey = (t: LibraryTrack) => `downloaded:${t.id}`;
const ownTags = (t: LibraryTrack) => t.id.startsWith("local-") || t.ownFile === true;

export function fileKeys(t: LibraryTrack, tags: Pick<ReadTags, "isrc" | "mbid">): StoredKey[] {
  const how: KeyHow = ownTags(t) ? "declared" : "inferred";
  const out: StoredKey[] = [];
  if (tags.isrc) out.push({ kind: "isrc", value: tags.isrc, how, copy: fileKey(t) });
  if (tags.mbid) out.push({ kind: "mbid", value: tags.mbid, how, copy: fileKey(t) });
  return out;
}

export interface PrintDeps {
  identity: Pick<Identity, "heard" | "learned" | "learnedRecording" | "holding" | "keysOf" | "sideOf" | "sideOfCopy" | "namesAnotherRecording" | "videoOfCopy">;
  store?: Pick<IdentityStore, "checkOf" | "checksUnder" | "rejectRecording" | "rejectedRecordings" | "clearRejected">;
  now?(): number;
  settings(): IdentitySettings;
  fileOf(t: LibraryTrack): string | undefined;
  userKey(): string;
  appKey(): string;
  slot(): Promise<void>;
  log(m: string): void;
  printOf?: (file: string) => Promise<Print | "missing" | null>;
  silenceOf?: (file: string, duration: number) => Promise<number>;
  storedPrint(copy: string): Print | undefined;
  mb?(mbid: string): Promise<Recording | null>;
  named?(copy: string, rec: Recording): void;
  owe?(copy: string, mbid: string): void;
  owed?(): Record<string, string>;
  paid?(copy: string): void;
  paired?(videoId: string): Promise<MusicWatchInfo | undefined>;
  noteLookup(copy: string, found: boolean, rules: number): void;
}


const stampOf = (file: string): string | undefined => {
  try { const s = statSync(file); return `${s.size}:${s.mtimeMs}`; } catch { return undefined; }
};

export async function printFile(t: LibraryTrack, d: PrintDeps): Promise<PrintResult> {
  if (d.settings().merge === "off") return "skipped";
  const file = d.fileOf(t), name = t.fileName;
  const before = file && stampOf(file);
  if (!file || !before) return "skipped";
  const taken = await (d.printOf ?? fpPrintOf)(file);
  if (taken === "missing") return "missing";
  if (!taken) return "failed";
  const end = d.silenceOf ? await d.silenceOf(file, taken.duration) : 0;
  const p: Print = end > 0 ? { ...taken, skipEnd: end } : taken;
  if (t.fileName !== name || !t.downloaded || stampOf(file) !== before) {
    d.log(`[identity] ${t.id}: the file changed while it was printed`);
    return "failed";
  }
  if (d.settings().merge === "off") return "skipped";
  const copies = [fileKey(t), ...(ownTags(t) ? [] : [`${t.source || "youtube"}:${t.id}`])];
  for (const copy of copies) d.identity.heard(copy, p);
  if (canLookUp(d)) await lookUp(t, p, d);
  return "done";
}

const canLookUp = (d: PrintDeps) => acoustidAsks(d.userKey(), d.appKey());

export async function lookupFile(t: LibraryTrack, d: PrintDeps): Promise<PrintResult> {
  if (d.settings().merge === "off" || !canLookUp(d)) return "skipped";
  const p = d.storedPrint(fileKey(t));
  if (!p?.compressed) return "skipped";
  return await lookUp(t, p, d) ? "done" : "failed";
}

const lookUp = (t: LibraryTrack, p: Print, d: PrintDeps) => lookupCopy(fileKey(t), p, d);

export async function lookupCopy(copy: string, p: Print, d: PrintDeps): Promise<boolean> {
  if (d.settings().merge === "off" || !canLookUp(d)) return false;
  const own = d.identity.sideOfCopy(copy)?.duration;
  const r = await lookupPrint(p.duration > 0 ? p : { ...p, duration: own ?? 0 }, d.userKey(), d.slot, d.appKey());
  if (!r) return false;
  const learned = await learnAnswer(copy, p, r, d);
  return learned === "done" || learned === "owed";
}

export async function learnAnswer(copy: string, p: Print, r: { acoustid?: string; mbid?: string; score: number }, d: PrintDeps):
    Promise<"done" | "owed" | "unanswered" | "skipped"> {
  if (d.settings().merge === "off") return "skipped";
  let rec: Recording | null = null, owed = false;
  if (r.mbid && d.mb) {
    try { rec = await readRecording(r.mbid, d); }
    catch (e) {
      d.log(`[identity] MusicBrainz ${r.mbid}: ${String((e as Error)?.message ?? e).split("\n")[0]}; ${copy} asks it again later`);
      if (!d.owe) return "unanswered";
      owed = true;
    }
  }
  if (d.settings().merge === "off") return "skipped";
  const now = d.storedPrint(copy);
  if (now?.compressed !== p.compressed || now.duration !== p.duration) {
    d.log(`[identity] ${copy}: the print changed while it was looked up`);
    return owed ? "owed" : "done";
  }
  d.noteLookup(copy, !!r.acoustid, MATCH_RULES);
  const keys: StoredKey[] = [];
  if (r.acoustid) keys.push({ kind: "acoustid", value: r.acoustid, how: "sound", copy });
  if (r.mbid && owed) d.owe!(copy, r.mbid);
  else if (r.mbid) keys.push(...(await recordingKeys(copy, r.mbid, rec, d)));
  if (keys.length) d.identity.learned(copy, keys);
  return owed ? "owed" : "done";
}

export function lookupStale(copy: string, d: PrintDeps): boolean {
  const c = d.store?.checkOf(copy, "acoustid");
  if (!c || (c.rules ?? 0) === MATCH_RULES || !d.storedPrint(copy)?.compressed) return false;
  const song = d.identity.holding(...splitCopy(copy));
  if (!song) return false;
  const keys = d.identity.keysOf(song);
  return keys.some((k) => k.kind === "acoustid") && !keys.some((k) => k.kind === "mbid");
}

export async function lookupStaleStreams(d: PrintDeps): Promise<void> {
  if (!d.store || d.settings().merge === "off" || !canLookUp(d)) return;
  for (const copy of d.store.checksUnder("acoustid", MATCH_RULES)) {
    if (copy.startsWith("downloaded:") || !lookupStale(copy, d)) continue;
    if (d.settings().merge === "off" || !canLookUp(d)) return;
    await lookupCopy(copy, d.storedPrint(copy)!, d);
  }
}

export function recheckRecordings(songId: string, d: PrintDeps): Promise<void> {
  let all = rechecks.get(d);
  if (!all) rechecks.set(d, all = new Map());
  const was = all.get(songId);
  if (was) return was;
  const run = recheck(songId, d).finally(() => all!.delete(songId));
  all.set(songId, run);
  return run;
}

const rechecks = new WeakMap<PrintDeps, Map<string, Promise<void>>>();

async function recheck(songId: string, d: PrintDeps): Promise<void> {
  if (!d.mb || !d.store) return;
  for (const r of d.store.rejectedRecordings(songId)) {
    if (d.settings().merge === "off") return;
    if (!d.storedPrint(r.copy)) { d.store.clearRejected(r.copy); continue; }
    let rec: Recording | null;
    try { rec = await readRecording(r.mbid, d); }
    catch { continue; }
    const keys = await recordingKeys(r.copy, r.mbid, rec, d, r.why);
    if (keys.length) d.identity.learned(r.copy, keys);
  }
}

const readings = new WeakMap<PrintDeps, Map<string, Promise<Recording | null>>>();
const READINGS = 500;
function readRecording(mbid: string, d: PrintDeps): Promise<Recording | null> {
  let all = readings.get(d);
  if (!all) readings.set(d, all = new Map());
  const was = all.get(mbid);
  if (was) return was;
  const p = d.mb!(mbid);
  all.set(mbid, p);
  while (all.size > READINGS) all.delete(all.keys().next().value!);
  p.catch(() => { if (all!.get(mbid) === p) all!.delete(mbid); });
  return p;
}

export async function payRecordings(d: PrintDeps): Promise<void> {
  if (!d.mb || !d.owed || !d.paid) return;
  for (const [copy, mbid] of Object.entries(d.owed())) {
    if (d.settings().merge === "off") return;
    let rec: Recording | null;
    try { rec = await d.mb(mbid); }
    catch { continue; }
    d.paid(copy);
    if (!d.storedPrint(copy)) continue;
    const keys = await recordingKeys(copy, mbid, rec, d);
    if (keys.length) d.identity.learned(copy, keys);
  }
}

const ANOTHER = "another recording";

async function recordingKeys(copy: string, mbid: string, rec: Recording | null, d: PrintDeps, was?: string): Promise<StoredKey[]> {
  const why = await recordingFits(copy, mbid, rec, d, was);
  if (why === ANOTHER) d.store?.clearRejected(copy);
  else if (why) { if (rec && why !== was) d.store?.rejectRecording(copy, mbid, why, d.now?.() ?? Date.now()); }
  else {
    d.store?.clearRejected(copy);
    if (rec) { d.identity.learnedRecording(mbid, rec); d.named?.(copy, rec); }
  }
  if (why) return [];
  return [{ kind: "mbid", value: mbid, how: "sound", copy },
          ...(rec?.keys ?? []).filter((k) => k.kind === "isrc").map((k): StoredKey => ({ kind: "isrc", value: k.value, how: "sound", copy }))];
}

async function wordsOf(copy: string, song: string, d: PrintDeps): Promise<MatchSide[]> {
  const ask = d.paired, video = ask ? d.identity.videoOfCopy(copy) : undefined;
  const paired = video && ask ? await ask(video).catch((e) => {
    d.log(`[identity] YouTube Music ${video}: ${String((e as Error)?.message ?? e).split("\n")[0]}; ${copy} is read by its own words`);
    return undefined;
  }) : undefined;
  const own = d.identity.sideOfCopy(copy) ?? d.identity.sideOf(song);
  if (!paired) return [own];
  const track: MatchSide = { title: paired.title, artists: paired.artists ?? (paired.artist ? [paired.artist] : []),
                             ...(paired.duration !== undefined ? { duration: paired.duration } : {}), keys: [] };
  return [track, own];
}

async function recordingFits(copy: string, mbid: string, rec: Recording | null, d: PrintDeps, was?: string): Promise<string> {
  const song = d.identity.holding(...splitCopy(copy));
  if (!song) return "no song";
  const keys = d.identity.keysOf(song);
  const held = keys.find((k) => k.kind === "mbid" && trustedHow(k.how) && k.value !== mbid);
  if (held && d.identity.namesAnotherRecording(song, mbid)) {
    if (was !== ANOTHER) d.log(`[identity] mbid ${mbid} from ${copy}: the song's mbid ${held.value} names another recording`);
    return ANOTHER;
  }
  if (!d.mb) return "";
  if (!rec) return "no recording";
  const video = d.identity.videoOfCopy(copy);
  if (video && rec.videos?.includes(video)) {
    d.log(`[identity] mbid ${mbid} from ${copy} is ${song}'s recording by its link to the video: ${rec.title}`);
    return "";
  }
  const mine =(await wordsOf(copy, song, d)).map((side) => normalizeSide({ ...side, keys: [] }));
  const why = recordingVerdict(mine, rec, keys);
  if (why) { if (why !== was) d.log(`[identity] mbid ${mbid} from ${copy}: ${why}`); return why; }
  d.log(`[identity] mbid ${mbid} from ${copy} is ${song}'s recording: ${rec.title}`);
  return "";
}

function recordingVerdict(mine: Normalized[], rec: Recording, keys: StoredKey[]): string {
  const names = recordingNames(rec);
  const own = mine[0];
  const loneCover = own.versions.join(",") === "cover" && !names.some((n) => n.versions.length);
  const lead = [rec.artists?.[0], ...(rec.artistAliases?.[0] ?? [])].filter((x): x is string => typeof x === "string" && !!x.trim());
  const performer = lead.some((x) => [own.artists[0], ...(own.uploader ?? [])].some((y) => !!y && y.toLowerCase() === x.trim().toLowerCase()));
  if (loneCover ? !performer : !mine.some((m) => names.some((n) => sameVersions(m, n))))
    return `version differs (${(own.versions.length ? own.versions : names[0].versions).join(", ")})`;
  const known = new Set(keys.filter((k) => k.kind === "isrc" && trustedHow(k.how)).map((k) => k.value));
  const isrcs = (rec.keys ?? []).filter((k) => k.kind === "isrc").map((k) => k.value);
  if (known.size && isrcs.length && !isrcs.some((v) => known.has(v))) return "a known copy's ISRCs differ";
  return "";
}

function recordingNames(rec: Recording): Normalized[] {
  const titled = (title: string) => normalizeSide({ ...rec, title: rec.disambiguation ? `${title} (${rec.disambiguation})` : title, keys: [] });
  return [titled(rec.title), ...rec.aliases.map((a) => titled(a.name))];
}

const SEGMENT = /(?:\s+|[。！？])[-–—]\s+|\s+[/／]\s+|(?<=[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}])[/／]|『|』|「|」|[()[\]（）［］]/u;
const MAX_SEGMENTS = 8;

export function readingsOf(side: MatchSide): MatchSide[] {
  const base: MatchSide = { ...side, keys: [], videoType: undefined };
  const out: MatchSide[] = [base];
  if (typeof side.title !== "string") return out;
  const versions = normalizeSide(base).versions.join(",");
  for (const part of side.title.split(SEGMENT)) {
    const title = part.trim();
    if (!title || title === side.title || out.some((x) => x.title === title)) continue;
    if (versions && normalizeSide({ ...base, title }).versions.join(",") !== versions) continue;
    out.push({ ...base, title });
    if (out.length > MAX_SEGMENTS) break;
  }
  return out;
}

const splitCopy = (key: string): [string, string] => {
  const at = key.indexOf(":");
  return at < 0 ? [key, ""] : [key.slice(0, at), key.slice(at + 1)];
};

export interface IdentifyDeps {
  identify(sourceId: string, song: SongDescription): Promise<Identified | null>;
  identity: Pick<Identity, "sideOf" | "learned">;
  store: Pick<IdentityStore, "tracksOfSong" | "copiesOfSong">;
  settings(): IdentitySettings;
  claim?(copyKey: string, origin: string, fields: { title?: string; artist?: string; album?: string }): void;
  page?(copyKey: string, origin: string, url: string): void;
}

const trackCopy = (t: LibraryTrack): CopyRef => {
  const source = t.source || "youtube";
  return { source, id: t.id, ...(t.pageUrl ? { pageUrl: t.pageUrl } : {}), media: source === "youtube" ? "both" : "sound" };
};

function describedCopy(songId: string, sourceId: string, s: IdentifyDeps["store"]): CopyRef | undefined {
  const tracks = [...s.tracksOfSong(songId)].sort((a, b) => a.addedAt - b.addedAt);
  const rows = s.copiesOfSong(songId).filter((c) => c.state === "merged");
  const mine = tracks.find((t) => (t.source || "youtube") === sourceId);
  if (mine) return trackCopy(mine);
  const row = rows.find((c) => c.source === sourceId) ?? (tracks.length ? undefined : rows[0]);
  if (row) return { source: row.source, id: row.id, ...(row.data.pageUrl ? { pageUrl: row.data.pageUrl } : {}), media: "sound" };
  return tracks[0] && trackCopy(tracks[0]);
}

export async function identifyWith(sourceId: string, songId: string, d: IdentifyDeps,
                                   as?: { title: string; artists: string[] }): Promise<{ title?: string; artists?: string[] } | null> {
  if (d.settings().merge === "off") return null;
  const side = d.identity.sideOf(songId);
  const copy = describedCopy(songId, sourceId, d.store);
  if (!side.title || !copy) return null;
  const song: SongDescription = {
    title: as?.title ?? side.title, artists: as?.artists ?? side.artists ?? [],
    ...(side.duration !== undefined ? { duration: side.duration } : {}),
    keys: (side.keys ?? []).map(({ kind, value }) => ({ kind, value })), copy,
  };
  const answer = await d.identify(sourceId, song);
  if (!answer) return null;
  const words = { ...(answer.title ? { title: answer.title } : {}), ...(answer.artists?.length ? { artists: answer.artists.filter(Boolean) } : {}) };
  const copyKey = `${copy.source}:${copy.id}`;
  const artist = answer.credit ?? answer.artists?.filter(Boolean).join(", ");
  if (answer.title || artist || answer.album)
    d.claim?.(copyKey, sourceId, { ...(answer.title ? { title: answer.title } : {}), ...(artist ? { artist } : {}),
                                   ...(answer.album ? { album: answer.album } : {}) });
  if (answer.url) d.page?.(copyKey, sourceId, answer.url);
  if (!answer.keys.length) return words;
  const how: KeyHow = copy.source === sourceId ? "declared" : "inferred";
  d.identity.learned(copyKey, answer.keys.map((k) => ({ ...k, how, copy: copyKey })));
  return words;
}

export function taggedIsrc(t: LibraryTrack, isrc: string,
                           d: { identity: Pick<Identity, "holding" | "keysOf" | "learned">; checks: Pick<IdentityStore, "noteCheck">;
                                now(): number }): void {
  const source = t.source || "youtube", copy = `${source}:${t.id}`, song = d.identity.holding(source, t.id);
  if (!song || d.identity.keysOf(song).some((k) => k.kind === "isrc")) return;
  const now = d.identity.learned(copy, [{ kind: "isrc", value: isrc, how: "deezer", copy }]);
  if (now && d.identity.keysOf(now).some((k) => k.kind === "isrc" && k.value === isrc))
    d.checks.noteCheck(copy, DEEZER, true, d.now(), MATCH_RULES);
}
