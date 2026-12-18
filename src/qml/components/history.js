.pragma library
.import "accounts.js" as Accounts

function profileName(key, browserLabel) {
    const k = String(key || "")
    const label = browserLabel || Accounts.browserLabel
    if (k === "none" || k === "none:none" || !k.length) return "No account"
    if (k.lastIndexOf("guest:", 0) === 0) return k.slice(6)
    if (k.lastIndexOf("browser:", 0) === 0) return label(k.slice(8))
    return k
}

function card(firstEntry) {
    return { playlistId: "melo:history", title: "History", thumbnail: String(firstEntry && firstEntry.thumbnail || ""),
             meta: "", account: false, editable: false, kind: "history", empty: false, link: "" }
}

function sourceName(id, sources) {
    const s = String(id || "")
    if (s === "youtube" || !s.length) return "YouTube"
    if (s === "downloaded") return "Downloaded"
    for (const x of sources || []) if (x && x.id === s && x.name) return String(x.name)
    return s
}
