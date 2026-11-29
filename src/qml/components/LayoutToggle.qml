import QtQuick
import ".."

// Three 26x26 buttons (list / grid / compact), or their words.
Row {
    id: toggle
    spacing: cell ? -Theme.gridRule : Theme.stripGap(Theme.gap(Theme.buttonGap), "iconFace")
    // cells of a headerGrid tool row this tall, sharing their rules: square, or a word with air
    property real cellH: 0
    readonly property bool cell: cellH > 0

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
        readonly property bool framed: toggle.cell || (Theme.toolButtons === "button" && !lt.active)
        readonly property bool words: Theme.toolButtons === "text"
        readonly property real wordW: word.item ? (word.item as TextKey).implicitWidth : 0
        readonly property TextKey wordKey: word.item as TextKey
        // its face's square when it has one, so buttonGap is the whole gap; a word, its word
        // on the theme's edge columns, compact the first, grid the second, list the third; a cell
        // overlaps the next by its rule, so its width is the pitch and one rule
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
    // px from its right edge to the last word's ink (0 as glyphs)
    readonly property real inkR: lastBtn.words && lastBtn.wordKey ? (lastBtn.width - lastBtn.wordW) / 2 + lastBtn.wordKey.inkR : 0
}
