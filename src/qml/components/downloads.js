.pragma library
.import "attach.js" as Attach

// Every download's state, for every place a track shows. `st` is
// { active: { id: { kind, state, progress } }, audio: { id: true }, video: { id: true } }:
// what is under way, and what is downloaded. Functions return a new state.

function empty() { return { active: {}, audio: {}, video: {} } }

function copy(st) {
    return { active: Object.assign({}, st.active), audio: Object.assign({}, st.audio), video: Object.assign({}, st.video) }
}

// one download/state notification: queued, active, done or failed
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

// library/downloads: everything at once
function withSnapshot(snap) {
    const out = empty()
    for (const s of (snap && snap.active) || []) out.active[s.videoId] = { kind: s.kind, state: s.state, progress: Number(s.progress) || 0 }
    for (const id of (snap && snap.audio) || []) out.audio[id] = true
    for (const id of (snap && snap.video) || []) out.video[id] = true
    return out
}

// "" | "active" | "video" | "audio": a download under way wins, then the most downloaded
function mark(st, id) {
    // an imported file is the library's own, not a download
    if (!id || String(id).startsWith("local-")) return ""
    if (st.active[id]) return "active"
    if (st.video[id]) return "video"
    if (st.audio[id]) return "audio"
    return ""
}

// A downloaded track's delete entries, audio then video, in its menu: [{ label, act }]. None
// while a download of it runs. `del(kind, id)` deletes the file and keeps the track.
function deleteEntries(st, id, del) {
    if (!id || String(id).startsWith("local-") || st.active[id]) return []
    const out = []
    if (st.audio[id]) out.push({ label: "Delete downloaded audio", act: () => del("audio", id) })
    if (st.video[id]) out.push({ label: "Delete downloaded video", act: () => del("video", id) })
    return out
}

// A download under way is no words at all: the item shimmers (DownloadShimmer). The
// line only carries this invisible mark (U+2060, zero width), so the shimmer can follow it.
const ACTIVE = "\u2060"

// the start of a track's meta line, wherever it shows: the mark while it downloads, else nothing
function prefix(st, id) { return mark(st, id) === "active" ? ACTIVE : "" }

// `host`, the card or row whose line is `text`, shimmers while its download runs; the
// overlay is built then and gone after, so an item with none pays nothing.
function pulse(host, text) {
    if (!host) return
    Attach.sync(host, String(text || "").charAt(0) === ACTIVE, "DownloadShimmer.qml", "dlShimmer")
}

// the corner radius of the card or row a shimmer covers; a plain Item has none
function cornerOf(item) { return item && item.radius ? item.radius : 0 }

// a library delta that changes what is downloaded, against st: by library.ts downloadsNow's rules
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
