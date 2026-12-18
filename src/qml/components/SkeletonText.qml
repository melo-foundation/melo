import QtQuick
import ".."

Item {
    id: root
    property alias text: label.text
    readonly property alias scroller: label
    property alias ink: label.ink
    property alias blockHost: label.blockHost
    readonly property alias inkRole: label.inkRole
    property alias renderType: label.renderType
    property alias color: label.color
    property alias font: label.font
    property alias hoverSource: label.hoverSource
    property alias tip: label.tip
    property alias maxLines: label.maxLines
    property alias lineHeight: label.lineHeight
    property alias step: label.step
    property bool loading: false
    property bool shimmer: true
    property bool morph: true
    property real placeholderWidth: 120
    property real barHeight: 12
    property real barOffset: 0
    property string barAlign: "center"

    implicitHeight: Math.max(label.implicitHeight, barHeight)
    readonly property real barW: root.width > 0
                                 ? Math.min(placeholderWidth, root.width)
                                 : placeholderWidth
    implicitWidth: loading ? placeholderWidth : label.implicitWidth
    readonly property real barOpacity: bar ? bar.opacity : 0
    readonly property real barWidth: bar ? bar.width : 0
    readonly property real labelOpacity: label.opacity

    property bool everLoaded: false
    readonly property alias bar: barLoader.item
    Loader {
        id: barLoader
        active: root.loading || root.everLoaded
        onLoaded: if (root.loading) root.enterLoading()
        anchors.verticalCenter: root.barAlign === "center" ? parent.verticalCenter : undefined
        anchors.verticalCenterOffset: root.barOffset
        anchors.top: root.barAlign === "top" ? parent.top : undefined
        anchors.bottom: root.barAlign === "bottom" ? parent.bottom : undefined
        sourceComponent: Skeleton {
            width: root.barW
            height: root.barHeight
            radius: Theme.squared ? 0 : 3
            shimmer: root.shimmer
            opacity: 0
            visible: opacity > 0.01
        }
    }

    baselineOffset: label.y + label.baselineOffset
    ScrollText {
        id: label
        width: root.width
        anchors.verticalCenter: parent.verticalCenter
        opacity: 1
    }

    Component.onCompleted: if (loading) { everLoaded = true; enterLoading() }
    onBarWChanged: if (loading && bar && !(morphPart && morphPart.running)) bar.width = barW
    onLoadingChanged: {
        if (loading) { everLoaded = true; enterLoading() }
        else Qt.callLater(leaveLoading)
    }
    function enterLoading() {
        if (morphPart) morphPart.stop()
        if (!bar) return
        bar.width = root.barW
        bar.opacity = 1
        label.opacity = 0
    }
    function leaveLoading() {
        if (loading) return
        if (!morphPart) {
            morphPart = Parts.make("SkeletonMorph.qml", root, { label: label })
            morphPart.stopped.connect(release)
        }
        morphPart.bar = bar
        morphPart.morph = morph
        if (morph) morphPart.toW = Math.max(1, Math.min(label.implicitWidth, root.width))
        morphPart.restart()
    }
    function release() {
        if (loading || !bar || barOpacity >= 0.01 || !GridUi.releasePages) return
        everLoaded = false
        morphPart.destroy()
        morphPart = null
    }
    property SkeletonMorph morphPart: null
}
