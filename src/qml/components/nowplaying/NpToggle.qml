import QtQuick
import ".."
import "../.."

Item {
    id: root
    property var np
    readonly property string themeScope: "np.tabs"
    readonly property string themeLabel: "Info · Lyrics"
    readonly property bool segmented: Theme.toggles === "segment"
    implicitWidth: row.width + (segmented ? 8 : 0)
    implicitHeight: 30

    SegmentTrack { strip: row; style: Theme.toggles }
    component Seg: SelectTab {
        property int mode: 0
        readonly property string themeScope: "np.tabs." + (mode === 1 ? "lyrics" : "info")
        readonly property string themeLabel: label + " tab"
        property bool dead: false
        style: Theme.toggles
        active: root.np && root.np.tab === mode
        hover: segMa.containsMouse; pressed: segMa.pressed
        fontSize: 11
        weight: Theme.weightMedium
        width: implicitWidth
        height: line ? root.height : root.height - 8
        anchors.verticalCenter: parent.verticalCenter
        textOpacity: dead ? 0.55 : 1
        Behavior on textOpacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
        MouseArea {
            id: segMa
            anchors.fill: parent
            hoverEnabled: true
            enabled: !parent.dead
            onClicked: root.np.tab = parent.mode
        }
    }
    Row {
        id: row
        x: root.segmented ? 4 : 0
        height: parent.height
        spacing: root.segmented ? 0 : Theme.gap(2)
        Seg { label: "Info"; mode: 0 }
        Seg {
            label: "Lyrics"
            mode: 1
            dead: root.np ? root.np.noLyrics === true : false
            loading: root.np ? root.np.loading === true : false
        }
    }
}
