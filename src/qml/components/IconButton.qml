import QtQuick
import QtQuick.Window
import ".."
import "focusring.js" as FocusRings

// An icon, bare or on a button face, per Theme.titleButtons / toolButtons /
// transportButtons. Bare, the item is the icon's size; framed, it grows to the
// face with the icon centred, so every site anchors it at a centre.
Item {
    id: root
    property string name
    property real size: Theme.glyph(14)    // the icon's, not the face's
    property string ink: ""
    // on a button face the words' inks are the button's
    readonly property string drawnInk: framed && !active && (face === "button" || face === "icon") ? Theme.btnInk(ink) : ink
    // the ink as its innermost scope has it, as Icon reads it
    property color color: {
        if (drawnInk.length === 0) return "#aaaaaa"
        const k = Theme.scoped(drawnInk, root)
        return k === drawnInk ? Theme[drawnInk] : Theme.inkColour(k)
    }
    property real strokeWidth: 2
    property bool framed: false
    property string face: "button"   // the face's kind for Theme.faceOf: close and icon toggles have their own
    property bool hovered: false
    // held: the face is `buttonPress` and, when the theme sinks, the glyph
    // moves with it — the caller hands its MouseArea's `pressed` in
    property bool pressed: false
    // ON: the pinned pin, the open queue. Framed, the face is buttonActive
    // and the caller inks the glyph textOnActive; bare, there is no face to
    // be active and the glyph alone says it, in the highlight ink.
    property bool active: false
    // keyboard focus on the control this face belongs to
    property bool focused: false
    // a cell of a ruled bar: under headerGrid the bar's rules are its edge, so the face draws none
    property bool barCell: false
    // the face: a square control, unless the site has less room (the title
    // bar is 24 high) or sizes its buttons itself (the transport)
    property real frameWidth: Theme.iconBtn
    property real frameHeight: frameWidth
    // the glyph centred on the device pixel grid, not the logical one: an odd glyph
    // in an even face otherwise lands a device pixel up and left at scale 2
    property bool exactCentre: true

    // framed, the ring is round the face; bare, a circle the cell's size
    onFocusedChanged: if (focused && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null))
        FocusRings.sync(root, () => root.focused, () => root.framed ? iconFace.radius : Math.min(root.frameWidth, root.frameHeight) / 2, false,
                        { w: () => root.framed ? root.width : root.frameWidth, h: () => root.framed ? root.height : root.frameHeight })
    implicitWidth: framed ? frameWidth : size
    implicitHeight: framed ? frameHeight : size

    Surface {
        id: iconFace
        objectName: "iconFace"
        anchors.fill: parent
        visible: root.framed
        radius: (Theme.radii.iconButton < 0 ? height / 2 : Theme.radii.iconButton)
        role: Theme.faceOf(root.face, root.hovered, root.pressed, root.active, !root.enabled, root.focused)
        borderWidth: root.barCell && Theme.headerGrid ? 0 : 1
        // the title bar's buttons have edges of their own, which follow the
        // border until a theme sets them
        borderRole: root.face === "title" || root.face === "close"
                    ? (root.hovered && !root.active ? "titleButtonBorderHover" : "titleButtonBorder")
                    : root.hovered && !root.active ? "borderStrong" : "border"
        // `motion.face`: the face fades on a state change
        FaceFade on color {}
    }
    Icon {
        objectName: "iconGlyph"
        readonly property real dpr: root.Window.window ? root.Window.window.devicePixelRatio : 1
        anchors.centerIn: root.exactCentre ? undefined : parent
        anchors.horizontalCenterOffset: Theme.pressShift(root.pressed)
        anchors.verticalCenterOffset: Theme.pressShift(root.pressed)
        // halves round down, as anchors do, so scale 1 lands where anchors put it
        x: root.exactCentre ? Math.ceil((root.width - width) / 2 * dpr - 0.5) / dpr + Theme.pressShift(root.pressed) : 0
        y: root.exactCentre ? Math.ceil((root.height - height) / 2 * dpr - 0.5) / dpr + Theme.pressShift(root.pressed) : 0
        name: root.name; size: root.size; strokeWidth: root.strokeWidth
        ink: root.drawnInk; color: root.color
    }
}
