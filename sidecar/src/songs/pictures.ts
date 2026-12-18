import { basename } from "path";
import { pathToFileURL } from "url";
import { copiesOf, copyAddress, ownTrack, streamKey, streamTimeline, videoOrder, type CopyLibrary, type CopyTrack } from "./copies";
import type { LinkData, Segment, StoredLink } from "./model";
import { copyMap, coverage, headToStart, inSoundTime, isBuilt, leadFromWindow, MAPPER, normalizeMap, oneSegmentOffsetMs, tailShifted,
         toRecording } from "./syncmap";
import type { LibraryTrack } from "../library";
import type { VideoSettings } from "../settings";

export type PictureKind = "copy" | "file" | "link";
export interface Picture {
  key: string; kind: PictureKind; source: string; id: string; name: string; height?: number;
  recording: "same" | "other"; link?: StoredLink; trackId?: string; ownSounds?: string[];
  retry?: true;
  artwork?: true;
  overArt?: true;
}

export type VideoType = "atv" | "omv" | "ugc";

export type PictureLibrary = CopyLibrary & {
  videoLinks(songId: string): StoredLink[];
  videoFileOf(t: LibraryTrack): string | null;
  isStill(key: string): boolean;
  videoSources(): string[];
  videoTypeOf?(key: string): VideoType | undefined;
};

const DOWNLOADED = "downloaded";
const YOUTUBE = "youtube";
const FILE = "file";

const stillOf = (key: string | undefined, t: LibraryTrack | undefined, lib: PictureLibrary) =>
  !!t?.videoStill || (!!key && lib.isStill(key));

const soundsOf = (t: LibraryTrack): string[] => [`${DOWNLOADED}:${t.id}`, ...[streamKey(t)].filter((k): k is string => !!k)];

function retriesOver(l: StoredLink, sound: string, lib: PictureLibrary, long: VideoSettings["videoLong"]): boolean {
  if (l.data.state === "linked") return false;
  if (l.data.state === "tooLong" && long === "map") return true;
  if ((l.data.mapper ?? 0) < MAPPER) return true;
  const tried = l.data.triedOver ?? [];
  return !siblingsOf(sound, lib).some((k) => tried.includes(k));
}

export function picturesOf(track: CopyTrack, lib: PictureLibrary, sound?: string, long: VideoSettings["videoLong"] = "skip"): Picture[] {
  const songId = lib.songOf(track), videoSources = lib.videoSources();
  const own = lib.track(track.id);
  const tracks = [...(own ? [own] : []), ...(lib.mergeOn() ? lib.tracksOfSong(songId).filter((t) => t.id !== track.id) : [])];
  const rows = lib.matchedCopies(songId);
  const artwork = (key: string | undefined) => !!key && key.startsWith(`${YOUTUBE}:`)
    && (rows.find((r) => `${r.source}:${r.id}` === key)?.data.videoType ?? lib.videoTypeOf?.(key)) === "atv";
  const art = (key: string | undefined) => artwork(key) ? { artwork: true as const } : {};
  const copies = copiesOf(track, lib);
  const overArt = copies.some((c) => c.kind === "stream" && artwork(c.key)) ? { overArt: true as const } : {};
  const out: Picture[] = [];
  for (const c of copies) {
    const t = c.kind === "stream" ? ownTrack(c, lib) : undefined;
    if (c.kind !== "stream" || !(c.source === YOUTUBE ? !stillOf(c.key, t, lib) : videoSources.includes(c.source))) continue;
    const name = t?.title ?? rows.find((r) => `${r.source}:${r.id}` === c.key)?.data.title ?? "";
    const height = c.source === YOUTUBE ? undefined : c.quality?.height;
    out.push({ key: c.key, kind: "copy", source: c.source, id: c.id, name, recording: "same",
               ...(height ? { height } : {}), ...(t ? { trackId: t.id, ownSounds: soundsOf(t) } : {}), ...art(c.key) });
  }
  for (const t of tracks) {
    if (!lib.videoFileOf(t) || stillOf(streamKey(t), t, lib)) continue;
    const height = t.videoQuality?.height;
    out.push({ key: `${DOWNLOADED}:${t.id}`, kind: "file", source: DOWNLOADED, id: t.id, name: t.title, recording: "same",
               ...(height ? { height } : {}), trackId: t.id, ownSounds: soundsOf(t), ...art(t.fileFrom ?? streamKey(t)) });
  }
  const links = lib.videoLinks(songId).filter((l) => l.data.state === "linked" || (!!sound && retriesOver(l, sound, lib, long)));
  const again = (l: StoredLink) => l.data.state !== "linked" ? { retry: true as const } : {};
  for (const l of links.filter((l) => l.source === FILE)) {
    const t = tracks.find((x) => x.localVideo === l.id);
    const height = l.data.height ?? t?.localVideoQuality?.height;
    out.push({ key: `${FILE}:${l.id}`, kind: "file", source: FILE, id: l.id, name: l.data.title ?? basename(l.id),
               recording: "other", link: l, ...(height ? { height } : {}), ...(t ? { trackId: t.id, ownSounds: soundsOf(t) } : {}),
               ...again(l) });
  }
  const copyKeys = new Set(copies.map((c) => c.key));
  for (const l of links.filter((l) => l.source !== FILE && !copyKeys.has(`${l.source}:${l.id}`)))
    out.push({ key: `link:${l.source}:${l.id}`, kind: "link", source: l.source, id: l.id, name: l.data.title ?? "",
               recording: "other", link: l, ...again(l), ...overArt });
  const seen = new Set<string>();
  return out.filter((p) => !seen.has(p.key) && !!seen.add(p.key));
}

