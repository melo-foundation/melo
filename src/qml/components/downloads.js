.pragma library
.import "attach.js" as Attach

function empty() { return { active: {}, audio: {}, video: {} } }

function copy(st) {
    return { active: Object.assign({}, st.active), audio: Object.assign({}, st.audio), video: Object.assign({}, st.video) }
}

function withState(st, s) {
    const out = copy(st)
    if (!s || !s.videoId) return out
    if (s.state === "done" || s.state === "failed") {
        delete out.active[s.videoId]
        if (s.state === "done") {
            out.audio[s.videoId] = true
            if (s.kind === "video") out.video[s.videoId] = true
        }
    } else {
        out.active[s.videoId] = { kind: s.kind, state: s.state, progress: Number(s.progress) || 0 }
    }
    return out
}

function withSnapshot(snap) {
    const out = empty()
    for (const s of (snap && snap.active) || []) out.active[s.videoId] = { kind: s.kind, state: s.state, progress: Number(s.progress) || 0 }
    for (const id of (snap && snap.audio) || []) out.audio[id] = true
    for (const id of (snap && snap.video) || []) out.video[id] = true
    return out
}

function wanted(t) {
    return !!(t && t.id) && !t.downloaded && !String(t.id).startsWith("local-")
}

function downloadable(t, downloadsFrom, streams) {
    if (!wanted(t)) return false
    const s = t.source ? String(t.source) : ""
    if (!s || s === "youtube" || downloadsFrom(s)) return true
    for (const c of (streams ? streams(t.id) : null) || []) if (downloadsFrom(String(c))) return true
    return false
}

function mark(st, id) {
    if (!id || String(id).startsWith("local-")) return ""
    if (st.active[id]) return "active"
    if (st.video[id]) return "video"
    if (st.audio[id]) return "audio"
    return ""
}

function deleteEntries(st, id, del) {
    if (!id || String(id).startsWith("local-") || st.active[id]) return []
    const out = []
    if (st.audio[id]) out.push({ label: "Delete downloaded audio", act: () => del("audio", id) })
    if (st.video[id]) out.push({ label: "Delete downloaded video", act: () => del("video", id) })
    return out
}

const ACTIVE = "\u2060"

function prefix(st, id, checking) { return mark(st, id) === "active" || (!!checking && !!id && checking[id] === true) ? ACTIVE : "" }

function withoutRemoved(checking, d) {
    const gone = d && d.tracks && d.tracks.remove
    if (!gone || !gone.some((id) => checking[id] === true)) return checking
    const out = Object.assign({}, checking)
    for (const id of gone) delete out[id]
    return out
}

function withChecking(checking, n) {
    if (!n || !n.ids || !n.ids.length) return checking
    const out = Object.assign({}, checking)
    for (const id of n.ids) {
        if (n.on === true) out[id] = true
        else delete out[id]
    }
    return out
}

function pulse(host, text) {
    if (!host) return
    Attach.sync(host, String(text || "").charAt(0) === ACTIVE, "DownloadShimmer.qml", "dlShimmer")
}

function cornerOf(item) { return item && item.radius ? item.radius : 0 }

function deltaTouches(st, d) {
    const t = d && d.tracks
    if (!t) return true
    const audio = (st && st.audio) || {}, video = (st && st.video) || {}
    for (const id of t.remove || []) if (audio[id] || video[id]) return true
    for (const x of t.upsert || []) {
        if (!x || !x.id) continue
        const yt = !String(x.id).startsWith("local-")
        if (!!audio[x.id] !== !!(x.downloaded && !x.ownFile && yt)) return true
        if (!!video[x.id] !== !!(x.videoFile && yt)) return true
    }
    return false
}

var ADD_CHOICES = [{ value: "both", label: "Both" }, { value: "add", label: "Add only" }, { value: "download", label: "Add + download" }]
function addChoice(v) {
    if (v === "add" || v === "library" || v === "playlist") return "add"
    return v === "download" ? "download" : "both"
}
