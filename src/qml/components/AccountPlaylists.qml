pragma Singleton
import QtQuick
import "accountplaylists.js" as AP

QtObject {
    id: ap

    property var rpc: (method, params, cb) => sidecar.rpc(method, params, cb)
    property bool signedIn: Likes.signedIn
    property string activeKey: Likes.activeKey
    property var reply: null
    readonly property var playlists: AP.shown(signedIn, reply, activeKey)

    function refresh(fresh) {
        if (!signedIn || !activeKey.length) return
        const key = activeKey
        ap.rpc("account/playlists", { fresh: fresh === true }, (r) => {
            if (ap.activeKey !== key || !r || !r.ok || !r.result) return
            if (ap.reply && (r.result.at || 0) < (ap.reply.at || 0)) return
            ap.reply = r.result
        })
    }

    signal failed(var req, string error)
    signal trackAdded(string playlistId, var track)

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

    signal copied(string title, string to, int skipped)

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

    function inStep(req) {
        const pid = req.playlistId
        if ((pid === "LL" || pid === "LM") && typeof Likes !== "undefined")
            Likes.note(req.videoId, req.action === "add" ? "LIKE" : "INDIFFERENT")
    }

    property var library: typeof Library !== "undefined" ? Library : null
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

    function start() { refresh(false); refresh(true) }
    onSignedInChanged: { if (signedIn) start(); else reply = null }
    onActiveKeyChanged: { reply = null; start() }
    Component.onCompleted: start()
}