const ownOf = (p: Picture, sound: string) => p.key === sound || !!p.ownSounds?.includes(sound) || (p.source === FILE && !p.trackId);
const replaced = (p: Picture, s: VideoSettings) => !!p.artwork && s.videoArtwork === "replace";
const kept = (p: Picture, s: VideoSettings) => !!p.overArt && s.videoArtwork === "keep";

export function picturesAllowed(soundCopy: string, pictures: Picture[], s: VideoSettings, chosen: Array<string | undefined> = []): Picture[] {
  const shown = pictures.filter((p) => !kept(p, s) || chosen.includes(p.key));
  const own = shown.filter((p) => ownOf(p, soundCopy));
  if (!own.some((p) => !replaced(p, s))) return shown;
  return shown.filter((p) => own.includes(p) || chosen.includes(p.key));
}

function toFront(pictures: Picture[], key?: string): Picture[] {
  const i = key ? pictures.findIndex((p) => p.key === key) : -1;
  return i < 0 ? pictures : [pictures[i], ...pictures.slice(0, i), ...pictures.slice(i + 1)];
}

const byHeight = (ha: number | undefined, hb: number | undefined) =>
  ha === hb ? 0 : ha === undefined ? 1 : hb === undefined ? -1 : hb - ha;

export function rankPictures(pictures: Picture[], s: VideoSettings, sources: string[],
                             o: { kept?: string; pick?: string; cap?: number; sound?: string }): Picture[] {
  const order = videoOrder(s.videoOrder, sources);
  const linkedFile = (p: Picture) => p.source === FILE;
  const at = (p: Picture) => { const i = order.indexOf(linkedFile(p) ? DOWNLOADED : p.source); return i < 0 ? order.length : i; };
  const tier = (p: Picture) => replaced(p, s) || kept(p, s) ? 2 : p.recording === "same" || linkedFile(p) ? 0 : 1;
  const byOrder = (a: Picture, b: Picture) => at(a) - at(b) || Number(linkedFile(b)) - Number(linkedFile(a));
  const downloaded = Math.max(0, ...pictures.filter((p) => p.source === DOWNLOADED).map((p) => p.height ?? 0)) || undefined;
  const height = (p: Picture) => {
    if (p.source === YOUTUBE) return o.cap;
    if (!linkedFile(p) || downloaded === undefined) return p.height;
    return Math.max(p.height ?? 0, downloaded);
  };
  if (s.videoRanking === "auto" && o.cap === undefined && pictures.some((p) => p.source === YOUTUBE))
    console.error("[video] Auto quality ranks with no Video quality cap: YouTube heights are unknown");
  const own = !!o.sound && pictures.some((p) => ownOf(p, o.sound!) && !replaced(p, s));
  const capped = (p: Picture) => { const h = height(p); return h !== undefined && o.cap !== undefined ? Math.min(h, o.cap) : h; };
  const ranked = [...pictures].sort((a, b) => tier(a) - tier(b)
    || (own ? Number(linkedFile(b)) - Number(linkedFile(a)) || byHeight(capped(a), capped(b))
        : s.videoRanking === "auto" ? byHeight(height(a), height(b)) : 0)
    || byOrder(a, b));
  return toFront(toFront(ranked, o.kept), o.pick);
}

export class StillMemo {
  private keys = new Set<string>();
  constructor(private readonly max = 500) {}
  has(key: string): boolean { return this.keys.has(key); }
  add(key: string): void {
    this.keys.delete(key);
    this.keys.add(key);
    if (this.keys.size > this.max) this.keys.delete(this.keys.values().next().value!);
  }
}

export class VideoTypes {
  private types = new Map<string, VideoType>();
  constructor(private readonly max = 500) {}
  get(key: string): VideoType | undefined { return this.types.get(key); }
  set(key: string, type: VideoType): void {
    this.types.delete(key);
    this.types.set(key, type);
    if (this.types.size > this.max) this.types.delete(this.types.keys().next().value!);
  }
}

export interface PictureDeps {
  lib: PictureLibrary;
  store: {
    songData(songId: string): Record<string, unknown>;
    setSongData(songId: string, data: Record<string, unknown>): void;
    videoLinks(songId: string): StoredLink[];
    putVideoLink(l: StoredLink): void;
    setVideoMap(songId: string, source: string, id: string, map: Segment[]): void;
    dropVideoLink(songId: string, source: string, id: string): void;
    leads(songId: string): Map<string, { lead: number; how: string }>;
    putLead(songId: string, copy: string, lead: number, how: string): void;
  };
  still: StillMemo;
  types?: VideoTypes;
  pair?(track: CopyTrack, ask: boolean): Promise<boolean>;
  videoType?(id: string): Promise<VideoType | undefined>;
  settings(): VideoSettings;
  alignment?(from: string, to: string): number | undefined;
  youtubeVideo(id: string, maxHeight: number, codecs: string[]): Promise<{ ok: boolean; url?: string; still?: boolean; error?: unknown }>;
  plugin(source: string, id: string, o: { for: "picture"; incoming?: true }): Promise<{ url?: unknown }>;
  sound(key: string): Promise<string | undefined>;
  listen?(key: string): Promise<string | undefined>;
  fileExists(path: string): boolean;
  markStill(trackId: string): void;
  setVideoOffset(trackId: string, ms: number): void;
  unlinkFile(trackId: string): void;
  offline?(): boolean;
  changed(songId: string): void;
  find?(track: CopyTrack): Promise<"copy" | "link" | "none">;
  now(): number;
  log(line: string): void;
}

