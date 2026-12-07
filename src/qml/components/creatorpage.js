.pragma library
.import "count.js" as Count

// The Channel view's model: what creator/sections and creator/tab answer,
// turned into a header, a list of sections and flat display rows. Pure, so
// each kind of creator is testable without a sidecar (tst_creatorpage.qml).
//
// Artists (artist, topic, ytmArtist) show YouTube Music's shelves in its order;
// a plain channel shows its YouTube tabs; a podcast shows what its page holds.

const ARTIST_KINDS = { artist: true, topic: true, ytmArtist: true }
// shelves that are lists of songs or episodes, not cards
const ROW_SECTIONS = { topSongs: true, episodes: true }

function isArtist(kind) { return ARTIST_KINDS[kind] === true }

function kindLabel(kind) {
    if (isArtist(kind)) return "Artist"
    if (kind === "podcast") return "Podcast"
    if (kind === "channel") return "Channel"
    return ""
}

// "Artist · 4.67M subscribers · 34.3M monthly audience"
function header(c) {
    if (!c) return { name: "", meta: "", avatar: "", banner: "", handle: "", description: "",
                     views: "", videos: "", verified: false, oac: false, kind: "" }
    const meta = [kindLabel(c.kind), c.kind === "topic" ? "Topic" : "", c.handle || "", c.subscribers || "",
                  c.audience || ""].filter((s) => s.length)
    return { name: c.name || "", meta: meta.join(" · "), avatar: c.avatar || "", banner: c.banner || "",
             handle: c.handle || "", description: c.description || "",
             views: c.views || "", videos: c.videos || "", verified: c.verified === true, oac: c.oac === true,
             kind: c.kind || "" }
}

// "4,283,057,801 views · 352 videos · Joined Dec 27, 2005 · United Kingdom":
// the About panel's, else what the page itself said
function stats(hdr, about) {
    const a = about || {}
    return joinDot([a.views || hdr.views || "", a.videos || hdr.videos || "", a.joined || "", a.country || ""])
}

// the longer of the two descriptions: YouTube Music's bio or the channel's About
function description(hdr, about) {
    const a = (about && about.description) || "", h = hdr.description || ""
    return a.length > h.length ? a : h
}

// a link as the browser takes it
function linkUrl(url) {
    const u = String(url || "")
    return /^[a-z]+:\/\//i.test(u) ? u : "https://" + u
}

// ---- links ----

// The channel on YouTube: its @handle when known, else its UC… id.
// c: a creator (id, handle) or a card's ref ({ id })
function channelUrl(c) {
    if (!c || !c.id) return ""
    const h = c.handle || ""
    return /^@[\w.\-]+$/.test(h) ? "https://www.youtube.com/" + h : "https://www.youtube.com/channel/" + c.id
}
// the YouTube Music artist page, for an artist; "" otherwise
function musicUrl(c) {
    if (!c || !c.id || !isArtist(c.kind)) return ""
    return "https://music.youtube.com/channel/" + ((c.ids && c.ids.artist) || c.id)
}
// Copy link, Copy YouTube Music link (an artist), Open in browser.
// copy(text) and open(url) are the window's clipboard and browser.
function linkActs(c, copy, open) {
    const url = channelUrl(c)
    if (!url) return []
    const acts = [{ label: "Copy link", act: () => copy(url) }]
    const m = musicUrl(c)
    if (m) acts.push({ label: "Copy YouTube Music link", act: () => copy(m) })
    acts.push({ label: "Open in browser", act: () => open(url) })
    return acts
}

// the subscribe target and every id it is known by, for Subscriptions
function channelRef(c) {
    if (!c) return null
    const ids = []
    for (const k in (c.ids || {})) if (c.ids[k] && ids.indexOf(c.ids[k]) < 0 && c.ids[k] !== c.id) ids.push(c.ids[k])
    return { id: c.id, name: c.name || "", avatar: c.avatar || "", kind: c.kind || "", ids: c.ids || {}, otherIds: ids }
}

// ---- items ----

function joinDot(parts) { return parts.filter((s) => s && String(s).length).join(" · ") }

// a track as the player and the menus take it
function trackOf(t) {
    const out = { id: t.id, title: t.title || "", channel: t.channel || "", duration: t.duration || 0,
                  thumbnail: t.thumbnail || "" }
    if (t.channelId) out.channelId = t.channelId
    if (t.artists && t.artistIds && t.artists.length === t.artistIds.length) {
        out.artists = t.artists.slice(); out.artistIds = t.artistIds.slice()
    }
    for (const k of ["album", "albumId", "views", "age"]) if (t[k]) out[k] = t[k]
    return out
}

// a track's artists as links: [{ name, id }], ids only when YouTube Music gave one per name
function artistsOf(t) {
    const names = t.artists || []
    const ids = t.artistIds && t.artistIds.length === names.length ? t.artistIds : []
    return names.map((n, i) => ({ name: n, id: ids[i] || "" }))
}

