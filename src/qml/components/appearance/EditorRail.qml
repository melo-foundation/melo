import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "editorwin.js" as W

// The editor's panels, one icon each, top to bottom; the name shows as a tooltip.
Column {
    id: rail
    property string open: "look"
    property bool pinned: false
    property bool layersEnabled: true
    signal chosen(string id)
    // a drag held over an icon opens its panel (macOS spring-loading)
    signal sprung(string id)
    property string springing: ""
    function springOver(id) {
        if (id === rail.springing) return
        rail.springing = id
        if (id.length) spring.restart(); else spring.stop()
    }
    // the icon under a point in the rail's space, "" none
    function idAt(x, y) {
        for (let i = 0; i < rail.children.length; ++i) {
            const b = rail.children[i]
            if (b.panel !== undefined && b.enabled && x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) return b.panel
        }
        return ""
    }
    Timer { id: spring; interval: 500; onTriggered: if (rail.springing.length) rail.sprung(rail.springing) }
    spacing: Theme.gap(4)
    topPadding: Theme.gap(6)

    component RailButton: Surface {
        id: rb
        property string panel
        property string name
        property string glyph
        readonly property string mark: W.railMark(rb.panel, { panel: rail.open, pinned: rail.pinned, last: "" })
        readonly property bool on: rb.mark === "filled"
        objectName: "rail:" + rb.panel
        width: Theme.ctl(26); height: width
        radius: Theme.radii.medium
        opacity: rb.enabled ? 1 : 0.4
        role: rb.on ? "selected" : rbMa.containsMouse ? "hover" : ""
        borderWidth: rb.mark === "outlined" ? 1 : 0
        borderRole: "selected"
        Icon {
            anchors.centerIn: parent
            name: rb.glyph; size: Theme.glyph(14)
            ink: rb.on ? "textOnSelected" : rbMa.containsMouse ? "text" : "textDim"
        }
        MouseArea {
            id: rbMa
            anchors.fill: parent
            hoverEnabled: true
            onPressed: { tipDelay.stop(); Tip.hide(rb) }
            onClicked: rail.chosen(rb.panel)
            onContainsMouseChanged: {
                if (containsMouse) tipDelay.restart()
                else { tipDelay.stop(); Tip.hide(rb) }
            }
        }
        // a shelf element held here; it drops nothing
        DropArea {
            anchors.fill: parent
            keys: ["application/x-melo-bar-element"]
            onEntered: rail.springOver(rb.panel)
            onExited: if (rail.springing === rb.panel) rail.springOver("")
            onDropped: (drop) => { drop.accepted = false; rail.springOver("") }
        }
        Timer {
            id: tipDelay
            interval: 500
            onTriggered: if (rbMa.containsMouse) Tip.show(rb.name, rb, rb.Window.window)
        }
        Component.onDestruction: Tip.hide(rb)
    }

    RailButton { panel: "layers"; name: "Layers"; glyph: "layoutList"; enabled: rail.layersEnabled }
    RailButton { panel: "look"; name: "Look"; glyph: "filter" }
    RailButton { panel: "layout"; name: "Layout"; glyph: "layoutGrid" }
    RailButton { panel: "glyphs"; name: "Glyphs"; glyph: "play" }
    RailButton { panel: "theme"; name: "Theme"; glyph: "settings" }
}
