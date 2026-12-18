import QtQuick
import QtQuick.Window
import ".."
import "focusring.js" as FocusRings

Surface {
    id: tog

    property bool checked: false
    property bool forceBox: false
    property bool mixed: false
    signal toggled(bool v)

    readonly property bool box: forceBox || Theme.toggleStyle === "checkbox"
    readonly property bool hovered: hit.containsMouse
    width: box ? height : Theme.ctl(Theme.toggleWidth)
    height: box || Theme.toggleTrackHeight <= 0 ? Theme.ctl(Theme.toggleHeight) : Theme.ctl(Theme.toggleTrackHeight)
    readonly property real knobSize: Theme.toggleKnobSize > 0 ? Math.min(Theme.ctl(Theme.toggleKnobSize), width)
                                                               : Math.max(2, Theme.ctl(Theme.toggleHeight) - Theme.ctl(2) * 2)
    radius: box ? 0 : Theme.toggleKnobShape === "square" ? Theme.knobRadius("square", height)
                                                         : Theme.pill(height / 2)
    role: box ? "" : (checked ? "toggleOn" : "toggleOff")
    readonly property string edge: box ? "" : Theme.edgeKey(role, tog)
    borderRole: edge
    borderWidth: edge.length > 0 ? 1 : 0
    FaceFade on color {}
    activeFocusOnTab: true
    Keys.onPressed: (e) => {
        if (e.key !== Qt.Key_Space || e.isAutoRepeat || e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
        e.accepted = true
        if (tog.enabled) tog.toggled(!tog.checked)
    }
    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null))
        FocusRings.sync(tog, () => tog.activeFocus, () => tog.box ? face.radius : tog.radius, false,
                        { w: () => tog.box ? face.width : tog.width, h: () => tog.box ? face.height : tog.height })

    readonly property real dpr: GridUi.dpr > 1 ? GridUi.dpr
                              : Screen.devicePixelRatio > 0 ? Screen.devicePixelRatio : 1
    function dev(v) { return Math.round(v * dpr) / dpr }
    property real alignX: 0
    property real alignY: 0
    function align() {
        if (!Window.window) return
        const q = mapToItem(null, 0, 0)
        const ax = (Math.round(q.x * dpr) - q.x * dpr) / dpr, ay = (Math.round(q.y * dpr) - q.y * dpr) / dpr
        if (ax !== alignX) alignX = ax
        if (ay !== alignY) alignY = ay
    }
    Connections {
        target: tog.box && tog.visible && typeof FrameClock !== "undefined" ? FrameClock : null
        function onSyncing() { tog.align() }
    }

    Surface {
        id: face
        objectName: "checkBoxFace"
        visible: tog.box
        x: tog.alignX; y: tog.alignY
        width: tog.dev(tog.height); height: width
        radius: Math.min(width / 2, Theme.checkboxRadius * Theme.uiScale * Theme.controlScale)
        role: !tog.enabled ? "checkBoxDisabled" : tog.checked || tog.mixed ? (tog.hovered ? "checkBoxOnHover" : "checkBoxOn") : (tog.hovered ? "checkBoxHover" : "checkBox")
        borderRole: "checkBoxBorder"
        FaceFade on color {}
        borderWidth: Theme.checkboxBorder > 0 ? Math.max(1, Math.round(Theme.checkboxBorder * tog.dpr)) / tog.dpr : 0
        Surface {
            objectName: "checkBoxInner"
            property bool set: Theme.p.checkBoxInner !== undefined
            visible: set && face.borderWidth > 0
            x: face.borderWidth; y: x
            width: face.width - 2 * x; height: width
            radius: Math.max(0, face.radius - x)
            borderRole: visible ? "checkBoxInner" : ""
            borderWidth: face.borderWidth
        }
        Icon {
            objectName: "checkMark"
            visible: tog.checked || tog.mixed
            name: tog.mixed && !tog.checked ? "minus" : "checkBox"
            ink: tog.enabled ? "checkMark" : "textFaint"
            size: tog.dev(face.width * 0.7)
            x: tog.dev((face.width - size) / 2); y: x
            strokeWidth: Theme.checkWeight
        }
    }
    Surface {
        readonly property real inset: Math.max(0, (tog.height - width) / 2)
        visible: !tog.box
        width: tog.knobSize; height: width
        radius: Theme.knobRadius(Theme.toggleKnobShape, width)
        y: (tog.height - height) / 2
        x: tog.checked ? tog.width - width - inset : inset
        objectName: "toggleKnob"
        role: tog.checked ? "toggleKnobOn" : "toggleKnobOff"
        Behavior on x { NumberAnimation { duration: Theme.motionToggle } }
    }
    MouseArea {
        id: hit
        readonly property real over: tog.box ? 0 : Math.max(0, (tog.knobSize - tog.height) / 2)
        anchors.fill: parent
        anchors.topMargin: -over; anchors.bottomMargin: -over
        hoverEnabled: true; onClicked: tog.toggled(!tog.checked)
    }
}
