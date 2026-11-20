import QtQuick
import ".."
import "../.."

// Light · Dark · Auto, in the style the theme gives toggles. Reports a pick;
// the owner saves it and sets `value`.
Item {
    id: root
    property string value: "auto"
    signal picked(string mode)
    readonly property bool segmented: Theme.toggles === "segment"
    readonly property real pad: segmented ? Theme.tabTrackPad : 0
    implicitWidth: row.width + pad * 2
    implicitHeight: Theme.sp(24) + pad * 2
    width: implicitWidth; height: implicitHeight

    SegmentTrack { strip: row; style: Theme.toggles }
    component Seg: SelectTab {
        id: seg
        property string mode
        objectName: "mode:" + mode
        style: Theme.toggles
        active: root.value === mode
        hover: segMa.containsMouse; pressed: segMa.pressed
        fontSize: 11
        weight: Theme.weightMedium
        width: implicitWidth
        height: line ? row.height : row.height - 4
        anchors.verticalCenter: parent.verticalCenter
        MouseArea {
            id: segMa
            anchors.fill: parent
            hoverEnabled: true
            onClicked: root.picked(seg.mode)
        }
    }
    Row {
        id: row
        x: root.pad; y: root.pad
        height: Theme.sp(24)
        spacing: root.segmented ? 0 : Theme.gap(2)
        Seg { mode: "light"; label: "Light" }
        Seg { mode: "dark"; label: "Dark" }
        Seg { mode: "auto"; label: "Auto" }
    }
}
