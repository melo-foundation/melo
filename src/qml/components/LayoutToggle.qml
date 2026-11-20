import QtQuick
import ".."

// Three 26x26 buttons (list / grid / compact).
Row {
    id: toggle
    spacing: Theme.gap(Theme.buttonGap)

    property string layout: "list"
    signal changed_(string mode)
    // the view's own name for it ("home.layout"); each button is that and its mode
    property string themeScope: ""
    readonly property string themeLabel: "Layout"

    component LtBtn: Surface {
        id: lt
        property string mode
        property string glyph
        readonly property string themeScope: toggle.themeScope.length ? toggle.themeScope + "." + mode : ""
        readonly property string themeLabel: mode.charAt(0).toUpperCase() + mode.slice(1) + " layout"
        readonly property bool active: toggle.layout === mode
        // The active button is already a face, so only the other two take a
        // frame; a frame under the active role would draw twice.
        readonly property bool framed: Theme.toolButtons === "button" && !lt.active
        // its face's square when it has one, so buttonGap is the whole gap
        width: lt.framed || lt.active ? Theme.iconBtn : Theme.ctl(26); height: width
        radius: Theme.radiusMd
        role: lt.active || lt.framed ? Theme.faceOf("icon", ma.containsMouse, ma.pressed, lt.active)
             : ma.containsMouse ? "hover" : ""
        borderWidth: lt.framed ? 1 : 0
        borderRole: ma.containsMouse && !lt.active ? "borderStrong" : "border"
        Icon {
            anchors.centerIn: parent
            anchors.horizontalCenterOffset: Theme.pressShift(ma.pressed)
            anchors.verticalCenterOffset: Theme.pressShift(ma.pressed)
            name: parent.glyph; size: Theme.glyph(14)
            ink: lt.active ? "textOnActive" : Theme.btnInk(ma.containsMouse ? "text" : "textDim", lt.framed)
        }
        MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true
                    onClicked: toggle.changed_(parent.mode) }
    }

    LtBtn { objectName: "layout-list"; mode: "list"; glyph: "layoutList" }
    LtBtn { objectName: "layout-grid"; mode: "grid"; glyph: "layoutGrid" }
    LtBtn { objectName: "layout-compact"; mode: "compact"; glyph: "layoutCompact" }
}
