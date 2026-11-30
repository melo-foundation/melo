import QtQuick
import ".."
import "barstyles"

// Previous, play or pause, and next over a detached picture, while the pointer is on it.
Item {
    id: oc
    property bool shown: false
    readonly property bool plated: Theme.npPlates && Theme.transportButtons !== "button"
    readonly property real padX: plated ? Theme.npPlatePad : 0
    readonly property real padY: plated ? Theme.npPlatePad / 2 : 0
    implicitWidth: row.implicitWidth + padX * 2
    implicitHeight: row.implicitHeight + padY * 2
    opacity: shown ? 1 : 0
    visible: opacity > 0.01
    Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 200 } }
    Surface {
        objectName: "overlayControlsPlate"
        readonly property string themeScope: "media.controlsPlate"
        readonly property string themeLabel: "Controls plate"
        anchors.fill: parent
        visible: oc.plated
        role: "window"
    }
    Row {
        id: row
        x: oc.padX
        y: oc.padY
        spacing: Theme.gap(8)
        Repeater {
            model: ["prev", "play", "next"]
            TransportButton {
                required property string modelData
                which: modelData
                size: Theme.ctl(32)
            }
        }
    }
}
