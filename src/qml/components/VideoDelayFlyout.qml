import QtQuick
import ".."
import "screenfit.js" as ScreenFit

// Now Playing's video menu → Audio delay: the delay row in a flyout, beside the
// menu like PlaylistFlyout, so nudges do not close it.
Window {
    id: pop
    flags: Qt.Popup | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: Theme.sp(330)
    height: box.implicitHeight
    Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"; value: delay.typing; when: pop.visible }
    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }   // Theme.scopeName
    property string trackId

    function openAt(parentWindow, gx, gy, id) {
        trackId = id
        transientParent = parentWindow
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, parentWindow,
                                gx, gy, width, height)
        x = p.x
        y = p.y
        visible = true
        requestActivate()
    }
    function close() { visible = false }

    // clicking away closes it, as PlaylistFlyout does
    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    function closeIfAway() {
        if (visible && !active && !(transientParent && transientParent.active)) visible = false
    }
    onActiveChanged: Qt.callLater(closeIfAway)
    Connections {
        target: pop.transientParent
        enabled: pop.visible
        function onActiveChanged() { Qt.callLater(pop.closeIfAway) }
        function onWidthChanged() { pop.close() }
        function onHeightChanged() { pop.close() }
    }
    Connections {
        target: pop.presses
        enabled: pop.visible
        function onWindowPressed(window) { if (window !== pop) pop.close() }
    }
    Shortcut { sequence: "Escape"; enabled: pop.visible; onActivated: pop.close() }

    function applyGlass() {
        if (!pop.visible) return
        WindowCtl.setBlurRadius(Theme.radiusMd)
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: applyGlass()
    onHeightChanged: applyGlass()

    Surface {
        id: box
        anchors.fill: parent
        radius: Theme.radiusMd
        role: "menu"
        borderWidth: 1
        borderRole: "border"
        implicitHeight: delay.implicitHeight + Theme.gap(16)
        VideoDelayRow {
            id: delay
            objectName: "videoDelayRow"
            x: Theme.gap(10); y: Theme.gap(8)
            width: parent.width - Theme.gap(20)
            trackId: pop.trackId
            face: Theme.roleColour("menu")
        }
    }
}
