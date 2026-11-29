import QtQuick
import ".."
import "focusring.js" as FocusRings

// A dropdown's head: the button that shows what is chosen and opens the
// list. It takes the button height, faces and press, or the input's face when
// the theme draws its selects as fields. The caller owns the list: settings,
// the bar editor and the EQ each open their own menu on the click.
Item {
    id: root
    property string label
    property string ink: "text"
    // Open while `menu` shows for this head; drives the active face.
    // DropMenu is a Window, not an Item. Both window and in-scene menus
    // expose visible/owner; constraining this to Item loses the open state.
    property QtObject menu: null
    property bool open: menu !== null && menu.visible === true && menu.owner === root
    property real pad: Theme.inset("input", "left")   // the label's left inset
    readonly property bool hovered: ma.containsMouse
    readonly property bool pressed: ma.pressed
    readonly property int shift: Theme.pressShift(ma.pressed)
    signal clicked()

    // a link word and its ▾, no box (Theme.selects "word")
    readonly property bool word: Theme.wordSelects
    implicitWidth: word ? lbl.implicitWidth + caret.implicitWidth + 4 : lbl.implicitWidth + pad + 18
    implicitHeight: Theme.btnH

    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null)) FocusRings.sync(selFace, () => root.activeFocus, () => selFace.radius)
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
        // placed by x and width, not side anchors: anchors write the width and it would outlive a
        // switch to the word look, running the word over what sits before the head
        readonly property real room: Math.max(0, caret.x - 4 - (root.word ? 0 : root.pad + root.shift))
        width: root.word ? Math.min(implicitWidth, room) : room
        x: root.word ? caret.x - 4 - width : root.pad + root.shift
        anchors { verticalCenter: parent.verticalCenter; verticalCenterOffset: root.word ? 0 : root.shift }
        // disabled drops to the theme's off-control ink, not item opacity
        text: root.label; ink: !root.enabled ? "controlOff" : root.word ? "link" : Theme.btnInk(root.ink, !Theme.inputSelects)
        elide: Text.ElideRight
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
    }
    InkText {
        id: caret
        anchors { right: parent.right; rightMargin: root.word ? 0 : 6 - root.shift
                  verticalCenter: parent.verticalCenter; verticalCenterOffset: root.word ? 0 : root.shift }
        text: Theme.mark("caret"); ink: !root.enabled ? "controlOff" : root.word ? "text" : Theme.buttonInked && !Theme.inputSelects ? "textDimOnButton" : "textFaint"; font { pixelSize: Theme.fs(9) }
    }
    MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; onClicked: root.clicked() }
}
