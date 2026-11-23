import QtQuick
import ".."
import "downloads.js" as Dl
import "sheen.js" as Sh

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
    readonly property color edge: Qt.rgba(hi.r, hi.g, hi.b, 0)
    readonly property real c: SkeletonClock.sheen

    Rectangle {   // shimmer: the loading placeholders' sheen sweeps across the item (sheen.js)
        anchors.fill: parent
        radius: sh.radius
        visible: sh.style === "shimmer"
        gradient: Gradient {
            orientation: Gradient.Horizontal
            GradientStop { position: Sh.pos(sh.c, -1); color: Sh.mix(sh.edge, sh.hi, Sh.weight(sh.c, -1)) }
            GradientStop { position: Sh.pos(sh.c, 0); color: Sh.mix(sh.edge, sh.hi, Sh.weight(sh.c, 0)) }
            GradientStop { position: Sh.pos(sh.c, 1); color: Sh.mix(sh.edge, sh.hi, Sh.weight(sh.c, 1)) }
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
