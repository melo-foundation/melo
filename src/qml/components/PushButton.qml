import QtQuick
import ".."
import "focusring.js" as FocusRings

Surface {
    id: root
    property string label
    property string glyph: ""
    property bool drawsGlyph: true
    property bool caret: false
    readonly property real caretRoom: caret ? caretItem.width + Theme.gap(6) : 0
    property bool round: false
    property bool accent: false
    property string intent: ""
    readonly property bool primary: accent || (intent === "pageAction" && enabled && Theme.pageActions === "primary")
    property bool active: false
    readonly property bool link: Theme.linkButtons && !round
    property string ink: link ? (!enabled ? "controlOff" : active ? "text" : "link") : primary ? "textOnPrimary" : (active ? "textOnActive" : "textOnButton")
    property bool danger: false
    property color labelColor: "transparent"
    property real fontSize: 11
    property real pad: 16
    signal clicked()

    readonly property bool hovered: root.enabled && ma.containsMouse
    readonly property bool held: root.enabled && ma.pressed && ma.containsMouse
    readonly property int shift: link ? 0 : Theme.pressShift(held)

    implicitWidth: (glyph.length ? Theme.glyph(fontSize + 1) : lbl.implicitWidth) + caretRoom + (link ? 0 : pad)
    readonly property real inkR: (width - lbl.width) / 2 + Theme.inkTrail(lbl.text, lbl.font.family, lbl.font.weight, lbl.font.pixelSize)
    implicitHeight: Theme.btnH
    radius: (Theme.radii.button < 0 ? height / 2 : Theme.radii.button)
    role: link ? "" : primary ? Theme.faceOf("primary", hovered, held, false, false, root.activeFocus)
                 : Theme.faceOf(round ? "round" : "button", hovered, held, active, !root.enabled, root.activeFocus)
    readonly property string primaryEdge: primary ? Theme.edgeKey("primaryFace", root) : ""
    borderWidth: link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
    borderRole: primary ? primaryEdge : hovered && !active ? "borderStrong" : "border"
    FaceFade on color {}
    activeFocusOnTab: true
    Keys.onPressed: (e) => {
        if (e.key !== Qt.Key_Space && e.key !== Qt.Key_Return && e.key !== Qt.Key_Enter) return
        if (e.isAutoRepeat || e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
        e.accepted = true
        if (root.enabled) root.clicked()
    }
    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null)) FocusRings.sync(root, () => root.activeFocus, () => root.radius)

    WordPlate { word: lbl; on: root.link && root.hovered && !root.active && lbl.text.length > 0 }
    InkText {
        id: lbl
        objectName: "btnLabel"
        anchors.centerIn: parent
        anchors.horizontalCenterOffset: root.shift - root.caretRoom / 2
        anchors.verticalCenterOffset: root.shift
        visible: root.glyph.length === 0
        text: root.link && root.active ? "[" + root.label + "]" : root.label
        width: Math.min(implicitWidth, Math.max(0, root.width - root.caretRoom - (root.link ? 0 : root.pad)))
        elide: Text.ElideRight
        ink: root.ink
        colorOverride: root.danger ? Theme.danger : root.labelColor
        step: Theme.typeOn ? "label@" + root.fontSize : ""; font { pixelSize: Theme.fs(root.fontSize, "label"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "label@" + root.fontSize) }
    }
    Loader {
        active: root.drawsGlyph && root.glyph.length > 0
        anchors.centerIn: parent
        anchors.horizontalCenterOffset: root.shift
        anchors.verticalCenterOffset: root.shift
        sourceComponent: Icon {
            objectName: "btnGlyph"
            name: root.glyph
            size: Theme.glyph(root.fontSize + 1)
            ink: root.ink
        }
    }
    Caret {
        id: caretItem
        visible: root.caret
        x: lbl.x + lbl.width + Theme.gap(6)
        anchors.verticalCenter: parent.verticalCenter
        anchors.verticalCenterOffset: root.shift
        ink: root.ink
        fontSize: root.fontSize - 1
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        onClicked: root.clicked()
    }
}
