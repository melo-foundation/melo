import QtQuick
import ".."

// A card picture's frame: cardArt::edge, 1px, over the picture
Surface {
    objectName: "cardArtEdge"
    readonly property var tile: parent
    readonly property var box: tile ? tile.artBox : null
    x: box ? box.x : 0
    y: box ? box.y : 0
    width: box ? box.width : 0
    height: box ? box.height : 0
    z: 2
    radius: box ? box.radius : 0
    bottomLeftRadius: box ? box.bottomRadius : -1
    bottomRightRadius: box ? box.bottomRadius : -1
    borderRole: Theme.edgeKey("cardArt", this)
    borderWidth: 1
}
