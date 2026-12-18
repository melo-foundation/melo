import QtQuick
import ".."

Item {
    id: host
    property bool wanted: false
    property bool shown: false
    property bool ahead: false
    readonly property bool preparing: (wanted || ahead) && !shown
    property Component content
    readonly property HostedView item: loader.item as HostedView
    readonly property bool low: GridUi.releasePages
    property bool built: !low || wanted
    property var kept: null
    signal released()

    Loader {
        id: loader
        anchors.fill: parent
        active: host.built
        enabled: !host.ahead || host.wanted
        sourceComponent: host.content
        onLoaded: if (host.kept !== null && host.item) { host.item.restore(host.kept); host.kept = null }
    }

    onWantedChanged: { if (wanted) { release.stop(); built = true } else if (low) release.restart() }
    onLowChanged: { if (!low) { release.stop(); built = true } else if (!wanted) release.restart() }
    Timer {
        id: release
        interval: 10000
        onTriggered: {
            const it = host.item
            if (!host.low || host.wanted || host.shown || !it) return
            const k = it.snapshot()
            if (k === null) { release.restart(); return }
            host.kept = k
            host.built = false
            host.released()
        }
    }

    function whole() {
        const it = item
        if (!it) { built = true; return false }
        if (!it.settle()) return false
        let loading = false
        const walk = (x) => {
            if (loading || !x.visible) return
            if (x.status !== undefined && x.sourceSize !== undefined && x.fillMode !== undefined
                    && String(x.source).length > 0 && x.status === Image.Loading) { loading = true; return }
            const c = x.children
            for (let i = 0; i < c.length; i++) walk(c[i])
        }
        walk(it)
        return !loading
    }
}
