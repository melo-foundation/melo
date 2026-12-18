import { createHash, randomUUID } from "node:crypto";

export const VERSION = "0.1.0";
const PAGE = 50;
const LIST_PAGE = 500;
const HOME_SHELF = 20;
const ARTIST_SONGS = 20, ARTIST_ALBUMS = 100;
const ID_PREFIX = "plex:";
const TRACK_TYPE = 10;
const ARTIST_TYPE = 8;
const AUDIO_STREAM = 2;
const GAIN_REFERENCE = -18;

const LOSSLESS = /^(flac|alac|ape|tta|tak|wavpack|truehd|mlp|wmalossless|aiff|pcm|pcm_\w+|dsd\w*)$/;
const TRANSCODE = {
  flac: { container: "flac", ext: "flac", mime: "audio/flac" },
  opus: { container: "ogg", ext: "opus", mime: "audio/ogg" },
};
const PROFILE = "Generic";
const TRANSCODER = "/music/:/transcode/universal";
const RATING_KEY = /^\d{1,19}$/;
const PICTURE = /^\/library\/metadata\/\d{1,19}\/(thumb|art)(\/\d{1,19})?$/;
const PART = /^\/library\/parts\/\d{1,19}(\/[A-Za-z0-9._~%-]+)+$/;
const CONTAINER_EXT = { mp4: "m4a", asf: "wma" };

const text = (v) => (typeof v === "string" ? v : "");
const needs = (setting, message) => Object.assign(new Error(message), { setting });
const number = (v) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const positive = (v) => (number(v) > 0 ? number(v) : undefined);
const within = (v, lo, hi) => (v !== undefined && v >= lo && v <= hi ? v : undefined);

function partsOf(track) {
  const media = Array.isArray(track?.Media) && track.Media[0] && typeof track.Media[0] === "object" ? track.Media[0] : {};
  const part = Array.isArray(media.Part) && media.Part[0] && typeof media.Part[0] === "object" ? media.Part[0] : {};
  const stream = (Array.isArray(part.Stream) ? part.Stream : []).find((s) => s && number(s.streamType) === AUDIO_STREAM) ?? {};
  return { media, part, stream };
}

export function qualityOf(track) {
  const { media, stream } = partsOf(track);
  const q = {};
  const put = (key, value) => { if (value !== undefined) q[key] = value; };
  const codec = (text(stream.codec) || text(media.audioCodec)).toLowerCase();
  if (codec) q.codec = codec;
  const kbps = positive(stream.bitrate) ?? positive(media.bitrate);
  put("bitrate", kbps === undefined ? undefined : Math.round(kbps));
  put("sampleRate", positive(stream.samplingRate));
  put("channels", positive(stream.channels) ?? positive(media.audioChannels));
  put("bitDepth", positive(stream.bitDepth));
  if (codec) q.lossless = LOSSLESS.test(codec);
  put("loudness", within(number(stream.loudness), -70, 0));
  put("peak", within(positive(stream.peak), 0, 4));
  const gain = number(stream.gain), albumGain = number(stream.albumGain);
  if (gain !== undefined && albumGain !== undefined && gain !== albumGain) {
    const albumLoudness = within(Math.round((GAIN_REFERENCE - albumGain) * 100) / 100, -70, 0);
    const albumPeak = within(positive(stream.albumPeak), 0, 4);
    if (albumLoudness !== undefined && albumPeak !== undefined) Object.assign(q, { albumLoudness, albumPeak });
  }
  q.estimated = false;
  return q;
}

