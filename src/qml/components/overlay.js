.pragma library

function clear(videoShown, onPoster, idle, forced) {
    return videoShown && onPoster && (forced || idle)
}

function afterClick(clearNow) { return !clearNow }
