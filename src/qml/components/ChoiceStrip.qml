import QtQuick
import ".."

Item {
    id: root
    property var model: []
    property string value
    property string prefix
    property bool fill: false
    property real fontSize: 11
    property real rowHeight: Theme.ctl(20)
    property string themeScope: ""
    property string themeLabel: ""
    signal picked(string choice, int index)
    readonly property bool segmented: Theme.toggles === "segment"
    readonly property real pad: segmented ? Theme.tabTrackPad : 0
    implicitWidth: row.width + pad * 2
    implicitHeight: rowHeight + pad * 2
    height: implicitHeight

    SegmentTrack { strip: row; style: Theme.toggles }
    Row {
        id: row
        x: root.pad; y: root.pad
        height: root.rowHeight
        spacing: root.segmented ? 0 : Theme.headerGrid && Theme.toggles === "button" ? -Theme.gridRule : Theme.gap(2)
        Repeater {
            id: tabs
            model: root.model
            SelectTab {
                id: tab
                required property string modelData
                required property int index
                objectName: root.prefix + modelData
                label: modelData
                style: Theme.toggles
                active: root.value === modelData
                hover: ma.containsMouse; pressed: ma.pressed
                fontSize: root.fontSize
                weight: Theme.weightMedium
                width: root.fill && tabs.count > 0
                       ? (root.width - root.pad * 2 - row.spacing * (tabs.count - 1)) / tabs.count : implicitWidth
                height: line ? row.height : row.height - 4
                anchors.verticalCenter: parent.verticalCenter
                MouseArea {
                    id: ma
                    anchors.fill: parent
                    hoverEnabled: true
                    onClicked: root.picked(tab.modelData, tab.index)
                }
            }
        }
    }
}
