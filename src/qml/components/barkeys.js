.pragma library

// What a bar cell is called. One answer, used by the renderer to tell an edit
// from a replacement and by the arranger to address a cell it is editing, so
// the editor and the thing it edits name a cell the same way.

// Keyed on kind, not the whole document, so an edited cell diffs as the same
// cell instead of a remove and an insert. Spacers are the exception: a row may
// hold several, so a spacer is keyed on its whole document, which is its width
// (a spacer has no state to lose on rebuild).
function cellKey(c) {
    const t = c.type || "spacer"
    if (t === "button") return "button:" + (c.id || "")
    if (t !== "spacer") return t
    const o = {}
    for (const k of Object.keys(c).sort()) if (k !== "_drag") o[k] = c[k]
    return "spacer:" + JSON.stringify(o)
}

// a row's cells, in order, with the copies of one kind numbered apart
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
function elementKey(c) {
    return c.type === "button" ? "button:" + c.id
         : c.type === "playdisc" ? "play"
         : c.type === "title" && c.artist === "none" ? "title:only"
         : c.type
}

// a cell's name on screen, as the arranger lists it; a plugin's button by its
// registry (BarButtons) entry
var CELL_LABELS = { thumb: "Thumb", title: "Title + artist", artist: "Artist", prev: "Previous", play: "Play",
                    playdisc: "Play disc", next: "Next", scrub: "Scrub", elapsed: "Elapsed", total: "Total",
                    countdown: "Countdown", time: "Time", volume: "Volume", spacer: "Spacer", panel: "Panel" }
var BUTTON_LABELS = { library: "Add to library", radio: "Radio", eq: "EQ", queue: "Queue", vis: "Visualizer",
                      shuffle: "Shuffle", lyrics: "Lyrics", mini: "Mini player", download: "Download",
                      link: "Copy link", like: "Like", dislike: "Dislike", channel: "Go to channel",
                      subscribe: "Subscribe" }
// the buttons an account needs: shown on the shelf and the bar only while signed in
var ACCOUNT_BUTTONS = ["like", "dislike"]
function buttonsFor(ids, signedIn) {
    return (ids || []).filter(function (id) { return signedIn || ACCOUNT_BUTTONS.indexOf(id) < 0 })
}
function cellLabel(c, registry) {
    const t = c.type || "spacer"
    if (t === "title" && c.artist === "none") return "Title"
    if (t !== "button") return CELL_LABELS[t] || t
    const id = String(c.id || "")
    if (BUTTON_LABELS[id] !== undefined) return BUTTON_LABELS[id]
    if (id.lastIndexOf("plugin:", 0) === 0 && registry)
        for (const b of registry.all()) if (b.pluginId + "." + b.id === id.slice(7)) return String(b.label)
    return id
}

// What is picked, as one string: a cell by its key at each level from the top
// (each panel's, then its own), a row by its panel's steps and its index. Rows
// have no identity, so a step is [row index, cell key]. A cell key may contain
// a comma, so the steps are JSON and the two kinds are told apart by prefix.
function isRow(p) { return p.lastIndexOf("row:", 0) === 0 }
function isCell(p) { return p.lastIndexOf("cell:", 0) === 0 }

function cellsOf(rows, r) { return rows && rows[r] ? rows[r].cells || [] : null }

// the panel steps of p as [r, key], or null when p leads nowhere
function stepsOf(rows, p) {
    const out = []
    let cur = rows
    for (const s of p || []) {
        const cells = cellsOf(cur, s[0]), c = cells ? cells[s[1]] : undefined
        if (!c || c.type !== "panel") return null
        out.push([s[0], cellKeys(cells)[s[1]]])
        cur = c.rows || []
    }
    return { steps: out, rows: cur }
}
function cellPickAt(rows, place) {
    const at = stepsOf(rows, place.p), cells = at ? cellsOf(at.rows, place.r) : null
    if (!cells || place.c < 0 || place.c >= cells.length) return ""
    return "cell:" + JSON.stringify(at.steps.concat([[place.r, cellKeys(cells)[place.c]]]))
}
function rowPickAt(rows, p, r) {
    const at = stepsOf(rows, p)
    return at ? "row:" + JSON.stringify({ p: at.steps, r: r }) : ""
}

// steps by key back to places: { p, rows } at the last panel, or null when a step is gone
function walk(rows, steps) {
    const p = []
    let cur = rows
    for (const s of steps) {
        const cells = cellsOf(cur, s[0]), c = cells ? indexOfKey(cells, s[1]) : -1
        if (c < 0 || cells[c].type !== "panel") return null
        p.push([s[0], c])
        cur = cells[c].rows || []
    }
    return { p: p, rows: cur }
}
function parsed(s) { try { return JSON.parse(s) } catch (e) { return null } }
function placeOfPick(rows, pick) {
    const steps = isCell(pick) ? parsed(pick.slice(5)) : null
    if (!Array.isArray(steps) || steps.length === 0) return null
    const last = steps[steps.length - 1], at = walk(rows, steps.slice(0, -1))
    const cells = at ? cellsOf(at.rows, last[0]) : null, c = cells ? indexOfKey(cells, last[1]) : -1
    return c < 0 ? null : { p: at.p, r: last[0], c: c }
}
// a row pick's row, or a cell pick's
function rowOfPick(rows, pick) {
    if (isCell(pick)) { const pl = placeOfPick(rows, pick); return pl ? { p: pl.p, r: pl.r } : null }
    const o = isRow(pick) ? parsed(pick.slice(4)) : null
    if (!o || !Array.isArray(o.p)) return null
    const at = walk(rows, o.p)
    return at && cellsOf(at.rows, o.r) ? { p: at.p, r: o.r } : null
}

// a docOrder element's pick (bararrange.js): a row's or a cell's
function pickOf(rows, e) { return e.c !== undefined ? cellPickAt(rows, e) : rowPickAt(rows, e.p, e.r) }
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
