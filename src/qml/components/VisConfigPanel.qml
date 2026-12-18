import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

Window {
    id: panel
    PickHost { }
    property bool held: false
    flags: (held ? Qt.ToolTip : Qt.Popup) | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: Math.max(260, Math.ceil(Theme.inset("panel", "left") + Theme.inset("panel", "right")
                                   + Math.max(120 + Theme.gap(8) + Theme.gap(4) + Math.max(beatName.implicitWidth, durName.implicitWidth) + valueRoom.advanceWidth,
                                              Theme.gap(12) + randClickToggle.width + Math.max(lockName.implicitWidth, shuffleName.implicitWidth, randName.implicitWidth))))
    TextMetrics { id: valueRoom; font: beatValue.font; text: "120s" }
    height: Math.max(1, col.implicitHeight + Theme.inset("panel", "top") + Theme.inset("panel", "bottom"))

    function applyGlass() {
        if (!panel.visible) return
        WindowCtl.setBlurRadius((Theme.radii.popover < 0 ? panel.height / 2 : Theme.radii.popover))
        WindowCtl.setBlurBehind(panel, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(panel, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: { if (!visible) closedAt = Date.now(); applyGlass() }
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()
    property double closedAt: 0
    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    function closeIfAway() {
        if (visible && !held && !active && !(transientParent && transientParent.active)) visible = false
    }
    onActiveChanged: Qt.callLater(closeIfAway)
    Connections {
        target: panel.transientParent
        enabled: panel.visible
        function onActiveChanged() { Qt.callLater(panel.closeIfAway) }
        function onWidthChanged() { panel.visible = false }
        function onHeightChanged() { panel.visible = false }
        function onXChanged() { panel.visible = false }
        function onYChanged() { panel.visible = false }
    }
    Connections {
        target: panel.presses
        enabled: panel.visible
        function onWindowPressed(window) { if (window !== panel && !panel.held) panel.visible = false }
    }
    Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"; value: presetSearch.activeFocus; when: panel.visible }

    Surface {
        anchors.fill: parent
        radius: (Theme.radii.popover < 0 ? height / 2 : Theme.radii.popover)
        role: "menu"
        borderWidth: 1
        borderRole: "border"
    }

    property var viz: null
    property bool lock: false
    readonly property var presetHits: {
        const q = presetSearch.text.toLowerCase()
        if (!viz || q.length < 2) return []
        const names = viz.presetNames
        const hits = []
        for (let i = 0; i < names.length && hits.length < 50; ++i)
            if (names[i].toLowerCase().includes(q)) hits.push({ name: names[i], idx: i })
        return hits
    }

    function open(anchor) {
        if (Date.now() - closedAt < 300) return
        lock = Settings.uiGet("visPresetLocked", false) === true
        beatSlider.value = Number(Settings.uiGet("visBeatSensitivity", 1))
        durSlider.value = Number(Settings.uiGet("visPresetDuration", 30))
        shuffleToggle.checked = Settings.uiGet("visShuffle", true) !== false
        randClickToggle.checked = Settings.uiGet("visRandomClick", false) === true
        presetSearch.text = ""
        presetSearch.focus = false
        const host = anchor.Window.window
        const below = anchor.mapToItem(null, anchor.width, anchor.height + Theme.gap(6))
        panel.transientParent = host
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, host,
                                host.x + below.x - panel.width, host.y + below.y, panel.width, panel.height,
                                undefined, host.y + below.y - anchor.height - Theme.gap(12))
        panel.x = p.x
        panel.y = p.y
        visible = true
    }

    component CToggle: MToggle { }
    component CSlider: MSlider { width: 120; height: 20 }

    readonly property bool grid: Theme.headerGrid
    component PRow: Item {
        width: col.width
        height: panel.grid ? 22 + Theme.gap(10) : 22
        Rule { role: "menuRule"; visible: panel.grid; anchors.bottom: parent.bottom; x: -col.x; width: panel.width
                    height: Theme.gridRule }
    }

    component PLabel: InkText {
        anchors.verticalCenter: parent.verticalCenter
        ink: "text"
        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
    }
    component PName: PLabel {
        step: Theme.stepSet("settingsLabel") ? "settingsLabel@12" : ""
        font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(12, "settingsLabel") : Theme.fs(12); family: Theme.fontFamily
               weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@12") : Font.Normal }
    }

    Column {
        id: col
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.leftMargin: Theme.inset("panel", "left"); anchors.rightMargin: Theme.inset("panel", "right")
        anchors.topMargin: Theme.inset("panel", "top"); anchors.bottomMargin: Theme.inset("panel", "bottom")
        spacing: panel.grid ? 0 : Theme.gap(10)

        PRow {
            PName { id: beatName; text: "Beat sensitivity" }
            PLabel {
                id: beatValue
                anchors.right: beatSlider.left; anchors.rightMargin: Theme.gap(8)
                text: (Math.round(beatSlider.shown * 10) / 10) + "×"
                color: Theme.textDim
            }
            CSlider {
                id: beatSlider
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                from: 0.2; to: 3; step: 0.1
                onCommitted: (v) => Settings.uiSet("visBeatSensitivity", Math.round(v * 10) / 10)
            }
        }
        PRow {
            PName { id: lockName; text: "Preset lock" }
            CToggle {
                checked: panel.lock
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                onToggled: (v) => { panel.lock = v; Settings.uiSet("visPresetLocked", v) }
            }
        }
        PRow {
            visible: !panel.lock
            PName { id: durName; text: "Preset duration" }
            PLabel {
                id: durValue
                font.capitalization: Font.MixedCase
                anchors.right: durSlider.left; anchors.rightMargin: Theme.gap(8)
                text: Math.round(durSlider.shown) + "s"
                color: Theme.textDim
            }
            CSlider {
                id: durSlider
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                from: 5; to: 120; step: 5
                onCommitted: (v) => Settings.uiSet("visPresetDuration", Math.round(v))
            }
        }
        PRow {
            visible: !panel.lock
            PName { id: shuffleName; text: "Shuffle presets" }
            CToggle {
                id: shuffleToggle
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                onToggled: (v) => { checked = v; Settings.uiSet("visShuffle", v) }
            }
        }
        PRow {
            PName { id: randName; text: "Random preset on click" }
            CToggle {
                id: randClickToggle
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                onToggled: (v) => { checked = v; Settings.uiSet("visRandomClick", v) }
            }
        }

        Item {
            width: parent.width; height: panel.grid ? 24 + Theme.gap(10) : 24
            InputField {
                searchBox: true
                textInput: presetSearch
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width; height: 24
                radius: Theme.radii.small
                TextInput {
                    id: presetSearch
                    anchors.fill: parent
                    anchors.leftMargin: Theme.gap(8)
                    anchors.rightMargin: Theme.gap(8)
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    clip: true
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    InkText {
                        anchors.verticalCenter: parent.verticalCenter
                        visible: !presetSearch.text
                        text: "Search presets"
                        ink: "textFaint"
                        font: presetSearch.font
                    }
                }
            }
        }
        ListView {
            id: presetList
            visible: count > 0
            width: parent.width
            height: Math.min(count, 6) * 24
            clip: true
            model: panel.presetHits
            readonly property string themeScope: "visualizer.presets"
            WheelScroll { parent: presetList; target: presetList }
            delegate: Surface {
                id: hit
                required property var modelData
                required property int index
                width: ListView.view.width; height: 24
                radius: Theme.radii.small
                role: hitMa.containsMouse ? "hover" : ""
                HoverMark { on: hitMa.containsMouse; fontSize: 11 }
                InkText {
                    font.capitalization: Theme.contentCaps
                    anchors.verticalCenter: parent.verticalCenter
                    x: 6 + Theme.markerColumn; width: parent.width - 12 - Theme.markerColumn
                    elide: Text.ElideRight
                    text: modelData.name
                    ink: hitMa.containsMouse && Theme.scopeHas("textOnHover", "visualizer.presets") ? "textOnHover" : "text"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                Rule { role: "menuRule"; visible: panel.grid && hit.index < panel.presetHits.length - 1; z: 1
                            anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule }
                MouseArea {
                    id: hitMa
                    anchors.fill: parent
                    hoverEnabled: true
                    onClicked: panel.viz.playPresetAt(modelData.idx)
                }
            }
        }
        InkText {
            visible: presetSearch.text.length >= 2 && panel.presetHits.length === 0
            text: "No matches"
            bottomPadding: panel.grid ? Theme.gap(5) : 0
            ink: Theme.emptyInk.length ? Theme.emptyInk : "textFaint"
            step: Theme.stepSet("placeholder") ? "placeholder@11" : ""
            font { pixelSize: Theme.stepSet("placeholder") ? Theme.fs(11, "placeholder") : Theme.fs(11); family: Theme.fontFamily
                   weight: Theme.stepSet("placeholder") ? Theme.fw(Font.Normal, "placeholder@11") : Font.Normal }
        }
    }
}
