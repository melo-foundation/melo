.pragma library
.import "names.js" as Names
.import "count.js" as Count

function blank() {
    return { placeholder: true, vid: "", title: "", channel: "", playable: true,
             duration: 0, thumbnail: "", src: "youtube", pageUrl: "", privateLink: false, live: false, songId: "",
             isPlaylist: false, videoCount: 0, views: "", age: "",
             kind: "", year: 0, album: "", albumId: "", artists: "",
             channelId: "", channelName: "", artistIds: "",
             feedback: "", notice: "", noticeUndo: "", setVideoId: "", albumKey: "", albumIndex: -1,
             songSources: "", songVideoId: "", copyCount: -1, likelyKey: "", grouped: false,
             shownTitle: "", shownArtist: "", shownAlbum: "" }
}

function toRow(r) {
    return { placeholder: false, vid: r.id, title: r.title, playable: r.playable !== false,
             channel: r.channel || "", duration: r.duration || 0,
             views: r.views || "", age: r.age || "",
             thumbnail: r.thumbnail || "", src: r.src || r.source || "youtube",
             pageUrl: r.pageUrl || "", privateLink: r.privateLink === true, live: r.live === true, songId: r.songId || "",
             isPlaylist: r.isPlaylist === true, videoCount: r.videoCount || 0,
             kind: r.kind || "", year: r.year || 0, album: r.album || "", albumId: r.albumId || "",
             artists: Array.isArray(r.artists) ? r.artists.join("\n") : "",
             channelId: r.channelId || "", channelName: r.channelName || "",
             artistIds: Array.isArray(r.artistIds) ? r.artistIds.join("\n") : "",
             feedback: r.feedback ? JSON.stringify(r.feedback) : "", notice: "", noticeUndo: "",
             setVideoId: r.setVideoId || "",
             albumKey: r.albumKey || "", albumIndex: r.albumIndex >= 0 ? r.albumIndex : -1,
             songSources: Array.isArray(r.songSources) ? r.songSources.join("\n") : "",
             songVideoId: r.songVideoId || "", copyCount: typeof r.copyCount === "number" ? r.copyCount : -1,
             likelyKey: r.likelyKey || "", grouped: r.grouped === true,
             shownTitle: r.shownTitle || "", shownArtist: r.shownArtist || "", shownAlbum: r.shownAlbum || "" }
}

function tileTrack(m) {
    const t = { id: m.vid, title: m.title, channel: m.channel, duration: m.duration, thumbnail: m.thumbnail }
    if (m.album) {
        t.album = m.album
        if (m.albumId) t.albumId = m.albumId
        if (m.year) t.year = m.year
        const names = typeof m.artists === "string" ? m.artists.split("\n").filter((a) => a.length > 0) : (m.artists || [])
        if (names.length) t.artists = names
    }
    return withIds(t, m)
}

function withIds(t, row) {
    if (row.playable === false) t.playable = false
    if (row.songId) t.songId = row.songId
    if (row.channelId) t.channelId = row.channelId
    if (row.channelName) t.channelName = row.channelName
    const ids = typeof row.artistIds === "string" ? (row.artistIds ? row.artistIds.split("\n") : [])
                                                  : (row.artistIds || [])
    const names = typeof row.artists === "string" ? (row.artists ? row.artists.split("\n") : [])
                                                  : (row.artists || [])
    if (ids.length && ids.length === names.length) { t.artistIds = ids; t.artists = names }
    if (row.albumKey) { t.albumKey = row.albumKey; t.albumIndex = row.albumIndex }
    if (row.songVideoId) t.songVideoId = row.songVideoId
    const sources = typeof row.songSources === "string" ? (row.songSources ? row.songSources.split("\n") : [])
                                                        : (row.songSources || [])
    if (sources.length) t.songSources = sources
    if (typeof row.copyCount === "number" && row.copyCount >= 0) t.copyCount = row.copyCount
    if (row.shownTitle) t.shownTitle = row.shownTitle
    if (row.shownArtist) t.shownArtist = row.shownArtist
    if (row.shownAlbum) t.shownAlbum = row.shownAlbum
    return t
}


function ink(row, base) {
    return row.playable === false ? "textFaint" : base
}

function albumPart(row) {
    if (!row.isPlaylist && row.kind && row.kind !== "song") return " · " + playlistLabel(row, false)
    const album = Names.album(row)
    return album && album !== Names.title(row) ? " · " + album : ""
}

function playlistLabel(row, withCount) {
    const parts = [row.kind || "Playlist"]
    if (row.year) parts.push(String(row.year))
    if (withCount && row.videoCount > 0) parts.push(Count.of(row.videoCount, row.kind === "Page" ? "song" : "video"))
    return parts.join(" · ")
}

function seed(model, count) {
    let keep = 0
    while (keep < model.count && keep < count && model.get(keep).placeholder === true) keep++
    if (keep < model.count) model.remove(keep, model.count - keep)
    for (let i = keep; i < count; i++) model.append(blank())
}

function beginLoad(model, count) {
    seed(model, count)
    return { fill: 0 }
}

function beginAppend(model, count, firstChunk) {
    const start = model.count
    const now = firstChunk === undefined ? count : Math.max(1, Math.min(firstChunk, count))
    for (let i = 0; i < now; i++) model.append(blank())
    return { fill: start, rest: count - now }
}

function addBlanks(model, n) {
    for (let i = 0; i < n; i++) model.append(blank())
}

function paginationChunk(tail) {
    if (tail <= 6) return tail
    return Math.ceil(tail / 2)
}

function acceptBatch(model, state, rows, hasMore) {
    const reuse = Math.min(rows.length, Math.max(0, model.count - state.fill))
    for (let i = 0; i < reuse; i++) model.set(state.fill + i, toRow(rows[i]))
    if (reuse < rows.length) {
        const tail = []
        for (let i = reuse; i < rows.length; i++) tail.push(toRow(rows[i]))
        model.append(tail)
    }
    state.fill += rows.length
    if (!hasMore) {
        if (model.count > state.fill) model.remove(state.fill, model.count - state.fill)
        return false
    }
    return state.fill < model.count
}

function apply(model, rows) {
    const st = { fill: 0 }
    acceptBatch(model, st, rows, false)
}

function placeholdersLeft(model, state) {
    return Math.max(0, model.count - state.fill)
}

function gridCols(width, growth) {
    const availW = width - 32
    const g = growth === undefined ? 4 : growth
    return Math.max(1, Math.floor(availW / (168 + availW * g / 100)))
}

function fillCount(layout, width, height, growth, cols, cellH) {
    if (height <= 0) return 12
    if (layout === "grid") {
        const c = cols > 0 ? cols : gridCols(width, growth)
        const cellW = Math.floor((width - 32) / c)
        const ch = cellH > 0 ? cellH : Math.floor((cellW - 8) * 9 / 16) + 70
        const rows = Math.max(1, Math.ceil(height / ch))
        return c * Math.min(rows, Math.max(1, Math.floor(60 / c)))
    }
    return Math.min(60, Math.max(1, Math.ceil(height / (layout === "compact" ? 28 : 54))))
}

function paginationTail(layout, width, currentCount, growth, cols) {
    if (layout !== "grid") return 3
    const c = cols === undefined || cols <= 0 ? gridCols(width, growth) : cols
    const partial = currentCount % c
    return ((c - partial) % c) + c
}
