import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { getEnv } from "./env";
import type { TrackMetadata } from "./metadata-heuristic";
import type { Print } from "./songs/fingerprint";
import { releaseClass, artistMatch } from "./tag-match";
import { trackChild } from "./ytdlp-proc";
import { lowerPriority } from "./low-priority";
import { timeoutSignal } from "./request-timeout";

export const DEFAULT_ACOUSTID_KEY = "YOWZFsBKOE";
export const ACOUSTID_GAP_MS = 334;

export function acoustidKey(setting?: string): string {
  return (setting || process.env.MELO_ACOUSTID_KEY || DEFAULT_ACOUSTID_KEY).trim();
}

export interface Fingerprint { duration: number; fingerprint: string }

export function meloUserAgent(): string {
  let version = "0";
  try { version = getEnv().appVersion || version; } catch { }
  return `melo/${version} ( https://github.com/melo-foundation/melo )`;
}

const NEEDS_USER_KEY = 21;
const BAD_APP_KEY = 4, BAD_USER_KEY = 6;
let userKeyNoted = false;
const refused = new Set<string>();
const UNANSWERED_LIMIT = 3;
let unanswered = 0;
export function __resetAcoustidForTest(): void { userKeyNoted = false; refused.clear(); unanswered = 0; }

function noteRefusal(client: string, user: string, code: number): boolean {
  if (code !== BAD_APP_KEY && code !== BAD_USER_KEY && code !== NEEDS_USER_KEY) return false;
  refused.add(`${client}\n${user}`);
  return true;
}

type Answer = { status: number; data: any } | { error: unknown };

let lookupUrl = "https://api.acoustid.org/v2/lookup";
export function __setAcoustidUrlForTest(url?: string): void { lookupUrl = url ?? "https://api.acoustid.org/v2/lookup"; }

const ANSWER_KEPT_MS = 86_400_000;
const ANSWERS_KEPT = 500;
const answers = new Map<string, { at: number; answer: Answer }>();
let keeping = !process.env.VITEST;
export function __keepAcoustidAnswersForTest(on: boolean): void { keeping = on; answers.clear(); }

const LOOKUP_META = "recordings releasegroups releases compress";

async function postLookup(client: string, userKey: string, fields: Record<string, string>, slot: () => Promise<void>,
                          userAgent: string): Promise<Answer> {
  const key = createHash("sha1").update(JSON.stringify([client, userKey, fields])).digest("hex");
  const kept = answers.get(key);
  if (kept && Date.now() - kept.at < ANSWER_KEPT_MS) return kept.answer;
  const answer = await postLookupNow(client, userKey, fields, slot, userAgent);
  if (keeping && !("error" in answer) && answer.status >= 200 && answer.status < 300 && answer.data?.status === "ok") {
    answers.delete(key);
    answers.set(key, { at: Date.now(), answer });
    while (answers.size > ANSWERS_KEPT) answers.delete(answers.keys().next().value!);
  }
  return answer;
}

async function postLookupNow(client: string, userKey: string, fields: Record<string, string>, slot: () => Promise<void>,
                             userAgent: string): Promise<Answer> {
  try {
    await slot();
    const body = new URLSearchParams({ client, ...(userKey ? { user: userKey } : {}), ...fields, format: "json" });
    const res = await fetch(lookupUrl, { method: "POST", body, signal: timeoutSignal(),
                              headers: { "User-Agent": userAgent, "Content-Type": "application/x-www-form-urlencoded" } });
    const data: any = await res.json().catch(() => null);
    if (data?.status !== "ok" && Number(data?.error?.code) === NEEDS_USER_KEY && !userKeyNoted) {
      userKeyNoted = true;
      console.log("[metadata] AcoustID needs a user key");
    }
    return { status: res.status, data };
  } catch (error) {
    return { error };
  }
}

export function fpcalcBin(): string {
  if (process.env.MELO_FPCALC) return process.env.MELO_FPCALC;
  let ffmpeg = "";
  try { ffmpeg = getEnv().ffmpegPath || ""; } catch { }
  const beside = ffmpeg ? join(dirname(ffmpeg), process.platform === "win32" ? "fpcalc.exe" : "fpcalc") : "";
  return beside && existsSync(beside) ? beside : "fpcalc";
}

let fpcalcRun = (args: string[]): Promise<string | "missing" | null> => new Promise((ok) => {
  const child = execFile(fpcalcBin(), args, { timeout: 60000, maxBuffer: 4 << 20, windowsHide: true }, (err, stdout, stderr) => {
    if (err) {
      const missing = (err as any).code === "ENOENT";
      const why = String(stderr ?? "").split("\n").filter((l) => l.startsWith("ERROR:")).pop()?.slice(6).trim();
      console.log(`[fpcalc] no fingerprint (${missing ? "fpcalc not installed" : String(err).split("\n")[0]}${why ? `: ${why}` : ""})`);
      return ok(missing ? "missing" : null);
    }
    ok(stdout);
  });
  if (child.pid) {
    trackChild(child);
    lowerPriority(child.pid);
  }
});
export function __setFpcalcForTest(fn: (args: string[]) => Promise<string | "missing" | null>): void { fpcalcRun = fn; }