export interface PictureRequest { sound: string; pick?: string; incoming?: boolean; maxHeight: number; codecs: string[] }

type Measure = { what: "map" | "lead"; audio: string; against: string; map?: Segment[]; maxVideo?: number };
export type PictureAnswer = { ok: false }
  | { ok: true; key: string; kind: PictureKind; source: string; name: string; url: string; map?: Segment[]; measure?: Measure;
      delay?: number; extras?: string };

const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0];

const trackKey = (t: LibraryTrack) => streamKey(t) ?? `${DOWNLOADED}:${t.id}`;

function siblingsOf(key: string, lib: PictureLibrary): string[] {
  const i = key.indexOf(":"), source = key.slice(0, i), t = lib.track(key.slice(i + 1));
  if (!t) return [key];
  const own = streamTimeline(t);
  if (own.includes(key)) return own;
  return source === DOWNLOADED && t.fileFrom ? [key, t.fileFrom] : [key];
}

function leadKeyOf(p: Picture, lib: PictureLibrary): string {
  const t = p.source === DOWNLOADED ? lib.track(p.id) : undefined;
  return t ? trackKey(t) : p.key;
}

const fileTrackOf = (l: StoredLink, lib: PictureLibrary) =>
  l.source === FILE ? lib.tracksOfSong(l.songId).find((x) => x.localVideo === l.id) : undefined;

class Leads {
  readonly stored: Map<string, { lead: number; how: string }>;
  ref: string | undefined;
  constructor(private readonly songId: string, private readonly deps: PictureDeps) {
    this.stored = deps.store.leads(songId);
    const ref = deps.store.songData(songId).leadRef;
    this.ref = typeof ref === "string" && ref ? ref : undefined;
  }

  known(key: string): number | undefined {
    for (const k of [key, ...siblingsOf(key, this.deps.lib)]) { const l = this.stored.get(k); if (l) return l.lead; }
    return undefined;
  }

  put(key: string, lead: number, how: string): void {
    const first = !this.ref;
    this.deps.store.putLead(this.songId, key, lead, how);
    this.stored.set(key, { lead, how });
    if (!first) return;
    this.ref = key;
    for (const l of this.deps.store.videoLinks(this.songId)) {
      const t = fileTrackOf(l, this.deps.lib);
      if (!t || l.data.reanchor !== undefined || siblingsOf(trackKey(t), this.deps.lib).includes(key)) continue;
      this.deps.store.putVideoLink({ ...l, data: { ...l.data, reanchor: trackKey(t) } });
    }
  }

  of(key: string): number | undefined {
    const known = this.known(key);
    if (known !== undefined || !this.deps.alignment) return known;
    for (const [k, { lead }] of this.stored) {
      const a = this.deps.alignment(k, key);
      if (a === undefined) continue;
      this.put(key, lead + a, "print");
      return lead + a;
    }
    return undefined;
  }

  pair(a: string, b: string): [number | undefined, number | undefined] {
    let la = this.of(a), lb = this.of(b);
    if (la === undefined && lb === undefined && !this.ref && this.deps.alignment) {
      const x = this.deps.alignment(a, b);
      if (x !== undefined) { this.put(a, la = 0, "print"); this.put(b, lb = x, "print"); }
    }
    return [la, lb];
  }
}

const NETWORK = (p: Picture) => p.kind !== "file";
const linkKey = (l: StoredLink) => l.source === FILE ? `${FILE}:${l.id}` : `link:${l.source}:${l.id}`;
const fileUrl = (path: string) => pathToFileURL(path).href;

function baseOf(l: StoredLink, leads: Leads, lib: PictureLibrary): { lead?: number; copies: string[] } {
  if (l.data.reanchor !== undefined)
    return l.data.reanchor ? { lead: leads.of(l.data.reanchor), copies: siblingsOf(l.data.reanchor, lib) } : { copies: [] };
  if (leads.ref) return { lead: 0, copies: [] };
  const t = fileTrackOf(l, lib);
  return { copies: t ? siblingsOf(trackKey(t), lib) : [] };
}

type Measuring = Omit<Measure, "audio"> & { audio: () => Promise<string | undefined>; fallback?: Measuring };
type Timing = { map: Segment[]; measure?: Measuring } | { measure: Measuring };

function settle(l: StoredLink, baseLead: number, deps: PictureDeps): void {
  if (l.data.reanchor === undefined) return;
  const { reanchor: _, ...data } = l.data;
  deps.store.putVideoLink({ ...l, map: toRecording(l.map, baseLead), data: tailShifted(data, -baseLead) });
}

