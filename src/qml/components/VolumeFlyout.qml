import QtQuick
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

// The bar's volume key: the volume slider in a popup above the key. The wheel over it
// steps the volume as over the bar; the key's middle click mutes and gives the level back.
Window {
    id: pop
    PickHost { }   // the appearance editor picks in this window
    objectName: "volumeFlyout"
    // held open for a screenshot: a non-grabbing popup, since a grabbing one needs a real input event
    property bool held: false
    flags: (held ? Qt.ToolTip : Qt.Popup) | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: Theme.ctl(150) + Theme.gap(28)
    height: Math.max(1, box.implicitHeight)
    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }   // Theme.scopeName

    // the opener's window scope: the slider is the bar's own, scoped as the bar's volume is
    property string hostScope: "window"
    // the level a mute gives back
    property real before: 0
    function setVolume(v) { Player.setVolume(Math.max(0, Math.min(1, v))) }
    function toggleMute() {
        if (PlayerState.volume > 0) { before = PlayerState.volume; setVolume(0) }
        else setVolume(before > 0 ? before : 0.5)
    }

    // centred over the key, a gap above it
    function openFor(key) {
        if (!key || !key.Window.window) return
        if (visible) { close(); return }
        // the click whose press closed it
        if (dismissed && Date.now() - dismissedAt < 1000) { dismissed = false; return }
        const win = key.Window.window
        transientParent = win
        const ws = String(win.contentItem.objectName)
        hostScope = ws.indexOf("scope:") === 0 ? ws.slice(6) : ""
        const g = key.mapToGlobal(key.width / 2, 0), o = win.contentItem.mapToGlobal(0, 0), m = Theme.gap(6)
        // inside the window's sides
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

    // clicking away closes it, as the other flyouts do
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
    // a press in another window closes it; when that press is on the key, the key's click closes, not reopens
    Connections {
        target: pop.presses
        function onWindowPressed(window) {
            pop.dismissed = window !== pop && pop.visible && !pop.held
            if (pop.dismissed) { pop.dismissedAt = Date.now(); pop.close() }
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
        // the bar's own ground under the bar's own slider, so its track reads as on the bar
        role: "player"
        borderWidth: 1
        borderRole: "border"
        implicitHeight: 20 + Theme.gap(24)
        // built again for each window scope: a scoped role is read once, when the slider is made
        Repeater {
            // one configured element, not data: the bar's volume, reached as on the bar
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
        // the wheel steps it as over the bar: 5 a notch
        WheelHandler {
            acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
            onWheel: (w) => { if (w.angleDelta.y !== 0) pop.setVolume(PlayerState.volume + (w.angleDelta.y > 0 ? 0.05 : -0.05)) }
        }
    }
}
