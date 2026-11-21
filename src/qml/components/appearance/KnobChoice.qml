import QtQuick
import ".."
import "../.."

// An arranger knob of chips, one active; each chip is named `tag:<its label>` ("dir:Down")
ARow {
    id: kc
    property var arranger: null
    property string key
    property string tag: key
    property var options: []
    property var current
    property var map: (v) => v
    property var write: (k, v) => kc.arranger.setKnob(k, v)
    value: ""
    valueShown: false
    controlWidth: chips.implicitWidth
    Row {
        id: chips
        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
        spacing: Theme.gap(2)
        Repeater {
            model: kc.options
            SelectTab {
                required property var modelData
                objectName: kc.tag + ":" + modelData.l
                style: Theme.chips
                label: modelData.l
                active: kc.current === modelData.v
                hover: cMa.containsMouse; pressed: cMa.pressed
                fontSize: 11
                width: implicitWidth; height: Theme.ctl(22)
                MouseArea { id: cMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: kc.write(kc.key, kc.map(parent.modelData.v)) }
            }
        }
    }
}
