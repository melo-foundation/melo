import QtQuick
import ".."
import "../.."

Item {
    id: row
    property string label
    property string value
    property bool edited: false
    property string error
    property string hint
    property string valueInk: "textDim"
    property bool valueShown: true
    property real controlWidth: Theme.sp(96)
    property string reachRole: ""
    property bool flashed: false
    signal resetRequested(Item from)
    default property alias control: slot.data
    readonly property bool hovered: rowHover.hovered
    readonly property bool labelElided: lab.truncated
    readonly property bool valueElided: valueText.truncated
    HoverHandler { id: rowHover }

    width: parent ? parent.width : 300
    readonly property real valueWanted: valueShown && value.length > 0 ? Math.ceil(valueText.implicitWidth) + Theme.gap(8) : 0
    readonly property bool stacked: lab.x + Math.ceil(lab.implicitWidth) + Theme.gap(14) + valueWanted + controlWidth + Theme.gap(6) > width
    readonly property real lineH: Theme.sp(30)
    height: (stacked ? lineH + slot.childrenRect.height + Theme.gap(6) : Math.max(lineH, slot.childrenRect.height + Theme.gap(6)))
            + (errText.visible ? errText.implicitHeight + Theme.gap(2) : 0)
            + (hintText.visible ? hintText.implicitHeight + Theme.gap(2) : 0)

    property var card: null
    readonly property bool carded: card !== null && Theme.settingsRowFace

    Surface {
        id: face
        objectName: "aRowFace"
        anchors.fill: parent
        anchors.leftMargin: row.carded ? row.card.left : 0; anchors.rightMargin: row.carded ? row.card.right : 0
        anchors.topMargin: row.carded ? row.card.top : 0; anchors.bottomMargin: row.carded ? row.card.bottom : 0
        radius: !row.carded ? Theme.radii.medium : Theme.radii.settingsRow < 0 ? height / 2 : Theme.radii.settingsRow
        role: rowHover.hovered || row.flashed ? "hover" : row.carded ? "settingsRow" : ""
        borderRole: row.carded && Theme.settingsRowEdge ? Theme.edgeKey("settingsRow", face) : ""
        borderWidth: borderRole.length > 0 ? 1 : 0
    }
    MouseArea {
        id: ma
        anchors.fill: parent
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
        step: Theme.stepSet("settingsLabel") ? "settingsLabel@12" : ""
        font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(12, "settingsLabel") : Theme.fs(12); family: Theme.fontFamily
               weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@12") : Font.Normal }
    }
    InkText {
        id: valueText
        anchors.right: row.stacked ? row.right : slot.left
        anchors.rightMargin: row.stacked ? Theme.gap(6) : Theme.gap(8)
        y: Theme.sp(15) - height / 2
        width: Math.max(0, Math.min(implicitWidth,
                                    (row.stacked ? row.width - Theme.gap(6) : slot.x - Theme.gap(8)) - Theme.gap(6) - lab.x - Math.ceil(lab.implicitWidth)))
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
        y: row.stacked ? row.lineH - Theme.gap(3) : Theme.sp(15) - Theme.sp(12)
        width: row.controlWidth
        height: Theme.sp(24)
    }
    InkText {
        id: errText
        visible: row.error.length > 0
        x: Theme.gap(10)
        y: row.stacked ? slot.y + slot.childrenRect.height + Theme.gap(3) : Theme.sp(30)
        width: row.width - x - Theme.gap(6)
        text: row.error
        ink: "danger"
        wrapMode: Text.Wrap
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
    }
    InkText {
        id: hintText
        objectName: "rowHint"
        visible: row.error.length === 0 && row.hint.length > 0
        x: Theme.gap(10)
        y: row.stacked ? slot.y + slot.childrenRect.height + Theme.gap(3) : Theme.sp(30)
        width: row.width - x - Theme.gap(6)
        text: row.hint
        ink: "textDim"
        wrapMode: Text.Wrap
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
    }
}