// Durations and albums from the top songs' playlist onto the page's rows,
// which YouTube Music sends without them
function withDetails(items, tracks) {
    const by = {}
    for (const t of tracks || []) if (t && t.id) by[t.id] = t
    return (items || []).map((it) => {
        const t = it && it.type === "track" ? by[it.track.id] : null
        if (!t) return it
        const dur = it.duration || t.duration || 0
        const album = it.album || t.album || ""
        const track = Object.assign({}, it.track, { duration: dur })
        if (album) track.album = album
        return Object.assign({}, it, { duration: dur, album: album, track: track,
                                       sub: joinDot([it.byline, album]) })
    })
}

// The page's songs filled from the full list (creator/topSongs' items, as itemsOf
// gives them): their durations, then the songs past them, up to `limit`
function withMoreSongs(items, more, limit) {
    const out = withDetails(items, (more || []).map((i) => i.track))
    const have = {}
    for (const it of out) if (it && it.track) have[it.track.id] = true
    for (const it of more || []) {
        if (out.length >= limit) break
        if (it && it.track && !have[it.track.id]) { out.push(it); have[it.track.id] = true }
    }
    return out
}

// One creator/sections or creator/tab item, as the view uses it.
// owner: the creator's name, which an album page shows as its artist.
function itemOf(it, owner) {
    if (!it) return null
    if (it.type === "track") {
        const t = it.track
        if (t.short || t.membersOnly || t.upcoming) return null   // nothing melo can play
        const by = t.artists && t.artists.length ? t.artists.join(", ") : (t.channel || "")
        return { type: "track", title: t.title || "", thumbnail: t.thumbnail || "", duration: t.duration || 0,
                 sub: joinDot([by, t.album || ""]), cardSub: joinDot([t.views || "", t.age || ""]) || by,
                 value: t.views || "", track: trackOf(t), live: t.live === true,
                 artists: artistsOf(t), byline: by, album: t.album || "", plays: t.views || "",
                 age: t.age || "", explicit: t.explicit === true }
    }
    if (it.type === "release") {
        const r = it.release
        const sub = joinDot([r.kind || "", r.year ? String(r.year) : ""])
        return { type: "release", title: r.title || "", thumbnail: r.thumbnail || "", duration: 0,
                 sub: sub, cardSub: sub || "Album", value: "", playlistId: r.playlistId || "",
                 album: r.browseId ? { browseId: r.browseId, kind: r.kind || "Album", year: r.year || 0, artist: owner || "" } : null,
                 creator: r.channelId ? { channelId: r.channelId, channel: owner || "" } : null }
    }
    if (it.type === "playlist") {
        const p = it.playlist
        const show = (p.playlistId || "").startsWith("MPSP")
        const sub = joinDot([p.kind && p.kind !== p.channel ? p.kind : "", p.channel || "",
                             p.videoCount > 0 ? Count.of(p.videoCount, "video") : ""])
        return { type: show ? "show" : "playlist", title: p.title || "", thumbnail: p.thumbnail || "", duration: 0,
                 sub: sub, cardSub: sub || "Playlist", value: "", playlistId: p.playlistId || "",
                 ref: show ? { id: p.playlistId, name: p.title || "" } : null,
                 creator: p.channelId ? { channelId: p.channelId, channel: p.channel || "" } : null }
    }
    if (it.type === "creator") {
        const c = it.creator
        return { type: "creator", title: c.name || "", thumbnail: c.thumbnail || "", duration: 0,
                 sub: c.subtitle || "", cardSub: c.subtitle || "", value: "",
                 ref: { id: c.channelId, name: c.name || "" } }
    }
    return null
}

function itemsOf(list, owner) {
    const out = []
    for (const it of list || []) { const v = itemOf(it, owner); if (v) out.push(v) }
    return out
}

// The flat row a ListModel holds: the same roles for every kind, placeholder
// or not, so rows can be set in place and the skeletons morph.
function rowOf(item, idx) {
    if (!item || item.placeholder) return { placeholder: true, type: "", title: "", sub: "", cardSub: "",
                                            value: "", thumbnail: "", duration: 0, round: false, idx: idx }
    return { placeholder: false, type: item.type, title: item.title, sub: item.sub || "", cardSub: item.cardSub || "",
             value: item.value, thumbnail: item.thumbnail, duration: item.duration || 0,
             round: item.type === "creator", idx: idx }
}

function placeholders(n) {
    const out = []
    for (let i = 0; i < n; i++) out.push({ placeholder: true })
    return out
}

// Fill a ListModel in place: rows that exist are set, the rest appended, and
// what is left over removed. Delegates survive, so a placeholder morphs.
function applyRows(model, items, from) {
    const start = from || 0
    for (let i = 0; i < items.length; i++) {
        const r = rowOf(items[i], start + i)
        if (start + i < model.count) model.set(start + i, r)
        else model.append(r)
    }
    while (model.count > start + items.length) model.remove(model.count - 1)
}

// ---- sections ----

