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
    if (!id) return ""
    if (st.active[id]) return "active"
    if (st.video[id]) return "video"
    if (st.audio[id]) return "audio"
    return ""
}

function percent(p) { return Math.floor(Math.max(0, Math.min(1, p)) * 100) + "%" }

// the start of a track's meta line, wherever it shows: Spotify and YouTube Music
// mark a download beside the subtitle, a ring while it runs and a check once done
function prefix(st, id) {
    const m = mark(st, id)
    if (m === "active") {
        const a = st.active[id]
        return "↓ " + (a.kind === "video" ? "video " : "") + (a.state === "queued" ? "queued" : percent(a.progress)) + " · "
    }
    if (m === "video") return "✓ video · "
    if (m === "audio") return "✓ "
    return ""
}

// A meta line that starts with a download under way gets the loading pulse behind
// it; the pulse is built then and gone after, so a line with none pays nothing.
function pulse(host, text) {
    if (!host) return
    Attach.sync(host, String(text || "").charAt(0) === "\u2193", "DownloadPulse.qml", "dlPulse")
}
