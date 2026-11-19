import QtQuick
import ".."

// Indeterminate progress: a three-quarter arc turning on the spot. The canvas
// paints once — the spin is a transform, not a repaint.
Item {
    id: root
    property bool running: true
    property color color: Theme.textFaint
    implicitWidth: 16
    implicitHeight: 16
    visible: running

    Canvas {
        id: ring
        visible: !Theme.textSpinner
        anchors.fill: parent
        onPaint: {
            const ctx = getContext("2d")
            ctx.reset()
            const w = Math.max(1.5, Math.min(width, height) / 8)
            const r = Math.min(width, height) / 2 - w / 2
            if (r <= 0) return
            ctx.lineWidth = w
            ctx.lineCap = "round"
            ctx.strokeStyle = root.color
            ctx.beginPath()
            ctx.arc(width / 2, height / 2, r, -Math.PI / 2, Math.PI, false)
            ctx.stroke()
        }
        onWidthChanged: requestPaint()
        onHeightChanged: requestPaint()
        Connections { target: root; function onColorChanged() { ring.requestPaint() } }
        RotationAnimator on rotation {
            running: root.running && ring.visible
            from: 0; to: 360; duration: 900; loops: Animation.Infinite
        }
    }
    // Theme.spinner "text": a typed | / - \ stepping a quarter turn every 150 ms
    Loader {
        active: Theme.textSpinner
        anchors.centerIn: parent
        sourceComponent: Text {
            property int at: 0
            text: "|/-\\".charAt(at)
            color: root.color
            font { pixelSize: Theme.fs(Math.round(root.height * 0.9)); family: Theme.fontFamily; weight: Theme.weightBold }
            Timer { interval: 150; repeat: true; running: root.running; onTriggered: parent.at = (parent.at + 1) % 4 }
        }
    }
}
