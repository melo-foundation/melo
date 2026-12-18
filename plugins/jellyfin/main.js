export const VERSION = "0.1.0";
const CLIENT = "melo";
const PAGE = 50;
const LIST_PAGE = 500;
const HOME_SHELF = 20;
const ARTIST_SONGS = 20, ARTIST_ALBUMS = 100;
const COVER_WIDTH = 600;
const ID_PREFIX = "jellyfin:";
const TICKS_PER_SECOND = 1e7;
const KEY_PARAMS = ["ApiKey", "api_key"];
const NORMALIZATION_REFERENCE = -18;

const LOSSLESS = /^(flac|alac|ape|tta|tak|wavpack|truehd|mlp|wmalossless|pcm_\w+|dsd_\w+)$/;
const TRANSCODE = {
  flac: { container: "flac", transcoding: "flac", ext: "flac", mime: "audio/flac" },
  opus: { container: "opus", transcoding: "ogg", ext: "opus", mime: "audio/ogg" },
};
const JELLYFIN_ID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

const text = (v) => (typeof v === "string" ? v : "");
const number = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const positive = (v) => (number(v) > 0 ? v : undefined);
const isId = (v) => typeof v === "string" && JELLYFIN_ID.test(v);
const needs = (setting, message) => Object.assign(new Error(message), { setting });

function audioStream(item) {
  const lists = [item.MediaSources?.[0]?.MediaStreams, item.MediaStreams];
  for (const list of lists)
    if (Array.isArray(list)) {
      const s = list.find((x) => x && x.Type === "Audio");
      if (s) return s;
    }
  return {};
}

function convertedQuality(item, t) {
  const q = qualityOf(item), out = { codec: t.codec, lossless: t.codec === "flac", estimated: true };
  for (const k of ["channels", "loudness", "albumLoudness"]) if (q[k] !== undefined) out[k] = q[k];
  if (t.codec === "flac") {
    if (q.sampleRate) out.sampleRate = q.sampleRate;
    if (q.bitDepth) out.bitDepth = q.bitDepth;
  } else {
    out.sampleRate = 48000;
    if (t.bitrate) out.bitrate = t.bitrate;
  }
  return out;
}

export function qualityOf(item) {
  const s = audioStream(item);
  const q = {};
  const put = (key, value) => { if (value !== undefined) q[key] = value; };
  const codec = text(s.Codec).toLowerCase();
  if (codec) q.codec = codec;
  const bps = positive(s.BitRate);
  put("bitrate", bps === undefined ? undefined : Math.round(bps / 1000));
  put("sampleRate", positive(s.SampleRate));
  put("channels", positive(s.Channels));
  put("bitDepth", positive(s.BitDepth));
  if (codec) q.lossless = LOSSLESS.test(codec);
  const lufs = (gain) => (number(gain) ? Math.round((NORMALIZATION_REFERENCE - gain) * 100) / 100 : undefined);
  put("loudness", lufs(item.NormalizationGain));
  put("albumLoudness", lufs(item.AlbumNormalizationGain));
  q.estimated = false;
  return q;
}

