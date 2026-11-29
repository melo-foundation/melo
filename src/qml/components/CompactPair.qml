import QtQuick
import ".."
import "textblock.js" as TB

// A compact row's one line: the title, then its meta right after it. The title
// takes its own width (a skeleton, its varied guess) and gives way to the meta
// only when tight, keeping 80px; the meta bar starts where the title bar ends.
// Home's and the channel page's compact rows share it, loaded and loading.
Item {
    id: pair
    property string title: ""
    property string meta: ""
    property bool loading: false
    property int seed: 0                // varies the placeholders row by row
    property var hoverSource: null
    property string titleInk: "text"
    property string metaInk: "textDim"
    property real spacing: 8
    readonly property alias titleItem: titleText
    readonly property alias metaItem: metaText

    implicitHeight: Math.max(titleText.implicitHeight, metaText.implicitHeight)
    height: implicitHeight

    // title and meta on one tint's layers: one fill pass for both; else nothing
    readonly property var blockStack: Theme.tintLayersAny && !pair.loading
        ? TB.shared([titleText.inkRole, metaText.inkRole], Theme.drawsInStyled) : null
    onBlockStackChanged: TB.wear(pair, blockStack, Theme.textBlockEffect)

    SkeletonText {
        font.capitalization: Theme.contentCaps
        id: titleText
        blockHost: pair
        // built on a tint's layers: the pair's one pass from the start (SkeletonText's own handler is there already)
        Component.onCompleted: if (pair.blockStack !== null) TB.wear(pair, pair.blockStack, Theme.textBlockEffect)
        anchors.verticalCenter: parent.verticalCenter
        width: Math.max(0, Math.min(implicitWidth,
               Math.max(80, pair.width - pair.spacing - metaText.implicitWidth)))
        text: pair.title; ink: pair.titleInk
        hoverSource: pair.hoverSource
        loading: pair.loading
        // the container's width is final by the time the morph measures it,
        // one tick after the flip
        placeholderWidth: Theme.sp(170 + ((pair.seed * 37) % 200)); barHeight: 13
        font { pixelSize: Theme.fs(13); weight: Theme.weightMedium; family: Theme.fontFamily }
    }
    SkeletonText {
        font.capitalization: Theme.contentCaps
        id: metaText
        blockHost: pair
        // the second bar morphs alongside the title, like a list row's stacked pair
        x: titleText.width + pair.spacing
        // on the title's baseline
        anchors.baseline: titleText.baseline
        width: Math.max(0, pair.width - x)
        text: pair.meta
        ink: pair.metaInk
        hoverSource: pair.hoverSource
        loading: pair.loading
        placeholderWidth: Theme.sp(70 + ((pair.seed * 29) % 60)); barHeight: 11
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
    }
}
