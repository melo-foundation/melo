import QtQuick
import ".."
import "../.."

Column {
    id: tlr
    property var tint: ({})
    property real controlWidth: Theme.sp(190)
    property var write: (k, v) => {}
    readonly property string name: String(tint && tint.name ? tint.name : "")
    readonly property string apply: tint && tint.apply ? String(tint.apply) : "follow"
    readonly property string position: tint && tint.position ? String(tint.position) : "replace"
    width: parent ? parent.width : 300

    ARow {
        objectName: "tintApply:" + tlr.name
        label: "Apply"
        valueShown: false
        edited: tlr.apply !== "follow"
        controlWidth: tlr.controlWidth
        SegmentPick {
            key: "tintApply:" + tlr.name
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            options: [{ value: "follow", label: "Follow" }, { value: "forced", label: "Forced" }, { value: "always", label: "Always" }]
            value: tlr.apply
            onPicked: (v) => tlr.write("apply", v)
        }
    }
    ARow {
        objectName: "tintPosition:" + tlr.name
        label: "Position"
        valueShown: false
        edited: tlr.position !== "replace"
        controlWidth: tlr.controlWidth
        SegmentPick {
            key: "tintPosition:" + tlr.name
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            options: [{ value: "replace", label: "Replace" }, { value: "under", label: "Under" }, { value: "over", label: "Over" }]
            value: tlr.position
            onPicked: (v) => tlr.write("position", v)
        }
    }
}
