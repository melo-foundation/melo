import QtQuick
import ".."
import "../.."

Item {
    id: root
    property var options: []
    property string value
    property string key: "segment"
    signal picked(string value)
    readonly property bool segmented: Theme.toggles === "segment"
    readonly property real pad: segmented ? Theme.tabTrackPad : 0
    implicitWidth: row.width + pad * 2
    readonly property string restEdge: Theme.edgeKey("tabFace", root)
    readonly property bool cells: Theme.headerGrid && Theme.toggles === "button"
                                  && (restEdge.length === 0 || Theme.roleColour(restEdge).a > 0)
    readonly property real rowH: cells ? Theme.btnH : Theme.sp(24)
    implicitHeight: rowH + pad * 2
    width: implicitWidth; height: implicitHeight

    SegmentTrack { strip: row; style: Theme.toggles }
    Row {
        id: row
        x: root.pad; y: root.pad
        height: root.rowH
        spacing: root.segmented ? 0 : root.cells ? -Theme.gridRule : Theme.gap(2)
        activeFocusOnTab: true
        onActiveFocusChanged: if (activeFocus) {
            const i = root.options.findIndex((o) => String(o.value) === root.value)
            const to = segments.itemAt(Math.max(0, i))
            if (to) to.forceActiveFocus(Qt.TabFocusReason)
        }
        Repeater {
            id: segments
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
                height: line || root.cells ? row.height : row.height - 4
                anchors.verticalCenter: parent ? parent.verticalCenter : undefined
                MouseArea {
                    id: segMa
                    anchors.fill: parent
                    hoverEnabled: true
                    onClicked: root.picked(seg.optionValue)
                }
                Keys.onPressed: (e) => {
                    if (e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
                    if (e.key === Qt.Key_Space || e.key === Qt.Key_Return || e.key === Qt.Key_Enter) {
                        e.accepted = true; root.picked(seg.optionValue)
                    } else if (e.key === Qt.Key_Left || e.key === Qt.Key_Right) {
                        e.accepted = true
                        const next = segments.itemAt(index + (e.key === Qt.Key_Right ? 1 : -1))
                        if (!next) return
                        root.picked(next.optionValue)
                        next.forceActiveFocus(Qt.TabFocusReason)
                    }
                }
            }
        }
    }
}
