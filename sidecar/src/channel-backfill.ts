import type { LibraryTrack } from "./library";
import { videoIdOf } from "./tagging";
import { USER_AGENT } from "./platform";
import { webClientVersion } from "./client-version";

export type ChannelAnswer =
  | { kind: "found"; channelId: string; published?: string }
  | { kind: "gone" }
  | { kind: "later" };

export interface BackfillDeps {
  tracks: () => LibraryTrack[];
  lookup: (videoId: string) => Promise<ChannelAnswer>;
  mark: (id: string, channelId: string | null) => void;
  save: () => void;
  changed: () => void;
  busy: () => boolean;
  sleep: (ms: number) => Promise<void>;
  byName?: (name: string) => string;
  published?: (id: string, date: string) => void;
}

export interface BackfillResult { asked: number; found: number; gone: number; later: number; stopped: boolean }

export const BACKFILL_GAP_MS = 500;
const BUSY_WAIT_MS = 1000;
const SAVE_EVERY = 10;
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
    const pending = d.tracks().filter(needsChannel)
      .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).map((t) => ({ id: t.id, videoId: videoIdOf(t)!, name: t.channel }));
    for (let i = 0; i < pending.length; i++) {
      if (stopRequested) { out.stopped = true; break; }
      while (d.busy() && !stopRequested) await d.sleep(BUSY_WAIT_MS);
      if (stopRequested) { out.stopped = true; break; }
      const p = pending[i];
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
      if (a.kind === "found") { d.mark(p.id, a.channelId); d.published?.(p.id, a.published ?? ""); out.found++; }
      else { d.mark(p.id, d.byName?.(p.name) || null); out.gone++; }
      if (++unsaved >= SAVE_EVERY || out.found + out.gone === 1) flush();
    }
  } finally {
    flush();
    running = false;
  }
  return out;
}

export function publishedOf(data: any): string {
  const m = data?.microformat?.playerMicroformatRenderer ?? data?.microformat?.microformatDataRenderer;
  const d = String(m?.publishDate || m?.uploadDate || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : String(y));

export function publishedOfDateText(text: string, now = new Date()): string {
  const s = String(text ?? "");
  const years = [...s.matchAll(/(?<!\d)((?:19|20)\d\d)(?!\d)/g)].map((m) => Number(m[1]));
  if (years.length !== 1 || years[0] > now.getFullYear()) return "";
  const y = years[0];
  const ymd = /(?<!\d)(\d{4})\s*[/.\-年년]\s*(\d{1,2})\s*[/.\-월月]\s*(\d{1,2})(?!\d)/.exec(s);
  const en = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2}), (\d{4})\b/i.exec(s);
  const day = ymd ? dayOf(y, Number(ymd[2]), Number(ymd[3]))
    : en ? dayOf(y, MONTHS.indexOf(en[1].toLowerCase()) + 1, Number(en[2])) : String(y);
  return day > now.toISOString().slice(0, 10) ? "" : day;
}

export async function askPublished(player: () => Promise<ChannelAnswer>, page: () => Promise<string>): Promise<string | null> {
  const a = await player().catch((): ChannelAnswer => ({ kind: "later" }));
  if (a.kind === "found" && a.published) return a.published;
  const line = await page().catch(() => null);
  const day = line === null ? "" : publishedOfDateText(line);
  if (day) return day;
  return a.kind === "later" ? null : "";
}

export function channelAnswerOf(status: number, data: any): ChannelAnswer {
  if (status === 429 || status >= 500 || !data) return { kind: "later" };
  const id = data?.videoDetails?.channelId;
  if (typeof id === "string" && /^UC[\w-]{22}$/.test(id)) {
    const published = publishedOf(data);
    return { kind: "found", channelId: id, ...(published ? { published } : {}) };
  }
  const ps = data?.playabilityStatus;
  const st: string = ps?.status ?? "";
  const reason = `${ps?.reason ?? ""} ${(ps?.messages ?? []).join(" ")}`.toLowerCase();
  if (st === "ERROR") return { kind: "gone" };
  if (st === "LOGIN_REQUIRED" && /private/.test(reason)) return { kind: "gone" };
  if (status === 400 || status === 404) return { kind: "gone" };
  return { kind: "later" };
}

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
    published: (id, date) => { const t = lib.trackById(id); if (t && lib.wantsPublished(t)) lib.storePublished(id, date); },
  }).then((r) => {
    if (r.asked) log(`[channels] backfill: ${r.found} found, ${r.gone} gone, ${r.later} unanswered of ${r.asked}${r.stopped ? ", stopped" : ""}`);
  }).catch((e) => log(`[channels] backfill failed: ${String(e)}`));
}
