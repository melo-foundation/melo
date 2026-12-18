import QtQuick
import QtQuick.Effects
import ".."

Item {
    id: skel
    property bool shimmer: true
    property bool needed: true
    property bool everShown: false
    property bool loading: false
    property bool shown: needed
    property Timer appearTimer: Timer { interval: 120; onTriggered: skel.shown = skel.needed }
    onNeededChanged: {
        if (!needed) { appearTimer.stop(); shown = false }
        else if (loading) { appearTimer.stop(); shown = true }
        else appearTimer.restart()
    }
    onLoadingChanged: if (loading && needed) { appearTimer.stop(); shown = true }
    property int latch: 0
    function seen() { if (latch === 2) everShown = true; else latch = 1 }
    onShownChanged: if (shown && visible) seen()
    onVisibleChanged: if (visible && shown) seen()
    Component.onCompleted: { if (latch === 1 || (visible && shown)) everShown = true; latch = 2; recount() }
    property real radius: Theme.radii.small
    property real bottomRadius: radius
    readonly property string style: Theme.skeletonStyle
    readonly property bool sweeping: shimmer && style === "shimmer"
    readonly property bool pulsing: shimmer && style === "pulse"

    property string skeletonRole: "skeleton"
    readonly property bool onMenu: skeletonRole === "menuSkeleton"
    property color base: onMenu ? Theme.menuSkeleton : Theme.skeleton
    readonly property bool styled: onMenu ? Theme.menuSkeletonStyled : Theme.skeletonStyled

    default property alias content: contentItem.data

    Rectangle {
        id: ground
        objectName: "skeletonGround"
        anchors.fill: parent
        color: skel.styled ? "transparent" : skel.base
        topLeftRadius: skel.radius
        topRightRadius: skel.radius
        bottomLeftRadius: skel.bottomRadius
        bottomRightRadius: skel.bottomRadius
        opacity: skel.breathing ? SkeletonClock.breath : 1
        gradient: !skel.moving ? null : skel.onMenu ? SkeletonClock.menuGradient : SkeletonClock.gradient
        Loader {
            objectName: "skeletonFill"
            anchors.fill: parent
            z: -1
            active: skel.styled && (skel.everShown || (skel.visible && skel.shown))
            visible: skel.shown
            sourceComponent: Surface {
                role: skel.skeletonRole
                topLeftRadius: skel.radius
                topRightRadius: skel.radius
                bottomLeftRadius: skel.bottomRadius
                bottomRightRadius: skel.bottomRadius
            }
        }
    }
    readonly property bool moving: visible && sweeping && opacity > 0
    readonly property bool breathing: visible && pulsing && opacity > 0
    property bool countedSweep: false
    property bool countedBreath: false
    function recount() {
        if (moving !== countedSweep) {
            SkeletonClock.sweepers += moving ? 1 : -1
            if (onMenu) SkeletonClock.menuSweepers += moving ? 1 : -1
            countedSweep = moving
        }
        if (breathing !== countedBreath) { SkeletonClock.pulsers += breathing ? 1 : -1; countedBreath = breathing }
    }
    onMovingChanged: recount()
    onBreathingChanged: recount()
    Component.onDestruction: {
        if (countedSweep) SkeletonClock.sweepers -= 1
        if (countedSweep && onMenu) SkeletonClock.menuSweepers -= 1
        if (countedBreath) SkeletonClock.pulsers -= 1
    }

    property Image picture: null
    readonly property bool rounded: radius > 0 || bottomRadius > 0
    Binding { target: skel.picture; property: "opacity"; value: 0; when: skel.picture !== null && skel.rounded }
    Loader {
        objectName: "skeletonPicture"
        anchors.fill: parent
        active: skel.picture !== null && skel.rounded
        sourceComponent: ShaderEffect {
            objectName: "skeletonPictureShader"
            visible: skel.picture.status === Image.Ready
            opacity: visible ? 1 : 0
            Behavior on opacity { enabled: Theme.fades && !Theme.held; NumberAnimation { duration: 150 } }
            property var src: skel.picture
            readonly property real iw: Math.max(1, skel.picture.implicitWidth)
            readonly property real ih: Math.max(1, skel.picture.implicitHeight)
            property vector4d crop: {
                const ws = width / iw, hs = height / ih
                if (ws > hs) { const n = Math.trunc(hs / ws * ih); return Qt.vector4d(0, Math.ceil((ih - n) / 2) / ih, 1, n / ih) }
                const n = Math.trunc(ws / hs * iw)
                return Qt.vector4d(Math.ceil((iw - n) / 2) / iw, 0, n / iw, 1)
            }
            property vector2d size: Qt.vector2d(width, height)
            property vector4d radii: Qt.vector4d(skel.radius, skel.radius, skel.bottomRadius, skel.bottomRadius)
            property real dpr: GridUi.dpr
            fragmentShader: Qt.resolvedUrl("roundpicture.frag.qsb")
        }
    }

    Item {
        id: contentItem
        objectName: "skeletonContent"
        anchors.fill: parent
        layer.enabled: skel.picture === null && children.length > 0 && skel.rounded
        layer.effect: MultiEffect {
            maskEnabled: true
            maskSource: maskRect
            maskThresholdMin: 0.5
            maskSpreadAtMin: 1.0
        }
    }
    Rectangle {
        id: maskRect
        anchors.fill: parent
        topLeftRadius: skel.radius
        topRightRadius: skel.radius
        bottomLeftRadius: skel.bottomRadius
        bottomRightRadius: skel.bottomRadius
        color: "#ffffff"
        visible: false
        layer.enabled: contentItem.layer.enabled
        layer.smooth: true
    }
}
