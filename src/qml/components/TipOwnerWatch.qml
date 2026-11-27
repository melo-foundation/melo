import QtQuick

// The tooltip goes with its item: hidden or destroyed. The item's own handlers may
// have let it go first (Tip.hide), so popup.owner can be null by the time this runs.
// A destroyed item is seen through `held`, which turns null when it goes: a Connections
// onDestroyed never runs.
// popup: { visible, owner, drop() }
QtObject {
    id: watch
    property var popup: null
    property QtObject held: null
    onHeldChanged: if (!held && popup && popup.visible) popup.drop()
    readonly property Connections ownerSet: Connections {
        target: watch.popup
        ignoreUnknownSignals: true
        function onOwnerChanged() { watch.held = watch.popup.owner || null }
    }
    readonly property Connections ownerShown: Connections {
        target: watch.popup && watch.popup.visible ? watch.popup.owner : null
        ignoreUnknownSignals: true
        function onVisibleChanged() { const o = watch.popup.owner; if (!o || !o.visible) watch.popup.drop() }
    }
}
