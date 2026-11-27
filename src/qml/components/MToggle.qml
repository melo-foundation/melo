import QtQuick
import QtQuick.Window
import ".."
import "focusring.js" as FocusRings

// The app's on/off switch. Every toggle is this one, so a theme that sizes it
// sizes them all. Theme.toggleStyle "checkbox" draws it as a box with a check.
Surface {
    id: tog

    property bool checked: false
    signal toggled(bool v)

    readonly property bool box: Theme.toggleStyle === "checkbox"
    readonly property bool hovered: hit.containsMouse
    width: box ? height : Theme.ctl(Theme.toggleWidth)
    // the track; a knob larger than it overhangs it, centred
    height: box || Theme.toggleTrackHeight <= 0 ? Theme.ctl(Theme.toggleHeight) : Theme.ctl(Theme.toggleTrackHeight)
    // no wider than the track, so an on knob stays inside it
    readonly property real knobSize: Theme.toggleKnobSize > 0 ? Math.min(Theme.ctl(Theme.toggleKnobSize), width)
                                                               : Math.max(2, Theme.ctl(Theme.toggleHeight) - Theme.ctl(2) * 2)
    // the track's corners follow the knob's: a square knob in a round track
    radius: box ? 0 : Theme.toggleKnobShape === "square" ? Theme.knobRadius("square", height)
                                                         : Theme.pill(height / 2)
    role: box ? "" : (checked ? "toggleOn" : "toggleOff")
    // its own ::edge only: the drawn palette stops these edges at the part (ThemeTree)
    readonly property string edge: box ? "" : Theme.edgeKey(role, tog)
    borderRole: edge
    borderWidth: edge.length > 0 ? 1 : 0
    // `motion.face`: the track and the box fade on a state change
    FaceFade on color {}
    // a checkbox's ring is round its box, a switch's round its track
    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null))
        FocusRings.sync(tog, () => tog.activeFocus, () => tog.box ? face.radius : tog.radius, false,
                        { w: () => tog.box ? face.width : tog.width, h: () => tog.box ? face.height : tog.height })

    // A checkbox is drawn on the device grid: at 1.9 a 13px box with a 1px
    // outline is 24.7 and 1.9 device px, and its four sides come out 2/2/2/3.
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
        role: tog.checked ? (tog.hovered ? "checkBoxOnHover" : "checkBoxOn") : (tog.hovered ? "checkBoxHover" : "checkBox")
        borderRole: "checkBoxBorder"
        FaceFade on color {}
        borderWidth: Theme.checkboxBorder > 0 ? Math.max(1, Math.round(Theme.checkboxBorder * tog.dpr)) / tog.dpr : 0
        // a second ring inside the outline, its width: classic's two-tone
        // sunken edge. Unset, there is none.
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
            visible: tog.checked
            name: "checkBox"
            ink: "checkMark"
            size: tog.dev(face.width * 0.7)
            x: tog.dev((face.width - size) / 2); y: x
            strokeWidth: Theme.checkWeight
        }
    }
    Surface {
        // the knob sits the same distance in on all four sides, so the track's
        // height is what sizes it — a taller toggle gets a bigger knob rather
        // than a 16px one rattling in it; one larger than the track meets its ends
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
