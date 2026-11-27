import QtQuick
import ".."

// A page's refresh: the round ↻, or its word where the theme's tool buttons are words
// (toolButtons: text), as tall as the layout words beside it.
Item {
    id: rk
    // "home.refresh", "subs.refresh": the key's own scope
    property string themeScope
    // a pick on either form is the button element, as the round key alone was
    readonly property string themeElement: "button"
    property string name: "refresh"
    property bool on: true
    signal clicked()
    readonly property bool words: Theme.toolButtons === "text"
    implicitWidth: words ? (word.item ? (word.item as Item).implicitWidth : 0) : btn.width
    implicitHeight: words ? Theme.ctl(26) : btn.height

    PushButton {
        id: btn
        visible: !rk.words
        readonly property string themeScope: rk.themeScope
        intent: "pageAction"
        readonly property string themeLabel: "Refresh"
        objectName: rk.words ? "" : rk.name
        // a round one, never taller than it is wide
        width: Math.max(Theme.ctl(28), height); radius: Theme.pill(height / 2)
        label: "↻"; fontSize: 12; round: true
        enabled: rk.on
        onClicked: rk.clicked()
    }
    Loader {
        id: word
        active: rk.words
        anchors.fill: parent
        sourceComponent: Item {
            readonly property string themeScope: rk.themeScope
            readonly property string themeLabel: "Refresh"
            objectName: rk.name
            implicitWidth: key.implicitWidth
            TextKey {
                id: key
                anchors.centerIn: parent
                word: qsTr("refresh")
                ink: !rk.on ? "textFaint" : ma.containsMouse ? "textSoft" : "textDim"
                pressed: ma.pressed
            }
            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                enabled: rk.on
                onClicked: rk.clicked()
            }
        }
    }
}
