.pragma library
.import "count.js" as Count

// The Channel view's rows, as pure functions over what creator/sections,
// creator/discography and creator/tab return. One flat list: headings,
// releases, a release's tracks under it when open, videos, playlists.

const MUSIC = { artist: true, topic: true, ytmArtist: true }
function isMusic(kind) { return MUSIC[kind] === true }

function kindLabel(kind) {
    if (isMusic(kind)) return "Artist"
    if (kind === "podcast") return "Podcast"
    return "Channel"
}

// every role a row can have, so a ListModel sees one shape
function blank() {
    return { rk: "", key: "", placeholder: false, label: "", title: "", sub: "",
             year: 0, type: "", thumbnail: "", browseId: "", playlistId: "",
             vid: "", channel: "", channelId: "", artists: "", artistIds: "",
             duration: 0, views: "", age: "", live: false, upcoming: false,
             membersOnly: false, videoCount: 0, expanded: false, owner: "", num: 0,
             album: "", order: 0, playable: true }
}
function row(fields) { return Object.assign(blank(), fields) }

// The strip over the list: what this creator has, in the order shown.
// sections: the YouTube Music page's section keys; tabs: the channel's tabs.
function modesFor(kind, sections, tabs) {
    const has = (a, k) => (a || []).indexOf(k) >= 0
    const out = []
    if (kind === "podcast") {
        if (has(sections, "episodes")) out.push({ key: "episodes", label: "Episodes" })
        if (has(sections, "podcasts") || has(tabs, "podcasts")) out.push({ key: "podcasts", label: "Podcasts" })
        if (!out.length && has(tabs, "videos")) out.push({ key: "videos", label: "Videos" })
        return out
    }
    if (isMusic(kind)) {
        out.push({ key: "releases", label: "Releases" })
        if (has(tabs, "videos") || has(sections, "videos")) out.push({ key: "videos", label: "Videos" })
        if (has(tabs, "live")) out.push({ key: "live", label: "Live" })
        return out
    }
    if (has(tabs, "videos") || (!tabs || !tabs.length)) out.push({ key: "videos", label: "Videos" })
    if (has(tabs, "live")) out.push({ key: "live", label: "Live" })
    if (has(tabs, "playlists")) out.push({ key: "playlists", label: "Playlists" })
    if (has(tabs, "podcasts")) out.push({ key: "podcasts", label: "Podcasts" })
    if (has(tabs, "releases") && !out.length) out.push({ key: "releases", label: "Releases" })
    return out
}

// YouTube Music's word for a release, as one of the three shown
function releaseType(kind) {
    const k = String(kind || "")
    if (/\bEP\b/i.test(k)) return "EP"
    if (/single/i.test(k)) return "Single"
    return "Album"
}

// Albums then Singles & EPs, one row per release; order is its place in its
// own list, which YouTube Music gives newest first
function releaseRows(albums, singles) {
    const out = [], seen = {}
    const add = (list, fallback) => {
        (list || []).forEach((r, i) => {
            const key = r.browseId || r.playlistId
            if (!key || seen[key]) return
            seen[key] = true
            const type = r.kind ? releaseType(r.kind) : fallback
            out.push(row({ rk: "release", key: key, browseId: r.browseId || "", playlistId: r.playlistId || "",
                           title: r.title || "", year: r.year || 0, type: type,
                           thumbnail: r.thumbnail || "", channelId: r.channelId || "", order: i }))
        })
    }
    add(albums, "Album")
    add(singles, "Single")
    return out
}

const TYPE_RANK = { Album: 0, EP: 1, Single: 2 }

// sort: "newest" | "oldest" | "type"; a release without a year goes last
function sortReleases(rows, sort) {
    const yr = (r) => r.year || 0
    const out = rows.slice()
    out.sort((a, b) => {
        if (sort === "type") {
            const t = TYPE_RANK[a.type] - TYPE_RANK[b.type]
            if (t) return t
        }
        if (!yr(a) !== !yr(b)) return yr(a) ? -1 : 1
        // inside a year the two lists cannot be interleaved by date: albums first
        if (sort === "oldest") return yr(a) - yr(b) || TYPE_RANK[b.type] - TYPE_RANK[a.type] || b.order - a.order
        return yr(b) - yr(a) || TYPE_RANK[a.type] - TYPE_RANK[b.type] || a.order - b.order
    })
    return out
}

