import QtQuick
import ".."

Row {
    id: toggle
    spacing: cell ? -Theme.gridRule : Theme.stripGap(Theme.gap(Theme.buttonGap), "iconFace")
    property real cellH: 0
    readonly property bool cell: cellH > 0

    property string layout: "list"
    signal changed_(string mode)
    property string themeScope: ""
    readonly property string themeLabel: "Layout"

    component LtBtn: Surface {
        id: lt
        property string mode
        property string glyph
        readonly property string themeScope: toggle.themeScope.length ? toggle.themeScope + "." + mode : ""
        readonly property string themeLabel: mode.charAt(0).toUpperCase() + mode.slice(1) + " layout"
        readonly property bool active: toggle.layout === mode
        readonly property bool framed: toggle.cell || (Theme.toolButtons === "button" && !lt.active)
        readonly property bool words: Theme.toolButtons === "text"
        readonly property real wordW: word.item ? (word.item as TextKey).implicitWidth : 0
        readonly property TextKey wordKey: word.item as TextKey
        readonly property real edgeW: toggle.cell ? Theme.edgeColumn(mode === "compact" ? 0 : mode === "grid" ? 1 : 2) : 0
        width: toggle.cell ? (edgeW > 0 ? edgeW + Theme.gridRule : lt.words ? wordW + 2 * Theme.ctl(9) + 2 * Theme.gridRule : toggle.cellH)
             : lt.words ? wordW : lt.framed || lt.active ? Theme.iconBtn : Theme.ctl(26)
        height: toggle.cell ? toggle.cellH : lt.words ? Theme.wordRow(Theme.ctl(26)) : width
        radius: (Theme.radii.iconButton < 0 ? height / 2 : Theme.radii.iconButton)
        role: lt.words && !toggle.cell ? ""
             : lt.active || lt.framed ? Theme.faceOf("icon", ma.containsMouse, (ma.pressed && ma.containsMouse), lt.active)
             : ma.containsMouse ? "hover" : ""
        borderWidth: toggle.cell ? Theme.gridRule : lt.framed ? 1 : 0
        borderRole: ma.containsMouse && !lt.active ? "borderStrong" : "border"
        Icon {
            visible: !lt.words
            anchors.centerIn: parent
            anchors.horizontalCenterOffset: Theme.pressShift((ma.pressed && ma.containsMouse))
            anchors.verticalCenterOffset: Theme.pressShift((ma.pressed && ma.containsMouse))
            name: parent.glyph; size: Theme.glyph(14)
            ink: lt.active ? "textOnActive" : Theme.btnInk(ma.containsMouse ? "text" : "textDim", lt.framed)
        }
        Loader {
            id: word
            active: lt.words
            anchors.centerIn: parent
            sourceComponent: TextKey {
                word: lt.mode === "list" ? qsTr("list") : lt.mode === "grid" ? qsTr("grid") : qsTr("compact")
                ink: lt.active ? (toggle.cell ? "textOnActive" : "highlight") : ma.containsMouse ? "textSoft" : "textDim"
                active: lt.active
                bracket: Theme.toggles === "bracket"
                hovered: ma.containsMouse
                pressed: (ma.pressed && ma.containsMouse)
            }
        }
        MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true
                    onClicked: toggle.changed_(parent.mode) }
    }

    LtBtn { objectName: "layout-list"; mode: "list"; glyph: "layoutList" }
    LtBtn { objectName: "layout-grid"; mode: "grid"; glyph: "layoutGrid" }
    LtBtn { id: lastBtn; objectName: "layout-compact"; mode: "compact"; glyph: "layoutCompact" }
    readonly property real inkR: lastBtn.words && lastBtn.wordKey ? (lastBtn.width - lastBtn.wordW) / 2 + lastBtn.wordKey.inkR : 0
}
