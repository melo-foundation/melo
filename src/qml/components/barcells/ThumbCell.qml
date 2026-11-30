import QtQuick
import ".."
import "../.."

// The artwork; the skeleton's ground shows until the image loads.
Skeleton {
    required property var host
    implicitWidth: Theme.art(48); implicitHeight: Theme.art(28)
    radius: host.scaled(host.doc.corners !== undefined ? host.doc.corners : 2)
    needed: thumbImg.status !== Image.Ready && !GridUi.held(thumbImg.status, thumbImg.implicitWidth)
    shimmer: PlayerState.loading && needed
    Image {
        id: thumbImg
        anchors.fill: parent
        source: GridUi.art(PlayerState.trackThumbnail, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
        sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, -1) : Qt.size(GridUi.rowPx, 0)
        fillMode: Image.PreserveAspectCrop
        opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
        Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: Theme.motionFast; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
        asynchronous: true
    }
}
