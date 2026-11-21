import QtQuick

// What a stack is laid out on: its leaf types, its scale, how a child is
// known across edits, its window corners. One per surface; the bar is one.
QtObject {
    // the `type` that makes a child a container
    property string containerType: "panel"
    // a child under its `hideUnder` is not shown
    property real width: 0
    // the editor is open: empty containers are room to drop into
    property bool arranging: false
    // the editor's drag is in flight: empty containers open to a row's size
    property bool dragging: false
    // children glide to new places rather than jump
    property bool gliding: false
    // the window's bottom corners, masked off a `reach: "bottom"` child
    property real edgeRadius: 0
    // a child's theme scope is <scope>.<id>, else <scope>.<type>; "" gives none
    property string scope: ""
    // a box laid its children out: where things are may have moved
    signal laidOut()
    function scale(px) { return px }
    // a child's own width and height in pixels: scale(px) unless its type says otherwise
    function boxScale(doc, px) { return scale(px) }
    // the Component a leaf is built from, with { host: <StackSlot> }; null builds nothing
    function leaf(doc) { return null }
    // a child's identity: an edit keeps it, an insert builds a new one
    function keyOf(doc) { return doc && doc.type ? String(doc.type) : "" }
}
