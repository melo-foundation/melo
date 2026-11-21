import QtQuick
import ".."
import "../.."

// An arranger knob of a look or an ink: its key, Own or the none label; the head opens the colour picker
ARow {
    id: kl
    property var arranger: null
    property string key
    property bool inks: false
    property string none: "None"
    readonly property var current: arranger && arranger.pickedItem ? arranger.pickedItem[key] : undefined
    readonly property bool unset: !!arranger && arranger.lookLabel(current) === "None"
    value: ""
    valueShown: false
    controlWidth: lkRow.implicitWidth
    Row {
        id: lkRow
        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
        spacing: Theme.gap(2)
        SelectHead {
            id: lkHead
            objectName: kl.key + "Knob"
            anchors.verticalCenter: parent.verticalCenter
            width: Theme.sp(110); height: Theme.sp(24)
            label: kl.unset || !kl.arranger ? kl.none : kl.arranger.lookLabel(kl.current)
            onClicked: kl.arranger.openLook(kl.key, lkHead, kl.inks)
        }
        SelectTab {
            anchors.verticalCenter: parent.verticalCenter
            style: Theme.chips
            label: kl.none
            active: kl.unset
            hover: noMa.containsMouse; pressed: noMa.pressed
            fontSize: 11
            width: implicitWidth; height: Theme.ctl(22)
            MouseArea { id: noMa; anchors.fill: parent; hoverEnabled: true; onClicked: kl.arranger.setKnob(kl.key, undefined) }
        }
    }
}
