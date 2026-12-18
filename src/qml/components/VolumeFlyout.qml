import QtQuick
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

Window {
    id: pop
    PickHost { }
    objectName: "volumeFlyout"
    property bool held: false
    flags: (held ? Qt.ToolTip : Qt.Popup) | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: Theme.ctl(150) + Theme.gap(28)
    height: Math.max(1, box.implicitHeight)
    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }

    property string hostScope: "window"
    property real before: 0
    function setVolume(v) { Player.setVolume(Math.max(0, Math.min(1, v))) }
    function toggleMute() {
        if (PlayerState.volume > 0) { before = PlayerState.volume; setVolume(0) }
        else setVolume(before > 0 ? before : 0.5)
    }

    function openFor(key) {
        if (!key || !key.Window.window) return
        if (visible) { close(); return }
        if (dismissed && Date.now() - dismissedAt < 1000) { dismissed = false; return }
        dismissed = false
        openedFor = key
        const win = key.Window.window
        transientParent = win
        const ws = String(win.contentItem.objectName)
        hostScope = ws.indexOf("scope:") === 0 ? ws.slice(6) : ""
        const g = key.mapToGlobal(key.width / 2, 0), o = win.contentItem.mapToGlobal(0, 0), m = Theme.gap(6)
        const gx = Math.max(o.x + m, Math.min(Math.round(g.x - width / 2), o.x + win.width - width - m))
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, win,
                                gx, Math.round(g.y - height - m), width, height)
        x = p.x
        y = p.y
        visible = true
        requestActivate()
    }
    function close() { visible = false }
    property bool dismissed: false
    property double dismissedAt: 0
    property Item openedFor: null

    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    function closeIfAway() {
        if (visible && !held && !active && !(transientParent && transientParent.active)) visible = false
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
        function onWindowPressed(window, at) {
            if (window === pop || !pop.visible || pop.held) return
            const k = pop.openedFor
            pop.dismissed = !!k && !!at && k.Window.window === window && k.contains(k.mapFromGlobal(at.x, at.y))
            pop.dismissedAt = Date.now()
            pop.close()
        }
    }
    Shortcut { sequence: "Escape"; enabled: pop.visible; onActivated: pop.close() }

    function applyGlass() {
        if (!pop.visible || typeof WindowCtl === "undefined") return
        WindowCtl.setBlurRadius((Theme.radii.popover < 0 ? pop.height / 2 : Theme.radii.popover))
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: applyGlass()
    onHeightChanged: applyGlass()

    Surface {
        id: box
        anchors.fill: parent
        radius: (Theme.radii.popover < 0 ? height / 2 : Theme.radii.popover)
        role: "player"
        borderWidth: 1
        borderRole: "border"
        implicitHeight: 20 + Theme.gap(24)
        Repeater {
            readonly property bool themeInstances: true
            model: [pop.hostScope]
            delegate: Item {
                required property string modelData
                readonly property string themeScope: modelData
                anchors.fill: parent
                Item {
                    readonly property string themeScope: "player"
                    anchors.fill: parent
                    Item {
                        readonly property string themeScope: "bar.volume"
                        readonly property string themeLabel: "Volume"
                        anchors.fill: parent
                        MSlider {
                            objectName: "volumeFlyoutSlider"
                            parts: "volume"
                            x: Theme.gap(14)
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - Theme.gap(28)
                            implicitHeight: 20
                            from: 0; to: 1; value: PlayerState.volume
                            onLiveChanged: if (dragging) Player.setVolume(live)
                            onCommitted: (v) => Player.setVolume(v)
                        }
                    }
                }
            }
        }
        WheelHandler {
            acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
            onWheel: (w) => { if (w.angleDelta.y !== 0) pop.setVolume(PlayerState.volume + (w.angleDelta.y > 0 ? 0.05 : -0.05)) }
        }
    }
}
