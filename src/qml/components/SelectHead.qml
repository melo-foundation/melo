import QtQuick
import ".."
import "focusring.js" as FocusRings

Item {
    id: root
    property string label
    property string ink: "text"
    property QtObject menu: null
    property bool open: menu !== null && menu.visible === true && menu.owner === root
    property real pad: Theme.inset("input", "left")
    property real fontSize: 11
    readonly property bool hovered: ma.containsMouse
    readonly property bool pressed: ma.pressed
    readonly property int shift: Theme.pressShift(ma.pressed)
    signal clicked()

    readonly property bool word: Theme.wordSelects
    implicitWidth: word ? lbl.implicitWidth + caret.implicitWidth + 4 : lbl.implicitWidth + pad + caret.implicitWidth + Theme.ctl(7) + 4
    implicitHeight: Theme.btnH

    activeFocusOnTab: true
    Keys.onPressed: (e) => {
        const alt = e.modifiers & Qt.AltModifier
        const opens = (e.key === Qt.Key_Down && alt) || (!alt && (e.key === Qt.Key_Space || e.key === Qt.Key_Return || e.key === Qt.Key_Enter))
        if (!opens || e.isAutoRepeat || e.modifiers & (Qt.ControlModifier | Qt.MetaModifier)) return
        e.accepted = true
        if (root.enabled) root.clicked()
    }
    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null)) FocusRings.sync(root, () => root.activeFocus, () => root.word ? 0 : selFace.radius)
    Surface {
        id: selFace
        objectName: "selFace"
        anchors.fill: parent
        visible: !root.word
        radius: (Theme.radii.button < 0 ? height / 2 : Theme.radii.button)
        role: Theme.faceOf("select", root.hovered, root.pressed, root.open, !root.enabled, root.activeFocus)
        borderWidth: 1
        borderRole: root.hovered && !root.open ? "borderStrong" : "border"
    }
    WordPlate { word: lbl; on: root.word && root.hovered && root.enabled }
    InkText {
        id: lbl
        objectName: "selLabel"
        readonly property real room: Math.max(0, caret.x - 4 - (root.word ? 0 : root.pad + root.shift))
        width: root.word ? Math.min(implicitWidth, room) : room
        x: root.word ? caret.x - 4 - width : root.pad + root.shift
        anchors { verticalCenter: parent.verticalCenter; verticalCenterOffset: root.word ? 0 : root.shift }
        text: root.label; ink: !root.enabled ? "controlOff" : root.word ? "link" : Theme.btnInk(root.ink, !Theme.inputSelects)
        elide: Text.ElideRight
        font { pixelSize: Theme.fs(root.fontSize); family: Theme.fontFamily }
    }
    Caret {
        id: caret
        objectName: "selCaret"
        ink: !root.enabled ? "controlOff" : root.word ? "text" : Theme.buttonInked && !Theme.inputSelects ? "textDimOnButton" : "textDim"
        fontSize: root.word ? root.fontSize : root.fontSize - 1
        anchors { right: parent.right; rightMargin: root.word ? 0 : Theme.ctl(7) - root.shift
                  verticalCenter: parent.verticalCenter; verticalCenterOffset: root.word ? 0 : root.shift }
    }
    MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; onClicked: root.clicked() }
}
