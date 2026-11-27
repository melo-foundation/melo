import QtQuick
import ".."

// A card picture's plain-colour frame: cardArt::edge as a bare ring over the picture
Rectangle {
    objectName: "cardArtEdge"
    readonly property var tile: parent
    readonly property var box: tile ? tile.artBox : null
    readonly property string edge: Theme.edgeKey("cardArt", this)
    x: box ? box.x : 0
    y: box ? box.y : 0
    width: box ? box.width : 0
    height: box ? box.height : 0
    z: 2
    radius: box ? box.radius : 0
    bottomLeftRadius: box ? box.bottomRadius : radius
    bottomRightRadius: box ? box.bottomRadius : radius
    color: "transparent"
    border.color: edge.length > 0 ? Theme.roleColour(edge) : "transparent"
    border.width: Theme.lineW(Theme.edgeWidthsOn ? Theme.edgeWidth(edge, 1) : 1)
    visible: border.color.a > 0
}
