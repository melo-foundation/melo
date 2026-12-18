import QtQuick
import ".."
import "textblock.js" as TB

Item {
    id: pair
    property string title: ""
    property string meta: ""
    property bool loading: false
    property int seed: 0
    property var hoverSource: null
    property string titleInk: "text"
    property string metaInk: "textDim"
    property real spacing: 8
    readonly property alias titleItem: titleText
    readonly property alias metaItem: metaText

    implicitHeight: Math.max(titleText.implicitHeight, metaText.implicitHeight)
    height: implicitHeight

    readonly property var blockStack: Theme.tintLayersAny && !pair.loading
        ? TB.shared([titleText.inkRole, metaText.inkRole], Theme.drawsInStyled) : null
    onBlockStackChanged: TB.wear(pair, blockStack, Theme.textBlockEffect)

    SkeletonText {
        font.capitalization: Theme.contentCaps
        id: titleText
        blockHost: pair
        Component.onCompleted: if (pair.blockStack !== null) TB.wear(pair, pair.blockStack, Theme.textBlockEffect)
        anchors.verticalCenter: parent.verticalCenter
        width: Math.max(0, Math.min(implicitWidth,
               Math.max(80, pair.width - pair.spacing - metaText.implicitWidth)))
        text: pair.title; ink: pair.titleInk
        hoverSource: pair.hoverSource
        loading: pair.loading
        placeholderWidth: Theme.sp(170 + ((pair.seed * 37) % 200)); barHeight: 13
        font { pixelSize: Theme.fs(13); weight: Theme.weightMedium; family: Theme.fontFamily }
    }
    SkeletonText {
        font.capitalization: Theme.contentCaps
        id: metaText
        blockHost: pair
        x: titleText.width + pair.spacing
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
