import { createInterface } from "readline";
import { appendFileSync, closeSync, createReadStream, existsSync, mkdirSync, openSync, readSync, rmSync, statSync } from "fs";
import { createServer } from "http";
import { fileURLToPath } from "url";
import { tmpdir } from "os";
import { join } from "path";
const log = process.env.MELO_FAKE_LOG;
let settings = { prefetchPercent: 0, crossfadeSeconds: 0, silenceSkip: false, ui: {} };
const fake = { videoUrl: "", videoDelayMs: 0, silenceDelayMs: 0, silence: null, radio: false, levels: {}, failStream: {},
               listen: [], heardKeeps: false, heardFails: false, noDuration: [],
               copyAs: {}, segments: {}, segmentsDelayMs: 0, channels: {},
               channelDelayMs: 0, radioDelayMs: 0, reportAs: {}, reportAsPick: {}, keepReporting: false, cpn: false,
               offsets: {}, pickDelayMs: 0, pickAs: {}, httpDelayMs: 0,
               httpFirstOnly: false, httpBreakAfterMs: 0, pictures: {}, pickMap: [], pictureDelayMs: 0,
               measuredNotice: false, next: {}, nextDelayMs: {}, upgrade: {}, expired: false };
const refused = new Set();
let resolves = 0;
const asked = new Set();
const web = createServer((req, res) => {
  const path = String(req.url), file = decodeURIComponent(path.slice(1).replace(/\?.*/, ""));
  appendFileSync(log, JSON.stringify({ m: "http", p: { userAgent: req.headers["user-agent"] ?? "" } }) + "\n");
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  if (refused.has(path)) { res.writeHead(503); res.end(); return; }
  if (fake.expired === "all" || (fake.expired && !/[?&]fresh=/.test(path))) { res.writeHead(403); res.end(); return; }
  const late = !fake.httpFirstOnly || !asked.has(file);
  asked.add(file);
  setTimeout(() => {
    const size = statSync(file).size;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    const from = m ? Number(m[1]) : 0, to = m && m[2] ? Number(m[2]) : size - 1;
    res.writeHead(m ? 206 : 200, { "Content-Type": "audio/x-wav", "Accept-Ranges": "bytes", "Content-Length": to - from + 1,
                                   ...(m ? { "Content-Range": `bytes ${from}-${to}/${size}` } : {}) });
    if (!(fake.httpBreakAfterMs > 0 && from > 0)) { createReadStream(file, { start: from, end: to }).pipe(res); return; }
    const breakAt = Date.now() + fake.httpBreakAfterMs;
    const rate = 2 * 48000 * 4, step = rate / 10;
    let at = from;
    const t = setInterval(() => {
      if (at > to) { clearInterval(t); res.end(); return; }
      if (Date.now() >= breakAt) { clearInterval(t); fake.httpBreakAfterMs = 0; refused.add(path); res.socket?.destroy(); return; }
      const n = Math.min(step, to + 1 - at);
      const chunk = Buffer.alloc(n);
      const fd = openSync(file, "r");
      readSync(fd, chunk, 0, n, at);
      closeSync(fd);
      res.write(chunk);
      at += n;
    }, 100);
    res.on("close", () => clearInterval(t));
  }, late ? fake.httpDelayMs : 0);
});
web.listen(0, "127.0.0.1");
web.unref();
const served = (url, fresh) => `http://127.0.0.1:${web.address().port}/${encodeURIComponent(fileURLToPath(url))}`
  + (fresh ? `?fresh=${++resolves}` : "");
const heard = process.env.XDG_RUNTIME_DIR ? join(process.env.XDG_RUNTIME_DIR, "melo-heard")
  : join(tmpdir(), `melo-heard-${process.getuid?.() ?? 0}`);