function timingOf(p: Picture, sound: string, leads: Leads, deps: PictureDeps, url: string): Timing {
  const audioOf = (): Promise<string | undefined> => p.kind === "file" ? Promise.resolve(url)
    : deps.sound(p.kind === "link" ? `${p.source}:${p.id}` : p.key);
  if (p.recording === "same") {
    const pk = leadKeyOf(p, deps.lib);
    if (siblingsOf(sound, deps.lib).includes(pk)) return { map: copyMap(0, 0) };
    const [ls, lp] = leads.pair(sound, pk);
    if (ls !== undefined && lp !== undefined) return { map: copyMap(ls, lp) };
    if (ls === undefined && lp === undefined && leads.ref)
      return { measure: { what: "lead", against: leads.ref, audio: () => deps.sound(leads.ref!) } };
    return { measure: { what: "lead", against: pk, audio: audioOf } };
  }
  const l = p.link!;
  const mapping: Measuring = { what: "map", against: p.key, audio: audioOf, maxVideo: deps.settings().videoLong === "map" ? 0 : MAX_VIDEO };
  if (!l.map.length || p.retry) return { measure: mapping };
  const stale = (l.data.mapper ?? 0) < MAPPER && isBuilt(l.map);
  const played = (map: Segment[]): Timing => stale ? { map: headToStart(map), measure: mapping } : { map };
  const base = baseOf(l, leads, deps.lib);
  if (base.copies.includes(sound)) return played(l.map);
  const ls = leads.of(sound);
  if (base.lead !== undefined && ls !== undefined) {
    settle(l, base.lead, deps);
    return played(inSoundTime(l.map, ls - base.lead));
  }
  if (base.lead === undefined && ls === undefined && leads.ref)
    return { measure: { what: "lead", against: leads.ref, audio: () => deps.sound(leads.ref!) } };
  const video: Measuring = { what: "lead", against: p.key, map: l.map, audio: audioOf };
  if (base.lead !== undefined && leads.ref && leads.ref !== sound)
    return { measure: { what: "lead", against: leads.ref, audio: () => deps.sound(leads.ref!), fallback: video } };
  return { measure: video };
}

async function urlOf(p: Picture, req: PictureRequest, deps: PictureDeps): Promise<string> {
  if (p.kind === "file") {
    const t = p.source === DOWNLOADED ? deps.lib.track(p.id) : undefined;
    const path = t ? deps.lib.videoFileOf(t) : p.id;
    if (!path || (!t && !deps.fileExists(path))) throw new Error("the file is gone");
    return fileUrl(path);
  }
  if (p.source === YOUTUBE) {
    const r = await deps.youtubeVideo(p.id, req.maxHeight, req.codecs);
    if (!r.ok || typeof r.url !== "string") throw new Error(String(r.error ?? "no video"));
    if (r.still) {
      if (p.trackId && p.kind === "copy") deps.markStill(p.trackId); else deps.still.add(p.key);
      throw new Error("a still picture");
    }
    return r.url;
  }
  const r = await deps.plugin(p.source, p.id, { for: "picture", ...(req.incoming ? { incoming: true } : {}) });
  if (typeof r?.url !== "string") throw new Error("no url");
  return r.url;
}

