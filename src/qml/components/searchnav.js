.pragma library

// The search results page: where Back from it goes, and when Enter shows the
// results it already has.

var HOME = 0, RESULTS = 2, PLAYLIST = 3, VISUALIZER = 4, NOW_PLAYING = 5, CHANNEL = 7

// The origin after opening the results from `view`. A search from the results,
// or from a playlist opened from them, keeps the first search's origin.
function originFrom(view, playlistReturnView, origin, channelReturnView) {
    return inSearch(view, playlistReturnView, channelReturnView) ? origin : view
}

// The results page, and a playlist or channel opened from it (or from the other
// one opened from it), are inside search; the field keeps its text there and
// clears on leaving.
function inSearch(view, playlistReturnView, channelReturnView) {
    const opened = (from, other) => from === RESULTS || (from === other && (other === PLAYLIST ? playlistReturnView : channelReturnView) === RESULTS)
    if (view === RESULTS) return true
    if (view === PLAYLIST) return opened(playlistReturnView, CHANNEL)
    if (view === CHANNEL) return opened(channelReturnView, PLAYLIST)
    return false
}

// `view`, or Home when it needs a track and none is loaded.
function available(view, hasTrack) {
    return (view === VISUALIZER || view === NOW_PLAYING) && !hasTrack ? HOME : view
}

// What Back does from `view`: the view to show, or -1 where it does nothing.
function backFrom(view, origin, playlistReturnView, hasTrack) {
    if (view === RESULTS) return available(origin, hasTrack)
    if (view === PLAYLIST) return available(playlistReturnView, hasTrack)
    return -1
}

// The text and filters a search ran with.
function key(text, filters) { return text + "\n" + JSON.stringify(filters || {}) }

// Enter shows the results in hand when they answer the same text and filters.
function reuses(wanted, shown, hasRows, searching) {
    return wanted === shown && (hasRows || searching)
}

// Enter in the field. nav: { view, origin, playlistReturnView, shown }, shown
// being the key of the results in hand. Gives the view, the origin, and
// whether a new search runs.
function enter(nav, wanted, fresh, hasRows, searching) {
    return { view: RESULTS,
             origin: originFrom(nav.view, nav.playlistReturnView, nav.origin, nav.channelReturnView),
             search: fresh || !reuses(wanted, nav.shown, hasRows, searching) }
}
