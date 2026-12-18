.pragma library

function commitAction(after, base, current) {
    if (sameDoc(after, base)) return current ? "clear" : "none"
    return current && sameDoc(after, current) ? "none" : "set"
}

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

function releaseAction(overEditor, fromBar, at) {
    if (overEditor) return fromBar ? "remove" : "cancel"
    return at ? "place" : "cancel"
}
function outsideWindow(x, y, w, h) {
    return x < 0 || y < 0 || x >= w || y >= h
}
function outsideBand(y, h, zone) {
    return y < -zone || y >= h + zone
}
function dndEnd(action, fromBar, at, dropPerformed) {
    if (action === Qt.IgnoreAction && dropPerformed === true) return fromBar && at ? "place" : "cancel"
    return "cancel"
}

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

function range(lo, hi, v) {
    const n = Number(v)
    return isFinite(n) ? { from: Math.min(lo, n), to: Math.max(hi, n) } : { from: lo, to: hi }
}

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

function inDragFrame(p, origin, now) {
    return { x: p.x + now.x - origin.x, y: p.y + now.y - origin.y }
}
function outOfDragFrame(r, origin, now) {
    return { x: r.x + origin.x - now.x, y: r.y + origin.y - now.y, width: r.width, height: r.height }
}

function ghostAt(px, py, held, size) {
    if (held) return { x: px - held.x, y: py - held.y, width: held.width, height: held.height }
    return { x: px - size.width / 2, y: py - size.height / 2, width: size.width, height: size.height }
}

function arrowStep(key, dir) {
    if (dir === "across") return key === "left" ? -1 : key === "right" ? 1 : 0
    if (dir === "down") return key === "up" ? -1 : key === "down" ? 1 : 0
    return 0
}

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
function keysLive(panel, fromTree) {
    return !!fromTree || panel === "layout"
}
function holdsKeys(focused, ed) {
    for (let it = focused; it; it = it.parent) if (it === ed) return true
    return false
}
function keyName(k) {
    switch (k) {
    case 0x41: return "A"
    case 0x01000007: return "Delete"
    case 0x01000003: return "Backspace"
    case 0x01000000: return "Escape"
    case 0x01000004: case 0x01000005: return "Enter"
    }
    return ""
}
