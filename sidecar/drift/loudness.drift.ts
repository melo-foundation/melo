import { describe, expect, it } from "vitest";
import { writeFileSync, appendFileSync, rmSync } from "fs";
import { join } from "path";
import { CK, DRIFT_DATA_DIR, failure } from "./setup";
import { fetchMusicSearch } from "../src/innertube";
import { mainSession, pickAudioFormat, playableInfo, withVideoPot, youtubeLoudness } from "../src/streams";
import { poTokenSession } from "../src/potoken";
import { measureLoudness, LoudnessUnavailable } from "../src/file-tags";

const QUERIES = [
  "Daft Punk Get Lucky", "Adele Hello", "Billie Eilish bad guy", "Metallica Enter Sandman",
  "Norah Jones Don't Know Why", "Glenn Gould Aria 1981", "Max Richter On the Nature of Daylight",
  "Skrillex Bangarang", "Miles Davis So What", "Pink Floyd Time",
];
const CHUNK = 4 << 20;
const MEDIAN_LU = 1.0;
const MAX_LU = 2.0;

interface Row {
  query: string; videoId: string; client: string; itag: number;
  loudnessDb?: number; lkfs?: number; perceptual?: number; used?: number; measured?: number;
  formats: string;
}
let canMeasure = true;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

async function fetchWhole(url: string, file: string): Promise<void> {
  const clen = Number(/[?&]clen=(\d+)/.exec(url)?.[1] ?? 0);
  expect(clen, "url carries no clen").toBeGreaterThan(0);
  writeFileSync(file, "");
  for (let at = 0; at < clen; at += CHUNK) {
    const r = await fetch(url, { headers: { Range: `bytes=${at}-${Math.min(at + CHUNK, clen) - 1}` } });
    expect(r.status, `googlevideo answered ${r.status} at byte ${at}`).toBe(206);
    appendFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
}

async function rowFor(query: string): Promise<Row> {
  const s = await fetchMusicSearch(query, ...CK, { type: "song" });
  const videoId = s.results[0]?.id;
  expect(videoId, `no song for "${query}"`).toBeTruthy();
  const yt = await mainSession();
  const played = await playableInfo(yt, videoId, "drift");
  if ("why" in played) throw new Error(failure(`${videoId}: ${played.why}`));
  const fmts = (played.info.streaming_data?.adaptive_formats ?? []).filter((f: any) => f.has_audio && !f.has_video);
  const pick = pickAudioFormat(fmts);
  expect(pick, `${videoId}: no audio-only format`).toBeTruthy();
  const row: Row = {
    query, videoId, client: played.client, itag: pick!.itag,
    loudnessDb: pick!.loudness_db, lkfs: pick!.track_absolute_loudness_lkfs,
    perceptual: played.info.player_config?.audio_config?.perceptual_loudness_db,
    used: youtubeLoudness(pick!),
    formats: fmts.map((f: any) => `${f.itag}:${f.track_absolute_loudness_lkfs?.toFixed(2) ?? "-"}`).join(" "),
  };
  if (!canMeasure) return row;
  const pot = await poTokenSession();
  expect(pot, "no PO token session").toBeTruthy();
  const url = withVideoPot(await pick!.decipher(yt.session.player), await pot!.mint(videoId));
  const file = join(DRIFT_DATA_DIR, `${videoId}.audio`);
  try {
    await fetchWhole(url, file);
    row.measured = (await measureLoudness(file))?.loudness;
  } catch (e) {
    if (!(e instanceof LoudnessUnavailable) && !/could not start/.test(String(e))) throw e;
    console.log(`not measured: ${String(e)}`);
    canMeasure = false;
  } finally {
    rmSync(file, { force: true });
  }
  return row;
}

describe("loudness drift", () => {
  it("YouTube's loudness of the played format matches the measured loudness", { retry: 0, timeout: 900_000 }, async (ctx) => {
    const rows: Row[] = [];
    const f = (v?: number) => (v === undefined ? "-" : v.toFixed(2));
    console.log("videoId client itag loudness_db track_absolute_loudness_lkfs perceptualLoudnessDb measured-I  # query\n" +
                "  itag:track_absolute_loudness_lkfs of every audio format");
    for (const q of QUERIES) {
      const r = await rowFor(q);
      rows.push(r);
      console.log(`${r.videoId} ${r.client} ${r.itag} ${f(r.loudnessDb)} ${f(r.lkfs)} ${f(r.perceptual)} ${f(r.measured)}  # ${r.query}\n` +
                  `  ${r.formats}`);
    }
    for (const r of rows) expect(r.used, `${r.videoId} (${r.query}) carries no loudness`).toBeDefined();
    if (!canMeasure) ctx.skip("no ffmpeg with ebur128: loudness checked present, not measured");
    expect(rows.every((r) => r.measured !== undefined), "a row was not measured").toBe(true);
    console.log(`median measured I ${f(median(rows.map((r) => r.measured!)))} LUFS`);
    const off = rows.map((r) => Math.abs(r.used! - r.measured!));
    expect(median(off), "median |youtubeLoudness - I|, LU").toBeLessThanOrEqual(MEDIAN_LU);
    expect(Math.max(...off), "largest |youtubeLoudness - I|, LU").toBeLessThanOrEqual(MAX_LU);
  });
});
