import QtQuick
import QtQuick.Window
import ".."
import "focusring.js" as FocusRings

Item {
    id: root
    property string name
    property real size: Theme.glyph(14)
    property string ink: ""
    property bool push: false
    readonly property bool link: push && Theme.linkButtons
    readonly property string drawnInk: link ? (!enabled ? "controlOff" : active ? "text" : "link")
                                     : framed && !active && (face === "button" || face === "icon") ? Theme.btnInk(ink) : ink
    readonly property bool lined: {
        if (!link) return false
        const e = Theme.inkRole(Theme.scoped(drawnInk, root)).effect
        return e !== null && e !== undefined && e.kind === "underline"
    }
    readonly property bool plated: link && hovered && enabled && !active && Theme.wordInvert
    property color color: {
        if (drawnInk.length === 0) return "#aaaaaa"
        const k = Theme.scoped(drawnInk, root)
        return k === drawnInk ? Theme[drawnInk] : Theme.inkColour(k)
    }
    property real strokeWidth: 2
    property bool framed: push && !Theme.linkButtons
    property string face: "button"
    property bool hovered: false
    property bool pressed: false
    property bool active: false
    property bool focused: activeFocus
    signal activated()
    Keys.onPressed: (e) => {
        if (e.key !== Qt.Key_Space && e.key !== Qt.Key_Return && e.key !== Qt.Key_Enter) return
        if (e.isAutoRepeat || e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
        e.accepted = true
        if (root.enabled) root.activated()
    }
    property bool barCell: false
    property real frameWidth: Theme.iconBtn
    property real frameHeight: frameWidth
    property bool exactCentre: true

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
        borderRole: root.face === "title" || root.face === "close"
                    ? (root.hovered && !root.active ? "titleButtonBorderHover" : "titleButtonBorder")
                    : root.hovered && !root.active ? "borderStrong" : "border"
        FaceFade on color {}
    }
    Rectangle {
        objectName: "iconPlate"
        visible: root.plated
        readonly property real padX: 2
        width: Math.max(glyph.width, glyph.contentWidth) + 2 * padX; height: glyph.height
        x: glyph.x + (glyph.width - width) / 2; y: glyph.y
        color: root.color
    }
    Icon {
        id: glyph
        objectName: "iconGlyph"
        readonly property real dpr: root.Window.window && root.Window.window.devicePixelRatio > 0 ? root.Window.window.devicePixelRatio : 1
        anchors.centerIn: root.exactCentre ? undefined : parent
        anchors.horizontalCenterOffset: Theme.pressShift(root.pressed && !root.link)
        anchors.verticalCenterOffset: Theme.pressShift(root.pressed && !root.link)
        x: root.exactCentre ? Math.ceil((root.width - width) / 2 * dpr - 0.5) / dpr + Theme.pressShift(root.pressed && !root.link) : 0
        y: root.exactCentre ? Math.ceil((root.height - height) / 2 * dpr - 0.5) / dpr + Theme.pressShift(root.pressed && !root.link) : 0
        name: root.name; size: root.size; strokeWidth: root.strokeWidth
        ink: root.drawnInk; color: root.plated ? Theme.roleColour("window") : root.color
        underline: root.lined
    }
}
