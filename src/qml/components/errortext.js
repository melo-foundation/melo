.pragma library

// The words every failure shows: what happened, then what to do. The backend's
// own line never shows; it goes to the report and the log. Each answer is
// { text, fix, report, retry }: `fix` the one action that helps ("retry",
// "settings" or ""), `report` true only for a failure melo cannot explain,
// `retry` false where trying again cannot help.

// yt-dlp's "Unable to download" alone names no network cause; its urlopen error does
const NETWORK = /timed? ?out|timeout|fetch failed|network|getaddrinfo|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|EHOSTUNREACH|socket hang up|connection|unreachable|urlopen error|name resolution|temporary failure/i
const SERVER = /HTTP Error 5\d\d|status code 5\d\d|\b50[0-4]\b/i
// YouTube's "not made this video available in your country", yt-dlp's "geo restriction"
const REGION = /available in your (country|region)|from your location|geo[- ]?restrict/i
const UNAVAILABLE = /video unavailable|this video is (private|unavailable|no longer)|private video|has been removed|been terminated|blocked it|copyright|members[- ]only|join this channel|does not exist|no longer exists|playlist (is )?(private|unavailable)|album unavailable/i
const YTDLP_MISSING = /yt-dlp could not be downloaded/i
const DISK_FULL = /No space left|ENOSPC|disk (is )?full|quota/i
const NO_WRITE = /Permission denied|EACCES|EPERM|read-only file system|EROFS/i
// a URL came back and googlevideo refused it (streams.ts REFUSED_STREAM)
const REFUSED = /refused the stream/i

function classOf(raw) {
    const s = String(raw || "")
    if (YTDLP_MISSING.test(s)) return "ytdlp"
    if (REFUSED.test(s)) return "refused"
    if (REGION.test(s)) return "region"
    if (UNAVAILABLE.test(s)) return "unavailable"
    if (DISK_FULL.test(s)) return "disk"
    if (NO_WRITE.test(s)) return "nowrite"
    if (SERVER.test(s)) return "server"
    if (NETWORK.test(s)) return "network"
    return "unknown"
}

const CONNECTION = "Check your connection and try again."
// where no Try again button follows
const CONNECTION_ONLY = "Check your connection."
const SERVER_TEXT = "YouTube had a problem. Try again."
const NO_ANSWER = "YouTube didn't answer. " + CONNECTION
const YTDLP_TEXT = "yt-dlp didn't download. " + CONNECTION
const STALE_TEXT = "yt-dlp is out of date."
const UNAVAILABLE_TEXT = "YouTube says this video is unavailable."
const REGION_TEXT = "This video isn't available in your country."
const REFUSED_TEXT = "YouTube refused this track's stream. Try again."
const DISK_TEXT = "The disk is full. Free some space."
const NO_WRITE_TEXT = "melo can't write to the download folder. Pick another one in Settings."

function out(text, fix, report, retry) {
    return { text: text, fix: fix || "", report: report === true, retry: retry !== false }
}

// ---- the playing track (PlayFailDialog) ----
// `cause`: PlayerState.failCause; `reason`: the sidecar's line; `stale`: the
// sidecar said a newer yt-dlp would likely play it; `nightly`: yt-dlp is on the
// nightly channel already, so "update" (the switch to it) is never offered.
// `source`/`sourceName`: the failing track's source id and display name. A plugin
// source shows its own line; the YouTube/yt-dlp templates are YouTube-only.
function play(cause, reason, stale, nightly, source, sourceName) {
    const t = playText(cause, reason, stale, source, sourceName)
    if (nightly && t.fix === "update") t.fix = "retry"
    return t
}
// the backend's own line used in place of a plugin message; never shown as one
const GENERIC_REASON = "The track could not be loaded."
function isYoutube(source) { return !source || source === "youtube" }
function playText(cause, reason, stale, source, sourceName) {
    if (!isYoutube(source)) return pluginPlayText(cause, reason, sourceName)
    // the wall's words are the sidecar's own (streams.ts WALL_MESSAGES), one per identity
    if (cause === "guestWall") return out(reason || "YouTube is blocking guest playback from your network.", "browser")
    if (cause === "browserWall")
        return out(reason || "YouTube is blocking playback from your network.",
                   /yt-dlp nightly/.test(reason) ? "update" : "retry")
    if (cause === "dropped")
        return out("The connection to YouTube dropped. Try again.", "retry")
    if (cause === "network") return out(NO_ANSWER, "retry")
    if (cause === "region") return out(REGION_TEXT, "skip", false, false)
    if (stale) return out(STALE_TEXT, "update")
    switch (classOf(reason)) {
    case "ytdlp": return out(YTDLP_TEXT, "retry")
    case "region": return out(REGION_TEXT, "skip", false, false)
    case "unavailable": return out(UNAVAILABLE_TEXT, "skip")
    case "refused": return out(REFUSED_TEXT, "retry")
    case "server": return out(SERVER_TEXT, "retry")
    case "network": return out(NO_ANSWER, "retry")
    }
    return out("This track didn't load.", "retry", true)
}
// A plugin source's failure: its own line, verbatim, says what happened and what
// to do. guestWall/browserWall and the yt-dlp "update" are YouTube-only and a
// plugin never reaches here with them; network/dropped are melo's own
// classification, so they template with the source's name, never "YouTube".
function pluginPlayText(cause, reason, sourceName) {
    const name = sourceName || "the source"
    if (cause === "network") return out(name + " didn't answer. " + CONNECTION, "retry")
    if (cause === "dropped") return out("The connection to " + name + " dropped. Try again.", "retry")
    const r = String(reason || "")
    if (r && r !== GENERIC_REASON) return out(r, "retry")
    return out("This track didn't load.", "retry", true)
}

