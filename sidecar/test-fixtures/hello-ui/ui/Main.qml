import QtQuick

Rectangle {
    id: root
    color: "#202020"
    radius: 6
    border.color: Plugin.accentColor
    border.width: 1

    MouseArea {
        anchors.fill: parent
        onPressed: MeloUi.window.main.startDrag()
    }

    component Btn: Text {
        signal activated()
        color: btnMa.containsMouse ? Plugin.accentColor : "white"
        font.pixelSize: 18
        MouseArea {
            id: btnMa
            anchors.fill: parent
            hoverEnabled: true
            onClicked: parent.activated()
        }
    }

    Column {
        anchors.centerIn: parent
        spacing: 6

        Text {
            anchors.horizontalCenter: parent.horizontalCenter
            visible: MeloUi.settings.values.showTitle === true
            width: root.width - 24
            elide: Text.ElideRight
            horizontalAlignment: Text.AlignHCenter
            color: "white"
            font.pixelSize: 12
            text: MeloUi.player.hasTrack ? MeloUi.player.title : "nothing playing"
        }

        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 14

            Btn {
                text: MeloUi.player.playing ? "⏸" : "▶"
                onActivated: MeloUi.player.playing ? MeloUi.player.pause()
                                                   : MeloUi.player.play()
            }
            Btn { text: "⏭"; onActivated: MeloUi.player.next() }
            Btn { text: "⚙"; onActivated: MeloUi.app.openPluginSettings() }
            Btn { text: "✕"; onActivated: MeloUi.app.exitMiniMode() }
        }
    }
}
