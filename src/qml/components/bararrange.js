.pragma library

// The arranger's decisions apart from the tree (stackedit.js): what a commit
// and a release do, an edit told from none, a knob's range and colour.

// What a commit does: back to the layout clears an override (or does
// nothing without one); the override in force again is nothing; anything else is written.
function commitAction(after, base, current) {
    if (sameDoc(after, base)) return current ? "clear" : "none"
    return current && sameDoc(after, current) ? "none" : "set"
}

// Where a shelf drag starts: an element whose id the tree already holds is that
// child, moved; any other is a new one (null). An id is unique in its document.
function shelfFrom(root, entry) {
    const id = entry && entry.id
    if (!id) return null
    const go = (it, p) => {
        if (p.length && it && it.id === id) return p
        for (let i = 0; it && Array.isArray(it.items) && i < it.items.length; ++i) { const r = go(it.items[i], p.concat([i])); if (r) return r }
        return null
    }
    return go(root, [])
}

// What a release does. Over the editor window: a cell from the bar comes off,
// one from the shelf goes back. Anywhere else it lands at the last gap shown.
function releaseAction(overEditor, fromBar, at) {
    if (overEditor) return fromBar ? "remove" : "cancel"
    return at ? "place" : "cancel"
}
// A point outside the window's [0, w) x [0, h): a drag from the bar there turns into a drag across windows
function outsideWindow(x, y, w, h) {
    return x < 0 || y < 0 || x >= w || y >= h
}
// A y outside the bar's band, [-zone, h + zone) of a bar h tall: a drag from the bar there turns into a
// drag across windows, so it can reach a window drawn over this one
function outsideBand(y, h, zone) {
    return y < -zone || y >= h + zone
}
// What the end of a drag across windows does. Released outside every melo window
// (Qt.IgnoreAction with the drop performed): a cell from the bar lands where it was
// held as it left the window. Esc, or an end no drop was seen for, goes back. A drop
// a window took was acted on by its handler.
function dndEnd(action, fromBar, at, dropPerformed) {
    if (action === Qt.IgnoreAction && dropPerformed === true) return fromBar && at ? "place" : "cancel"
    return "cancel"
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

// What a key does in the arranger, "" nothing. `seq` is the key as
// shortcuts.js fromKeyEvent records it ("shift+KeyA"), `binds` the merged
// shortcut map, `st` { dragging, picked, item: an item but the bar, stack: a
// stack but the bar, kids: a stack with children, the bar included, glyph: an
// item drawing a glyph not picked, inGlyph: its glyph picked }.
// The moves are "left" "right" "up" "down" (arrowStep's), "next" "prev" Tab's; "out" picks the stack round the pick,
// "glyph" the item's glyph, "button" the item round its glyph.
function keyAction(seq, st, binds) {
    const s = st || {}, b = binds || {}
    const is = id => !!seq && b[id] === seq
    if (is("editCancel")) return s.dragging ? "cancel" : ""
    if (s.dragging) return ""
    if (is("editWrap")) return s.item ? "wrap" : ""
    if (is("editUnwrap")) return s.stack ? "unwrap" : ""
    if (is("editRemove") || is("editRemoveAlt")) return s.item ? "remove" : ""
    if (is("editInto")) return s.kids ? "into" : s.glyph ? "glyph" : ""
    if (is("editOut")) return s.inGlyph ? "button" : s.item ? "out" : ""
    for (const k of ["left", "right", "up", "down"])
        if (is("edit" + k.charAt(0).toUpperCase() + k.slice(1))) return s.picked ? k : ""
    if (is("editNext")) return "next"
    if (is("editPrev")) return "prev"
    return ""
}
// The bar's keys are the editor's with Layout the open panel or pressed in the Layers tree
function keysLive(panel, fromTree) {
    return !!fromTree || panel === "layout"
}
// The editor holds the keys while the focused item is it or inside it: a knob's slider as much as the bar
function holdsKeys(focused, ed) {
    for (let it = focused; it; it = it.parent) if (it === ed) return true
    return false
}
// a key's name for keyAction, "" one it has no use for
function keyName(k) {
    switch (k) {
    case 0x41: return "A"               // Qt.Key_A
    case 0x01000007: return "Delete"    // Qt.Key_Delete
    case 0x01000003: return "Backspace" // Qt.Key_Backspace
    case 0x01000000: return "Escape"    // Qt.Key_Escape
    case 0x01000004: case 0x01000005: return "Enter" // Qt.Key_Return, Qt.Key_Enter
    }
    return ""
}
