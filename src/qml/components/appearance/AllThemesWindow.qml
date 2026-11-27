import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "themeprefs.js" as Prefs

// Every theme in one place: find by name, narrow by light or dark, mine or
// built in, see-through or not, favourites; a click wears it and the window stays.
MeloWindow {
    id: all
    objectName: "allThemesWindow"
    title: "melo themes"
    heading: "Themes"
    themeScope: "settings"
    resizable: true
    minimumWidth: Theme.sp(380)
    minimumHeight: Theme.sp(320)
    property var hostWindow: null
    property string search: ""
    property string tone: "all"        // all, light, dark
    property string origin: "all"      // all, mine, builtIn
    property string see: "all"         // all, glass
    property string fav: "all"         // all, favourites
    property string order: typeof Settings !== "undefined" ? String(Settings.uiGet("allThemesSort", "name")) : "name"
    // what each theme is, read once per open: its window's lightness and alpha
    property var kinds: ({})
    function readKinds() {
        const out = ({})
        for (const t of ThemeBackend.themes) out[t.id] = Prefs.kindOf(ThemeBackend.themeLook(t.id))
        kinds = out
    }
    readonly property bool hasGlass: { for (const k in kinds) if (kinds[k].glass) return true; return false }
    property int prefsGen: 0
    Connections {
        target: typeof Settings !== "undefined" ? Settings : null
        function onChanged() { all.prefsGen++ }
    }
    readonly property var favourites: (all.prefsGen, Prefs.favourites(typeof Settings !== "undefined" ? Settings : null))
    readonly property var recents: (all.prefsGen, Prefs.recents(typeof Settings !== "undefined" ? Settings : null))
    function setOrder(v) {
        order = v
        if (typeof Settings !== "undefined") Settings.uiSet("allThemesSort", v)
    }
    readonly property var shownThemes: {
        const n = all.search.trim().toLowerCase()
        const filtered = ThemeBackend.themes.filter(t => {
            const k = all.kinds[t.id] || ({ light: false, glass: false })
            if (n.length && String(t.name).toLowerCase().indexOf(n) < 0) return false
            if (all.tone === "light" && !k.light) return false
            if (all.tone === "dark" && k.light) return false
            if (all.origin === "mine" && t.builtIn) return false
            if (all.origin === "builtIn" && !t.builtIn) return false
            if (all.see === "glass" && !k.glass) return false
            if (all.fav === "favourites" && all.favourites.indexOf(t.id) < 0) return false
            return true
        })
        return Prefs.sorted(filtered, all.order, all.recents)
    }

    // the Take parts panel for a theme, as its tile's menu opens it
    function takeParts(id) { take.begin(id) }
    function openBeside(host) {
        hostWindow = host
        transientParent = host
        readKinds()
        const kept = typeof Settings !== "undefined" ? Settings.uiGet("allThemesSize", null) : null
        const sw = Screen.desktopAvailableWidth > 0 ? Screen.desktopAvailableWidth - Theme.gap(24) : 100000
        const sh = Screen.desktopAvailableHeight > 0 ? Screen.desktopAvailableHeight - Theme.gap(24) : 100000
        width = Math.min(sw, kept && kept.w > 0 ? kept.w : Math.round(Theme.sp(760)))
        height = Math.min(sh, kept && kept.h > 0 ? kept.h : Math.round(Theme.sp(620)))
        if (host) { x = host.x + host.width + Theme.gap(8); y = host.y }
        openWindow()
        searchField.forceActiveFocus()
    }
    // closed while parts are shown: as Cancel
    onVisibleChanged: if (!visible && take.visible) take.finish(false)
    onWidthChanged: if (visible) keep.restart()
    onHeightChanged: if (visible) keep.restart()
    Timer {
        id: keep; interval: 400
        onTriggered: if (typeof Settings !== "undefined") Settings.uiSet("allThemesSize", ({ w: Math.round(all.width), h: Math.round(all.height) }))
    }
    Timer { id: refocus; interval: 300; onTriggered: if (all.visible) all.requestActivate() }

    // headerGrid: the search, the choices and the tiles are one grid ruled at gridRule, butting the frame
    readonly property bool grid: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    // a row of options, one chosen; in the grid each a cell sharing its rules
    component Choice: Row {
        id: ch
        property var options: []        // [{ v, l }]
        property string value
        signal chose(string v)
        spacing: all.grid ? -all.rule : 0
        Repeater {
            model: ch.options
            PushButton {
                required property var modelData
                objectName: "filter:" + modelData.v
                height: all.grid ? Theme.ctl(24) + 2 * all.rule : Theme.ctl(24); fontSize: 11
                radius: all.grid ? 0 : (Theme.radii.button < 0 ? height / 2 : Theme.radii.button)
                borderWidth: all.grid ? all.rule : link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
                pad: all.grid ? 24 : 16
                label: modelData.l
                active: ch.value === modelData.v
                onClicked: ch.chose(modelData.v)
            }
        }
    }

    Item {
        parent: all.body
        anchors.fill: parent
        anchors.margins: all.grid ? 0 : Theme.gap(10)
        Column {
            id: head
            // over the tiles' top rules, which share its bottom one
            z: all.grid ? 1 : 0
            width: parent.width
            spacing: all.grid ? -all.rule : Theme.gap(8)
            InputField {
                searchBox: true
                textInput: searchField
                // in the grid a cell from the title bar to the choices, under the frame at the sides
                x: all.grid ? -all.rule : 0
                width: parent.width + (all.grid ? 2 * all.rule : 0); height: Theme.ctl(28) + (all.grid ? 2 * all.rule : 0)
                radius: Theme.radii.medium
                Icon { x: Theme.gap(8) + (all.grid ? all.rule : 0); anchors.verticalCenter: parent.verticalCenter; name: "search"; size: Theme.glyph(13); ink: "textFaint" }
                TextInput {
                    id: searchField
                    objectName: "themeSearch"
                    anchors.fill: parent
                    anchors.leftMargin: Theme.gap(28) + (all.grid ? all.rule : 0); anchors.rightMargin: Theme.gap(8)
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    clip: true
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    onTextChanged: function() { all.search = searchField.text }
                    Keys.onEscapePressed: all.visible = false
                }
                // the placeholder step, where the ramp names one
                InkText { x: Theme.gap(28) + (all.grid ? all.rule : 0); anchors.verticalCenter: parent.verticalCenter; visible: searchField.text.length === 0
                          text: "Search"; ink: "textFaint"
                          font { pixelSize: Theme.fs(12); family: Theme.fontFamily
                                 capitalization: Theme.stepSet("placeholder") ? Theme.step("placeholder@12").caps : Font.MixedCase
                                 weight: Theme.stepSet("placeholder") ? Theme.fw(Font.Normal, "placeholder@12") : Font.Normal
                                 letterSpacing: Theme.stepSet("placeholder") ? Theme.stepTracking("placeholder@12", Theme.fs(12)) : 0 } }
            }
            Flow {
                id: choices
                // in the grid: the cells butt each other and the frame; its rules run the window's width
                x: all.grid ? -all.rule : 0
                width: parent.width + (all.grid ? all.rule : 0)
                spacing: all.grid ? -all.rule : Theme.gap(12)
                Choice { options: [{ v: "all", l: "All" }, { v: "light", l: "Light" }, { v: "dark", l: "Dark" }]
                         value: all.tone; onChose: (v) => all.tone = v }
                Choice { options: [{ v: "all", l: "All" }, { v: "mine", l: "Mine" }, { v: "builtIn", l: "Built-in" }]
                         value: all.origin; onChose: (v) => all.origin = v }
                Choice { options: [{ v: "all", l: "All" }, { v: "favourites", l: "Favourites" }]
                         value: all.fav; onChose: (v) => all.fav = v }
                Choice { visible: all.hasGlass
                         options: [{ v: "all", l: "All" }, { v: "glass", l: "Glass" }]
                         value: all.see; onChose: (v) => all.see = v }
                Choice { options: [{ v: "name", l: "Name" }, { v: "newest", l: "Newest" },
                                   { v: "oldest", l: "Oldest" }, { v: "recent", l: "Recent" }]
                         value: all.order; onChose: (v) => all.setOrder(v) }
            }
        }
        // in the grid: the choices' row ruled under its whole width
        Rectangle { visible: all.grid; z: 2; x: -all.rule; y: head.height - all.rule
                    width: parent.width + 2 * all.rule; height: all.rule
                    color: Theme.roleColour(Theme.scoped("border", head)) }
        ThemeGrid {
            id: allGrid
            objectName: "allThemesGrid"
            anchors.top: head.bottom; anchors.topMargin: all.grid ? -all.rule : Theme.gap(10)
            // the outer half-gaps outside the margins: tiles line up with the search field;
            // in the grid the tiles are cells sharing their rules, the outer ones the frame's
            anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
            anchors.leftMargin: all.grid ? -all.rule : -gap / 2; anchors.rightMargin: all.grid ? 0 : -gap / 2
            ruled: all.grid ? all.rule : 0
            height: parent.height - head.height - Theme.gap(10)
            themes: all.shownThemes
            currentId: ThemeBackend.activeId
            dirty: ThemeBackend.dirty
            pinnable: true
            pins: all.favourites
            onPinToggled: (id) => Prefs.toggleFavourite(Settings, id)
            // wearing a theme rebuilds the other windows' glass and can take
            // the focus: this one keeps it, so typing and Esc stay here
            onPickRequested: (id) => { AppearanceDraft.pick(id, allChoice); refocus.restart() }
            onMenuRequested: (id, at, point) => {
                const p = point ? at.mapToItem(null, point.x, point.y) : at.mapToItem(null, 0, at.height + 2)
                const rows = AppearanceDraft.tileRows(id, allChoice, (t) => take.begin(t), all.favourites.indexOf(id) >= 0,
                                                      (t) => Prefs.toggleFavourite(Settings, t))
                // wearing or taking moves the glass and can take the focus: this window keeps it
                const keep = (r) => {
                    if (r.act) { const a = r.act; r.act = () => { a(); refocus.restart() } }
                    if (r.glyphAct) { const g = r.glyphAct; r.glyphAct = () => { g(); refocus.restart() } }
                }
                for (const r of rows) { keep(r); for (const s of r.rows || []) keep(s) }
                tileMenu.openAt(all, p.x, p.y, rows, point ? null : at)
            }
            onBrowse: (id) => AppearanceDraft.wear(id)
        }
        InkText { anchors.centerIn: allGrid; visible: all.shownThemes.length === 0; text: "No themes"; ink: "textFaint"
                  font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
        ChoiceDialog { id: allChoice }

        // ---- Take parts from a theme: chosen parts shown live on the worn one ----
        Rectangle {
            anchors.fill: parent
            visible: take.visible
            color: "#66000000"
            MouseArea { anchors.fill: parent }
        }
        Surface {
            id: take
            objectName: "takeParts"
            property string from: ""
            property var has: []
            property var chosen: []
            // the parts of it edited, each with its revert glyph
            property var edited: []
            // its colour presets, default first, and the one Colours takes; none under two
            property var palettes: []
            property string chosenPalette: ""
            visible: false
            anchors.centerIn: parent
            width: Math.min(parent.width - Theme.gap(20), Theme.sp(320))
            height: takeCol.implicitHeight + Theme.gap(24)
            radius: Theme.radii.large
            role: "dialog"
            borderRole: "border"; borderWidth: 1
            readonly property var labels: AppearanceDraft.partLabels
            function begin(id) {
                from = id; has = ThemeBackend.partsOfTheme(id); chosen = []; edited = AppearanceDraft.editedOf(id)
                const list = ThemeBackend.colourPresetsOf(id)
                palettes = list.length > 1 ? list : []
                chosenPalette = palettes.length ? palettes[0].id : ""
                visible = true
            }
            function taken() { return chosen.map(p => p === "palette" && chosenPalette.length ? "palette:" + chosenPalette : p) }
            function toggle(part, on) {
                const c = chosen.filter(p => p !== part)
                if (on) c.push(part)
                chosen = c
                preview()
            }
            // shown once the theme's pictures are decoded
            function preview() {
                const f = from, t = taken()
                AppearanceDraft.whenReady(f, "Previewing", () => ThemeBackend.previewTakeParts(f, t), "take")
            }
            // picking a palette takes Colours in it
            function pickPalette(id) {
                chosenPalette = id
                if (chosen.indexOf("palette") < 0) toggle("palette", true)
                else preview()
            }
            // the preview ends, the part goes back, the preview is taken again over it
            function revert(part) {
                AppearanceDraft.cancelReady()
                ThemeBackend.endTakeParts(false, from, [])
                ThemeBackend.revertPart(from, part)
                edited = AppearanceDraft.editedOf(from)
                has = ThemeBackend.partsOfTheme(from)
                if (chosen.length) preview()
            }
            function finish(apply) {
                const f = from, t = taken()
                visible = false
                chosen = []
                if (!apply) { AppearanceDraft.cancelReady(); ThemeBackend.endTakeParts(false, f, t); return }
                AppearanceDraft.whenReady(f, "Taking", () => ThemeBackend.endTakeParts(true, f, t))
            }
            Column {
                id: takeCol
                x: Theme.gap(12); y: Theme.gap(12)
                width: parent.width - Theme.gap(24)
                spacing: Theme.gap(6)
                InkText {
                    width: parent.width
                    text: "Take parts from " + (ThemeBackend.themes.find(t => t.id === take.from) || ({ name: "" })).name
                    ink: "text"; elide: Text.ElideRight
                    font { pixelSize: Theme.fs(13); family: Theme.fontFamily; weight: Theme.weightMedium }
                }
                Repeater {
                    model: AppearanceDraft.takeableParts()
                    Row {
                        id: partRow
                        required property string modelData
                        objectName: "takePart:" + modelData
                        readonly property bool there: take.has.indexOf(modelData) >= 0
                        readonly property bool edited: take.edited.indexOf(modelData) >= 0
                        spacing: Theme.gap(8)
                        height: Theme.ctl(26)
                        opacity: there || edited ? 1 : 0.4
                        MToggle { anchors.verticalCenter: parent.verticalCenter; enabled: parent.there
                                  checked: take.chosen.indexOf(parent.modelData) >= 0
                                  onToggled: (v) => take.toggle(parent.modelData, v) }
                        InkText { anchors.verticalCenter: parent.verticalCenter; text: take.labels[parent.modelData] || parent.modelData; ink: "text"
                                  font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
                        IconButton {
                            objectName: "takeRevert:" + parent.modelData
                            anchors.verticalCenter: parent.verticalCenter
                            visible: parent.edited
                            name: "revert"
                            size: Theme.glyph(11)
                            ink: revertHit.containsMouse ? "text" : "textSoft"
                            hovered: revertHit.containsMouse
                            MouseArea { id: revertHit; anchors.fill: parent; hoverEnabled: true
                                        onClicked: take.revert(partRow.modelData) }
                        }
                        SelectHead {
                            id: paletteHead
                            objectName: "takePalette"
                            anchors.verticalCenter: parent.verticalCenter
                            visible: parent.modelData === "palette" && take.palettes.length > 0
                            enabled: parent.there
                            width: Theme.sp(140)
                            label: (take.palettes.find(c => c.id === take.chosenPalette) || ({ name: "" })).name
                            menu: tileMenu
                            onClicked: {
                                const p = paletteHead.mapToItem(null, 0, paletteHead.height + 2)
                                tileMenu.openAt(all, p.x, p.y, take.palettes.map(c => ({ label: String(c.name), check: c.id === take.chosenPalette,
                                                                                         act: () => take.pickPalette(c.id) })), paletteHead)
                            }
                        }
                    }
                }
                Row {
                    anchors.right: parent.right
                    spacing: Theme.gap(6)
                    InkText { anchors.verticalCenter: parent.verticalCenter; ink: "textDim"
                              visible: AppearanceDraft.readying === take.from && AppearanceDraft.readyFrom === "take"
                              text: AppearanceDraft.readyLabel; font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                    PushButton { objectName: "takeCancel"; label: "Cancel"; onClicked: take.finish(false) }
                    PushButton { objectName: "takeApply"; label: "Apply"; accent: true; enabled: take.chosen.length > 0; onClicked: take.finish(true) }
                }
            }
        }
        DropMenu { id: tileMenu }
    }
}
