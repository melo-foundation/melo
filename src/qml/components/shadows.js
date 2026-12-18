.pragma library
let comp = null
const bySurface = new Map()
const byShadow = new Map()
function declared(s) { return s.shadow || "" }
function is(it, flag) { return it[flag] === true }
function isContent(it) { return !!it && !!it.parent && it.parent.contentItem === it }
function isPositioner(it) { return !!it && it.populate !== undefined && it.spacing !== undefined }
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
function band(host, face, on, props) {
    const had = bySurface.size > 0 ? bySurface.get(host) : undefined
    if (on && had === undefined) make(host, Object.assign({ boxed: true, rest: face }, props), host)
    else if (!on && had !== undefined) { forget(had); had.destroy() }
}
function viewOf(d) {
    if (!d || !isContent(d.parent)) return ""
    const v = d.parent.parent
    return v.cellWidth !== undefined ? "grid" : v.orientation !== undefined && v.section !== undefined ? "list" : ""
}
function count() { return bySurface.size }
