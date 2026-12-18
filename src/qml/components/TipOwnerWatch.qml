import QtQuick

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
