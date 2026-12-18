import type { Considered, Found, MatchCall } from "./identity";
import { compareSongs, normalizeSide, sameVersions, searchText, wordsAgree, type MatchSide, type Normalized } from "./match";
import { judge } from "./judge";
import { trustedHow, type LinkData, type StoredKey, type StoredLink } from "./model";
import { videoOrder, type CopyTrack } from "./copies";
import type { MusicWatchInfo } from "../innertube";
import type { IdentitySettings, VideoSettings } from "../settings";
import type { VideoRow } from "./youtube-match";

const MATCH_MS = 10_000;
const FIND_MS = 30_000;
const AGAIN_MS = 30 * 24 * 3600 * 1000;

export interface FindSong { songId: string; side: MatchSide; youtube?: string; linked: string[] }
export interface VideoMatcher { source: string; match(side: MatchSide, o: { picture: true; signal?: AbortSignal; request?(): void }): Promise<Found[]> }
export interface FindDeps {
  song(track: CopyTrack): FindSong | undefined;
  matchers(): VideoMatcher[];
  counterpart(videoId: string): Promise<MusicWatchInfo | undefined>;
  stored?(videoId: string): MusicWatchInfo | undefined;
  searchPair?(videoId: string, query: string, pick: (rows: VideoRow[]) => VideoRow | undefined): Promise<MusicWatchInfo | undefined>;
  consider(found: Found): Promise<Considered>;
  link(l: StoredLink): void;
  settings(): IdentitySettings & VideoSettings;
  searched(songId: string): number | undefined;
  markSearched(songId: string, at: number): void;
  now(): number;
  paused?(source: string): boolean;
  log(line: string): void;
}
export type FindResult = "copy" | "link" | "none";

const isrcs = (keys: StoredKey[]) => new Set(keys.filter((k) => k.kind === "isrc" && trustedHow(k.how)).map((k) => k.value));

export function linkVerdict(song: Normalized, video: Normalized, keys: StoredKey[], merge: IdentitySettings["merge"],
                            o: { counterpart?: boolean } = {}): { link: boolean; how: LinkData["how"]; why: string } {
  if (merge === "off") return { link: false, how: "likely", why: "merge off" };
  if (o.counterpart) return { link: true, how: "counterpart", why: "counterpart" };
  const mine = isrcs([...keys, ...song.keys]);
  const set = (v: string[]) => [...new Set(v)].sort().join(",");
  const versions = set(song.versions) === set(video.versions);
  if (versions && [...isrcs(video.keys)].some((v) => mine.has(v))) return { link: true, how: "isrc", why: "isrc" };
  if (merge !== "likely") return { link: false, how: "likely", why: "no shared isrc" };
  const v = judge({ ...song, omv: false, duration: undefined }, { ...video, omv: false, duration: undefined }).verdict;
  return { link: v.level !== "none" || v.why === "length unknown", how: "likely", why: v.why };
}

function within<T>(p: Promise<T>, ms: number, over: AbortSignal): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined, onAbort = () => {};
  const out = Promise.race([
    p.catch(() => undefined),
    new Promise<undefined>((ok) => { timer = setTimeout(() => ok(undefined), ms); onAbort = () => ok(undefined); over.addEventListener("abort", onAbort); }),
  ]);
  return out.finally(() => { clearTimeout(timer); over.removeEventListener("abort", onAbort); });
}

const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0];

const finding = new Map<string, Promise<FindResult>>();

const officialOf = (info: MusicWatchInfo | undefined) =>
  info?.type === "ATV" && info.counterpart?.type === "OMV" ? info.counterpart : undefined;

function linkTo(song: FindSong, source: string, id: string, how: LinkData["how"], side: MatchSide, deps: FindDeps): void {
  deps.link({ songId: song.songId, source, id, map: [],
              data: { how, state: "linked", at: deps.now(), ...(side.title ? { title: side.title } : {}),
                      ...(side.duration && side.duration > 0 ? { duration: side.duration } : {}) } });
  deps.log(`[video] ${song.songId}: linked ${source}:${id} (${how})`);
}

function linkCounterpart(song: FindSong, info: MusicWatchInfo | undefined, s: IdentitySettings, deps: FindDeps): boolean {
  const cp = officialOf(info);
  if (!cp || song.linked.includes(`youtube:${cp.videoId}`)) return false;
  const side: MatchSide = { title: cp.title, artists: cp.artists ?? (cp.artist ? [cp.artist] : []), videoType: "omv", keys: [] };
  const v = linkVerdict(normalizeSide(song.side), normalizeSide(side), song.side.keys, s.merge, { counterpart: true });
  if (v.link) linkTo(song, "youtube", cp.videoId, v.how, side, deps);
  return v.link;
}

const titleParts = (t: string) => t.split(/\s+[-–—/|]\s+|[「」『』]/).map((x) => x.trim()).filter(Boolean);

function officialRow(song: FindSong, rows: VideoRow[]): VideoRow | undefined {
  const me = normalizeSide(song.side);
  return rows.find((r) => {
    if (r.videoType !== "OMV" || !r.id || song.linked.includes(`youtube:${r.id}`)) return false;
    const artists = r.artists?.length ? r.artists : r.channel ? [r.channel] : [];
    const them = normalizeSide({ title: r.title, artists, keys: [] });
    if (!sameVersions(me, them)) return false;
    const parts = titleParts(r.title);
    return [r.title, ...(parts.length > 1 ? parts : [])].some((title) => wordsAgree(me, normalizeSide({ title, artists, keys: [] })));
  });
}

