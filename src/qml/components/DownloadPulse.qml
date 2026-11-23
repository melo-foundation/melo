import QtQuick
import ".."

// Behind a meta line while its track downloads: the loading placeholder's own
// shimmer or pulse (Theme.skeletonStyle), as wide as the words. Built only then.
Skeleton {
    objectName: "dlPulse"
    z: -1
    anchors.verticalCenter: parent.verticalCenter
    width: Math.min(parent.width, parent.implicitWidth) + 6
    // under the words wherever they sit: Now Playing centres its artist
    readonly property Text line: parent as Text
    x: line && line.horizontalAlignment === Text.AlignHCenter ? (parent.width - width) / 2 : -3
    height: parent.height
    radius: Theme.squared ? 0 : 3
}
