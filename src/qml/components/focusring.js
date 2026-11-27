.pragma library
// The theme's focus ring on `host`, built the first time the control takes focus while
// the theme sets one, then kept and shown or hidden: a control never focused pays nothing.
// focused, radius: functions the ring binds; box: optional { w, h } functions
let comp = null
// what says focus came from the keyboard: UiActivity in the app; a test may set its own
let modality = null
function setModality(m) { modality = m }
// built on keyboard focus only; none to ask (a test, a preview) is any focus
function byKeys(activity) {
    const m = modality !== null ? modality : activity
    return !m || m.keyFocus === true
}
function sync(host, focused, radius, always, box) {
    if (!host) return null
    for (let i = 0; i < host.children.length; ++i)
        if (host.children[i].objectName === "focusRing") return host.children[i]
    if (comp === null) {
        comp = Qt.createComponent("FocusRing.qml")
        if (comp.errorString().length > 0) console.warn("FocusRing:", comp.errorString())
    }
    const ring = comp.createObject(host, { always: always === true })
    if (!ring) return null
    ring.focused = Qt.binding(focused)
    ring.boxRadius = Qt.binding(radius)
    if (box) {
        ring.boxWidth = Qt.binding(box.w)
        ring.boxHeight = Qt.binding(box.h)
    }
    return ring
}