// ---- bars ----
function search(raw) {
    switch (classOf(raw)) {
    case "network": return out("Search didn't load. " + CONNECTION, "retry")
    case "server": return out("Search didn't load. " + SERVER_TEXT, "retry")
    }
    return out("Search didn't load.", "retry", true)
}

function download(raw) {
    switch (classOf(raw)) {
    case "ytdlp": return out(YTDLP_TEXT, "retry")
    case "region": return out(REGION_TEXT, "")
    case "unavailable": return out(UNAVAILABLE_TEXT, "")
    case "network": return out("The download stopped. " + CONNECTION, "retry")
    case "server": return out("The download stopped. " + SERVER_TEXT, "retry")
    case "disk": return out(DISK_TEXT, "")
    case "nowrite": return out(NO_WRITE_TEXT, "settings")
    }
    return out("The download failed.", "retry", true)
}

function radio(raw) {
    switch (classOf(raw)) {
    case "network": return out("The radio didn't start. " + CONNECTION_ONLY, "")
    case "server": return out("The radio didn't start. YouTube had a problem.", "")
    }
    return out("The radio didn't start.", "", true)
}

// `rating`: "LIKE", "DISLIKE" or "INDIFFERENT" (a removal)
function like(raw, rating) {
    const what = rating === "DISLIKE" ? "The dislike didn't go through."
               : rating === "INDIFFERENT" ? "The rating wasn't removed." : "The like didn't go through."
    if (/\b401\b|\b403\b/.test(String(raw || ""))) return out("YouTube didn't accept the sign-in. Sign in to YouTube again.", "")
    switch (classOf(raw)) {
    case "network": return out(what + " " + CONNECTION, "retry")
    case "server": return out(what + " " + SERVER_TEXT, "retry")
    }
    return out(what, "retry", true)
}

// an edit to one of the account's YouTube playlists
function accountPlaylist(raw, action) {
    const what = { add: "The track wasn't added on YouTube.", remove: "The track wasn't removed on YouTube.",
                   rename: "The playlist wasn't renamed on YouTube.", delete: "The playlist wasn't deleted on YouTube.",
                   unsave: "The playlist wasn't removed from your YouTube library.",
                   create: "The playlist wasn't created on YouTube." }[action] || "YouTube didn't take the change."
    const s = String(raw || "")
    if (/\b401\b|\b403\b/.test(s)) return out("YouTube didn't accept the sign-in. Sign in to YouTube again.", "")
    // create: added 50 of 120; …: the playlist exists with what went in
    const part = /added (\d+) of (\d+)/.exec(s)
    if (action === "create" && part) return out("Copied to YouTube with " + part[1] + " of " + part[2] + " tracks.", "")
    if (/^refused/.test(s)) return out(what, "")
    switch (classOf(raw)) {
    case "network": return out(what + " " + CONNECTION, "retry")
    case "server": return out(what + " " + SERVER_TEXT, "retry")
    }
    return out(what, "retry", true)
}

// Create profile from playlist: the list or the new profile failed
function profileFromPlaylist(raw) {
    const s = String(raw || "")
    if (/No tracks to add/.test(s)) return out("This list has no YouTube tracks.", "")
    if (/Switch to another profile/.test(s)) return out("Switch to another profile first.", "")
    switch (classOf(raw)) {
    case "unavailable": return out("YouTube says this playlist is unavailable.", "")
    case "network": return out("The profile wasn't made. " + CONNECTION, "retry")
    case "server": return out("The profile wasn't made. " + SERVER_TEXT, "retry")
    }
    return out("The profile wasn't made.", "retry", true)
}

// a feed item's Not interested or Don't recommend channel, or its Undo
function feedback(raw, undo) {
    const what = undo ? "The undo didn't go through." : "YouTube didn't take the feedback."
    if (/\b401\b|\b403\b/.test(String(raw || ""))) return out("YouTube didn't accept the sign-in. Sign in to YouTube again.", "")
    switch (classOf(raw)) {
    case "network": return out(what + " " + CONNECTION, "retry")
    case "server": return out(what + " " + SERVER_TEXT, "retry")
    }
    return out(what, "retry", true)
}

