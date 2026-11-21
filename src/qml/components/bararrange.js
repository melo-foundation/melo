.pragma library

// The arranger's decisions apart from the tree (stackedit.js): what a commit
// and a release do, an edit told from none, a knob's range and colour.

// What a commit does: back to the layout clears an override (or does
// nothing without one); anything else is written.
function commitAction(after, base, hasOverride) {
    if (sameDoc(after, base)) return hasOverride ? "clear" : "none"
    return "set"
}

// What a release does. Over the panel: a cell from the bar comes off, one
// from the shelf goes back. Anywhere else it lands at the last gap shown.
function releaseAction(overPanel, fromBar, at) {
    if (overPanel) return fromBar ? "remove" : "cancel"
    return at ? "place" : "cancel"
}

// Numbers that compare as numbers, objects as their keys: the arranger's
// document against the layout's, to tell an edit from none.
function sameDoc(a, b) {
    if (typeof a === "number" && typeof b === "number") return a === b
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b
    if (Array.isArray(a) !== Array.isArray(b)) return false
    if (Array.isArray(a)) {
        if (a.length !== b.length) return false
        for (let i = 0; i < a.length; ++i) if (!sameDoc(a[i], b[i])) return false
        return true
    }
    const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined)
    if (ka.length !== kb.length) return false
    for (const k of ka) if (!sameDoc(a[k], b[k])) return false
    return true
}

// A slider's range: the knob's own, widened to hold what the document says.
function range(lo, hi, v) {
    const n = Number(v)
    return isFinite(n) ? { from: Math.min(lo, n), to: Math.max(hi, n) } : { from: lo, to: hi }
}

// The palette key a key's unset face, hover, press or glyph is drawn with;
// `face` is the key's face role ("accent" unset), `resolves(k)` whether the
// theme has k.
function drawnKey(knob, cell, face, resolves) {
    const c = cell || {}
    const has = k => resolves(k) ? k : ""
    switch (knob) {
    case "face": return face
    case "faceHover": return face === "accent" ? (has("accentHover") || face) : face
    case "facePress": return face === "accent" ? (has("accentPress") || has("accentHover") || face) : face
    case "glyphInk": return c.disc === true || c.type === "playdisc" ? "textOnAccent" : "control"
    }
    return ""
}

// A drag's own space: the editor where it stood as the drag began. The
// preview moves the editor with the bar; `origin` and `now` are its top left
// in the window then and now.
function inDragFrame(p, origin, now) {
    return { x: p.x + now.x - origin.x, y: p.y + now.y - origin.y }
}
function outOfDragFrame(r, origin, now) {
    return { x: r.x + origin.x - now.x, y: r.y + origin.y - now.y, width: r.width, height: r.height }
}

// Where the item in flight is drawn for a pointer at px, py: `held` (the
// press inside the item and the item's size) keeps that point under the
// pointer; without it, `size` centred on the pointer.
function ghostAt(px, py, held, size) {
    if (held) return { x: px - held.x, y: py - held.y, width: held.width, height: held.height }
    return { x: px - size.width / 2, y: py - size.height / 2, width: size.width, height: size.height }
}

// The arrow keys along the picked item's container (`dir`, "" for the bar
// itself) move it a place: -1 back, 1 on; across it, 0.
function arrowStep(key, dir) {
    if (dir === "across") return key === "left" ? -1 : key === "right" ? 1 : 0
    if (dir === "down") return key === "up" ? -1 : key === "down" ? 1 : 0
    return 0
}
