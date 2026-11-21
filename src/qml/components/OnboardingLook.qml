import QtQuick
import QtQuick.Window
import ".."
import "appearance"
import "onboarding.js" as Onboarding
import "appearance/presetrows.js" as Rows

// First run's theme rows: the built-ins as tiles, then Mode, the colour
// swatches and Transparency, picked through ThemeBackend as Appearance picks
// them. Mode shows only on a theme with both kinds.
Column {
    id: look
    property var backend: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
    // the Transparency list opens in it (a DropMenu)
    property var menu: null
    property real labelW: Theme.ctl(96)
    property real rowH: Theme.ctl(30)
    spacing: Theme.gap(6)

    readonly property var themes: backend ? Onboarding.lookThemes(backend.themes) : []
    readonly property var colours: backend ? backend.colourPresets : []
    readonly property var glass: backend ? backend.transparencyPresets : []

    readonly property real tileGap: Theme.gap(10)
    readonly property int ring: 2
    readonly property real tileW: Math.max(1, Math.floor((width - 2 * ring - (Math.max(1, themes.length) - 1) * tileGap)
                                                         / Math.max(1, themes.length)))
    readonly property real tileH: Math.round(tileW * 150 / 240)
    FontMetrics { id: labelFm; font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
    FontMetrics { id: valueFm; font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
    readonly property real swatchRowH: Math.max(rowH, Math.ceil(labelFm.height + Theme.gap(2) + valueFm.height))
    // every row shown: the window keeps this height, so a theme with fewer rows
    // leaves the room below them
    // past what fits beside the label the swatches wrap into even lines, as in Settings
    readonly property real cellW: Theme.ctl(32) + Theme.gap(4)
    readonly property int room: Math.max(1, Math.floor((width - labelW - Theme.gap(8) + Theme.gap(4)) / cellW))
    function columnsFor(n) { return n > room ? Math.ceil(n / Math.ceil(n / room)) : 0 }
    function swatchRowHFor(n) {
        const lines = Math.max(1, Math.ceil(n / room))
        return Math.max(swatchRowH, lines * Theme.ctl(24) + (lines - 1) * Theme.gap(4) + Theme.gap(4))
    }
    readonly property real colourRowsH: {
        let h = 0
        for (let i = 0; i < Rows.count(colours); i++)
            h += swatchRowHFor(Rows.listOf(colours, Rows.head(colours, i).kind).length)
        return Math.max(h, 2 * swatchRowH)
    }
    readonly property real fullHeight: rowH + tileRow.height + rowH + colourRowsH + swatchRowH + 5 * spacing

    function pickTheme(id) {
        if (backend && id !== backend.activeId) backend.setActive(id)
    }
    function openTransparency(head) {
        if (!menu) return
        const p = head.mapToItem(null, 0, head.height + 2)
        menu.openAt(head.Window.window, p.x, p.y, look.glass.map((x) => ({
            label: x.name, check: x.id === look.backend.wornTransparency,
            act: () => look.backend.pickTransparency(x.id),
        })), head)
    }

    component Label: InkText {
        ink: "text"
        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
    }

    Item {
        objectName: "presetRow:theme"
        readonly property string themeScope: "onboarding.theme"
        readonly property string themeLabel: "Theme"
        width: look.width
        height: look.rowH
        Label { anchors.verticalCenter: parent.verticalCenter; text: "Theme" }
    }
    // in a fixed order: a pick marks its tile and moves none
    Item {
        id: tileRow
        width: look.width
        height: look.tileH + Theme.sp(22) + look.ring
        Repeater {
            model: look.themes
            ThemeTile {
                required property var modelData
                required property int index
                x: look.ring + index * (look.tileW + look.tileGap)
                y: look.ring
                themeId: String(modelData.id)
                name: String(modelData.name)
                current: !!look.backend && themeId === look.backend.activeId
                tileW: look.tileW
                tileH: look.tileH
                onClicked: look.pickTheme(themeId)
            }
        }
    }
    Item {
        objectName: "presetRow:mode"
        readonly property string themeScope: "onboarding.mode"
        readonly property string themeLabel: "Mode"
        visible: Rows.bothKinds(look.colours)
        width: look.width
        height: look.rowH
        Label { anchors.verticalCenter: parent.verticalCenter; text: "Mode" }
        ModeSegment {
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            value: look.backend ? look.backend.colourMode : "auto"
            onPicked: (v) => look.backend.colourMode = v
        }
    }
    Repeater {
        model: Rows.count(look.colours)
        Item {
            id: swatchRow
            required property int index
            readonly property var rowHead: Rows.head(look.colours, index)
            readonly property string kind: rowHead.kind
            readonly property var list: Rows.listOf(look.colours, kind)
            readonly property string pick: look.backend ? Rows.pickOf(look.backend, kind) : ""
            readonly property string value: look.backend ? Rows.shown(list, pick) : ""
            objectName: "presetRow:" + (kind || "colours")
            visible: list.length > 0
            width: look.width
            height: look.swatchRowHFor(list.length)
            Column {
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width - swatches.width - Theme.gap(8)
                spacing: Theme.gap(2)
                Label { width: parent.width; elide: Text.ElideRight; text: swatchRow.rowHead.label }
                InkText {
                    width: parent.width
                    text: swatchRow.value
                    ink: "textFaint"
                    elide: Text.ElideRight
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
            }
            PresetSwatches {
                id: swatches
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                columns: look.columnsFor(swatchRow.list.length)
                presets: swatchRow.list
                current: swatchRow.pick
                onPicked: (id) => Rows.pick(look.backend, swatchRow.kind, swatchRow.list, id)
            }
        }
    }
    // segments, or a list past four presets; Custom under the name keeps the worn one marked
    Item {
        id: glassRow
        objectName: "presetRow:transparency"
        readonly property string themeScope: "onboarding.transparency"
        readonly property string themeLabel: "Transparency"
        readonly property var options: Rows.options(look.glass)
        readonly property bool segments: Rows.segmentsFit(look.glass)
        readonly property string value: segments && look.backend && look.backend.transparencyCustom ? "Custom" : ""
        visible: look.glass.length > 0
        width: look.width
        height: look.swatchRowH
        Column {
            anchors.verticalCenter: parent.verticalCenter
            width: parent.width - (glassRow.segments ? glassSeg.width : glassHead.width) - Theme.gap(8)
            spacing: Theme.gap(2)
            Label { width: parent.width; elide: Text.ElideRight; text: "Transparency" }
            InkText {
                width: parent.width
                visible: text.length > 0
                text: glassRow.value
                ink: "textFaint"
                elide: Text.ElideRight
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
        }
        SegmentPick {
            id: glassSeg
            objectName: "transparencySegment"
            key: "transparency"
            visible: glassRow.segments
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            options: glassRow.segments ? glassRow.options : []
            value: look.backend ? look.backend.wornTransparency : ""
            onPicked: (v) => look.backend.pickTransparency(v)
        }
        SelectHead {
            id: glassHead
            objectName: "transparencyPick"
            visible: !glassRow.segments
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            width: parent.width - look.labelW
            label: !look.backend ? "" : look.backend.transparencyCustom ? "Custom"
                 : Rows.nameOf(look.glass, look.backend.wornTransparency)
            menu: look.menu
            onClicked: look.openTransparency(glassHead)
        }
    }
}
