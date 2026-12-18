.pragma library
.import "skeletonmodel.js" as SkeletonModel

const graceMs = 1000
const groupLengthS = 14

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

function siteOf(text) {
    const m = /^https?:\/\/([^\/?#\s]+)\S*$/i.exec(String(text || "").trim())
    return m ? m[1].toLowerCase().replace(/:\d+$/, "").split(".").slice(-2).join(".") : ""
}
function ofPastedSite(query, rows) {
    const site = siteOf(query)
    return site ? rows.filter((r) => siteOf(r.pageUrl) === site) : rows
}

function isChannelRow(row) { return row.isPlaylist === true && row.kind === "Channel" }

function create(query, sourceIds, filter, opts) {
    const src = {}
    for (let i = 0; i < sourceIds.length; i++)
        src[sourceIds[i]] = { rows: [], cont: "", fetching: true, failed: false, lastPage: 0 }
    return { query: query, order: sourceIds.slice(), src: src, views: {}, lent: [],
             filter: src[filter] || filter === "all" ? filter : "all", graceExpired: false,
             merge: !!(opts && opts.merge), group: !!(opts && opts.group), filtered: !!(opts && opts.filtered) }
}

function view(state, f) {
    if (!state.views[f])
        state.views[f] = { list: [], taken: {}, ptr: 0, demand: 0, phEnd: 0,
                           synced: 0, waiting: true, all: f === "all",
                           songs: {}, pulled: new Set(), grouped: new Set() }
    return state.views[f]
}

function hidden(state, v, row) {
    return v.all && (v.pulled.has(row) || (state.merge && !!row.songId && !!v.songs[row.songId]))
}

function skipHidden(state, v, sid) {
    const rows = state.src[sid].rows
    let k = v.taken[sid] || 0
    while (k < rows.length && hidden(state, v, rows[k])) k++
    v.taken[sid] = k
}

function push(v, row, grouped) {
    v.list.push(row)
    if (row.songId && !v.songs[row.songId]) v.songs[row.songId] = row
    if (grouped) v.grouped.add(row)
}

function pullGroup(state, v, lead) {
    if (!lead.likelyKey || !(lead.duration > 0)) return
    for (let i = 0; i < state.order.length; i++) {
        const sid = state.order[i]
        const s = state.src[sid]
        if (!s) continue
        for (let k = v.taken[sid] || 0; k < s.rows.length; k++) {
            const r = s.rows[k]
            if (r.likelyKey !== lead.likelyKey || !(r.duration > 0)
                || Math.abs(r.duration - lead.duration) > groupLengthS || hidden(state, v, r)) continue
            push(v, r, true)
            v.pulled.add(r)
        }
    }
}

function lend(state, lead, from) {
    if (!lead || lead === from || lead.thumbnail || !from.thumbnail) return
    lead.thumbnail = from.thumbnail
    state.lent.push(lead)
}

function borrow(state, lead) {
    if (lead.thumbnail || !lead.songId) return
    for (const sid in state.src) {
        const rows = state.src[sid].rows
        for (let i = 0; i < rows.length; i++)
            if (rows[i].songId === lead.songId && rows[i].thumbnail) { lend(state, lead, rows[i]); return }
    }
}

function shown(v, row) {
    return v.grouped.has(row) ? Object.assign({}, row, { grouped: true }) : row
}

function viewSources(state, f) {
    return f === "all" ? state.order : (state.src[f] ? [f] : [])
}

function status(state, v, sid) {
    const s = state.src[sid]
    if (!s) return "out"
    skipHidden(state, v, sid)
    if ((v.taken[sid] || 0) < s.rows.length) return "ready"
    if (s.failed) return "out"
    if (s.fetching) return "pending"
    if (s.cont) return "more"
    return "out"
}

function anyFetching(state) {
    for (const sid in state.src) if (state.src[sid].fetching) return true
    return false
}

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
                const row = s.rows[v.taken[sid] || 0]
                v.taken[sid] = (v.taken[sid] || 0) + 1
                push(v, row, false)
                if (v.all && state.merge) borrow(state, row)
                if (v.all && state.group) pullGroup(state, v, row)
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

function sync(state, model) {
    const v = view(state, state.filter)
    const len = v.list.length
    for (let i = v.synced; i < len; i++) {
        if (i < model.count) model.set(i, shown(v, v.list[i]))
        else model.append(shown(v, v.list[i]))
    }
    v.synced = len
    for (let i = 0; i < state.lent.length; i++) {
        const at = v.list.indexOf(state.lent[i])
        if (at >= 0 && at < len) model.set(at, shown(v, v.list[at]))
    }
    state.lent = []
    const target = v.waiting ? Math.max(len, v.phEnd) : len
    for (let i = len; i < Math.min(target, model.count); i++)
        if (model.get(i).placeholder !== true) model.set(i, SkeletonModel.blank())
    while (model.count < target) model.append(SkeletonModel.blank())
    if (model.count > target) model.remove(target, model.count - target)
}

function update(state, model) {
    const v = view(state, state.filter)
    const fetch = commit(state, v, state.filter)
    sync(state, model)
    return fetch
}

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
        if (sid !== "youtube" || !rows[i].source) r.src = sid
        s.rows.push(r)
        const all = state.views["all"]
        if (state.merge && all && r.songId) lend(state, all.songs[r.songId], r)
    }
    s.empties = rows.length ? 0 : (s.empties || 0) + 1
    const goOn = rows.length > 0 || (state.filtered && s.empties < 3)
    s.cont = goOn ? (cont || "") : ""
    s.fetching = false
    s.lastPage = rows.length
    return true
}

