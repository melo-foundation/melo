pragma Singleton
import QtQuick
import "accounts.js" as Accounts
import "likes.js" as L

QtObject {
    id: likes

    readonly property string activeKey: Settings.cookieSource === "browser" ? Accounts.statusKey("browser", Settings.browser)
                                      : Settings.cookieSource === "guest" ? Accounts.statusKey("guest", Settings.cookieProfile)
                                      : ""
    readonly property bool signedIn: {
        const st = activeKey.length ? AccountStore.status[activeKey] : null
        return !!(st && st.signedIn)
    }
    onActiveKeyChanged: { known = ({}); settled = ({}) }

    property var known: ({})
    property var settled: ({})
    property var stored: ({})
    property bool mapRead: false
    function takeMap(ratings) {
        known = L.pruned(known, settled, ratings)
        const left = ({})
        for (const k in settled) if (known[k] !== undefined) left[k] = true
        settled = left
        stored = ratings
        mapRead = true
    }
    readonly property string playingId: PlayerState.hasTrack ? L.keyOf(PlayerState.currentTrack) : ""
    function readMap() {
        if (typeof sidecar === "undefined" || !sidecar || !sidecar.ready) return
        sidecar.rpc("likes/map", {}, (r) => { if (r && r.ok && r.result) likes.takeMap(r.result.ratings || ({})) })
    }
    property Connections sidecarLink: Connections {
        target: typeof sidecar !== "undefined" ? sidecar : null
        function onReadyChanged() { likes.readMap() }
        function onNotified(method, params) { if (method === "likes/changed") likes.takeMap(params.ratings || ({})) }
    }
    Component.onCompleted: readMap()
    readonly property string playingRating: ratingOf(playingId)
    readonly property bool playingLiked: mapRead && playingRating === "LIKE"
    readonly property bool playingDisliked: mapRead && playingRating === "DISLIKE"
    function ratingOf(id) { return L.ratingOf(known, id, playingId, PlayerState.trackInfo, stored) }

    signal failed(string videoId, string rating, string error, var track)
    function rate(id, rating, track) {
        if (!id) return
        const had = known[id]
        const shown = ratingOf(id)
        known = L.withRating(known, id, rating)
        if (settled[id]) { const s = Object.assign({}, settled); delete s[id]; settled = s }
        if (L.skips(rating, id, playingId, Settings.uiGet("dislikeSkips", true))) Player.next()
        L.send((m, p, cb) => sidecar.rpc(m, p, cb), id, rating, track, (error) => {
            likes.known = L.reverted(likes.known, id, rating, had)
            likes.failed(id, rating, error, track || null)
        }, () => { if (likes.known[id] === rating) likes.settled = L.withRating(likes.settled, id, true) }, shown)
    }
    function note(id, rating) { if (id) known = L.withRating(known, id, rating) }
    function toggle(id, wanted, track) {
        rate(id, L.toggled(ratingOf(id), wanted), L.trackFor(track, id, playingId, PlayerState.currentTrack))
    }

    function menuEntries(t) { return L.menu(t, ratingOf(L.keyOf(t)), likes.rate, mapRead) }
}
