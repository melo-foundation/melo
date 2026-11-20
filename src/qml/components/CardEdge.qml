import QtQuick
import ".."

// A card's edge over its picture, 1px: the host's `edge` key
Surface {
    objectName: "cardEdge"
    readonly property var host: parent
    anchors.fill: parent
    z: 2
    radius: Theme.radiusLg
    borderRole: host ? host.edge : ""
    borderWidth: 1
}
