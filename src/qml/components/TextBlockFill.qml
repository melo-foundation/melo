import QtQuick
import ".."

Item {
    id: fx
    property var source: null
    readonly property var block: fx.source && fx.source.sourceItem ? fx.source.sourceItem : null
    StyledFill {
        anchors.fill: parent
        mask: fx.source
        maskColour: true
        layers: fx.block ? fx.block.blockStack : null
    }
}
