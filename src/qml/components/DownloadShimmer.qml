import QtQuick
import ".."
import "downloads.js" as Dl

Item {
    id: sh
    objectName: "dlShimmer"
    anchors.fill: parent
    z: 1000
    enabled: false
    readonly property string style: Theme.skeletonStyle
    readonly property real radius: Dl.cornerOf(parent)
    readonly property color tint: Theme.skeleton

    Rectangle {
        anchors.fill: parent
        radius: sh.radius
        visible: sh.style === "shimmer"
        gradient: SkeletonClock.overlayGradient
    }
    Rectangle {
        anchors.fill: parent
        radius: sh.radius
        visible: sh.style !== "shimmer"
        color: Qt.rgba(sh.tint.r, sh.tint.g, sh.tint.b, 0.3)
        opacity: sh.style === "pulse" ? (1 - SkeletonClock.breath) / 0.55 : 0.6
    }

    property string counted: ""
    Component.onCompleted: {
        counted = style
        if (counted === "shimmer") { SkeletonClock.sweepers += 1; SkeletonClock.overlaySweepers += 1 }
        else if (counted === "pulse") SkeletonClock.pulsers += 1
    }
    Component.onDestruction: {
        if (counted === "shimmer") { SkeletonClock.sweepers -= 1; SkeletonClock.overlaySweepers -= 1 }
        else if (counted === "pulse") SkeletonClock.pulsers -= 1
    }
}
