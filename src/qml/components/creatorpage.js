.pragma library
.import "names.js" as Names
.import "count.js" as Count

const ARTIST_KINDS = { artist: true, topic: true, ytmArtist: true }
const ROW_SECTIONS = { topSongs: true, episodes: true }

function isArtist(kind) { return ARTIST_KINDS[kind] === true }

function kindLabel(kind) {
    if (isArtist(kind)) return "Artist"
    if (kind === "podcast") return "Podcast"
    if (kind === "channel") return "Channel"
    return ""
}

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

function stats(hdr, about) {
    const a = about || {}
    return joinDot([a.views || hdr.views || "", a.videos || hdr.videos || "", a.joined || "", a.country || ""])
}

function description(hdr, about) {
    const a = (about && about.description) || "", h = hdr.description || ""
    return a.length > h.length ? a : h
}

function linkUrl(url) {
    const u = String(url || "")
    return /^[a-z]+:\/\//i.test(u) ? u : "https://" + u
}

function channelUrl(c) {
    if (!c || !c.id) return ""
    const h = c.handle || ""
    return /^@[\w.\-]+$/.test(h) ? "https://www.youtube.com/" + h : "https://www.youtube.com/channel/" + c.id
}
function musicUrl(c) {
    if (!c || !c.id || !isArtist(c.kind)) return ""
    return "https://music.youtube.com/channel/" + ((c.ids && c.ids.artist) || c.id)
}
function linkActs(c, copy, open) {
    const url = channelUrl(c)
    if (!url) return []
    const acts = [{ label: "Copy link", act: () => copy(url) }]
    const m = musicUrl(c)
    if (m) acts.push({ label: "Copy YouTube Music link", act: () => copy(m) })
    acts.push({ label: "Open in browser", act: () => open(url) })
    return acts
}

function channelRef(c) {
    if (!c) return null
    const ids = []
    for (const k in (c.ids || {})) if (c.ids[k] && ids.indexOf(c.ids[k]) < 0 && c.ids[k] !== c.id) ids.push(c.ids[k])
    return { id: c.id, name: c.name || "", avatar: c.avatar || "", kind: c.kind || "", ids: c.ids || {}, otherIds: ids }
}

function joinDot(parts) { return parts.filter((s) => s && String(s).length).join(" · ") }

function trackOf(t) {
    const out = { id: t.id, title: t.title || "", channel: t.channel || "", duration: t.duration || 0,
                  thumbnail: t.thumbnail || "" }
    if (t.channelId) out.channelId = t.channelId
    if (t.artists && t.artistIds && t.artists.length === t.artistIds.length) {
        out.artists = t.artists.slice(); out.artistIds = t.artistIds.slice()
    }
    for (const k of ["album", "albumId", "views", "age", "shownTitle", "shownArtist", "shownAlbum"]) if (t[k]) out[k] = t[k]
    return out
}

function artistsOf(t) {
    const names = t.artists || []
    const ids = t.artistIds && t.artistIds.length === names.length ? t.artistIds : []
    return names.map((n, i) => ({ name: n, id: ids[i] || "" }))
}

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

