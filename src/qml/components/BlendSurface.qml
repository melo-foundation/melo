import QtQuick
import QtQuick.Window
import Melo 1.0
import ".."

Item {
    id: bs
    property Item host: null
    property real pictureScale: Theme.uiScale
    readonly property bool adaptive: host ? host.adaptive : false
    readonly property string blend: host ? host.blend : ""
    readonly property string hwMode: host ? host.hwMode : "normal"
    readonly property vector4d amounts: host ? host.adaptiveAmounts : Qt.vector4d(0, -1, 0, 1)
    readonly property color colour: host ? host.color : "transparent"
    readonly property bool styled: host ? host.styled : false
    readonly property string kind: host ? host.source : ""
    readonly property var params: host ? host.styledParams : Theme.styledOf(null)
    readonly property var layers: host ? host.styledLayers : null
    readonly property real fillOpacity: host ? host.fillOpacity : 1
    readonly property Item backdrop: host ? host.backdrop : null
    readonly property bool pictureDrawn: styledPlain.visible && styledPlain.pictureDrawn

    readonly property bool rounded: host ? (host.radius > 0 || host.topLeftRadius > 0 || host.topRightRadius > 0
                                            || host.bottomLeftRadius > 0 || host.bottomRightRadius > 0) : false
    property real settledWidth: width
    property real settledHeight: height
    readonly property bool settling: width !== settledWidth || height !== settledHeight
    function resize() {
        if (!cornerSettle) return
        if (settledWidth > 0 && settledHeight > 0) cornerSettle.restart()
        else { settledWidth = width; settledHeight = height }
    }
    onWidthChanged: Qt.callLater(resize)
    onHeightChanged: Qt.callLater(resize)
    Component.onCompleted: {
        settledWidth = width; settledHeight = height; cornerSettle.stop()
        Qt.callLater(rebindMask)
    }
    Timer {
        id: cornerSettle
        interval: 100
        onTriggered: { bs.settledWidth = bs.width; bs.settledHeight = bs.height }
    }
    readonly property real rTL: host && host.topLeftRadius >= 0 ? host.topLeftRadius : (host ? host.radius : 0)
    readonly property real rTR: host && host.topRightRadius >= 0 ? host.topRightRadius : (host ? host.radius : 0)
    readonly property real rBL: host && host.bottomLeftRadius >= 0 ? host.bottomLeftRadius : (host ? host.radius : 0)
    readonly property real rBR: host && host.bottomRightRadius >= 0 ? host.bottomRightRadius : (host ? host.radius : 0)
    readonly property vector4d rad: rounded ? Qt.vector4d(rTL, rTR, rBR, rBL)
                                            : Qt.vector4d(-1, -1, -1, -1)
    readonly property string maskKey: rounded && settledWidth > 0 && settledHeight > 0
        ? "m:" + settledWidth + ":" + settledHeight + ":"
          + rTL + ":" + rTR + ":" + rBL + ":" + rBR
        : ""
    property Item cornerMask: null
    property Item cache: null
    property string heldKey: ""
    function rebindMask() {
        const c = Theme.fillCache(Window.window)
        if (c !== cache) {
            if (heldKey.length > 0 && cache) cache.release(heldKey)
            heldKey = ""
            cache = c
        }
        if (!cache) { cornerMask = null; return }
        if (heldKey === maskKey) return
        const old = heldKey
        heldKey = maskKey
        cornerMask = maskKey.length > 0
            ? cache.mask(maskKey, ({ width: settledWidth, height: settledHeight,
                                     radius: host ? host.radius : 0,
                                     topLeftRadius: rTL, topRightRadius: rTR,
                                     bottomLeftRadius: rBL, bottomRightRadius: rBR }))
            : null
        if (old.length > 0) cache.release(old)
    }
    onMaskKeyChanged: Qt.callLater(rebindMask)
    Window.onWindowChanged: Qt.callLater(rebindMask)
    Component.onDestruction: if (heldKey.length > 0 && cache) cache.release(heldKey)

    readonly property bool wantSource: styled && blend.length > 0
    readonly property bool wantAdaptivePlain: adaptive && blend.length === 0
    readonly property bool wantAdaptiveSource: adaptive && blend.length > 0
    readonly property bool wantRect: host !== null
        && !((host.adaptive || host.styled) && host.blend.length === 0)
    property var styledSource: null
    property var adaptivePlain: null
    property var adaptiveSource: null
    property var rectPart: null
    function part(file, z) { return Qt.createComponent(file).createObject(bs, { bs: bs, z: z }) }
    onWantSourceChanged: if (wantSource && !styledSource) styledSource = part("BlendStyledSource.qml", 1)
    onWantAdaptivePlainChanged: if (wantAdaptivePlain && !adaptivePlain) adaptivePlain = part("BlendAdaptivePlain.qml", 2)
    onWantAdaptiveSourceChanged: if (wantAdaptiveSource && !adaptiveSource) adaptiveSource = part("BlendAdaptiveSource.qml", 3)
    onWantRectChanged: if (wantRect && !rectPart) rectPart = part("BlendRectPart.qml", 4)
    function drop(it) { if (it) it.destroy(); return null }
    readonly property int palGen: Theme.paletteGen
    onPalGenChanged: {
        if (!wantSource) styledSource = drop(styledSource)
        if (!wantAdaptivePlain) adaptivePlain = drop(adaptivePlain)
        if (!wantAdaptiveSource) adaptiveSource = drop(adaptiveSource)
        if (!wantRect) rectPart = drop(rectPart)
    }

    StyledFill {
        id: styledPlain
        anchors.fill: parent
        visible: bs.styled && bs.blend.length === 0
        kind: bs.kind; params: bs.params; colourA: bs.colour
        layers: bs.layers
        backdrop: bs.backdrop
        pictureScale: bs.pictureScale
        mask: bs.cornerMask
        maskKey: bs.maskKey
        rad: bs.rad
        coarseField: true
        opacity: bs.fillOpacity
        groundColour: bs.host ? bs.host.color : "transparent"
    }
}
