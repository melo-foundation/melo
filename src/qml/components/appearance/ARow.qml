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
    property string hint
    property string valueInk: "textDim"
    // off where the control shows the value itself
    property bool valueShown: true
    // the control's width on the right; the value takes what is left
    property real controlWidth: Theme.sp(96)
    // reach: hovering the row names it to whoever outlines its role
    property string reachRole: ""
    // a Find choice's row, marked a moment
    property bool flashed: false
    signal resetRequested(Item from)
    default property alias control: slot.data
    // over the row's controls too: a handler on the row, which the controls' own hover cannot take
    readonly property bool hovered: rowHover.hovered
    // the label cut short: tst_editappearance fails on any
    readonly property bool labelElided: lab.truncated
    HoverHandler { id: rowHover }

    width: parent ? parent.width : 300
    height: Math.max(Theme.sp(30), slot.childrenRect.height + Theme.gap(6))
            + (errText.visible ? errText.implicitHeight + Theme.gap(2) : 0)
            + (hintText.visible ? hintText.implicitHeight + Theme.gap(2) : 0)

    // a settings row's face while the palette sets one: `card` gives its margins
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
        // a setting row's label: the theme's settingsLabel step where it sets one
        step: Theme.stepSet("settingsLabel") ? "settingsLabel@12" : ""
        font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(12, "settingsLabel") : Theme.fs(12); family: Theme.fontFamily
               weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@12") : Font.Normal }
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
    InkText {
        id: hintText
        objectName: "rowHint"
        visible: row.error.length === 0 && row.hint.length > 0
        x: Theme.gap(10)
        y: Theme.sp(30)
        width: row.width - x - Theme.gap(6)
        text: row.hint
        ink: "textDim"
        wrapMode: Text.Wrap
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
    }
}