const walls = {
  guestwall: [-32040, "YouTube is refusing guest playback from this address."],
  browserwall: [-32041, "YouTube is refusing playback from this address, even with your browser's account."],
  network: [-32030, "Network error"],
};
const BROKEN = "file:///nonexistent/melo-broken.wav";
const write = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
const reply = (id, body) => write({ id, ...body });
const notice = (method, params) => write({ method, params });
const dropped = (url, videoId) => notice("stream/dropped", { url, videoId, at: 4321 });
const youtube = (videoId, fresh) => {
  if (/^web[a-z]/.test(String(videoId))) {
    const a = youtube(String(videoId).slice(3), fresh), r = a.body.result;
    if (r?.url) a.body.result = { ...r, url: served(r.url, fresh) };
    return a;
  }
  const kind = String(videoId).replace(/\d+$/, "");
  if (kind === "quiet") return { body: { result: { ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100 } } };
  const lossless = { alb: [process.env.MELO_FAKE_ALBUM_URL, 48000, 2], lp: [process.env.MELO_FAKE_LP_URL, 48000, 6],
                     sc: [process.env.MELO_FAKE_LP_URL, 48000, 6],
                     ten: [process.env.MELO_FAKE_TEN_URL, 48000, 10], hrten: [process.env.MELO_FAKE_HRTEN_URL, 96000, 10],
                     clk: [process.env.MELO_FAKE_CLK_URL, 48000, 12], clkd: [process.env.MELO_FAKE_CLKD_URL, 48000, 14],
                     burst: [process.env.MELO_FAKE_BURST_URL, 48000, 10],
                     noise: [process.env.MELO_FAKE_NOISE_URL, 8000, 30],
                     tail: [process.env.MELO_FAKE_TAIL_URL, 8000, 45],
                     hr: [process.env.MELO_FAKE_HIRES_URL, 96000, 2] }[kind];
  if (kind === "soft")
    return { body: { result: { ok: true, url: process.env.MELO_FAKE_SOFT_URL, duration: 6,
                               quality: { codec: "opus", bitrate: 130, sampleRate: 48000, estimated: true } } } };
  if (lossless)
    return { body: { result: { ok: true, url: lossless[0], duration: lossless[2],
                               quality: { codec: "flac", sampleRate: lossless[1], lossless: true, estimated: false } } } };
  if (kind === "mp3x")
    return { body: { result: { ok: true, url: process.env.MELO_FAKE_MP3_URL, duration: 4,
                               quality: { codec: "aac", bitrate: 256, sampleRate: 44100, estimated: true } } } };
  if (kind === "est")
    return { body: { result: { ok: true, url: process.env.MELO_FAKE_EST_URL, duration: 2,
                               quality: { codec: "flac", sampleRate: 44100, lossless: true, estimated: true } } } };
  if (kind === "expire")
    return { body: { result: { ok: true, url: served(process.env.MELO_FAKE_QUIET_URL, fresh), duration: 30 } } };
  if (kind === "slow") return { delayMs: 3000, body: { result: { ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100 } } };
  if (kind === "wallonce" && fresh) return { body: { result: { ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100 } } };
  if (kind === "wallonce") return { body: { error: { code: walls.guestwall[0], message: walls.guestwall[1] } } };
  const url = fresh && kind !== "whole" ? process.env.MELO_FAKE_LONG_URL : process.env.MELO_FAKE_SHORT_URL;
  if (kind === "short" || kind === "whole" || kind === "dropped")
    return { body: { result: { ok: true, url, duration: kind === "whole" ? 2 : 100 } },
             after: kind === "dropped" ? () => dropped(url, videoId) : undefined };
  if (kind === "broken")
    return { before: () => notice("streams/stats", { line: "1 of 3 · walled 2" }),
             body: { result: { ok: true, url: BROKEN, duration: 100 } } };
  const w = walls[kind];
  if (w) return { body: { error: { code: w[0], message: w[1] } } };
  return { body: { result: { ok: false, error: "This video is unavailable" } } };
};
const plugin = (trackId) => {
  const id = String(trackId);
  if (id.startsWith("pq")) return { body: { result: { ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100 } } };
  if (id.startsWith("pv")) return { body: { result: { ok: true, url: process.env.MELO_FAKE_MUXED_URL, duration: 30, video: true } } };
  if (id.startsWith("poff"))
    return { body: { error: { code: -32050, message: "SoundCloud is turned off. Turn it on in Settings → Sources." } } };
  if (id.startsWith("pempty")) return { body: { result: { ok: true, url: "", duration: 100 } } };
  if (id.startsWith("pw")) {
    const url = served(process.env.MELO_FAKE_LP_URL);
    if (id.startsWith("pwlong")) return { body: { result: { ok: true, url, duration: 1300 } } };
    if (id.startsWith("pwshort"))
      return { body: { result: { ok: true, url: served(process.env.MELO_FAKE_QUIET_URL), duration: 100 } } };
    return { body: { result: { ok: true, url, duration: 6, ...(id.startsWith("pwvid") ? { video: true } : {}) } } };
  }
  if (id.startsWith("pl")) return { body: { result: { ok: true, url: process.env.MELO_FAKE_LP_URL, duration: 6 } } };
  if (id.startsWith("pf"))
    return { body: { result: { ok: false, error: "weebtube: your pass expired — reload the episode in weebtube.cc" } } };
  return { body: { result: { ok: true, url: process.env.MELO_FAKE_SHORT_URL, duration: 100 } } };
};
const send = (id, a) => {
  if (a.delayMs) return setTimeout(() => send(id, { ...a, delayMs: 0 }), a.delayMs);
  a.before?.(); reply(id, a.body); a.after?.();
};
const NAMES = { downloaded: "Downloaded", youtube: "YouTube", fakesrc: "FakeTube" };
const copyOf = (key) => {
  const at = key.indexOf(":");
  const source = key.slice(0, at);
  return { key, kind: source === "downloaded" ? "file" : "stream", source, id: key.slice(at + 1), name: NAMES[source] ?? source,
           rev: `${key}@1` };
};
const QUALITY = { youtube: { codec: "opus", bitrate: 130, sampleRate: 48000, estimated: true },
                  downloaded: { codec: "flac", sampleRate: 44100, lossless: true } };
