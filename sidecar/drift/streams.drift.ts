import { beforeAll, describe, expect, it } from "vitest";
import { CK, STABLE_VIDEO, failure } from "./setup";
import { ensureYtdlp, downloadYtdlp } from "../src/ytdlp";
import { getEnv, setEnv } from "../src/env";
import { poTokenSession } from "../src/potoken";
import {
  fetchStreamUrl, fetchPlaylistTracks, invalidateStreamCache, mainSession, pickAudioFormat, runYtdlpStream, withVideoPot,
} from "../src/streams";

// One test per layer of the in-process path, so a red run names the layer that broke:
// PO token, YTMUSIC player, MWEB player, decipher and n, the tail probe; yt-dlp on its own.
const NON_MUSIC = "jNQXAC9IVRw";   // YTMUSIC says UNPLAYABLE for it; MWEB plays it

async function info(videoId: string, client: "YTMUSIC" | "MWEB") {
  const yt = await mainSession();
  const i = await yt.getBasicInfo(videoId, { client });
  const st = i.playability_status;
  expect(st?.status, failure(`${client} ${st?.status}: ${st?.reason ?? ""}`)).toBe("OK");
  const audio = (i.streaming_data?.adaptive_formats ?? []).filter((f: any) => f.has_audio && !f.has_video);
  expect(audio.length, `${client} sent no audio-only format`).toBeGreaterThan(0);
  return { yt, pick: pickAudioFormat(audio)! };
}

const nOf = (url: string) => /[?&]n=([^&]+)/.exec(url)?.[1];

describe("streams drift: in-process layers", () => {
  it("PO token: BotGuard mints a token", async () => {
    const pot = await poTokenSession();
    expect(pot, "no PO token session (see [potoken] in the log)").toBeTruthy();
    expect(pot!.visitorData).toBeTruthy();
    expect((await pot!.mint(STABLE_VIDEO)).length).toBeGreaterThan(20);
  });

  it("YTMUSIC player answers with audio formats", async () => {
    await info(STABLE_VIDEO, "YTMUSIC");
  });

  it("MWEB player answers with audio formats", async () => {
    await info(NON_MUSIC, "MWEB");
  });

  it("decipher and n produce a URL", async () => {
    const { yt, pick } = await info(STABLE_VIDEO, "YTMUSIC");
    const raw = pick.url ?? new URLSearchParams(pick.signature_cipher ?? pick.cipher ?? "").get("url") ?? "";
    const url = await pick.decipher(yt.session.player);
    expect(url, "decipher produced no url").toMatch(/^https?:\/\//);
    const before = nOf(raw), after = nOf(url);
    if (before) expect(after, "n is untransformed: the player's n function no longer runs").not.toBe(before);
  });

  it("tail probe: the last byte is readable with a video-bound token", async () => {
    const { yt, pick } = await info(STABLE_VIDEO, "YTMUSIC");
    const pot = await poTokenSession();
    expect(pot, "no PO token session").toBeTruthy();
    const url = withVideoPot(await pick.decipher(yt.session.player), await pot!.mint(STABLE_VIDEO));
    const clen = Number(/[?&]clen=(\d+)/.exec(url)?.[1] ?? 0);
    expect(clen, "url carries no clen").toBeGreaterThan(0);
    const r = await fetch(url, { headers: { Range: `bytes=${clen - 1}-${clen - 1}` } });
    r.body?.cancel?.();
    expect(r.status, "googlevideo walls the tail").toBe(206);
  });
});

describe("streams drift (yt-dlp)", () => {
  beforeAll(async () => {
    // MELO_DRIFT_YTDLP: a yt-dlp already on this machine, used as it is
    if (process.env.MELO_DRIFT_YTDLP) setEnv({ ...getEnv(), ytdlpPath: process.env.MELO_DRIFT_YTDLP });
    if (!ensureYtdlp() && !(await downloadYtdlp())) throw new Error("could not download yt-dlp");
  });

  it("yt-dlp resolves a stream on its own", async () => {
    invalidateStreamCache(STABLE_VIDEO);
    const r = await runYtdlpStream(STABLE_VIDEO, CK).catch((e: any) => {
      throw new Error(failure(String(e?.data?.ytdlp ?? e?.message ?? e)));
    });
    expect(r.ok).toBe(true);
    expect(String(r.url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/s\//);
  });

  // Seeded mixes are read from the mix panel: watch_next_feed is the related-
  // videos rail (shelves, Shorts carousels), so a mix read from it fills with
  // non-tracks. Live, because the failure is YouTube changing the route.
  it("opens a seeded mix from the mix panel, not the recommendations rail", async () => {
    const r: any = await fetchPlaylistTracks("RD" + STABLE_VIDEO);
    expect(r.ok, failure(r.error || "")).toBe(true);
    expect(r.tracks.length).toBeGreaterThan(5);

    // The panel starts with the seed itself; the sidebar never does. That is
    // the cheapest signal telling the two routes apart without asserting
    // anything about which songs YouTube picks today.
    expect(r.tracks[0]?.id).toBe(STABLE_VIDEO);

    // Every row is a playable video with a duration. The sidebar's shelves and
    // Shorts rails have neither, so this fails if the route regresses.
    const untitled = r.tracks.filter((t: any) => !t.title || !String(t.id).match(/^[\w-]{11}$/));
    expect(untitled, `rows that are not videos: ${JSON.stringify(untitled.slice(0, 3))}`)
      .toHaveLength(0);
  });

  it("resolves a stream URL end to end", async () => {
    invalidateStreamCache(STABLE_VIDEO);
    const r: any = await fetchStreamUrl(STABLE_VIDEO).catch((e: any) => ({ ok: false, error: String(e?.message ?? e) }));
    expect(r.ok, failure(r.error || "")).toBe(true);
    expect(String(r.url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/s\//);
    expect(r.title).toBeTruthy();
  });
});
