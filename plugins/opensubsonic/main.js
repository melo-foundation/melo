import { md5 } from "./md5.js";

const API_VERSION = "1.16.1";
const CLIENT = "melo";
const PAGE = 50;
const LIST_PAGE = 500;
const HOME_SHELF = 20;
const ARTIST_SONGS = 20;
const ARTIST_ALBUMS_READ = 3;
const COVER_SIZE = 600;
const ID_PREFIX = "subsonic:";
const REPLAYGAIN_REFERENCE = -18;

const CODECS = {
  flac: "flac", mp3: "mp3", opus: "opus", ogg: "vorbis", oga: "vorbis",
  m4a: "aac", mp4: "aac", aac: "aac", wav: "wav", aif: "aiff", aiff: "aiff", wv: "wavpack",
  ape: "ape", tak: "tak", tta: "tta", mpc: "musepack", wma: "wma", dsf: "dsd", dff: "dsd",
};
const LOSSLESS = new Set(["flac", "alac", "wav", "aiff", "wavpack", "ape", "tak", "tta", "dsd"]);
const TRANSCODE = {
  flac: { profiles: [{ container: "flac", audioCodec: "flac" }, { container: "ogg", audioCodec: "opus" }] },
  opus: { profiles: [{ container: "ogg", audioCodec: "opus" }] },
};
const STREAM_OF = { flac: { ext: "flac", mime: "audio/flac" }, opus: { ext: "opus", mime: "audio/ogg" } };
const CONVERTED_TYPE = { flac: /^audio\/(x-)?flac$/, opus: /^audio\/(ogg|opus)$/ };
const MP4 = new Set(["m4a", "mp4"]);
const AAC_MAX_KBPS = 576;
const REFUSED = new Set([40, 41, 44]);

const text = (v) => (typeof v === "string" ? v : "");
const needs = (setting, message) => Object.assign(new Error(message), { setting });
const number = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function salt() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const isMp4 = (song) => MP4.has(text(song.suffix).toLowerCase());

const mp4Guess = (song) => ((number(song.bitRate) ?? 0) > AAC_MAX_KBPS && (number(song.bitDepth) ?? 0) > 0 ? "alac" : "aac");

export function qualityOf(song, mp4Codec) {
  const q = {};
  const suffix = text(song.suffix).toLowerCase();
  const codec = isMp4(song) ? mp4Codec || mp4Guess(song) : CODECS[suffix];
  if (codec) q.codec = codec;
  const put = (key, value) => { if (value !== undefined) q[key] = value; };
  put("bitrate", number(song.bitRate));
  put("sampleRate", number(song.samplingRate));
  put("channels", number(song.channelCount));
  if ((number(song.bitDepth) ?? 0) > 0 && LOSSLESS.has(codec)) q.bitDepth = song.bitDepth;
  if (codec) q.lossless = LOSSLESS.has(codec);
  const rg = song.replayGain && typeof song.replayGain === "object" ? song.replayGain : {};
  const level = (gain, peak) => {
    const g = number(gain), p = number(peak);
    return g === undefined || (g === 0 && !p) ? {} : { loudness: REPLAYGAIN_REFERENCE - g, peak: p || undefined };
  };
  const track = level(rg.trackGain, rg.trackPeak), album = level(rg.albumGain, rg.albumPeak);
  put("loudness", track.loudness);
  put("peak", track.peak);
  put("albumLoudness", album.loudness);
  put("albumPeak", album.peak);
  q.estimated = false;
  return q;
}

function unanswered(e) {
  const code = typeof e?.cause?.code === "string" && /^[A-Z_]+$/.test(e.cause.code) ? ` (${e.cause.code})` : "";
  return new Error(`Subsonic: the server did not answer${code}`);
}

