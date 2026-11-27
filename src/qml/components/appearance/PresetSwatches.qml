import QtQuick
import QtQuick.Window
import ".."
import "../.."

// A theme's presets as a row of swatches: each draws its colours, the first
// filling it and the rest along its foot; the current one ringed. The name is
// the tooltip; a swatch carries no text. A "+" after them, while shown, asks
// to save the colours worn as a swatch. Past `columns` cells they wrap.
Flow {
    id: ps
    property var presets: []      // [{ id, name, swatch: [hex…] }]
    property string current: ""
    property bool canAdd: false
    property string addTip: ""
    property int columns: 0       // 0: one line
    readonly property real cell: Theme.ctl(32)
    readonly property int cells: presets.length + (canAdd ? 1 : 0)
    width: Math.max(0, (columns > 0 ? Math.min(cells, columns) : cells) * (cell + spacing) - spacing)
    signal picked(string id)
    signal addRequested()
    // a right click on a swatch, at `point` in `from`
    signal menuRequested(string id, Item from, point point)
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
            width: ps.cell; height: Theme.ctl(24)
            radius: Theme.radii.medium + 2
            color: "transparent"
            border.width: 2
            border.color: current ? Theme.accent : swMa.containsMouse ? Theme.borderStrong : "transparent"
            Rectangle {
                id: chip
                anchors.fill: parent; anchors.margins: 3
                radius: Theme.radii.medium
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
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                // a press ends the tooltip
                onPressed: { tipDelay.stop(); Tip.hide(sw) }
                onClicked: (m) => {
                    if (m.button === Qt.RightButton) ps.menuRequested(sw.preset.id, sw, Qt.point(m.x, m.y))
                    else ps.picked(sw.preset.id)
                }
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
    Item {
        id: add
        objectName: "addSwatch"
        visible: ps.canAdd
        width: ps.cell; height: Theme.ctl(24)
        Surface {
            anchors.fill: parent; anchors.margins: 3
            radius: Theme.radii.medium
            role: Theme.faceOf("button", addMa.containsMouse, addMa.pressed)
            borderWidth: 1
            borderRole: addMa.containsMouse ? "borderStrong" : "border"
            Icon { anchors.centerIn: parent; name: "plus"; size: Theme.glyph(11)
                   anchors.horizontalCenterOffset: Theme.pressShift(addMa.pressed)
                   anchors.verticalCenterOffset: Theme.pressShift(addMa.pressed)
                   ink: Theme.btnInk("textDim") }
        }
        MouseArea {
            id: addMa
            anchors.fill: parent
            hoverEnabled: true
            onPressed: { addTipDelay.stop(); Tip.hide(add) }
            onClicked: ps.addRequested()
            onContainsMouseChanged: {
                if (containsMouse) addTipDelay.restart()
                else { addTipDelay.stop(); Tip.hide(add) }
            }
        }
        Timer {
            id: addTipDelay
            interval: 500
            onTriggered: if (addMa.containsMouse && ps.addTip.length) Tip.show(ps.addTip, add, add.Window.window)
        }
        Component.onDestruction: Tip.hide(add)
    }
}