// filter: "all" | "albums" | "singles" (Singles takes the EPs)
function filterReleases(rows, filter) {
    if (filter === "albums") return rows.filter((r) => r.type === "Album")
    if (filter === "singles") return rows.filter((r) => r.type !== "Album")
    return rows.slice()
}

const TYPE_HEAD = { Album: "Albums", EP: "EPs", Single: "Singles" }

// the shown releases with a heading wherever the year (or, sorted by type,
// the type) changes
function releaseList(rows, sort, filter) {
    const list = sortReleases(filterReleases(rows, filter), sort)
    const out = []
    let last = null
    for (const r of list) {
        const h = sort === "type" ? TYPE_HEAD[r.type] : (r.year ? String(r.year) : "—")
        if (h !== last) { out.push(row({ rk: "head", key: "head:" + h, label: h })); last = h }
        out.push(r)
    }
    return out
}

// ---- uploads ----

const UNIT_DAYS = { second: 1 / 86400, minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30.44, year: 365.25 }

// "3 weeks ago", "Streamed 2 months ago" -> { n, unit }, or null
function ageParts(age) {
    const m = /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i.exec(String(age || ""))
    return m ? { n: parseInt(m[1], 10), unit: m[2].toLowerCase() } : null
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
                "August", "September", "October", "November", "December"]

// The heading an upload goes under: its month, or its year once YouTube only
// says years. now: ms. "" when the age says nothing.
function monthOf(age, now) {
    const p = ageParts(age)
    if (!p) return ""
    const d = new Date(now)
    if (p.unit === "year") return String(d.getFullYear() - p.n)
    if (p.unit === "month") {
        const t = new Date(d.getFullYear(), d.getMonth() - p.n, 1)
        return MONTHS[t.getMonth()] + " " + t.getFullYear()
    }
    const t = new Date(now - p.n * UNIT_DAYS[p.unit] * 86400000)
    return MONTHS[t.getMonth()] + " " + t.getFullYear()
}

// one creator/tab item as a row; members-only and upcoming items show but do not play
function itemRow(it) {
    if (!it) return null
    if (it.type === "track" && it.track) {
        const t = it.track
        if (t.short) return null
        return row({ rk: "video", key: "v:" + t.id, vid: t.id, title: t.title || "", channel: t.channel || "",
                     channelId: t.channelId || "", duration: t.duration || 0, thumbnail: t.thumbnail || "",
                     views: t.views || "", age: t.age || "", live: t.live === true, upcoming: t.upcoming === true,
                     membersOnly: t.membersOnly === true,
                     artists: Array.isArray(t.artists) ? t.artists.join("\n") : "",
                     artistIds: Array.isArray(t.artistIds) ? t.artistIds.join("\n") : "",
                     playable: t.upcoming !== true && t.membersOnly !== true })
    }
    if (it.type === "playlist" && it.playlist) {
        const p = it.playlist
        return row({ rk: "release", key: "p:" + p.playlistId, playlistId: p.playlistId, title: p.title || "",
                     type: "Playlist", videoCount: p.videoCount || 0, thumbnail: p.thumbnail || "",
                     channel: p.channel || "", channelId: p.channelId || "" })
    }
    if (it.type === "release" && it.release) {
        const r = it.release
        return row({ rk: "release", key: r.browseId || r.playlistId, browseId: r.browseId || "",
                     playlistId: r.playlistId || "", title: r.title || "", year: r.year || 0,
                     type: r.kind ? releaseType(r.kind) : "Album", thumbnail: r.thumbnail || "",
                     channelId: r.channelId || "" })
    }
    return null
}

function itemRows(items) {
    const out = []
    for (const it of items || []) { const r = itemRow(it); if (r) out.push(r) }
    return out
}

