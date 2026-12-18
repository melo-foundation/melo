.pragma library

var HOME = 0, LIBRARY = 1, RESULTS = 2, PLAYLIST = 3, VISUALIZER = 4, NOW_PLAYING = 5, CHANNEL = 7, HISTORY = 8

function originFrom(view, playlistReturnView, origin, channelReturnView) {
    return inSearch(view, playlistReturnView, channelReturnView) ? origin : view
}

function inSearch(view, playlistReturnView, channelReturnView) {
    const opened = (from, other) => from === RESULTS || (from === other && (other === PLAYLIST ? playlistReturnView : channelReturnView) === RESULTS)
    if (view === RESULTS) return true
    if (view === PLAYLIST) return opened(playlistReturnView, CHANNEL)
    if (view === CHANNEL) return opened(channelReturnView, PLAYLIST)
    return false
}

function available(view, hasTrack) {
    return (view === VISUALIZER || view === NOW_PLAYING) && !hasTrack ? HOME : view
}

function backFrom(view, origin, playlistReturnView, hasTrack) {
    if (view === RESULTS) return available(origin, hasTrack)
    if (view === PLAYLIST) return available(playlistReturnView, hasTrack)
    if (view === HISTORY) return LIBRARY
    return -1
}

function key(text, filters, sources) {
    return text + "\n" + JSON.stringify(filters || {}) + (sources && sources.length ? "\n" + sources.join(",") : "")
}

function reuses(wanted, shown, hasRows, searching) {
    return wanted === shown && (hasRows || searching)
}

function enter(nav, wanted, fresh, hasRows, searching) {
    return { view: RESULTS,
             origin: originFrom(nav.view, nav.playlistReturnView, nav.origin, nav.channelReturnView),
             search: fresh || !reuses(wanted, nav.shown, hasRows, searching) }
}
