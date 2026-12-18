import { createHash } from "crypto"
import KEYS from "./key.js"

const LASTFM = { api: "https://ws.audioscrobbler.com/2.0/", auth: "https://www.last.fm/api/auth/", name: "Last.fm" }
const LIBREFM = { api: "https://libre.fm/2.0/", auth: "https://libre.fm/api/auth/", name: "Libre.fm" }
const GNUFM_KEYS = { key: "6d656c6f2d6d757369632d706c617965", secret: "6d656c6f2d676e75666d2d7365637265" }
const BATCH = 50
const POLL_MS = 3000
const WAIT_MS = 55000
const INVALID_SESSION = 9, RATE_LIMITED = 29, NOT_APPROVED = 14
const RATE_WAIT_S = 60
const UNREAD_WAIT_S = 30

class SignedOut extends Error {}
class NoKey extends SignedOut {}
class RateLimited extends Error {}
class Unread extends Error {}
class LastfmError extends Error { constructor(code, message) { super(message); this.code = code } }

function localHost(host) {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase()
  if (h === "localhost" || /\.(local|lan|home\.arpa|internal)$/.test(h) || !h.includes(".") && !h.includes(":")) return true
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  }
  return h === "::1" || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)
}

export default function activate(melo, keys = KEYS) {
  const pollMs = keys.pollMs ?? POLL_MS

  function server() {
    const service = melo.settings.get("service") ?? "lastfm"
    if (service === "lastfm") return { ...LASTFM, lastfm: true }
    if (service === "librefm") return LIBREFM
    const raw = String(melo.settings.get("server") ?? "").trim()
    if (!raw) return null
    let u
    try { u = new URL(raw) } catch { return null }
    if (u.protocol !== "https:" && u.protocol !== "http:") return null
    const root = u.origin + u.pathname.replace(/\/+$/, "").replace(/\/2\.0$/, "")
    return { api: root + "/2.0/", auth: root + "/api/auth/", name: u.host, other: true, insecure: u.protocol === "http:" && !localHost(u.hostname) }
  }
  const titleOf = (at) => at?.name ?? "Last.fm"

  function account(at = server()) {
    if (!at) throw new NoKey("Enter the API URL.")
    if (!at.lastfm) return GNUFM_KEYS
    const key = String(melo.settings.get("apiKey") ?? "").trim()
    const secret = melo.settings.get("secret")
    if (key && secret === undefined) throw new Unread()
    if (key && secret) return { key, secret: String(secret).trim() }
    if (keys.key && keys.secret) return { key: keys.key, secret: keys.secret }
    throw new NoKey("Last.fm: enter your API key and shared secret")
  }

  function identity(at, a) { return at.lastfm ? a.key : at.api }

  function signed(params, a) {
    const p = { ...params, api_key: a.key }
    const s = Object.keys(p).sort().map((k) => k + p[k]).join("")
    p.api_sig = createHash("md5").update(s + a.secret, "utf8").digest("hex")
    p.format = "json"
    return p
  }

  async function send(at, params, post) {
    const name = at.name
    let r
    try {
      r = post ? await fetch(at.api, { method: "POST", body: params, headers: { "Content-Type": "application/x-www-form-urlencoded" } })
               : await fetch(at.api + "?" + params)
    } catch { throw new Error(`${name}: the server did not answer`) }
    const j = await r.json().catch(() => ({}))
    const code = Number(j?.error)
    if (code === INVALID_SESSION) throw new SignedOut()
    if (code === RATE_LIMITED || r.status === 429) throw new RateLimited()
    if (j?.error) throw new LastfmError(code, `${name}: ${j.message ?? "error " + j.error}`)
    if (!r.ok) throw new Error(r.status >= 500 ? `${name}: the server did not answer` : `${name}: HTTP ${r.status}`)
    return j
  }

  function call(params, post = false) {
    const at = server()
    return send(at, new URLSearchParams(signed(params, account(at))), post)
  }

  const names = () => melo.storage.get("names") ?? {}
  const madeWith = () => melo.storage.get("sessionKeys") ?? {}
  const sessionOf = (acc) => typeof acc === "string" ? melo.settings.get("session", acc) : ""

  function madeFor(acc) { return madeWith()[acc] ?? String(melo.settings.get("apiKey") ?? "").trim() }

  async function answer(acc, f) {
    const sk = sessionOf(acc)
    if (sk === undefined) return { retryAfter: UNREAD_WAIT_S }
    if (!sk) return { signedOut: true }
    try {
      const at = server()
      const a = account(at)
      if (madeFor(acc) && madeFor(acc) !== identity(at, a)) return { signedOut: true }
      return await f(sk) ?? {}
    } catch (e) {
      if (e instanceof SignedOut && !(e instanceof NoKey)) { await melo.settings.set("session", "", acc); return { signedOut: true } }
      if (e instanceof SignedOut) return { signedOut: true }
      if (e instanceof RateLimited) return { retryAfter: RATE_WAIT_S }
      if (e instanceof Unread) return { retryAfter: UNREAD_WAIT_S }
      throw e
    }
  }

  function fields(p, i) {
    const song = p?.song ?? {}
    const artist = (Array.isArray(song.artists) ? song.artists : []).filter((a) => typeof a === "string" && a)[0]
    if (!artist || typeof song.title !== "string" || !song.title) return null
    const f = { [`artist[${i}]`]: artist, [`track[${i}]`]: song.title, [`timestamp[${i}]`]: String(Math.floor(Number(p.at) / 1000)) }
    if (typeof song.album === "string" && song.album) f[`album[${i}]`] = song.album
    if (Number(song.duration) > 0) f[`duration[${i}]`] = String(Math.round(song.duration))
    const mbid = (Array.isArray(song.keys) ? song.keys : []).find((k) => k?.kind === "mbid")?.value
    if (mbid) f[`mbid[${i}]`] = mbid
    return f
  }

  async function scrobble(sk, plays) {
    const params = { method: "track.scrobble", sk }
    const sent = []
    plays.forEach((p, i) => { const f = fields(p, sent.length); if (f) { Object.assign(params, f); sent.push(i) } })
    const rejected = plays.map((_, i) => i).filter((i) => !sent.includes(i))
    if (!sent.length) return rejected
    const j = await call(params, true)
    const rows = j?.scrobbles?.scrobble
    const list = Array.isArray(rows) ? rows : rows ? [rows] : []
    list.forEach((row, k) => { if (String(row?.ignoredMessage?.code ?? "0") !== "0") rejected.push(sent[k]) })
    return rejected.sort((a, b) => a - b)
  }

  async function lookup(params) {
    const at = server()
    if (!at?.lastfm) return null
    const key = String(melo.settings.get("apiKey") ?? "").trim() || keys.key
    if (!key) return null
    try { return await send(at, new URLSearchParams({ ...params, api_key: key, format: "json" }), false) }
    catch (e) {
      if (e instanceof LastfmError && e.code === 6) return null
      if (e instanceof RateLimited) throw new Error("Last.fm: rate limited")
      throw e
    }
  }

  melo.registerSource({
    id: "lastfm",
    name: titleOf(server()),

    identify: async (song) => {
      const artist = (song?.artists ?? []).filter((a) => typeof a === "string" && a)[0]
      if (!artist || !song?.title) return null
      const j = await lookup({ method: "track.getInfo", artist, track: song.title, autocorrect: "1" })
      const t = j?.track
      if (!t?.name) return null
      return { ...(t.mbid ? { mbid: t.mbid } : {}), title: t.name, artists: [t.artist?.name || artist],
               ...(t.album?.title ? { album: t.album.title } : {}) }
    },

    check: async ({ account: acc, waitMs = WAIT_MS } = {}) => {
      const at = server()
      if (!at) throw Object.assign(new Error("Enter the API URL."), { setting: "server" })
      if (at.insecure) throw Object.assign(new Error(`${at.name}: use an https:// address`), { setting: "server" })
      const a = account(at), id = identity(at, a), made = madeFor(acc)
      if (sessionOf(acc) && (made === id || !made && at.lastfm)) return { ok: true, account: names()[acc] ?? "" }
      const { token } = await call({ method: "auth.getToken" })
      await melo.auth.approve(`${at.auth}?api_key=${encodeURIComponent(a.key)}&token=${encodeURIComponent(token)}`)
      const until = Date.now() + waitMs
      for (;;) {
        try {
          const { session } = await call({ method: "auth.getSession", token })
          await melo.settings.set("session", session.key, acc)
          melo.storage.set("names", { ...names(), [acc]: session.name })
          melo.storage.set("sessionKeys", { ...madeWith(), [acc]: id })
          return { ok: true, account: session.name }
        } catch (e) {
          if (!(e instanceof LastfmError && e.code === NOT_APPROVED)) throw e
          if (Date.now() >= until) throw new Error(`${at.name}: not approved in the browser`)
          await new Promise((r) => setTimeout(r, pollMs))
        }
      }
    },

    played: (p) => answer(p.account, async (sk) => (await scrobble(sk, [p])).length ? { rejected: true } : {}),

    playedMany: async (plays) => {
      const rejected = []
      const r = await answer(plays[0]?.account, async (sk) => {
        for (let i = 0; i < plays.length; i += BATCH)
          for (const k of await scrobble(sk, plays.slice(i, i + BATCH))) rejected.push(i + k)
      })
      return r.signedOut || r.retryAfter !== undefined ? r : { rejected }
    },

    playing: (p) => answer(p.account, async (sk) => {
      const f = fields({ song: p.song, at: 0 }, 0)
      if (!f) return { rejected: true }
      const params = { method: "track.updateNowPlaying", sk, artist: f["artist[0]"], track: f["track[0]"] }
      if (f["album[0]"]) params.album = f["album[0]"]
      if (f["duration[0]"]) params.duration = f["duration[0]"]
      if (f["mbid[0]"]) params.mbid = f["mbid[0]"]
      await call(params, true)
    }),

    liked: (p) => answer(p.account, async (sk) => {
      const artist = (p.song?.artists ?? [])[0]
      if (!artist || !p.song?.title) return { rejected: true }
      await call({ method: p.on ? "track.love" : "track.unlove", artist, track: p.song.title, sk }, true)
    }),
  })
  let title = titleOf(server())
  melo.settings.on?.("changed", () => {
    const now = titleOf(server())
    if (now !== title) { title = now; melo.setName?.(now) }
  })
}
