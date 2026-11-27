import QtQuick
import ".."
import "../.."

// A tint's Layers view, under its stack in the tint's picker: which places take the
// stack, where it goes in each, how many places, and the words' lowest contrast.
Column {
    id: tlr
    property var tint: ({})
    property real controlWidth: Theme.sp(190)
    // the picker's edit: a row's value goes there, written on its OK
    property var write: (k, v) => {}
    readonly property string tid: String(tint && tint.id !== undefined ? tint.id : "")
    readonly property string name: String(tint && tint.name ? tint.name : "")
    readonly property string apply: tint && tint.apply ? String(tint.apply) : "follow"
    readonly property string position: tint && tint.position ? String(tint.position) : "replace"
    readonly property bool backed: typeof ThemeBackend !== "undefined"
    readonly property real contrast: tlr.backed ? (ThemeBackend.revision, tlr.tid.length ? ThemeBackend.tintContrast(tlr.tid) : 0) : 0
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
    ARow {
        objectName: "tintLayerPlaces:" + tlr.name
        label: "Places"
        value: String(tlr.tint && tlr.tint.places !== undefined ? tlr.tint.places : 0)
        controlWidth: 0
    }
    ARow {
        objectName: "tintContrast:" + tlr.name
        visible: tlr.contrast > 0
        label: "Contrast"
        value: tlr.contrast.toFixed(1) + ":1"
        controlWidth: 0
    }
}
