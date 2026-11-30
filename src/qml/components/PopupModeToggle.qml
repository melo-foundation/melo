import QtQuick
import "."
import ".."

// Two options, Visualizer | Video unless named, in the style the theme gives
// toggles. Reports a pick; the owner saves it and sets `video` (the right one).
Item {
    id: root
    property bool video: false
    property string leftLabel: "Visualizer"
    property string rightLabel: "Video"
    signal picked(bool video)
    readonly property string themeScope: "media.mode"
    readonly property string themeLabel: leftLabel + " · " + rightLabel
    readonly property bool segmented: Theme.toggles === "segment"
    readonly property bool plated: Theme.npPlates && !segmented && !segVis.ringed
    // the segment track or solid plate draws this far around the strip
    readonly property real padX: segmented ? Theme.tabTrackPad : plated ? Theme.npPlatePad : 0
    readonly property real padY: segmented ? Theme.tabTrackPad : plated ? Theme.npPlatePad / 2 : 0
    implicitWidth: row.width + padX * 2
    implicitHeight: 30 + padY * 2

    Surface {
        objectName: "modeTogglePlate"
        readonly property string themeScope: "media.modePlate"
        readonly property string themeLabel: "Mode toggle plate"
        anchors.fill: parent
        visible: root.plated
        role: "window"
    }
    SegmentTrack { strip: row; style: Theme.toggles }
    component Seg: SelectTab {
        property bool isVideo: false
        readonly property string themeScope: root.themeScope + (isVideo ? ".video" : ".visualizer")
        style: Theme.toggles
        active: root.video === isVideo
        hover: segMa.containsMouse; pressed: segMa.pressed
        fontSize: 11
        weight: Theme.weightMedium
        width: implicitWidth
        height: line ? row.height : row.height - 8
        anchors.verticalCenter: parent.verticalCenter
        MouseArea {
            id: segMa
            anchors.fill: parent
            hoverEnabled: true
            onClicked: root.picked(parent.isVideo)
        }
    }
    Row {
        id: row
        x: root.padX
        y: root.padY
        height: 30
        spacing: root.segmented ? 0 : Theme.gap(2)
        Seg { id: segVis; objectName: "seg:visualizer"; label: root.leftLabel; isVideo: false }
        Seg { objectName: "seg:video"; label: root.rightLabel; isVideo: true }
    }
}
