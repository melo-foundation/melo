import QtQuick
import QtQuick.Window
import ".."

// A fill kind's own options (a grain, a pitch, the horizon) beyond speed, scale
// and angle, built from the kind's table in Theme. A window rather than a row in
// the picker: up to eight per kind would push OK off the bottom.
MeloWindow {
    id: fs
    property var picker: null
    heading: picker ? Theme.sourceName(picker.sourceMode) : ""
    title: "melo fill settings"
    flags: Qt.Dialog | Qt.FramelessWindowHint   // a child window: above its parent, no taskbar entry
    minimumWidth: Theme.sp(260)
    minimumHeight: Theme.ctl(90)

    readonly property var options: picker ? Theme.fillOptions(picker.sourceMode) : []
    readonly property bool image: picker !== null && picker.sourceMode === "image"
    // the body's edge: the tool-window inset, `pad` the vertical one for the height sums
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
    // One size while open: every option's row counted, shown or waiting on another, so a
    // toggle that brings rows in or out leaves the window as it is
    function fitHeight() {
        const all = image ? rows.implicitHeight
                          : options.length * Theme.ctl(24) + Math.max(0, options.length - 1) * rows.spacing
        height = Math.max(minimumHeight, Math.round(chromeHeight + Math.max(rows.implicitHeight, all) + pad + padB))
    }
    property bool settling: false
    Timer { id: settleEnd; interval: 300; onTriggered: fs.settling = false }
    onVisibleChanged: if (visible) { settling = true; settleEnd.restart() }
    // a kind with nothing of its own has nothing to show, and the picker
    // going away takes this with it
    onOptionsChanged: if (visible && options.length === 0) visible = false
    // Follow the content. A Column's implicitHeight is a layout result, so
    // reading it in the same turn the window is opened gives the height of a
    // column that has not been laid out — the window comes up at its minimum
    // and stays there.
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
        Repeater {
            model: fs.image ? [] : fs.options
            Item {
                id: optRow
                required property var modelData
                objectName: "fillOption_" + modelData.name
                readonly property real amount: fs.picker ? fs.picker.optionOf(modelData.name) : 0
                function apply(v) { if (fs.picker) fs.picker.setOption(modelData.name, v) }
                // A row shows when the option it waits on says so: `when` names
                // one option and the value it has to hold
                readonly property bool shown: {
                    const w = modelData.when
                    if (!w || !fs.picker) return true
                    for (const k in w) if (Math.round(fs.picker.optionOf(k)) !== w[k]) return false
                    return true
                }
                readonly property bool isToggle: Theme.isList(modelData.toggle)
                visible: shown
                width: rows.width
                height: shown ? Theme.ctl(24) : 0
                InkText {
                    id: optName
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(72)
                    text: optRow.modelData.label
                    ink: "textDim"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                InkText {
                    id: optVal
                    visible: !optRow.isToggle
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.right: parent.right
                    width: Theme.sp(48)
                    horizontalAlignment: Text.AlignRight
                    // an integer step is an integer: 48 pixels, not 48.00
                    text: (optRow.modelData.zero !== undefined && optRow.amount === 0 ? optRow.modelData.zero
                        : optRow.modelData.step >= 1 ? String(Math.round(optRow.amount))
                                                     : optRow.amount.toFixed(2))
                        + (optRow.modelData.unit !== undefined ? optRow.modelData.unit : "")
                    ink: "textDim"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                // A toggle: two words, the one held lit
                ChoiceStrip {
                    visible: optRow.isToggle
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.right: parent.right
                    model: optRow.isToggle ? optRow.modelData.toggle : []
                    prefix: "fillToggle_" + optRow.modelData.name + "_"
                    value: optRow.isToggle ? optRow.modelData.toggle[Math.round(optRow.amount)] || "" : ""
                    onPicked: (choice, index) => optRow.apply(index)
                }
                MSlider {
                    visible: !optRow.isToggle
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.left: optName.right
                    anchors.leftMargin: Theme.gap(8)
                    anchors.right: optVal.left
                    anchors.rightMargin: Theme.gap(8)
                    // a toggle row has no range; the slider it hides still binds
                    from: optRow.isToggle ? 0 : optRow.modelData.from
                    to: optRow.isToggle ? 1 : optRow.modelData.to
                    step: optRow.isToggle ? 1 : optRow.modelData.step
                    value: optRow.amount
                    onLiveChanged: optRow.apply(live)
                    onCommitted: (v) => optRow.apply(v)
                }
            }
        }
    }
}
