import QtQuick
import ".."
import "../.."

// An in-window modal for the draft: a message and any number of buttons,
// or a name to type. ask(msg, labels, cb(index)); prompt(msg, initial,
// cb(text|null)); promptMode(msg, initial, mode, cb(text|null, mode)) adds
// Light/Dark; error(msg) shows under the field and keeps it open.
// Escape and an outside click choose the last button (Cancel).
Item {
    id: dlg
    readonly property string themeScope: "dialog"
    readonly property Item themeGround: panel
    objectName: "choiceDialog"
    anchors.fill: parent
    visible: false
    z: 995

    property string message
    property var labels: []
    property bool asking: false   // a name field
    property string problem: ""
    property string mode: ""      // light or dark: a Mode row under the name
    property var cb: null

    function ask(msg, ls, callback) {
        message = msg; labels = ls; asking = false; problem = ""; mode = ""; cb = callback
        visible = true
        panel.forceActiveFocus()
    }
    function promptMode(msg, initial, kind, callback) {
        prompt(msg, initial, callback)
        mode = kind === "light" ? "light" : "dark"
    }
    function prompt(msg, initial, callback) {
        message = msg; labels = ["Cancel", "Save"]; asking = true; problem = ""; mode = ""; cb = callback
        field.text = initial || ""
        visible = true
        field.forceActiveFocus()
        field.selectAll()
    }
    function error(msg) { problem = msg; visible = true; field.forceActiveFocus() }
    function choose(i) {
        const f = cb
        visible = false
        if (!f) return
        if (asking) { cb = null; f(i === 1 ? field.text : null, mode); if (problem.length) cb = f; return }
        cb = null
        f(i)
    }
    function cancel() { choose(asking ? 0 : labels.length - 1) }
    function accept() { choose(asking ? 1 : 0) }

    Rectangle {
        anchors.fill: parent
        color: Qt.rgba(0, 0, 0, 0.5)
        MouseArea { anchors.fill: parent; onClicked: dlg.cancel() }
    }
    Surface {
        id: panel
        anchors.centerIn: parent
        width: Math.min(420, parent.width - 40)
        height: col.implicitHeight + Theme.inset("dialog", "top") + Theme.inset("dialog", "bottom")
        radius: Theme.radiusLg
        role: "dialog"
        borderWidth: 1
        borderRole: "border"
        Keys.onReturnPressed: dlg.accept()
        Keys.onEnterPressed: dlg.accept()
        Keys.onEscapePressed: dlg.cancel()
        MouseArea { anchors.fill: parent }
        Column {
            id: col
            anchors.verticalCenter: parent.verticalCenter
            anchors.left: parent.left; anchors.right: parent.right
            anchors.leftMargin: Theme.inset("dialog", "left")
            anchors.rightMargin: Theme.inset("dialog", "right")
            spacing: Theme.gap(14)
            InkText {
                readonly property string themeScope: "choice.message"
                readonly property string themeLabel: "Message"
                width: parent.width
                text: dlg.message
                ink: "text"
                wrapMode: Text.Wrap
                font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
            }
            Surface {
                readonly property string themeScope: "choice.field"
                readonly property string themeLabel: "Text field"
                visible: dlg.asking
                width: parent.width; height: 28
                radius: Theme.radiusMd
                role: field.activeFocus ? "inputFocus" : "input"
                borderWidth: 1
                borderRole: field.activeFocus ? "borderStrong" : "border"
                TextInput {
                    id: field
                    objectName: "choiceField"
                    anchors.fill: parent
                    anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    clip: true
                    selectByMouse: true
                    font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                    onAccepted: dlg.accept()
                    onTextChanged: dlg.problem = ""
                    Keys.onEscapePressed: dlg.cancel()
                }
            }
            Item {
                visible: dlg.mode.length > 0
                width: parent.width; height: modePick.height
                InkText {
                    readonly property string themeScope: "choice.message"
                    readonly property string themeLabel: "Message"
                    anchors.verticalCenter: parent.verticalCenter
                    text: "Mode"
                    ink: "text"
                    font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                }
                SegmentPick {
                    id: modePick
                    objectName: "choiceMode"
                    readonly property string themeScope: "choice.mode"
                    readonly property string themeLabel: "Mode"
                    key: "choiceMode"
                    anchors.right: parent.right
                    options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]
                    value: dlg.mode
                    onPicked: (v) => dlg.mode = v
                }
            }
            InkText {
                readonly property string themeScope: "choice.problem"
                readonly property string themeLabel: "Problem"
                visible: dlg.problem.length > 0
                width: parent.width
                text: dlg.problem
                ink: "danger"
                wrapMode: Text.Wrap
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            Row {
                anchors.right: parent.right
                spacing: Theme.gap(8)
                Repeater {
                    model: dlg.labels
                    PushButton {
                        required property string modelData
                        required property int index
                        objectName: "choice:" + modelData
                        pad: 24; fontSize: 12
                        label: modelData
                        accent: dlg.asking ? index === 1 : index === 0
                        danger: modelData === "Discard"
                        onClicked: dlg.choose(index)
                    }
                }
            }
        }
    }
}
