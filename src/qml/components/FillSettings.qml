import QtQuick
import QtQuick.Window
import ".."
import "appearance/elements.js" as E

MeloWindow {
    id: fs
    property var picker: null
    heading: picker ? Theme.sourceName(picker.sourceMode) : ""
    title: "melo fill settings"
    flags: Qt.Dialog | Qt.FramelessWindowHint
    minimumWidth: Theme.sp(260)
    minimumHeight: Theme.ctl(90)

    readonly property var options: !picker ? [] : picker.sourceMode === "tint" ? Theme.tintEndOptions
        : picker.sourceMode === "palette" ? Theme.fillOptions("palette").concat([{ name: "pal", label: "colours", swatches: true }])
        : Theme.fillOptions(picker.sourceMode)
    readonly property bool image: picker !== null && picker.sourceMode === "image"
    readonly property real pad: Theme.inset("tool", "top")
    readonly property real padB: Theme.inset("tool", "bottom")
    readonly property real gap: Theme.gap(6)

    function openBeside() {
        applyGlass()
        if (picker && picker.visible) {
            width = Math.max(minimumWidth, Math.round(Theme.sp(300)))
            x = picker.x + picker.width + Theme.gap(8)
            y = picker.y + Theme.gap(8)
        }
        fitHeight()
        visible = true
        requestActivate()
    }
    function fitHeight() {
        const all = image ? rows.implicitHeight
                          : options.length * Theme.ctl(24) + Math.max(0, options.length - 1) * rows.spacing
        height = Math.max(minimumHeight, Math.round(chromeHeight + Math.max(rows.implicitHeight, all) + pad + padB))
    }
    property bool settling: false
    Timer { id: settleEnd; interval: 300; onTriggered: fs.settling = false }
    onVisibleChanged: if (visible) { settling = true; settleEnd.restart() }
    onOptionsChanged: if (visible && options.length === 0) visible = false
    Connections {
        target: fs.visible && fs.settling ? rows : null
        function onImplicitHeightChanged() { fs.fitHeight() }
    }
    Connections {
        target: fs.visible && fs.picker ? fs.picker : null
        function onVisibleChanged() { if (!fs.picker.visible) fs.visible = false }
    }

    Column {
        id: rows
        objectName: "fillSettingsBody"
        parent: fs.body
        anchors.left: parent.left; anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: Theme.inset("tool", "left"); anchors.rightMargin: Theme.inset("tool", "right")
        anchors.topMargin: fs.pad; anchors.bottomMargin: fs.padB
        spacing: Theme.gap(2)
        Loader {
            width: rows.width
            active: fs.image
            visible: active
            sourceComponent: ImageFillSettings { picker: fs.picker }
        }
        FillOptionRows {
            width: rows.width
            visible: !fs.image
            editor: fs.picker
        }
    }
}
