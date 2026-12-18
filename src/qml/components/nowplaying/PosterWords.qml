import QtQuick
import "../.."

Item {
    id: root
    property var np
    property real titleTop: height

    Rectangle {
        visible: Theme.npPlates
        x: 0; y: stripe.y; width: root.width; height: stripe.height
        color: Theme.window
    }
    Rectangle {
        id: stripe
        visible: !Theme.npPlates
        x: 0
        y: root.height * 0.22
        width: root.width
        height: root.height * 0.52
        readonly property color ink: Theme.textContrast
        gradient: Gradient {
            GradientStop { position: 0.0; color: Qt.rgba(stripe.ink.r, stripe.ink.g, stripe.ink.b, 0) }
            GradientStop { position: 0.14; color: Qt.rgba(stripe.ink.r, stripe.ink.g, stripe.ink.b, 0.8) }
            GradientStop { position: 0.86; color: Qt.rgba(stripe.ink.r, stripe.ink.g, stripe.ink.b, 0.8) }
            GradientStop { position: 1.0; color: Qt.rgba(stripe.ink.r, stripe.ink.g, stripe.ink.b, 0) }
        }
    }

    NpWords {
        np: root.np
        x: (root.width - width) / 2
        y: root.height * 0.30
        width: Math.min(root.width - 120, 620)
        height: root.height * 0.36
        fontSize: 19
        align: Text.AlignHCenter
    }
}
