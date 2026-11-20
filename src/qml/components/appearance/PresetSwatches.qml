import QtQuick
import QtQuick.Window
import ".."
import "../.."

// A theme's presets as a row of swatches: each draws its colours, the first
// filling it and the rest along its foot; the current one ringed. The name is
// the tooltip; a swatch carries no text.
Row {
    id: ps
    property var presets: []      // [{ id, name, swatch: [hex…] }]
    property string current: ""
    signal picked(string id)
    spacing: Theme.gap(4)

    // counts for models: a new list of as many presets re-reads every swatch in place
    Repeater {
        model: ps.presets.length
        Rectangle {
            id: sw
            required property int index
            readonly property var preset: ps.presets[index] || ({})
            objectName: "swatch:" + preset.id
            readonly property bool current: ps.current === preset.id
            readonly property string tip: String(preset.name || "")
            readonly property var colours: (preset.swatch || []).slice(0, 5)
            width: Theme.ctl(32); height: Theme.ctl(24)
            radius: Theme.radiusMd + 2
            color: "transparent"
            border.width: 2
            border.color: current ? Theme.accent : swMa.containsMouse ? Theme.borderStrong : "transparent"
            Rectangle {
                id: chip
                anchors.fill: parent; anchors.margins: 3
                radius: Theme.radiusMd
                objectName: "swatchColour"
                color: sw.colours.length ? sw.colours[0] : "transparent"
                border.width: 1
                border.color: Theme.border
                // the rest, inset from the rounded corners
                Row {
                    visible: sw.colours.length > 1
                    x: 3; width: parent.width - 6
                    y: parent.height - height - 3; height: Math.round(parent.height * 0.36)
                    Repeater {
                        model: Math.max(0, sw.colours.length - 1)
                        Rectangle {
                            required property int index
                            objectName: "swatchColour"
                            width: parent.width / (sw.colours.length - 1); height: parent.height
                            color: sw.colours[index + 1]
                        }
                    }
                }
            }
            MouseArea {
                id: swMa
                anchors.fill: parent
                hoverEnabled: true
                // a press ends the tooltip
                onPressed: { tipDelay.stop(); Tip.hide(sw) }
                onClicked: ps.picked(sw.preset.id)
                onContainsMouseChanged: {
                    if (containsMouse) tipDelay.restart()
                    else { tipDelay.stop(); Tip.hide(sw) }
                }
            }
            Timer {
                id: tipDelay
                interval: 500
                onTriggered: if (swMa.containsMouse && sw.tip.length) Tip.show(sw.tip, sw, sw.Window.window)
            }
            Component.onDestruction: Tip.hide(sw)
        }
    }
}
