import QtQuick
import ".."

Surface {
    objectName: "cardEdge"
    readonly property var host: parent
    anchors.fill: parent
    z: 2
    radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
    borderRole: host ? host.edge : ""
    borderWidth: 1
    borderKept: true
    keptEdge: host ? Theme.edgeFillOf(host.faces !== undefined ? host.faces : Theme.cardFaces, host) : ""
}
