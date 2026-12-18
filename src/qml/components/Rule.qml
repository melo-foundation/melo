import QtQuick
import ".."
import "attach.js" as Attach

Rectangle {
    id: rule
    property string role: "divider"
    readonly property var r: Theme.role(role)
    readonly property bool filled: Theme.layered(r)
    color: filled ? "transparent" : Theme[role]
    onFilledChanged: Attach.sync(rule, filled, "RuleFill.qml", "ruleFill")
    Component.onCompleted: if (filled) Attach.sync(rule, true, "RuleFill.qml", "ruleFill")
}
