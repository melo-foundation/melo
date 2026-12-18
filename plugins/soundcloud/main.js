const API = "https://api-v2.soundcloud.com";
const ALLOWED_SC_HOSTS = new Set([
  "soundcloud.com",
  "www.soundcloud.com",
  "m.soundcloud.com",
  "on.soundcloud.com",
]);

export function parseSoundCloudUrl(q) {
  const s = String(q || "").trim();
  if (!/^https?:\/\//i.test(s) || /\s/.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!ALLOWED_SC_HOSTS.has(u.hostname.toLowerCase())) return null;
    if (!u.pathname || u.pathname === "/") return null;
    u.protocol = "https:";
    return u.href;
  } catch {
    return null;
  }
}

function transcodingScore(tr) {
  const proto = String(tr?.format?.protocol || "").toLowerCase();
  const mime = String(tr?.format?.mime_type || "").toLowerCase();
  const preset = String(tr?.preset || "").toLowerCase();
  if (proto === "progressive") {
    if (mime.includes("ogg") || preset.includes("opus")) return 120;
    if (mime.includes("mp4") || preset.includes("aac")) return 115;
    if (mime.includes("mpeg") || preset.includes("mp3")) return 110;
    return 100;
  }
  if (proto === "hls") {
    if (mime.includes("mpegurl") || preset.includes("abr")) return 10;
    if (preset.includes("aac_160") || (mime.includes("mp4") && preset.includes("160"))) return 92;
    if (mime.includes("ogg") || preset.includes("opus")) return 88;
    if (mime.includes("mpeg") || preset.includes("mp3")) return 84;
    if (mime.includes("mp4") || preset.includes("aac")) return 76;
    return 60;
  }
  return -1;
}

export function rankTranscodings(transcodings, { smallest = false } = {}) {
  const list = Array.isArray(transcodings) ? transcodings : [];
  const playable = [];
  let hasSnipped = false;
  let hasEncrypted = false;
  for (const tr of list) {
    if (!tr || typeof tr.url !== "string" || !tr.url) continue;
    const proto = String(tr.format?.protocol || "").toLowerCase();
    if (!proto) continue;
    if (proto.includes("encrypted")) { hasEncrypted = true; continue; }
    if (tr.snipped === true) { hasSnipped = true; continue; }
    const score = transcodingScore(tr);
    if (score > 0) playable.push({ tr, score });
  }
  const kbps = (tr) => presetQuality(tr)?.bitrate ?? Infinity;
  playable.sort((a, b) => smallest ? kbps(a.tr) - kbps(b.tr) || b.score - a.score : b.score - a.score);
  return { candidates: playable.map((x) => x.tr), hasSnipped, hasEncrypted };
}

function normalizeMime(tr) {
  const proto = String(tr?.format?.protocol || "").toLowerCase();
  if (proto === "hls") return "application/vnd.apple.mpegurl";
  const raw = String(tr?.format?.mime_type || "").split(";")[0].trim().toLowerCase();
  return raw || undefined;
}

function progressiveExt(mime) {
  if (!mime) return undefined;
  if (mime.includes("mpeg")) return "mp3";
  if (mime.includes("mp4") || mime.includes("aac")) return "m4a";
  if (mime.includes("ogg") || mime.includes("opus")) return "ogg";
  return undefined;
}

function presetQuality(tr) {
  const preset = String(tr?.preset || "").toLowerCase();
  if (preset.includes("aac") && preset.includes("160")) return { codec: "aac", bitrate: 160, estimated: true };
  if (preset.includes("opus")) return { codec: "opus", bitrate: 64, estimated: true };
  if (preset.includes("mp3")) return { codec: "mp3", bitrate: 128, estimated: true };
  return undefined;
}

function isAllowedApiHost(hostname) {
  const h = hostname.toLowerCase();
  return h === "soundcloud.com" || h.endsWith(".soundcloud.com") || h.endsWith(".sndcdn.com");
}

