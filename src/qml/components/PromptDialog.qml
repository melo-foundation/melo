import QtQuick
import ".."

Item {
    id: prompt
    readonly property string themeScope: "dialog"
    readonly property Item themeGround: bodyItem ? bodyItem.panel : null
    anchors.fill: parent
    visible: false
    z: 990

    property string mode: "confirm"
    property string message
    property var cb: null
    property string okLabel: "OK"
    property string cancelLabel: "Cancel"
    property string altLabel: ""
    property bool bare: false
    readonly property real panelHeight: bodyItem ? bodyItem.panel.height : 0
    property string checkLabel: ""
    property bool checkValue: false
    property var groups: []
    property var picks: ({})
    function pick(service, value) {
        const p = Object.assign({}, picks)
        if (value) p[service] = value; else delete p[service]
        picks = p
    }

    function confirmDialog(msg, callback) {
        mode = "confirm"; message = msg; cb = callback
        visible = true
        bodyItem.panel.forceActiveFocus()
    }
    function promptDialog(msg, initial, callback, options, picked) {
        mode = "prompt"; message = msg; cb = callback
        groups = typeof options === "function" ? Qt.binding(options) : (options || [])
        picks = {}
        for (const service in picked || {}) pick(service, String(picked[service]))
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
    function chooseDialog(msg, ok, alt, cancel, check, callback) {
        mode = "choose"; message = msg; cb = callback
        okLabel = ok; altLabel = alt; cancelLabel = cancel; checkLabel = check; checkValue = false
        visible = true
        bodyItem.panel.forceActiveFocus()
    }
    function finish(result) {
        visible = false
        const f = cb; cb = null
        const checked = checkValue
        const picked = picks
        okLabel = "OK"; cancelLabel = "Cancel"; altLabel = ""; checkLabel = ""
        groups = []; picks = {}
        if (f) f(result, checked, picked)
    }
    function accept() { finish(mode === "prompt" ? bodyItem.input.text : mode === "notice" || mode === "choose" ? "ok" : true) }
    function reject() { finish(mode === "prompt" ? null : mode === "notice" ? "ok" : mode === "choose" ? "cancel" : false) }
    function cancelButton() { if (mode === "notice") finish("alt"); else reject() }

    readonly property var bodyItem: body.item
    Loader {
        id: body
        anchors.fill: parent
        active: prompt.visible || !GridUi.releaseClosed
        sourceComponent: Item {
            anchors.fill: parent
            property alias panel: panel
            property alias input: input
            Rectangle {
                anchors.fill: parent
                visible: !prompt.bare
                objectName: "scrim"; color: Theme.scrim
                MouseArea { anchors.fill: parent; onClicked: prompt.reject() }
            }

            Surface {
                id: panel
                anchors.centerIn: parent
                readonly property string themeElement: "dialog"
                readonly property string shadow: "dialog"
                readonly property real padX: Theme.inset("dialog", "left") + Theme.inset("dialog", "right")
                readonly property real fitW: Math.max(Theme.sp(320), Math.min(Theme.sp(560),
                                                      Math.max(col.messageWidth, col.actionsWidth) + padX))
                width: prompt.bare ? parent.width : Math.min(fitW, parent.width - 40)
                height: col.implicitHeight + Theme.inset("dialog", "top") + Theme.inset("dialog", "bottom")
                radius: (Theme.radii.dialog < 0 ? height / 2 : Theme.radii.dialog)
                role: "dialog"
                borderWidth: 1
                borderRole: "border"
                Keys.onReturnPressed: prompt.accept()
                Keys.onEnterPressed: prompt.accept()
                Keys.onEscapePressed: prompt.reject()
                MouseArea { anchors.fill: parent }
                FocusTrap { scope: panel }

                Column {
                    id: col
                    anchors.top: parent.top
                    anchors.topMargin: Theme.inset("dialog", "top")
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.leftMargin: Theme.inset("dialog", "left")
                    anchors.rightMargin: Theme.inset("dialog", "right")
                    spacing: Theme.gap(14)
                    readonly property real messageWidth: messageMetrics.width
                    readonly property real actionsWidth: buttons.implicitWidth
                                                         + (checkRow.visible ? checkRow.implicitWidth + Theme.gap(24) : 0)
                    TextMetrics {
                        id: messageMetrics
                        font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                        text: prompt.message.split("\n").reduce((a, b) => b.length > a.length ? b : a, "")
                    }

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

                    Column {
                        objectName: "promptChoices"
                        readonly property string themeScope: "dialog.choice"
                        readonly property string themeLabel: "Choice"
                        visible: prompt.mode === "prompt" && prompt.groups.some((g) => g.choices.length > 1)
                        width: parent.width
                        spacing: Theme.gap(10)
                        Repeater {
                            model: prompt.groups
                            Column {
                                id: group
                                required property var modelData
                                objectName: "promptChoiceRow:" + modelData.service
                                visible: modelData.choices.length > 1
                                width: parent.width
                                spacing: Theme.gap(6)
                                InkText {
                                    objectName: "promptChoiceLabel"
                                    text: group.modelData.label
                                    ink: "text"
                                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                                }
                                Flow {
                                    width: parent.width
                                    spacing: Theme.gap(4)
                                    Repeater {
                                        model: group.modelData.choices
                                        SelectTab {
                                            id: choiceTab
                                            required property var modelData
                                            objectName: "promptChoice:" + group.modelData.service + ":" + modelData.label
                                            label: modelData.label
                                            style: Theme.toggles
                                            active: (prompt.picks[group.modelData.service] || "") === String(modelData.value)
                                            hover: choiceMa.containsMouse; pressed: choiceMa.pressed
                                            activeFocusOnTab: true
                                            Keys.onSpacePressed: prompt.pick(group.modelData.service, String(choiceTab.modelData.value))
                                            fontSize: 11
                                            weight: Theme.weightMedium
                                            height: Theme.sp(24)
                                            MouseArea {
                                                id: choiceMa
                                                anchors.fill: parent
                                                hoverEnabled: true
                                                onClicked: prompt.pick(group.modelData.service, String(choiceTab.modelData.value))
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    Item {
                        width: parent.width
                        height: Math.max(buttons.height, checkRow.visible ? checkRow.height : 0)
                        Row {
                            id: checkRow
                            readonly property string themeScope: "dialog.check"
                            readonly property string themeLabel: "Checkbox"
                            visible: prompt.checkLabel.length > 0
                            anchors.left: parent.left
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(8)
                            MToggle {
                                id: askAgain
                                objectName: "promptCheck"
                                forceBox: true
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
                            id: buttons
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(8)
                            component DlgBtn: PushButton { pad: 24; fontSize: 12 }
                            DlgBtn { objectName: "promptCancel"; label: prompt.cancelLabel; onClicked: prompt.cancelButton()
                                     readonly property string themeScope: "dialog.cancel"
                                     readonly property string themeLabel: "Cancel" }
                            DlgBtn { objectName: "promptAlt"; visible: prompt.mode === "choose"; label: prompt.altLabel
                                     onClicked: prompt.finish("alt")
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
}