// a backend call that failed outside any page; null where another surface already says it
function rpc(what) {
    if (what === "sidecar" || what === "initialize" || what === "search") return null
    if (String(what).indexOf("plugins/") === 0) return out("The plugin change didn't go through.", "", true)
    return out("melo's backend didn't answer.", "", true)
}

// ---- in the page ----
function home(raw) {
    switch (classOf(raw)) {
    case "network": return out("Home didn't load. " + CONNECTION, "retry")
    case "server": return out("Home didn't load. " + SERVER_TEXT, "retry")
    }
    return out("Home didn't load.", "retry", true)
}

function playlist(raw) {
    switch (classOf(raw)) {
    case "unavailable": return out("YouTube says this playlist is unavailable.", "")
    case "network": return out("The playlist didn't load. " + CONNECTION, "retry")
    case "server": return out("The playlist didn't load. " + SERVER_TEXT, "retry")
    }
    return out("The playlist didn't load.", "retry", true)
}

function playlistSync(raw) {
    switch (classOf(raw)) {
    case "network": return out("The playlist didn't sync. " + CONNECTION, "retry")
    case "server": return out("The playlist didn't sync. " + SERVER_TEXT, "retry")
    }
    return out("The playlist didn't sync.", "retry", true)
}

// `browser`: its label ("Firefox")
function cookieImport(raw, browser) {
    const s = String(raw || ""), b = browser || "the browser"
    if (/could not find|no such file|not found|doesn't exist|does not exist|unsupported browser/i.test(s))
        return out("No " + b + " cookies were found. Pick the browser you use YouTube in.", "")
    if (/locked|could not copy|in use|Permission denied/i.test(s))
        return out("Close " + b + ", then import again.", "")
    if (/keyring|secretstorage|kwallet|decrypt|DPAPI|password/i.test(s))
        return out(b + "'s cookies are locked. Unlock your keyring or wallet, then import again.", "")
    return out("The import from " + b + " failed.", "", true)
}

function tagging(raw) {
    const s = String(raw || "")
    if (/api[_ ]?key|invalid key|401|403/i.test(s)) return out("Last.fm refused the API key. Check the key.", "")
    switch (classOf(s)) {
    case "network": return out("The tag services didn't answer. " + CONNECTION_ONLY, "")
    case "server": return out("The tag services had a problem.", "")
    }
    return out("Tagging failed.", "", true)
}

// the metadata editor's Replace… (sidecar library.ts)
function metadataFile(raw) {
    const s = String(raw || "")
    if (/file not found/i.test(s)) return out("That file can't be found.", "")
    if (/not an audio file/i.test(s)) return out("That isn't an audio file.", "")
    if (/no download folder/i.test(s)) return out("Set a download folder in Settings first.", "settings")
    if (/cannot be read/i.test(s)) return out("That file can't be read.", "")
    if (DISK_FULL.test(s)) return out(DISK_TEXT, "")
    if (NO_WRITE.test(s)) return out(NO_WRITE_TEXT, "settings")
    return out("The replacement didn't go through.", "", true)
}

// Add video…: the file the person picked
function localVideo(raw) {
    const s = String(raw || "")
    if (/file not found/i.test(s)) return out("That file can't be found.", "")
    if (/not a video file/i.test(s)) return out("That isn't a video file.", "")
    if (/cannot be read/i.test(s)) return out("That file can't be read.", "")
    return out("The video wasn't added.", "", true)
}

// Auto sync: avsync::Match.error, "track: " before the track's own decode failing
function videoSync(raw) {
    const s = String(raw || "")
    if (s === "no audio") return out("The video has no sound to sync by. Set the delay by hand.", "")
    if (s === "no match") return out("The video's sound doesn't match the track. Set the delay by hand.", "")
    if (/^track: /.test(s)) return out("The track's audio didn't load. " + CONNECTION, "retry")
    return out("Auto sync failed.", "retry", true)
}

function metadataLink(raw) {
    const s = String(raw || "")
    if (/not a YouTube link/i.test(s)) return out("That isn't a YouTube link.", "")
    if (/already its video/i.test(s)) return out("A YouTube track is already linked to its video.", "")
    return out("The link didn't save.", "", true)
}

// the metadata editor's Lookup: words only, an empty answer is no failure
function lookup(raw) {
    switch (classOf(raw)) {
    case "network": return "The lookup didn't answer. " + CONNECTION_ONLY
    case "server": return "The lookup service had a problem."
    }
    return "No match found."
}

// a plugin's state (sidecar plugins); Report only for melo's own plugins
// (MELO_PLUGINS): any other goes to its own author
const MELO_PLUGINS = ["soundcloud", "discord-presence"]
function plugin(p) {
    if (!p || (p.state !== "error" && p.state !== "crashed")) return null
    const text = p.state === "crashed" ? "This plugin kept crashing and was stopped." : "This plugin didn't start."
    return out(text, "", MELO_PLUGINS.indexOf(p.id) >= 0)
}
