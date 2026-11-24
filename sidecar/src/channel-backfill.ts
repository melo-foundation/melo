// Fills in the channel id of library entries saved before melo kept one: one
// light `player` request per video, in the background, resumable. An entry
// with an answer (found, or the video is gone) carries channelChecked and is
// never asked about again; an entry with no answer yet is asked next launch.
import type { LibraryTrack } from "./library";
import { videoIdOf } from "./tagging";
import { USER_AGENT } from "./platform";
import { webClientVersion } from "./client-version";

export type ChannelAnswer =
  | { kind: "found"; channelId: string }
  | { kind: "gone" }      // deleted, private or terminated: no channel to find
  | { kind: "later" };    // no answer (network, rate limit, bot wall): ask again another time

export interface BackfillDeps {
  tracks: () => LibraryTrack[];
  lookup: (videoId: string) => Promise<ChannelAnswer>;
  mark: (id: string, channelId: string | null) => void;
  save: () => void;
  changed: () => void;
  // true while a track is starting to play: the backfill waits
  busy: () => boolean;
  sleep: (ms: number) => Promise<void>;
  // the one id the library pairs with a name, for a video that is gone
  byName?: (name: string) => string;
}

export interface BackfillResult { asked: number; found: number; gone: number; later: number; stopped: boolean }

// 2 requests a second at most
export const BACKFILL_GAP_MS = 500;
const BUSY_WAIT_MS = 1000;
// marks saved and shown at the first answer, then every 10, so a kill loses at most 10
const SAVE_EVERY = 10;
// 3 unanswered in a row is an outage or a wall: stop until next launch
const LATER_RUN_STOP = 3;

let stopRequested = false;
let running = false;
export function stopBackfill(): void { stopRequested = true; }
export function backfillRunning(): boolean { return running; }

export function needsChannel(t: LibraryTrack): boolean {
  return !t.channelId && !t.channelChecked && !!videoIdOf(t);
}

export async function runBackfill(d: BackfillDeps): Promise<BackfillResult> {
  const out: BackfillResult = { asked: 0, found: 0, gone: 0, later: 0, stopped: false };
  if (running) return { ...out, stopped: true };
  running = true;
  stopRequested = false;
  let unsaved = 0, laterRun = 0;
  const flush = () => { if (unsaved) { d.save(); d.changed(); unsaved = 0; } };
  try {
    // the list as it stands now, newest first as the Library shows it; an entry
    // added meanwhile carries its own id
    const pending = d.tracks().filter(needsChannel)
      .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).map((t) => ({ id: t.id, videoId: videoIdOf(t)!, name: t.channel }));
    for (let i = 0; i < pending.length; i++) {
      if (stopRequested) { out.stopped = true; break; }
      while (d.busy() && !stopRequested) await d.sleep(BUSY_WAIT_MS);
      if (stopRequested) { out.stopped = true; break; }
      const p = pending[i];
      // an entry removed, or filled by a stream resolve, since the list was taken
      const now = d.tracks().find((t) => t.id === p.id);
      if (!now || !needsChannel(now)) continue;
      if (i > 0 || out.asked > 0) await d.sleep(BACKFILL_GAP_MS);
      out.asked++;
      let a: ChannelAnswer;
      try { a = await d.lookup(p.videoId); } catch { a = { kind: "later" }; }
      if (a.kind === "later") {
        out.later++;
        if (++laterRun >= LATER_RUN_STOP) { out.stopped = true; break; }
        continue;
      }
      laterRun = 0;
      if (a.kind === "found") { d.mark(p.id, a.channelId); out.found++; }
      else { d.mark(p.id, d.byName?.(p.name) || null); out.gone++; }
      if (++unsaved >= SAVE_EVERY || out.found + out.gone === 1) flush();
    }
  } finally {
    flush();
    running = false;
  }
  return out;
}

/** The answer a `player` response gives for a video's channel. */
export function channelAnswerOf(status: number, data: any): ChannelAnswer {
  if (status === 429 || status >= 500 || !data) return { kind: "later" };
  const id = data?.videoDetails?.channelId;
  if (typeof id === "string" && /^UC[\w-]{22}$/.test(id)) return { kind: "found", channelId: id };
  const ps = data?.playabilityStatus;
  const st: string = ps?.status ?? "";
  const reason = `${ps?.reason ?? ""} ${(ps?.messages ?? []).join(" ")}`.toLowerCase();
  if (st === "ERROR") return { kind: "gone" };
  if (st === "LOGIN_REQUIRED" && /private/.test(reason)) return { kind: "gone" };
  if (status === 400 || status === 404) return { kind: "gone" };
  return { kind: "later" };
}

// ~10 KB a video, no cookies: a channel id needs no identity
export async function fetchVideoChannel(videoId: string, fetchFn: typeof fetch = fetch): Promise<ChannelAnswer> {
  const origin = "https://www.youtube.com";
  let res: Response;
  try {
    res = await fetchFn(`${origin}/youtubei/v1/player?prettyPrint=false`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": origin, "Referer": `${origin}/`, "User-Agent": USER_AGENT },
      body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: webClientVersion(), hl: "en", gl: "US" } }, videoId }),
    });
  } catch { return { kind: "later" }; }
  const data = await res.json().catch(() => null);
  return channelAnswerOf(res.status, data);
}

/** The library's backfill, started once after launch. */
export function startLibraryBackfill(lib: typeof import("./library"), busy: () => boolean,
                                     changed: () => void, log: (m: string) => void): void {
  void runBackfill({
    tracks: () => lib.getLibrary().tracks,
    lookup: (v) => fetchVideoChannel(v),
    mark: lib.markChannelChecked,
    save: lib.saveLibraryNow,
    changed,
    busy,
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
    byName: lib.channelIdForName,
  }).then((r) => {
    if (r.asked) log(`[channels] backfill: ${r.found} found, ${r.gone} gone, ${r.later} unanswered of ${r.asked}${r.stopped ? ", stopped" : ""}`);
  }).catch((e) => log(`[channels] backfill failed: ${String(e)}`));
}
