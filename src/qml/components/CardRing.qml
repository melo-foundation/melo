import QtQuick
import ".."

// A card's plain-colour edge over its picture: the host's `edge` key as a bare ring
Rectangle {
    objectName: "cardEdge"
    readonly property var host: parent
    anchors.fill: parent
    z: 2
    radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
    color: "transparent"
    border.color: host && host.edge.length > 0 ? Theme.roleColour(host.edge) : "transparent"
    border.width: Theme.lineW(Theme.edgeWidthsOn && host ? Theme.edgeWidth(host.edge, 1) : 1)
    visible: border.color.a > 0
}
