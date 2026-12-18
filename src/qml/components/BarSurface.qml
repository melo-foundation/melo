import QtQuick
import ".."
import "stack"
import "barkeys.js" as Keys

StackSurface {
    id: surf
    property var bar
    property Item layout
    width: layout ? layout.width : 0
    arranging: !!bar && bar.customising === true
    dragging: !!bar && bar.dragHold > 0
    gliding: bar ? (bar.docOverride !== null && bar.docOverride !== undefined) || bar.morphing === true : false
    edgeRadius: bar && bar.edgeRadius !== undefined ? bar.edgeRadius : Theme.windowRadius
    scope: "bar"
    function scale(px) { return Theme.bar(px) }
    function boxScale(doc, px) {
        const t = doc ? doc.type : ""
        return t === "thumb" ? Theme.art(px)
             : t === "prev" || t === "play" || t === "playdisc" || t === "next" || t === "button" || t === "volume" ? Theme.ctl(px)
             : Theme.bar(px)
    }
    readonly property Component leafC: Component { BarLeaf {} }
    function leaf(doc) { return doc && doc.type === containerType ? null : leafC }
    function keyOf(doc) { return Keys.cellKey(doc || {}) }
}