export function fpcalc(args: string[]): Promise<string | "missing" | null> { return fpcalcRun(args); }

export async function fingerprint(file: string): Promise<Fingerprint | "missing" | null> {
  const out = await fpcalc(["-json", "-length", "120", file]);
  if (out === null || out === "missing") return out;
  try {
    const j = JSON.parse(out);
    return typeof j.fingerprint === "string" && j.fingerprint && j.duration > 0
      ? { duration: j.duration, fingerprint: j.fingerprint } : null;
  } catch { return null; }
}

const credit = (artists: any[] | undefined): string =>
  (artists || []).map((a: any, i: number, all: any[]) => (a.name || "") + (i < all.length - 1 ? (a.joinphrase ?? ", ") : "")).join("").trim();

export function pickAcoustid(data: any): TrackMetadata | null {
  let best: { key: string; score: number; rec: any; rg: any } | null = null;
  for (const res of data?.results || []) {
    const score = Number(res.score) || 0;
    for (const rec of res.recordings || []) {
      const artist = credit(rec.artists);
      if (!rec.title || !artist) continue;
      if (!rec.releasegroups?.length) {
        const key = `${(1 - score).toFixed(2)}9`;
        if (!best || key < best.key) best = { key, score, rec, rg: null };
      }
      for (const rg of rec.releasegroups || []) {
        const cls = releaseClass({ status: "Official", "release-group": { "primary-type": rg.type, "secondary-types": rg.secondarytypes } });
        if (cls === null) continue;
        const theirs = artistMatch(credit(rg.artists) || artist, rec.artists[0]?.name || artist) ? 0 : 1;
        const dates = (rg.releases || []).map((r: any) => r.date?.year).filter((y: any) => y > 0);
        const year = dates.length ? Math.min(...dates) : 9999;
        const key = `${(1 - score).toFixed(2)}${theirs}${cls}${year}`;
        if (!best || key < best.key) best = { key, score, rec, rg: { ...rg, year } };
      }
    }
  }
  if (!best) return null;
  const { rec, rg, score } = best;
  const out: TrackMetadata = { artist: credit(rec.artists), cleanTitle: rec.title, ...(rg ? { album: rg.title } : {}),
                               source: "acoustid", confidence: Math.round(score * 1000) / 1000 };
  if (!rg) return out;
  if (rg.year < 9999) out.year = rg.year;
  if (rg.id) out.albumArt = `https://coverartarchive.org/release-group/${rg.id}/front-500`;
  return out;
}

export async function lookupAcoustid(file: string, key: string, slot: () => Promise<void>, userAgent: string,
                                     failed: () => void, userKey = ""): Promise<TrackMetadata | null> {
  if (!key || !file || acoustidRefuses(userKey, key)) return null;
  const fp = await fingerprint(file);
  if (fp === "missing") return null;
  if (!fp) { failed(); return null; }
  console.log(`[metadata] AcoustID lookup: ${Math.round(fp.duration)} s`);
  const r = await postLookup(key, userKey.trim(), { meta: "recordings releasegroups releases compress",
                               duration: String(Math.round(fp.duration)), fingerprint: fp.fingerprint }, slot, userAgent);
  if ("error" in r) {
    failed();
    console.error("[metadata] AcoustID lookup error:", r.error);
    return null;
  }
  if (r.status >= 500 || r.status === 429) failed();
  if (r.status < 200 || r.status > 299 || r.data?.status !== "ok") {
    noteRefusal(key, userKey.trim(), Number(r.data?.error?.code));
    if (Number(r.data?.error?.code) !== NEEDS_USER_KEY)
      console.log(`[metadata] AcoustID request failed: HTTP ${r.status} ${r.data?.error?.message || ""}`);
    return null;
  }
  const hit = pickAcoustid(r.data);
  if (hit) console.log(`[metadata] AcoustID hit: "${hit.artist}" - "${hit.cleanTitle}" [${hit.album}]${hit.year ? ` (${hit.year})` : ""}, score ${hit.confidence}`);
  else console.log("[metadata] AcoustID: no recording");
  return hit;
}

export const ACOUSTID_SURE = 0.9;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuidOf = (v: unknown) => typeof v === "string" && UUID.test(v.toLowerCase()) ? v.toLowerCase() : undefined;

