import QtQuick

Item {
    id: scrim
    property var host: null
    property bool active: false
    signal dismissed()

    parent: host && host.contentItem ? host.contentItem : null
    anchors.fill: parent ? parent : undefined
    z: 1000000
    visible: active && parent !== null

    MouseArea {
        anchors.fill: parent
        acceptedButtons: Qt.AllButtons
        onPressed: scrim.dismissed()
    }
}
