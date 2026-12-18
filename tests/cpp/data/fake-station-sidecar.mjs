import { createInterface } from "readline";
import { appendFileSync } from "fs";
const log = process.env.MELO_FAKE_LOG;
const settings = { prefetchPercent: 0, crossfadeSeconds: 0, silenceSkip: false, ui: {} };
const t = (id, source) => ({ id, title: "Track " + id, channel: "C", duration: 100, thumbnail: "", ...(source ? { source } : {}) });
const sc = (id) => t(id, "soundcloud");
const reply = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
const GONE = { code: -32050, message: "SoundCloud is turned off. Turn it on in Settings → Sources." };
const batch = (seed, n) => [1, 2, 3, 4, 5].map((k) => sc(`${seed}_st${5 * (n - 1) + k}`));
createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  appendFileSync(log, JSON.stringify({ m: msg.method, p: msg.params ?? {} }) + "\n");
  if (msg.id === undefined) return;
  const p = msg.params ?? {};
  const answer = (result) => reply(msg.id, { result });
  switch (msg.method) {
    case "settings/get": return answer(settings);
    case "settings/set": Object.assign(settings, p.patch ?? {}); return answer(settings);
    case "song/stream": case "yt/getStream": case "plugin/resolveStream": return;
    case "yt/getNext": {
      const v = p.videoId;
      const chips = v.includes("chip") ? [{ label: "All", selected: true }, { label: "Discover", playlistId: "RDAT" + v }] : [];
      if (p.suggest === true && (settings.suggestionsMode === "order" || settings.suggestionsMode === "unified"))
        return answer({ autoplay: null, suggestions: [], continuation: "", info: { published: "info " + v }, chips, mixed: true });
      return answer({ autoplay: t(v + "_r1"), suggestions: [2, 3, 4].map((n) => t(v + "_r" + n)),
                      continuation: "", info: { published: "info " + v }, chips });
    }
    case "source/related": {
      const id = p.track?.id ?? "";
      if (p.prefetch === true) return answer({});
      if (id.startsWith("fail")) return reply(msg.id, { error: { code: -32000, message: "no source answered" } });
      if (p.continuation)
        return answer({ autoplay: null, suggestions: [5, 6].map((n) => sc(id + "_s" + n)), continuation: "" });
      return answer({ autoplay: sc(id + "_s1"), suggestions: [2, 3, 4].map((n) => sc(id + "_s" + n)),
                      continuation: id.startsWith("more") ? "c:" + id : "" });
    }
    case "source/station": {
      const id = p.track?.id ?? "";
      if (id.startsWith("gone")) return reply(msg.id, { error: GONE });
      if (id.startsWith("nothing"))
        return answer({ ok: false, error: "No tracks found", code: -32051, tracks: [], continuation: "" });
      if (id.startsWith("nosource")) return reply(msg.id, { error: { code: -32051, message: "no source makes stations" } });
      if (id.startsWith("empty")) return answer({ ok: true, tracks: batch(id, 1), continuation: "e:" + id });
      if (id.startsWith("unplay")) return answer({ ok: true, tracks: batch(id, 1), continuation: "u:" + id });
      if (id.startsWith("short")) return answer({ ok: true, tracks: batch(id, 1), continuation: "" });
      const body = { ok: true, tracks: batch(id, 1), continuation: "c1:" + id };
      if (id.startsWith("slow")) return setTimeout(() => answer(body), 300);
      return answer(body);
    }
    case "source/stationMore": {
      const c = p.continuation ?? "";
      if (c.startsWith("e:")) return answer({ ok: true, tracks: [], continuation: c });
      if (c.startsWith("u:"))
        return answer({ ok: true, tracks: batch(c.slice(2), 2).map((r) => ({ ...r, playable: false })), continuation: c });
      const m = /^c(\d+):(.*)$/.exec(c);
      if (!m) return answer({ ok: false, error: "No tracks found", tracks: [], continuation: "" });
      if (m[2].startsWith("goesaway")) return reply(msg.id, { error: GONE });
      const n = Number(m[1]) + 1;
      const body = { ok: true, tracks: batch(m[2], n), continuation: `c${n}:${m[2]}` };
      if (m[2].startsWith("lag")) return setTimeout(() => answer(body), 800);
      return answer(body);
    }
    case "radio/start": {
      const seed = (p.playlistId ?? "").replace(/^RDAMVM/, "");
      return answer({ ok: true, tracks: [seed, seed + "_y1", seed + "_y2"].map((id) => t(id)), startIndex: 0 });
    }
    case "radio/nextBatch": return setTimeout(() => answer({ ok: true, tracks: [t("yb1"), t("yb2")] }), 800);
    case "radio/next": return answer({ ok: true, track: t("yn1") });
    case "test/secret":
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "secrets/set", params: { account: "jf/password", value: "pw" } }) + "\n");
      return answer({});
    default: return answer({});
  }
});