export default function activate(melo) {
  const setting = (key) => text(melo.settings?.get(key)).trim();
  const password = () => text(melo.settings?.get("password"));

  function base() {
    if (!setting("server")) throw needs("server", "Jellyfin: no server set.");
    let u;
    try { u = new URL(setting("server")); } catch { u = null; }
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) throw needs("server", "Jellyfin: not a server address.");
    if (u.username || u.password) throw needs("server", "Jellyfin: put the user and password in their own fields.");
    u.search = "";
    u.hash = "";
    return u;
  }

  function endpoint(path, params = {}) {
    const u = base();
    u.pathname = u.pathname.replace(/\/+$/, "") + path;
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    return u;
  }

  function account() {
    const user = setting("user");
    if (!user) throw needs("user", "Jellyfin: no user set.");
    const u = base();
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}\n${user}`;
  }

  function deviceId() {
    const saved = melo.storage.get("deviceId");
    if (typeof saved === "string" && saved) return saved;
    const id = globalThis.crypto.randomUUID();
    melo.storage.set("deviceId", id);
    return id;
  }

  const authorization = (token) =>
    `MediaBrowser Client="${CLIENT}", Device="${CLIENT}", DeviceId="${deviceId()}", Version="${VERSION}"`
    + (token ? `, Token="${token}"` : "");

  function redacted(message, tokens) {
    const secrets = [...tokens, password()].filter((x) => x);
    const spellings = secrets.flatMap((x) => [x, encodeURIComponent(x), new URLSearchParams({ k: x }).toString().slice(2)]);
    return [...new Set(spellings)].sort((a, b) => b.length - a.length).reduce((m, x) => m.split(x).join("…"), message);
  }

  async function send(u, init, tokens) {
    let res;
    try {
      res = await fetch(u.href, init);
    } catch (e) {
      const code = typeof e?.cause?.code === "string" && /^[A-Z_]+$/.test(e.cause.code) ? ` (${e.cause.code})` : "";
      throw new Error(`Jellyfin: the server did not answer${code}`);
    }
    if (res.ok || res.status === 401) return res;
    let body = "";
    try { body = await res.text(); } catch { body = ""; }
    let message = body;
    try {
      const j = JSON.parse(body);
      message = text(j?.message) || text(j?.detail) || text(j?.title);
    } catch { }
    message = message.trim();
    if (!message || message.length > 500 || message.startsWith("<")) message = "";
    throw new Error(message ? `Jellyfin: ${redacted(message, tokens)}` : `Jellyfin: the server answered ${res.status}`);
  }

  let refused = null;
  const attempt = (who) => `${who}\n${password()}`;

  async function keyParam(probe, token) {
    const u = new URL(probe);
    u.searchParams.set(KEY_PARAMS[0], token);
    try {
      return (await fetch(u.href)).status === 401 ? KEY_PARAMS[1] : KEY_PARAMS[0];
    } catch {
      return KEY_PARAMS[0];
    }
  }

  function logOut(old) {
    const root = text(old?.account).split("\n")[0];
    if (!root || !text(old.token)) return;
    fetch(`${root}/Sessions/Logout`, { method: "POST", headers: { Authorization: authorization(old.token) } })
      .catch(() => {});
  }

  async function signInNow(who) {
    const tried = attempt(who), pw = password();
    if (melo.settings?.get("password") === undefined)
      throw new Error("Jellyfin: the keyring has not answered yet. Unlock it, then try again.");
    if (refused === tried) throw needs("password", "Jellyfin: wrong user or password.");
    const old = melo.storage.get("session");
    melo.storage.set("session", null);
    if (old && old.account !== who) logOut(old);
    const probe = endpoint("/System/Info").href;
    const res = await send(endpoint("/Users/AuthenticateByName"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authorization() },
      body: JSON.stringify({ Username: setting("user"), Pw: pw }),
    }, [pw]);
    if (res.status === 401) {
      refused = tried;
      throw needs("password", "Jellyfin: wrong user or password.");
    }
    let body;
    try { body = await res.json(); } catch { body = null; }
    const token = text(body?.AccessToken), userId = text(body?.User?.Id);
    if (!token || !userId) throw new Error("Jellyfin: the server sent no sign-in");
    if (account() !== who) throw new Error("Jellyfin: the server changed, try again");
    if (password() !== pw) throw new Error("Jellyfin: the password changed, try again");
    const session = { account: who, token, userId, key: await keyParam(probe, token) };
    melo.storage.set("session", session);
    return session;
  }

  let signing = null;
  function signIn(who) {
    const tried = attempt(who);
    if (signing?.tried !== tried) {
      const p = signInNow(who).finally(() => { if (signing?.p === p) signing = null; });
      signing = { tried, p };
    }
    return signing.p;
  }

  melo.settings?.on?.("changed", (key) => {
    if (key !== "server" && key !== "user" && key !== "password") return;
    const s = melo.storage.get("session");
    if (s && !s.stale) melo.storage.set("session", { ...s, stale: true });
  });

  async function session(turnedDown) {
    const who = account();
    const s = melo.storage.get("session");
    if (s && !s.stale && s.account === who && text(s.token) && text(s.userId) && s.token !== turnedDown) return s;
    return signIn(who);
  }

  function current(s) {
    if (s.account !== account()) throw new Error("Jellyfin: the server changed, try again");
    return s;
  }

  async function api(path, params) {
    const get = (s) => {
      const { token, userId } = current(s);
      return send(endpoint(path, { ...params, UserId: userId }), { headers: { Authorization: authorization(token) } }, [token]);
    };
    let s = await session();
    let res = await get(s);
    if (res.status === 401) {
      s = await session(s.token);
      res = await get(s);
      if (res.status === 401) throw new Error("Jellyfin: the server refused the sign-in");
    }
    let body;
    try { body = await res.json(); } catch { throw new Error("Jellyfin: the server sent no answer"); }
    return { s: current(s), body };
  }

  function thumbnail(item) {
    const own = text(item.ImageTags?.Primary);
    const [id, tag] = own ? [item.Id, own] : [item.AlbumId, text(item.AlbumPrimaryImageTag)];
    if (!isId(id) || !tag) return undefined;
    return endpoint(`/Items/${id}/Images/Primary`, { maxWidth: COVER_WIDTH, tag }).href;
  }

  function creditsOf(item) {
    const named = Array.isArray(item.ArtistItems) ? item.ArtistItems.filter((a) => a && text(a.Name)) : [];
    if (named.length) return named.map((a) => (isId(a.Id) ? { name: a.Name, id: a.Id } : a.Name));
    return Array.isArray(item.Artists) ? item.Artists.filter((a) => typeof a === "string" && a) : [];
  }

  function toTrack(item) {
    const artists = creditsOf(item);
    const row = {
      id: ID_PREFIX + item.Id,
      source: "jellyfin",
      title: text(item.Name),
      channel: artists.map((a) => (typeof a === "string" ? a : a.name)).join(", "),
      artists,
    };
    if (text(item.Album)) row.album = item.Album;
    const ticks = positive(item.RunTimeTicks);
    if (ticks) row.duration = ticks / TICKS_PER_SECOND;
    const picture = thumbnail(item);
    if (picture) row.thumbnail = picture;
    const mbid = text(item.ProviderIds?.MusicBrainzRecording);
    if (mbid) row.mbid = mbid;
    if (text(item.DateCreated)) row.uploaded = item.DateCreated;
    const quality = qualityOf(item);
    if (quality.codec) row.quality = quality;
    return row;
  }

  const offsetOf = (c) => { const n = Number(c); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
  const more = (total, offset, got, size) => total === undefined ? got === size : offset + got < total && got > 0;
  function page(body, offset) {
    const items = Array.isArray(body?.Items) ? body.Items : [];
    const total = number(body?.TotalRecordCount);
    return {
      tracks: items.filter((i) => i && isId(i.Id) && i.Type === "Audio").map(toTrack),
      ...(total !== undefined ? { total } : {}),
      continuation: more(total, offset, items.length, LIST_PAGE) ? String(offset + items.length) : null,
    };
  }

  function cardPicture(item) {
    const tag = text(item.ImageTags?.Primary);
    return tag ? endpoint(`/Items/${item.Id}/Images/Primary`, { maxWidth: COVER_WIDTH, tag }).href : undefined;
  }
  async function itemOf(id) {
    const { body } = await api("/Items", { Ids: id, Fields: "Overview,ProviderIds" });
    const want = id.replace(/-/g, "").toLowerCase();
    return (Array.isArray(body?.Items) ? body.Items : []).find((i) => i && isId(i.Id) && i.Id.replace(/-/g, "").toLowerCase() === want);
  }

  melo.registerSource({
    id: "jellyfin",
    name: "Jellyfin",
    download: true,
    video: false,
    search: async (query, opts = {}) => {
      const n = Number(opts?.continuation);
      const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const { body } = await api("/Items", {
        searchTerm: String(query ?? ""), IncludeItemTypes: "Audio", Recursive: "true", Limit: PAGE,
        StartIndex: offset, Fields: "MediaSources,ProviderIds",
      });
      const items = Array.isArray(body?.Items) ? body.Items : [];
      const total = number(body?.TotalRecordCount);
      const more = total === undefined ? items.length === PAGE : offset + items.length < total && items.length > 0;
      return {
        tracks: items.filter((i) => i && isId(i.Id) && i.Type === "Audio").map(toTrack),
        continuation: more ? String(offset + items.length) : null,
      };
    },
    list: async (opts = {}) => {
      const offset = offsetOf(opts?.continuation);
      const { body } = await api("/Items", {
        IncludeItemTypes: "Audio", Recursive: "true", Limit: LIST_PAGE, StartIndex: offset,
        SortBy: "DateCreated,SortName", SortOrder: "Ascending", Fields: "MediaSources,ProviderIds", EnableTotalRecordCount: "true",
      });
      return page(body, offset);
    },
    playlists: async (opts = {}) => {
      const offset = offsetOf(opts?.continuation);
      const { body } = await api("/Items", {
        IncludeItemTypes: "Playlist", Recursive: "true", MediaTypes: "Audio", Limit: LIST_PAGE, StartIndex: offset,
        SortBy: "SortName", Fields: "ChildCount",
      });
      const items = Array.isArray(body?.Items) ? body.Items : [];
      const total = number(body?.TotalRecordCount);
      return {
        playlists: items.filter((i) => i && isId(i.Id) && text(i.Name)).map((i) => {
          const tag = text(i.ImageTags?.Primary);
          return { id: i.Id, title: i.Name, ...(number(i.ChildCount) >= 0 ? { count: i.ChildCount } : {}),
                   ...(tag ? { thumbnail: endpoint(`/Items/${i.Id}/Images/Primary`, { maxWidth: COVER_WIDTH, tag }).href } : {}) };
        }),
        continuation: more(total, offset, items.length, LIST_PAGE) ? String(offset + items.length) : null,
      };
    },
    browse: async (opts = {}) => {
      const offset = offsetOf(opts?.continuation);
      const paged = { Limit: LIST_PAGE, StartIndex: offset, EnableTotalRecordCount: "true" };
      if (opts?.album !== undefined) {
        if (!isId(opts.album)) throw new Error("Jellyfin: no album id");
        const { body } = await api("/Items", { ...paged, ParentId: opts.album, IncludeItemTypes: "Audio", Recursive: "true",
                                               SortBy: "ParentIndexNumber,IndexNumber,SortName", Fields: "MediaSources,ProviderIds" });
        return page(body, offset);
      }
      if (opts?.artist !== undefined && !isId(opts.artist)) throw new Error("Jellyfin: no artist id");
      const { body } = opts?.artist !== undefined
        ? await api("/Items", { ...paged, IncludeItemTypes: "MusicAlbum", Recursive: "true", AlbumArtistIds: opts.artist,
                                SortBy: "ProductionYear,SortName" })
        : await api("/Artists/AlbumArtists", { ...paged, SortBy: "SortName" });
      const items = Array.isArray(body?.Items) ? body.Items : [];
      const total = number(body?.TotalRecordCount);
      const rows = items.filter((i) => i && isId(i.Id) && text(i.Name)).map((i) => ({ id: i.Id, title: i.Name }));
      return { [opts?.artist !== undefined ? "albums" : "artists"]: rows, ...(total !== undefined ? { total } : {}),
               continuation: more(total, offset, items.length, LIST_PAGE) ? String(offset + items.length) : null };
    },
    home: async () => {
      const shelf = async (id, title, params) => {
        const { body } = await api("/Items", { IncludeItemTypes: "Audio", Recursive: "true", Limit: HOME_SHELF,
                                               Fields: "MediaSources,ProviderIds", ...params });
        return { id, title, items: page(body, 0).tracks };
      };
      const recent = async () => {
        const { body } = await api("/Items", { IncludeItemTypes: "MusicAlbum", Recursive: "true", Limit: HOME_SHELF,
                                               SortBy: "DateCreated", SortOrder: "Descending" });
        const items = (Array.isArray(body?.Items) ? body.Items : []).filter((i) => i && isId(i.Id) && text(i.Name)).map((i) => {
          const artists = (Array.isArray(i.AlbumArtists) ? i.AlbumArtists : []).map((a) => text(a?.Name)).filter((n) => n);
          const picture = thumbnail(i);
          return { type: "album", id: i.Id, title: i.Name, ...(artists.length ? { artists } : {}),
                   ...(positive(i.ProductionYear) ? { year: i.ProductionYear } : {}), ...(picture ? { thumbnail: picture } : {}) };
        });
        return { id: "recent", title: "Recently added", items };
      };
      const shelves = await Promise.all([
        recent(),
        shelf("played", "Most played", { SortBy: "PlayCount", SortOrder: "Descending", Filters: "IsPlayed" }),
        shelf("random", "Random", { SortBy: "Random" }),
      ]);
      return { shelves: shelves.filter((x) => x.items.length > 0) };
    },
    playlist: async (id, opts = {}) => {
      if (!isId(id)) throw new Error("Jellyfin: no playlist id");
      const offset = offsetOf(opts?.continuation);
      const { body } = await api(`/Playlists/${id}/Items`, { Limit: LIST_PAGE, StartIndex: offset, Fields: "MediaSources,ProviderIds" });
      return page(body, offset);
    },
    artist: async (id) => {
      if (!isId(id)) throw new Error("Jellyfin: no artist id");
      const [a, songs, albums] = await Promise.all([
        itemOf(id),
        api("/Items", { ArtistIds: id, IncludeItemTypes: "Audio", Recursive: "true", SortBy: "PlayCount,SortName",
                        SortOrder: "Descending", Limit: ARTIST_SONGS, Fields: "MediaSources,ProviderIds" }),
        api("/Items", { AlbumArtistIds: id, IncludeItemTypes: "MusicAlbum", Recursive: "true", SortBy: "ProductionYear,SortName",
                        SortOrder: "Descending", Limit: ARTIST_ALBUMS }),
      ]);
      if (!a) throw new Error("Jellyfin: the server has no such artist");
      const backdrop = Array.isArray(a.BackdropImageTags) ? text(a.BackdropImageTags[0]) : "";
      const mbid = text(a.ProviderIds?.MusicBrainzArtist);
      const items = (r) => (Array.isArray(r.body?.Items) ? r.body.Items : []);
      return {
        name: text(a.Name),
        ...(cardPicture(a) ? { picture: cardPicture(a) } : {}),
        ...(backdrop ? { banner: endpoint(`/Items/${a.Id}/Images/Backdrop/0`, { maxWidth: 1920, tag: backdrop }).href } : {}),
        ...(text(a.Overview) ? { bio: a.Overview } : {}),
        ...(mbid ? { mbid } : {}),
        sections: [
          { title: "Songs", kind: "songs", items: items(songs).filter((i) => i && isId(i.Id) && i.Type === "Audio").map(toTrack) },
          { title: "Albums", kind: "albums", items: items(albums).filter((i) => i && isId(i.Id) && text(i.Name)).map((i) => ({
            id: i.Id, title: i.Name, ...(number(i.ProductionYear) ? { year: i.ProductionYear } : {}),
            ...(cardPicture(i) ? { thumbnail: cardPicture(i) } : {}) })) },
        ],
      };
    },
    album: async (id, opts = {}) => {
      if (!isId(id)) throw new Error("Jellyfin: no album id");
      const offset = offsetOf(opts?.continuation);
      const [al, { body }] = await Promise.all([
        itemOf(id),
        api("/Items", { Limit: LIST_PAGE, StartIndex: offset, EnableTotalRecordCount: "true", ParentId: id, IncludeItemTypes: "Audio",
                        Recursive: "true", SortBy: "ParentIndexNumber,IndexNumber,SortName", Fields: "MediaSources,ProviderIds" }),
      ]);
      return { ...(al && text(al.Name) ? { title: al.Name } : {}), ...(al && number(al.ProductionYear) ? { year: al.ProductionYear } : {}),
               ...(al && cardPicture(al) ? { thumbnail: cardPicture(al) } : {}), ...page(body, offset) };
    },
    check: async () => {
      await session();
      let name = "";
      try {
        const res = await fetch(endpoint("/System/Info/Public").href);
        if (res.ok) name = text((await res.json())?.ServerName).trim();
      } catch { }
      return { ok: true, account: setting("user"), ...(name && name.length <= 200 ? { server: name } : {}) };
    },
    resolveStream: async (trackId, o = {}) => {
      const raw = String(trackId ?? "").replace(/^jellyfin:/, "");
      if (!isId(raw)) throw new Error("Jellyfin: no track id");
      const id = raw.replace(/-/g, "").toLowerCase();
      const { s, body } = await api("/Items", { Ids: id, Fields: "MediaSources,ProviderIds" });
      const item = Array.isArray(body?.Items) ? body.Items.find((i) => i && isId(i.Id) && i.Id.replace(/-/g, "").toLowerCase() === id) : undefined;
      if (!item || item.Type !== "Audio") throw new Error("Jellyfin: the server has no such track");
      const ticks = positive(item.RunTimeTicks);
      const row = toTrack(item);
      const media = item.MediaSources?.[0] ?? {};
      const ext = /\.([a-z0-9]{1,8})$/.exec(text(media.Path).toLowerCase())?.[1]
        ?? /^[a-z0-9]{1,8}$/.exec(text(media.Container).toLowerCase())?.[0]?.replace(/^asf$/, "wma");
      const key = KEY_PARAMS.includes(s.key) ? s.key : KEY_PARAMS[0];
      const about = {
        ...(ticks ? { duration: ticks / TICKS_PER_SECOND } : {}),
        ...(row.title ? { title: row.title } : {}),
        ...(row.channel ? { channel: row.channel } : {}),
      };
      const t = o?.transcode, to = TRANSCODE[t?.codec];
      if (to) {
        const url = endpoint(`/Audio/${id}/universal`, {
          UserId: s.userId, DeviceId: deviceId(), Container: to.container, TranscodingContainer: to.transcoding,
          TranscodingProtocol: "http", AudioCodec: t.codec, ...(t.bitrate ? { MaxStreamingBitrate: t.bitrate * 1000 } : {}),
          [key]: current(s).token,
        });
        return { url: url.href, ...about, ext: to.ext, mime: to.mime, quality: convertedQuality(item, t) };
      }
      return {
        url: endpoint(`/Audio/${id}/stream`, { static: "true", [key]: current(s).token }).href,
        ...about,
        ...(ext ? { ext } : {}),
        quality: qualityOf(item),
      };
    },
  });
}
