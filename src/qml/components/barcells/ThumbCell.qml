import QtQuick
import ".."
import "../.."

// The artwork; the skeleton's ground shows until the image loads.
Skeleton {
    required property var host
    implicitWidth: Theme.art(48); implicitHeight: Theme.art(28)
    radius: host.scaled(host.doc.corners !== undefined ? host.doc.corners : 2)
    shimmer: PlayerState.loading && !thumbImg.visible
    Image {
        id: thumbImg
        anchors.fill: parent
        source: GridUi.tone(PlayerState.trackThumbnail)
        fillMode: Image.PreserveAspectCrop
        opacity: status === Image.Ready ? 1 : 0
        Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: Theme.motionFast; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
        asynchronous: true
    }
}
