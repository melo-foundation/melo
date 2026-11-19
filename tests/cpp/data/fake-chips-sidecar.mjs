// tst_queuechips' sidecar: suggestions with YouTube Music's Up next chips, a
// chip's list and its continuation, by id; streams never answer. Logs every
// request to $MELO_FAKE_LOG.
import { createInterface } from "readline";
import { appendFileSync } from "fs";
const log = process.env.MELO_FAKE_LOG;
const settings = { prefetchPercent: 0, crossfadeSeconds: 0, silenceSkip: false, ui: {} };
const t = (id) => ({ id, title: "Track " + id, channel: "C", duration: 100, thumbnail: "" });
const reply = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  appendFileSync(log, JSON.stringify({ m: msg.method, p: msg.params ?? {} }) + "\n");
  if (msg.id === undefined) return;
  const p = msg.params ?? {};
  switch (msg.method) {
    case "settings/get": return reply(msg.id, { result: settings });
    case "settings/set": Object.assign(settings, p.patch ?? {}); return reply(msg.id, { result: settings });
    case "yt/getStream": return;   // the track stays loading
    // <id>_r1 the autoplay, _r2.._r4 the rest; nochips<n> has none
    case "yt/getNext": {
      const v = p.videoId;
      const chips = v.startsWith("nochips") ? [] : [
        { label: "All", selected: true, playlistId: "RDAMVM" + v, params: "P0" },
        { label: "Discover", selected: false, playlistId: "RDATiXv" + v, params: "P1" },
        { label: "Romance", selected: false, playlistId: "RDATiXr" + v, params: "P2" },
      ];
      return reply(msg.id, { result: { autoplay: t(v + "_r1"), suggestions: [2, 3, 4].map((n) => t(v + "_r" + n)),
                                       continuation: "", info: { published: "info " + v }, chips } });
    }
    // <playlistId>_1 the autoplay, _2.._4 the rest, then one more page
    case "yt/getChipNext":
      return reply(msg.id, { result: { autoplay: t(p.playlistId + "_1"), suggestions: [2, 3, 4].map((n) => t(p.playlistId + "_" + n)),
                                       continuation: "ytm:" + p.playlistId, info: null, chips: [] } });
    case "yt/nextContinuation":
      return reply(msg.id, { result: { suggestions: [5, 6, 7].map((n) => t(p.token.slice(4) + "_" + n)), continuation: "" } });
    default: return reply(msg.id, { result: {} });
  }
});