export default function activate(melo) {
  const setting = (key) => text(melo.settings?.get(key)).trim();

  function base() {
    if (!setting("server")) throw needs("server", "Subsonic: no server set.");
    let u;
    try { u = new URL(setting("server")); } catch { u = null; }
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) throw needs("server", "Subsonic: not a server address.");
    if (u.username || u.password) throw needs("server", "Subsonic: put the user and password in their own fields.");
    u.search = "";
    u.hash = "";
    return u;
  }

  const restRoot = (u) => `${u.pathname.replace(/\/+$/, "")}/rest/`;

  function methodUrl(method, params = {}) {
    const u = base();
    u.pathname = restRoot(u) + method;
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    return u;
  }

  function signed(u) {
    const q = u.searchParams;
    q.set("v", API_VERSION);
    q.set("c", CLIENT);
    q.set("f", "json");
    const rawKey = melo.settings?.get("apiKey"), rawPassword = melo.settings?.get("password");
    const apiKey = setting("apiKey");
    if (!apiKey && !text(rawPassword) && (rawKey === undefined || rawPassword === undefined))
      throw new Error("Subsonic: the keyring has not answered yet. Unlock it, then try again.");
    if (apiKey) {
      q.set("apiKey", apiKey);
    } else {
      if (!setting("user")) throw needs("user", "Subsonic: no user set.");
      const s = salt();
      q.set("u", setting("user"));
      q.set("t", md5(text(melo.settings?.get("password")) + s));
      q.set("s", s);
    }
    return u;
  }

  function redacted(message, u) {
    const secrets = [u.searchParams.get("t"), u.searchParams.get("s"), u.searchParams.get("apiKey"),
                     text(melo.settings?.get("password"))].filter((x) => x);
    const spellings = secrets.flatMap((x) => [x, encodeURIComponent(x), new URLSearchParams({ k: x }).toString().slice(2)]);
    return [...new Set(spellings)].sort((a, b) => b.length - a.length).reduce((m, x) => m.split(x).join("…"), message);
  }

  let refused = null;
  const attempt = () => JSON.stringify([setting("server"), setting("user"), text(melo.settings?.get("password")), setting("apiKey")]);
  function unlessRefused() {
    const tried = attempt();
    if (refused?.tried === tried) throw needs(refused.setting, refused.message);
    return tried;
  }

  async function call(method, params, post) {
    const tried = unlessRefused();
    const u = signed(methodUrl(method, params));
    let res;
    try {
      res = await fetch(u.href, post === undefined ? undefined
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(post) });
    } catch (e) {
      throw unanswered(e);
    }
    let body;
    try { body = await res.json(); } catch { body = null; }
    const answer = body?.["subsonic-response"];
    if (answer?.status === "failed") {
      const code = Number(answer.error?.code) || 0;
      const message = redacted(text(answer.error?.message).trim(), u) || `error ${code}`;
      const e = new Error(code === 41 ? `Subsonic: ${message} Sign in with an API key.` : `Subsonic: ${message}`);
      if (REFUSED.has(code)) {
        e.setting = code === 41 || setting("apiKey") ? "apiKey" : "password";
        refused = { tried, message: e.message, setting: e.setting };
      }
      throw e;
    }
    if (!res.ok || answer?.status !== "ok") throw new Error(`Subsonic: the server answered ${res.status}`);
    return answer;
  }

  async function playable(u) {
    let res;
    try {
      res = await fetch(u.href, { headers: { Range: "bytes=0-0" }, redirect: "manual" });
    } catch (e) {
      throw unanswered(e);
    }
    const moved = res.status >= 300 && res.status < 400;
    if (moved || res.ok && !/json|xml/i.test(text(res.headers.get("content-type")))) {
      try { await res.body?.cancel(); } catch { }
      return;
    }
    let body;
    try { body = await res.json(); } catch { body = null; }
    const answer = body?.["subsonic-response"];
    if (res.ok && answer?.status !== "failed") return;
    const message = text(answer?.error?.message).trim();
    if (res.status === 404 || Number(answer?.error?.code) === 70 || /no such file/i.test(message))
      throw new Error("Subsonic: the server has no such song");
    throw new Error(message ? `Subsonic: ${redacted(message, u)}` : `Subsonic: the server answered ${res.status}`);
  }

  function creditsOf(song) {
    const idOf = (v) => (typeof v === "string" || typeof v === "number") && String(v) ? String(v) : "";
    const list = Array.isArray(song.artists) ? song.artists.filter((a) => a && text(a.name)) : [];
    if (list.length) return list.map((a) => ({ name: a.name, ...(idOf(a.id) ? { id: idOf(a.id) } : {}),
                                             ...(text(a.musicBrainzId) ? { mbid: a.musicBrainzId } : {}) }));
    const artist = text(song.artist);
    return !artist ? [] : idOf(song.artistId) ? [{ name: artist, id: idOf(song.artistId) }] : [artist];
  }

  function toTrack(song) {
    const artist = text(song.artist);
    const isrc = Array.isArray(song.isrc) ? text(song.isrc[0]) : "";
    const artists = creditsOf(song);
    const row = {
      id: ID_PREFIX + String(song.id),
      source: "opensubsonic",
      title: text(song.title),
      channel: artist || artists.map((a) => (typeof a === "string" ? a : a.name)).join(", "),
      artists,
    };
    if (text(song.album)) row.album = song.album;
    if (number(song.duration) > 0) row.duration = song.duration;
    if (song.coverArt != null && song.coverArt !== "")
      row.thumbnail = methodUrl("getCoverArt", { id: String(song.coverArt), size: COVER_SIZE }).href;
    if (isrc) row.isrc = isrc;
    if (text(song.musicBrainzId)) row.mbid = song.musicBrainzId;
    if (text(song.created)) row.uploaded = song.created;
    const quality = qualityOf(song);
    if (quality.codec) row.quality = quality;
    return row;
  }

  async function mp4Codec(id) {
    try {
      const answer = await call("getTranscodeDecision", { mediaId: id, mediaType: "song" }, {});
      const codec = text(answer.transcodeDecision?.sourceStream?.codec).toLowerCase();
      return /^[a-z0-9]{1,16}$/.test(codec) ? codec : "";
    } catch {
      return "";
    }
  }

  function convertedQuality(codec, d = {}) {
    const q = { codec, lossless: codec === "flac", estimated: true };
    const n = (v) => (number(v) > 0 ? v : undefined);
    if (n(d.audioBitrate) && codec !== "flac") q.bitrate = Math.round(d.audioBitrate / 1000);
    if (n(d.audioSamplerate)) q.sampleRate = d.audioSamplerate;
    if (n(d.audioChannels)) q.channels = d.audioChannels;
    if (n(d.audioBitdepth) && codec === "flac") q.bitDepth = d.audioBitdepth;
    return q;
  }

  async function converted(id, t) {
    const profiles = TRANSCODE[t.codec].profiles.map((p) => ({ ...p, protocol: "http", maxAudioChannels: 2 }));
    let decision = null;
    try {
      const answer = await call("getTranscodeDecision", { mediaId: id, mediaType: "song" }, {
        name: CLIENT, platform: "melo", transcodingProfiles: profiles,
        ...(t.bitrate ? { maxTranscodingAudioBitrate: t.bitrate * 1000 } : {}),
      });
      decision = answer.transcodeDecision && typeof answer.transcodeDecision === "object" ? answer.transcodeDecision : null;
    } catch (e) {
      if (e?.setting) throw e;
    }
    if (decision) {
      const out = decision.transcodeStream ?? {}, codec = text(out.codec).toLowerCase();
      const params = text(decision.transcodeParams);
      if (!decision.canTranscode || !STREAM_OF[codec] || !params) {
        const why = text(decision.errorReason).trim();
        throw new Error(`Subsonic: the server cannot convert this song${why ? `: ${why}` : ""}`);
      }
      unlessRefused();
      return { url: signed(methodUrl("getTranscodeStream", { mediaId: id, mediaType: "song", transcodeParams: params })).href,
               ...STREAM_OF[codec], quality: convertedQuality(codec, out) };
    }
    unlessRefused();
    const url = signed(methodUrl("stream", { id, format: t.codec, ...(t.bitrate ? { maxBitRate: t.bitrate } : {}) }));
    const type = await streamType(url);
    if (!CONVERTED_TYPE[t.codec].test(type)) throw new Error("Subsonic: the server cannot convert this song");
    return { url: url.href, ...STREAM_OF[t.codec], quality: convertedQuality(t.codec, t.bitrate ? { audioBitrate: t.bitrate * 1000 } : {}) };
  }

  async function streamType(u) {
    let res;
    try { res = await fetch(u.href, { headers: { Range: "bytes=0-0" } }); } catch (e) { throw unanswered(e); }
    const type = text(res.headers.get("content-type")).split(";")[0].trim().toLowerCase();
    try { await res.body?.cancel(); } catch { }
    if (!res.ok || /json|xml/.test(type)) await playable(u);
    return type;
  }

  const cover = (id) => (id != null && id !== "" ? methodUrl("getCoverArt", { id: String(id), size: COVER_SIZE }).href : "");
  const offsetOf = (c) => { const n = Number(c); return Number.isSafeInteger(n) && n > 0 ? n : 0; };

  melo.registerSource({
    id: "opensubsonic",
    name: "Subsonic",
    download: true,
    video: false,
    check: async () => {
      await call("ping");
      return { ok: true, ...(setting("apiKey") ? {} : { account: setting("user") }) };
    },
    search: async (query, opts = {}) => {
      const n = Number(opts?.continuation);
      const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const answer = await call("search3", {
        query: String(query ?? ""), songCount: PAGE, songOffset: offset, artistCount: 0, albumCount: 0,
      });
      const songs = Array.isArray(answer.searchResult3?.song) ? answer.searchResult3.song : [];
      return {
        tracks: songs.filter((s) => s && s.id != null).map(toTrack),
        continuation: songs.length === PAGE ? String(offset + PAGE) : null,
      };
    },
    list: async (opts = {}) => {
      const offset = offsetOf(opts?.continuation);
      const answer = await call("search3", { query: "", songCount: LIST_PAGE, songOffset: offset, artistCount: 0, albumCount: 0 });
      const songs = Array.isArray(answer.searchResult3?.song) ? answer.searchResult3.song : [];
      return {
        tracks: songs.filter((s) => s && s.id != null).map(toTrack),
        continuation: songs.length === LIST_PAGE ? String(offset + LIST_PAGE) : null,
      };
    },
    playlists: async () => {
      const answer = await call("getPlaylists", {});
      const lists = Array.isArray(answer.playlists?.playlist) ? answer.playlists.playlist : [];
      return {
        playlists: lists.filter((p) => p && p.id != null && text(p.name)).map((p) => ({
          id: String(p.id), title: text(p.name),
          ...(number(p.songCount) >= 0 ? { count: p.songCount } : {}),
          ...(p.coverArt != null && p.coverArt !== "" ? { thumbnail: methodUrl("getCoverArt", { id: String(p.coverArt), size: COVER_SIZE }).href } : {}),
        })),
        continuation: null,
      };
    },
    browse: async (opts = {}) => {
      const offset = offsetOf(opts?.continuation);
      const paged = (key, rows) => ({ [key]: rows.slice(offset, offset + LIST_PAGE), total: rows.length,
                                      continuation: offset + LIST_PAGE < rows.length ? String(offset + LIST_PAGE) : null });
      const named = (list) => (Array.isArray(list) ? list : []).filter((x) => x && x.id != null && text(x.name))
        .map((x) => ({ id: String(x.id), title: text(x.name) }));
      if (opts?.album !== undefined) {
        const answer = await call("getAlbum", { id: String(opts.album) });
        const songs = Array.isArray(answer.album?.song) ? answer.album.song : [];
        const page = paged("tracks", songs.filter((x) => x && x.id != null));
        return { ...page, tracks: page.tracks.map(toTrack) };
      }
      if (opts?.artist !== undefined) {
        const answer = await call("getArtist", { id: String(opts.artist) });
        return paged("albums", named(answer.artist?.album));
      }
      const answer = await call("getArtists", {});
      const index = Array.isArray(answer.artists?.index) ? answer.artists.index : [];
      return paged("artists", named(index.flatMap((i) => Array.isArray(i?.artist) ? i.artist : [])));
    },
    home: async () => {
      const albumsOf = async (type) => {
        const answer = await call("getAlbumList2", { type, size: HOME_SHELF });
        return (Array.isArray(answer.albumList2?.album) ? answer.albumList2.album : [])
          .filter((x) => x && x.id != null && text(x.name)).map((x) => ({
            type: "album", id: String(x.id), title: x.name, ...(text(x.artist) ? { artists: [x.artist] } : {}),
            ...(number(x.year) ? { year: x.year } : {}), ...(cover(x.coverArt) ? { thumbnail: cover(x.coverArt) } : {}) }));
      };
      const random = async () => {
        const answer = await call("getRandomSongs", { size: HOME_SHELF });
        return (Array.isArray(answer.randomSongs?.song) ? answer.randomSongs.song : []).filter((x) => x && x.id != null).map(toTrack);
      };
      const [recent, played, rand] = await Promise.all([albumsOf("newest"), albumsOf("frequent"), random()]);
      return { shelves: [{ id: "recent", title: "Recently added", items: recent }, { id: "played", title: "Most played", items: played },
                         { id: "random", title: "Random", items: rand }].filter((x) => x.items.length > 0) };
    },
    artist: async (id) => {
      const a = (await call("getArtist", { id: String(id ?? "") })).artist;
      if (!a || typeof a !== "object" || !text(a.name)) throw new Error("Subsonic: the server has no such artist");
      const [info, top] = await Promise.all([
        call("getArtistInfo2", { id: String(id) }).then((r) => r.artistInfo2 ?? {}, () => ({})),
        call("getTopSongs", { artist: a.name, count: ARTIST_SONGS }).then((r) => r.topSongs?.song ?? [], () => []),
      ]);
      const albums = (Array.isArray(a.album) ? a.album : []).filter((x) => x && x.id != null && text(x.name))
        .sort((x, y) => (number(y.year) ?? 0) - (number(x.year) ?? 0));
      const bio = text(info.biography).replace(/<[^>]*>/g, "").trim();
      const mbid = text(a.musicBrainzId) || text(info.musicBrainzId);
      const topRows = (Array.isArray(top) ? top : []).filter((x) => x && x.id != null);
      const songs = topRows.length ? topRows : (await Promise.all(albums.slice(0, ARTIST_ALBUMS_READ).map((x) =>
        call("getAlbum", { id: String(x.id) }).then((r) => Array.isArray(r.album?.song) ? r.album.song : [], () => []))))
        .flat().filter((x) => x && x.id != null).slice(0, ARTIST_SONGS);
      return {
        name: a.name,
        ...(cover(a.coverArt) ? { picture: cover(a.coverArt) } : text(a.artistImageUrl) ? { picture: a.artistImageUrl } : {}),
        ...(bio ? { bio } : {}),
        ...(mbid ? { mbid } : {}),
        sections: [
          { title: topRows.length ? "Top songs" : "Songs", kind: "songs", items: songs.map(toTrack) },
          { title: "Albums", kind: "albums", items: albums.map((x) => ({ id: String(x.id), title: x.name,
            ...(number(x.year) ? { year: x.year } : {}), ...(cover(x.coverArt) ? { thumbnail: cover(x.coverArt) } : {}) })) },
        ],
      };
    },
    album: async (id, opts = {}) => {
      const offset = offsetOf(opts?.continuation);
      const al = (await call("getAlbum", { id: String(id ?? "") })).album;
      if (!al || typeof al !== "object") throw new Error("Subsonic: the server has no such album");
      const songs = (Array.isArray(al.song) ? al.song : []).filter((x) => x && x.id != null);
      return { ...(text(al.name) ? { title: al.name } : {}), ...(number(al.year) ? { year: al.year } : {}),
               ...(cover(al.coverArt) ? { thumbnail: cover(al.coverArt) } : {}),
               tracks: songs.slice(offset, offset + LIST_PAGE).map(toTrack),
               continuation: offset + LIST_PAGE < songs.length ? String(offset + LIST_PAGE) : null };
    },
    playlist: async (id, opts = {}) => {
      const offset = offsetOf(opts?.continuation);
      const answer = await call("getPlaylist", { id: String(id ?? "") });
      const entries = Array.isArray(answer.playlist?.entry) ? answer.playlist.entry : [];
      const page = entries.slice(offset, offset + LIST_PAGE);
      return {
        tracks: page.filter((s) => s && s.id != null).map(toTrack),
        continuation: offset + LIST_PAGE < entries.length ? String(offset + LIST_PAGE) : null,
      };
    },
    resolveStream: async (trackId, o = {}) => {
      const id = String(trackId ?? "").replace(/^subsonic:/, "");
      if (!id) throw new Error("Subsonic: no track id");
      const song = (await call("getSong", { id })).song;
      if (!song || typeof song !== "object") throw new Error("Subsonic: the server has no such song");
      if (TRANSCODE[o?.transcode?.codec]) {
        return {
          ...await converted(id, o.transcode),
          ...(number(song.duration) > 0 ? { duration: song.duration } : {}),
          ...(text(song.title) ? { title: song.title } : {}),
          ...(text(song.artist) ? { channel: song.artist } : {}),
        };
      }
      const codec = isMp4(song) ? await mp4Codec(id) : undefined;
      const quality = qualityOf(song, codec);
      const ext = quality.codec === "alac" ? "" : text(song.suffix).toLowerCase();
      const mime = text(song.contentType);
      unlessRefused();
      const url = signed(methodUrl("stream", { id, format: "raw", maxBitRate: 0 }));
      await playable(url);
      return {
        url: url.href,
        ...(number(song.duration) > 0 ? { duration: song.duration } : {}),
        ...(text(song.title) ? { title: song.title } : {}),
        ...(text(song.artist) ? { channel: song.artist } : {}),
        ...(/^[a-z0-9]{1,8}$/.test(ext) ? { ext } : {}),
        ...(mime ? { mime } : {}),
        quality,
      };
    },
    signUrl: async (raw) => {
      unlessRefused();
      const root = base();
      let u;
      try { u = new URL(raw); } catch { u = null; }
      if (!u || u.origin !== root.origin || u.pathname !== `${restRoot(root)}getCoverArt`)
        throw new Error("Subsonic: not a picture on this server");
      return signed(u).href;
    },
  });
}
