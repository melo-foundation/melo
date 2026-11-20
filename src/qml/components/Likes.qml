pragma Singleton
import QtQuick
import "accounts.js" as Accounts
import "likes.js" as L

// YouTube likes and dislikes, for a signed-in account only: whether the
// account in use is signed in, how each video is rated, and the calls. A
// video's rating is the one set in this session, else the playing video's
// from YouTube's /next, else neither.
QtObject {
    id: likes

    // the identity in use, as cookies/status last answered for it; No account is never signed in
    readonly property string activeKey: Settings.cookieSource === "browser" ? Accounts.statusKey("browser", Settings.browser)
                                      : Settings.cookieSource === "guest" ? Accounts.statusKey("guest", Settings.cookieProfile)
                                      : ""
    readonly property bool signedIn: {
        const st = activeKey.length ? AccountStore.status[activeKey] : null
        return !!(st && st.signedIn)
    }
    // another account has other ratings
    onActiveKeyChanged: known = ({})

    // video id -> rating, for every change made this session
    property var known: ({})
    readonly property string playingId: PlayerState.hasTrack ? L.videoIdOf(PlayerState.currentTrack) : ""
    readonly property string playingRating: ratingOf(playingId)
    readonly property bool playingLiked: playingRating === "LIKE"
    readonly property bool playingDisliked: playingRating === "DISLIKE"
    function ratingOf(id) { return L.ratingOf(known, id, playingId, PlayerState.trackInfo) }

    signal failed(string videoId, string rating, string error)
    // The one place a rating is set: shown at once, put back if YouTube refuses.
    // A dislike of the playing track skips it unless "Skip on dislike" is off.
    function rate(id, rating) {
        if (!id || !signedIn) return
        const had = known[id]
        known = L.withRating(known, id, rating)
        if (L.skips(rating, id, playingId, Settings.uiGet("dislikeSkips", true))) Player.next()
        sidecar.rpc(L.method(rating), { videoId: id }, (r) => {
            if (r && r.ok) return
            likes.known = L.reverted(likes.known, id, rating, had)
            likes.failed(id, rating, r && r.error ? String(r.error) : "")
        })
    }
    // a rating YouTube already took elsewhere (an edit to Liked videos)
    function note(id, rating) { if (id) known = L.withRating(known, id, rating) }
    // the bar's buttons: Like or Dislike, on when off and off when on
    function toggle(id, wanted) { rate(id, L.toggled(ratingOf(id), wanted)) }

    // a track's menu entries, Like then Dislike; none where there is nothing to rate
    function menuEntries(t) {
        const id = L.videoIdOf(t)
        if (!signedIn || !id) return []
        return L.entries(ratingOf(id)).map((e) => ({ label: e.label, act: () => likes.rate(id, e.rating) }))
    }
}