// What a section's More opens: a playlist (top songs, videos), a whole
// discography (albums, singles) or a channel tab.
function moreOf(sec, creator) {
    const m = sec.more
    const tabs = (creator && creator.tabs) || []
    if (m && m.browseId) {
        if (m.browseId.startsWith("VL")) return { kind: "playlist", playlistId: m.browseId.slice(2), title: sec.title }
        if (m.browseId.startsWith("MPAD")) return { kind: "discography", browseId: m.browseId, params: m.params || "", title: sec.title }
    }
    const tabFor = { live: "live", playlists: "playlists", videos: "videos", podcasts: "podcasts" }[sec.key]
    if (m && tabFor && tabs.indexOf(tabFor) >= 0) return { kind: "tab", tab: tabFor, sort: "", title: sec.title }
    return null
}

// YouTube Music's shelves, in its order
function artistSections(creator, sections) {
    const owner = creator ? creator.name : ""
    const out = []
    for (const s of sections || []) {
        const items = itemsOf(s.items, owner)
        if (!items.length) continue
        out.push({ key: s.key, title: s.title || "", layout: ROW_SECTIONS[s.key] ? "rows" : "cards",
                   items: items, more: moreOf(s, creator), loading: false })
    }
    return out
}

// A channel's tabs, each a section still to load. Popular is the Videos
// tab under its second sort.
function channelPlan(creator) {
    const tabs = (creator && creator.tabs) || []
    const plan = []
    if (tabs.indexOf("videos") >= 0) {
        plan.push({ key: "latest", title: "Latest videos", tab: "videos", sort: "" })
        plan.push({ key: "popular", title: "Popular", tab: "videos", sort: "popular" })
    }
    if (tabs.indexOf("releases") >= 0) plan.push({ key: "releases", title: "Releases", tab: "releases", sort: "" })
    if (tabs.indexOf("playlists") >= 0) plan.push({ key: "playlists", title: "Playlists", tab: "playlists", sort: "" })
    if (tabs.indexOf("live") >= 0) plan.push({ key: "live", title: "Live", tab: "live", sort: "" })
    if (tabs.indexOf("podcasts") >= 0) plan.push({ key: "podcasts", title: "Podcasts", tab: "podcasts", sort: "" })
    return plan.map((p) => ({ key: p.key, title: p.title, layout: "cards", items: [], loading: true,
                              tab: p.tab, sort: p.sort,
                              more: { kind: "tab", tab: p.tab, sort: p.sort, title: p.title } }))
}

// The token that reloads a tab under a sort, or "" when it has none
function sortToken(page, sort) {
    if (!sort || !page || !page.sorts) return ""
    const s = page.sorts.find((x) => /popular/i.test(x.label)) || (page.sorts.length > 1 ? page.sorts[1] : null)
    return s && !s.selected ? s.token : ""
}

// The page: { kind, header, sections, tabs }. tabs lists the sections that
// still wait on a creator/tab call.
function pageFor(creator, sections) {
    const kind = creator ? creator.kind : ""
    let secs
    if (kind === "channel" && creator.tabs && creator.tabs.length) secs = channelPlan(creator)
    else {
        secs = artistSections(creator, sections)
        if (!secs.length && creator && creator.tabs && creator.tabs.length) secs = channelPlan(creator)
    }
    return { kind: kind, header: header(creator), sections: secs,
             tabs: secs.filter((s) => s.loading).map((s) => s.key) }
}

// The section's tracks, for Play and for a click that plays from a row
function tracksOf(items) {
    return (items || []).filter((i) => i && i.type === "track" && !i.live).map((i) => i.track)
}

// what Play and Shuffle take: top songs, else the first section with tracks
function playable(sections) {
    const top = (sections || []).find((s) => s.key === "topSongs")
    if (top && tracksOf(top.items).length) return tracksOf(top.items)
    for (const s of sections || []) { const t = tracksOf(s.items); if (t.length) return t }
    return []
}

// The page before anything has loaded: a row shelf and card shelves
function skeletonSections(cols) {
    const n = Math.max(1, cols || 4)
    return [
        { key: "~0", title: "", layout: "rows", items: placeholders(5), more: null, loading: true },
        { key: "~1", title: "", layout: "cards", items: placeholders(n), more: null, loading: true },
        { key: "~2", title: "", layout: "cards", items: placeholders(n), more: null, loading: true },
    ]
}

// what a shelf shows on the page when More has the rest: five songs, a row
// of cards in the grid, six rows in the list, eight compact ones
function rowsFor(layout) { return layout === "compact" ? 8 : 6 }
// songs: five, ten when the page is wide enough for two columns of them
function songsFor(wide) { return wide ? 10 : 5 }
function shownCount(section, cols, layout, wide) {
    const n = section.items.length
    if (section.layout === "rows") return section.more ? Math.min(n, songsFor(wide)) : n
    if (!section.more) return n
    if (layout === "list" || layout === "compact") return Math.min(n, rowsFor(layout))
    return Math.min(n, Math.max(1, cols))
}
// the skeletons a shelf shows while it loads, as many as it will show
function placeholderCount(section, cols, layout, wide) {
    if (section.layout === "rows") return songsFor(wide)
    if (layout === "list" || layout === "compact") return rowsFor(layout)
    return Math.max(1, cols)
}
