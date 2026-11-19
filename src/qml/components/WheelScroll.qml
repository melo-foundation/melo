import QtQuick

// Configurable wheel scrolling for a Flickable/ListView/GridView: overlays
// the view and handles ONLY wheel events (buttons/hover pass through).
// Speed comes from ui.scrollSpeed (rows per notch, row ~= 52px).
//
// Usage INSIDE a view (children of Flickables land in contentItem, so the
// explicit parent is required):
//   ListView { id: list
//       WheelScroll { parent: list; target: list }
//   }
MouseArea {
    id: wheelScroll
    property Flickable target: null
    // Optional: called with the wheel's angleDelta.y when the target is
    // already at the end the notch is pushing towards, so a page can carry on
    // where its list stops. Content that does not overflow is at both ends.
    property var chain: null

    parent: target
    anchors.fill: parent
    acceptedButtons: Qt.NoButton
    z: 50

    function scrollInner(x, y, step) {
        if (!target) return false
        let it = target.contentItem
        let p = wheelScroll.mapToItem(it, x, y)
        for (let n = 0; it && n < 64; ++n) {
            const k = it.childAt(p.x, p.y)
            if (!k) return false
            p = it.mapToItem(k, p.x, p.y)
            const f = k as Flickable
            if (f && Reflect.get(f, "takesWheel") === true) {
                const minY = f.originY, maxY = Math.max(minY, f.originY + f.contentHeight - f.height)
                const to = Math.max(minY, Math.min(maxY, f.contentY - step))
                if (Math.abs(to - f.contentY) < 0.5) return false
                f.cancelFlick()
                f.contentY = to
                return true
            }
            it = k
        }
        return false
    }
    onWheel: (w) => {
        if (!target) { w.accepted = false; return }
        // A focused control with takeWheel(dy) (a number box) gets the notch
        // while the pointer is over it. Handed over here, because a wheel this
        // area lets go reaches the Flickable, not the control.
        const f = Window.activeFocusItem
        if (f && typeof f.takeWheel === "function"
                && f.contains(f.mapFromItem(wheelScroll, w.x, w.y))) {
            f.takeWheel(w.angleDelta.y)
            w.accepted = true
            return
        }
        const rows = Number(Settings.uiGet("scrollSpeed", 3))
        const step = (w.angleDelta.y / 120) * rows * 52
        // a view inside that says `takesWheel` scrolls first, until its end
        if (wheelScroll.scrollInner(w.x, w.y, step)) { w.accepted = true; return }
        const minY = target.originY
        const maxY = Math.max(minY, target.originY + target.contentHeight - target.height)
        if (chain) {
            const stuck = step > 0 ? target.contentY <= minY + 0.5
                                   : target.contentY >= maxY - 0.5
            if (stuck) { chain(w.angleDelta.y); w.accepted = true; return }
        }
        target.cancelFlick()
        target.contentY = Math.max(minY, Math.min(maxY, target.contentY - step))
        w.accepted = true
    }
}
