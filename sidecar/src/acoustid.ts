// AcoustID: a Chromaprint fingerprint of the audio file (fpcalc) names its
// MusicBrainz recording. Asked last, only for a track with a local file;
// non-commercial use, at most 3 requests a second.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { getEnv } from "./env";
import type { TrackMetadata } from "./metadata-heuristic";
import { releaseClass, artistMatch } from "./tag-match";

// melo's registered AcoustID application key; a setting or MELO_ACOUSTID_KEY overrides it
export const DEFAULT_ACOUSTID_KEY = "YOWZFsBKOE";
export const ACOUSTID_GAP_MS = 334;

export function acoustidKey(setting?: string): string {
  return (setting || process.env.MELO_ACOUSTID_KEY || DEFAULT_ACOUSTID_KEY).trim();
}

export interface Fingerprint { duration: number; fingerprint: string }

// "missing": no fpcalc installed; null: it could not read the file
/** melo's fpcalc ships beside its ffmpeg (scripts/build-ffmpeg.sh); MELO_FPCALC names another, else PATH's. */
export function fpcalcBin(): string {
  if (process.env.MELO_FPCALC) return process.env.MELO_FPCALC;
  let ffmpeg = "";
  try { ffmpeg = getEnv().ffmpegPath || ""; } catch { /* not initialised: tests */ }
  const beside = ffmpeg ? join(dirname(ffmpeg), process.platform === "win32" ? "fpcalc.exe" : "fpcalc") : "";
  return beside && existsSync(beside) ? beside : "fpcalc";
}

let fpcalcRun = (file: string): Promise<Fingerprint | "missing" | null> => new Promise((ok) => {
  execFile(fpcalcBin(), ["-json", "-length", "120", file],
           { timeout: 60000, maxBuffer: 4 << 20, windowsHide: true }, (err, stdout) => {
    if (err) {
      const missing = (err as any).code === "ENOENT";
      console.log(`[metadata] AcoustID: no fingerprint (${missing ? "fpcalc not installed" : String(err).split("\n")[0]})`);
      return ok(missing ? "missing" : null);
    }
    try {
      const j = JSON.parse(stdout);
      ok(j.fingerprint && j.duration > 0 ? { duration: j.duration, fingerprint: j.fingerprint } : null);
    } catch { ok(null); }
  });
});
/** @internal test seam for fpcalc. */
export function __setFpcalcForTest(fn: (file: string) => Promise<Fingerprint | "missing" | null>): void { fpcalcRun = fn; }

export function fingerprint(file: string): Promise<Fingerprint | "missing" | null> { return fpcalcRun(file); }

const credit = (artists: any[] | undefined): string =>
  (artists || []).map((a: any, i: number, all: any[]) => (a.name || "") + (i < all.length - 1 ? (a.joinphrase ?? ", ") : "")).join("").trim();

/**
 * The tags an AcoustID answer gives: the best-scoring result's recording on
 * its own artist's studio album, else single, else any official release
 * group; never a compilation or live album. The score is AcoustID's own.
 */
export function pickAcoustid(data: any): TrackMetadata | null {
  let best: { key: string; score: number; rec: any; rg: any } | null = null;
  for (const res of data?.results || []) {
    const score = Number(res.score) || 0;
    for (const rec of res.recordings || []) {
      const artist = credit(rec.artists);
      if (!rec.title || !artist) continue;
      for (const rg of rec.releasegroups || []) {
        const cls = releaseClass({ status: "Official", "release-group": { "primary-type": rg.type, "secondary-types": rg.secondarytypes } });
        if (cls === null) continue;
        const theirs = artistMatch(credit(rg.artists) || artist, rec.artists[0]?.name || artist) ? 0 : 1;   // the lead artist's own release
        const dates = (rg.releases || []).map((r: any) => r.date?.year).filter((y: any) => y > 0);
        const year = dates.length ? Math.min(...dates) : 9999;
        const key = `${(1 - score).toFixed(2)}${theirs}${cls}${year}`;
        if (!best || key < best.key) best = { key, score, rec, rg: { ...rg, year } };
      }
    }
  }
  if (!best) return null;
  const { rec, rg, score } = best;
  const out: TrackMetadata = { artist: credit(rec.artists), cleanTitle: rec.title, album: rg.title,
                               source: "acoustid", confidence: Math.round(score * 1000) / 1000 };
  if (rg.year < 9999) out.year = rg.year;
  if (rg.id) out.albumArt = `https://coverartarchive.org/release-group/${rg.id}/front-500`;
  return out;
}

/** One lookup by fingerprint; null with no key, no fpcalc, no file or no answer. */
export async function lookupAcoustid(file: string, key: string, slot: () => Promise<void>, userAgent: string,
                                     failed: () => void): Promise<TrackMetadata | null> {
  if (!key || !file) return null;
  const fp = await fingerprint(file);
  if (fp === "missing") return null;
  if (!fp) { failed(); return null; }   // a file it could not read now may read next time
  console.log(`[metadata] AcoustID lookup: ${Math.round(fp.duration)} s`);
  try {
    await slot();
    const body = new URLSearchParams({ client: key, meta: "recordings releasegroups releases compress",
                                       duration: String(Math.round(fp.duration)), fingerprint: fp.fingerprint, format: "json" });
    const res = await fetch("https://api.acoustid.org/v2/lookup", { method: "POST", body,
                              headers: { "User-Agent": userAgent, "Content-Type": "application/x-www-form-urlencoded" } });
    if (res.status >= 500 || res.status === 429) failed();
    const data: any = await res.json().catch(() => null);
    if (!res.ok || data?.status !== "ok") {
      console.log(`[metadata] AcoustID request failed: HTTP ${res.status} ${data?.error?.message || ""}`);
      return null;
    }
    const hit = pickAcoustid(data);
    if (hit) console.log(`[metadata] AcoustID hit: "${hit.artist}" - "${hit.cleanTitle}" [${hit.album}]${hit.year ? ` (${hit.year})` : ""}, score ${hit.confidence}`);
    else console.log("[metadata] AcoustID: no recording");
    return hit;
  } catch (err) {
    failed();
    console.error("[metadata] AcoustID lookup error:", err);
    return null;
  }
}
