import QtQuick
import ".."

// A view the layout shows or hides. On Smooth and Balanced it is built at start and kept.
// On Low it is built when first asked for and given back once it has
// been hidden for 10 s, if it can be shown again as it was: its content has
// snapshot()/restore() (snapshot() returns null while it cannot be kept yet). Asked for
// again, it is built and laid out unseen and shown once whole: its place restored
// (settle()) and the pictures on screen in.
Item {
    id: host
    // the layout asks for it
    property bool wanted: false
    // on screen; while asked for and not yet on screen, it is prepared unseen
    property bool shown: false
    // Smooth: laid out unseen once after start, pictures in, so its first show is whole
    property bool ahead: false
    readonly property bool preparing: (wanted || ahead) && !shown
    property Component content
    readonly property HostedView item: loader.item as HostedView
    readonly property bool low: GridUi.memory === "low"
    property bool built: !low || wanted
    // what the content left when it was given back, handed to the next one
    property var kept: null
    signal released()

    Loader {
        id: loader
        anchors.fill: parent
        active: host.built
        // laid out ahead, it takes no pointer under the page on screen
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
            // null: not now (a load still on its way), or a view that keeps nothing
            const k = it.snapshot()
            if (k === null) { release.restart(); return }
            host.kept = k
            host.built = false
            host.released()
        }
    }

    // ready to show: built, settled, and no picture on it still on its way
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
