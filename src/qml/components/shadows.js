.pragma library
// A surface's shadow (SurfaceShadow.qml), built while its face or a state of it has one
// and none otherwise; found again through a map, never by walking siblings.
let comp = null
// surface (or a band's host) -> its shadow, and back; an entry goes with its shadow
const bySurface = new Map()
const byShadow = new Map()
// the face a surface declares (`shadow`), "" for none
function declared(s) { return s.shadow || "" }
// an item's own flag (a card's hovered, selected), false where it has none
function is(it, flag) { return it[flag] === true }
function isContent(it) { return !!it && !!it.parent && it.parent.contentItem === it }
function isPositioner(it) { return !!it && it.populate !== undefined && it.spacing !== undefined }
// Where a surface's shadow goes. A clipping parent the surface fills would cut it off, so it
// goes beside that parent: over every card in an item view's content or after a positioner
// (the shader leaves the card's own face alone), past a cell wrapper, else under the parent.
function placeOf(s) {
    if (!s.parent || !s.parent.clip) return { host: s, face: s, via: null, z: -1 }
    const face = s.parent, h = face.parent
    if (isContent(h)) return { host: h, face: face, via: null, z: 1.5 }
    if (h && isContent(h.parent)) return { host: h.parent, face: face, via: h, z: 1.5 }
    if (isPositioner(h)) return { host: h.parent, face: face, via: h, z: h.z }
    return { host: h, face: face, via: null, z: face.z - 0.5 }
}
function make(host, props, key) {
    if (comp === null) comp = Qt.createComponent("SurfaceShadow.qml")
    const sh = comp.createObject(host, props)
    if (sh) { bySurface.set(key, sh); byShadow.set(sh, key) }
    return sh
}
// SurfaceShadow's onDestruction
function forget(sh) {
    const k = byShadow.get(sh)
    if (k !== undefined) { bySurface.delete(k); byShadow.delete(sh) }
}
function sync(s, face, on) {
    const had = bySurface.size > 0 ? bySurface.get(s) : undefined
    if (on && had === undefined) {
        const p = placeOf(s)
        if (!p.host) return
        make(p.host, { surface: s, face: p.face, via: p.via, rest: face, z: p.z }, s)
    } else if (!on && had !== undefined) { forget(had); had.destroy() }
}
// A raised bar's shadow over the page: a box in `host`, above what the host holds.
// props: bx, by, bw, bh (bindings), scopeItem, z.
function band(host, face, on, props) {
    const had = bySurface.size > 0 ? bySurface.get(host) : undefined
    if (on && had === undefined) make(host, Object.assign({ boxed: true, rest: face }, props), host)
    else if (!on && had !== undefined) { forget(had); had.destroy() }
}
// the item view a delegate in its content belongs to: "grid", "list" or ""
function viewOf(d) {
    if (!d || !isContent(d.parent)) return ""
    const v = d.parent.parent
    return v.cellWidth !== undefined ? "grid" : v.orientation !== undefined && v.section !== undefined ? "list" : ""
}
// shadows alive, for tests
function count() { return bySurface.size }
