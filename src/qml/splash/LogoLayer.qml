import QtQuick
import QtQuick.Window
import ".."
import "../components"

Item {
    id: part
    property var entry: "#ffffff"
    property url art: ""
    property bool fit: false
    readonly property var r: Theme.roleOfEntry(entry)

    Item {
        width: 0; height: 0; clip: true
        Image {
            id: shape
            width: part.width; height: part.height
            source: part.art
            fillMode: part.fit ? Image.PreserveAspectFit : Image.Stretch
            smooth: true
            mipmap: true
        }
    }
    StyledFill {
        anchors.fill: parent
        mask: shape
        layers: part.r.layers
        fieldDensity: Screen.devicePixelRatio
    }
}
