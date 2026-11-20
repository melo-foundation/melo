import QtQuick
import ".."
import "../.."

// One segment per option, in the style the theme gives toggles; `value`'s is
// active. Reports a pick; the owner saves it and sets `value`.
Item {
    id: root
    property var options: []      // [{ value, label }]
    property string value
    // a segment's objectName is key + ":" + its value
    property string key: "segment"
    signal picked(string value)
    readonly property bool segmented: Theme.toggles === "segment"
    readonly property real pad: segmented ? Theme.tabTrackPad : 0
    implicitWidth: row.width + pad * 2
    implicitHeight: Theme.sp(24) + pad * 2
    width: implicitWidth; height: implicitHeight

    SegmentTrack { strip: row; style: Theme.toggles }
    Row {
        id: row
        x: root.pad; y: root.pad
        height: Theme.sp(24)
        spacing: root.segmented ? 0 : Theme.gap(2)
        // counts for models: a new list of as many options re-reads every segment in place
        Repeater {
            model: root.options.length
            SelectTab {
                id: seg
                required property int index
                readonly property var option: root.options[index] || ({})
                readonly property string optionValue: String(option.value)
                objectName: root.key + ":" + optionValue
                label: String(option.label || "")
                style: Theme.toggles
                active: root.value === optionValue
                hover: segMa.containsMouse; pressed: segMa.pressed
                fontSize: 11
                weight: Theme.weightMedium
                width: implicitWidth
                height: line ? row.height : row.height - 4
                anchors.verticalCenter: parent ? parent.verticalCenter : undefined
                MouseArea {
                    id: segMa
                    anchors.fill: parent
                    hoverEnabled: true
                    onClicked: root.picked(seg.optionValue)
                }
            }
        }
    }
}
