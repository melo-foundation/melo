.pragma library

// The editor window's rail and pin. A state is { panel, pinned, last }: the open
// panel, whether Layers is pinned beside it, and the last of Look, Layout,
// Glyphs and Theme opened (what a pin opens beside the tree).

const PANELS = ["layers", "look", "layout", "glyphs", "theme"]
const OTHERS = ["look", "layout", "glyphs", "theme"]

// a rail icon clicked: Layers unpins; any other keeps the pin
function railClick(id, st) {
    if (id === "layers") return { panel: "layers", pinned: false, last: st.last }
    return { panel: id, pinned: st.pinned, last: id }
}
// the tree pinned beside the last other panel
function pin(st) {
    return { panel: st.last, pinned: true, last: st.last }
}
// the open panel filled, a pinned Layers outlined
function railMark(id, st) {
    if (id === st.panel) return "filled"
    if (id === "layers" && st.pinned) return "outlined"
    return ""
}
// the window's width with the Layers column added or taken away
function widthFor(width, column, pinning) {
    return pinning ? width + column : width - column
}
// The window's size as it opens, Layers unpinned: the saved { w, h } when it
// holds numbers, else the defaults; at least the minimum, at most the screen
function sizeFor(saved, defW, defH, minW, minH, maxW, maxH) {
    const s = saved !== null && typeof saved === "object" ? saved : {}
    const pick = (v, d) => typeof v === "number" && isFinite(v) && v > 0 ? v : d
    const fit = (v, lo, hi) => Math.max(lo, hi > lo ? Math.min(v, hi) : v)
    return { w: fit(pick(s.w, defW), minW, maxW), h: fit(pick(s.h, defH), minH, maxH) }
}
// a saved state, each value it cannot hold replaced
function restore(saved) {
    const s = saved !== null && typeof saved === "object" ? saved : {}
    const last = OTHERS.indexOf(s.last) >= 0 ? s.last : "look"
    const pinned = s.pinned === true
    let panel = PANELS.indexOf(s.panel) >= 0 ? s.panel : "look"
    if (pinned && panel === "layers") panel = last
    return { panel: panel, pinned: pinned, last: last }
}

// The visible item named `name` under `it`, depth first; null none
function named(it, name) {
    if (!it || it.visible === false) return null
    if (it.objectName === name) return it
    var kids = it.children || []
    for (var i = 0; i < kids.length; ++i) { var f = named(kids[i], name); if (f) return f }
    return null
}
// A Find choice's row in a panel (a Flickable), the first shown of "a|b": scrolled into view; the row, or null
function reveal(flick, name) {
    var names = name ? String(name).split("|") : [], it = null
    for (var i = 0; i < names.length && !it; ++i) it = named(flick.contentItem, names[i])
    if (!it) return null
    var p = it.mapToItem(flick.contentItem, 0, 0)
    flick.contentY = Math.max(0, Math.min(p.y - 8, flick.contentHeight - flick.height))
    return it
}
