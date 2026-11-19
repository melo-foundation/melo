.pragma library

// The rating state, kept apart from where it is read so it can be tested on
// its own: `known` maps a video id to its rating ("LIKE", "DISLIKE" or
// "INDIFFERENT"), for every change made this session. A like and a dislike
// exclude each other, so one rating per video is all there is.

// the video a track is: its id, or an imported file's linked video
function videoIdOf(t) {
    if (!t) return ""
    const id = String(t.id || "")
    if (id.length && id.lastIndexOf("local-", 0) !== 0) return id
    return String(t.youtubeId || "")
}

// this session's answer first; else the playing video's /next answer; else neither
function ratingOf(known, id, playingId, info) {
    if (!id) return "INDIFFERENT"
    if (known && known[id] !== undefined) return known[id]
    if (id === playingId && info && (info.likeStatus === "LIKE" || info.likeStatus === "DISLIKE")) return info.likeStatus
    return "INDIFFERENT"
}

// pressing Like or Dislike: on when it was off, off when it was on
function toggled(current, wanted) { return current === wanted ? "INDIFFERENT" : wanted }

function withRating(known, id, rating) {
    const next = Object.assign({}, known)
    next[id] = rating
    return next
}

// after a refused call: what was known before, unless a later change has moved it on
function reverted(known, id, rating, had) {
    if (!known || known[id] !== rating) return known
    const back = Object.assign({}, known)
    if (had === undefined) delete back[id]; else back[id] = had
    return back
}

// the call that sets a rating
function method(rating) { return rating === "LIKE" ? "yt/like" : rating === "DISLIKE" ? "yt/dislike" : "yt/removeLike" }

// the menu's two entries for a video at this rating
function entries(rating) {
    return [{ rating: toggled(rating, "LIKE"), label: rating === "LIKE" ? "Remove like" : "Like" },
            { rating: toggled(rating, "DISLIKE"), label: rating === "DISLIKE" ? "Remove dislike" : "Dislike" }]
}

// a dislike of the playing video skips it, unless the setting is off
function skips(rating, id, playingId, setting) {
    return rating === "DISLIKE" && !!id && id === playingId && setting !== false
}
