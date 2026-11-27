.pragma library

// What a bar item is called. One answer, used by the renderer to tell an edit
// from a replacement and by the arranger to address an item it is editing, so
// the editor and the thing it edits name an item the same way.

// Keyed on kind, not the whole document, so an edited cell diffs as the same
// cell instead of a remove and an insert. Spacers are the exception: a container may
// hold several, so a spacer is keyed on its whole document, which is its width
// (a spacer has no state to lose on rebuild). A container is keyed on what it
// holds, in any order, so two swapped containers move instead of trading contents.
function cellKey(c) {
    const t = c.type || "spacer"
    if (t === "button") return "button:" + (c.id || "")
    if (t === "panel") return "panel:[" + cellKeys(c.items).sort().join("|") + "]"
    if (t !== "spacer") return t
    const o = {}
    for (const k of Object.keys(c).sort()) if (k !== "_drag") o[k] = c[k]
    return "spacer:" + JSON.stringify(o)
}

// a container's items, in order, with the copies of one kind numbered apart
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

// Which shelf element a cell came from — a different question from which cell
// it is. The disc and the plain play button are one element with a knob, so
// they answer the same here and differently above.
// A title without its artist is the Title element; with one, Title + artist.
// a button's kind: its id, less the "#n" a duplicate is given on load
function buttonId(c) { return String(c && c.id || "").split("#")[0] }
function elementKey(c) {
    return c.type === "button" ? "button:" + buttonId(c)
         : c.type === "playdisc" ? "play"
         : c.type === "title" && c.artist === "none" ? "title:only"
         : c.type
}

// a cell's name on screen, as the arranger lists it; a plugin's button by its
// registry (BarButtons) entry
var CELL_LABELS = { thumb: "Thumb", title: "Title + artist", artist: "Artist", prev: "Previous", play: "Play",
                    playdisc: "Play disc", next: "Next", scrub: "Scrub", elapsed: "Elapsed", total: "Total",
                    countdown: "Countdown", time: "Time", volume: "Volume", spacer: "Spacer", panel: "Stack" }
var BUTTON_LABELS = { library: "Add to library", radio: "Radio", eq: "EQ", queue: "Queue", vis: "Visualizer",
                      shuffle: "Shuffle", repeat: "Repeat", lyrics: "Lyrics", mini: "Mini player", download: "Download",
                      link: "Copy link", like: "Like", dislike: "Dislike", channel: "Go to channel",
                      subscribe: "Subscribe", volume: "Volume button" }
// the buttons an account needs: shown on the shelf and the bar only while signed in
var ACCOUNT_BUTTONS = ["like", "dislike"]
function buttonsFor(ids, signedIn) {
    return (ids || []).filter(function (id) { return signedIn || ACCOUNT_BUTTONS.indexOf(id) < 0 })
}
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

// What is picked, as one string: an item by its key at each level from the
// root, "item:[]" the root. A key may contain a comma, so the keys are JSON.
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
// a pick's path, or null when an item on the way is gone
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

// one step through picks from cur by dir (1 or -1), wrapping; from none, the first or the last
function nextPick(picks, cur, dir) {
    const n = picks.length
    if (n === 0) return ""
    const i = picks.indexOf(cur)
    return picks[i < 0 ? (dir < 0 ? n - 1 : 0) : (i + (dir < 0 ? n - 1 : 1)) % n]
}
// "N of M" for `cur` in the list Tab cycles; "" for a list of one or a pick not in it
function stackCount(picks, cur) {
    const i = (picks || []).indexOf(cur)
    return picks && picks.length > 1 && i >= 0 ? (i + 1) + " of " + picks.length : ""
}
