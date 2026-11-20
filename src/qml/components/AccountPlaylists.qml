pragma Singleton
import QtQuick
import "accountplaylists.js" as AP

// The signed-in account's YouTube and YouTube Music playlists, read on start and on each
// Library open; the sidecar keeps the last read for the next start.
QtObject {
    id: ap

    // the sidecar call; a test hands in its own
    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb)
    property bool signedIn: Likes.signedIn
    property string activeKey: Likes.activeKey
    property var reply: null
    readonly property var playlists: AP.shown(signedIn, reply, activeKey)

    // fresh: read again unless the sidecar just did
    function refresh(fresh) {
        if (!signedIn || !activeKey.length) return
        const key = activeKey
        ap.rpc("account/playlists", { fresh: fresh === true }, (r) => {
            if (ap.activeKey !== key || !r || !r.ok || !r.result) return
            // an older read landing late does not replace a newer one
            if (ap.reply && (r.result.at || 0) < (ap.reply.at || 0)) return
            ap.reply = r.result
        })
    }

    signal failed(var req, string error)
    // a track added on YouTube, for an open list of that playlist
    signal trackAdded(string playlistId, var track)

    // One edit: shown at once, put back if YouTube refuses. req: { action, playlistId,
    // videoId, setVideoId, title, videoIds, track }; done(ok, error, result).
    function edit(req, done) {
        const finish = (ok, err, res) => { if (done) done(ok, err, res) }
        if (!signedIn || !activeKey.length) { finish(false, "401: not signed in"); return }
        const key = activeKey
        const before = ap.reply
        const after = AP.edited(before, req)
        if (after) ap.reply = after
        const wire = { action: req.action }
        for (const k of ["playlistId", "videoId", "setVideoId", "title", "videoIds"]) if (req[k] !== undefined) wire[k] = req[k]
        ap.rpc("account/edit", wire, (r) => {
            if (!r || !r.ok) {
                // a read that landed meanwhile is YouTube's word; else what was shown before
                if (ap.reply === after && ap.activeKey === key) ap.reply = before
                const err = r && r.error ? String(r.error) : ""
                ap.failed(req, err)
                finish(false, err)
                return
            }
            const res = r.result || {}
            if (req.action === "create" && res.playlistId && ap.reply && ap.activeKey === key)
                ap.reply = AP.created(ap.reply, { playlistId: res.playlistId, title: req.title,
                    thumbnail: (req.videoIds || []).length ? "https://i.ytimg.com/vi/" + req.videoIds[0] + "/hqdefault.jpg" : "",
                    count: res.added || 0, subtitle: "" })
            ap.inStep(req)
            if (req.action === "add" && req.track) ap.trackAdded(req.playlistId, req.track)
            finish(true, "", res)
        })
    }

    // a copy made: to "youtube" or "melo"; skipped: tracks with no YouTube video
    signal copied(string title, string to, int skipped)

    // Copy to YouTube: a private playlist of the same name and tracks, a card of its own
    function copyToYouTube(title, tracks, done) {
        const ids = []
        let skipped = 0
        for (const t of tracks || []) {
            const v = AP.videoIdOf(t)
            if (v.length) ids.push(v); else skipped++
        }
        edit({ action: "create", title: title, videoIds: ids }, (ok, err, res) => {
            if (ok) ap.copied(title, "youtube", skipped)
            if (done) done(ok, err, res)
        })
    }

    // Copy to melo: one of melo's own playlists, never tied to the one it came from
    function copyToMelo(title, tracks, download, done) {
        const ts = tracks || []
        if (!ts.length) { if (done) done(false); return }
        ap.rpc("library/copyPlaylist", { title: title, thumbnail: ts[0].thumbnail || "", tracks: ts }, (r) => {
            const ok = !!(r && r.ok)
            if (ok && download && ap.library) ap.library.downloadAll(ts.map((t) => t.id))
            if (ok) ap.copied(title, "melo", 0)
            if (done) done(ok)
        })
    }

    // the whole list, page by page, up to YouTube's 5000; History its first page
    function tracksOf(pid, cb) {
        const out = []
        const take = (ts) => { for (const t of ts || []) out.push(Object.assign({}, t, { source: "youtube" })) }
        const more = (cursor) => {
            if (!cursor.length || out.length >= 5000) { cb(out.slice(0, 5000)); return }
            ap.rpc("yt/getPlaylistMore", { cursor: cursor, count: 100 }, (r) => {
                const ok = r && r.ok && r.result && r.result.ok
                const ts = ok ? (r.result.tracks || []) : []
                take(ts)
                more(ok && ts.length ? (r.result.cursor || "") : "")
            })
        }
        ap.rpc("yt/getPlaylistTracks", { playlistId: pid }, (r) => {
            const ok = r && r.ok && r.result && r.result.ok
            if (ok) take(r.result.tracks)
            more(ok && pid !== "FEhistory" ? (r.result.cursor || "") : "")
        })
    }

    // the like follows what YouTube took
    function inStep(req) {
        const pid = req.playlistId
        if ((pid === "LL" || pid === "LM") && typeof Likes !== "undefined")
            Likes.note(req.videoId, req.action === "add" ? "LIKE" : "INDIFFERENT")
    }

    // the library; a test hands in its own
    property var library: typeof Library !== "undefined" ? Library : null
    // melo's playlists saved under an account id take local ids, so each side is its own card
    property var rehoming: ({})
    function rehome() {
        if (!ap.library) return
        for (const p of ap.playlists) {
            const pid = String(p.playlistId || "")
            if (!pid.length || ap.rehoming[pid] || !ap.library.hasPlaylist(pid)) continue
            ap.rehoming[pid] = true
            ap.rpc("library/rehomePlaylist", { playlistId: pid }, () => { delete ap.rehoming[pid] })
        }
    }
    onPlaylistsChanged: rehome()
    property Connections libraryCounts: Connections {
        target: ap.library
        ignoreUnknownSignals: true
        function onCountsChanged() { Qt.callLater(ap.rehome) }
    }

    // the last read at once, then a new one
    function start() { refresh(false); refresh(true) }
    onSignedInChanged: { if (signedIn) start(); else reply = null }
    onActiveKeyChanged: { reply = null; start() }
    Component.onCompleted: start()
}
