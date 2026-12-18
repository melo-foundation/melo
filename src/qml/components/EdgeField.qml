import QtQuick
import QtQuick.Window

Item {
    id: field
    property Item mask: null
    property real reach: 32
    property bool coarse: false
    property real density: 1
    readonly property real ds: (coarse ? 0.5 : 1) * density
    readonly property vector2d texels: Qt.vector2d(Math.max(1, Math.round(settledWidth * ds)),
                                                   Math.max(1, Math.round(settledHeight * ds)))
    readonly property real texReach: Math.max(1, reach * ds)
    readonly property bool sized: width > 0 && height > 0 && mask !== null
    readonly property real maskRes: {
        if (!mask) return 1
        const w = Math.max(1, mask.width)
        if (mask.layer && mask.layer.enabled && mask.layer.textureSize.width > 0) return mask.layer.textureSize.width / w
        if (mask.sourceSize !== undefined && mask.sourceSize.width > 0) return mask.sourceSize.width / w
        return Screen.devicePixelRatio
    }
    readonly property bool refine: maskRes / ds >= 1.5
    readonly property Item coverage: refine ? coveragePass : mask

    property real settledWidth: width
    property real settledHeight: height
    readonly property bool settling: width !== settledWidth || height !== settledHeight
    function resize() {
        if (settledWidth > 0 && settledHeight > 0) settle.restart()
        else { settledWidth = width; settledHeight = height }
    }
    onWidthChanged: Qt.callLater(resize)
    onHeightChanged: Qt.callLater(resize)
    Component.onCompleted: { settledWidth = width; settledHeight = height; settle.stop() }
    Timer {
        id: settle
        interval: 100
        onTriggered: { field.settledWidth = field.width; field.settledHeight = field.height }
    }

    layer.enabled: sized
    layer.smooth: true
    layer.live: !settling
    layer.textureSize: Qt.size(texels.x, texels.y)

    Item {
        width: 0; height: 0; clip: true
        ShaderEffect {
            id: coveragePass
            width: field.settledWidth; height: field.settledHeight
            layer.enabled: field.sized && field.refine
            layer.smooth: true
            layer.live: !field.settling
            layer.textureSize: Qt.size(field.texels.x, field.texels.y)
            visible: field.sized && field.refine
            blending: false
            fragmentShader: Qt.resolvedUrl("coverbox.frag.qsb")
            property variant src: field.mask
            property vector2d size: field.texels
        }
        ShaderEffect {
            id: horizontal
            width: field.settledWidth; height: field.settledHeight
            layer.enabled: field.sized
            layer.smooth: true
            layer.live: !field.settling
            layer.textureSize: Qt.size(field.texels.x, field.texels.y)
            visible: field.sized
            blending: false
            fragmentShader: Qt.resolvedUrl("edgex.frag.qsb")
            property variant src: field.coverage
            property vector2d size: field.texels
            property real reach: field.texReach
        }
    }
    ShaderEffect {
        anchors.fill: parent
        blending: false
        visible: field.sized
        fragmentShader: Qt.resolvedUrl("edgey.frag.qsb")
        property variant src: horizontal
        property variant mask: field.coverage
        property vector2d size: field.texels
        property real reach: field.texReach
    }
}
