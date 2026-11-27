import QtQuick
import Melo 1.0
import ".."

// The video window's picture: the poster under the video, the video over it.
// The surface follows a warm deck while the window is closed, unpainted, so a
// reopen draws the current picture at once.
GroundPicture {
    id: wv
    property bool open: false
    property bool warm: false   // the track has a video deck
    property string poster: ""
    property bool frozen: false
    property string fit: "fill"
    readonly property alias surface: video
    function snapshot(name) { return video.snapshot(name) }
    visible: open
    Image {   // under the video, for stills and the first beat
        anchors.fill: parent
        source: GridUi.tone(wv.poster, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
        sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, -1) : Qt.size(-1, -1)
        fillMode: Image.PreserveAspectCrop
        asynchronous: true
        opacity: 1 - video.fade
        visible: opacity > 0.01
    }
    VideoSurface {
        id: video
        anchors.fill: parent
        running: wv.warm
        frozen: wv.frozen
        fit: wv.fit
        filter: Theme.mediaVideoCode
        property real fade: hasFrame ? 1 : 0
        // fades only in an open window: one opening on a picture shows it at once
        Behavior on fade { enabled: wv.open && Theme.fades; NumberAnimation { duration: 300 } }
        opacity: fade * Theme.videoOpacity
        visible: opacity > 0.01
    }
}