function fail(state, sid, notice) {
    const s = state.src[sid]
    if (!s || !s.fetching) return false
    s.failed = true
    s.fetching = false
    if (notice && notice.text) {
        s.notice = { text: String(notice.text), fix: String(notice.fix || "") }
        s.retryCont = s.cont
        s.cont = ""
    }
    return true
}

function notices(state) {
    const out = {}
    for (const sid in state.src) if (state.src[sid].failed && state.src[sid].notice) out[sid] = state.src[sid].notice
    return out
}

function retry(state, model, sid) {
    const s = state.src[sid]
    if (!s || !s.failed) return false
    s.notice = null
    s.failed = false
    s.fetching = true
    s.cont = s.retryCont || ""
    s.retryCont = ""
    update(state, model)
    return true
}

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

function patchRow(state, model, row, fields) {
    for (const k in fields) row[k] = fields[k]
    const v = view(state, state.filter)
    const at = v.list.indexOf(row)
    if (at >= 0 && at < v.synced) model.set(at, shown(v, row))
}

function show(state, model, changes) {
    for (let j = 0; j < changes.length; j++) {
        const c = changes[j]
        if (!c || !c.id) continue
        for (const sid in state.src) {
            const rows = state.src[sid].rows
            for (let i = 0; i < rows.length; i++) {
                const row = rows[i]
                if (row.vid !== c.id || row.isPlaylist === true || (!c.again && (row.shownTitle || row.shownArtist))) continue
                patchRow(state, model, row, { shownTitle: c.shownTitle || "", shownArtist: c.shownArtist || "" })
            }
        }
    }
}

function removeRow(state, model, row) {
    const s = state.src[row.src]
    if (!s) return
    const b = s.rows.indexOf(row)
    if (b < 0) return
    s.rows.splice(b, 1)
    for (const f in state.views) {
        const v = state.views[f]
        if (b < (v.taken[row.src] || 0)) v.taken[row.src]--
        v.pulled.delete(row)
        v.grouped.delete(row)
        const at = v.list.indexOf(row)
        if (at < 0) continue
        v.list.splice(at, 1)
        if (f === state.filter && at < v.synced) {
            model.remove(at)
            v.synced--
        }
    }
}