export default function activate(melo) {
  const setting = (key) => text(melo.settings?.get(key)).trim();

  function base() {
    if (!setting("server")) throw needs("server", "Plex: no server set.");
    let u;
    try { u = new URL(setting("server")); } catch { u = null; }
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) throw needs("server", "Plex: not a server address.");
    if (u.username || u.password) throw needs("server", "Plex: put the token in its own field.");
    u.search = "";
    u.hash = "";
    return u;
  }

  function account() {
    const root = base();
    if (melo.settings?.get("token") === undefined)
      throw new Error("Plex: the keyring has not answered yet. Unlock it, then try again.");
    const token = setting("token");
    if (!token) throw needs("token", "Plex: no token set.");
    return { root: root.href, token };
  }

  const sameAccount = (a, b) => a.root === b.root && a.token === b.token;

  function current(a) {
    if (!sameAccount(a, account())) throw new Error("Plex: the server changed, try again");
    return a;
  }

  let refused = null;
  function unlessRefused(a) {
    if (refused && sameAccount(refused, a)) throw needs("token", "Plex: the server refused the token.");
    return a;
  }

  const prefix = (a) => new URL(a.root).pathname.replace(/\/+$/, "");

  function at(a, path, params = {}) {
    const u = new URL(a.root);
    u.pathname = prefix(a) + path;
    if (u.pathname !== prefix(a) + path) throw new Error("Plex: the server has no such track");
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    return u;
  }

  const withToken = (a, u) => { u.searchParams.set("X-Plex-Token", a.token); return u; };

  function redacted(message, a) {
    const spellings = [a.token, encodeURIComponent(a.token), new URLSearchParams({ k: a.token }).toString().slice(2)];
    return [...new Set(spellings)].sort((x, y) => y.length - x.length).reduce((m, x) => m.split(x).join("…"), message);
  }

  async function get(a, path, params) {
    try {
      return await fetch(withToken(a, at(a, path, params)).href, { headers: { Accept: "application/json" } });
    } catch (e) {
      const code = typeof e?.cause?.code === "string" && /^[A-Z_]+$/.test(e.cause.code) ? ` (${e.cause.code})` : "";
      throw new Error(`Plex: the server did not answer${code}`);
    }
  }

  async function refuse(a, item) {
    if (item && (await get(a, "/library/sections")).status !== 401) throw new Error("Plex: the server has no such track");
    refused = a;
    throw needs("token", "Plex: the server refused the token.");
  }

  async function api(path, params, item = false) {
    const a = unlessRefused(account());
    const res = await get(a, path, params);
    if (res.status === 401) await refuse(a, item);
    if (item && res.status === 403 && (await get(a, "/library/sections")).status === 403)
      throw new Error("Plex: the server refused the request; try again in a moment");
    if (item && (res.status === 403 || res.status === 404)) throw new Error("Plex: the server has no such track");
    let body;
    try { body = JSON.parse(await res.text()); } catch { body = null; }
    if (!res.ok) {
      const message = text(body?.errors?.[0]?.message).trim();
      throw new Error(message && message.length <= 500 ? `Plex: ${redacted(message, a)}` : `Plex: the server answered ${res.status}`);
    }
    if (!body || typeof body !== "object") throw new Error("Plex: the server sent no answer");
    current(a);
    const box = body.MediaContainer && typeof body.MediaContainer === "object" ? body.MediaContainer : {};
    return { a, box, items: Array.isArray(box.Metadata) ? box.Metadata : [] };
  }

  async function musicLibraries() {
    const { box } = await api("/library/sections", {});
    return (Array.isArray(box.Directory) ? box.Directory : [])
      .filter((d) => d && d.type === "artist" && RATING_KEY.test(String(d.key ?? "")));
  }

  async function acrossLibraries(continuation, params, only) {
    const [li, off] = String(continuation ?? "0:0").split(":").map(Number);
    const index = Number.isSafeInteger(li) && li > 0 ? li : 0, offset = Number.isSafeInteger(off) && off > 0 ? off : 0;
    const music = (await musicLibraries()).map((d) => String(d.key))
      .filter((k) => !Array.isArray(only) || only.includes(k));
    if (index >= music.length) return { a: null, items: [], next: null };
    const { a, box, items } = await api(`/library/sections/${music[index]}/all`, {
      ...params, "X-Plex-Container-Start": offset, "X-Plex-Container-Size": LIST_PAGE,
    });
    const total = number(box.totalSize);
    const ended = items.length < LIST_PAGE || (total !== undefined && offset + items.length >= total);
    return { a, items, next: !ended ? `${index}:${offset + items.length}` : index + 1 < music.length ? `${index + 1}:0` : null };
  }

  const isTrack = (m) => m && typeof m === "object" && m.type === "track" && RATING_KEY.test(String(m.ratingKey ?? ""));

  function toTrack(a, m) {
    const artist = text(m.originalTitle) || text(m.grandparentTitle);
    const key = !text(m.originalTitle) && RATING_KEY.test(String(m.grandparentRatingKey ?? "")) ? String(m.grandparentRatingKey) : "";
    const row = {
      id: ID_PREFIX + String(m.ratingKey),
      source: "plex",
      title: text(m.title),
      channel: artist,
      artists: !artist ? [] : key ? [{ name: artist, id: key }] : [artist],
    };
    if (text(m.parentTitle)) row.album = m.parentTitle;
    const ms = positive(m.duration);
    if (ms) row.duration = ms / 1000;
    const thumb = [m.thumb, m.parentThumb].map(text).find((p) => PICTURE.test(p));
    if (thumb) row.thumbnail = at(a, thumb).href;
    const added = positive(m.addedAt);
    if (added) row.uploaded = new Date(added * 1000).toISOString();
    const quality = qualityOf(m);
    if (quality.codec) row.quality = quality;
    return row;
  }

  function transcodeParams(a, key, t) {
    const to = TRANSCODE[t.codec];
    const client = "melo-" + createHash("sha256").update(`${a.root}\n${a.token}`).digest("hex").slice(0, 16);
    return {
      path: `/library/metadata/${key}`, mediaIndex: 0, partIndex: 0, protocol: "http", directPlay: 0, directStream: 0,
      ...(t.bitrate ? { musicBitrate: t.bitrate } : {}),
      "X-Plex-Client-Identifier": client, "X-Plex-Product": "melo", "X-Plex-Platform": PROFILE,
      "X-Plex-Client-Profile-Name": PROFILE,
      "X-Plex-Client-Profile-Extra":
        `add-transcode-target(type=musicProfile&context=streaming&protocol=http&container=${to.container}&audioCodec=${t.codec})`,
    };
  }

  async function converted(a, key, track, t) {
    const params = transcodeParams(a, key, t);
    const res = await get(a, `${TRANSCODER}/decision`, params);
    let box = null;
    try { box = JSON.parse(await res.text())?.MediaContainer; } catch { box = null; }
    const code = number(box?.generalDecisionCode);
    if (!res.ok || code === undefined || code >= 2000) {
      const why = text(box?.generalDecisionText).trim();
      throw new Error(`Plex: the server cannot convert this song${why && why.length <= 200 ? `: ${why}` : ""}`);
    }
    const { stream } = partsOf(track), to = TRANSCODE[t.codec];
    const q = { codec: t.codec, lossless: t.codec === "flac", estimated: true };
    const channels = positive(stream.channels);
    if (channels) q.channels = channels;
    if (t.codec === "flac") {
      if (positive(stream.samplingRate)) q.sampleRate = positive(stream.samplingRate);
      if (positive(stream.bitDepth)) q.bitDepth = positive(stream.bitDepth);
    } else {
      q.sampleRate = 48000;
      if (t.bitrate) q.bitrate = t.bitrate;
    }
    const url = withToken(current(a), at(a, `${TRANSCODER}/start.${to.container}`, { ...params, session: randomUUID() }));
    return { url: url.href, ext: to.ext, mime: to.mime, quality: q };
  }

  melo.registerSource({
    id: "plex",
    name: "Plex",
    download: true,
    video: false,
    search: async (query, opts = {}) => {
      const n = Number(opts?.continuation);
      const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const { a, box, items } = await api("/search", {
        type: TRACK_TYPE, query: String(query ?? ""), "X-Plex-Container-Start": offset, "X-Plex-Container-Size": PAGE,
      });
      const served = number(box.offset);
      if (offset > 0 && served !== undefined && served !== offset) return { tracks: [], continuation: null };
      const total = number(box.totalSize);
      const more = total === undefined ? items.length === PAGE : offset + items.length < total && items.length > 0;
      return {
        tracks: items.filter(isTrack).map((m) => toTrack(a, m)),
        continuation: more ? String(offset + items.length) : null,
      };
    },
    list: async (opts = {}) => {
      const { a, items, next } = await acrossLibraries(opts?.continuation, { type: TRACK_TYPE, sort: "addedAt:asc" }, opts?.libraries);
      return { tracks: items.filter(isTrack).map((m) => toTrack(a, m)), continuation: next };
    },
    libraries: async () => ({ libraries: (await musicLibraries()).filter((d) => text(d.title))
      .map((d) => ({ id: String(d.key), title: d.title })) }),
    browse: async (opts = {}) => {
      if (opts?.artist === undefined && opts?.album === undefined) {
        const { items, next } = await acrossLibraries(opts?.continuation, { type: ARTIST_TYPE, sort: "titleSort" }, opts?.libraries);
        return { artists: items.filter((m) => m && m.type === "artist" && RATING_KEY.test(String(m.ratingKey ?? "")) && text(m.title))
                   .map((m) => ({ id: String(m.ratingKey), title: m.title })), continuation: next };
      }
      const album = opts?.album !== undefined, key = String(album ? opts.album : opts.artist);
      if (!RATING_KEY.test(key)) throw new Error(`Plex: no ${album ? "album" : "artist"} id`);
      const n = Number(opts?.continuation);
      const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const { a, box, items } = await api(`/library/metadata/${key}/children`, { "X-Plex-Container-Start": offset, "X-Plex-Container-Size": LIST_PAGE });
      const total = number(box.totalSize);
      const continuation = items.length === LIST_PAGE && (total === undefined || offset + items.length < total) ? String(offset + items.length) : null;
      if (album) return { tracks: items.filter(isTrack).map((m) => toTrack(a, m)), continuation };
      return { albums: items.filter((m) => m && m.type === "album" && RATING_KEY.test(String(m.ratingKey ?? "")) && text(m.title))
                 .map((m) => ({ id: String(m.ratingKey), title: m.title })), continuation };
    },
    home: async () => {
      const music = (await musicLibraries()).map((d) => String(d.key));
      const shelf = async (id, title, sort, order) => {
        const pages = await Promise.all(music.map((k) => api(`/library/sections/${k}/all`,
          { type: TRACK_TYPE, sort, "X-Plex-Container-Start": 0, "X-Plex-Container-Size": HOME_SHELF })));
        const rows = pages.flatMap(({ a, items }) => items.filter(isTrack).map((m) => ({ m, track: toTrack(a, m) })));
        if (order) rows.sort((x, y) => (number(y.m[order]) ?? 0) - (number(x.m[order]) ?? 0));
        return { id, title, items: rows.slice(0, HOME_SHELF).map((r) => r.track) };
      };
      const ALBUM_TYPE = 9;
      const recent = async () => {
        const pages = await Promise.all(music.map((k) => api(`/library/sections/${k}/all`,
          { type: ALBUM_TYPE, sort: "addedAt:desc", "X-Plex-Container-Start": 0, "X-Plex-Container-Size": HOME_SHELF })));
        const albums = pages.flatMap(({ a, items }) => items.filter((m) => m && m.type === "album" && RATING_KEY.test(String(m.ratingKey ?? ""))
          && text(m.title)).map((m) => ({ a, m })));
        albums.sort((x, y) => (number(y.m.addedAt) ?? 0) - (number(x.m.addedAt) ?? 0));
        return { id: "recent", title: "Recently added", items: albums.slice(0, HOME_SHELF).map(({ a, m }) => ({
          type: "album", id: String(m.ratingKey), title: m.title, ...(text(m.parentTitle) ? { artists: [m.parentTitle] } : {}),
          ...(positive(m.year) ? { year: positive(m.year) } : {}),
          ...(PICTURE.test(text(m.thumb)) ? { thumbnail: at(a, m.thumb).href } : {}) })) };
      };
      const shelves = await Promise.all([recent(),
                                         shelf("played", "Most played", "viewCount:desc", "viewCount"),
                                         shelf("random", "Random", "random", "")]);
      return { shelves: shelves.filter((x) => x.items.length > 0) };
    },
    playlists: async () => {
      const { a, items } = await api("/playlists", { playlistType: "audio" });
      return {
        playlists: items.filter((m) => m && RATING_KEY.test(String(m.ratingKey ?? "")) && text(m.title) && m.smart !== true && m.smart !== "1")
          .map((m) => {
            const thumb = text(m.thumb);
            return { id: String(m.ratingKey), title: m.title, ...(number(m.leafCount) >= 0 ? { count: number(m.leafCount) } : {}),
                     ...(PICTURE.test(thumb) ? { thumbnail: at(a, thumb).href } : {}) };
          }),
        continuation: null,
      };
    },
    artist: async (id) => {
      const key = String(id ?? "");
      if (!RATING_KEY.test(key)) throw new Error("Plex: no artist id");
      const [{ a, items: [m] }, albums, songs] = await Promise.all([
        api(`/library/metadata/${key}`, { includeGuids: 1 }),
        api(`/library/metadata/${key}/children`, { "X-Plex-Container-Start": 0, "X-Plex-Container-Size": ARTIST_ALBUMS }),
        api(`/library/metadata/${key}/allLeaves`, { "X-Plex-Container-Start": 0, "X-Plex-Container-Size": ARTIST_SONGS }),
      ]);
      if (!m || m.type !== "artist" || !text(m.title)) throw new Error("Plex: the server has no such artist");
      const guids = Array.isArray(m.Guid) ? m.Guid.map((g) => text(g?.id)) : [];
      const mbid = guids.find((g) => g.startsWith("mbid://"))?.slice("mbid://".length) ?? "";
      const pic = (p) => (PICTURE.test(text(p)) ? at(a, text(p)).href : "");
      return {
        name: m.title,
        ...(pic(m.thumb) ? { picture: pic(m.thumb) } : {}),
        ...(pic(m.art) ? { banner: pic(m.art) } : {}),
        ...(text(m.summary) ? { bio: m.summary } : {}),
        ...(mbid ? { mbid } : {}),
        sections: [
          { title: "Songs", kind: "songs", items: songs.items.filter(isTrack).map((t) => toTrack(a, t)) },
          { title: "Albums", kind: "albums", items: albums.items
            .filter((x) => x && x.type === "album" && RATING_KEY.test(String(x.ratingKey ?? "")) && text(x.title))
            .sort((x, y) => (number(y.year) ?? 0) - (number(x.year) ?? 0))
            .map((x) => ({ id: String(x.ratingKey), title: x.title, ...(number(x.year) ? { year: number(x.year) } : {}),
                           ...(pic(x.thumb) ? { thumbnail: pic(x.thumb) } : {}) })) },
        ],
      };
    },
    album: async (id, opts = {}) => {
      const key = String(id ?? "");
      if (!RATING_KEY.test(key)) throw new Error("Plex: no album id");
      const n = Number(opts?.continuation);
      const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const [{ items: [al] }, { a, box, items }] = await Promise.all([
        api(`/library/metadata/${key}`, {}),
        api(`/library/metadata/${key}/children`, { "X-Plex-Container-Start": offset, "X-Plex-Container-Size": LIST_PAGE }),
      ]);
      const total = number(box.totalSize);
      const thumb = text(al?.thumb);
      return { ...(text(al?.title) ? { title: al.title } : {}), ...(number(al?.year) ? { year: number(al.year) } : {}),
               ...(PICTURE.test(thumb) ? { thumbnail: at(a, thumb).href } : {}),
               tracks: items.filter(isTrack).map((m) => toTrack(a, m)),
               continuation: items.length === LIST_PAGE && (total === undefined || offset + items.length < total) ? String(offset + items.length) : null };
    },
    playlist: async (id, opts = {}) => {
      if (!RATING_KEY.test(String(id ?? ""))) throw new Error("Plex: no playlist id");
      const n = Number(opts?.continuation);
      const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const { a, box, items } = await api(`/playlists/${id}/items`, { "X-Plex-Container-Start": offset, "X-Plex-Container-Size": LIST_PAGE });
      const total = number(box.totalSize);
      const more = items.length === LIST_PAGE && (total === undefined || offset + items.length < total);
      return { tracks: items.filter(isTrack).map((m) => toTrack(a, m)), continuation: more ? String(offset + items.length) : null };
    },
    resolveStream: async (trackId, o = {}) => {
      const key = String(trackId ?? "").replace(/^plex:/, "");
      if (!RATING_KEY.test(key)) throw new Error("Plex: no track id");
      const { a, items } = await api(`/library/metadata/${key}`, { checkFiles: 1 }, true);
      const track = items.find((m) => isTrack(m) && String(m.ratingKey) === key);
      const { part } = partsOf(track);
      const partKey = text(part.key);
      const gone = [part.exists, part.accessible].some((v) => v === false || v === 0 || v === "0");
      if (!track || !PART.test(partKey) || gone) throw new Error("Plex: the server has no such track");
      const row = toTrack(a, track);
      const ext = /\.([a-z0-9]{1,8})$/.exec(text(part.file).toLowerCase())?.[1]
        ?? (/^[a-z0-9]{1,8}$/.exec(text(part.container).toLowerCase())?.[0] ?? "").replace(/^(mp4|asf)$/, (c) => CONTAINER_EXT[c]);
      unlessRefused(current(a));
      if (TRANSCODE[o?.transcode?.codec]) {
        return {
          ...await converted(a, key, track, o.transcode),
          ...(row.duration ? { duration: row.duration } : {}),
          ...(row.title ? { title: row.title } : {}),
          ...(row.channel ? { channel: row.channel } : {}),
        };
      }
      return {
        url: withToken(a, at(a, partKey)).href,
        ...(row.duration ? { duration: row.duration } : {}),
        ...(row.title ? { title: row.title } : {}),
        ...(row.channel ? { channel: row.channel } : {}),
        ...(ext ? { ext } : {}),
        quality: qualityOf(track),
      };
    },
    check: async () => {
      const { box } = await api("/");
      const name = text(box.friendlyName).trim();
      return { ok: true, ...(name && name.length <= 200 ? { server: name } : {}) };
    },
    signUrl: async (raw) => {
      const a = unlessRefused(account());
      const root = new URL(a.root), own = prefix(a);
      let u;
      try { u = new URL(raw); } catch { u = null; }
      const path = u && u.origin === root.origin && u.pathname.startsWith(`${own}/`) ? u.pathname.slice(own.length) : "";
      if (!PICTURE.test(path) || u.search || u.hash) throw new Error("Plex: not a picture on this server");
      return withToken(a, u).href;
    },
  });
}
