import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "screenfit.js" as ScreenFit

// Visualizer config popover (projectM knobs).
// Controls hold their own state, loaded in open(): a binding to Settings.uiGet()
// is a plain call and never re-evaluates. Writes go through uiSet; Settings.changed()
// re-applies to the engine (applyVisSettings in Main).
// A Window, not an Item: compositor blur applies per surface.
Window {
    id: panel
    PickHost { }   // the appearance editor picks in this window
    // held open for a screenshot: a non-grabbing popup, as DropMenu's
    property bool held: false
    flags: (held ? Qt.ToolTip : Qt.Popup) | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    // 260, or wider where a row's name would run into its value or toggle (a mono font, capitals)
    width: Math.max(260, Math.ceil(Theme.inset("panel", "left") + Theme.inset("panel", "right")
                                   + Math.max(120 + Theme.gap(8) + Theme.gap(4) + Math.max(beatName.implicitWidth, durName.implicitWidth) + valueRoom.advanceWidth,
                                              Theme.gap(12) + randClickToggle.width + Math.max(lockName.implicitWidth, shuffleName.implicitWidth, randName.implicitWidth))))
    // the widest value either slider shows
    TextMetrics { id: valueRoom; font: beatValue.font; text: "120s" }
    // as tall as its rows plus the panel inset above and below
    height: Math.max(1, col.implicitHeight + Theme.inset("panel", "top") + Theme.inset("panel", "bottom"))

    // The height is bound to the content and settles a frame after show, so
    // the glass follows the size rather than being applied once on show —
    // the same reason DropMenu reapplies here.
    function applyGlass() {
        if (!panel.visible) return
        WindowCtl.setBlurRadius((Theme.radii.popover < 0 ? panel.height / 2 : Theme.radii.popover))
        WindowCtl.setBlurBehind(panel, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(panel, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: { if (!visible) closedAt = Date.now(); applyGlass() }
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()
    // clicking away closes it. X11 may never make the panel the focus window, so
    // it closes once neither it nor its window is active, on a press in any other
    // melo window, and when its window changes size or place.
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
    // X11 shortcuts would take Backspace from the search otherwise
    Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"; value: presetSearch.activeFocus; when: panel.visible }

    // the panel's ground: the window itself is transparent
    Surface {
        anchors.fill: parent
        radius: (Theme.radii.popover < 0 ? height / 2 : Theme.radii.popover)
        role: "menu"
        borderWidth: 1
        borderRole: "border"
    }

    property var viz: null   // Visualizer item: presetNames + playPresetAt
    property bool lock: false
    // [{name, idx}] — idx is the PLAYLIST position, kept through filtering
    readonly property var presetHits: {
        const q = presetSearch.text.toLowerCase()
        if (!viz || q.length < 2) return []
        const names = viz.presetNames
        const hits = []
        for (let i = 0; i < names.length && hits.length < 50; ++i)
            if (names[i].toLowerCase().includes(q)) hits.push({ name: names[i], idx: i })
        return hits
    }

    // `anchor` is the gear button; the panel opens right-aligned under it.
    // Window coords ->
    // global: Wayland reports the host at 0,0 so the add is a no-op there; on
    // X11 it contributes the real position.
    function open(anchor) {
        // the press on the gear closed it: that click closes, not reopens
        if (Date.now() - closedAt < 300) return
        lock = Settings.uiGet("visPresetLocked", false) === true
        beatSlider.value = Number(Settings.uiGet("visBeatSensitivity", 1))
        durSlider.value = Number(Settings.uiGet("visPresetDuration", 30))
        shuffleToggle.checked = Settings.uiGet("visShuffle", true) !== false
        randClickToggle.checked = Settings.uiGet("visRandomClick", false) === true
        presetSearch.text = ""
        presetSearch.focus = false   // it takes keys once clicked, not from the last open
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

    // headerGrid: the rows are cells of the menu's grid, ruled frame to frame
    readonly property bool grid: Theme.headerGrid
    component PRow: Item {
        width: col.width
        height: panel.grid ? 22 + Theme.gap(10) : 22
        Rectangle { visible: panel.grid; anchors.bottom: parent.bottom; x: -col.x; width: panel.width
                    height: Theme.gridRule; color: Theme.menuRule }
    }

    component PLabel: InkText {
        anchors.verticalCenter: parent.verticalCenter
        ink: "text"
        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
    }
    // a row's name: the theme's settingsLabel step where it sets one; a value stays a PLabel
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

        // the preset search; under headerGrid a cell of the grid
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
            // its rows are a menu's: the scope takes a menu's hover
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
                // headerGrid: ruled apart, as a menu's rows
                Rectangle { visible: panel.grid && hit.index < panel.presetHits.length - 1; z: 1
                            anchors.bottom: parent.bottom; width: parent.width; height: Theme.gridRule; color: Theme.menuRule }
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
            // in the grid a cell's air below it, as above
            bottomPadding: panel.grid ? Theme.gap(5) : 0
            ink: Theme.emptyInk.length ? Theme.emptyInk : "textFaint"
            step: Theme.stepSet("placeholder") ? "placeholder@11" : ""
            font { pixelSize: Theme.stepSet("placeholder") ? Theme.fs(11, "placeholder") : Theme.fs(11); family: Theme.fontFamily
                   weight: Theme.stepSet("placeholder") ? Theme.fw(Font.Normal, "placeholder@11") : Font.Normal }
        }
    }
}
