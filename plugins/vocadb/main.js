const API = "https://vocadb.net/api"
const PAGE = "https://vocadb.net/S/"
const UA = "melo-vocadb/0.1.0 ( https://github.com/melo-foundation/melo )"
const GAP_MS = 1000
const MAX_WAIT_MS = 5000
const DAY_CAP = 1000
const CACHE = 500
const HOLD_MS = 60000
const SEARCH_ROWS = 30
const FIELDS = "Names,Artists,Albums,WebLinks,Tags"
const OUT_OF_SCOPE = new Set([6751, 10601, 10663])
const TEMPORARY_ARTIST = 139625

const LANG = { Japanese: "ja", English: "en", Romaji: "ja-Latn" }
const KIND = { English: "translation", Romaji: "romanization", Unspecified: "alias" }
const LEADS = new Set(["Producer", "Circle", "Band"])
const SINGS = "Vocalist"
const RENDITION = /\b(cover|remix|arrange(?:ment|d)?|remaster(?:ed)?|instrumental|off ?vocal|karaoke)\b|歌ってみた|カバー|アレンジ|リミックス/i
const RENDITION_TYPES = new Set(["Cover", "Remix", "Arrangement", "Remaster", "Instrumental", "Mashup"])
const ORIGINAL_TYPES = "Unspecified,Original,Remaster,Remix,Arrangement,Instrumental,Mashup,MusicPV,Other,Rearrangement,ShortVersion"
const MBID = /musicbrainz\.org\/recording\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i

const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
const splitList = (s) => String(s ?? "").split(/\s*,\s*/).filter(Boolean)
const creditNames = (s) => String(s ?? "").split(/\s*(?:,|&|、|×|\/|\b(?:feat|ft)\b\.?)\s*/i).map(norm).filter(Boolean)

