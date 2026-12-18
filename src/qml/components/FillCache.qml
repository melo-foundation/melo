import QtQuick
import QtQuick.Window
import ".."

Item {
    id: cache
    objectName: "fillCache"
    width: 0; height: 0; clip: true

    property var entries: ({})

    readonly property Item blank: blankImg
    Image { id: blankImg; source: Theme.blankTex }

    Component {
        id: maskComp
        Rectangle { color: "#ffffff"; layer.enabled: true }
    }
    Component {
        id: fieldComp
        EdgeField {}
    }

    readonly property real fillMargin: 64
    Component {
        id: fillComp
        StyledFill {
            x: -cache.fillMargin; y: -cache.fillMargin
            width: (Window.window ? Window.window.width : 0) + 2 * cache.fillMargin
            height: (Window.window ? Window.window.height : 0) + 2 * cache.fillMargin
            layer.enabled: true
        }
    }
    function fill(key, layer) { return take(key, fillComp, ({ layers: [layer] })) }

    function mask(key, props) { return take(key, maskComp, props) }
    function field(key, maskItem, w, h, reach, coarse) {
        return take(key, fieldComp, ({ mask: maskItem, width: w, height: h, reach: reach,
                                       coarse: coarse === true }))
    }

    function take(key, comp, props) {
        let e = entries[key]
        if (!e) {
            sweep()
            const it = comp.createObject(cache, props)
            if (!it) return null
            e = entries[key] = ({ item: it, refs: 0, idle: 0 })
        }
        e.refs += 1
        return e.item
    }
    function release(key) {
        const e = entries[key]
        if (!e || e.refs <= 0) return
        e.refs -= 1
        if (e.refs === 0) { e.idle = Date.now(); sweepLater.restart() }
    }
    Timer { id: sweepLater; interval: cache.grace + 500; onTriggered: cache.sweep() }

    readonly property int grace: 2000
    function sweep() {
        const now = Date.now()
        for (const k in entries) {
            const e = entries[k]
            if (e.refs === 0 && now - e.idle >= grace) { e.item.destroy(); delete entries[k] }
        }
    }
}
