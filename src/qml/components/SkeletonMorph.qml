import QtQuick
import ".."

// SkeletonText's way out of loading, built on its first use: the bar stretches to the
// words' width, then the two crossfade (`morph`), or they only crossfade.
SequentialAnimation {
    id: a
    property Item bar: null
    required property Item label
    property bool morph: true
    property real toW: 100
    NumberAnimation { target: a.morph ? a.bar : null; property: "width"; to: a.toW
                      duration: a.morph ? 180 : 0; easing.type: Easing.OutCubic }
    ParallelAnimation {
        NumberAnimation { target: a.bar; property: "opacity"; to: 0; duration: Theme.fades ? (a.morph ? 220 : 250) : 0 }
        NumberAnimation { target: a.label; property: "opacity"; to: 1; duration: Theme.fades ? (a.morph ? 220 : 250) : 0 }
    }
}
