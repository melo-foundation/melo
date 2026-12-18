.pragma library

function emptyState(s) {
    if (!s || !s.loadedOnce) return null
    if (s.loading) return null
    if (s.error && s.error.length) return null
    if (s.count > 0) return null

    if (s.cookieSource === "none") return { line: "No session" }
    if (s.signedIn) return { line: "Watch history is off", actions: ["history", "guest"] }
    if (!s.sendPlayback) return { line: "No recommendations" }
    return { line: "Play something to build suggestions" }
}
