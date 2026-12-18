.pragma library

const NETWORK = /timed? ?out|timeout|fetch failed|network|getaddrinfo|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|EHOSTUNREACH|socket hang up|connection|unreachable|urlopen error|name resolution|temporary failure/i
const SERVER = /HTTP Error 5\d\d|status code 5\d\d|\b50[0-4]\b/i
const REGION = /available in your (country|region)|from your location|geo[- ]?restrict/i
const UNAVAILABLE = /video unavailable|this video is (private|unavailable|no longer)|private video|has been removed|been terminated|blocked it|copyright|members[- ]only|join this channel|does not exist|no longer exists|playlist (is )?(private|unavailable)|album unavailable/i
const YTDLP_MISSING = /yt-dlp could not be downloaded/i
const DISK_FULL = /No space left|ENOSPC|disk (is )?full|quota/i
const NO_WRITE = /Permission denied|EACCES|EPERM|read-only file system|EROFS/i
const AGE = /confirm your age|age[- ]restricted|inappropriate for some users/i
const REFUSED = /refused the stream/i
const YT_REFUSED = /status code (429|403)|\bHTTP (429|403)\b|Too Many Requests|not a bot|unusual traffic|consent\.youtube/i
const PROXY = /\bproxy: /

function pageClass(raw) {
    return PROXY.test(String(raw || "")) ? "proxy" : classOf(raw)
}

function classOf(raw) {
    const s = String(raw || "")
    if (YTDLP_MISSING.test(s)) return "ytdlp"
    if (REFUSED.test(s)) return "refused"
    if (REGION.test(s)) return "region"
    if (AGE.test(s)) return "age"
    if (UNAVAILABLE.test(s)) return "unavailable"
    if (DISK_FULL.test(s)) return "disk"
    if (NO_WRITE.test(s)) return "nowrite"
    if (YT_REFUSED.test(s)) return "ytrefused"
    if (SERVER.test(s)) return "server"
    if (NETWORK.test(s)) return "network"
    return "unknown"
}

const CONNECTION = "Check your connection and try again."
const CONNECTION_ONLY = "Check your connection."
const SERVER_TEXT = "YouTube had a problem. Try again."
const YT_REFUSED_TEXT = "YouTube refused the connection. Try again later."
const PROXY_TEXT = "The proxy didn't connect. Check Proxy in Settings."
const NO_ANSWER = "YouTube didn't answer. " + CONNECTION
const YTDLP_TEXT = "yt-dlp didn't download. " + CONNECTION
const STALE_TEXT = "yt-dlp is out of date."
const UNAVAILABLE_TEXT = "YouTube says this video is unavailable."
const REGION_TEXT = "This video isn't available in your country."
const AGE_TEXT = "This video is age-restricted."
const REFUSED_TEXT = "YouTube refused this track's stream. Try again."
const DISK_TEXT = "The disk is full. Free some space."
const NO_WRITE_TEXT = "melo can't write to the download folder. Pick another one in Settings."
const MISSING_TEXT = "This file is missing. Use Replace\u2026 in Edit metadata to find it."
const NO_COPY = /has no copy to/

function out(text, fix, report, retry, tab) {
    const r = { text: text, fix: fix || "", report: report === true, retry: retry !== false }
    if (tab) r.tab = tab
    return r
}