const withCopy = (r, key) => {
  const copy = copyOf(key), stated = r.quality ?? QUALITY[copy.source], levels = fake.levels?.[key];
  const q = levels ? { ...(stated ?? { estimated: true }), ...levels } : stated;
  return { ...r, copy, ...(q ? { quality: q } : {}) };
};
const shift = { start: 0, edge: 60, title: "", growFrom: 0 };
const edgeNow = () => shift.edge + (shift.growFrom ? (Date.now() - shift.growFrom) / 1000 : 0);
const reading = (from) => {
  const edge = edgeNow();
  const at = from === undefined ? Math.max(shift.start, edge - 2) : Math.max(shift.start, Math.min(edge, from));
  return { url: process.env.MELO_FAKE_QUIET_URL, from: at * 16000, at, rate: 8000, start: shift.start, edge };
};
const ladder = ["twocopy", "retryonce", "dropcopy", "dropfail", "fallerr", "dropbroke", "cutcopy"];
const songStream = (p) => {
  const sid = String(p.track?.id ?? "");
  if (/^slow[a-z]/.test(sid)) {
    const a = songStream({ ...p, track: { ...p.track, id: sid.slice(4) } });
    return p.fresh || p.exclude?.length ? a : { ...a, delayMs: 3000 };
  }
  const t = p.track ?? {};
  const id = String(t.id ?? "");
  const exclude = p.exclude ?? [];
  const kind = id.replace(/\d+$/, "");
  if (fake.failStream?.[id] > 0) {
    fake.failStream[id]--;
    return { body: { result: { ok: false, error: "This video is unavailable" } } };
  }
  if (ladder.includes(kind)) {
    if (exclude.includes("youtube:" + id)) {
      if (kind === "dropfail") return { body: { result: { ok: false, error: "weebtube: your pass expired", source: "weebtube" } } };
      if (kind === "fallerr")
        return { body: { error: { code: -32050, message: "SoundCloud is turned off. Turn it on in Settings → Sources.",
                                  data: { source: "soundcloud" } } } };
      if (kind === "dropbroke")
        return { body: { result: withCopy({ ok: true, url: BROKEN, duration: 100, more: false, tried: [] },
                                          fake.copyAs[id] ?? "downloaded:" + id) } };
      return { body: { result: withCopy({ ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100, offline: true,
                                          more: false, tried: [] }, fake.copyAs[id] ?? "downloaded:" + id) } };
    }
    if (kind === "cutcopy")
      return { body: { result: withCopy({ ok: true, url: process.env.MELO_FAKE_CUT_URL, duration: 40, more: true, tried: [] },
                                        "youtube:" + id) } };
    const dropping = kind === "dropcopy" || kind === "dropfail" || kind === "dropbroke";
    const url = dropping ? process.env.MELO_FAKE_LONG_URL
      : kind === "retryonce" && p.fresh ? process.env.MELO_FAKE_QUIET_URL : BROKEN;
    return { body: { result: withCopy({ ok: true, url, duration: 100, more: true, tried: [] }, "youtube:" + id) },
             after: dropping ? () => dropped(url, id) : undefined };
  }
  if (/^pcut/.test(id)) {
    const key = `fakesrc:${id}`;
    if (exclude.includes(key))
      return { body: { result: withCopy({ ok: true, url: process.env.MELO_FAKE_QUIET_URL, duration: 100, more: false, tried: [] },
                                        "downloaded:" + id) } };
    const url = served(id.startsWith("pcutfresh") && p.fresh ? process.env.MELO_FAKE_QUIET_URL : process.env.MELO_FAKE_SHORT_URL);
    return { body: { result: withCopy({ ok: true, url, duration: 100, more: !id.startsWith("pcutone"), tried: [] }, key) } };
  }
  if (kind === "live") {
    const r = reading();
    return { body: { result: withCopy({ ok: true, url: r.url, live: true, more: false, tried: [],
                                        timeshift: { source: `http://station.example/${id}`, from: r.from, at: r.at, rate: r.rate,
                                                     start: r.start, edge: r.edge } }, `fakesrc:${id}`) } };
  }
  if (kind === "lateliv") {
    const url = process.env.MELO_FAKE_QUIET_URL;
    return { body: { result: withCopy({ ok: true, url, more: false, tried: [] }, `fakesrc:${id}`) },
             after: () => setTimeout(() => notice("stream/live", { url }), 500) };
  }
  if (kind === "marked")
    return { body: { result: withCopy({ ok: true, url: process.env.MELO_FAKE_QUIET_URL, live: true, more: false, tried: [] },
                                      `fakesrc:${id}`) } };
  if (kind === "bare")
    return { body: { result: { ok: true, url: process.env.MELO_FAKE_HIRES_URL, duration: 2, more: false, tried: [] } } };
  if (kind === "real") {
    const b = String(p.pick ?? "").startsWith("soundcloud:");
    return { body: { result: withCopy({ ok: true, url: process.env[b ? "MELO_SWITCH_B_URL" : "MELO_SWITCH_A_URL"], duration: 200,
                                        more: false, tried: [] }, b ? p.pick : `youtube:${id}`) } };
  }
  if (kind === "realsc")
    return { body: { result: withCopy({ ok: true, url: process.env.MELO_SWITCH_B_URL, more: false, tried: [] },
                                      `soundcloud:${id}`) } };
  const fromPlugin = t.source && t.source !== "youtube" && !id.startsWith("local-");
  const pick = String(p.pick ?? "").replace(/^link:/, "");
  const picked = pick ? pick.slice(pick.indexOf(":") + 1) : id;
  const a = fromPlugin ? plugin(id) : youtube(picked, p.fresh);
  const r = a.body.result;
  if (r?.ok) a.body.result = withCopy({ ...r, more: false, tried: [], ...(fake.listen.includes(id) ? { listen: true } : {}) },
                                     fake.pickAs[p.pick] || p.pick || fake.copyAs[id] || `${fromPlugin ? t.source : "youtube"}:${id}`);
  if (r?.ok && fake.noDuration.includes(id)) delete a.body.result.duration;
  if (r?.ok && fake.channels[id]) a.body.result.channel = fake.channels[id];
  const reportAs = (p.pick && fake.reportAsPick[p.pick])
    || (fake.keepReporting && p.reporting && !String(p.pick ?? "").startsWith("youtube:") ? p.reporting : "") || fake.reportAs[id];
  if (r?.ok && reportAs) a.body.result.reportAs = reportAs;
  if (r?.ok && p.from && p.pick && fake.offsets[p.pick] !== undefined) a.body.result.offset = fake.offsets[p.pick];
  if (r?.ok && !p.pick && (p.fast || p.prefetch) && fake.upgrade[id]) a.body.result.upgrade = fake.upgrade[id];
  if (p.pick && fake.pickDelayMs) a.delayMs = fake.pickDelayMs;
  return a;
};
const urls = (v) => typeof v === "string" && v.startsWith("$")
  ? (v === "$clip" ? fake.videoUrl : process.env[`MELO_FAKE_${v.slice(1).toUpperCase()}_URL`] ?? "")
  : Array.isArray(v) ? v.map(urls) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, urls(x)])) : v;
