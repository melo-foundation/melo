import QtQuick
import ".."

// A text block's one fill pass, as its layer.effect: the block renders once, each word
// in its own flat colour, and one StyledFill masked by it draws the block's tint stack
// (`blockStack` on the block) with each place colour read from the words.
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