export async function pairVideo(track: CopyTrack, deps: FindDeps, ask: boolean, by: "next" | "search" = "next"): Promise<boolean> {
  const s = deps.settings();
  if (s.merge === "off") return false;
  const song = deps.song(track);
  if (!song?.youtube) return false;
  if (linkCounterpart(song, deps.stored?.(song.youtube), s, deps)) return true;
  if (!ask || deps.paused?.("youtube")) return false;
  const info = await deps.counterpart(song.youtube).catch(() => undefined);
  if (linkCounterpart(song, info, s, deps)) return true;
  if (by !== "search" || info?.type !== "ATV" || !deps.searchPair) return false;
  const query = searchText(song.side);
  if (!query) return false;
  const found = await deps.searchPair(song.youtube, query, (rows) => officialRow(song, rows)).catch(() => undefined);
  return linkCounterpart(song, found, s, deps);
}

export function findVideo(track: CopyTrack, deps: FindDeps): Promise<FindResult> {
  const s = deps.settings();
  if (s.merge === "off") return Promise.resolve("none");
  const song = deps.song(track);
  if (!song) return Promise.resolve("none");
  const running = finding.get(song.songId);
  if (running) return running;
  if (song.youtube && linkCounterpart(song, deps.stored?.(song.youtube), s, deps)) {
    deps.markSearched(song.songId, deps.now());
    return Promise.resolve("link");
  }
  const last = deps.searched(song.songId), now = deps.now();
  if (last !== undefined && now - last < AGAIN_MS) return Promise.resolve("none");
  const over = new AbortController();
  const timer = setTimeout(() => over.abort(), FIND_MS);
  const run = search(song, s, deps, over.signal).then(({ result, answered }) => {
    if (result !== "none" || answered) deps.markSearched(song.songId, now);
    return result;
  }).finally(() => { clearTimeout(timer); over.abort(); finding.delete(song.songId); });
  finding.set(song.songId, run);
  return run;
}

async function search(song: FindSong, s: IdentitySettings & VideoSettings, deps: FindDeps,
                      over: AbortSignal): Promise<{ result: FindResult; answered: boolean }> {
  const me = normalizeSide(song.side), keys = song.side.keys, linked = new Set(song.linked);
  const link = (source: string, id: string, how: LinkData["how"], side: MatchSide) => linkTo(song, source, id, how, side, deps);

  if (song.youtube && !deps.paused?.("youtube")) {
    const info = await within(deps.counterpart(song.youtube), MATCH_MS, over);
    if (linkCounterpart(song, info, s, deps)) return { result: "link", answered: true };
  }

  const matchers = deps.matchers(), order = videoOrder(s.videoOrder, matchers.map((m) => m.source));
  const at = (source: string) => { const i = order.indexOf(source); return i < 0 ? order.length : i; };
  let considered = false, answered = false;
  for (const m of [...matchers].sort((a, b) => at(a.source) - at(b.source))) {
    if (over.aborted) { deps.log(`[video] ${song.songId}: the find ran out of time before ${m.source}`); break; }
    let failed = "";
    const rows = await within(m.match(song.side, { picture: true, signal: over }).catch((e) => { failed = firstLine(e); return undefined; }),
                              MATCH_MS, over);
    if (!Array.isArray(rows)) { deps.log(`[video] ${song.songId}: ${m.source} ${failed ? `failed: ${failed}` : "gave no answer"}`); continue; }
    answered = true;
    const fresh = rows.filter((f) => !linked.has(`${f.source}:${f.copy.id}`));
    for (const f of fresh.filter((x) => x.side.videoType === "omv")) {
      const v = linkVerdict(me, normalizeSide(f.side), keys, s.merge);
      if (v.link) { link(f.source, f.copy.id, v.how, f.side); return { result: "link", answered }; }
      deps.log(`[video] ${song.songId}: ${f.source}:${f.copy.id} refused: ${v.why}`);
    }
    for (const f of fresh.filter((x) => x.side.videoType === undefined)) {
      if (considered || compareSongs(me, normalizeSide(f.side)).level === "none") continue;
      considered = true;
      const key = `${f.source}:${f.copy.id}`;
      const r = await deps.consider(f).catch((e) => { deps.log(`[video] ${song.songId}: ${key}: ${firstLine(e)}`); return undefined; });
      if (r?.result === "merged") { deps.log(`[video] ${song.songId}: ${key} joined as a copy`); return { result: "copy", answered }; }
    }
  }
  return { result: "none", answered };
}

export function pictureMatchers(o: {
  sources: Array<{ id: string; pluginId: string; roles: string[]; video?: boolean }>;
  youtube: VideoMatcher; plugin(sourceId: string): VideoMatcher;
  gate(source: string, ask: (call: MatchCall) => Promise<Found[]>): Promise<Found[]>;
}): VideoMatcher[] {
  const plugins = o.sources.filter((x) => x.roles.includes("matcher") && x.video === true).map((x) => o.plugin(x.id));
  return [o.youtube, ...plugins].map((m) => ({
    source: m.source,
    match: (side, p) => o.gate(m.source, (call) => {
      const signals = [p.signal, call.signal].filter((x): x is AbortSignal => !!x);
      return m.match(side, { picture: true, ...(signals.length ? { signal: AbortSignal.any(signals) } : {}),
                             ...(call.request ? { request: call.request } : {}) });
    }),
  }));
}
