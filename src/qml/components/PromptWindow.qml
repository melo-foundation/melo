import QtQuick
import QtQuick.Window
import "appearance"

Window {
    id: pw
    PickHost { }
    flags: Qt.Dialog | Qt.FramelessWindowHint
    color: "transparent"
    width: 380
    height: Math.max(1, dlg.panelHeight)
    title: "melo"
    readonly property bool asking: dlg.visible

    PromptDialog { id: dlg; bare: true }

    function answered(cb) {
        return function () { pw.hide(); if (cb) cb.apply(null, arguments) }
    }
    function shown() { pw.show(); pw.raise(); pw.requestActivate() }
    function askDialog(msg, ok, cancel, check, cb) { dlg.askDialog(msg, ok, cancel, check, answered(cb)); shown() }
    function chooseDialog(msg, ok, alt, cancel, check, cb) { dlg.chooseDialog(msg, ok, alt, cancel, check, answered(cb)); shown() }
}
