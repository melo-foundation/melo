pragma Singleton
import QtQuick
import ".."

QtObject {
    id: bus

    property var pending: []
    readonly property bool hooked: typeof FrameClock !== "undefined" && FrameClock !== null

    function mark(fill) {
        if (fill.followDirty) return
        fill.followDirty = true
        bus.pending.push(fill)
    }

    function forget(fill) {
        if (!fill.followDirty) return
        fill.followDirty = false
        const i = bus.pending.indexOf(fill)
        if (i >= 0) bus.pending.splice(i, 1)
    }

    function flush() {
        const p = bus.pending
        if (p.length === 0) return
        for (let i = 0; i < p.length; ++i) {
            const f = p[i]
            f.followDirty = false
            f.followContent()
        }
        p.length = 0
    }

    readonly property var fills: new Set()
    function shown(fill, on) { if (on) bus.fills.add(fill); else bus.fills.delete(fill) }
    function leave(fill) { bus.fills.delete(fill); bus.unfollow(fill); if (fill.frameHook) bus.forget(fill) }
    function slowTick() { for (const f of bus.fills) f.updateOrigin() }
    readonly property Connections slowTicker: Connections {
        target: Theme
        function onSlowTickChanged() { bus.slowTick() }
    }

    readonly property var scrollers: new Map()
    function follow(fill, scroller) {
        bus.unfollow(fill)
        let s = bus.scrollers.get(scroller)
        if (!s) {
            const fills = new Set()
            s = { fills: fills, moved: function () { for (const f of fills) f.markFollow() } }
            bus.scrollers.set(scroller, s)
            scroller.contentXChanged.connect(s.moved)
            scroller.contentYChanged.connect(s.moved)
        }
        s.fills.add(fill)
        fill.followed = scroller
    }
    function unfollow(fill) {
        const scroller = fill.followed
        if (!scroller) return
        fill.followed = null
        const s = bus.scrollers.get(scroller)
        if (!s) return
        s.fills.delete(fill)
        if (s.fills.size > 0) return
        scroller.contentXChanged.disconnect(s.moved)
        scroller.contentYChanged.disconnect(s.moved)
        bus.scrollers.delete(scroller)
    }

    Component.onCompleted: if (bus.hooked) FrameClock.syncing.connect(bus.flush)
}
