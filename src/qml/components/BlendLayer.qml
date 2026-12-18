import QtQuick
import Melo 1.0
import ".."

Item {
    id: bl
    property Item host: null
    property var entry: null
    property var picture: null
    property string mode: "normal"

    Item {
        width: 0; height: 0; clip: true
        FillLayer {
            id: src
            width: bl.width; height: bl.height
            host: bl.host
            modelData: bl.entry
            picture: bl.picture
            layer.enabled: true
            opacity: bl.entry ? Theme.layerAlpha(bl.entry) : 1
        }
    }
    BlendRect {
        anchors.fill: parent
        source: src
        mode: bl.mode
        color: "#ffffff"
    }
}