function delayOf(p: Picture, songId: string, deps: PictureDeps): number {
  if (p.kind === "file" && p.source === FILE && p.trackId) return 0;
  const v = p.link ? p.link.data.delay : (deps.store.songData(songId).pictureDelays as Record<string, unknown> | undefined)?.[p.key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

const delayed = (map: Segment[], ms: number): Segment[] => ms ? map.map((s) => ({ ...s, videoAt: s.videoAt + ms / 1000 })) : map;

const keptOf = (songId: string, deps: PictureDeps) => {
  const k = deps.store.songData(songId).pictureFrom;
  return typeof k === "string" && k ? k : undefined;
};

const FIND_WAIT_MS = 3000;
const PAIR_WAIT_MS = 2000;

export async function pictureFor(track: CopyTrack, req: PictureRequest, deps: PictureDeps): Promise<PictureAnswer> {
  const s = deps.settings();
  if (deps.pair && deps.offline?.() !== true) {
    const paired = deps.pair(track, !req.incoming && s.videoArtwork === "replace").catch(() => false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([paired, new Promise<undefined>((ok) => { timer = setTimeout(() => ok(undefined), PAIR_WAIT_MS); })]);
    clearTimeout(timer);
    if (r === undefined) void paired.then((x) => { if (x) deps.changed(deps.lib.songOf(track)); });
  }
  const answer = await pictureOf(track, req, deps);
  if (answer.ok || !deps.find || req.incoming || deps.offline?.() === true) return answer;
  if (picturesAllowed(req.sound, picturesOf(track, deps.lib), { ...s, videoArtwork: "replace" }).length) return answer;
  const found = deps.find(track).catch((e) => { deps.log(`[video] ${track.id}: finding a picture failed: ${firstLine(e)}`); return "none" as const; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([found, new Promise<undefined>((ok) => { timer = setTimeout(() => ok(undefined), FIND_WAIT_MS); })]);
  clearTimeout(timer);
  if (r === undefined) {
    void found.then((x) => { if (x !== "none") deps.changed(deps.lib.songOf(track)); });
    return answer;
  }
  return r === "none" ? answer : pictureOf(track, req, deps);
}

export async function songPicture(track: CopyTrack, req: PictureRequest, deps: PictureDeps): Promise<PictureAnswer & { songId: string }> {
  return { ...await pictureFor(track, req, deps), songId: deps.lib.songOf(track) };
}

const TYPE_WAIT_MS = 2000;

async function learnTypes(track: CopyTrack, pictures: Picture[], deps: PictureDeps): Promise<boolean> {
  const { types, videoType, lib } = deps;
  if (!types || !videoType || !pictures.some((p) => p.kind === "link")) return false;
  const typed = new Set(lib.matchedCopies(lib.songOf(track)).filter((r) => r.data.videoType).map((r) => `${r.source}:${r.id}`));
  const unknown = copiesOf(track, lib).filter((c) => c.kind === "stream" && c.source === YOUTUBE && !typed.has(c.key)
                                                     && !lib.videoTypeOf?.(c.key));
  if (!unknown.length) return false;
  const ask = Promise.all(unknown.map(async (c) => {
    const t = await videoType(c.id).catch(() => undefined);
    if (!t) return;
    types.set(c.key, t);
    if (t === "atv") deps.log(`[video] ${track.id}: ${c.key} is an art track`);
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([ask, new Promise((ok) => { timer = setTimeout(ok, TYPE_WAIT_MS); })]);
  clearTimeout(timer);
  return true;
}

async function pictureOf(track: CopyTrack, req: PictureRequest, deps: PictureDeps): Promise<PictureAnswer> {
  const { lib } = deps, s = deps.settings(), songId = lib.songOf(track);
  const title = lib.track(track.id)?.title ?? (track as { title?: string }).title ?? track.id;
  const version = req.sound.startsWith("link:") ? lib.videoLinks(songId).find((l) => l.source !== FILE && linkKey(l) === req.sound) : undefined;
  if (version) {
    const p: Picture = { key: req.sound, kind: "link", source: version.source, id: version.id, name: version.data.title ?? "",
                         recording: "same", link: version };
    let url: string;
    try { url = await urlOf(p, req, deps); }
    catch (e) { deps.log(`[video] ${title}: ${p.key} failed: ${firstLine(e)}`); return { ok: false }; }
    const delay = delayOf(p, songId, deps);
    deps.log(`[video] ${title}: ${req.incoming ? "next " : ""}picture ${p.key} over its own sound`);
    return { ok: true, key: p.key, kind: p.kind, source: p.source, name: p.name, url, map: delayed(copyMap(0, 0), delay),
             ...(delay ? { delay } : {}) };
  }
  let all = picturesOf(track, lib, req.sound, s.videoLong);
  if (await learnTypes(track, all, deps)) all = picturesOf(track, lib, req.sound, s.videoLong);
  const chosen = [keptOf(songId, deps), req.pick];
  const allowed = picturesAllowed(req.sound, all, s, chosen);
  const others = all.filter((p) => !allowed.includes(p) && (!kept(p, s) || chosen.includes(p.key)));
  const ranked = [...rankPictures(allowed, s, lib.videoSources(), { kept: chosen[0], pick: req.pick, cap: req.maxHeight, sound: req.sound }),
                  ...rankPictures(others, s, lib.videoSources(), { cap: req.maxHeight })];
  const offline = deps.offline?.() === true;
  const leads = new Leads(songId, deps);
  for (const chosen of ranked) {
    let p = chosen;
    if (offline && NETWORK(p)) {
      const local = all.find((x) => x.source === DOWNLOADED && x.trackId !== undefined && x.trackId === p.trackId);
      if (!local) { deps.log(`[video] ${title}: offline, ${p.key} has no download: the artwork`); return { ok: false }; }
      p = local;
    }
    let url: string;
    try { url = await urlOf(p, req, deps); }
    catch (e) { deps.log(`[video] ${title}: ${p.key} failed: ${firstLine(e)}`); if (p !== chosen) return { ok: false }; continue; }
    const timing = timingOf(p, req.sound, leads, deps, url);
    const answer = { ok: true as const, key: p.key, kind: p.kind, source: p.source, name: p.name, url };
    const why = p.key === req.pick ? "this time" : p.key === keptOf(songId, deps) ? "kept" : s.videoRanking;
    if ("map" in timing) {
      deps.log(`[video] ${title}: ${req.incoming ? "next " : ""}picture ${p.key} (${why}) over ${req.sound}, ${timing.map.length} segments` +
               `${timing.measure ? ", built again" : ""}`);
      const delay = delayOf(p, songId, deps);
      const extras = s.videoExtras === "play" && p.recording === "other"
        ? await (p.kind === "file" ? Promise.resolve(url) : deps.listen?.(`${p.source}:${p.id}`))?.catch(() => undefined) : undefined;
      if (s.videoExtras === "play" && p.recording === "other" && !extras) deps.log(`[video] ${title}: ${p.key} has no sound for its extras`);
      const shown = { ...answer, map: delayed(timing.map, delay), ...(delay ? { delay } : {}), ...(extras ? { extras } : {}) };
      const audio = timing.measure && await timing.measure.audio().catch(() => undefined);
      if (!timing.measure || !audio) return shown;
      const { audio: _, fallback: _f, ...measure } = timing.measure;
      return { ...shown, measure: { ...measure, audio } };
    }
    let m: Measuring | undefined = timing.measure, audio: string | undefined;
    while (m && !(audio = await m.audio().catch(() => undefined))) m = m.fallback;
    if (!m || !audio) { deps.log(`[video] ${title}: ${p.key} failed: no sound to measure ${timing.measure.what} against`); continue; }
    deps.log(`[video] ${title}: picture ${p.key} (${why}) measures its ${m.what} against ${m.against}`);
    const { audio: _, fallback: _f, ...measure } = m;
    return { ...answer, measure: { ...measure, audio } };
  }
  return { ok: false };
}

const linkOf = (songId: string, key: string, deps: PictureDeps) =>
  deps.store.videoLinks(songId).find((l) => linkKey(l) === key);

export function songMeasured(track: CopyTrack, m: { a: string; b: string; offset: number; at?: number; how: string },
                             deps: PictureDeps): { ok: boolean; changed?: boolean } {
  const songId = deps.lib.songOf(track), leads = new Leads(songId, deps), how = m.how === "switch" ? "switch" : "window";
  if (!m.a || !m.b || !Number.isFinite(m.offset)) return { ok: false };
  let changed = false;
  if (m.at !== undefined) {
    const l = linkOf(songId, m.b, deps);
    const x = l && Number.isFinite(m.at) ? leadFromWindow(l.map, m.at, m.offset) : undefined;
    if (!l || x === undefined) return { ok: false };
    let la = leads.of(m.a);
    const base = baseOf(l, leads, deps.lib);
    if (la === undefined && !leads.ref) { leads.put(m.a, la = 0, how); changed = true; }
    if (base.lead !== undefined && la === undefined) { leads.put(m.a, base.lead + x, how); changed = true; }
    else if (base.lead === undefined && la !== undefined) {
      const { reanchor: _, ...data } = l.data;
      deps.store.putVideoLink({ ...l, map: toRecording(l.map, la - x), data: tailShifted(data, x - la) });
      changed = true;
    }
  } else {
    const la = leads.of(m.a), lb = leads.of(m.b);
    if (la === undefined && lb === undefined && !leads.ref) { leads.put(m.a, 0, how); leads.put(m.b, m.offset, how); changed = true; }
    else if (la !== undefined && lb === undefined) { leads.put(m.b, la + m.offset, how); changed = true; }
    else if (lb !== undefined && la === undefined) { leads.put(m.a, lb - m.offset, how); changed = true; }
  }
  deps.log(`[video] lead measured: ${m.b} against ${m.a} ${m.offset.toFixed(3)} s (${how})${changed ? "" : ", nothing new"}`);
  if (changed) deps.changed(songId);
  return { ok: true, changed };
}

const MIN_COVERAGE = 0.3;
const MAX_VIDEO = 20 * 60;

function storeMap(songId: string, l: StoredLink, sound: string, map: Segment[], data: LinkData, deps: PictureDeps): void {
  const leads = new Leads(songId, deps);
  let ls = leads.of(sound);
  if (ls === undefined && !leads.ref) leads.put(sound, ls = 0, data.how === "user" ? "user" : "window");
  const { reanchor: _, ...rest } = data;
  const stored = ls === undefined ? map : toRecording(map, ls);
  const storedData = ls === undefined ? { ...rest, reanchor: sound } : tailShifted(rest, -ls);
  const t = fileTrackOf(l, deps.lib);
  if (t) {
    const lt = ls === undefined ? (siblingsOf(trackKey(t), deps.lib).includes(sound) ? 0 : undefined) : leads.of(trackKey(t));
    const ms = lt === undefined ? undefined : oneSegmentOffsetMs(stored, lt);
    if (ms !== undefined) deps.setVideoOffset(t.id, ms);
  }
  deps.store.putVideoLink({ ...linkOf(songId, linkKey(l), deps) ?? l, map: stored, data: storedData });
}

export function songVideoMap(track: CopyTrack,
                             m: { link: string; sound: string; map: unknown; duration: number; unmatchedFrom?: number; tooLong?: boolean },
                             deps: PictureDeps): { ok: boolean; state?: LinkData["state"] } {
  const songId = deps.lib.songOf(track), l = linkOf(songId, m.link, deps);
  if (!l || !m.sound) return { ok: false };
  const triedBefore = (l.data.mapper ?? 0) === MAPPER && l.data.state !== "linked" ? l.data.triedOver ?? [] : [];
  if (m.tooLong === true) {
    const { triedOver: _, ...rest } = l.data;
    const users = l.map.some((g) => g.user);
    const data: LinkData = users ? { ...l.data, mapper: MAPPER }
      : { ...rest, state: "tooLong", mapper: MAPPER, triedOver: [...new Set([...triedBefore, m.sound])] };
    deps.store.putVideoLink({ ...l, data });
    deps.log(`[video] map of ${m.link} over ${m.sound}: too long`);
    deps.changed(songId);
    return { ok: true, state: data.state };
  }
  const duration = m.duration > 0 ? m.duration : undefined;
  const built = normalizeMap(m.map, duration), cover = coverage(built, m.duration);
  const leads = new Leads(songId, deps), base = baseOf(l, leads, deps.lib), ls = leads.of(m.sound);
  const users = l.map.filter((g) => g.user);
  const mine = !users.length || base.copies.includes(m.sound) ? users
    : base.lead !== undefined && ls !== undefined ? inSoundTime(users, ls - base.lead) : undefined;
  if (!mine) {
    deps.log(`[video] map of ${m.link} built over ${m.sound}: not stored, the user's segments wait for a lead`);
    return { ok: true, state: l.data.state };
  }
  const state = mine.length || cover >= MIN_COVERAGE ? "linked" : "unmatched";
  const { unmatchedFrom: _old, triedOver: _was, ...rest } = l.data;
  const tried = state === "linked" ? undefined : [...new Set([...triedBefore, m.sound])];
  const tail = state === "linked" && m.unmatchedFrom !== undefined && Number.isFinite(m.unmatchedFrom) && m.unmatchedFrom > 0 ? m.unmatchedFrom : undefined;
  storeMap(songId, l, m.sound, normalizeMap([...built, ...mine], duration),
           { ...rest, state, mapper: MAPPER, ...(tail !== undefined ? { unmatchedFrom: tail } : {}), ...(tried ? { triedOver: tried } : {}) },
           deps);
  deps.log(`[video] map of ${m.link} built over ${m.sound}: ${built.length} segments, ${Math.round(cover * 100)} % covered` +
           `${state === "unmatched" ? ", unmatched" : ""}${tail !== undefined ? `, unmatched from ${tail.toFixed(1)} s` : ""}`);
  deps.changed(songId);
  return { ok: true, state };
}

export function songVideoEdit(track: CopyTrack, m: { key: string; sound: string; map: unknown }, deps: PictureDeps): { ok: boolean } {
  const songId = deps.lib.songOf(track), l = linkOf(songId, m.key, deps);
  if (!l || !m.sound) return { ok: false };
  const map = normalizeMap(m.map).map((g) => ({ ...g, user: true as const }));
  const { unmatchedFrom: _, ...data } = l.data;
  storeMap(songId, l, m.sound, map, { ...data, state: "linked" }, deps);
  deps.changed(songId);
  return { ok: true };
}

export interface ListedPicture {
  key: string; kind: PictureKind; source: string; name: string; height?: number; recording: "same" | "other"; kept: boolean;
  url?: string;
  artwork?: true;
  state?: "unmatched" | "tooLong"; map?: Segment[];
  unmatchedFrom?: number;
}

export function songPictures(track: CopyTrack, deps: PictureDeps): { pictures: ListedPicture[] } {
  const { lib } = deps, s = deps.settings(), songId = lib.songOf(track), kept = keptOf(songId, deps);
  const own = lib.track(track.id), sound = (own && streamKey(own)) ?? `${DOWNLOADED}:${track.id}`;
  const leads = new Leads(songId, { ...deps, alignment: undefined });
  const ranked = rankPictures(picturesOf(track, lib), s, lib.videoSources(), {});
  const unmatched: Picture[] = lib.videoLinks(songId).filter((l) => l.data.state !== "linked")
    .map((l) => ({ key: linkKey(l), kind: l.source === FILE ? "file" : "link", source: l.source, id: l.id,
                   name: l.data.title ?? (l.source === FILE ? basename(l.id) : ""), recording: "other", link: l }));
  const shiftOf = (l: StoredLink): number => {
    const base = baseOf(l, leads, lib);
    if (base.copies.includes(sound)) return 0;
    const ls = leads.known(sound);
    return base.lead !== undefined && ls !== undefined ? ls - base.lead : 0;
  };
  const mapOf = (p: Picture): Segment[] | undefined => {
    if (!p.link) return undefined;
    const by = shiftOf(p.link);
    return by ? inSoundTime(p.link.map, by) : p.link.map;
  };
  return { pictures: [...ranked, ...unmatched].map((p) => {
    const map = mapOf(p), tail = p.link?.data.unmatchedFrom;
    const url = p.link ? copyAddress(p.source, p.id, p.link.data.page, p.source === FILE ? p.id : undefined) : "";
    return { key: p.key, kind: p.kind, source: p.source, name: p.name, ...(url ? { url } : {}), ...(p.height ? { height: p.height } : {}), recording: p.recording,
             ...(p.artwork ? { artwork: true as const } : {}),
             kept: p.key === kept, ...(unmatched.includes(p) && p.link && p.link.data.state !== "linked" ? { state: p.link.data.state } : {}), ...(map ? { map } : {}),
             ...(tail !== undefined ? { unmatchedFrom: tail + (p.link ? shiftOf(p.link) : 0) } : {}) };
  }) };
}

export async function songPicturesLearned(track: CopyTrack, deps: PictureDeps): Promise<{ pictures: ListedPicture[] }> {
  await learnTypes(track, picturesOf(track, deps.lib), deps);
  return songPictures(track, deps);
}

function keep(songId: string, key: string | undefined, deps: PictureDeps): void {
  const { pictureFrom: _, ...data } = deps.store.songData(songId);
  deps.store.setSongData(songId, key ? { ...data, pictureFrom: key } : data);
}

export function songPictureKeep(track: CopyTrack, key: unknown, deps: PictureDeps): { ok: boolean } {
  const songId = deps.lib.songOf(track);
  if (typeof key !== "string") return { ok: false };
  if (key && !songPictures(track, deps).pictures.some((p) => p.key === key && !p.state)) return { ok: false };
  keep(songId, key || undefined, deps);
  deps.changed(songId);
  return { ok: true };
}

export function songPictureDelay(track: CopyTrack, m: { key: unknown; ms: unknown }, deps: PictureDeps): { ok: boolean } {
  const songId = deps.lib.songOf(track), key = typeof m.key === "string" ? m.key : "", ms = Math.round(Number(m.ms));
  if (!key || !Number.isFinite(ms)) return { ok: false };
  if (key.startsWith("link:") || key.startsWith(`${FILE}:`)) {
    const l = linkOf(songId, key, deps);
    if (!l || fileTrackOf(l, deps.lib)) return { ok: false };
    const { delay: _, ...data } = l.data;
    deps.store.putVideoLink({ ...l, data: ms ? { ...data, delay: ms } : data });
    return { ok: true };
  }
  if (!picturesOf(track, deps.lib).some((p) => p.key === key)) return { ok: false };
  const song = deps.store.songData(songId);
  const { [key]: _, ...rest } = (song.pictureDelays ?? {}) as Record<string, number>;
  const delays = ms ? { ...rest, [key]: ms } : rest;
  const { pictureDelays: _old, ...other } = song;
  deps.store.setSongData(songId, Object.keys(delays).length ? { ...other, pictureDelays: delays } : other);
  return { ok: true };
}

export function songVideoRetry(track: CopyTrack, key: unknown, deps: PictureDeps): { ok: boolean } {
  const songId = deps.lib.songOf(track), l = typeof key === "string" ? linkOf(songId, key, deps) : undefined;
  if (!l || l.data.state === "linked") return { ok: false };
  const { triedOver: _, ...data } = l.data;
  deps.store.putVideoLink({ ...l, data });
  deps.log(`[video] ${songId}: ${key} is tried again`);
  deps.changed(songId);
  return { ok: true };
}

export function songVideoLink(track: CopyTrack, v: { source: unknown; id: unknown; title?: unknown; duration?: unknown; page?: unknown },
                              deps: PictureDeps): { ok: boolean } {
  const songId = deps.lib.songOf(track);
  if (typeof v.source !== "string" || !v.source || v.source === FILE || typeof v.id !== "string" || !v.id) return { ok: false };
  deps.store.putVideoLink({ songId, source: v.source, id: v.id, map: [],
    data: { how: "user", state: "linked", at: deps.now(), ...(typeof v.title === "string" && v.title ? { title: v.title } : {}),
            ...(typeof v.duration === "number" && v.duration > 0 ? { duration: v.duration } : {}),
            ...(typeof v.page === "string" && /^https:\/\//i.test(v.page) ? { page: v.page } : {}) } });
  deps.log(`[video] ${songId}: linked ${v.source}:${v.id} by hand`);
  deps.changed(songId);
  return { ok: true };
}

export function songVideoFile(track: CopyTrack, path: unknown, deps: PictureDeps & { videoFileError(path: string): string })
  : { ok: true; key: string } | { ok: false; error: string } {
  const songId = deps.lib.songOf(track);
  if (typeof path !== "string" || !path) return { ok: false, error: "file not found" };
  const error = deps.videoFileError(path);
  if (error) return { ok: false, error };
  if (deps.store.videoLinks(songId).some((l) => l.source === FILE && l.id === path)) return { ok: false, error: "already" };
  deps.store.putVideoLink({ songId, source: FILE, id: path, map: [], data: { how: "file", state: "linked", at: deps.now() } });
  deps.log(`[video] ${songId}: linked the file ${basename(path)}`);
  deps.changed(songId);
  return { ok: true, key: `${FILE}:${path}` };
}

export function songVideoFileHeight(songId: string, path: string, height: number, deps: PictureDeps): void {
  const l = deps.store.videoLinks(songId).find((x) => x.source === FILE && x.id === path);
  if (l && height > 0) deps.store.putVideoLink({ ...l, data: { ...l.data, height } });
}

export function songVideoUnlink(track: CopyTrack, key: unknown, deps: PictureDeps): { ok: boolean } {
  const songId = deps.lib.songOf(track), l = typeof key === "string" ? linkOf(songId, key, deps) : undefined;
  if (!l) return { ok: false };
  if (l.source === FILE) {
    const t = deps.lib.tracksOfSong(songId).find((x) => x.localVideo === l.id);
    if (t) deps.unlinkFile(t.id); else deps.store.dropVideoLink(songId, l.source, l.id);
  } else deps.store.dropVideoLink(songId, l.source, l.id);
  if (keptOf(songId, deps) === key) keep(songId, undefined, deps);
  deps.changed(songId);
  return { ok: true };
}

export interface VideoCheck { ok: boolean; error?: "gone" | "no sound" | "no video sound"; sound?: string; soundUrl?: string;
                              videoUrl?: string; duration?: number; maxVideo?: number }

export async function songVideoCheck(track: CopyTrack, key: unknown, deps: PictureDeps): Promise<VideoCheck> {
  const songId = deps.lib.songOf(track), l = typeof key === "string" ? linkOf(songId, key, deps) : undefined;
  if (!l) return { ok: false, error: "gone" };
  const own = deps.lib.track(track.id), stream = own && streamKey(own);
  const sounds = [...(own?.downloaded || own?.id.startsWith("local-") ? [`${DOWNLOADED}:${own.id}`] : []), ...(stream ? [stream] : [])];
  let sound: string | undefined, soundUrl: string | undefined;
  for (const k of sounds) {
    soundUrl = await deps.sound(k).catch(() => undefined);
    if (soundUrl) { sound = k; break; }
  }
  if (!sound || !soundUrl) return { ok: false, error: "no sound" };
  const videoUrl = l.source === FILE ? (deps.fileExists(l.id) ? fileUrl(l.id) : undefined)
    : await deps.sound(`${l.source}:${l.id}`).catch(() => undefined);
  if (!videoUrl) return { ok: false, error: "no video sound" };
  deps.log(`[video] ${songId}: ${key} is checked against ${sound}`);
  return { ok: true, sound, soundUrl, videoUrl, duration: own?.duration || (track as { duration?: number }).duration || 0,
           maxVideo: deps.settings().videoLong === "map" ? 0 : MAX_VIDEO };
}
