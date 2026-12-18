import QtQuick

QtObject {
    property string containerType: "panel"
    property real width: 0
    property bool arranging: false
    property bool dragging: false
    property bool gliding: false
    property real edgeRadius: 0
    property string scope: ""
    signal laidOut()
    function scale(px) { return px }
    function boxScale(doc, px) { return scale(px) }
    function leaf(doc) { return null }
    function keyOf(doc) { return doc && doc.type ? String(doc.type) : "" }
}
