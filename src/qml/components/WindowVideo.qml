import QtQuick
import Melo 1.0
import ".."

GroundPicture {
    id: wv
    property bool open: false
    property bool warm: false
    property string poster: ""
    property string posterSource: ""
    property bool frozen: false
    property string fit: "fill"
    readonly property alias surface: video
    function snapshot(name) { return video.snapshot(name) }
    visible: open
    Image {
        anchors.fill: parent
        source: GridUi.tone(wv.poster, visible, parent, wv.posterSource); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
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
        Behavior on fade { enabled: wv.open && Theme.fades; NumberAnimation { duration: 300 } }
        opacity: fade * Theme.videoOpacity
        visible: opacity > 0.01
    }
}
