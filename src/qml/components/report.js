.pragma library

const ISSUE_FORM = "https://github.com/melo-foundation/melo/issues/new?template=bug_report.yml"

const TITLES = {
    playback: "Playback problem",
    error: "Backend call failed",
    backend: "Backend not running",
    download: "Download failed",
    search: "Search failed",
    radio: "Radio failed to start",
    plugin: "Plugin problem",
    home: "Home failed to load",
    playlist: "Playlist failed to load",
    cookies: "Cookie import failed",
    metadata: "Metadata editor problem",
    localVideo: "Add video failed",
    videoSync: "Auto sync failed",
    signin: "Sign-in failed",
    reset: "Reset failed",
}

function title(kind, sub) {
    return (TITLES[kind] || "Problem") + (sub !== undefined && sub !== "" ? " (" + sub + ")" : "")
}

function issueUrl(kind, sub, said, info) {
    let u = ISSUE_FORM + "&title=" + encodeURIComponent(title(kind, sub))
    if (said) u += "&what=" + encodeURIComponent("melo said: " + said)
    if (info && info.version) u += "&version=" + encodeURIComponent(info.version)
    if (info && info.system) u += "&system=" + encodeURIComponent(info.system)
    return u
}

let showFile = null
function setShowFile(fn) { showFile = fn }

let opener = null
function setOpener(fn) { opener = fn }

function send(settings, kind, sub, details, open) {
    const go = open || opener || ((u) => Qt.openUrlExternally(u))
    const d = details || {}
    const r = settings && settings.writeReport ? settings.writeReport(kind, d) : null
    if (r && r.path && showFile) showFile(r.path)
    else if (r && r.folder) go(r.folder)
    go(issueUrl(kind, sub, d.message, r))
    return r
}