export default function activate(melo, o = {}) {
  const gap = o.gapMs ?? GAP_MS
  const now = o.now ?? (() => Date.now())
  let next = 0
  const cache = new Map()

  function spend() {
    const day = new Date(now()).toISOString().slice(0, 10)
    const used = melo.storage.get("requests")
    const count = used?.day === day ? Number(used.count) || 0 : 0
    if (count >= DAY_CAP) throw new Error(`VocaDB: today's ${DAY_CAP} requests are used`)
    melo.storage.set("requests", { day, count: count + 1 })
  }

  async function get(path, params) {
    const url = `${API}${path}?${new URLSearchParams(params)}`
    if (cache.has(url)) {
      const hit = cache.get(url)
      cache.delete(url)
      cache.set(url, hit)
      return hit
    }
    const t = now(), at = Math.max(t, next)
    if (at - t > MAX_WAIT_MS) throw new Error("VocaDB: busy")
    spend()
    next = at + gap
    if (at > t) await new Promise((r) => setTimeout(r, at - t))
    let r
    try { r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } }) }
    catch { throw new Error("VocaDB: the server did not answer") }
    if (r.status === 429 || r.status === 503) { next = now() + HOLD_MS; throw new Error("VocaDB: rate limited") }
    if (!r.ok) throw new Error(r.status >= 500 ? "VocaDB: the server did not answer" : `VocaDB: HTTP ${r.status}`)
    let j
    try { j = await r.json() } catch { throw new Error("VocaDB: unreadable answer") }
    cache.set(url, j)
    if (cache.size > CACHE) cache.delete(cache.keys().next().value)
    return j
  }

  const inScope = (s) => !(s.tags ?? []).some((t) => OUT_OF_SCOPE.has(t?.tag?.id))

  async function byCopy(copy) {
    if (!copy || typeof copy.id !== "string") return null
    const nico = /^(sm|nm|so)\d+$/.test(copy.id)
    const service = copy.source === "youtube" && /^[A-Za-z0-9_-]{11}$/.test(copy.id) ? "Youtube"
      : copy.source === "niconico" || nico ? "NicoNicoDouga" : ""
    if (!service) return null
    const s = await get("/songs/byPv", { pvService: service, pvId: copy.id, fields: FIELDS, lang: "Default" })
    return s && typeof s.id === "number" ? s : null
  }

  const songNames = (s) => [s.name, s.defaultName, ...(s.names ?? []).map((n) => n.value), ...splitList(s.additionalNames)].map(norm).filter(Boolean)
  const artistNames = (a) => [a.name, a.artist?.name, ...splitList(a.artist?.additionalNames)].map(norm).filter(Boolean)

  function creditedBy(s, asked) {
    const all = (s.artists ?? []).filter(credited), leads = all.filter((a) => role(a).some((r) => LEADS.has(r)))
    const theirs = (leads.length ? leads : all).flatMap(artistNames)
    return asked.some((x) => theirs.some((y) => x === y || (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x)))))
  }

  async function byName(title, artists, duration) {
    const bare = title.replace(/[(\[（【「『][^)\]）】」』]*[)\]）】」』]/g, " ").trim() || title
    const want = norm(bare), asked = artists.flatMap(creditNames)
    if (!want || !asked.length) return null
    const rendition = RENDITION.test(title)
    const j = await get("/songs", { query: bare, nameMatchMode: "Auto", preferAccurateMatches: "true", maxResults: String(SEARCH_ROWS),
                                    sort: "RatingScore", ...(rendition ? {} : { songTypes: ORIGINAL_TYPES }), fields: FIELDS, lang: "Default" })
    const rows = (Array.isArray(j?.items) ? j.items : []).filter((s) => songNames(s).includes(want) && creditedBy(s, asked))
    if (!rows.length) return null
    const kind = (s) => (RENDITION_TYPES.has(s.songType) === rendition ? 0 : 1) + (s.songType === "Original" || rendition ? 0 : 1)
    const off = (s) => duration > 0 && s.lengthSeconds > 0 ? Math.abs(s.lengthSeconds - duration) : 30
    const scope = (s) => inScope(s) ? 0 : 1
    rows.sort((a, b) => scope(a) - scope(b) || kind(a) - kind(b) || off(a) - off(b) || (b.ratingScore ?? 0) - (a.ratingScore ?? 0))
    return rows[0]
  }

  function songNamesOut(s) {
    const out = []
    const def = s.defaultNameLanguage
    const romaji = new Set((s.names ?? []).filter((n) => n?.language === "Romaji").map((n) => norm(n.value)))
    for (const n of s.names ?? []) {
      const value = String(n?.value ?? "").trim()
      if (!value || out.some((x) => x.value === value)) continue
      const original = n.language === def || (def === "Unspecified" && value === s.defaultName)
      if (!original && n.language === "Unspecified" && romaji.has(norm(value))) continue
      const kind = original ? "original" : KIND[n.language]
      out.push({ field: "title", value, ...(LANG[n.language] ? { lang: LANG[n.language] } : {}), ...(kind ? { kind } : {}) })
    }
    return out
  }

  const credited = (a) => !a.isSupport && a.artist?.id !== TEMPORARY_ARTIST && typeof (a.name || a.artist?.name) === "string"
  const role = (a) => String(a.categories ?? "").split(/\s*,\s*/)

  function artistsOut(s, latin) {
    const romaji = new Map((latin?.artists ?? []).map((a) => [a.id, String(a.name || a.artist?.name || "").trim()]))
    const pick = (a, featured) => {
      const name = String(a.name || a.artist?.name).trim()
      const roman = romaji.get(a.id)
      return { name, ...(a.artist?.id ? { id: String(a.artist.id) } : {}), ...(featured ? { featured: true } : {}),
               ...(roman && roman !== name ? { names: [{ value: roman, kind: "romanization" }] } : {}) }
    }
    const all = (s.artists ?? []).filter(credited)
    const seen = new Set()
    const once = (a) => {
      const keys = [a.artist?.id ? `#${a.artist.id}` : "", norm(a.name || a.artist?.name)].filter(Boolean)
      if (keys.some((k) => seen.has(k))) return false
      keys.forEach((k) => seen.add(k))
      return true
    }
    return [...all.filter((a) => role(a).some((r) => LEADS.has(r))).filter(once).map((a) => pick(a, false)),
            ...all.filter((a) => role(a).includes(SINGS)).filter(once).map((a) => pick(a, true))]
  }

  function albumOf(s) {
    const lead = (s.artists ?? []).filter((a) => credited(a) && role(a).some((r) => LEADS.has(r))).map((a) => norm(a.name || a.artist?.name))
    const date = (a) => a.releaseDate && !a.releaseDate.isEmpty && a.releaseDate.year
      ? `${a.releaseDate.year}-${String(a.releaseDate.month ?? 12).padStart(2, "0")}-${String(a.releaseDate.day ?? 31).padStart(2, "0")}` : "9999"
    const own = (a) => lead.some((x) => creditNames(a.artistString).includes(x)) ? 0 : 1
    return [...(s.albums ?? [])].filter((a) => typeof a?.name === "string" && !a.deleted)
      .sort((a, b) => own(a) - own(b) || date(a).localeCompare(date(b)))[0] ?? null
  }

  function namesOnly(s, exact) {
    const year = Number(String(s.publishDate ?? "").slice(0, 4)) || undefined
    return {
      title: s.defaultName || s.name,
      ...(year > 0 ? { year } : {}),
      ...(s.lengthSeconds > 0 ? { duration: s.lengthSeconds } : {}),
      names: songNamesOut(s),
      url: PAGE + s.id,
      ...(exact ? { byCopy: true } : {}),
    }
  }

  async function answer(s, exact) {
    if (!inScope(s)) return namesOnly(s, exact)
    const latin = await get(`/songs/${s.id}`, { fields: "Artists,Albums", lang: "Romaji" })
    const album = albumOf(s)
    const albumLatin = album && (latin?.albums ?? []).find((a) => a.id === album.id)?.name
    const year = album?.releaseDate?.year || Number(String(s.publishDate ?? "").slice(0, 4)) || undefined
    const mbid = (s.webLinks ?? []).map((w) => MBID.exec(String(w?.url ?? ""))?.[1]).find(Boolean)
    const names = songNamesOut(s)
    if (album) {
      names.push({ field: "album", value: album.name, kind: "original" })
      if (albumLatin && albumLatin !== album.name) names.push({ field: "album", value: albumLatin })
    }
    return {
      title: s.defaultName || s.name,
      artists: artistsOut(s, latin),
      ...(album ? { album: album.name } : {}),
      ...(year > 0 ? { year } : {}),
      ...(s.lengthSeconds > 0 ? { duration: s.lengthSeconds } : {}),
      ...(mbid ? { mbid: mbid.toLowerCase() } : {}),
      names,
      url: PAGE + s.id,
      ...(exact ? { byCopy: true } : {}),
    }
  }

  melo.registerSource({
    id: "vocadb",
    name: "VocaDB",
    identify: async (song) => {
      const exact = await byCopy(song?.copy)
      if (exact) return answer(exact, true)
      const title = typeof song?.title === "string" ? song.title : ""
      const artists = (Array.isArray(song?.artists) ? song.artists : []).filter((a) => typeof a === "string")
      const found = await byName(title, artists, Number(song?.duration) || 0)
      return found ? answer(found, false) : null
    },
  })
}
