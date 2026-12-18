.pragma library

function albumKey(playlistId, album) {
    const pid = typeof playlistId === "string" ? playlistId : ""
    const olak = pid.startsWith("OLAK5uy_") ? pid
               : album && typeof album.playlistId === "string" && album.playlistId.startsWith("OLAK5uy_") ? album.playlistId : ""
    if (olak) return "ytm:" + olak
    if (album && album.browseId) return "ytm:" + album.browseId
    return ""
}

function tagged(tracks, key, places) {
    if (!key) return tracks
    return tracks.map((t, i) => Object.assign({}, t, { albumKey: key, albumIndex: places ? places[i] : i }))
}
