import QtQuick
import ".."

// The Subscribe setting's Ask: where a signed-in browser's subscribe (or
// unsubscribe) goes. "Always do this" stores the answer as the setting.
// ask(channel, subscribing) shows it; chosen(channel, subscribing, target)
// reports the answer, "youtube" or "melo"; Escape or a click outside drops it.
Item {
    id: dlg
    anchors.fill: parent
    z: 994
    visible: false

    property var channel: null
    property bool subscribing: true
    property bool always: false
    signal chosen(var channel, bool subscribing, string target)
    // the setting the tick writes; Main hands in Settings
    property var settings: null

    function ask(c, on) {
        channel = c
        subscribing = on
        always = false
        visible = true
        bodyItem.panel.forceActiveFocus()
    }
    function answer(target) {
        visible = false
        if (!target) return
        if (always && settings) settings.subscribeMode = target
        chosen(channel, subscribing, target)
    }

    readonly property var bodyItem: body.item
    // On Memory Low the body is built when the dialog opens
    Loader {
        id: body
        anchors.fill: parent
        color: Qt.rgba(0, 0, 0, 0.5)
        MouseArea { anchors.fill: parent; onClicked: dlg.answer("") }
    }

    Surface {
        id: panel
        objectName: "subscribeAskPanel"
        readonly property string themeScope: "subscribeAsk.panel"
        readonly property string themeLabel: "Subscribe dialog"
        anchors.centerIn: parent
        width: Math.min(Theme.ctl(360), parent.width - Theme.gap(32))
        height: col.implicitHeight + Theme.inset("dialog", "top") + Theme.inset("dialog", "bottom")
        radius: Theme.radiusLg
        role: "dialog"
        borderWidth: 1
        borderRole: "border"
        Keys.onEscapePressed: dlg.answer("")
        MouseArea { anchors.fill: parent }

            Surface {
                id: panel
                objectName: "subscribeAskPanel"
                readonly property string themeScope: "subscribeAsk.panel"
                readonly property string themeLabel: "Subscribe dialog"
                anchors.centerIn: parent
                width: Math.min(Theme.ctl(360), parent.width - Theme.gap(32))
                height: col.implicitHeight + Theme.inset("dialog", "top") + Theme.inset("dialog", "bottom")
                radius: (Theme.radii.dialog < 0 ? height / 2 : Theme.radii.dialog)
                role: "dialog"
                borderWidth: 1
                borderRole: "border"
                Keys.onEscapePressed: dlg.answer("")
                MouseArea { anchors.fill: parent }

                Column {
                    id: col
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.leftMargin: Theme.inset("dialog", "left")
                    anchors.rightMargin: Theme.inset("dialog", "right")
                    spacing: Theme.gap(10)

                    InkText {
                        objectName: "subscribeAskTitle"
                        readonly property string themeScope: "subscribeAsk.title"
                        readonly property string themeLabel: "Subscribe dialog title"
                        width: parent.width
                        text: (dlg.subscribing ? "Subscribe to " : "Unsubscribe from ")
                              + (dlg.channel && dlg.channel.name ? dlg.channel.name : "channel")
                        elide: Text.ElideRight
                        ink: "text"
                        font { pixelSize: Theme.fs(14); family: Theme.fontFamily; bold: true }
                    }
                    Row {
                        spacing: Theme.gap(8)
                        PushButton {
                            objectName: "subscribeAsk_youtube"
                            readonly property string themeScope: "subscribeAsk.youtube"
                            label: "On YouTube"
                            accent: true
                            pad: 20; fontSize: 12
                            onClicked: dlg.answer("youtube")
                        }
                        PushButton {
                            objectName: "subscribeAsk_melo"
                            readonly property string themeScope: "subscribeAsk.melo"
                            label: "Only in melo"
                            pad: 20; fontSize: 12
                            onClicked: dlg.answer("melo")
                        }
                    }
                    Row {
                        spacing: Theme.gap(8)
                        MToggle {
                            objectName: "subscribeAsk_always"
                            readonly property string themeScope: "subscribeAsk.always"
                            readonly property string themeLabel: "Always do this"
                            anchors.verticalCenter: parent.verticalCenter
                            checked: dlg.always
                            onToggled: (v) => dlg.always = v
                        }
                        InkText {
                            readonly property string themeScope: "subscribeAsk.alwaysLabel"
                            readonly property string themeLabel: "Always do this label"
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Always do this"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                    }
                }
            }
        }
    }
}
