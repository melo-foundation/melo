import QtQuick
import ".."
import "../.."

// An inspector row: label · current value · its control. An edited row
// carries a dot before its label; right-click asks for the theme's value.
Item {
    id: row
    property string label
    property string value
    property bool edited: false
    property string error
    property string valueInk: "textDim"
    // off where the control shows the value itself
    property bool valueShown: true
    // the control's width on the right; the value takes what is left
    property real controlWidth: Theme.sp(96)
    // reach: hovering the row names it to whoever outlines its role
    property string reachRole: ""
    signal resetRequested(Item from)
    default property alias control: slot.data
    readonly property bool hovered: ma.containsMouse

    width: parent ? parent.width : 300
    height: Math.max(Theme.sp(30), slot.childrenRect.height + Theme.gap(6))
            + (errText.visible ? errText.implicitHeight + Theme.gap(2) : 0)

    Surface {
        anchors.fill: parent
        radius: Theme.radiusMd
        role: ma.containsMouse ? "hover" : ""
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.RightButton
        onClicked: row.resetRequested(row)
    }
    Rectangle {
        visible: row.edited
        objectName: "editedDot"
        width: 4; height: 4; radius: 2
        color: Theme.accent
        x: Theme.gap(3)
        y: Theme.sp(15) - 2
    }
    InkText {
        id: lab
        x: Theme.gap(10)
        y: Theme.sp(15) - height / 2
        width: Math.max(0, valueText.x - x - Theme.gap(6))
        text: row.label
        ink: "text"
        elide: Text.ElideRight
        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
    }
    InkText {
        id: valueText
        anchors.right: slot.left
        anchors.rightMargin: Theme.gap(8)
        y: Theme.sp(15) - height / 2
        width: Math.min(implicitWidth, row.width * 0.38)
        horizontalAlignment: Text.AlignRight
        text: row.valueShown ? row.value : ""
        ink: row.valueInk
        elide: Text.ElideRight
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: { "tnum": 1 } }
    }
    Item {
        id: slot
        anchors.right: parent.right
        anchors.rightMargin: Theme.gap(6)
        y: Theme.sp(15) - Theme.sp(12)
        width: row.controlWidth
        height: Theme.sp(24)
    }
    InkText {
        id: errText
        visible: row.error.length > 0
        x: Theme.gap(10)
        y: Theme.sp(30)
        width: row.width - x - Theme.gap(6)
        text: row.error
        ink: "danger"
        wrapMode: Text.Wrap
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
    }
}
