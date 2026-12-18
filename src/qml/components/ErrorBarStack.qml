import QtQuick
import ".."

Column {
    id: stack
    property var notices: []
    property real maxWidth: 520
    signal triggered(string key, string id)
    signal dismissed(string key)
    spacing: Theme.gap(6)
    width: maxWidth

    function hit(key, pos) {
        for (let i = 0; i < bars.count; i++) {
            const d = bars.itemAt(i)
            if (d && d.visible && d.objectName === "notice_" + key) return d.contains(d.mapFromItem(null, pos))
        }
        return false
    }

    Repeater {
        id: bars
        model: stack.notices
        delegate: ErrorPanel {
            required property var modelData
            objectName: "notice_" + modelData.key
            anchors.horizontalCenter: parent.horizontalCenter
            width: stack.maxWidth
            height: implicitHeight
            maxWidth: stack.maxWidth
            message: modelData.message
            alert: modelData.alert !== false
            messageName: "noticeText_" + modelData.key
            namePrefix: "notice_" + modelData.key + "_"
            actions: modelData.actions
            onTriggered: (id) => stack.triggered(modelData.key, id)
            Keys.onEscapePressed: (e) => {
                e.accepted = modelData.sticky !== true
                if (e.accepted) stack.dismissed(modelData.key)
            }
            MouseArea {
                anchors.fill: parent
                z: -1
                enabled: modelData.sticky !== true
                onClicked: stack.dismissed(modelData.key)
            }
        }
    }
}
