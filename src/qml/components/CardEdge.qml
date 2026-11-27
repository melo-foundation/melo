import QtQuick
import ".."

// A card's edge over its picture, 1px: the host's `edge` key
Surface {
    objectName: "cardEdge"
    readonly property var host: parent
    anchors.fill: parent
    z: 2
    radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
    borderRole: host ? host.edge : ""
    borderWidth: 1
    // built only for a fill edge (Theme.edgeKind 2): its chain stays built across states
    borderKept: true
    keptEdge: host ? Theme.edgeFillOf(host.faces !== undefined ? host.faces : Theme.cardFaces, host) : ""
}
