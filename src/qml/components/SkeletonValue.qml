import QtQuick
import ".."

Item {
    id: root
    property alias text: label.text
    property alias color: label.color
    property alias font: label.font
    property alias horizontalAlignment: label.horizontalAlignment
    property bool loading: false
    property bool shimmer: true
    property bool morph: true
    property real placeholderWidth: 30
    property real barHeight: 11
    property bool alignRight: false

    implicitHeight: Math.max(label.implicitHeight, barHeight)
    readonly property real barW: root.width > 0
                                 ? Math.min(placeholderWidth, root.width)
                                 : placeholderWidth
    implicitWidth: loading ? placeholderWidth : label.implicitWidth
    readonly property real textW: label.implicitWidth
    readonly property real barOpacity: bar.opacity
    readonly property real barWidth: bar.width
    readonly property real labelOpacity: label.opacity

    Skeleton {
        id: bar
        anchors.verticalCenter: parent.verticalCenter
        anchors.right: root.alignRight ? parent.right : undefined
        anchors.left: root.alignRight ? undefined : parent.left
        width: root.barW
        height: root.barHeight
        radius: Theme.squared ? 0 : 3
        shimmer: root.shimmer
        opacity: 0
        visible: opacity > 0.01
    }

    Text {
        id: label
        width: root.width
        textFormat: Text.PlainText
        anchors.verticalCenter: parent.verticalCenter
        horizontalAlignment: root.alignRight ? Text.AlignRight : Text.AlignLeft
        elide: Text.ElideRight
        opacity: 1
    }

    Component.onCompleted: if (loading) enterLoading()
    onBarWChanged: if (loading && bar && !morphSeq.running) bar.width = barW
    onLoadingChanged: {
        if (loading) enterLoading()
        else Qt.callLater(leaveLoading)
    }
    function enterLoading() {
        morphSeq.stop()
        fadePar.stop()
        bar.width = root.barW
        bar.opacity = 1
        label.opacity = 0
    }
    function leaveLoading() {
        if (loading) return
        if (morph) {
            morphSeq.toW = Math.max(1, Math.min(label.implicitWidth, root.width || label.implicitWidth))
            morphSeq.restart()
        } else {
            fadePar.restart()
        }
    }

    SequentialAnimation {
        id: morphSeq
        property real toW: 30
        NumberAnimation { target: bar; property: "width"; to: morphSeq.toW
                          duration: 180; easing.type: Easing.OutCubic }
        ParallelAnimation {
            NumberAnimation { target: bar; property: "opacity"; to: 0; duration: Theme.fades ? (220) : 0 }
            NumberAnimation { target: label; property: "opacity"; to: 1; duration: Theme.fades ? (220) : 0 }
        }
    }
    ParallelAnimation {
        id: fadePar
        NumberAnimation { target: bar; property: "opacity"; to: 0; duration: Theme.fades ? (250) : 0 }
        NumberAnimation { target: label; property: "opacity"; to: 1; duration: Theme.fades ? (250) : 0 }
    }
}
