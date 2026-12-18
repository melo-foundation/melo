const SERVERS = { listenbrainz: ["https://api.listenbrainz.org", "ListenBrainz"], sonosphere: ["https://sonosphere.fm", "Sonosphere"] }
const MAX_LISTENS = 1000
const MAX_LISTEN_BYTES = 10240
const MAX_PAYLOAD_BYTES = 10240000
const LISTEN_MINIMUM_TS = 1033430400
const BATCH_WAIT_MS = 15000

const UNREAD_WAIT_S = 30

class SignedOut extends Error {}
class Unread extends Error {}
class Refused extends Error {}
class RateLimited extends Error {
  constructor(name, ms) { super(`${name}: rate limited for ${Math.ceil(ms / 1000)} s`); this.seconds = Math.ceil(ms / 1000) }
}

export default function activate(melo) {
  let until = 0

  function server() {
    const known = SERVERS[melo.settings.get("service") ?? "listenbrainz"]
    if (known) return { api: known[0], name: known[1] }
    const raw = String(melo.settings.get("server") ?? "").trim()
    if (!raw) return null
    try {
      const u = new URL(raw)
      return { api: u.origin + u.pathname.replace(/\/+$/, "").replace(/\/1$/, ""), name: u.host }
    } catch { return null }
  }

  function tokenOf(account) {
    if (!server()) throw new SignedOut()
    const token = typeof account === "string" ? melo.settings.get("token", account) : ""
    if (token === undefined) throw new Unread()
    if (!token) throw new SignedOut()
    return token
  }

  function pace(r) {
    const left = r.headers.get("X-RateLimit-Remaining")
    if (r.status !== 429 && (left === null || Number(left) > 0)) return
    const resetIn = Number(r.headers.get("X-RateLimit-Reset-In") ?? NaN)
    const reset = Number(r.headers.get("X-RateLimit-Reset") ?? NaN)
    const ms = Number.isFinite(resetIn) ? resetIn * 1000
      : Number.isFinite(reset) ? reset * 1000 - Date.now() : 10000
    until = Math.max(until, Date.now() + Math.max(ms, 1000))
  }

  async function post(path, token, body, deadline = 0) {
    for (;;) {
      const wait = until - Date.now()
      if (wait > 0) {
        if (Date.now() + wait > deadline) throw new RateLimited(server().name, wait)
        await new Promise((r) => setTimeout(r, wait))
      }
      const { api, name } = server()
      const r = await fetch(api + path, {
        method: "POST",
        headers: { Authorization: `Token ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      pace(r)
      if (r.status === 429) continue
      if (r.status === 401) throw new SignedOut()
      if (r.status === 400) throw new Refused(`${name}: HTTP 400`)
      if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`)
      return
    }
  }

  function trackOf(song = {}) {
    const artist = (Array.isArray(song.artists) ? song.artists : []).filter((a) => typeof a === "string" && a).join(", ")
    if (!artist || typeof song.title !== "string" || !song.title) return null
    const info = {}
    if (Number(song.duration) > 0) info.duration_ms = Math.round(song.duration * 1000)
    for (const k of Array.isArray(song.keys) ? song.keys : []) {
      if (k?.kind === "mbid" && !info.recording_mbid) info.recording_mbid = k.value
      if (k?.kind === "isrc" && !info.isrc) info.isrc = k.value
    }
    info.submission_client = "melo"
    info.media_player = "melo"
    const track = { artist_name: artist, track_name: song.title }
    if (typeof song.album === "string" && song.album) track.release_name = song.album
    track.additional_info = info
    return track
  }

  function listenOf(p) {
    const track = trackOf(p?.song ?? {})
    const at = Math.floor(Number(p?.at) / 1000)
    if (!track || !(at >= LISTEN_MINIMUM_TS)) return null
    const listen = { listened_at: at, track_metadata: track }
    return Buffer.byteLength(JSON.stringify(listen)) <= MAX_LISTEN_BYTES ? listen : null
  }

  async function answer(f) {
    try { await f(); return {} }
    catch (e) {
      if (e instanceof SignedOut) return { signedOut: true }
      if (e instanceof RateLimited) return { retryAfter: e.seconds }
      if (e instanceof Unread) return { retryAfter: UNREAD_WAIT_S }
      throw e
    }
  }

  melo.registerSource({
    id: "listenbrainz",
    name: "ListenBrainz",

    check: async ({ account } = {}) => {
      const at = server()
      if (!at) throw new Error("Enter the API URL.")
      const token = typeof account === "string" ? melo.settings.get("token", account) : ""
      if (!token) throw new Error("Enter your user token.")
      let r
      try { r = await fetch(at.api + "/1/validate-token", { headers: { Authorization: `Token ${token}` } }) }
      catch { throw new Error(`${at.name}: the server did not answer`) }
      if (!r.ok) throw new Error(r.status >= 500 ? `${at.name}: the server did not answer` : `${at.name}: HTTP ${r.status}`)
      const body = await r.json().catch(() => ({}))
      if (body?.valid !== true) throw new Error(`${at.name}: ${typeof body?.message === "string" && body.message ? body.message : "Invalid token"}`)
      return { ok: true, account: String(body.user_name ?? "") }
    },

    played: (p) => answer(async () => {
      const token = tokenOf(p.account)
      const listen = listenOf(p)
      if (!listen) throw new Refused()
      await post("/1/submit-listens", token, { listen_type: "single", payload: [listen] })
    }).catch((e) => { if (e instanceof Refused) return { rejected: true }; throw e }),

    playedMany: (plays) => {
      const rejected = []
      const deadline = Date.now() + BATCH_WAIT_MS
      return answer(async () => {
        const token = tokenOf(plays[0]?.account)
        let batch = [], bytes = 0
        const send = async () => {
          if (batch.length) await post("/1/submit-listens", token, { listen_type: "import", payload: batch }, deadline)
          batch = []
          bytes = 0
        }
        for (let i = 0; i < plays.length; i++) {
          const listen = listenOf(plays[i])
          if (!listen) { rejected.push(i); continue }
          const size = Buffer.byteLength(JSON.stringify(listen)) + 1
          if (batch.length >= MAX_LISTENS || bytes + size > MAX_PAYLOAD_BYTES - 64) await send()
          batch.push(listen)
          bytes += size
        }
        await send()
      }).then((r) => r.signedOut || r.retryAfter !== undefined ? r : { rejected })
        .catch((e) => { if (e instanceof Refused) return { retry: true }; throw e })
    },

    playing: (p) => answer(async () => {
      const token = tokenOf(p.account)
      const track = trackOf(p.song ?? {})
      if (!track || Buffer.byteLength(JSON.stringify({ track_metadata: track })) > MAX_LISTEN_BYTES) throw new Refused()
      await post("/1/submit-listens", token, { listen_type: "playing_now", payload: [{ track_metadata: track }] })
    }).catch((e) => { if (e instanceof Refused) return { rejected: true }; throw e }),

    liked: (p) => answer(async () => {
      const token = tokenOf(p.account)
      const mbid = (p.song?.keys ?? []).find((k) => k?.kind === "mbid")?.value
      if (!mbid) throw new Refused()
      await post("/1/feedback/recording-feedback", token, { recording_mbid: mbid, score: p.on ? 1 : 0 })
    }).catch((e) => { if (e instanceof Refused) return { rejected: true }; throw e }),
  })
}