const ownPicture = (p, id) => {
  const source = String(p.track?.source ?? "");
  return fake.videoUrl && (source === "" || source === "youtube") && !id.startsWith("local-")
    ? { ok: true, key: "youtube:" + id, kind: "copy", source: "youtube", name: "YouTube", url: "$clip", map: [{ from: 0, to: 0, videoAt: 0 }] }
    : { ok: false };
};
const songPicture = (p) => {
  const id = String(p.track?.id ?? ""), queue = fake.pictures[id];
  const answer = p.pick ? { ok: true, key: p.pick, kind: "link", source: "youtube", name: "YouTube", url: "$clip", map: fake.pickMap }
    : p.offline ? { ok: false } : !queue?.length ? ownPicture(p, id) : queue.length > 1 ? queue.shift() : queue[0];
  return { ...urls(answer), songId: "song:" + id };
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  const file = msg.method === "song/heard" ? String(msg.params?.file ?? "") : "";
  const there = file !== "" && existsSync(file);
  const sent = file ? { exists: there, bytes: there ? statSync(file).size : 0 } : {};
  if (there && !fake.heardKeeps) rmSync(file, { force: true });
  appendFileSync(log, JSON.stringify({ m: msg.method, p: msg.params ?? {}, ...sent }) + "\n");
  if (msg.id === undefined) return;
  const p = msg.params ?? {};
  switch (msg.method) {
    case "settings/get": return reply(msg.id, { result: settings });
    case "settings/set": Object.assign(settings, p.patch ?? {}); return reply(msg.id, { result: settings });
    case "ytdlp/setChannel":
      settings.ytdlpChannel = p.channel;
      return setTimeout(() => reply(msg.id, { result: { ok: true } }), fake.channelDelayMs);
    case "song/stream": return send(msg.id, songStream(p));
    case "yt/getStream": return send(msg.id, youtube(p.videoId, p.fresh));
    case "plugin/resolveStream": return send(msg.id, plugin(p.trackId));
    case "fake/set":
      Object.assign(fake, p);
      if ("httpBreakAfterMs" in p) refused.clear();
      if ("httpFirstOnly" in p) asked.clear();
      if (fake.listen.length) try { mkdirSync(heard, { mode: 0o700 }); } catch {}
      return reply(msg.id, { result: fake });
    case "fake/drop": dropped(p.url, p.videoId); return reply(msg.id, { result: {} });
    case "fake/notice": notice(p.method, p.params ?? {}); return reply(msg.id, { result: {} });
    case "song/picture": {
      const own = !p.pick && !fake.pictures[String(p.track?.id ?? "")]?.length;
      return setTimeout(() => reply(msg.id, { result: songPicture(p) }), own ? fake.videoDelayMs : fake.pictureDelayMs);
    }
    case "song/measured":
      if (fake.measuredNotice) notice("song/pictureChanged", { songId: "song:" + String(p.track?.id ?? "") });
      return reply(msg.id, { result: { ok: true, changed: true } });
    case "song/videoMap": return reply(msg.id, { result: { ok: true, state: "linked" } });
    case "report/playback": return reply(msg.id, { result: fake.cpn ? { cpn: "cpn-" + p.videoId } : {} });
    case "yt/getNext": {
      const v = String(p.videoId ?? ""), auto = fake.next[v];
      const result = auto ? { autoplay: { id: auto, title: "Track " + auto, duration: 100 }, suggestions: [], continuation: "" } : {};
      return setTimeout(() => reply(msg.id, { result }), fake.nextDelayMs[v] ?? 0);
    }
    case "radio/nextBatch": return reply(msg.id, { result: fake.radio ? { ok: true, tracks: [] } : {} });
    case "plays/add": case "plays/progress": case "plays/end": return reply(msg.id, { result: { ok: true } });
    case "song/heard":
      return reply(msg.id, fake.heardFails ? { error: { code: -32000, message: "No print" } } : { result: { ok: true } });
    case "radio/next": return setTimeout(() => reply(msg.id, { result: {} }), fake.radioDelayMs);
    case "library/downloadTrack":
      if (p.copy === "youtube:busy") return reply(msg.id, { error: { code: -32000, message: "This song is already downloading" } });
      return reply(msg.id, { result: { jobId: "dl-fake" } });
    case "library/createPlaylist": case "library/addTrackToPlaylist":
      if (String(p.trackId ?? p.track?.id ?? "").startsWith("nocopy:"))
        return reply(msg.id, { error: { code: -32000, message: "This song has no copy to add" } });
      return reply(msg.id, { result: {} });
    case "sponsorblock/segments":
      return setTimeout(() => reply(msg.id, { result: { segments: fake.segments[p.videoId] ?? [] } }), fake.segmentsDelayMs);
    case "fake/shift": {
      const { grow, ...rest } = p;
      if (grow !== undefined) { shift.edge = edgeNow(); shift.growFrom = grow ? Date.now() : 0; }
      Object.assign(shift, rest);
      return reply(msg.id, { result: shift });
    }
    case "timeshift/open": return reply(msg.id, { result: reading(typeof p.from === "number" ? p.from : undefined) });
    case "timeshift/state": return reply(msg.id, { result: { rate: 8000, start: shift.start, edge: edgeNow(), title: shift.title, gaps: 0,
                                                             ...(typeof p.from === "number" ? { fromAt: p.from / 16000 } : {}) } });
    case "timeshift/close": return reply(msg.id, { result: {} });
    case "audio/detectSilence":
      return setTimeout(() => reply(msg.id, { result: fake.silence ?? { skipStart: 0, skipEnd: 0 } }), fake.silenceDelayMs);
    default: return reply(msg.id, { result: {} });
  }
});
