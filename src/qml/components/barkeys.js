.pragma library

function cellKey(c) {
    const t = c.type || "spacer"
    if (t === "button") return "button:" + (c.id || "")
    if (t === "panel") return "panel:[" + cellKeys(c.items).sort().join("|") + "]"
    if (t !== "spacer") return t
    const o = {}
    for (const k of Object.keys(c).sort()) if (k !== "_drag") o[k] = c[k]
    return "spacer:" + JSON.stringify(o)
}

function cellKeys(cells) {
    const seen = {}
    return (cells || []).map(function (c) {
        const k = cellKey(c)
        const n = seen[k] = (seen[k] || 0) + 1
        return n > 1 ? k + "#" + n : k
    })
}

function indexOfKey(cells, key) {
    const ks = cellKeys(cells)
    for (let i = 0; i < ks.length; ++i) if (ks[i] === key) return i
    return -1
}

function buttonId(c) { return String(c && c.id || "").split("#")[0] }
function elementKey(c) {
    return c.type === "button" ? "button:" + buttonId(c)
         : c.type === "playdisc" ? "play"
         : c.type === "title" && c.artist === "none" ? "title:only"
         : c.type
}

var CELL_LABELS = { thumb: "Thumb", title: "Title + artist", artist: "Artist", prev: "Previous", play: "Play",
                    playdisc: "Play disc", next: "Next", scrub: "Scrub", elapsed: "Elapsed", total: "Total",
                    countdown: "Countdown", time: "Time", source: "Source + quality", volume: "Volume", spacer: "Spacer", panel: "Stack" }
var SHELF = [ { type: "thumb" }, { type: "title", artist: "none" }, { type: "title" }, { type: "artist" },
              { type: "prev" }, { type: "play" }, { type: "playdisc" }, { type: "next" }, { type: "scrub" },
              { type: "elapsed" }, { type: "total" }, { type: "countdown" }, { type: "time" }, { type: "source" } ]
var BUTTON_LABELS = { library: "Add to library", radio: "Radio", eq: "EQ", queue: "Queue", vis: "Visualizer",
                      shuffle: "Shuffle", repeat: "Repeat", lyrics: "Lyrics", mini: "Mini player", download: "Download",
                      link: "Copy link", like: "Like", dislike: "Dislike", channel: "Go to channel",
                      subscribe: "Subscribe", volume: "Volume button" }
function cellLabel(c, registry) {
    const t = c.type || "spacer"
    if (t === "title" && c.artist === "none") return "Title"
    if (t !== "button") return CELL_LABELS[t] || t
    const id = buttonId(c)
    if (BUTTON_LABELS[id] !== undefined) return BUTTON_LABELS[id]
    if (id.lastIndexOf("plugin:", 0) === 0 && registry)
        for (const b of registry.all()) if (b.pluginId + "." + b.id === id.slice(7)) return String(b.label)
    return id
}

function pickAt(root, path) {
    const keys = []
    let cur = root
    for (const i of path || []) {
        const items = cur && Array.isArray(cur.items) ? cur.items : null
        if (!items || i < 0 || i >= items.length) return ""
        keys.push(cellKeys(items)[i])
        cur = items[i]
    }
    return "item:" + JSON.stringify(keys)
}
function pathOfPick(root, pick) {
    let keys = null
    try { keys = String(pick).lastIndexOf("item:", 0) === 0 ? JSON.parse(pick.slice(5)) : null } catch (e) {}
    if (!Array.isArray(keys)) return null
    const path = []
    let cur = root
    for (const k of keys) {
        const items = cur && Array.isArray(cur.items) ? cur.items : null
        const i = items ? indexOfKey(items, k) : -1
        if (i < 0) return null
        path.push(i)
        cur = items[i]
    }
    return path
}

function nextPick(picks, cur, dir) {
    const n = picks.length
    if (n === 0) return ""
    const i = picks.indexOf(cur)
    return picks[i < 0 ? (dir < 0 ? n - 1 : 0) : (i + (dir < 0 ? n - 1 : 1)) % n]
}
function stackCount(picks, cur) {
    const i = (picks || []).indexOf(cur)
    return picks && picks.length > 1 && i >= 0 ? (i + 1) + " of " + picks.length : ""
}