export function acoustidRefuses(userKey: string, appKey = ""): boolean {
  return refused.has(`${acoustidKey(appKey)}\n${userKey.trim()}`);
}

export function acoustidAsks(userKey: string, appKey = ""): boolean {
  const user = userKey.trim();
  return !!user && !acoustidRefuses(user, appKey) && unanswered < UNANSWERED_LIMIT;
}

export function acoustidRetry(): void {
  unanswered = 0;
}

function noteUnanswered(): void {
  if (++unanswered === UNANSWERED_LIMIT) console.log("[identity] AcoustID is not answering; lookups wait for the next sweep");
}

function idsOf(data: any): { acoustid?: string; mbid?: string; score: number } {
  const results: any[] = Array.isArray(data?.results) ? data.results : [];
  const best = results.reduce<any>((a, b) => (Number(b?.score) || 0) > (Number(a?.score) || 0) ? b : a, null);
  if (!best) return { score: 0 };
  const score = Number(best.score) || 0;
  const acoustid = uuidOf(best.id);
  if (score < ACOUSTID_SURE || !acoustid) return { score };
  const all: any[] = Array.isArray(best.recordings) ? best.recordings : [];
  const titled = all.filter((r) => typeof r?.title === "string" && r.title);
  const recordings = titled.length ? titled : all;
  const mbid = recordings.length === 1 ? uuidOf(recordings[0]?.id) : undefined;
  return { acoustid, ...(mbid ? { mbid } : {}), score };
}

export const ACOUSTID_DOWN = "acoustid: no answer";
export const ACOUSTID_REFUSED = "acoustid: key refused";

export type SoundAnswer = { hit: TrackMetadata | null; ids: { acoustid?: string; mbid?: string; score: number } }
  | { unanswered: true } | { refused: true };

export async function askAcoustid(fp: Fingerprint, appKey: string, userKey: string, slot: () => Promise<void>,
                                  userAgent = meloUserAgent()): Promise<SoundAnswer> {
  const client = acoustidKey(appKey), user = userKey.trim();
  if (acoustidRefuses(user, appKey)) return { refused: true };
  console.log(`[metadata] AcoustID lookup: ${Math.round(fp.duration)} s`);
  const r = await postLookup(client, user, { meta: LOOKUP_META,
                             duration: String(Math.round(fp.duration)), fingerprint: fp.fingerprint }, slot, userAgent);
  if ("error" in r) {
    console.log(`[metadata] AcoustID lookup error: ${String((r.error as Error)?.message ?? r.error).split("\n")[0]}`);
    return { unanswered: true };
  }
  if (r.status < 200 || r.status > 299 || r.data?.status !== "ok") {
    if (noteRefusal(client, user, Number(r.data?.error?.code))) return { refused: true };
    console.log(`[metadata] AcoustID request failed: HTTP ${r.status} ${r.data?.error?.message || ""}`);
    return r.status >= 500 || r.status === 429 || !r.data ? { unanswered: true } : { hit: null, ids: { score: 0 } };
  }
  const hit = pickAcoustid(r.data), ids = idsOf(r.data);
  if (hit) console.log(`[metadata] AcoustID hit: "${hit.artist}" - "${hit.cleanTitle}" [${hit.album}]${hit.year ? ` (${hit.year})` : ""}, score ${hit.confidence}`);
  else console.log("[metadata] AcoustID: no recording");
  return { hit, ids };
}

export async function lookupPrint(p: Print, userKey: string, slot: () => Promise<void>, appKey = ""):
    Promise<{ acoustid?: string; mbid?: string; score: number } | null> {
  const user = userKey.trim(), client = acoustidKey(appKey);
  if (!acoustidAsks(user, appKey) || !p.compressed || !(p.duration > 0)) return null;
  const r = await postLookup(client, user, { meta: LOOKUP_META, duration: String(Math.round(p.duration)),
                             fingerprint: p.compressed }, slot, meloUserAgent());
  if ("error" in r) {
    console.log(`[identity] AcoustID lookup error: ${String((r.error as Error)?.message ?? r.error).split("\n")[0]}`);
    noteUnanswered();
    return null;
  }
  if (r.status >= 500 || r.status === 429) noteUnanswered(); else unanswered = 0;
  if (r.status < 200 || r.status > 299 || r.data?.status !== "ok") {
    const code = Number(r.data?.error?.code);
    if (noteRefusal(client, user, code)) {
      if (code !== NEEDS_USER_KEY) console.log(`[identity] AcoustID refuses the ${code === BAD_USER_KEY ? "user" : "application"} key; no lookups this session`);
    } else {
      console.log(`[identity] AcoustID request failed: HTTP ${r.status} ${r.data?.error?.message || ""}`);
    }
    return null;
  }
  return idsOf(r.data);
}
