import QtQuick
import ".."
import "../.."
import "elements.js" as E
import "pick.js" as Pick
import "outline.js" as Painted

// Over the whole window while appearance is edited: the element under the
// pointer gets an accent outline and its name, a click selects it. The
// inspector and the dialogs sit above this and are left out of the pick.
Item {
    id: ov
    objectName: "inspectOverlay"
    property Item scene: null          // what is picked from: the window's content
    property var skip: []              // items left out of the pick
    property var hover: ({ id: "", item: null })
    property Item selectedItem: null
    // outlines of every item drawing a role, while a role row is hovered
    property var reach: []
    signal picked(string id, Item item)

    function pickAt(x, y) {
        if (!scene) return { id: "window", item: null }
        const p = ov.mapToItem(scene, x, y)
        return Pick.pickAt(scene, p.x, p.y, ov.skip.concat([ov]))
    }
    // test hook: every item under the point, topmost first
    function itemsAt(x, y) {
        const p = ov.mapToItem(scene, x, y)
        return Pick.itemsAt(scene, p.x, p.y, ov.skip.concat([ov])).map(i => String(i) + " " + Pick.ownElement(i))
    }
    // what a role row means on screen: every item drawing with that role
    property string reachRole: ""
    onReachRoleChanged: ov.reach = reachRole.length && scene ? Pick.drawing(scene, reachRole, ov.skip.concat([ov]), 300)
                                                               .filter(i => { const r = ov.rectOf(i); return r.x < ov.width && r.y < ov.height && r.x + r.width > 0 && r.y + r.height > 0 })
                                                         : []
    function rectOf(item) { return Painted.rectOf(item, ov) }

    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        cursorShape: Qt.CrossCursor
        onPositionChanged: (m) => ov.hover = ov.pickAt(m.x, m.y)
        onExited: ov.hover = ({ id: "", item: null })
        onClicked: (m) => {
            const h = ov.pickAt(m.x, m.y)
            ov.selectedItem = h.item
            ov.picked(h.id, h.item)
        }
        // the wheel still scrolls what is under it
        onWheel: (w) => w.accepted = false
    }

    // re-measured every frame the outlines show: what they follow scrolls,
    // resizes and animates without telling anyone
    property int tick: 0
    FrameAnimation { running: ov.visible && (ov.hover.item !== null || ov.selectedItem !== null || ov.reach.length > 0); onTriggered: ov.tick++ }

    component Outline: Rectangle {
        property Item target: null
        property bool strong: false
        readonly property rect r: (ov.tick, target ? ov.rectOf(target) : Qt.rect(0, 0, 0, 0))
        visible: target !== null && r.width > 0
        x: r.x; y: r.y; width: r.width; height: r.height
        color: "transparent"
        border.width: 1
        border.color: Theme.accent
        opacity: strong ? 1 : 0.8
        // a second line inside, so the outline reads on a face the accent matches
        Rectangle {
            anchors.fill: parent; anchors.margins: parent.border.width
            color: "transparent"
            border.width: 1
            border.color: Theme.accent.hslLightness > 0.5 ? "#99000000" : "#99ffffff"
        }
    }
    Repeater {
        model: ov.reach
        Outline { required property var modelData; target: modelData }
    }
    Outline { id: selOutline; target: ov.selectedItem; strong: true; border.width: 2 }
    Outline { id: hovOutline; target: ov.hover.item !== ov.selectedItem ? ov.hover.item : null }

    Rectangle {
        id: badge
        objectName: "inspectBadge"
        readonly property Item at: ov.hover.item
        visible: at !== null && r.width > 0
        readonly property rect r: (ov.tick, at ? ov.rectOf(at) : Qt.rect(0, 0, 0, 0))
        x: Math.max(0, Math.min(ov.width - width, r.x))
        y: r.y >= height + 2 ? r.y - height - 2 : r.y + r.height + 2
        width: badgeText.implicitWidth + Theme.gap(12)
        height: badgeText.implicitHeight + Theme.gap(6)
        radius: Theme.radiusMd
        color: Theme.accent
        InkText {
            id: badgeText
            anchors.centerIn: parent
            text: E.labelOf(ov.hover.id)
            ink: "textOnAccent"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: Theme.weightMedium }
        }
    }
}