function itemOf(it, owner) {
    if (!it) return null
    if (it.type === "track") {
        const t = it.track
        if (t.short || t.membersOnly || t.upcoming) return null
        const by = t.shownArtist || (t.artists && t.artists.length ? t.artists.join(", ") : (t.channel || ""))
        const album = Names.album(t)
        return { type: "track", title: Names.title(t), thumbnail: t.thumbnail || "", duration: t.duration || 0,
                 sub: joinDot([by, album]), cardSub: joinDot([t.views || "", t.age || ""]) || by,
                 value: t.views || "", track: trackOf(t), live: t.live === true,
                 artists: artistsOf(t), byline: by, album: album, plays: t.views || "",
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

function showIn(sections, change, owner) {
    const out = []
    if (!change || !change.id) return out
    for (const sec of sections || []) {
        const items = sec.items || []
        for (let i = 0; i < items.length; i++) {
            const it = items[i]
            if (!it || it.type !== "track" || !it.track || it.track.id !== change.id || (it.shownLate === true && !change.again)) continue
            const t = Object.assign({}, it.track, change.again
                ? { shownTitle: change.shownTitle || "", shownArtist: change.shownArtist || "" }
                : { shownTitle: change.shownTitle || it.track.shownTitle || "", shownArtist: change.shownArtist || it.track.shownArtist || "" })
            const item = itemOf({ type: "track", track: t }, owner)
            if (!item) continue
            item.shownLate = true
            items[i] = item
            out.push({ section: sec, at: i, item: item })
        }
    }
    return out
}

function applyRows(model, items, from) {
    const start = from || 0
    for (let i = 0; i < items.length; i++) {
        const r = rowOf(items[i], start + i)
        if (start + i < model.count) model.set(start + i, r)
        else model.append(r)
    }
    while (model.count > start + items.length) model.remove(model.count - 1)
}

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

function sortToken(page, sort) {
    if (!sort || !page || !page.sorts) return ""
    const s = page.sorts.find((x) => /popular/i.test(x.label)) || (page.sorts.length > 1 ? page.sorts[1] : null)
    return s && !s.selected ? s.token : ""
}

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

function tracksOf(items) {
    return (items || []).filter((i) => i && i.type === "track" && !i.live).map((i) => Names.playerTrack(i.track))
}

function playable(sections) {
    const top = (sections || []).find((s) => s.key === "topSongs")
    if (top && tracksOf(top.items).length) return tracksOf(top.items)
    for (const s of sections || []) { const t = tracksOf(s.items); if (t.length) return t }
    return []
}

function librarySection(tracks, owner) {
    const items = itemsOf((tracks || []).map((t) => ({ type: "track", track: t })), owner)
    if (!items.length) return null
    return { key: "library", title: "In your library", layout: "rows", items: items,
             more: items.length > songsFor(false) ? { kind: "items", title: "In your library" } : null, loading: false }
}

function libraryAlbumSection(albums) {
    const items = (albums || []).filter((a) => a && a.album).map((a) => ({
        type: "lalbum", title: a.album, thumbnail: a.thumbnail || "", duration: 0, sub: "", value: "",
        cardSub: Count.of(a.count || 0, "song"), album: a.album }))
    if (!items.length) return null
    return { key: "libraryAlbums", title: "", layout: "cards", items: items, more: null, loading: false }
}

function sourceKey(owner, n) { return "src~" + owner + "~" + n }
function isSourceKey(key, owner) { return String(key).indexOf(owner === undefined ? "src~" : "src~" + owner + "~") === 0 }

function sourceItemOf(x, kind, source, owner) {
    if (kind === "songs") return itemOf({ type: "track", track: x }, owner)
    if (kind === "albums") {
        const year = x.year ? String(x.year) : ""
        return { type: "palbum", title: x.title || "", thumbnail: x.thumbnail || "", duration: 0, sub: year,
                 cardSub: year || "Album", value: "", source: source, albumId: x.id }
    }
    if (kind === "artists")
        return { type: "creator", title: x.title || "", thumbnail: x.thumbnail || "", duration: 0, sub: "", cardSub: "",
                 value: "", ref: { artist: true, id: "", owner: "artist:" + source + ":" + x.id, name: x.title || "" } }
    return null
}

function slotSkeleton(slot, cols) {
    const n = Math.max(1, cols || 4)
    return [
        { key: sourceKey(slot.owner, 0), title: "", layout: "rows", items: placeholders(5), more: null, loading: true,
          sourceName: slot.sourceName, sourceHead: true },
        { key: sourceKey(slot.owner, 1), title: "", layout: "cards", items: placeholders(n), more: null, loading: true,
          sourceName: slot.sourceName, sourceHead: false },
    ]
}

function slotSections(slot, answer) {
    if (!answer || answer.ok === false)
        return [{ key: sourceKey(slot.owner, 0), title: "", layout: "error", items: [], more: null, loading: false,
                  sourceName: slot.sourceName, sourceHead: true, error: (answer && answer.error) || "No answer from " + slot.sourceName + ".",
                  owner: slot.owner }]
    const out = []
    for (const sec of answer.sections || []) {
        const items = []
        for (const x of sec.items || []) { const it = sourceItemOf(x, sec.kind, slot.source, answer.name || ""); if (it) items.push(it) }
        if (!items.length) continue
        out.push({ key: sourceKey(slot.owner, out.length), title: sec.title || "", layout: sec.kind === "songs" ? "rows" : "cards",
                   items: items, more: { kind: "items", title: sec.title || "" }, loading: false,
                   sourceName: slot.sourceName, sourceHead: out.length === 0, people: sec.kind === "artists" })
    }
    return out
}

function isOfferKey(key) { return String(key).indexOf("offer~") === 0 }
function offerSections(offers) {
    return (offers || []).map((o) => ({ key: "offer~" + o.owner, title: "", layout: "offer", items: [], more: null, loading: false,
                                        owner: o.owner, offer: o.name + " · " + o.sourceName }))
}
function isLibraryKey(key) { return key === "library" || key === "libraryAlbums" || isOfferKey(key) }

function withPart(sections, part, owner, next) {
    const all = sections || []
    const lib = part === "library" ? next : all.filter((s) => isLibraryKey(s.key))
    const yt = part === "youtube" ? next : all.filter((s) => !isLibraryKey(s.key) && !isSourceKey(s.key))
    let src = all.filter((s) => isSourceKey(s.key))
    if (part === "source") {
        const at = src.findIndex((s) => isSourceKey(s.key, owner))
        const rest = src.filter((s) => !isSourceKey(s.key, owner))
        src = at < 0 ? rest.concat(next) : rest.slice(0, at).concat(next, rest.slice(at))
    }
    return lib.concat(yt, src)
}

function hasMore(section, cols, layout, wide) {
    if (!section.more) return false
    if (section.more.kind !== "items") return true
    return section.items.length > shownCount(section, cols, layout, wide)
}

function skeletonSections(cols) {
    const n = Math.max(1, cols || 4)
    return [
        { key: "~0", title: "", layout: "rows", items: placeholders(5), more: null, loading: true },
        { key: "~1", title: "", layout: "cards", items: placeholders(n), more: null, loading: true },
        { key: "~2", title: "", layout: "cards", items: placeholders(n), more: null, loading: true },
    ]
}

function rowsFor(layout) { return layout === "compact" ? 8 : 6 }
function songsFor(wide) { return wide ? 10 : 5 }
function shownCount(section, cols, layout, wide) {
    const n = section.items.length
    if (section.layout === "rows") return section.more ? Math.min(n, songsFor(wide)) : n
    if (!section.more) return n
    if (layout === "list" || layout === "compact") return Math.min(n, rowsFor(layout))
    return Math.min(n, Math.max(1, cols))
}
function placeholderCount(section, cols, layout, wide) {
    if (section.layout === "rows") return songsFor(wide)
    if (layout === "list" || layout === "compact") return rowsFor(layout)
    return Math.max(1, cols)
}
