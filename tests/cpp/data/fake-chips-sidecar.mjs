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
    case "song/stream": case "yt/getStream": return;
    case "yt/getNext": {
      const v = p.videoId;
      if (v.startsWith("noauto") || v.startsWith("slow")) {
        const body = { result: { autoplay: null, suggestions: [2, 3, 4].map((n) => t(v + "_r" + n)), continuation: "", info: null, chips: [] } };
        return v.startsWith("slow") ? setTimeout(() => reply(msg.id, body), 400) : reply(msg.id, body);
      }
      if (v.startsWith("same")) {
        return reply(msg.id, { result: { autoplay: null, continuation: "", info: null, chips: [], suggestions: [
          t(v), { ...t(v + "_copy"), songId: "song-" + v }, t("heard-" + v),
          { ...t(v + "_gone"), source: "nosuchsource", playable: false }, t(v + "_ok")] } });
      }
      if (v.startsWith("mixed")) {
        return reply(msg.id, { result: { autoplay: null, suggestions: [], continuation: "", info: null, chips: [], mixed: true } });
      }
      const chips = v.startsWith("nochips") ? [] : [
        { label: "All", selected: true, playlistId: "RDAMVM" + v, params: "P0" },
        { label: "Discover", selected: false, playlistId: "RDATiXv" + v, params: "P1" },
        { label: "Romance", selected: false, playlistId: "RDATiXr" + v, params: "P2" },
      ];
      return reply(msg.id, { result: { autoplay: t(v + "_r1"), suggestions: [2, 3, 4].map((n) => t(v + "_r" + n)),
                                       continuation: "", info: { published: "info " + v }, chips } });
    }
    case "yt/getChipNext":
      return reply(msg.id, { result: { autoplay: t(p.playlistId + "_1"), suggestions: [2, 3, 4].map((n) => t(p.playlistId + "_" + n)),
                                       continuation: "ytm:" + p.playlistId, info: null, chips: [] } });
    case "source/related": {
      const v = p.track?.videoId ?? p.track?.id ?? "";
      const sc = (id) => ({ ...t(id), source: "soundcloud", pageUrl: "https://soundcloud.com/someone/" + id });
      if (String(v).startsWith("mixedauto"))
        return reply(msg.id, { result: { autoplay: sc(v + "_a"), suggestions: [sc(v + "_b")], continuation: "" } });
      return reply(msg.id, { result: { autoplay: null, continuation: "",
        suggestions: [{ ...sc(v + "_gone"), source: "nosuchsource", playable: false }, sc(v + "_b"), t(v + "_c")] } });
    }
    case "yt/nextContinuation":
      return reply(msg.id, { result: { suggestions: [5, 6, 7].map((n) => t(p.token.slice(4) + "_" + n)), continuation: "" } });
    default: return reply(msg.id, { result: {} });
  }
});
