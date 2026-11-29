// Merged multi-source search as a pure state machine over one ListModel.
//
// Each source keeps its own buffer and continuation. A view ("all", or one
// source id for a chip) is the list of rows it has committed; the model mirrors
// the current view's list, then its placeholders.
//
// Stability rule (tested in tests/qml/tst_searchmerge.qml):
//  1. A committed row never moves. New rows only fill the tail.
//  2. "all" fills its tail round-robin across sources (A1, B1, A2, B2, ...).
//  3. At the turn of a source that is still loading, filling waits with the
//     skeletons in place. Once any source of the round has answered, the wait
//     lasts graceMs; after that the loading source is skipped and rejoins the
//     rotation, in the unshown tail, when it answers.
//  4. A view commits only up to its demand (the viewport, then a chunk per
//     scroll page); buffered rows past it wait in the tail, which is where a
//     late source interleaves.
//  5. A failed or exhausted source drops out of the rotation.
.pragma library
.import "skeletonmodel.js" as SkeletonModel

const graceMs = 1000

// YouTube's answer as rows: channels, then playlists, then tracks. A channel
// row is a playlist-shaped row of kind "Channel" whose byline is its
// subscriber count. A YouTube Music playlist with `at` (the tracks its own page
// ranks above it) goes after that many tracks, as YouTube Music lists it.
function youtubeRows(results, playlists, channels) {
    const chans = (channels || []).map((c) => ({
        id: c.channelId, title: c.title, channel: c.subscribers || "",
        duration: 0, thumbnail: c.thumbnail || "",
        isPlaylist: true, videoCount: 0, kind: "Channel", channelId: c.channelId }))
    const rows = (playlists || []).map((p) => ({
        id: p.playlistId, title: p.title, channel: p.channel || "",
        duration: 0, thumbnail: p.thumbnail || "",
        isPlaylist: true, videoCount: p.videoCount || 0,
        kind: p.kind || "", year: p.year || 0, albumId: p.browseId || "",
        channelId: p.channelId || "" }))
    const tracks = results || []
    const at = (i) => (playlists[i].at || 0)
    const out = chans.concat(rows.filter((r, i) => at(i) === 0))
    for (let t = 0; t < tracks.length; t++) {
        for (let i = 0; i < rows.length; i++) if (at(i) > 0 && at(i) === t) out.push(rows[i])
        out.push(tracks[t])
    }
    return out.concat(rows.filter((r, i) => at(i) > 0 && at(i) >= tracks.length))
}

function isChannelRow(row) { return row.isPlaylist === true && row.kind === "Channel" }

function create(query, sourceIds, filter) {
    const src = {}
    for (let i = 0; i < sourceIds.length; i++)
        src[sourceIds[i]] = { rows: [], cont: "", fetching: true, failed: false, lastPage: 0 }
    return { query: query, order: sourceIds.slice(), src: src, views: {},
             filter: src[filter] || filter === "all" ? filter : "all", graceExpired: false }
}

function view(state, f) {
    if (!state.views[f])
        state.views[f] = { list: [], taken: {}, ptr: 0, demand: 0, phEnd: 0,
                           synced: 0, waiting: true }
    return state.views[f]
}

function viewSources(state, f) {
    return f === "all" ? state.order : (state.src[f] ? [f] : [])
}

// "ready": has an unshown row; "pending": fetching; "more": empty but has a
// next page; "out": failed or exhausted
function status(state, v, sid) {
    const s = state.src[sid]
    if (!s || s.failed) return "out"
    if ((v.taken[sid] || 0) < s.rows.length) return "ready"
    if (s.fetching) return "pending"
    if (s.cont) return "more"
    return "out"
}

function anyFetching(state) {
    for (const sid in state.src) if (state.src[sid].fetching) return true
    return false
}

// Fill the view's tail up to its demand. Returns the source ids to fetch.
function commit(state, v, f) {
    const ids = viewSources(state, f)
    const n = ids.length
    const fetch = []
    while (v.list.length < v.demand && n > 0) {
        let picked = false, stop = false
        for (let k = 0; k < n; k++) {
            const at = (v.ptr + k) % n
            const sid = ids[at]
            const st = status(state, v, sid)
            if (st === "ready") {
                const s = state.src[sid]
                v.list.push(s.rows[v.taken[sid] || 0])
                v.taken[sid] = (v.taken[sid] || 0) + 1
                v.ptr = (at + 1) % n
                picked = true
                break
            }
            if (st === "more" && fetch.indexOf(sid) < 0) fetch.push(sid)
            if ((st === "pending" || st === "more") && !state.graceExpired) {
                v.ptr = at
                stop = true
                break
            }
        }
        if (!picked || stop) break
    }
    v.waiting = false
    if (v.list.length < v.demand)
        for (let i = 0; i < n; i++) {
            const st = status(state, v, ids[i])
            if (st === "pending" || st === "more") v.waiting = true
        }
    // a page round fetches every source of the view low on rows, not just the
    // one whose turn came up
    if (fetch.length)
        for (let i = 0; i < n; i++) {
            const s = state.src[ids[i]]
            if (fetch.indexOf(ids[i]) >= 0 || s.failed || s.fetching || !s.cont) continue
            if (s.rows.length - (v.taken[ids[i]] || 0) < Math.max(1, s.lastPage)) fetch.push(ids[i])
        }
    if (fetch.length && !anyFetching(state)) state.graceExpired = false
    for (let i = 0; i < fetch.length; i++) state.src[fetch[i]].fetching = true
    return fetch
}

