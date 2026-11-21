import QtQuick
import ".."
import "stack"
import "barkeys.js" as Keys

// The bar as a stack surface: leaves are barcells/ through BarLeaf, lengths
// follow the bar's scale, children are known by their cell keys.
StackSurface {
    id: surf
    property var bar
    property Item layout
    width: layout ? layout.width : 0
    arranging: !!bar && bar.customising === true
    dragging: !!bar && bar.dragHold > 0
    // the arranger's preview, or a morph between two documents
    gliding: bar ? (bar.docOverride !== null && bar.docOverride !== undefined) || bar.morphing === true : false
    edgeRadius: bar && bar.edgeRadius !== undefined ? bar.edgeRadius : Theme.windowRadius
    function scale(px) { return Theme.bar(px) }
    readonly property Component leafC: Component { BarLeaf {} }
    function leaf(doc) { return doc && doc.type === containerType ? null : leafC }
    function keyOf(doc) { return Keys.cellKey(doc || {}) }
}
