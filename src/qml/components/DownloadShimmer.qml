import QtQuick
import ".."
import "downloads.js" as Dl

// Over a track's card or row while it downloads: the loading placeholders' own sweep
// or breath (Theme.skeletonStyle, SkeletonClock), see-through and taking no input, so the
// item stays readable and usable. Built only while the download runs.
Item {
    id: sh
    objectName: "dlShimmer"
    anchors.fill: parent
    z: 1000
    enabled: false
    readonly property string style: Theme.skeletonStyle
    readonly property real radius: Dl.cornerOf(parent)
    readonly property color tint: Theme.skeleton
    readonly property color hi: {
        const l = Qt.lighter(Qt.rgba(tint.r, tint.g, tint.b, 1), 1.45)
        return Qt.rgba(l.r, l.g, l.b, 0.35)
    }
    function cl(p) { return Math.max(0, Math.min(1, p)) }

    Rectangle {   // shimmer: the sheen sweeps across the item
        anchors.fill: parent
        radius: sh.radius
        visible: sh.style === "shimmer"
        gradient: Gradient {
            orientation: Gradient.Horizontal
            GradientStop { position: 0.0; color: "transparent" }
            GradientStop { position: sh.cl(SkeletonClock.sheen - 0.25); color: "transparent" }
            GradientStop { position: sh.cl(SkeletonClock.sheen); color: sh.hi }
            GradientStop { position: sh.cl(SkeletonClock.sheen + 0.25); color: "transparent" }
            GradientStop { position: 1.0; color: "transparent" }
        }
    }
    Rectangle {   // pulse: the item breathes under a veil; still: the veil holds
        anchors.fill: parent
        radius: sh.radius
        visible: sh.style !== "shimmer"
        color: Qt.rgba(sh.tint.r, sh.tint.g, sh.tint.b, 0.3)
        opacity: sh.style === "pulse" ? (1 - SkeletonClock.breath) / 0.55 : 0.6
    }

    // the clock runs while any placeholder counts itself in
    property string counted: ""
    Component.onCompleted: {
        counted = style
        if (counted === "shimmer") SkeletonClock.sweepers += 1
        else if (counted === "pulse") SkeletonClock.pulsers += 1
    }
    Component.onDestruction: {
        if (counted === "shimmer") SkeletonClock.sweepers -= 1
        else if (counted === "pulse") SkeletonClock.pulsers -= 1
    }
}
