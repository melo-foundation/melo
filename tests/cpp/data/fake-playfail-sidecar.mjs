// tst_playfailure's sidecar: answers yt/getStream by video id, logs every request
// to $MELO_FAKE_LOG.
import { createInterface } from "readline";
import { appendFileSync } from "fs";
const log = process.env.MELO_FAKE_LOG;
let settings = { prefetchPercent: 0, crossfadeSeconds: 0, silenceSkip: false, ui: {} };
// set by fake/set: the picture yt/getVideoStream answers with, and how late the
// video and silence answers come
// next: yt/getNext's autoplay by video id, nextDelayMs: how late its answer comes by video id
// cpn: report/playback answers one
const fake = { videoUrl: "", videoDelayMs: 0, silenceDelayMs: 0, next: {}, nextDelayMs: {}, channelDelayMs: 0, radioDelayMs: 0, cpn: false };
const walls = {
  guestwall: [-32040, "YouTube is refusing guest playback from this address."],
  browserwall: [-32041, "YouTube is refusing playback from this address, even with your browser's account."],
  network: [-32030, "Network error"],
};
const reply = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  appendFileSync(log, JSON.stringify({ m: msg.method, p: msg.params ?? {} }) + "\n");
  if (msg.id === undefined) return;
  const p = msg.params ?? {};
  switch (msg.method) {
    case "settings/get": return reply(msg.id, { result: settings });
    case "settings/set": Object.assign(settings, p.patch ?? {}); return reply(msg.id, { result: settings });
    case "ytdlp/setChannel":
      settings.ytdlpChannel = p.channel;
      return setTimeout(() => reply(msg.id, { result: { ok: true } }), fake.channelDelayMs);
    // radio has nothing more to add
    case "radio/next": return setTimeout(() => reply(msg.id, { result: {} }), fake.radioDelayMs);
    case "yt/getStream": {
      // short<n>: a 2 s file said to be 100 s long, 6 s on a fresh resolve; dropped<n>: the
      // same, and the relay says it gave up on it; whole<n>: the 2 s file at its own length
      const kind = String(p.videoId).replace(/\d+$/, "");
      // quiet<n>: 30 s of silence said to be 100 s long, for a track that must keep playing
      if (kind === "quiet") return reply(msg.id, { result: { ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100 } });
      // hush<n>: 45 s of silence, past the first 30 s watchtime ping
      if (kind === "hush") return reply(msg.id, { result: { ok: true, url: process.env.MELO_FAKE_HUSH_URL, duration: 100 } });
      // slow<n>: the same, answered after 3 s, for a click made while a track loads
      if (kind === "slow")
        return setTimeout(() => reply(msg.id, { result: { ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100 } }), 3000);
      // wallonce<n>: the guest wall, then on a fresh resolve the quiet track
      if (kind === "wallonce" && p.fresh) return reply(msg.id, { result: { ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100 } });
      if (kind === "wallonce") return reply(msg.id, { error: { code: walls.guestwall[0], message: walls.guestwall[1] } });
      const url = p.fresh && kind !== "whole" ? process.env.MELO_FAKE_LONG_URL : process.env.MELO_FAKE_SHORT_URL;
      if (kind === "short" || kind === "whole" || kind === "dropped") {
        reply(msg.id, { result: { ok: true, url, duration: kind === "whole" ? 2 : 100 } });
        if (kind === "dropped")
          process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "stream/dropped", params: { url, videoId: p.videoId, at: 4321 } }) + "\n");
        return;
      }
      // broken<n>: a file that is not there, so the pipeline errors on every resolve
      if (kind === "broken") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "streams/stats", params: { line: "1 of 3 · walled 2" } }) + "\n");
        return reply(msg.id, { result: { ok: true, url: "file:///nonexistent/melo-broken.wav", duration: 100 } });
      }
      const w = walls[kind];
      if (w) return reply(msg.id, { error: { code: w[0], message: w[1] } });
      return reply(msg.id, { result: { ok: false, error: "This video is unavailable" } });
    }
    // pv<n>: a plugin track with audio and picture in one stream; pa<n>: audio only;
    // pf<n>: the plugin's resolve fails with its own user-facing line
    case "plugin/resolveStream": {
      if (String(p.trackId).startsWith("pv"))
        return reply(msg.id, { result: { ok: true, url: process.env.MELO_FAKE_MUXED_URL, duration: 30, video: true } });
      if (String(p.trackId).startsWith("pf"))
        return reply(msg.id, { result: { ok: false, error: "weebtube: your pass expired — reload the episode in weebtube.cc" } });
      return reply(msg.id, { result: { ok: true, url: process.env.MELO_FAKE_SHORT_URL, duration: 100 } });
    }
    case "fake/set": Object.assign(fake, p); return reply(msg.id, { result: fake });
    // with no videoUrl set, no answer names a picture
    case "yt/getVideoStream": {
      const result = fake.videoUrl ? { ok: true, videoId: p.videoId, url: fake.videoUrl, still: false } : {};
      return setTimeout(() => reply(msg.id, { result }), fake.videoDelayMs);
    }
    case "yt/getNext": {
      const v = String(p.videoId ?? ""), auto = fake.next[v];
      const result = auto ? { autoplay: { id: auto, title: "Track " + auto, duration: 100 }, suggestions: [], continuation: "" } : {};
      return setTimeout(() => reply(msg.id, { result }), fake.nextDelayMs[v] ?? 0);
    }
    case "report/playback": return reply(msg.id, { result: fake.cpn ? { cpn: "cpn-" + p.videoId } : {} });
    case "audio/detectSilence":
      return setTimeout(() => reply(msg.id, { result: { skipStart: 0, skipEnd: 0 } }), fake.silenceDelayMs);
    default: return reply(msg.id, { result: {} });
  }
});
