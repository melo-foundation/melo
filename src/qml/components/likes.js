.pragma library

function ownVideoIdOf(t) {
    if (!t) return ""
    const src = t.source ? String(t.source) : ""
    if (src.length && src !== "youtube") return ""
    const id = String(t.id || "")
    if (id.length && id.lastIndexOf("local-", 0) !== 0) return id
    return String(t.youtubeId || "")
}

function videoIdOf(t) {
    if (!t) return ""
    return ownVideoIdOf(t) || String(t.songVideoId || "")
}

function copyKeyOf(t) {
    if (!t || !t.id) return ""
    const id = String(t.id)
    if (id.lastIndexOf("local-", 0) === 0) return t.youtubeId ? "youtube:" + String(t.youtubeId) : "downloaded:" + id
    return (t.source ? String(t.source) : "youtube") + ":" + id
}

function keyOf(t) { return videoIdOf(t) || copyKeyOf(t) }

function ratingOf(known, id, playingId, info, stored) {
    if (!id) return "INDIFFERENT"
    if (known && known[id] !== undefined) return known[id]
    if (stored && (stored[id] === "LIKE" || stored[id] === "DISLIKE")) return stored[id]
    if (id === playingId && info && (info.likeStatus === "LIKE" || info.likeStatus === "DISLIKE")) return info.likeStatus
    return "INDIFFERENT"
}

function toggled(current, wanted) { return current === wanted ? "INDIFFERENT" : wanted }

function withRating(known, id, rating) {
    const next = Object.assign({}, known)
    next[id] = rating
    return next
}

function reverted(known, id, rating, had) {
    if (!known || known[id] !== rating) return known
    const back = Object.assign({}, known)
    if (had === undefined) delete back[id]; else back[id] = had
    return back
}

function pruned(known, settled, map) {
    const out = {}
    for (const k in known) {
        const keep = !(settled && settled[k]) || (known[k] === "INDIFFERENT" && !(map && map[k] !== undefined))
        if (keep) out[k] = known[k]
    }
    return out
}

function send(rpc, id, rating, track, refused, taken, was) {
    const p = { videoId: id, rating: rating, track: track || null }
    if (was) p.was = was
    rpc("likes/rate", p, (r) => {
        if (r && r.ok) { if (taken) taken(); return }
        refused(r && r.error ? String(r.error) : "")
    })
}

function trackFor(track, id, playingId, current) { return track || (id && id === playingId ? current : null) }

function menu(t, rating, rate, ready) {
    const id = keyOf(t)
    if (!id || !ready) return []
    return entries(rating).map((e) => ({ label: e.label, act: () => rate(id, e.rating, t) }))
}

function entries(rating) {
    return [{ rating: toggled(rating, "LIKE"), label: rating === "LIKE" ? "Remove like" : "Like" },
            { rating: toggled(rating, "DISLIKE"), label: rating === "DISLIKE" ? "Remove dislike" : "Dislike" }]
}

function skips(rating, id, playingId, setting) {
    return rating === "DISLIKE" && !!id && id === playingId && setting !== false
}