function play(cause, reason, stale, nightly, source, sourceName, legacy, signedIn) {
    const t = playText(cause, reason, stale, source, sourceName)
    if (nightly && t.fix === "update") t.fix = "retry"
    if (t.fix === "browser" && legacy === false) t.fix = signedIn === true ? "retry" : "signin"
    return t
}
const GENERIC_REASON = "The track could not be loaded."
function isYoutube(source) { return !source || source === "youtube" }
function playText(cause, reason, stale, source, sourceName) {
    if (NO_COPY.test(String(reason || ""))) return out(MISSING_TEXT, "skip", false, false)
    if (!isYoutube(source)) return pluginPlayText(cause, reason, sourceName)
    if (cause === "guestWall") return out(reason || "YouTube is blocking guest playback from your network.", "browser")
    if (cause === "browserWall")
        return out(reason || "YouTube is blocking playback from your network.",
                   /yt-dlp nightly/.test(reason) ? "update" : "retry")
    if (cause === "dropped")
        return out("The connection to YouTube dropped. Try again.", "retry")
    if (cause === "network") return out(NO_ANSWER, "retry")
    if (cause === "region") return out(REGION_TEXT, "skip", false, false)
    if (cause === "ageRestricted") return out(reason || AGE_TEXT, "browser", false, false)
    if (cause === "ageRefused") return out(reason || AGE_TEXT, "retry")
    if (stale) return out(STALE_TEXT, "update")
    switch (classOf(reason)) {
    case "ytdlp": return out(YTDLP_TEXT, "retry")
    case "region": return out(REGION_TEXT, "skip", false, false)
    case "age": return out(AGE_TEXT, "skip", false, false)
    case "unavailable": return out(UNAVAILABLE_TEXT, "skip")
    case "refused": return out(REFUSED_TEXT, "retry")
    case "server": return out(SERVER_TEXT, "retry")
    case "network": return out(NO_ANSWER, "retry")
    }
    return out("This track didn't load.", "retry", true)
}
function pluginPlayText(cause, reason, sourceName) {
    const name = sourceName || "the source"
    if (cause === "pluginSetup") return out(String(reason || ""), "setup", false, false)
    if (cause === "pluginUnavailable") {
        const r = String(reason || "")
        if (/isn't installed/i.test(r)) return out(r, "skip", false, false)
        if (/still starting|starting again|waiting for the keyring/i.test(r)) return out(r, "retry")
        return out(r || (name + " isn't running. Check it in Settings \u2192 Sources."), "setup", false, false)
    }
    if (cause === "network" && /\btimed out\b|^timeout$/i.test(String(reason || ""))) return out(name + " didn't answer.", "retry")
    if (cause === "network") return out(name + " didn't answer. " + CONNECTION, "retry")
    if (cause === "dropped") return out("The connection to " + name + " dropped. Try again.", "retry")
    const r = String(reason || "")
    const host = /(\S+) is not in this plugin's manifest network allowlist/.exec(r)
    if (host) return out(host[1] + " is not in " + name + "'s hosts. Add it in Edit plugin.", "edit")
    if (r && r !== GENERIC_REASON) return out(r, "retry")
    return out("This track didn't load.", "retry", true)
}

function ownLine(name, line) {
    const s = String(line || ""), m = /^([^:]{1,40}): (.+)$/.exec(s)
    if (!m || String(name || "").indexOf(m[1]) !== 0) return s
    return m[2].charAt(0).toUpperCase() + m[2].slice(1)
}

function sourceSearch(name, raw, data) {
    const kind = String((data && data.kind) || "")
    const s = String(raw || "").replace(/^Error: /, "")
    const own = (line) => {
        const t = ownLine(name, line)
        const c = t.charAt(0).toUpperCase() + t.slice(1)
        return /[.!?]$/.test(c) ? c : c + "."
    }
    if (kind === "setup") return out(own(s), "setup", false, false)
    if (kind === "stopped") return out("Not running.", "setup", false, false)
    if (kind === "crashed") return out("Crashed.", "retry")
    if (kind === "noAnswer" || /^timeout$/.test(s))
        return out(data && data.host ? "No answer from " + data.host + "." : "No answer.", "retry")
    return out(s ? own(s) : "Search failed.", "retry")
}

const PASTED = ["No music found on this page.", "This site does not allow melo to read the page.", "The site did not answer."]
function pasted(raw) {
    const s = String(raw || "")
    return PASTED.find((l) => s.indexOf(l) >= 0) || ""
}

function search(raw) {
    switch (pageClass(raw)) {
    case "network": return out("Search didn't load. " + CONNECTION, "retry")
    case "ytrefused": return out("Search didn't load. " + YT_REFUSED_TEXT, "retry")
    case "proxy": return out("Search didn't load. " + PROXY_TEXT, "retry")
    case "server": return out("Search didn't load. " + SERVER_TEXT, "retry")
    }
    return out("Search didn't load.", "retry", true)
}

function download(raw) {
    const s = String(raw || "")
    if (s === "the imported file is missing") return out(MISSING_TEXT, "", false, false)
    if (/already downloading/i.test(s)) return out("This song is already downloading.", "", false, false)
    if (/Not a copy of this song/i.test(s)) return out("That copy is no longer one of this song's.", "", false, false)
    if (/does not support video downloads/i.test(s)) return out("This source doesn't support video downloads.", "", false, false)
    if (/does not support downloading/i.test(s)) return out("This source doesn't support downloading.", "", false, false)
    if (/live stream can't be downloaded/i.test(s)) return out("A live stream can't be downloaded.", "", false, false)
    if (/is turned off/i.test(s)) return out("The source of this track is turned off. Turn it on in Settings \u2192 Sources.", "settings", false, false, "sources")
    if (/not installed|isn't installed/i.test(s)) return out("The plugin for this track isn't installed.", "", false, false)
    if (/is not running/i.test(s)) return out("The source of this track isn't running. Check it in Settings \u2192 Sources.", "settings", false, false, "sources")
    if (/still starting|starting again/i.test(s)) return out("The plugin for this track is still starting. Try again in a moment.", "retry")
    if (/waiting for the keyring/i.test(s)) return out(s, "retry")
    switch (classOf(raw)) {
    case "ytdlp": return out(YTDLP_TEXT, "retry")
    case "region": return out(REGION_TEXT, "")
    case "age": return out(AGE_TEXT, "")
    case "unavailable": return out(UNAVAILABLE_TEXT, "")
    case "network": return out("The download stopped. " + CONNECTION, "retry")
    case "server": return out("The download stopped. " + SERVER_TEXT, "retry")
    case "disk": return out(DISK_TEXT, "")
    case "nowrite": return out(NO_WRITE_TEXT, "settings")
    }
    return out("The download failed.", "retry", true)
}

function radio(raw, code) {
    const s = String(raw || "")
    if (code === -32050 && s) {
        if (/Settings \u2192 Sources/.test(s)) return out(s, "settings", false, false, "sources")
        return out(s, "", false, /still starting|starting again/i.test(s))
    }
    if (code === -32051) {
        if (/no source makes stations/i.test(s))
            return out("No source is on for Stations. Turn one on in Settings \u2192 Sources.", "settings", false, false, "sources")
        return out("The station found no songs. Try another track.", "", false, false)
    }
    switch (classOf(raw)) {
    case "network": return out("The radio didn't start. " + CONNECTION_ONLY, "")
    case "server": return out("The radio didn't start. YouTube had a problem.", "")
    }
    return out("The radio didn't start.", "", true)
}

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

function accountPlaylist(raw, action) {
    const what = { add: "The track wasn't added on YouTube.", remove: "The track wasn't removed on YouTube.",
                   rename: "The playlist wasn't renamed on YouTube.", delete: "The playlist wasn't deleted on YouTube.",
                   unsave: "The playlist wasn't removed from your YouTube library.",
                   create: "The playlist wasn't created on YouTube." }[action] || "YouTube didn't take the change."
    const s = String(raw || "")
    if (/\b401\b|\b403\b/.test(s)) return out("YouTube didn't accept the sign-in. Sign in to YouTube again.", "")
    const part = /added (\d+) of (\d+)/.exec(s)
    if (action === "create" && part) return out("Copied to YouTube with " + part[1] + " of " + part[2] + " tracks.", "")
    if (/^refused/.test(s)) return out(what, "")
    switch (classOf(raw)) {
    case "network": return out(what + " " + CONNECTION, "retry")
    case "server": return out(what + " " + SERVER_TEXT, "retry")
    }
    return out(what, "retry", true)
}

function libraryPlaylist(raw, action) {
    const what = action === "create" ? "The playlist wasn't created." : "The track wasn't added to the playlist."
    if (/has no copy to/.test(String(raw || "")))
        return out(what + (action === "create" ? " No source can play this track." : " No source can play it."), "", false, false)
    return out(what, "retry", true)
}

function copies(raw, action) {
    const s = String(raw || "")
    const what = action === "separate" ? "The copy wasn't separated."
               : action === "link" ? "The copy wasn't linked."
               : action === "search" ? "The search didn't load." : ""
    if (/has no copy to/.test(s)) return out(what ? what + " No source can play this track." : "No source can play this track.", "", false, false)
    if (/^timeout$|^SidecarDied/.test(s)) return out(what ? what + " melo's backend didn't answer." : "melo's backend didn't answer.", "")
    return out(what || "The copies didn't load.", "")
}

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

function feedback(raw, undo) {
    const what = undo ? "The undo didn't go through." : "YouTube didn't take the feedback."
    if (/\b401\b|\b403\b/.test(String(raw || ""))) return out("YouTube didn't accept the sign-in. Sign in to YouTube again.", "")
    switch (classOf(raw)) {
    case "network": return out(what + " " + CONNECTION, "retry")
    case "server": return out(what + " " + SERVER_TEXT, "retry")
    }
    return out(what, "retry", true)
}

function subscription(raw) {
    const what = "The subscription didn't change."
    const s = String(raw || "")
    if (/not signed in|\b401\b|\b403\b/.test(s)) return out("YouTube didn't accept the sign-in. Sign in to YouTube again.", "")
    if (/did not take it/.test(s)) return out(what + " YouTube refused it.", "")
    switch (classOf(raw)) {
    case "network": return out(what + " " + CONNECTION_ONLY, "")
    case "ytrefused": return out(what + " " + YT_REFUSED_TEXT, "")
    case "server": return out(what + " " + SERVER_TEXT, "")
    }
    return out(what, "", true)
}

function rpc(what) {
    if (what === "sidecar" || what === "initialize" || what === "search") return null
    if (String(what).indexOf("plugins/") === 0) return out("The plugin change didn't go through.", "", true)
    return out("melo's backend didn't answer.", "", true)
}

function home(raw) {
    switch (pageClass(raw)) {
    case "network": return out("Home didn't load. " + CONNECTION, "retry")
    case "ytrefused": return out("Home didn't load. " + YT_REFUSED_TEXT, "retry")
    case "proxy": return out("Home didn't load. " + PROXY_TEXT, "retry")
    case "server": return out("Home didn't load. " + SERVER_TEXT, "retry")
    }
    return out("Home didn't load.", "retry", true)
}

function homePart(raw) {
    switch (pageClass(raw)) {
    case "network": return out("Some of Home didn't load. " + CONNECTION_ONLY, "retry")
    case "ytrefused": return out("Some of Home didn't load. YouTube refused the connection.", "retry")
    case "proxy": return out("Some of Home didn't load. " + PROXY_TEXT, "retry")
    case "server": return out("Some of Home didn't load. YouTube had a problem.", "retry")
    }
    return out("Some of Home didn't load.", "retry", true)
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

function localVideo(raw) {
    const s = String(raw || "")
    if (/file not found/i.test(s)) return out("That file can't be found.", "")
    if (/not a video file/i.test(s)) return out("That isn't a video file.", "")
    if (/cannot be read/i.test(s)) return out("That file can't be read.", "")
    if (s === "already") return out("This song has that video.", "")
    return out("The video wasn't added.", "", true)
}

function addLink(raw, video) {
    const s = String(raw || "")
    if (s === "notALink") return out("Not a link melo can play.", "", false, false)
    if (s === "unavailable") return out(video ? "That video isn't available." : "That song isn't available.", "", false, false)
    if (s === "already") return out(video ? "This song has that video." : "This song has that copy.", "", false, false)
    if (/^timeout$|^SidecarDied/.test(s)) return out("melo's backend didn't answer.", "")
    return out(video ? "The video wasn't added." : "The copy wasn't added.", "", true, false)
}

function videoCheck(state, raw) {
    if (state === "unmatched") return out("The video doesn't match this song.", "", false, false)
    if (state === "tooLong") return out("The video is too long to sync.", "", false, false)
    const s = String(raw || "")
    if (s === "no sound") return out("This song's sound couldn't be read.", "", false, false)
    if (s === "no video sound" || s === "no audio") return out("The video's sound couldn't be read.", "", false, false)
    return out("The video wasn't checked.", "", true, false)
}

function videoSync(raw) {
    const s = String(raw || "")
    if (s === "no audio") return out("The video has no sound to sync by. Set the delay by hand.", "")
    if (s === "no match") return out("The video's sound doesn't match the track. Set the delay by hand.", "")
    if (s === "no certain match") return out("The track's sound plays more than once in the video. Set the delay by hand.", "")
    if (/^track: /.test(s)) return out("The track's audio didn't load. " + CONNECTION, "retry")
    return out("Auto sync failed.", "retry", true)
}

function metadataLink(raw) {
    const s = String(raw || "")
    if (/not a YouTube link/i.test(s)) return out("That isn't a YouTube link.", "")
    if (/already its video/i.test(s)) return out("A YouTube track is already linked to its video.", "")
    return out("The link didn't save.", "", true)
}

function pluginSetting(type) {
    if (type === "url") return out("That isn't a web address. Enter one starting with https://", "", false, false)
    if (type === "text" || type === "secret") return out("That's too long. Shorten it.", "", false, false)
    return out("That value didn't save.", "", true, false)
}

function sourcePage() {
    return out("The settings didn't load. Try again.", "retry", false)
}

function libraryPick(name, raw) {
    const e = ownLine(name, String(raw || "").replace(/^(Error: )+/, ""))
    return e && !/[.!?]$/.test(e) ? e + "." : e
}

function scrobbler(name) {
    return out(name + " is signed out on this profile.", "setup", false, false)
}

function pluginSecret(keyring) {
    if (keyring === "off") return out("Kept until melo quits.", "", false, false)
    if (keyring === "none")
        return out("Kept until melo quits: no keyring took it. Set up a keyring, such as GNOME Keyring or KWallet.", "", false, false)
    if (keyring === "retry")
        return out("Not saved yet: the keyring didn't answer. Unlock it, then open this page again.", "", false, false)
    return null
}

const UNANSWERED = /^unanswered: (.+)$/

function lookup(raw) {
    if (raw === "acoustid: no answer") return "AcoustID isn't answering. Try again later."
    if (raw === "acoustid: key refused") return "AcoustID refused the key. Check the AcoustID keys in Settings."
    const none = UNANSWERED.exec(String(raw || ""))
    if (none) {
        const names = none[1].split(", ")
        const who = names.length < 2 ? names[0] : names.slice(0, -1).join(", ") + " and " + names[names.length - 1]
        return who + (names.length < 2 ? " isn't" : " aren't") + " answering. Try again later."
    }
    switch (classOf(raw)) {
    case "network": return "The lookup didn't answer. " + CONNECTION_ONLY
    case "server": return "The lookup service had a problem."
    }
    return "No match found."
}

const MELO_PLUGINS = ["soundcloud"]
const BOX_MISSING = "Plugin sandbox missing"
const BOX_REFUSED = "Plugin sandbox unavailable"
const HOST_FAILED = "host: "
const PLUGIN_ERROR_MAX = 200
const NAMES_FIX = /; (keep one folder|remove it to load this plugin)$/
const OWN_FIX = { "keep one folder": "Keep one folder.", "remove it to load this plugin": "Remove the link to load this plugin." }
const NEWER_API = /^apiVersion .* unsupported/
const HUNG = /^stopped answering/
function crashedLine(p) {
    return HUNG.test(String(p.error || "")) ? "This plugin stopped answering and was stopped." : "This plugin kept crashing and was stopped."
}
function plugin(p) {
    if (!p || (p.state !== "error" && p.state !== "crashed")) return null
    const own = MELO_PLUGINS.indexOf(p.id) >= 0
    if (p.state === "crashed") return out(crashedLine(p), "", own)
    const e = String(p.error || "").trim()
    if (!e) return out("Didn't start. Update the plugin.", "", own)
    if (e === BOX_MISSING) return out("Didn't start: the plugin sandbox is missing. Reinstall melo.", "", true)
    if (e === BOX_REFUSED) return out("Didn't start: this system refused the plugin sandbox. Report it.", "", true)
    if (e.indexOf(HOST_FAILED) === 0) {
        const h = e.slice(HOST_FAILED.length).trim()
        return out("Didn't start: " + (h.length > PLUGIN_ERROR_MAX ? h.slice(0, PLUGIN_ERROR_MAX - 1) + "\u2026"
                                                                   : h.replace(/[.!?]$/, "") + "."), "", true)
    }
    const cut = e.length > PLUGIN_ERROR_MAX
    const named = NAMES_FIX.exec(e)
    const fix = named ? (cut ? " " + OWN_FIX[named[1]] : "") : NEWER_API.test(e) ? " Update melo." : " Update the plugin."
    const said = cut ? e.slice(0, PLUGIN_ERROR_MAX - 1) + "\u2026" : e.replace(/[.!?]$/, "") + "."
    return out("Didn't start: " + said + fix, "", own)
}

function pluginReportLine(p) {
    if (!plugin(p)) return ""
    return p.state === "crashed" ? crashedLine(p) : "This plugin didn't start."
}

const INSTALL = "Install Chromium, Chrome, Edge, Brave or Firefox"
const SIGN_IN_AGAIN = " Press Sign in to try again."
const PACKAGING = { flatpak: "Flatpak", snap: "Snap" }
function signIn(code, browser, detail, legacyRow) {
    const b = browser || "The browser", d = String(detail || "")
    switch (code) {
    case "cancelled": case "closed": return null
    case "no-browser":
        return out(legacyRow ? INSTALL + "." : INSTALL + ", or turn on Enable legacy YouTube login.", "", false, false)
    case "sandboxed":
        return out(b + " from " + (PACKAGING[d] || d) + " can't sign in to melo. " + INSTALL + " from your distribution.",
                   "", false, false)
    case "start-failed": return out(b + " didn't start" + (d ? ": " + d : "") + ".", "", true)
    case "crashed": return out(b + " closed unexpectedly." + SIGN_IN_AGAIN, "", true)
    case "timeout": return out("Sign-in timed out." + SIGN_IN_AGAIN, "")
    case "refused": return out("YouTube didn't accept the sign-in." + SIGN_IN_AGAIN, "", true)
    case "busy": return out("Finish or cancel the open sign-in.", "", false, false)
    }
    if (d === "ENOSPC" && (code === "folder" || code === "save" || code === "signout" || code === "reset"))
        return out(DISK_TEXT, "", false, false)
    if (code === "folder") return out("melo can't make the sign-in folder: " + d + ".", "", true)
    if (code === "save") return out("melo can't save the sign-in: " + d + ".", "", true)
    if (code === "signout") return out("Sign-out failed.", "", true)
    if (code === "reset") return out("Reset failed.", "", true)
    return out("Sign-in failed.", "", true)
}
