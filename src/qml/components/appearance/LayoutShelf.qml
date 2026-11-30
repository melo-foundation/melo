import QtQuick
import ".."
import "../.."
import "../barkeys.js" as K

// The shelf: the elements as small chips, each drawn by the leaf the bar uses
// at chip size, its name beside it. A chip drags across windows onto the bar
// or into the Layers tree; a click on one already on the bar picks it.
Flow {
    id: shelf
    objectName: "layoutShelf"
    property var arranger: null
    spacing: Theme.gap(4)
    Repeater {
        model: shelf.arranger ? shelf.arranger.elements : []
        Item {
            id: chip
            required property var modelData
            readonly property var ar: shelf.arranger
            objectName: "chip:" + chip.modelData.label
            readonly property var at: chip.modelData.type === "panel" ? undefined : chip.ar.placedAt[chip.ar.shelfKey(chip.modelData)]
            readonly property bool placed: at !== undefined
            readonly property string pick: { const dep = chip.ar.root; return chip.placed ? K.pickAt(chip.ar.root, chip.at) : "" }
            readonly property bool picked: chip.ar.picked.length > 0 && chip.ar.picked === chip.pick
            readonly property real boxH: Theme.ctl(20)
            width: chipRow.implicitWidth + Theme.gap(12)
            height: Theme.ctl(26)
            // faint only while it is the one in flight: an element
            // may be placed as many times as it is dragged
            opacity: chip.ar.dragItem && chip.ar.dragFrom === null && chip.ar.keyOf(chip.ar.dragItem) === chip.ar.keyOf(chip.ar.defaultCell(chip.modelData)) ? 0.35 : 1
            Surface { anchors.fill: parent; radius: Theme.radii.small
                      visible: chip.picked || hover.hovered
                      role: chip.picked ? "selected" : "hover" }
            Row {
                id: chipRow
                x: Theme.gap(6)
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(5)
                // the leaf at chip size, clipped: a theme's knob or plate stays in its chip
                Item {
                    id: box
                    anchors.verticalCenter: parent.verticalCenter
                    readonly property bool customIcon: chip.modelData.type === "volume" || chip.modelData.type === "panel" || chip.modelData.type === "spacer"
                    readonly property real k: shelfCell.implicitHeight > chip.boxH ? chip.boxH / shelfCell.implicitHeight : 1
                    width: chip.modelData.type === "volume" ? Theme.sp(28)
                         : chip.modelData.type === "panel" || chip.modelData.type === "spacer" ? Theme.sp(18)
                         : Math.max(4, Math.min(shelfCell.implicitWidth * k, Theme.sp(78)))
                    height: chip.boxH
                    clip: true
                    BarLeaf {
                        id: shelfCell
                        visible: !box.customIcon
                        host: ({ doc: chip.ar.shelfCell(chip.modelData), surface: { bar: chip.ar.bar, layout: null }, ink: "", shown: true })
                        width: Math.max(8, Math.min(implicitWidth, Theme.sp(78) / box.k)); height: implicitHeight
                        anchors.centerIn: parent
                        scale: box.k
                        enabled: false
                    }
                    // volume is a bar here whatever the theme draws
                    Rectangle {
                        visible: chip.modelData.type === "volume"
                        anchors.verticalCenter: parent.verticalCenter
                        width: parent.width; height: Theme.sp(4); radius: height / 2
                        color: Theme.textDim
                        Rectangle { width: parent.width * 0.6; height: parent.height; radius: parent.radius; color: Theme.accent }
                    }
                    // Stack: a small framed box holding two nested bars
                    Rectangle {
                        visible: chip.modelData.type === "panel"
                        anchors.centerIn: parent
                        width: Theme.sp(14); height: Theme.sp(12); radius: Theme.squared ? 0 : 2
                        color: "transparent"; border.width: 1; border.color: Theme.textDim
                        Rectangle { x: 3; y: 3; width: parent.width - 6; height: 2; color: Theme.textDim }
                        Rectangle { x: 3; y: parent.height - 5; width: parent.width - 6; height: 2; color: Theme.textDim }
                    }
                    // Spacer: two end stops linked by a centre rule
                    Item {
                        visible: chip.modelData.type === "spacer"
                        anchors.centerIn: parent
                        width: Theme.sp(14); height: Theme.sp(10)
                        Rectangle { x: 0; y: 1; width: 1.5; height: parent.height - 2; color: Theme.textDim }
                        Rectangle { anchors.verticalCenter: parent.verticalCenter; x: 2; width: parent.width - 4; height: 1; color: Theme.textDim }
                        Rectangle { x: parent.width - 1.5; y: 1; width: 1.5; height: parent.height - 2; color: Theme.textDim }
                    }
                }
                InkText { anchors.verticalCenter: parent.verticalCenter
                          text: chip.modelData.label; ink: Theme.selInk("textSoft", chip.picked)
                          font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
            }
            // the drag icon, grabbed as the pointer comes over the chip and at the press; a grab takes no kept size
            HoverHandler { id: hover; onHoveredChanged: if (hovered) chip.takeIcon() }
            function takeIcon() { chip.grabToImage(r => { chip.grab = r; chip.Drag.imageSourceSize = Qt.size(-1, -1); chip.Drag.imageSource = r.url }) }
            property var grab: null
            TapHandler {
                onPressedChanged: if (pressed) chip.takeIcon()
                onTapped: if (chip.placed) chip.ar.setPick(chip.pick)
            }
            DragHandler { id: drag; target: null }
            Drag.active: drag.active
            Drag.dragType: Drag.Automatic
            Drag.supportedActions: Qt.CopyAction
            Drag.hotSpot: Qt.point(chip.width / 2, chip.height / 2)
            Drag.keys: ["application/x-melo-bar-element"]
            Drag.mimeData: ({ "application/x-melo-bar-element": JSON.stringify(chip.modelData) })
            Drag.onDragFinished: (a) => chip.ar.dndFinished(a)
        }
    }
}
