import QtQuick
import ".."

// In-window modal replacing window.confirm / window.prompt:
//   confirmDialog(message, cb)         -> cb(true|false)
//   promptDialog(message, initial, cb) -> cb(text|null)
//   askDialog(message, okLabel, cancelLabel, checkLabel, cb) -> cb(ok, checked)
//   noticeDialog(message, okLabel, altLabel, cb) -> cb("ok" | "alt"); Escape
//     and an outside click answer "ok", so only the button itself says "alt"
// One per window. Enter accepts, Escape / outside click cancels.
Item {
    // NOT "layer" — Item has a built-in layer property that shadows the id
    // inside any Repeater delegate, silently. See tst_themekeys.
    id: prompt
    readonly property string themeScope: "dialog"
    readonly property Item themeGround: bodyItem ? bodyItem.panel : null
    anchors.fill: parent
    visible: false
    z: 990

    property string mode: "confirm"
    property string message
    property var cb: null
    // askDialog's extras: its own button words, and one checkbox whose state
    // comes back with the answer -- "do not ask again" and nothing else so far.
    property string okLabel: "OK"
    property string cancelLabel: "Cancel"
    property string checkLabel: ""
    property bool checkValue: false

    function confirmDialog(msg, callback) {
        mode = "confirm"; message = msg; cb = callback
        visible = true
        bodyItem.panel.forceActiveFocus()
    }
    function promptDialog(msg, initial, callback) {
        mode = "prompt"; message = msg; cb = callback
        visible = true
        bodyItem.input.text = initial || ""
        bodyItem.input.forceActiveFocus()
        bodyItem.input.selectAll()
    }
    function noticeDialog(msg, ok, alt, callback) {
        mode = "notice"; message = msg; cb = callback
        okLabel = ok; cancelLabel = alt; checkLabel = ""; checkValue = false
        visible = true
        bodyItem.panel.forceActiveFocus()
    }
    function askDialog(msg, ok, cancel, check, callback) {
        mode = "ask"; message = msg; cb = callback
        okLabel = ok; cancelLabel = cancel; checkLabel = check; checkValue = false
        visible = true
        bodyItem.panel.forceActiveFocus()
    }
    function finish(result) {
        visible = false
        const f = cb; cb = null
        const checked = checkValue
        okLabel = "OK"; cancelLabel = "Cancel"; checkLabel = ""
        if (f) f(result, checked)
    }
    function accept() { finish(mode === "prompt" ? bodyItem.input.text : mode === "notice" ? "ok" : true) }
    function reject() { finish(mode === "prompt" ? null : mode === "notice" ? "ok" : false) }
    function cancelButton() { if (mode === "notice") finish("alt"); else reject() }

    readonly property var bodyItem: body.item
    // On Memory Low the body is built when the dialog opens
    Loader {
        id: body
        anchors.fill: parent
        active: prompt.visible || GridUi.memory !== "low"
        sourceComponent: Item {
            anchors.fill: parent
            property alias panel: panel
            property alias input: input
            Rectangle {
                anchors.fill: parent
                objectName: "scrim"; color: Theme.scrim
                MouseArea { anchors.fill: parent; onClicked: prompt.reject() }
            }

            Surface {
                id: panel
                anchors.centerIn: parent
                readonly property string themeElement: "dialog"
                readonly property string shadow: "dialog"
                width: Math.min(380, parent.width - 40)
                height: col.implicitHeight + Theme.inset("dialog", "top") + Theme.inset("dialog", "bottom")
                radius: (Theme.radii.dialog < 0 ? height / 2 : Theme.radii.dialog)
                role: "dialog"
                borderWidth: 1
                borderRole: "border"
                Keys.onReturnPressed: prompt.accept()
                Keys.onEnterPressed: prompt.accept()
                Keys.onEscapePressed: prompt.reject()
                MouseArea { anchors.fill: parent }   // absorb clicks behind controls

                Column {
                    id: col
                    anchors.verticalCenter: parent.verticalCenter
                    // the body grows by top + bottom; an uneven pair leans it
                    anchors.verticalCenterOffset: (Theme.inset("dialog", "top") - Theme.inset("dialog", "bottom")) / 2
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.leftMargin: Theme.inset("dialog", "left")
                    anchors.rightMargin: Theme.inset("dialog", "right")
                    spacing: Theme.gap(14)

                    InkText {
                        readonly property string themeScope: "dialog.message"
                        readonly property string themeLabel: "Message"
                        width: parent.width
                        text: prompt.message
                        ink: "text"
                        wrapMode: Text.Wrap
                        font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                    }

                    InputField {
                        textInput: input
                        readonly property string themeScope: "dialog.field"
                        readonly property string themeLabel: "Text field"
                        visible: prompt.mode === "prompt"
                        width: parent.width
                        height: 28
                        radius: (Theme.radii.input < 0 ? height / 2 : Theme.radii.input)
                        TextInput {
                            id: input
                            anchors.fill: parent
                            anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                            verticalAlignment: TextInput.AlignVCenter
                            color: Theme.text
                            clip: true
                            font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                            onAccepted: prompt.accept()
                            Keys.onEscapePressed: prompt.reject()
                        }
                    }

                    Row {
                        readonly property string themeScope: "dialog.check"
                        readonly property string themeLabel: "Checkbox"
                        visible: prompt.checkLabel.length > 0
                        spacing: Theme.gap(8)
                        MToggle {
                            id: askAgain
                            checked: prompt.checkValue
                            onToggled: (v) => prompt.checkValue = v
                        }
                        InkText {
                            anchors.verticalCenter: askAgain.verticalCenter
                            text: prompt.checkLabel
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                    }

                    Row {
                        anchors.right: parent.right
                        spacing: Theme.gap(8)
                        component DlgBtn: PushButton { pad: 24; fontSize: 12 }
                        DlgBtn { objectName: "promptCancel"; label: prompt.cancelLabel; onClicked: prompt.cancelButton()
                                 readonly property string themeScope: "dialog.cancel"
                                 readonly property string themeLabel: "Cancel" }
                        DlgBtn { objectName: "promptOk"; label: prompt.okLabel; accent: true; onClicked: prompt.accept()
                                 readonly property string themeScope: "dialog.ok"
                                 readonly property string themeLabel: "OK" }
                    }
                }
            }
        }
    }
}
