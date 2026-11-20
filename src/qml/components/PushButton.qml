import QtQuick
import ".."

// A push button: a word on a framed face, or on the primary face when it is the one a
// dialog wants pressed. Sites give the word and the click; height, faces and press
// live here. Disabled, the faces do not light up under the pointer either, since
// that would promise a press that will not happen.
Surface {
    id: root
    property string label
    property bool round: false         // an icon in a disc: the round faces
    property bool accent: false        // the primary one: the primary faces
    property bool active: false        // this one is ON
    property string ink: accent ? "textOnPrimary" : (active ? "textOnActive" : "textOnButton")
    // Delete, reset: the label in the danger colour. `danger` is a colour
    // role, not an ink, so it binds the label's color.
    property bool danger: false
    // a site that must pick the words' colour itself (ErrorPanel's main button)
    property color labelColor: "transparent"
    property real fontSize: 11
    property real pad: 16              // the word's air, both sides together
    signal clicked()

    readonly property bool hovered: root.enabled && ma.containsMouse
    readonly property bool held: root.enabled && ma.pressed
    readonly property int shift: Theme.pressShift(held)

    implicitWidth: lbl.implicitWidth + pad
    implicitHeight: Theme.btnH
    radius: Theme.radiusMd
    role: accent ? Theme.faceOf("primary", hovered, held)
                 : Theme.faceOf(round ? "round" : "button", hovered, held, active, !root.enabled, root.activeFocus)
    // the accent IS the edge; a framed one takes the border that reacts —
    // and one that is already on does not react at all
    borderWidth: accent ? 0 : 1
    borderRole: hovered && !active ? "borderStrong" : "border"

    InkText {
        id: lbl
        objectName: "btnLabel"
        anchors.centerIn: parent
        anchors.horizontalCenterOffset: root.shift
        anchors.verticalCenterOffset: root.shift
        // a link word that is on reads as a choice: in brackets
        text: root.link && root.active ? "[" + root.label + "]" : root.label
        // never wider than the button: a long word ends in an ellipsis
        width: Math.min(implicitWidth, Math.max(0, root.width - (root.link ? 0 : root.pad)))
        elide: Text.ElideRight
        ink: root.ink
        font { pixelSize: Theme.fs(root.fontSize); family: Theme.fontFamily }
        Binding { target: lbl; property: "color"; value: Theme.danger; when: root.danger }
        Binding { target: lbl; property: "color"; value: root.labelColor; when: root.labelColor.a > 0 && !root.danger }
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        onClicked: root.clicked()
    }
}
