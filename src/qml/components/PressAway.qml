import QtQuick

Item {
    id: watch
    property var keep: null
    signal pressedAway()
    anchors.fill: parent
    z: 2000000
    PointHandler {
        acceptedButtons: Qt.AllButtons
        onActiveChanged: if (active && !(watch.keep && watch.keep(point.scenePosition))) watch.pressedAway()
    }
}