export function extractClientId(js) {
  if (typeof js !== "string") return null;
  const m = js.match(/client_id\s*[:=]\s*["']([A-Za-z0-9_-]{20,})["']/);
  return m ? m[1] : null;
}

export function toTrack(t) {
  if (!t || typeof t !== "object" || t.id == null) return null;
  let art = typeof t.artwork_url === "string" && t.artwork_url
    ? t.artwork_url
    : (typeof t.user?.avatar_url === "string" ? t.user.avatar_url : "");
  art = art.replace("-large.", "-t500x500.");
  if (art.startsWith("http://") && /^http:\/\/[^/]*\.sndcdn\.com\//i.test(art)) {
    art = "https://" + art.slice(7);
  }
  const dur = Number.isFinite(t.duration) && t.duration > 0 ? Math.round(t.duration / 1000) : 0;
  const isrc = typeof t.publisher_metadata?.isrc === "string" && t.publisher_metadata.isrc.trim()
    ? t.publisher_metadata.isrc.trim() : undefined;
  return {
    id: `sc:${t.id}`,
    source: "soundcloud",
    title: typeof t.title === "string" ? t.title : "",
    channel: typeof t.user?.username === "string" ? t.user.username : "",
    duration: dur,
    thumbnail: art.startsWith("https://") ? art : "",
    pageUrl: typeof t.permalink_url === "string" ? t.permalink_url : "",
    ...(isrc ? { isrc } : {}),
    ...(typeof t.created_at === "string" && t.created_at ? { uploaded: t.created_at } : {}),
    ...(t.sharing === "private" || t.secret_token ? { privateLink: true } : {}),
  };
}

export function previewOnly(t) {
  if (t?.policy === "SNIP") return true;
  const list = t?.media?.transcodings;
  return Array.isArray(list) && list.length > 0 && list.every((tr) => tr?.snipped === true);
}

const LICENSES = {
  share: (l) => l === "no-rights-reserved" || l.startsWith("cc-"),
  commercial: (l) => ["no-rights-reserved", "cc-by", "cc-by-sa", "cc-by-nd"].includes(l),
  modify: (l) => ["no-rights-reserved", "cc-by", "cc-by-sa"].includes(l),
};
const LICENSE_PARAMS = { share: "to_share", commercial: "to_use_commercially", modify: "to_modify_commercially" };
const CREATED_PARAMS = { today: "last_day", week: "last_week", month: "last_month", year: "last_year" };

const DAY = 24 * 3600 * 1000;
const CREATED_AGES = { today: DAY, week: 7 * DAY, month: 31 * DAY, year: 366 * DAY };

export function trackRows(collection, f = {}, now = Date.now()) {
  const tracks = [];
  const seen = new Set();
  const takes = LICENSES[f.license], age = CREATED_AGES[f.uploadDate];
  for (const t of (Array.isArray(collection) ? collection : [])) {
    if (!t || t.kind !== "track" || t.id == null || previewOnly(t)) continue;
    if (takes && !takes(typeof t.license === "string" ? t.license : "")) continue;
    if (age && !(now - Date.parse(t.created_at) <= age)) continue;
    const key = String(t.id);
    if (seen.has(key)) continue;
    seen.add(key);
    tracks.push(toTrack(t));
  }
  return tracks;
}

const RELATED_PAGE = 20;
const MATCH_SEARCH = 10;
const MATCH_KEEP = 5;

const words = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const plainIsrc = (v) => (typeof v === "string" ? v.replace(/-/g, "").trim().toUpperCase() : "");

function matchRow(t, isrc) {
  const tr = toTrack(t);
  if (!tr) return null;
  const artist = typeof t.publisher_metadata?.artist === "string" ? t.publisher_metadata.artist.trim() : "";
  const own = tr.isrc ? plainIsrc(tr.isrc) : "";
  return {
    id: tr.id,
    title: tr.title,
    artists: artist ? [artist] : tr.channel ? [tr.channel] : [],
    duration: tr.duration,
    pageUrl: tr.pageUrl,
    ...(tr.isrc ? { isrc: tr.isrc } : {}),
    ...(tr.privateLink ? { privateLink: true } : {}),
    confidence: isrc && own === isrc ? 1 : 0.6,
  };
}

export default function activate(melo) {
  const stored = melo.storage?.get("clientId");
  let cachedClientId = typeof stored === "string" && stored.trim().length >= 20 ? stored.trim() : null;
  let customClientId = typeof melo.settings?.get("clientId") === "string"
    ? melo.settings.get("clientId").trim() : "";
  let scrapeInFlight = null;

  melo.settings?.on("changed", (key, val) => {
    if (key === "clientId") customClientId = typeof val === "string" ? val.trim() : "";
  });

  function currentClientId() {
    return customClientId || cachedClientId;
  }

  async function scrapeClientId() {
    if (scrapeInFlight) return scrapeInFlight;
    scrapeInFlight = (async () => {
      const pages = ["https://soundcloud.com/discover", "https://soundcloud.com"];
      const seenScripts = new Set();
      for (const page of pages) {
        const res = await fetch(page);
        if (!res.ok) continue;
        const html = await res.text();
        const scripts = [
          ...html.matchAll(/src=["'](https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js)["']/g),
        ].map((m) => m[1]);
        for (const url of scripts.reverse()) {
          if (seenScripts.has(url)) continue;
          seenScripts.add(url);
          const jsRes = await fetch(url);
          if (!jsRes.ok) continue;
          const js = await jsRes.text();
          const cid = extractClientId(js);
          if (cid) {
            cachedClientId = cid;
            melo.storage?.set("clientId", cachedClientId);
            return cachedClientId;
          }
        }
      }
      throw new Error("SoundCloud client_id not found");
    })();
    try {
      return await scrapeInFlight;
    } finally {
      scrapeInFlight = null;
    }
  }

  async function ensureClientId() {
    return currentClientId() || await scrapeClientId();
  }

  async function apiFetchJson(urlOrPath, params = {}) {
    const cid = await ensureClientId();
    const u = urlOrPath.startsWith("/") ? new URL(API + urlOrPath) : new URL(urlOrPath);
    if (u.protocol !== "https:" || !isAllowedApiHost(u.hostname))
      throw new Error(`SoundCloud returned an unexpected API host: ${u.hostname}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v).length > 0) u.searchParams.set(k, String(v));
    }
    u.searchParams.set("client_id", cid);

    let res = await fetch(u.href);
    if (res.status === 401 || res.status === 403) {
      if (customClientId)
        throw new Error("SoundCloud rejected the custom client ID in Settings → Plugins.");
      cachedClientId = null;
      const fresh = await scrapeClientId();
      u.searchParams.set("client_id", fresh);
      res = await fetch(u.href);
    }
    if (!res.ok) {
      const err = new Error(`SoundCloud API returned ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function resolvePastedUrl(scUrl) {
    let r;
    try {
      r = await apiFetchJson("/resolve", { url: scUrl });
    } catch (e) {
      if (e && e.status === 404) return { tracks: [], continuation: null };
      throw e;
    }
    if (r?.kind === "track" && r.id != null) {
      const tr = previewOnly(r) ? null : toTrack(r);
      return { tracks: tr ? [tr] : [], continuation: null };
    }
    if (r?.kind === "user" && r.id != null) {
      const uRes = await apiFetchJson(`/users/${encodeURIComponent(String(r.id))}/tracks`, { limit: 20 });
      const tracks = [];
      const seen = new Set();
      for (const item of (uRes?.collection || [])) {
        if (!item || item.kind !== "track" || item.id == null || previewOnly(item)) continue;
        const key = String(item.id);
        if (seen.has(key)) continue;
        seen.add(key);
        const tr = toTrack(item);
        if (tr) tracks.push(tr);
      }
      return {
        tracks,
        continuation: typeof uRes?.next_href === "string" && uRes.next_href.length > 0 ? uRes.next_href : null,
      };
    }
    if (r?.kind === "playlist" && Array.isArray(r.tracks)) {
      const fullById = new Map();
      const missingIds = [];
      for (const item of r.tracks) {
        if (!item || item.id == null) continue;
        if (item.title) fullById.set(String(item.id), item);
        else missingIds.push(String(item.id));
      }
      for (let i = 0; i < missingIds.length; i += 50) {
        try {
          const extra = await apiFetchJson("/tracks", { ids: missingIds.slice(i, i + 50).join(",") });
          if (Array.isArray(extra)) {
            for (const item of extra) {
              if (item && item.id != null) fullById.set(String(item.id), item);
            }
          }
        } catch (e) {
          melo.log?.("playlist track hydration failed:", String(e));
        }
      }
      const tracks = [];
      const seen = new Set();
      for (const item of r.tracks) {
        const key = item?.id != null ? String(item.id) : "";
        const full = key ? fullById.get(key) : null;
        if (full && !seen.has(key) && !previewOnly(full)) {
          seen.add(key);
          tracks.push(toTrack(full));
        }
      }
      return { tracks, continuation: null };
    }
    return { tracks: [], continuation: null };
  }

  melo.registerSource({
    id: "soundcloud",
    name: "SoundCloud",
    download: true,
    video: false,
    search: async (query, opts = {}) => {
      const continuation = opts && typeof opts.continuation === "string" && opts.continuation.length > 0
        ? opts.continuation : null;
      if (!continuation) {
        const scUrl = parseSoundCloudUrl(query);
        if (scUrl) return resolvePastedUrl(scUrl);
      }
      const f = opts && typeof opts.filters === "object" && opts.filters ? opts.filters : {};
      const r = continuation
        ? await apiFetchJson(continuation)
        : await apiFetchJson("/search/tracks", { q: String(query || ""), limit: 20,
                                                 "filter.license": LICENSE_PARAMS[f.license],
                                                 "filter.created_at": CREATED_PARAMS[f.uploadDate] });
      return {
        tracks: trackRows(r?.collection, f),
        continuation: typeof r?.next_href === "string" && r.next_href.length > 0 ? r.next_href : null,
      };
    },
    related: async (song, opts = {}) => {
      const copy = song?.copy;
      const id = copy?.source === "soundcloud" ? String(copy.id || "").replace(/^sc:/, "").trim() : "";
      if (!id) return { songs: [], continuation: "" };
      const n = Number(opts?.continuation);
      const offset = Number.isSafeInteger(n) && n > 0 ? n : 0;
      const r = await apiFetchJson(`/tracks/${encodeURIComponent(id)}/related`, { limit: RELATED_PAGE, offset });
      const songs = trackRows(r?.collection).map((t) => ({ ...t, artists: t.channel ? [t.channel] : [] }));
      const more = typeof r?.next_href === "string" && r.next_href.length > 0;
      return { songs, continuation: more ? String(offset + RELATED_PAGE) : "" };
    },
    match: async (song) => {
      const title = typeof song?.title === "string" ? song.title.trim() : "";
      if (!title) return { candidates: [] };
      const uploader = typeof song.uploader === "string" ? song.uploader.trim() : "";
      const named = uploader && ` ${words(title)} `.includes(` ${words(uploader)} `);
      const artist = Array.isArray(song.artists) && typeof song.artists[0] === "string" && song.artists[0].trim()
        ? song.artists[0].trim() : named ? "" : uploader;
      const key = Array.isArray(song.keys) ? song.keys.find((k) => k?.kind === "isrc") : null;
      const isrc = plainIsrc(key?.value);
      const r = await apiFetchJson("/search/tracks", { q: artist ? `${artist} ${title}` : title, limit: MATCH_SEARCH });
      const seen = new Set();
      const candidates = [];
      for (const t of (Array.isArray(r?.collection) ? r.collection : [])) {
        if (!t || t.kind !== "track" || t.id == null || seen.has(String(t.id)) || previewOnly(t)) continue;
        seen.add(String(t.id));
        const row = matchRow(t, isrc);
        if (row) candidates.push(row);
      }
      candidates.sort((a, b) => b.confidence - a.confidence);
      return { candidates: candidates.slice(0, MATCH_KEEP) };
    },
    resolveStream: async (trackId, o) => {
      const id = String(trackId || "").replace(/^sc:/, "").trim();
      if (!id) throw new Error("Invalid SoundCloud track ID.");
      const t = await apiFetchJson(`/tracks/${encodeURIComponent(id)}`);
      const { candidates, hasSnipped, hasEncrypted } =
        rankTranscodings(t?.media?.transcodings, { smallest: o?.for === "listen" });
      if (candidates.length === 0) {
        if (t?.policy === "BLOCK")
          throw new Error("This SoundCloud track isn't available in your region.");
        if (t?.policy === "SNIP" || hasSnipped)
          throw new Error("This SoundCloud track requires SoundCloud Go+ for full playback.");
        if (hasEncrypted)
          throw new Error("This SoundCloud track uses DRM-encrypted playback and can't be streamed.");
        throw new Error("SoundCloud didn't return a playable stream for this track.");
      }

      const authParams = t?.track_authorization ? { track_authorization: t.track_authorization } : {};
      let lastErr = null;
      for (const tr of candidates) {
        try {
          const data = await apiFetchJson(tr.url, authParams);
          if (typeof data?.url === "string" && data.url.length > 0) {
            const mime = normalizeMime(tr);
            const ext = tr.format?.protocol === "progressive" ? progressiveExt(mime) : undefined;
            const quality = presetQuality(tr);
            return {
              url: data.url,
              duration: Math.round((t.duration || 0) / 1000),
              title: t.title || undefined,
              channel: t.user?.username || undefined,
              pageUrl: typeof t.permalink_url === "string" ? t.permalink_url : "",
              ...(t.sharing === "private" || t.secret_token ? { privateLink: true } : {}),
              ...(mime ? { mime } : {}),
              ...(ext ? { ext } : {}),
              ...(quality ? { quality } : {}),
            };
          }
        } catch (e) {
          lastErr = e;
          melo.log?.(`transcoding ${tr.preset || tr.format?.protocol} failed: ${String(e?.message || e)}`);
        }
      }
      throw lastErr || new Error("SoundCloud didn't return a playable stream for this track.");
    },
  });
}