// uploads under month headings; rows with no age (playlists) get none.
// last: the heading the list already ends on, so a next page continues it
function withMonths(rows, now, last) {
    const out = []
    let h = last || ""
    for (const r of rows) {
        const m = r.rk === "video" ? monthOf(r.age, now) : ""
        if (m && m !== h) { out.push(row({ rk: "head", key: "head:" + m, label: m })); h = m }
        out.push(r)
    }
    return out
}

// ---- tracks ----

// skeleton rows an opening release shows until its tracks land
function guessTracks(type) { return type === "Single" ? 1 : type === "EP" ? 5 : 10 }

function trackRows(owner, tracks) {
    return (tracks || []).map((t, i) => row({
        rk: "track", key: owner + ":" + i, owner: owner, num: i + 1, vid: t.id, title: t.title || "",
        channel: t.channel || "", channelId: t.channelId || "", duration: t.duration || 0,
        thumbnail: t.thumbnail || "", album: t.album || "",
        artists: Array.isArray(t.artists) ? t.artists.join("\n") : "",
        artistIds: Array.isArray(t.artistIds) ? t.artistIds.join("\n") : "" }))
}

function skeletonTracks(owner, n) {
    const out = []
    for (let i = 0; i < n; i++) out.push(row({ rk: "track", key: owner + ":" + i, owner: owner, num: i + 1, placeholder: true }))
    return out
}

// the track a row plays, ids carried as the player and the menus expect
// an open release is followed by its tracks, or skeletons until they land.
// open: { key: true }; tracks: { key: [track] }
function withTracks(list, open, tracks) {
    const out = []
    for (const r of list) {
        if (r.rk !== "release" || !open[r.key]) { out.push(r); continue }
        out.push(Object.assign({}, r, { expanded: true }))
        const ts = tracks[r.key]
        for (const t of ts ? trackRows(r.key, ts) : skeletonTracks(r.key, guessTracks(r.type))) out.push(t)
    }
    return out
}

function trackOf(m) {
    const t = { id: m.vid, title: m.title, channel: m.channel, duration: m.duration,
                thumbnail: m.thumbnail, source: "youtube" }
    if (m.channelId) t.channelId = m.channelId
    const ids = m.artistIds ? String(m.artistIds).split("\n") : []
    const names = m.artists ? String(m.artists).split("\n") : []
    if (ids.length && ids.length === names.length) { t.artistIds = ids; t.artists = names }
    if (m.album) t.album = m.album
    return t
}

function fmtDur(s) {
    if (!s) return ""
    s = Math.floor(s)
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
    const mm = h ? (m < 10 ? "0" : "") + m : String(m)
    return (h ? h + ":" : "") + mm + ":" + (r < 10 ? "0" : "") + r
}

// a release row's second line: type and year, or a playlist's count
function releaseMeta(m) {
    if (m.type === "Playlist") return m.videoCount > 0 ? Count.of(m.videoCount, "video") : "Playlist"
    return m.year ? m.type + " · " + m.year : m.type
}

// a video row's second line
function videoMeta(m) {
    const parts = []
    if (m.live) parts.push("Live")
    if (m.upcoming) parts.push("Upcoming")
    if (m.membersOnly) parts.push("Members only")
    if (m.views) parts.push(m.views)
    if (m.age) parts.push(m.age)
    return parts.join(" · ")
}

// Fisher–Yates, for Shuffle
function shuffled(list) {
    const a = list.slice()
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const t = a[i]; a[i] = a[j]; a[j] = t
    }
    return a
}

// Write `rows` into a ListModel in place: rows that keep their place keep
// their delegate (a skeleton morphs, an open release keeps its tracks drawn),
// the rest are set, appended or trimmed once at the end.
function applyRows(model, rows) {
    for (let i = 0; i < rows.length; i++) {
        if (i < model.count) {
            const cur = model.get(i)
            if (cur.key === rows[i].key && cur.placeholder === rows[i].placeholder && cur.expanded === rows[i].expanded) continue
            model.set(i, rows[i])
        } else model.append(rows[i])
    }
    if (model.count > rows.length) model.remove(rows.length, model.count - rows.length)
}