// Mirror the current view into the model: committed rows in place over the
// placeholders, then placeholders while waiting, trimmed once nothing can come.
function sync(state, model) {
    const v = view(state, state.filter)
    const len = v.list.length
    for (let i = v.synced; i < len; i++) {
        if (i < model.count) model.set(i, v.list[i])
        else model.append(v.list[i])
    }
    v.synced = len
    const target = v.waiting ? Math.max(len, v.phEnd) : len
    // past the list, a row another view left behind turns back into a skeleton
    for (let i = len; i < Math.min(target, model.count); i++)
        if (model.get(i).placeholder !== true) model.set(i, SkeletonModel.blank())
    while (model.count < target) model.append(SkeletonModel.blank())
    if (model.count > target) model.remove(target, model.count - target)
}

// commit + sync; returns the source ids the caller must fetch
function update(state, model) {
    const v = view(state, state.filter)
    const fetch = commit(state, v, state.filter)
    sync(state, model)
    return fetch
}

// A new search: `fill` placeholders, kept where the model already has them.
function begin(state, model, fill) {
    SkeletonModel.seed(model, fill)
    const v = view(state, state.filter)
    v.demand = fill
    v.phEnd = fill
    return update(state, model)
}

function accept(state, sid, rows, cont) {
    const s = state.src[sid]
    if (!s || !s.fetching) return false
    for (let i = 0; i < rows.length; i++) {
        const r = SkeletonModel.toRow(rows[i])
        r.src = sid
        s.rows.push(r)
    }
    // an empty page ends the source, or it would be fetched forever
    s.cont = rows.length ? (cont || "") : ""
    s.fetching = false
    s.lastPage = rows.length
    return true
}

function fail(state, sid) {
    const s = state.src[sid]
    if (!s) return false
    s.failed = true
    s.fetching = false
    return true
}

// A view source still loading: the caller's grace timer runs while this holds.
function waitingOnSource(state) {
    const v = view(state, state.filter)
    return v.waiting && anyFetching(state)
}

function expireGrace(state, model) {
    state.graceExpired = true
    return update(state, model)
}

function canGrow(state) {
    const f = state.filter
    const v = view(state, f)
    const ids = viewSources(state, f)
    for (let i = 0; i < ids.length; i++)
        if (status(state, v, ids[i]) !== "out") return true
    return false
}

// Scroll paging: commit `chunk` more rows, placeholders for up to `tail` of them.
function grow(state, model, chunk, tail) {
    if (!canGrow(state)) return []
    const v = view(state, state.filter)
    v.demand = Math.max(v.demand, v.list.length) + chunk
    v.phEnd = Math.max(v.phEnd, v.list.length + Math.min(chunk, tail))
    return update(state, model)
}

function initialLoading(state) {
    const v = view(state, state.filter)
    return v.list.length === 0 && v.waiting
}

// Switch views. A view seen before comes back as it was; a new one commits
// `fill` rows, or as many of its source as "all" already showed.
function setFilter(state, model, f, fill) {
    if (f !== "all" && !state.src[f]) f = "all"
    state.filter = f
    const fresh = !state.views[f]
    const v = view(state, f)
    if (fresh) {
        const all = state.views["all"]
        v.demand = Math.max(fill, f !== "all" && all ? (all.taken[f] || 0) : 0)
        v.phEnd = fill
    }
    v.synced = 0
    return update(state, model)
}

function findRow(state, pred) {
    for (const sid in state.src) {
        const rows = state.src[sid].rows
        for (let i = 0; i < rows.length; i++) if (pred(rows[i])) return rows[i]
    }
    return null
}

// Replace a row's fields everywhere it shows.
function patchRow(state, model, row, fields) {
    for (const k in fields) row[k] = fields[k]
    const v = view(state, state.filter)
    const at = v.list.indexOf(row)
    if (at >= 0 && at < v.synced) model.set(at, row)
}

function removeRow(state, model, row) {
    const s = state.src[row.src]
    if (!s) return
    const b = s.rows.indexOf(row)
    if (b < 0) return
    s.rows.splice(b, 1)
    for (const f in state.views) {
        const v = state.views[f]
        const at = v.list.indexOf(row)
        if (at < 0) continue
        v.list.splice(at, 1)
        v.taken[row.src]--
        if (f === state.filter && at < v.synced) {
            model.remove(at)
            v.synced--
        }
    }
}
