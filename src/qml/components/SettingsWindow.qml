import QtQuick
import QtQuick.Controls as QQC
import ".."
import "shortcuts.js" as SC
import "commands.js" as CMD
import "plugingrants.js" as PG
import "slots.js" as Slots
import "locales.js" as Locales
import "accounts.js" as Accounts
import "appearance"
import "appearance/themeprefs.js" as Prefs
import "appearance/presetrows.js" as PresetRows
import "appearance/stylepick.js" as StylePick
import "bgcontrols.js" as Bg
import "report.js" as Report
import "errortext.js" as ErrorText
import "errorui.js" as ErrorUi
import "sponsorblock.js" as SB

// Settings in a frameless window of its own, 480x520 by default:
// title bar, tab strip, full-width hoverable rows, glass background.
Window {
    id: win
    signal importPaths(var paths)   // Main imports them and opens the metadata editor
    signal guestReset()             // Main reloads Home
    signal editAppearanceRequested()   // Main opens the editor beside melo
    // the worn palette's art in the filter picker, as Look › Media filter's Edit: a theme option that
    // would draw over it goes first to its choice that leaves the palette's own
    function editArt(from) {
        for (const o of ThemeBackend.themeOptions) {
            if (!o.values.some(v => v.media)) continue
            const keep = o.values.find(v => !v.media)
            if (keep && o.value !== keep.value) ThemeBackend.pickOption(o.id, keep.value)
        }
        const mf = Theme.ts.mediaFilter
        const shared = mf !== undefined && mf !== null ? mf : (Theme.mediaShared() || ({ layers: [] }))
        const raw = typeof shared === "object" && shared.layers !== undefined ? shared.layers : shared
        const start = ({ layers: Theme.isList(raw) ? Array.prototype.slice.call(raw) : [raw] })
        const on = Theme.mediaOnOf(shared)
        const filters = (e) => {
            const l = e !== null && typeof e === "object" && e.layers !== undefined ? e.layers : e
            return (Theme.isList(l) ? Array.prototype.slice.call(l) : [l]).filter(x => Theme.isFilter(Theme.sourceOf(x)))
        }
        colorPicker.open(start, ({ filters: true, at: from,
            preview: (e) => e === start ? Theme.endMediaPreview() : Theme.previewMedia("mediaFilter", { layers: filters(e), on: on }),
            commit: (e) => { AppearanceDraft.setKey("mediaFilter", { layers: filters(e), on: on, onv: 2 }); Theme.endMediaPreview() } }))
    }
    property string themeNotice: ""
    property bool themeNoticeBad: false
    property int themeImportTicket: 0
    property string themeImportPath: ""
    readonly property var fadeModes: [ { value: "off", label: "Off" },
                                       { value: "hover", label: "Mouse leaves" },
                                       { value: "focus", label: "Focus leaves" } ]
    signal updateNotesRequested()   // Main opens the update's window
    // A rounded corner is at most half its rectangle's height, so the title bar
    // draws less than the window radius when it is short; the ground and the
    // border above it follow what it draws, or the bar pokes past their curve
    readonly property real topCornerRadius: framed && !Theme.borderTitle ? Theme.windowRadius
        : Math.min(Theme.windowRadius, (headShared ? titleBar.height + tabsBar.height : titleBar.height) / 2)
    // the frame's roles: a band follows one; they are the window's, not the theme's own
    readonly property var bandRoles: [{ k: "windowBorder", l: "Border" },
                                      { k: "windowBorderOuter", l: "Outer line" },
                                      { k: "windowBorderInner", l: "Inner line" },
                                      { k: "windowBorderLight", l: "Light" }]
    // What the window's shape cuts from each edge (WindowShapeItem.intrusion):
    // the title bar's ends, and the body under it. A cut deeper than the frame
    // would otherwise take the words and the controls drawn there.
    property real shapeCutTitleL: 0
    readonly property real cutTitleL: shaped ? Math.max(frL, shapeCutTitleL) : frL
    property real shapeCutTitleR: 0
    readonly property real cutTitleR: shaped ? Math.max(frR, shapeCutTitleR) : frR
    property real shapeCutBodyL: 0
    readonly property real cutBodyL: shaped ? Math.max(frL, shapeCutBodyL) : frL
    property real shapeCutBodyR: 0
    readonly property real cutBodyR: shaped ? Math.max(frR, shapeCutBodyR) : frR
    // a surface fills a shaped window and the shape cuts it; what sits on it
    // starts inside the deeper of the frame and the cut
    readonly property bool shaped: shapeLoader.item && shapeLoader.item.active && shapeLoader.item.hasShape
    // the shape's own cuts; the frame joins by binding, as a handler writing a cut is a binding loop
    function readCuts() {
        if (!shaped) return
        const sh = shapeLoader.item
        const titleH = Theme.titleBarH
        shapeCutTitleL = sh.intrusion("left", 0, titleH)
        shapeCutTitleR = sh.intrusion("right", 0, titleH)
        // above the bottom corners: a rounded corner is the shape's to clip, not a side to clear
        const bodyEnd = Math.max(titleH, height - Theme.windowRadiusBottom)
        shapeCutBodyL = sh.intrusion("left", titleH, bodyEnd)
        shapeCutBodyR = sh.intrusion("right", titleH, bodyEnd)
    }
    onShapedChanged: readCuts()
    readonly property bool frameOff: (win.visibility === Window.Maximized || win.visibility === Window.FullScreen)
                                     && !Theme.borderMaximized
    readonly property real frL: frameOff ? 0 : Theme.borderLeft
    readonly property real frT: frameOff ? 0 : Theme.borderTop
    readonly property real frR: frameOff ? 0 : Theme.borderRight
    readonly property real frB: frameOff ? 0 : Theme.borderBottom
    readonly property bool framed: frL > 0 || frT > 0 || frR > 0 || frB > 0
    // a frame with no title in it draws all its bands at the top, deeper than a thin top side
    // (10 px of bands over a 4 px top, say): what it frames starts below them
    readonly property real frTop: frameOff || Theme.borderTitle ? frT : Theme.frameTopUntitled(frT)
    readonly property real titleGap: Theme.borderTitle ? frT : 0
    readonly property real titleCap: framed && !Theme.borderTitle ? Math.max(0, Theme.windowRadius - Math.max(frL, frT)) : Theme.windowRadius

    // One surface across the title and the tabs when the theme draws the main
    // window's header as one; this window has no search row, so the pairings
    // with it leave each row its own
    readonly property bool headShared: Theme.headerGroup === "all"
    // the locale table is owned by the sidecar so the picker and the validator
    // can never disagree; fetched once per open
    property var localeList: []
    property var regionList: []
    function fetchLocales() {
        if (!visible || localeList.length > 0) return
        sidecar.rpc("settings/locales", {}, (r) => {
            if (!r.ok || !r.result) return
            if (r.result.locales) win.localeList = r.result.locales
            if (r.result.regions) win.regionList = r.result.regions
        })
    }
    width: 480
    height: 560
    // The tab strip cannot elide, wrap or scroll, so the window's minimum width
    // follows it; a fixed 480 cut "Plugins" off at a large font scale.
    // the tabs at their own widths, summed here: the row's width carries the last tab's fill, which
    // follows the window's width, and lags it by a layout, so either way it would feed back
    readonly property real tabsNatural: {
        let w = 0, n = 0
        for (const t of tabsRow.children) if (t.visible && t.implicitWidth > 0) { w += t.implicitWidth; ++n }
        return w + Math.max(0, n - 1) * tabsRow.spacing
    }
    minimumWidth: Math.max(400, tabsNatural + 20)
    // the width the window opens at: 480, or the minimum when that is wider
    readonly property int autoWidth: Math.max(480, minimumWidth)
    // Qt grows a window to meet a rising minimum but never shrinks it back.
    // A window at its automatic width follows autoWidth, so it is the same
    // after a theme or font change as opened fresh; a width you chose is kept.
    property int heldAt: 0
    onAutoWidthChanged: {
        if (win.width <= win.heldAt) win.width = win.autoWidth
        win.heldAt = win.autoWidth
    }
    PickHost { }   // the appearance editor picks in this window
    // the theme's edits, one step at a time, on the Appearance page
    Shortcut { sequence: "Ctrl+Z"; enabled: win.tab === "appearance"; onActivated: ThemeBackend.undo() }
    Shortcut { sequence: "Ctrl+Shift+Z"; enabled: win.tab === "appearance"; onActivated: ThemeBackend.redo() }
    Component.onCompleted: {
        win.heldAt = win.autoWidth
        contentItem.objectName = "scope:settings"   // Theme.scopeName
    }
    minimumHeight: 380
    visible: false
    color: "transparent"
    title: "melo settings"
    flags: Qt.Dialog | Qt.FramelessWindowHint   // a child of main: above it, no taskbar entry

    property string tab: "general"
    // main window area vs the 1920x1080 reference — the count row shows the
    // drawn element count under count-density scaling
    property real mainAreaRatio: 1

    // local mirrors, loaded on open (writes go straight through)
    property bool cfOnSkip: false
    property bool checkUpdates: true
    // an AppImage that can update itself; packages update through their manager
    readonly property bool updatable: typeof Updater !== "undefined" && Updater !== null && Updater.supported
    // the Updates row's value: the check's state, or the release on offer
    readonly property string updateStatus: !updatable ? ""
        : Updater.checking ? "Checking…"
        : Updater.state === "available" ? Updater.version + " available"
        : Updater.state === "downloading" ? "Downloading " + Updater.version
        : Updater.state === "ready" ? Updater.version + " ready"
        : Updater.state === "failed" ? "Update failed"
        : Updater.checkResult === "current" ? "Up to date"
        : Updater.checkResult === "failed" ? "Check failed" : ""
    property int scrollSpeed: 3
    property real tileGrowth: 4
    // At a fractional scale a logical size is a fractional device size, Qt stretches
    // the scene onto the rounded buffer and edges shimmer. Snapping to the grain where
    // size * dpr is whole fixes that, resizing in steps (2px at 150%).
    property bool gridSnap: false
    readonly property int gridStep: {
        if (typeof WindowCtl === "undefined") return 1
        const d = (WindowCtl.dprGeneration, WindowCtl.dprOf(win))
        if (!(d > 0)) return 1
        const n = Math.round(d * 120); let a = n, b = 120
        while (b) { const t = a % b; a = b; b = t }
        return 120 / a
    }
    property var shortcuts: SC.merged(null)
    property var gestures: ({})
    property string recordingAction: ""
    onRecordingActionChanged: {
        if (typeof CommandMap !== "undefined" && CommandMap)
            CommandMap.setCapturing(recordingAction.length > 0)
    }

    // The accounts are AccountStore's, shared with the title bar and the
    // wizard, so a sign-in shows in all three at once.
    readonly property var cookieProfiles: AccountStore.profiles
    readonly property var accountEntries: AccountStore.entries
    // the services are auto-tag's; with it off they are hidden, not rewritten
    readonly property bool autoTagOn: Settings.metadataAutoEnrich === "new"
    // plugins (derived from the sidecar via RPC, not a settings key)
    property var pluginList: []

    // ---- slots: which QML draws each of melo's named places ----
    // Depends on `SlotMap.generation` because occupant() and offersFor() are methods
    // and nothing else here moves when a bind or offer changes.
    readonly property var slotRows: {
        if (typeof SlotMap === "undefined" || !SlotMap) return []
        const dep = SlotMap.generation
        const names = ({})
        for (let i = 0; i < pluginList.length; i++)
            names[pluginList[i].id] = pluginList[i].name
        const ids = SlotMap.slotIds()
        const entries = []
        for (let j = 0; j < ids.length; j++)
            entries.push({ id: ids[j], bound: SlotMap.occupant(ids[j]),
                           offers: SlotMap.offersFor(ids[j]) })
        return Slots.rows(entries, names, SlotMap.hiddenId)
    }
    // ---- plugin bar buttons: which of them the user has taken out ----
    //
    // Every button, hidden or not — hiding one has to leave it here or there
    // would be no way to put it back.
    readonly property var barButtonRows: {
        if (typeof BarButtons === "undefined" || !BarButtons) return []
        const dep = BarButtons.generation
        const names = ({})
        for (let i = 0; i < pluginList.length; i++)
            names[pluginList[i].id] = pluginList[i].name
        const out = []
        const all = BarButtons.all()
        for (let j = 0; j < all.length; j++) {
            const b = all[j]
            // Two labels, because this row is read in two places. On the
            // plugin's own page the plugin's name is the page title, so
            // repeating it in every row is noise; in a list of every plugin's
            // buttons it is the only thing telling them apart.
            out.push({ pluginId: b.pluginId, id: b.id, bar: b.bar,
                       label: (names[b.pluginId] || b.pluginId) + " — " + b.label,
                       ownLabel: b.label + " button in the "
                                 + (b.bar === "title" ? "title bar" : "player bar"),
                       shown: !BarButtons.isHidden(b.pluginId, b.id) })
        }
        return out
    }
    function showBarButton(pluginId, id, on) {
        BarButtons.setHidden(pluginId, id, !on)
        Settings.uiSet("hiddenBarButtons", BarButtons.hiddenKeys())
    }

    // One object under the Qt-owned `ui` bag, beside `gestures`, and restored
    // by Main.qml at startup — the shell has to draw the user's slots before
    // this window has ever been opened.
    function bindSlot(id, occupant) {
        SlotMap.setOccupant(id, occupant)
        const out = ({})
        const ids = SlotMap.slotIds()
        for (let i = 0; i < ids.length; i++) {
            const held = SlotMap.occupant(ids[i])
            if (held !== "") out[ids[i]] = held
        }
        Settings.uiSet("slots", out)
    }
    Connections {
        target: sidecar
        function onPluginsChanged(plugins) { win.pluginList = plugins }
    }
    // rescan (not just list) so a folder dropped in since last time is picked
    // up automatically — no manual Rescan button, no restart
    function refreshPlugins() {
        if (visible && tab === "plugins") sidecar.rescanPlugins()
    }
    onVisibleChanged: {
        pluginSettingsFor = ""
        if (!visible) recordingAction = ""
        if (!visible && themeImportTicket) { ThemeBackend.cancelImport(themeImportTicket); themeImportTicket = 0 }
        refreshPlugins()
        fetchLocales()      // the locale list is fetched on open
    }
    onTabChanged: {
        pluginSettingsFor = ""
        refreshPlugins()
        if (tab !== "shortcuts") recordingAction = ""
    }

    // ---- per-plugin settings page (empty id = the plugin LIST is showing) ----
    // which appearance sections are open, persisted across visits

    property var apprOpen: ({})
    function secOpen(kind) { return win.apprOpen[kind] === true }
    function pickPalette(key, entry, allowBlend) {
        colorPicker.open(entry !== undefined ? entry : Theme[key].toString(), ({
            commit: (c) => ThemeBackend.setPaletteColor(key, c),
            preview: (c) => ThemeBackend.previewPaletteColor(key, c),
            blend: allowBlend !== false, adaptive: true }))
    }
    // the theme's swatches, re-read when they change (no appearance key
    // moves, so Theme.p does not fire for them)
    property int themeSwatchRev: 0
    Connections {
        target: ThemeBackend
        function onThemeSwatchesChanged() { win.themeSwatchRev++ }
    }
    readonly property var themeSwatchList: {
        const d1 = ThemeBackend.palette, d2 = win.themeSwatchRev
        const v = ThemeBackend.themeSwatches(), out = []
        if (Theme.isList(v)) for (let i = 0; i < v.length; ++i) if (v[i] && v[i].id !== undefined) out.push(v[i])
        return out
    }
    // What a section owns of the theme: "palette" owns the ink roles.
    function sectionDirty(kind) {
        if (kind === "palette") return ThemeBackend.rolesDirty(Theme.inkRoles, false)
        return ThemeBackend.partDirty(kind)
    }
    function resetSection(kind) {
        if (kind === "palette") { ThemeBackend.discardRoles(Theme.inkRoles, false); return }
        ThemeBackend.discardPart(kind)
    }
    function newSwatchId() { return "s" + Date.now().toString(36) + Math.floor(Math.random() * 4096).toString(36) }
    function dropThemeSwatch(id) {
        ThemeBackend.setThemeSwatches(win.themeSwatchList.filter(s => String(s.id) !== String(id)))
    }
    // A theme swatch's right-click: the other theme swatches' values, then
    // the recents — choosing one writes it into this swatch, and so into
    // every role using it
    function swatchMenu(sw, from) {
        const rows = []
        for (const o of win.themeSwatchList) if (String(o.id) !== String(sw.id))
            rows.push({ label: String(o.name), entry: o.entry, act: () => Theme.setThemeSwatch(sw.id, sw.name, o.entry) })
        const rs = colorPicker.recentList()
        for (let i = 0; i < rs.length; ++i) {
            const e = rs[i]
            rows.push({ label: win.swatchName(e) || Theme.entryLabel(e), entry: e, rule: i === 0 && rows.length > 0,
                        act: () => Theme.setThemeSwatch(sw.id, sw.name, e) })
        }
        if (rows.length === 0) return
        const p = from.mapToItem(null, 0, from.height + 2)
        winMenu.openAt(win, p.x, p.y, rows)
    }
    // A role swatch's right-click: the theme's own value, the theme's swatches
    // (a role taking one USES it), then the last five entries made or applied,
    // by value
    function recentMenu(key, from) {
        const rows = []
        // the theme's own value first: choosing it drops the edit
        const te = ThemeBackend.themeEntry(key)
        if (te !== undefined && te !== null)
            rows.push({ label: "Theme", entry: te, act: () => ThemeBackend.discardRoles([key], false) })
        for (const sw of win.themeSwatchList)
            rows.push({ label: String(sw.name), entry: sw.entry,
                        act: () => ThemeBackend.setPaletteColor(key, Theme.stamped(sw.entry, sw.id)) })
        const rs = colorPicker.recentList()
        for (let i = 0; i < rs.length; ++i) {
            const e = rs[i]
            rows.push({ label: win.swatchName(e) || Theme.entryLabel(e), entry: e, rule: i === 0 && rows.length > 0,
                        act: () => { colorPicker.remember(e); ThemeBackend.setPaletteColor(key, e) } })
        }
        if (rows.length === 0) return
        if (te !== undefined && te !== null && rows.length > 1) rows[1].rule = true
        const p = from ? from.mapToItem(null, 0, from.height + 2) : Qt.point(win.width - 220, 120)
        winMenu.openAt(win, p.x, p.y, rows)
    }
    // the name an entry was saved under, if it was: the theme swatch it
    // uses, else a swatch on either shelf holding the same value
    function swatchName(e) {
        const code = Theme.entryToCode(e)
        const from = (e !== null && typeof e === "object" && e.from !== undefined) ? String(e.from) : ""
        const lists = [ThemeBackend.themeSwatches(), Settings.uiGet("swatches", [])]
        for (const l of lists) if (Theme.isList(l))
            for (let i = 0; i < l.length; ++i)
                if (l[i] && (String(l[i].id) === from || Theme.entryToCode(l[i].entry) === code)) return String(l[i].name)
        return ""
    }
    // the theme swatch a role uses, by its stamp: what the row says beside
    // the swatch, so a role on a swatch is told apart from one that merely
    // matches it
    function usesSwatch(e) {
        const from = (e !== null && typeof e === "object" && e.from !== undefined) ? String(e.from) : ""
        if (from.length === 0) return ""
        const l = win.themeSwatchList
        for (let i = 0; i < l.length; ++i) if (String(l[i].id) === from) return String(l[i].name)
        return ""
    }
    // test hook: the picker itself, for a probe that drives it
    function pickerHook() { return colorPicker }
    // test hook: the Colours chip's click, for a key
    function editChip(key) {
        const cur = Theme.entryOf(key)
        colorPicker.open(cur !== undefined ? cur : Theme[key].toString(), ({
            commit: (c) => ThemeBackend.setPaletteColor(key, c),
            preview: (c) => ThemeBackend.previewPaletteColor(key, c), adaptive: true }))
    }
    // ---- the theme as its colours: test hooks; the inspector shows them -----
    readonly property var colourGroupList: Theme.colourGroups(ThemeBackend.palette)
    // One write for the whole group. recolour hands back a whole palette; only
    // the roles the group touches changed, and only those are written.
    function recolourGroup(g, c) {
        const out = Theme.recolour(ThemeBackend.palette, g, c)
        const patch = ({})
        for (let i = 0; i < g.places.length; ++i) patch[g.places[i].role] = out[g.places[i].role]
        ThemeBackend.setPalette(patch)
    }
    // the roles recolourGroup would write, drawn as one preview
    function previewGroup(g, c) {
        const out = Theme.recolour(ThemeBackend.palette, g, c)
        const patch = ({})
        for (let i = 0; i < g.places.length; ++i) patch[g.places[i].role] = out[g.places[i].role]
        ThemeBackend.previewPalette(patch)
    }
    // A group becomes a theme swatch. Only a role whose whole entry is this colour
    // can be stamped: the swatch rewrites the whole entry when it changes, which would
    // discard a stack, fill or blend. A colour inside a stack, palette stop or halo
    // keeps the colour and takes no stamp.
    function swatchFromGroup(g) {
        const id = win.newSwatchId()
        const entry = String(Theme.colourFromHex(g.colour))
        const patch = ({})
        for (let i = 0; i < g.places.length; ++i) {
            const pl = g.places[i], e = Theme.entryOf(pl.role)
            if (pl.path.length === 0) { patch[pl.role] = Theme.stamped(entry, id); continue }
            if (pl.path.length !== 1 || pl.path[0] !== "colour" || e === null || typeof e !== "object") continue
            let bare = true
            for (const k in e) if (k !== "colour" && k !== "from") bare = false
            if (bare) patch[pl.role] = Theme.stamped(entry, id)
        }
        Theme.setThemeSwatch(id, g.colour, entry)
        if (Object.keys(patch).length > 0) ThemeBackend.setPalette(patch)
    }
    // test hook: a colour group's row, by index
    function editGroup(i, hex) {
        const g = win.colourGroupList[i]
        if (g !== undefined) win.recolourGroup(g, String(Theme.colourFromHex(hex)))
    }
    // test hook: the theme dropdown, at its real length
    function openThemeMenu() {
        winMenu.openAt(win, win.width - 220, 120,
                       ThemeBackend.themes.map(t => ({ label: t.name, act: () => {} })))
    }
    function toggleSec(kind) {
        const o = {}
        for (const k in win.apprOpen) o[k] = win.apprOpen[k]
        o[kind] = !(o[kind] === true)
        win.apprOpen = o
        Settings.uiSet("apprSections", o)
    }

    property string pluginSettingsFor: ""
    property var pluginSettingsValues: ({})
    // key -> filenames present in the plugin's data dir, for `file` fields
    property var pluginSettingsFiles: ({})
    readonly property var pluginSettingsSchema: {
        for (const p of win.pluginList)
            if (p.id === win.pluginSettingsFor) return p.settings || []
        return []
    }
    readonly property var pluginSettingsPlugin: {
        for (const p of win.pluginList)
            if (p.id === win.pluginSettingsFor) return p
        return null
    }
    // Turned off, or uninstalled, while its page is open: the page goes back
    // to the list rather than staying up over a plugin that is not there.
    onPluginSettingsPluginChanged: {
        if (win.pluginSettingsFor.length > 0
            && (!win.pluginSettingsPlugin || !win.pluginSettingsPlugin.enabled))
            win.pluginSettingsFor = ""
    }
    // `state` and `error` disagree after a plugin is toggled off while broken:
    // the sidecar sets state "stopped" and leaves the old error in place. Read
    // the STATE, and show the message only where it is still the live one.
    // the plugin's own error line stays in the log and the report
    function pluginStatus(p) {
        const t = ErrorText.plugin(p)
        return t ? t.text : ""
    }
    function openPluginSettings(id) {
        pluginSettingsFor = id
        pluginSettingsValues = ({})
        pluginSettingsFiles = ({})
        fetchPluginSettings()
    }
    function fetchPluginSettings() {
        const id = win.pluginSettingsFor
        if (!id) return
        sidecar.rpc("plugins/getSettings", { id: id }, (r) => {
            if (win.pluginSettingsFor !== id) return    // page changed under the reply
            win.pluginSettingsValues = (r.ok && r.result && r.result.values) || ({})
        })
        fetchPluginSettingFileLists()
    }
    // Driven off the SCHEMA, not off opening the page: the plugin's own
    // openPluginSettings() can land here before any plugin list has arrived, so
    // the schema is still empty and this loop has nothing to walk. It re-runs
    // when the list lands, which is the only moment the `file` rows exist.
    function fetchPluginSettingFileLists() {
        if (!win.pluginSettingsFor) return
        for (const f of win.pluginSettingsSchema)
            if (f.type === "file") fetchPluginSettingFiles(f.key)
    }
    onPluginSettingsSchemaChanged: fetchPluginSettingFileLists()
    function fetchPluginSettingFiles(key) {
        const id = win.pluginSettingsFor
        sidecar.rpc("plugins/settingFiles", { id: id, key: key }, (r) => {
            if (win.pluginSettingsFor !== id) return
            const m = {}
            for (const k in win.pluginSettingsFiles) m[k] = win.pluginSettingsFiles[k]
            m[key] = (r.ok && r.result && r.result.files) || []
            win.pluginSettingsFiles = m
        })
    }
    // The sidecar validates against the manifest schema and returns the whole
    // authoritative bag, so an out-of-schema write corrects itself here.
    function setPluginSetting(key, value) {
        const id = win.pluginSettingsFor
        sidecar.rpc("plugins/setSetting", { id: id, key: key, value: value }, (r) => {
            // The running plugin is told separately: the sidecar broadcasts nothing on a
            // write, and the bridge fetches only at construction, sidecar-ready and plugin
            // restart. Not gated on the page being open; the write landed either way.
            if (r.ok && PluginUi && PluginUi.has(id)) PluginUi.refreshSettings(id)
            if (win.pluginSettingsFor !== id) return
            if (r.ok && r.result && r.result.values) win.pluginSettingsValues = r.result.values
        })
    }
    function pluginFileOptions(field) {
        const files = win.pluginSettingsFiles[field.key] || []
        return files.map(f => ({ value: f, label: f }))
    }
    function pluginNetworkDesc(p) {
        const n = (p.permissions && p.permissions.network) || []
        if (!n.length) return ""
        return "\n" + n.join(", ")
    }
    // Rows, ⚠ copy, checked state and the patch itself are in plugingrants.js —
    // pure functions of one plugin's PluginInfo, tested in tst_plugingrants.qml.
    // This is the only writer of grants in QML.
    // a plugin that reads browser storage reads the account's browser: asked as a pick of it is
    function enablePlugin(p, on) {
        const reads = on && ((p.permissions || {}).browserStorage || []).length > 0
        if (!reads) { sidecar.setPluginEnabled(p.id, on); return }
        AccountStore.withAccess(Settings.browser, winPrompt, () => sidecar.setPluginEnabled(p.id, true))
    }
    function applyPluginGrant(p, kind, on, action) {
        sidecar.setPluginGrants(p.id, PG.patch(p, kind, on, action))
    }
    property string importBrowser: "firefox"
    property string importResult: ""
    property string importError: ""
    readonly property bool importFailed: importResult === "Import failed"
    readonly property var importFail: importFailed
        ? ErrorText.cookieImport(importError, Accounts.browserLabel(importBrowser)) : null
    property bool importing: false
    property string enrichResult: ""
    property string enrichError: ""
    readonly property bool enrichFailed: enrichResult === "Failed"
    readonly property var enrichFail: enrichFailed ? ErrorText.tagging(enrichError) : null
    property bool enriching: false
    property int enrichDone: 0
    property int enrichTotal: 0
    function readEnrich(st) {
        win.enriching = !!st.running
        win.enrichDone = st.done || 0
        win.enrichTotal = st.total || 0
    }
    Connections {
        target: sidecar
        function onNotified(method, params) {
            if (method === "metadata/batchProgress") win.readEnrich(params)
            else if (method === "metadata/batchDone") {
                win.readEnrich(params)
                win.enrichError = params.error ? String(params.error) : ""
                win.enrichResult = params.error ? "Failed" : "Tagged " + params.tagged + " of " + params.total
            }
        }
    }
    // the installed browsers and any other melo may read
    readonly property var accessBrowsers: {
        const out = AccountStore.browsers.slice()
        for (const b in AccountStore.access)
            if (AccountStore.access[b] === true && out.indexOf(b) < 0) out.push(b)
        return out
    }
    readonly property var browserOptions: [
        { value: "firefox", label: "Firefox" },
        { value: "chrome", label: "Chrome" },
        { value: "chromium", label: "Chromium" },
        { value: "brave", label: "Brave" },
        { value: "edge", label: "Edge" } ]
    // after a profile is made, renamed or deleted: the lists, not a re-read of
    // every browser's store
    function refreshProfiles() { AccountStore.refresh(false) }

    function open(tab) {
        if (tab) win.tab = tab
        cfOnSkip = Settings.uiGet("crossfadeOnSkip", false) === true
        checkUpdates = Settings.uiGet("checkUpdates", true) !== false
        scrollSpeed = Number(Settings.uiGet("scrollSpeed", 3))
        tileGrowth = Number(Settings.uiGet("tileGrowth", 4))
        gridSnap = Settings.uiGet("gridSnap", false) === true
        shortcuts = SC.merged(Settings.uiGet("shortcuts", null))
        const rawS = Settings.uiGet("apprSections", null)
        if (rawS) win.apprOpen = rawS
        const rawG = Settings.uiGet("gestures", null)
        const g = {}
        if (rawG) for (const k in rawG) if (rawG[k]) g[k] = rawG[k]
        gestures = g
        importResult = ""
        enrichResult = ""
        sidecar.rpc("metadata/batchState", {}, (r) => { if (r.ok && r.result) win.readEnrich(r.result) })
        applyGlass()
        visible = true
        requestActivate()
    }
    function startEnrich(mode) {
        win.enrichResult = ""; win.enrichError = ""
        sidecar.rpc("metadata/batchEnrich", { mode: mode }, (r) => {
            if (!r.ok) { win.enrichError = String(r.error || ""); win.enrichResult = "Failed"; return }
            win.readEnrich(r.result)
        })
    }
    function setShortcut(action, seq) {
        const m = SC.rebind(Settings.uiGet("shortcuts", null) || {}, shortcuts, action, seq)
        shortcuts = SC.merged(m)
        Settings.uiSet("shortcuts", m)   // Main re-merges on Settings.changed
        recordingAction = ""
    }
    function bindGesture(gestureId, commandId) {
        gestures = CMD.applyGesture(gestures, gestureId, commandId)
        Settings.uiSet("gestures", gestures)
    }
    function clearGestures(commandId) {
        gestures = CMD.clearOccupants(gestures, commandId)
        Settings.uiSet("gestures", gestures)
    }
    function defaultGestures(commandId) {
        gestures = CMD.defaultGestures(gestures, commandId)
        Settings.uiSet("gestures", gestures)
    }
    // melo's OWN commands. A plugin's belong to the plugin, on its own page,
    // and a plugin that is switched off has none to bind.
    readonly property var shortcutRows: CMD.commandRows(
        SC.ORDER.filter((id) => id !== "togglePin" || WindowCtl.pinMode === "kwin"
                                                    || WindowCtl.pinMode === "flag"),
        SC.LABELS, null)
    readonly property var editorShortcutRows: CMD.commandRows(SC.EDITOR_ORDER, SC.LABELS, null)
    readonly property var pluginShortcutRows:
        CMD.commandRows([], {}, win.pluginSettingsPlugin ? [win.pluginSettingsPlugin] : [])
    GlassCondition { id: glass; onWantedChanged: if (win.visible) win.applyGlass() }
    function applyGlass() {
        const on = glass.wanted
        WindowCtl.setBlurRadius(Theme.windowRadius)
        WindowCtl.setBlurBehind(win, on)
        WindowCtl.setBackgroundContrast(win, on, Theme.glassContrast, Theme.glassSaturation)
    }
    // a slot with an unsaved arrangement says so: its document is what the
    // bar draws, whatever layout the slot names
    function slotNote(slot) {
        // settings as well as the generation: the overrides arrive with the
        // settings, after this window is built, and a note bound only to the
        // generation would stay empty until something else wrote a theme
        const dep = win.presetGen, dep2 = ThemeBackend.settings
        return ThemeBackend.hasLayoutOverride(slot) ? "  ·  Custom" : ""
    }
    // the layouts a slot can name: the built-ins, then what was saved
    property int presetGen: 0
    readonly property var barKinds: {
        const dep = win.presetGen
        return ThemeBackend.presets("layout").map(p => ({ value: p.id, label: p.name }))
    }
    Connections { target: ThemeBackend; function onThemesChanged() { win.presetGen++ } }
    // bumped on every settings write, for rows that read ui keys directly
    property int uiGen: 0
    Connections { target: Settings; function onChanged() { win.uiGen++ } }
    readonly property var backKinds: [ { value: "surface", label: "Surface" }, { value: "none", label: "None" },
                                       { value: "floating", label: "Floating" } ]
    readonly property var tabStyles: [ { value: "filled", label: "Filled" },
                                       { value: "pill", label: "Pill" },
                                       { value: "underline", label: "Underline" },
                                       { value: "segment", label: "Segment" },
                                       { value: "button", label: "Button" } ]
    readonly property var iconButtonStyles: [ { value: "bare", label: "Bare" },
                                              { value: "button", label: "Button" } ]
    readonly property var knobShapes: [ { value: "round", label: "Round" },
                                        { value: "square", label: "Square" } ]
    readonly property var skeletonStyles: [ { value: "shimmer", label: "Shimmer" },
                                            { value: "pulse", label: "Pulse" },
                                            { value: "still", label: "Still" } ]
    readonly property var scrollbarStyles: [ { value: "bar", label: "Bar" },
                                             { value: "slider", label: "Slider" } ]
    readonly property var gripStyles: [ { value: "none", label: "None" },
                                        { value: "lines", label: "Lines" } ]
    // "" is the volume following the slider's shape
    readonly property var volumeShapes: [ { value: "", label: "Slider" },
                                          { value: "round", label: "Round" },
                                          { value: "square", label: "Square" } ]
    readonly property var pressStyles: [ { value: "none", label: "None" },
                                         { value: "face", label: "Face" },
                                         { value: "sink", label: "Sink" } ]
    readonly property var insetLabels: ({ page: "Page", pageHeader: "Page header", header: "Search bar", tabs: "View tabs", pageTabs: "Page tabs", title: "Title bar", player: "Player bar", miniPlayer: "Mini player",
                                          panel: "Panel", row: "List row", input: "Text input", menu: "Menu", dialog: "Dialog",
                                          toast: "Toast", tooltip: "Tooltip", cardArt: "Card art", cardText: "Card text",
                                          settings: "Settings rows", settingsHover: "Settings hover", tool: "Tool windows", scrollbar: "Scrollbar" })
    // a tab strip's gap, 0 … 16 spacing units: the view tabs' or the page tabs'
    function setTabGap(name, v) {
        const n = Math.max(0, Math.min(16, Math.round(Number(v) || 0)))
        ThemeBackend.setThemeSetting(name === "pageTabs" ? "pageTabGap" : "tabGap", n)
    }
    // one side of one structure's inset, the other three kept as they are
    function setInset(name, side, v) {
        const all = Object.assign({}, Theme.insetMap), cur = {}
        for (const s of Theme.insetSides) cur[s] = Theme.insetOf(name, s)
        // Negative is a bleed: art over the card's edge, a label past the
        // row's, a bar wider than the surface under it. The theme's own
        // numbers are not clamped either.
        cur[side] = Math.max(-64, Math.min(64, Math.round(Number(v) || 0)))
        all[name] = cur
        ThemeBackend.setThemeSetting("insets", all)
    }
    // which values the insets rows edit: "normal" or "maximized"
    property string insetMode: "normal"
    // one side of one structure's maximised inset; the unset sides stay unset
    function setInsetMax(name, side, v) {
        const all = Object.assign({}, Theme.insetMap), max = Object.assign({}, Theme.insetMaxMap), cur = {}
        const was = max[name]
        for (const s of Theme.insetSides)
            if (typeof was === "number") cur[s] = was
            else if (was !== null && typeof was === "object" && was[s] !== undefined) cur[s] = Number(was[s])
        cur[side] = Math.max(-64, Math.min(64, Math.round(Number(v) || 0)))
        max[name] = cur
        all.maximized = max
        ThemeBackend.setThemeSetting("insets", all)
    }
    // test hook: the Save as prompt
    function startSave() { AppearanceDraft.saveAs(winChoice, null) }
    // a style row's actions, under its styles: save the style in use, the
    // user's own preset renamed or deleted, a preset file out or in
    function styleActions(kind, current, title) {
        const mine = ThemeBackend.presets(kind).find(pr => pr.id === current && !pr.builtIn)
        const rows = [{ label: "Save as…", act: () => winPrompt.promptDialog("Preset name", title, (n) => { if (n) ThemeBackend.savePreset(kind, n) }) }]
        if (mine) {
            rows.push({ label: "Rename…", act: () => winPrompt.promptDialog("Preset name", String(mine.name), (n) => { if (n) ThemeBackend.renamePreset(kind, mine.id, n) }) })
            rows.push({ label: "Delete", act: () => ThemeBackend.deletePreset(kind, mine.id) })
        }
        rows.push({ label: "Export…", act: () => win.exportPreset(kind, StylePick.exportName(ThemeBackend, kind, current, title)) })
        rows.push({ label: "Import…", act: () => Portal.openFile("preset-import", "Import preset", "Preset",
                                                             kind === "layout" ? ["*.json", "*.melolayout"] : ["*.json"], false) })
        return rows
    }
    // the name the picked file gets inside, carried to Portal's answer
    property string presetExportName: ""
    function exportPreset(kind, name) {
        presetExportName = name
        const sfx = ThemeBackend.presetSuffix(kind)
        Portal.saveFile("preset-export:" + kind, "Export preset", name + sfx, "Preset", ["*" + sfx])
    }
    function fontFamilies() {
        const seen = {}, out = [{ value: "", label: "Red Hat Display", sub: "default" }]
        const fams = ThemeBackend.fontFamilies()
        for (let i = 0; i < fams.length; i++) {
            const f = fams[i]
            if (!f || seen[f] || f.charAt(0) === ".") continue
            seen[f] = true
            out.push({ value: f, label: f, sub: "" })
        }
        return out
    }
    // the colours that are not a surface: chips above the rows
    readonly property var accentRows: [
        { key: "accent", label: "Accent" },
        { key: "accentHover", label: "Accent hover" },
        { key: "accentPress", label: "Accent press" },
        { key: "primaryFace", label: "Primary button" },
        { key: "primaryFaceHover", label: "Primary button hover" },
        { key: "primaryFacePress", label: "Primary button press" },
        { key: "primaryFaceFocus", label: "Primary button focus" },
        { key: "textOnPrimary", label: "Primary button text" },
        { key: "textOnHover", label: "Text under the pointer" },
        { key: "menuRule", label: "Menu separator" },
        { key: "divider", label: "Divider" },
        { key: "headerRule", label: "Header rule" },
        { key: "badge", label: "Duration badge" },
        { key: "badgeInk", label: "Duration badge text" },
        { key: "mark", label: "Mark" },
        { key: "markInk", label: "Mark text" },
        { key: "newDot", label: "New upload dot" },
        { key: "link", label: "Link" },
        { key: "lyricCurrent", label: "Lyrics, current line" },
        { key: "lyricRest", label: "Lyrics" },
        { key: "scrubber", label: "Scrubber" },
        { key: "graph", label: "Graph" },
        { key: "tabLine", label: "Tab underline" },
        { key: "border", label: "Border" },
        { key: "inputLine", label: "Text input line" },
        { key: "inputFocusLine", label: "Text input focus line" },
        { key: "selection", label: "Selected text" },
        { key: "borderStrong", label: "Border hover" },
        { key: "danger", label: "Danger" },
    ]
    // one row per role, in the order they are drawn
    readonly property var surfaceRows: [
        { key: "window", label: "Window" },
        { key: "page", label: "Page" },
        { key: "title", label: "Title bar" },
        { key: "chrome", label: "Header" },
        { key: "player", label: "Player bar" },
        { key: "card", label: "Card" },
        { key: "cardSelected", label: "Card selected" },
        { key: "cardHover", label: "Card hover" },
        { key: "cardPress", label: "Card press" },
        { key: "cardSelectedHover", label: "Card selected hover" },
        { key: "button", label: "Button" },
        { key: "input", label: "Text input" },
        { key: "row", label: "Row" },
        { key: "rowAlt", label: "Row alternate" },
        { key: "settingsRow", label: "Settings row" },
        { key: "hover", label: "Hover" },
        { key: "buttonHover", label: "Button hover" },
        { key: "buttonPress", label: "Button press" },
        { key: "buttonDisabled", label: "Button disabled" },
        { key: "buttonFocus", label: "Button focus" },
        { key: "inputFocus", label: "Text input focus" },
        { key: "closeFace", label: "Close face" },
        { key: "closeFaceHover", label: "Close face hover" },
        { key: "closeFacePress", label: "Close face press" },
        { key: "titleButton", label: "Title bar button" },
        { key: "titleButtonHover", label: "Title bar button hover" },
        { key: "titleButtonPress", label: "Title bar button press" },
        { key: "titleButtonActive", label: "Title bar button on" },
        { key: "tabFace", label: "Tab face" },
        { key: "tabFaceHover", label: "Tab face hover" },
        { key: "tabFacePress", label: "Tab face press" },
        { key: "tabFaceActive", label: "Tab face on" },
        { key: "tabFaceActiveHover", label: "Tab face on hover" },
        { key: "tabFaceActivePress", label: "Tab face on press" },
        { key: "tabFaceFocus", label: "Tab face focus" },
        { key: "roundFace", label: "Round button" },
        { key: "roundFaceHover", label: "Round button hover" },
        { key: "roundFacePress", label: "Round button press" },
        { key: "roundFaceDisabled", label: "Round button disabled" },
        { key: "roundFaceFocus", label: "Round button focus" },
        { key: "iconFace", label: "Icon toggle" },
        { key: "iconFaceHover", label: "Icon toggle hover" },
        { key: "iconFacePress", label: "Icon toggle press" },
        { key: "iconFaceActive", label: "Icon toggle on" },
        { key: "iconFaceActiveHover", label: "Icon toggle on hover" },
        { key: "iconFaceActivePress", label: "Icon toggle on press" },
        { key: "titleButtonBorder", label: "Title bar button edge" },
        { key: "titleButtonBorderHover", label: "Title bar button edge hover" },
        { key: "selected", label: "Selected" },
        { key: "selectedHover", label: "Selected hover" },
        { key: "hoverPress", label: "Hover press" },
        { key: "buttonActive", label: "Button active" },
        { key: "buttonActiveHover", label: "Button active hover" },
        { key: "sliderTrack", label: "Slider track" },
        { key: "sliderFill", label: "Slider fill" },
        { key: "sliderKnob", label: "Slider knob" },
        { key: "volumeTrack", label: "Volume track" },
        { key: "volumeFill", label: "Volume fill" },
        { key: "volumeKnob", label: "Volume knob" },
        { key: "toggleOff", label: "Toggle off" },
        { key: "toggleOn", label: "Toggle on" },
        { key: "toggleKnob", label: "Toggle knob" },
        { key: "toggleKnobOn", label: "Toggle knob on" },
        { key: "toggleKnobOff", label: "Toggle knob off" },
        { key: "checkBox", label: "Checkbox" },
        { key: "checkBoxOn", label: "Checkbox on" },
        { key: "checkBoxHover", label: "Checkbox hover" },
        { key: "checkBoxOnHover", label: "Checkbox on hover" },
        { key: "checkBoxBorder", label: "Checkbox edge" },
        { key: "checkBoxInner", label: "Checkbox inner edge" },
        { key: "focusRing", label: "Focus ring" },
        { key: "scrollbar", label: "Scrollbar" },
        { key: "scrollbarTrack", label: "Scrollbar track" },
        { key: "scrollbarThumb", label: "Scrollbar thumb" },
        { key: "scrubberTrack", label: "Scrubber track" },
        { key: "scrubberKnob", label: "Scrubber knob" },
        { key: "panel", label: "Panel" },
        { key: "panelHeader", label: "Panel header" },
        { key: "dialog", label: "Dialog" },
        { key: "menu", label: "Menu" },
        { key: "toast", label: "Toast" },
        { key: "tooltip", label: "Tooltip" },
        { key: "skeleton", label: "Loading bars" },
        { key: "scrim", label: "Scrim" },
    ]
    // And the theme's own: a theme may add a role melo does not know — a
    // deck's screen, a small transport's face — and it is recoloured here
    // too; its key is its name.
    readonly property var ownRows: {
        const seen = {}
        for (const r of surfaceRows) seen[r.key] = 1
        for (const r of accentRows) seen[r.key] = 1
        for (const r of bandRoles) seen[r.k] = 1       // the window's, in WINDOW
        for (const r of Theme.inkRoles) seen[r] = 1
        const out = []
        for (const k of Object.keys(ThemeBackend.palette || {}))
            // an invented ink says so in its name and belongs with the text
            if (seen[k] === undefined && !/Ink$/.test(k) && k.charAt(0) !== "~") out.push({ key: k, label: k })
        return out.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    }
    readonly property var opacityModes: [ { value: "opaque", label: "Opaque" },
                                          { value: "master", label: "Master" },
                                          { value: "custom", label: "Custom" } ]
    // the theme's own opacities, before Amount: Amount at 0 must not hide its own slider
    readonly property bool seeThrough: {
        const a = ThemeBackend.authoredSettings, o = a.opacity
        if (o && typeof o === "object") for (const k in o) if (Number(o[k]) < 1) return true
        return a.blur === true
    }
    function ts(key, fallback) {
        const v = ThemeBackend.authoredSettings[key]
        return v !== undefined ? v : fallback
    }
    // Every surface role draws through Surface.qml, so every one takes a
    // blend; text over artwork is the one ink that does. tst_themekeys checks
    // this against Theme.surfaceRoles.
    readonly property var blendableKeys: Theme.surfaceRoles.concat(Theme.inkRoles)
    // `opacity` is one object holding every role's number; a slider writes the whole
    // map back with its role changed.
    function setRoleOpacity(role, v) {
        const o = {}
        const cur = ThemeBackend.authoredSetting("opacity") || ({})
        for (const k in cur) o[k] = cur[k]
        o[role] = v
        ThemeBackend.setThemeSetting("opacity", o)
    }

    // the theme background {type, src, opacity, blur, colours, options{}}
    function bgCfg() { return ts("background", { type: "none" }) || { type: "none" } }
    function setBg(patch) {   // shallow-merge into the background config
        const c = bgCfg(); const next = {}
        for (const k in c) next[k] = c[k]
        for (const k in patch) next[k] = patch[k]
        ThemeBackend.setThemeSetting("background", next)
        Theme.bgLive = null
    }
    // a dragged control: drawn now, written on release
    function previewBg(patch) { Theme.bgLive = patch }

    Surface {   // translucent base over the whole window
        anchors.fill: parent
        role: "window"
        radius: Theme.windowRadius
        // the top corners as the title bar draws them: no more than half its height
        topLeftRadius: win.topCornerRadius; topRightRadius: win.topCornerRadius
        bottomLeftRadius: Theme.windowRadiusBottom; bottomRightRadius: Theme.windowRadiusBottom
    }
    Surface {   // the page below the title bar, as the main window's below its header
        readonly property string themeScope: "settings.page"
        readonly property string themeLabel: "Page"
        anchors.fill: parent
        anchors.topMargin: tabsBar.y + tabsBar.height
        anchors.leftMargin: win.shaped && Theme.windowShape === null ? 0 : win.frL
        anchors.rightMargin: win.shaped && Theme.windowShape === null ? 0 : win.frR
        anchors.bottomMargin: win.shaped && Theme.windowShape === null ? 0 : win.frB
        role: "page"
        topLeftRadius: 0; topRightRadius: 0
        bottomLeftRadius: Math.max(0, Theme.windowRadiusBottom - Math.max(win.frL, win.frB))
        bottomRightRadius: Math.max(0, Theme.windowRadiusBottom - Math.max(win.frR, win.frB))
        visible: Theme.hasPage
    }
    Loader {   // the window's shape (WindowMask)
        id: shapeLoader
        parent: win.contentItem
        anchors.fill: parent
        z: 10000000
        active: typeof WindowCtl !== "undefined"
        source: "WindowMask.qml"
        onLoaded: {
            item.shapeApplied.connect(win.readCuts)
            item.spec = Qt.binding(() => Theme.panelShapeFor(win.topCornerRadius, Theme.windowRadiusBottom))
            // a maximised window is the screen's shape
            item.active = Qt.binding(() => item.spec !== null && win.visibility !== Window.Maximized
                                           && win.visibility !== Window.FullScreen)
        }
    }
    WindowBorder {   // the window frame and border; with the title in it, round the title too
        anchors.fill: parent
        borderLeft: win.frL; borderTop: win.frT; borderRight: win.frR; borderBottom: win.frB
        titleHeight: Theme.borderTitle && !win.frameOff ? titleBar.height : 0
        shape: shapeLoader.item && shapeLoader.item.active ? shapeLoader.item : null
        titleRim: win.frameOff ? 0 : Theme.borderTitleRim
        titleFade: Theme.borderTitleFade
        radiusTL: win.topCornerRadius
        radiusTR: win.topCornerRadius
        radiusBL: Theme.windowRadiusBottom; radiusBR: Theme.windowRadiusBottom
        visible: win.framed || (!win.frameOff && Theme.frameDepth > 0)
        z: 1000
    }
    // the title band outlined in its words' colour; its rule is the heading's, at the bar's foot
    TitleOutline {
        anchors.fill: parent
        z: 1000
        visible: Theme.headerGrid && !win.frameOff && titleBar.visible
        frL: win.frL; frT: win.frT; frR: win.frR
        bandH: Theme.titleBarH; ruleH: Theme.gridRule
    }

    Surface {   // the title and the tabs' shared surface
        readonly property string themeScope: "settings.band"
        readonly property string themeLabel: "Title band"
        x: titleBar.x; y: titleBar.y
        width: titleBar.width
        height: tabsBar.y + tabsBar.height - titleBar.y
        visible: win.headShared
        role: "title"
        topLeftRadius: win.topCornerRadius; topRightRadius: win.topCornerRadius
    }
    // ---------- title bar ----------
    Surface {
        id: titleBar
        readonly property string themeScope: "settings.titleBar"
        readonly property bool titleBand: true
        readonly property string themeLabel: "Title bar"
        x: Theme.borderTitle ? 0 : win.frL
        y: Theme.borderTitle ? 0 : win.frTop
        width: parent.width - (Theme.borderTitle ? 0 : win.frL + win.frR)
        height: Theme.windowTitleH
        role: win.headShared ? "" : "title"      // a title bar, as the main window's is
        topLeftRadius: Math.min(win.titleCap, height / 2)
        topRightRadius: Math.min(win.titleCap, height / 2)
        MouseArea {
            anchors.fill: parent
            onPressed: if (typeof WindowCtl !== "undefined") WindowCtl.startSystemMove(win, win); else win.startSystemMove()
        }
        HeadingWords {
            anchors.fill: parent
            scopeName: "settings.heading"; label: "Window heading"
            centreOffset: (Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2
            // on the window's text axis when the theme sets one, its first ink there, as the page title's
            leftMargin: (Theme.textAxis > 0 ? Theme.textAxis - inkLead : Theme.inset("title", "left")) + win.cutTitleL - (Theme.borderTitle ? 0 : win.frL)
            room: setClose.x - leftMargin
            ruleBelow: true
            text: "Settings"
        }
        CloseKey {
            id: setClose
            themeScope: "settings.close"
            // under headerGrid a cell butting the frame
            anchors.rightMargin: (Theme.headerGrid ? 0 : Theme.inset("title", "right")) + win.cutTitleR - (Theme.borderTitle ? 0 : win.frR)
            onClicked: win.visible = false
        }
    }

    // headerGrid: the window's title, tabs and rows are one grid ruled at gridRule
    readonly property bool grid: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    // ---------- pageTitle: the window's name in a box over its tabs ----------
    PageTitleBox {
        id: setTitle
        readonly property string themeScope: "settings.pageTitle"
        readonly property string themeLabel: "Page title"
        visible: Theme.pageTitle
        anchors.top: titleBar.bottom
        // headerGrid: its top rule is the title bar's black one
        anchors.topMargin: win.titleGap - (win.grid ? win.rule : 0)
        x: win.shaped ? win.cutBodyL : win.frL
        width: parent.width - x - (win.shaped ? win.cutBodyR : win.frR)
        height: visible ? implicitHeight : 0
        text: qsTr("Settings")
    }
    // ---------- tabs ----------
    Surface {
        id: tabsBar
        readonly property string themeScope: "settings.tabs"
        readonly property string themeLabel: "Settings tabs"
        anchors.top: setTitle.visible ? setTitle.bottom : titleBar.bottom
        anchors.topMargin: setTitle.visible ? 0 : win.titleGap - (win.grid ? win.rule : 0)
        x: win.shaped ? 0 : win.frL
        width: parent.width - (win.shaped ? 0 : win.frL + win.frR)
        // the tabs plus the inset above and below, as the main window's strip
        readonly property real tabH: Theme.pageTabs === "underline" ? 30 : (Theme.pageTabs === "button" ? Theme.btnH : Theme.tabHeight)
        // the segment track sits a pad outside the tabs: room for it, as the
        // main window's strip makes (AppTabBar)
        readonly property real trackPad: Theme.pageTabs === "segment" ? Theme.tabTrackPad : 0
        // in the grid: a rule over and under the row, the tabs cells from one to the other
        height: win.grid ? tabH + 2 * win.rule : tabH + 2 * trackPad + Theme.inset("pageTabs", "top") + Theme.inset("pageTabs", "bottom")
        role: win.headShared ? "" : "chrome"     // a tab strip, as the main window's header is
        Rectangle { visible: win.grid; width: parent.width; height: win.rule; color: Theme.roleColour(Theme.scoped("border", tabsBar)) }
        Rectangle { visible: win.grid; y: parent.height - win.rule; width: parent.width; height: win.rule
                    color: Theme.roleColour(Theme.scoped("border", tabsBar)) }
        SegmentTrack { strip: tabsRow; style: Theme.pageTabs }
        Row {
            id: tabsRow
            anchors.left: parent.left
            anchors.leftMargin: win.grid ? -win.rule : Theme.inset("pageTabs", "left") + parent.trackPad
            anchors.top: parent.top
            anchors.topMargin: win.grid ? 0 : Theme.inset("pageTabs", "top") + parent.trackPad
            height: win.grid ? parent.height : parent.tabH
            // segments share a track, every other style takes the page tab gap
            spacing: Theme.pageTabs === "segment" ? 0 : win.grid && Theme.tabSeparator === "none" ? -win.rule
                   : Theme.stripGap(Theme.gap(Theme.pageTabGap), "tabFace")
            component STab: SelectTab {
                property string key
                readonly property string themeScope: "settings.tab." + key
                readonly property string themeLabel: label + " tab"
                active: win.tab === key
                hover: stMa.containsMouse; pressed: stMa.pressed
                style: Theme.pageTabs
                fontSize: 13
                width: implicitWidth + fillStretch
                height: line || win.grid ? parent.height : (button ? Theme.btnH : Theme.tabHeight)
                anchors.verticalCenter: parent.verticalCenter
                MouseArea { id: stMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: win.tab = parent.key }
            }
            STab { key: "general"; label: "General" }
            STab { key: "personalization"; label: "Personalization" }
            STab { key: "appearance"; label: "Appearance" }
            STab { key: "shortcuts"; label: "Shortcuts" }
            // the last tab runs to the frame: the row ends with no empty box after it
            STab { id: tab_plugins; key: "plugins"; label: "Plugins"
                   fillTo: win.grid ? tabsBar.width + win.rule - tabsRow.x : -1 }
        }
        Rule { role: "divider"; visible: !win.grid; anchors.bottom: parent.bottom; width: parent.width
                    height: 1 }
    }

    // ---------- content: full-width rows ----------
    Flickable {
        objectName: "settingsFlick"
        id: settingsFlick
        QQC.ScrollBar.vertical: settingsBar
        anchors.top: tabsBar.bottom
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: win.shaped ? 0 : win.frL
        anchors.rightMargin: win.shaped ? 0 : win.frR
        anchors.bottomMargin: win.shaped ? 0 : win.frB
        anchors.topMargin: win.grid ? 0 : Theme.gap(4)
        contentHeight: col.implicitHeight + (win.grid ? 0 : 8)
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        WheelScroll { target: settingsFlick }
        // A size change moves every row: the row that made it stays where it was on
        // screen while the rows and the window take the new size (laid out at the
        // next polish, not in the call), for a second after.
        function keepRow(row, change) {
            kept.at = row.mapToItem(settingsFlick, 0, 0).y
            kept.row = row
            kept.restart()
            change()
            kept.fix()
        }
        Timer {
            id: kept
            interval: 1000
            property Item row: null
            property real at: 0
            onTriggered: row = null
            function fix() {
                if (!row) return
                const y = settingsFlick.contentY + row.mapToItem(settingsFlick, 0, 0).y - at
                settingsFlick.contentY = Math.max(0, Math.min(y, settingsFlick.contentHeight - settingsFlick.height))
            }
        }
        onContentHeightChanged: kept.fix()
        onHeightChanged: kept.fix()
        Connections { target: kept.row; function onYChanged() { kept.fix() } }

        Column {
            id: col
            // the rows start inside what the shape cuts; the page they sit on
            // runs to the frame
            x: win.shaped ? win.cutBodyL : 0
            width: settingsFlick.width - Theme.scrollGutter - (win.shaped ? win.cutBodyL + win.cutBodyR : 0)

            // a setting row: full width, the theme's settings insets, hover overlay
            component SRow: Surface {
                id: sRow
                property string name
                // "settings.<themeKey>": the row is one element; a row a Repeater builds has none
                property string themeKey: ""
                readonly property string themeScope: themeKey.length ? "settings." + themeKey : ""
                readonly property string themeElement: "settingsRow"
                property string themeLabel: name
                property string desc
                // the row is as tall with no desc as with one, so a desc that comes and goes moves no row
                property bool descRoom: false
                // what went wrong, on its own line under the name
                property string error
                // width kept clear on the right for the control(s). Rows with
                // more than one control raise it, or the label runs underneath.
                property real reserve: 176
                default property alias control: slot.data
                width: col.width
                height: head.height + (errRow.visible ? Theme.gap(6) + errRow.height : 0)
                        + Theme.inset("settings", "top") + Theme.inset("settings", "bottom")
                role: ""
                // the label and the control centre on each other; an error runs under both
                Item {
                    id: head
                    y: Theme.inset("settings", "top")
                    width: parent.width
                    height: Math.max(nameCol.implicitHeight, slot.childrenRect.height,
                                     sRow.descRoom ? nameText.implicitHeight + nameCol.spacing + descText.implicitHeight : 0)
                    // the hover marker, in the column the label keeps clear, level with the label
                    HoverMark { on: srHover.hovered; anchors.leftMargin: Theme.inset("settings", "left") }
                }
                // The row's face (settingsRow, while set) and hover fill are one surface, inset
                // from the row's edge by the theme; the label and the control stay where they are
                Surface {
                    id: srFace
                    objectName: "settingsRowFace"
                    anchors.fill: parent
                    anchors.leftMargin: Theme.inset("settingsHover", "left"); anchors.rightMargin: Theme.inset("settingsHover", "right")
                    anchors.topMargin: Theme.inset("settingsHover", "top"); anchors.bottomMargin: Theme.inset("settingsHover", "bottom")
                    radius: (anchors.leftMargin + anchors.topMargin + anchors.rightMargin + anchors.bottomMargin) > 0
                            ? (Theme.radii.settingsRow < 0 ? height / 2 : Theme.radii.settingsRow) : 0
                    role: srHover.hovered ? "hover" : Theme.settingsRowFace ? "settingsRow" : ""
                    // in the grid the row's rule is its edge
                    borderRole: Theme.settingsRowEdge && !win.grid ? Theme.edgeKey("settingsRow", srFace) : ""
                    borderWidth: borderRole.length > 0 ? 1 : 0
                }
                // in the grid: the row's rules, butting the frame and the scrollbar's column; the top one
                // on the row above's bottom one, so a row after a heading or a key row is ruled too
                Rectangle {
                    visible: win.grid
                    y: -height
                    x: -col.x; width: settingsFlick.width - Theme.scrollGutter + col.x; height: win.rule
                    color: Theme.roleColour(Theme.scoped("border", sRow))
                }
                Rectangle {
                    visible: win.grid
                    anchors.bottom: parent.bottom
                    x: -col.x; width: settingsFlick.width - Theme.scrollGutter + col.x; height: win.rule
                    color: Theme.roleColour(Theme.scoped("border", sRow))
                }
                // a handler on the row stays hovered while a control in it is
                HoverHandler { id: srHover }
                Column {
                    id: nameCol
                    anchors.verticalCenter: head.verticalCenter
                    // capCentre "all": a one-line name sits on its capitals
                    anchors.verticalCenterOffset: descText.visible ? 0 : Theme.inkShift(nameText)
                    anchors.left: parent.left; anchors.leftMargin: Theme.inset("settings", "left") + Theme.markerColumn
                    width: parent.width - anchors.leftMargin - parent.reserve
                    spacing: Theme.gap(2)
                    // width + elide, or the label paints at its IMPLICIT width
                    // and runs straight through the controls — `reserve` sizes
                    // this Column, and a Text that sets no width ignores it.
                    InkText { id: nameText; width: parent.width
                           elide: Text.ElideRight
                           text: parent.parent.name; ink: "text"
                           step: Theme.typeOn ? "settingsLabel@13" : ""; font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "settingsLabel@13") } }
                    InkText { id: descText; width: parent.width; text: parent.parent.desc; ink: "textFaint"
                           visible: text.length > 0
                           wrapMode: Text.Wrap
                           font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                }
                Item {
                    id: slot
                    anchors.right: parent.right
                    anchors.rightMargin: Theme.inset("settings", "right")
                    anchors.verticalCenter: head.verticalCenter
                    width: Theme.sp(150); height: Theme.sp(24)
                }
                // the error look, as InlineError draws it: the alert glyph on the
                // first line's capitals, then the line, across the row's width
                Item {
                    id: errRow
                    visible: sRow.error.length > 0
                    x: Theme.inset("settings", "left")
                    anchors.top: head.bottom; anchors.topMargin: Theme.gap(6)
                    width: parent.width - x - Theme.inset("settings", "right")
                    height: errLine.height
                    TextMetrics { id: errCap; font: errLine.font; text: "H" }
                    Icon { id: errGlyph; name: "alert"; size: Theme.glyph(12); color: ErrorUi.glyphOn(Theme.danger, Theme.roleColour("page"))
                           y: errLine.baselineOffset - errCap.tightBoundingRect.height / 2 - height / 2 }
                    InkText { id: errLine; objectName: "rowError"
                           x: errGlyph.width + Theme.gap(6)
                           width: parent.width - x
                           text: sRow.error; ink: "text"
                           wrapMode: Text.Wrap
                           font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                }
            }

            // A palette role's swatch, opening the picker on it: left click
            // edits it, right click offers the recent entries
            component RoleChip: Surface {
                id: rc
                property string roleName
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                width: Theme.ctl(40); height: Theme.btnH; radius: Theme.radii.medium
                role: Theme.faceOf("button", rcMa.containsMouse, rcMa.pressed)
                borderWidth: 1
                borderRole: rcMa.containsMouse ? "borderStrong" : "border"
                EntryChip {
                    anchors.centerIn: parent
                    anchors.horizontalCenterOffset: Theme.pressShift(rcMa.pressed)
                    anchors.verticalCenterOffset: Theme.pressShift(rcMa.pressed)
                    width: Theme.ctl(24); height: Theme.ctl(14)
                    entry: Theme.entryOf(rc.roleName)
                    fallback: Theme.roleColour(rc.roleName)
                }
                MouseArea {
                    id: rcMa; anchors.fill: parent; hoverEnabled: true
                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                    onClicked: (m) => m.button === Qt.RightButton ? win.recentMenu(rc.roleName, rcMa) : colorPicker.open(
                        Theme.entryOf(rc.roleName) !== undefined
                            ? Theme.entryOf(rc.roleName) : Theme.roleColour(rc.roleName).toString(),
                        ({ commit: (c) => ThemeBackend.setPaletteColor(rc.roleName, c),
                           preview: (c) => ThemeBackend.previewPaletteColor(rc.roleName, c),
                           adaptive: true }))
                }
            }
            component SToggle: MToggle {
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
            }

            // MSlider anchored to the row, holding the settings list still
            // while it takes focus
            component SSlider: MSlider {
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                holdFlick: settingsFlick
            }

            component SSelect: SelectHead {
                id: ss
                property var options: []
                property string value
                property string note: ""   // after the value: a slot's unsaved arrangement
                signal picked(string v)
                signal opening()
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                function labelFor(v) {
                    for (const o of options) if (o.value === v) return o.label
                    return v
                }
                // a list menu marks the value in force
                function rows() { return ss.options.map(o => ({ label: o.label, check: Theme.listMenus && o.value === ss.value,
                                                                act: () => ss.picked(o.value) })) }
                label: labelFor(value) + note
                menu: winMenu
                onClicked: {
                    ss.opening()
                    const p = ss.mapToItem(null, 0, ss.height + 2)
                    winMenu.openAt(win, p.x, p.y, ss.rows(), ss)
                }
                // an open menu follows its options: an account's status lands after it opens
                onOptionsChanged: if (winMenu.visible && winMenu.owner === ss) winMenu.actions = ss.rows()
            }

            // A section header, not a container: a `default property alias` also redirects
            // the component's own children into the target, putting the header and fold
            // button inside the section. The rows are a plain Column beside this.
            component SectionHead: Item {
                property string title
                property string kind
                property bool presets: true   // a section that is not a part has no preset to name
                readonly property bool open: win.secOpen(kind)
                width: col.width
                height: Theme.sectionH(34)

                InkText {
                    x: Theme.inset("settings", "left")
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.verticalCenterOffset: Theme.inkShift(this)
                    text: Theme.mark(parent.open ? "open" : "closed")
                    Behavior on rotation { NumberAnimation { duration: 120 } }
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                }
                InkText {
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.verticalCenterOffset: Theme.inkShift(this)
                    x: Theme.inset("settings", "left") + 16
                    text: parent.title
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(10); weight: Theme.weightBold
                           family: Theme.fontFamily; letterSpacing: 0.5 }
                }
                MouseArea {
                    anchors.fill: parent
                    anchors.rightMargin: parent.presets ? Theme.sp(170) : 0
                    onClicked: win.toggleSec(parent.kind)
                }
                SSelect {
                    visible: parent.presets
                    anchors.right: parent.right
                    anchors.rightMargin: Theme.inset("settings", "right")
                    anchors.verticalCenter: parent.verticalCenter
                    // Theme, a preset (matched by value), or Custom when it is neither; picking
                    // Theme restores it. `settings` and `palette` are the notifying properties that
                    // make it re-check.
                    value: {
                        const d1 = ThemeBackend.settings, d2 = ThemeBackend.palette
                        const d3 = ThemeBackend.themes, d4 = ThemeBackend.layoutsGen
                        if (!win.sectionDirty(parent.kind)) return "Theme"
                        return ThemeBackend.matchingPreset(parent.kind) || "Custom"
                    }
                    options: {
                        const dep = ThemeBackend.themes   // notifies on save/import/delete
                        return [{ value: "Theme", label: "Theme" }].concat(
                            ThemeBackend.presets(parent.kind).map(p => ({ value: p.id, label: p.name })))
                    }
                    onPicked: (v) => v === "Theme" ? win.resetSection(parent.kind) : ThemeBackend.applyPreset(parent.kind, v)
                }
            }

            // Save / Export / Import for a section, shown only while it is open
            component SectionTools: Item {
                property string title
                property string kind
                width: col.width
                height: Theme.sectionH(34)
                Row {
                    anchors.right: parent.right
                    anchors.rightMargin: Theme.gap(16)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(6)
                    SBtn { label: "Save preset"
                           onClicked: winPrompt.promptDialog(
                               "Preset name", parent.parent.title,
                               (n) => { if (n) ThemeBackend.savePreset(parent.parent.kind, n) }) }
                    SBtn { label: "Export"
                           onClicked: win.exportPreset(parent.parent.kind, StylePick.exportName(ThemeBackend,
                               parent.parent.kind, ThemeBackend.matchingPreset(parent.parent.kind), parent.parent.title)) }
                    SBtn { label: "Import"
                           onClicked: Portal.openFile("preset-import", "Import preset",
                               "Preset", ["*.json"], false) }
                }
            }

            // One shortcut row, used by the Shortcuts tab for melo's commands
            // and by a plugin's own page for that plugin's, with the same key
            // button, gesture picker and reset.
            component ShortcutRow: SRow {
                id: srow
                property var row: ({})
                readonly property string actionId: srow.row.id
                readonly property string seq: win.shortcuts[actionId] || ""
                readonly property string defSeq: SC.DEFAULTS[actionId] !== undefined
                                                 ? SC.DEFAULTS[actionId] : ""
                readonly property bool recording: win.recordingAction === actionId
                readonly property string gestureText: CMD.gestureLabel(win.gestures, actionId)
                name: srow.row.label
                desc: ""
                reserve: 300
                // headerGrid: the row's keys are one strip of ruled cells, sharing their rules
                Row {
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.headerGrid ? -Theme.gridRule : Theme.gap(6)
                    SBtn {
                        visible: srow.seq !== srow.defSeq
                        label: "Reset"
                        onClicked: win.setShortcut(srow.actionId, srow.defSeq)
                    }
                    SBtn {
                        visible: srow.seq !== ""
                        label: "Clear"
                        onClicked: win.setShortcut(srow.actionId, "")
                    }
                    SelectHead {   // gesture picker (catalog ids + clear/default)
                        id: gMa
                        visible: !SC.isEditor(srow.actionId)
                        label: srow.gestureText
                        menu: winMenu
                        onClicked: {
                            const acts = []
                            for (let i = 0; i < CMD.GESTURES.length; i++) {
                                const gid = CMD.GESTURES[i]
                                acts.push({
                                    label: CMD.LABELS[gid],
                                    act: () => win.bindGesture(gid, srow.actionId)
                                })
                            }
                            // None unbinds every gesture this command holds;
                            // Default hands them back to their default owners
                            acts.push({ label: "None",
                                        act: () => win.clearGestures(srow.actionId) })
                            if (CMD.hasGestureDefault(srow.actionId))
                                acts.push({ label: "Default",
                                            act: () => win.defaultGestures(srow.actionId) })
                            const p = gMa.mapToItem(null, 0, gMa.height + 2)
                            winMenu.openAt(win, p.x, p.y, acts, gMa)
                        }
                    }
                    Rectangle {   // key button
                        width: skText.implicitWidth + 20; height: Theme.btnH
                        radius: Theme.radii.medium
                        color: srow.recording
                               ? Qt.rgba(Theme.accent.r, Theme.accent.g, Theme.accent.b, 0.15)
                               : Theme[Theme.faceOf("button", skMa.containsMouse, skMa.pressed)]
                        border.color: srow.recording ? Theme.accent
                                    : (skMa.containsMouse ? Theme.borderStrong : Theme.border)
                        border.width: Theme.lineW(1)
                        InkText { id: skText; anchors.centerIn: parent
                               anchors.horizontalCenterOffset: Theme.pressShift(skMa.pressed)
                               anchors.verticalCenterOffset: Theme.pressShift(skMa.pressed)
                               text: srow.recording ? "Press a key..."
                                                    : SC.format(srow.seq)
                               ink: srow.recording ? "highlight" : Theme.btnInk("text")
                               // headerGrid: a key's words in a key's case, as the buttons beside it
                               step: Theme.headerGrid && Theme.typeOn ? "label@11" : ""
                               font { pixelSize: Theme.headerGrid ? Theme.fs(11, "label") : Theme.fs(11); family: Theme.fontFamily
                                      weight: Theme.headerGrid ? Theme.fw(Font.Normal, "label@11") : Font.Normal } }
                        MouseArea {
                            id: skMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: {
                                win.recordingAction = srow.recording ? "" : srow.actionId
                                if (win.recordingAction.length)
                                    keyCatcher.forceActiveFocus()
                            }
                        }
                    }
                }
            }

            // the one that undoes something wears the danger ink
            component SBtn: PushButton {}

            // a row's ⚙: the settings icon at the theme's icon size, on a push button's face
            component SGear: IconButton {
                signal clicked()
                anchors.verticalCenter: parent.verticalCenter
                framed: !Theme.linkButtons
                name: "settings"
                ink: Theme.linkButtons ? "link" : "text"
                hovered: gearMa.containsMouse
                pressed: gearMa.pressed && gearMa.containsMouse
                MouseArea { id: gearMa; anchors.fill: parent; hoverEnabled: true; onClicked: parent.clicked() }
            }

            // A background colour, picked with the colour picker rather than
            // typed as hex.
            // The list form: one chip per colour, click to change, right-click
            // to drop, + to add. The comma-separated string stays the storage
            // format; nobody has to read or write it.
            component SSwatchList: Item {
                id: swList
                property string csv: ""
                property int minCount: 1
                signal changed(string csv)
                signal previewed(string csv)
                readonly property var parts: csv.split(",").map((c) => c.trim()).filter((c) => c.length > 0)
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                width: Theme.sp(150)
                height: Math.max(Theme.sp(24), swRow.height)

                function replaceAt(i, c) {
                    const a = parts.slice(); a[i] = String(c); changed(a.join(","))
                }
                function removeAt(i) {
                    const a = parts.slice(); a.splice(i, 1); changed(a.join(","))
                }
                function append(c) {
                    changed(parts.concat([String(c)]).join(","))
                }

                Flow {
                    id: swRow
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    width: parent.width
                    spacing: Theme.gap(4)
                    layoutDirection: Qt.RightToLeft

                    // add
                    Surface {
                        width: Theme.sp(22); height: Theme.sp(22)
                        radius: Theme.radii.small
                        role: Theme.faceOf("button", addMa.containsMouse, addMa.pressed)
                        borderWidth: 1
                        borderRole: addMa.containsMouse ? "borderStrong" : "border"
                        Icon { anchors.centerIn: parent; name: "plus"; size: Theme.glyph(11)
                               anchors.horizontalCenterOffset: Theme.pressShift(addMa.pressed)
                               anchors.verticalCenterOffset: Theme.pressShift(addMa.pressed)
                               ink: Theme.btnInk("textDim") }
                        MouseArea {
                            id: addMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: {
                                const seed = swList.parts.length ? swList.parts[swList.parts.length - 1] : "#4a9eff"
                                // the seed itself is what a cancel previews: the list as it was
                                tintPickerWin.open(seed, ({ at: parent, commit: (c) => swList.append(c),
                                    preview: (c) => swList.previewed(String(c) === seed ? swList.csv
                                                                     : swList.parts.concat([String(c)]).join(",")) }))
                            }
                        }
                    }
                    // laid out right to left, so the list goes in backwards and reads in order
                    Repeater {
                        model: swList.parts.slice().reverse()
                        Rectangle {
                            id: chip
                            required property int index
                            required property string modelData
                            readonly property int at: swList.parts.length - 1 - index
                            width: Theme.sp(22); height: Theme.sp(22)
                            radius: Theme.radii.small
                            color: modelData
                            border.color: chipMa.containsMouse ? Theme.accent : Theme.border
                            border.width: chipMa.containsMouse ? 2 : 1
                            MouseArea {
                                id: chipMa; anchors.fill: parent; hoverEnabled: true
                                acceptedButtons: Qt.LeftButton | Qt.RightButton
                                onClicked: (m) => {
                                    if (m.button === Qt.RightButton) {
                                        if (swList.parts.length > swList.minCount)
                                            swList.removeAt(chip.at)
                                    } else {
                                        tintPickerWin.open(modelData, ({ at: parent, commit: (c) => swList.replaceAt(chip.at, c),
                                            preview: (c) => { const a = swList.parts.slice(); a[chip.at] = String(c); swList.previewed(a.join(",")) } }))
                                    }
                                }
                            }
                        }
                    }
                }
            }

            component SInput: InputField {
                textInput: siField
                restRole: "button"; focusRole: "button"
                property alias text: siField.text
                property string placeholder
                signal committed(string v)
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                width: Theme.sp(150); height: Theme.sp(24) + Theme.inset("input", "top") + Theme.inset("input", "bottom")
                radius: Theme.radii.medium
                TextInput {
                    id: siField
                    anchors.fill: parent
                    anchors.leftMargin: Theme.inset("input", "left")
                    anchors.rightMargin: Theme.inset("input", "right")
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    clip: true
                    font { pixelSize: Theme.fs(11); family: "monospace" }
                    onEditingFinished: parent.committed(text.trim())
                }
                InkText {
                    anchors.verticalCenter: parent.verticalCenter
                    x: Theme.inset("input", "left")   // where siField's text starts
                    visible: !siField.text.length && !siField.activeFocus
                    text: parent.placeholder
                    ink: "textFaint"
                    step: Theme.typeOn ? "placeholder@11" : ""
                    font { pixelSize: Theme.fs(11, "placeholder"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "placeholder@11") }
                }
            }

            // a tab's page is built the first time it shows and kept until the window
            // closes: the five built at once are 6,800 items
            component PageLoader: Loader {
                property bool shown: false
                property bool seen: false
                onShownChanged: if (shown) seen = true
                Component.onCompleted: if (shown) seen = true
                active: shown || seen
                visible: shown
                width: parent ? parent.width : 0
            }

            // ============ GENERAL ============
            PageLoader { shown: win.tab === "general"; sourceComponent: Column {
                width: col.width

                SRow {
                    themeKey: "source"
                    name: "Source"
                    SSelect { value: Settings.homeSource
                              options: [ { value: "ytmusic", label: "YouTube Music" },
                                         { value: "youtube", label: "YouTube" } ]
                              onPicked: (v) => Settings.homeSource = v }
                }
                SRow {
                    themeKey: "prefetchNextTrack"
                    name: "Prefetch next track"
                    desc: pfS.shown === 0 ? "Immediately"
                          : "At " + Math.round(pfS.shown) + "%"
                    SSlider { id: pfS; from: 0; to: 95; step: 5; value: Settings.prefetchPercent
                              onCommitted: (v) => Settings.prefetchPercent = Math.round(v) }
                }
                SRow {
                    id: deviceRow
                    themeKey: "playbackDevice"
                    objectName: "playbackDeviceRow"
                    readonly property var devices: typeof AudioDevices !== "undefined" ? AudioDevices : null
                    name: "Playback device"
                    reserve: Theme.sp(240)
                    error: devices && devices.missing.length
                           ? devices.missing + " is not connected. Playing on the system default." : ""
                    SSelect { objectName: "playbackDeviceSelect"
                              width: Math.min(implicitWidth, Theme.sp(220))
                              value: deviceRow.devices && !deviceRow.devices.missing.length ? deviceRow.devices.chosen : ""
                              options: deviceRow.devices ? deviceRow.devices.options : [{ value: "", label: "System default" }]
                              onPicked: (v) => { if (deviceRow.devices) deviceRow.devices.choose(v) } }
                }
                SRow {
                    themeKey: "crossfade"
                    name: "Crossfade"
                    desc: cfS.shown === 0 ? "Off" : cfS.shown.toFixed(1) + "s"
                    SSlider { id: cfS; from: 0; to: 12; step: 0.5; value: Settings.crossfadeSeconds
                              onCommitted: (v) => Settings.crossfadeSeconds = v }
                }
                SRow {
                    themeKey: "crossfadeOnSkip"
                    name: "Crossfade on skip"
                    SToggle { checked: win.cfOnSkip
                              onToggled: (v) => { win.cfOnSkip = v; Settings.uiSet("crossfadeOnSkip", v) } }
                }
                SRow {
                    themeKey: "videoQuality"
                    name: "Video quality"
                    // SSelect matches on strings; the setting is stored as a number
                    SSelect { value: String(Settings.uiGet("videoQuality", 720))
                              options: [{ value: "360", label: "360p" }, { value: "480", label: "480p" },
                                        { value: "720", label: "720p" }, { value: "1080", label: "1080p" }]
                              onPicked: (v) => { value = v; Settings.uiSet("videoQuality", Number(v)) } }
                }
                SRow {
                    themeKey: "videoFit"
                    name: "Video fit"
                    SSelect { value: String(Settings.uiGet("videoFit", "fill"))
                              options: [{ value: "fill", label: "Fill" }, { value: "fit", label: "Fit" },
                                        { value: "stretch", label: "Stretch" }]
                              onPicked: (v) => { value = v; Settings.uiSet("videoFit", v) } }
                }
                SRow {
                    themeKey: "overlayControls"
                    name: "Overlay controls"
                    SSelect { value: String(Settings.uiGet("detachedControls", "bar"))
                              options: [{ value: "bar", label: "Off" }, { value: "over", label: "On" }]
                              onPicked: (v) => { value = v; Settings.uiSet("detachedControls", v) } }
                }
                SRow {
                    themeKey: "miniPlayerWithAWindowOpen"
                    name: "Mini player with a window open"
                    SSelect { value: Settings.uiGet("detachedHideBar", false) === true ? "hide" : "show"
                              options: [{ value: "show", label: "Show" }, { value: "hide", label: "Hide" }]
                              onPicked: (v) => { value = v; Settings.uiSet("detachedHideBar", v === "hide") } }
                }
                SRow {
                    themeKey: "skipSilence"
                    name: "Skip silence"
                    SToggle { checked: Settings.silenceSkip
                              onToggled: (v) => Settings.silenceSkip = v }
                }
                SRow {
                    themeKey: "skipOnDislike"
                    name: "Skip on dislike"
                    SToggle { checked: (win.uiGen, Settings.uiGet("dislikeSkips", true) !== false)
                              onToggled: (v) => Settings.uiSet("dislikeSkips", v) }
                }
                SRow {
                    id: sbRow
                    themeKey: "sponsorBlock"
                    objectName: "sponsorBlockRow"
                    name: "SponsorBlock"
                    reserve: sbCats.width + Theme.gap(10) + sbSwitch.width + Theme.gap(16)
                    readonly property bool on: (win.uiGen, Settings.uiGet("sponsorBlock", SB.DEFAULT_ON) !== false)
                    readonly property var skip: (win.uiGen, SB.skipList(Settings.uiGet(SB.SKIP_KEY, null)))
                    Row {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(10)
                        // the categories that skip, ticked in one list
                        SelectHead {
                            id: sbCats
                            objectName: "sponsorBlockCategories"
                            anchors.verticalCenter: parent.verticalCenter
                            enabled: sbRow.on
                            label: SB.summary(sbRow.skip)
                            menu: winMenu
                            function rows() {
                                return SB.CATEGORIES.map((c) => ({ label: c.label, check: sbRow.skip.indexOf(c.key) >= 0, keep: true,
                                    act: () => Settings.uiSet(SB.SKIP_KEY, SB.toggled(sbRow.skip, c.key, sbRow.skip.indexOf(c.key) < 0)) }))
                            }
                            onClicked: {
                                const p = sbCats.mapToItem(null, 0, sbCats.height + 2)
                                winMenu.openAt(win, p.x, p.y, sbCats.rows(), sbCats)
                                winMenu.rowsOf = () => sbCats.rows()
                            }
                        }
                        MToggle {
                            id: sbSwitch
                            anchors.verticalCenter: parent.verticalCenter
                            checked: (win.uiGen, Settings.uiGet("sponsorBlock", SB.DEFAULT_ON) !== false)
                            onToggled: (v) => Settings.uiSet("sponsorBlock", v)
                        }
                    }
                }
                SRow {
                    themeKey: "splash"
                    objectName: "splashRow"
                    name: "Splash"
                    SSelect { objectName: "splashSelect"
                              value: (win.uiGen, String(Settings.uiGet("splashSource", "theme")))
                              options: [{ value: "theme", label: "Theme's" }, { value: "melo", label: "melo's" },
                                        { value: "off", label: "Off" }]
                              onPicked: (v) => Settings.uiSet("splashSource", v) }
                }
                // Off is the startupSound switch; the other two pick the file
                SRow {
                    themeKey: "startupSound"
                    objectName: "startupSoundRow"
                    name: "Startup sound"
                    SSelect { objectName: "startupSoundSelect"
                              value: (win.uiGen, Settings.uiGet("startupSound", true) === false ? "off"
                                      : String(Settings.uiGet("startupSoundSource", "theme")))
                              options: [{ value: "theme", label: "Theme's" }, { value: "melo", label: "melo's" },
                                        { value: "off", label: "Off" }]
                              onPicked: (v) => {
                                  if (v !== "off") Settings.uiSet("startupSoundSource", v)
                                  Settings.uiSet("startupSound", v !== "off")
                              } }
                }
                SRow {
                    themeKey: "discordRichPresence"
                    name: "Discord Rich Presence"
                    SToggle { checked: Settings.discordStatus
                              onToggled: (v) => Settings.discordStatus = v }
                }
                SRow {
                    themeKey: "checkAutomatically"
                    objectName: "checkUpdatesRow"
                    visible: win.updatable
                    name: "Check automatically"
                    SToggle { checked: win.checkUpdates
                              onToggled: (v) => { win.checkUpdates = v; Settings.uiSet("checkUpdates", v) } }
                }
                SRow {
                    themeKey: "updates"
                    objectName: "updatesRow"
                    visible: win.updatable
                    reserve: 300
                    name: "Updates"
                    desc: win.updateStatus
                    Row {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(8)
                        SBtn { objectName: "updateNotesBtn"; label: "What's new"
                               anchors.verticalCenter: parent.verticalCenter
                               visible: win.updatable && Updater.notes.length > 0 && Updater.state !== ""
                               onClicked: win.updateNotesRequested() }
                        SBtn { objectName: "updateRestartBtn"; label: "Restart"
                               anchors.verticalCenter: parent.verticalCenter
                               visible: win.updatable && Updater.state === "ready"
                               onClicked: Updater.restart() }
                        SBtn { objectName: "checkUpdatesNow"; label: "Check now"
                               anchors.verticalCenter: parent.verticalCenter
                               visible: win.updatable && Updater.state !== "downloading" && Updater.state !== "ready"
                               enabled: win.updatable && !Updater.checking
                               onClicked: Updater.checkNow() }
                    }
                }
                SRow {
                    themeKey: "applicationsMenu"
                    objectName: "appMenuRow"
                    visible: typeof AppMenu !== "undefined" && AppMenu !== null && AppMenu.available
                    name: "Applications menu"
                    SToggle { checked: typeof AppMenu !== "undefined" && AppMenu !== null && AppMenu.integrated
                              onToggled: (v) => AppMenu.integrated = v }
                }
                SRow {
                    themeKey: "addToLibrary"
                    name: "Add to Library"
                    SSelect { value: String(Settings.uiGet("libraryDefault", "library"))
                              options: [ { value: "library", label: "Add only" },
                                         { value: "download", label: "Add + download" } ]
                              onPicked: (v) => { value = v; Settings.uiSet("libraryDefault", v) } }
                }
                SRow {
                    themeKey: "addToPlaylist"
                    name: "Add to Playlist"
                    SSelect { value: String(Settings.uiGet("playlistDefault", "playlist"))
                              options: [ { value: "playlist", label: "Add only" },
                                         { value: "download", label: "Add + download" } ]
                              onPicked: (v) => { value = v; Settings.uiSet("playlistDefault", v) } }
                }
                SRow {
                    themeKey: "thumbnailQuality"
                    name: "Thumbnail quality"
                    SSelect { value: String(Settings.uiGet("thumbQuality", "medium"))
                              options: [ { value: "low", label: "Low" },
                                         { value: "medium", label: "Medium" },
                                         { value: "high", label: "High" } ]
                              onPicked: (v) => { value = v; Settings.uiSet("thumbQuality", v) } }
                }
                SRow {
                    themeKey: "memory"
                    objectName: "memoryRow"
                    name: "Memory saver"
                    SSelect { value: (win.uiGen, String(Settings.uiGet("memory", "smooth")))
                              options: [ { value: "smooth", label: "Off" },
                                         { value: "balanced", label: "Balanced" },
                                         { value: "low", label: "Maximum" } ]
                              onPicked: (v) => Settings.uiSet("memory", v) }
                }
                SRow {
                    themeKey: "scrollSpeed"
                    name: "Scroll speed"
                    desc: Math.round(scS.shown) + (Math.round(scS.shown) === 1 ? " row" : " rows")
                    SSlider { id: scS; from: 1; to: 10; step: 1; value: win.scrollSpeed
                              onCommitted: (v) => { win.scrollSpeed = Math.round(v)
                                                    Settings.uiSet("scrollSpeed", Math.round(v)) } }
                }
                SRow {
                    themeKey: "tileGrowth"
                    name: "Tile growth"
                    desc: (Math.round(tgS.shown * 10) / 10) + "%"
                    SSlider { id: tgS; from: 0; to: 8; step: 0.5
                              value: win.tileGrowth
                              onCommitted: (v) => { win.tileGrowth = Math.round(v * 10) / 10
                                                    Settings.uiSet("tileGrowth", win.tileGrowth) } }
                }
                SRow {
                    themeKey: "fractionalScalingFix"
                    name: "Fractional scaling fix"
                    desc: win.gridStep > 1 ? "" : "Not needed at this scale"
                    SToggle { checked: win.gridSnap
                              onToggled: (v) => { win.gridSnap = v; Settings.uiSet("gridSnap", v) } }
                }
                SRow {
                    themeKey: "downloadFolder"
                    name: "Download folder"
                    desc: Settings.downloadPath
                    Item { }
                }
                SRow {
                    themeKey: "importLocalFiles"
                    name: "Import local files"
                    SBtn { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           label: "Import…"; onClicked: importDialog.open() }
                }
            } }

            // ============ PERSONALIZATION ============
            PageLoader { shown: win.tab === "personalization"; sourceComponent: Column {
                width: col.width

                SRow {
                    themeKey: "accountProfile"
                    // One choice: a browser is an account as a profile is, and
                    // a signed-in one says whose it is.
                    name: "Account/Profile"
                    SSelect { objectName: "accountSelect"
                              // a browser is read when picked, not when this opens
                              onOpening: AccountStore.refresh(true)
                              value: { const a = Accounts.activeOf(win.accountEntries); return a ? a.key : "" }
                              options: win.accountEntries.map((e) => ({ value: e.key, label: e.label }))
                              onPicked: (v) => {
                                  const e = win.accountEntries.find((x) => x.key === v)
                                  if (e) AccountStore.choose(e, winPrompt)
                              } }
                }
                SRow {
                    themeKey: "subscribeMode"
                    // only a signed-in browser has two places to subscribe
                    visible: Settings.cookieSource === "browser"
                    name: "Subscribe"
                    SSelect { objectName: "subscribeMode"
                              value: Settings.subscribeMode
                              options: [ { value: "ask", label: "Ask" },
                                         { value: "youtube", label: "On YouTube" },
                                         { value: "melo", label: "Only in melo" } ]
                              onPicked: (v) => Settings.subscribeMode = v }
                }
                SRow {
                    themeKey: "playbackCookies"
                    name: "Playback cookies"
                    visible: Settings.cookieSource !== "browser"
                    Row {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(6)
                        SSelect { visible: Settings.streamCookieSource === "browser"
                                  objectName: "playbackBrowserSelect"
                                  value: Settings.browser
                                  options: win.accountEntries.filter((e) => e.kind === "browser")
                                                             .map((e) => ({ value: e.id, label: e.label }))
                                  anchors.right: undefined; anchors.verticalCenter: undefined
                                  onPicked: (v) => AccountStore.withAccess(v, winPrompt, () => Settings.browser = v) }
                        SSelect { objectName: "playbackCookieSource"
                                  value: Settings.streamCookieSource
                                  options: [{ value: "same", label: "Same" }, { value: "browser", label: "Browser" }]
                                  anchors.right: undefined; anchors.verticalCenter: undefined
                                  onPicked: (v) => v === "browser"
                                      ? AccountStore.withAccess(Settings.browser, winPrompt, () => Settings.streamCookieSource = v)
                                      : Settings.streamCookieSource = v }
                    }
                }
                Item {   // profile management strip
                    readonly property string themeScope: "settings.profiles"
                    readonly property string themeLabel: "Profiles"
                    visible: Settings.cookieSource === "guest"
                    width: col.width; height: 30
                    Row {
                        anchors.right: parent.right; anchors.rightMargin: Theme.gap(16)
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(6)
                        SBtn { id: newProfileBtn; label: "New"
                               readonly property string themeScope: "settings.profiles.new"
                               readonly property string themeLabel: "New profile"
                               // a refused name is asked again with what was wrong
                               function ask(title, initial) {
                                   winPrompt.promptDialog(title, initial, (name) => {
                                       if (!name || !name.trim()) return
                                       const n = name.trim()
                                       // a taken name, in any case: the sidecar refuses it and says so
                                       sidecar.rpc("cookies/create", { name: n }, (r) => {
                                           if (!r.ok) { newProfileBtn.ask(String(r.error), n); return }
                                           Settings.cookieProfile = n
                                           win.refreshProfiles()
                                       })
                                   })
                               }
                               onClicked: newProfileBtn.ask("New profile name", "") }
                        SBtn { id: renameProfileBtn; label: "Rename"
                               readonly property string themeScope: "settings.profiles.rename"
                               readonly property string themeLabel: "Rename profile"
                               function ask(title, initial) {
                                   winPrompt.promptDialog(title, initial, (name) => {
                                       if (!name || !name.trim()) return
                                       const n = name.trim()
                                       if (n === Settings.cookieProfile) return   // a taken name: the sidecar says so
                                       sidecar.rpc("cookies/rename",
                                           { oldName: Settings.cookieProfile, newName: n }, (r) => {
                                           if (!r.ok) { renameProfileBtn.ask(String(r.error), n); return }
                                           Settings.cookieProfile = n
                                           win.refreshProfiles()
                                       })
                                   })
                               }
                               onClicked: renameProfileBtn.ask("Rename profile", Settings.cookieProfile) }
                        SBtn { label: "Delete"; danger: true
                               readonly property string themeScope: "settings.profiles.delete"
                               readonly property string themeLabel: "Delete profile"
                               visible: win.cookieProfiles.length > 1
                               onClicked: winPrompt.confirmDialog(
                                   "Delete profile \"" + Settings.cookieProfile + "\"?", (ok) => {
                                   if (ok !== true) return
                                   const dead = Settings.cookieProfile
                                   sidecar.rpc("cookies/delete", { name: dead }, () => {
                                       const rest = win.cookieProfiles.filter(p => p !== dead)
                                       Settings.cookieProfile = rest.length ? rest[0] : "Default"
                                       win.refreshProfiles()
                                   })
                               }) }
                    }
                }
                SRow {
                    themeKey: "importBrowserCookies"
                    visible: Settings.cookieSource === "guest"
                    name: "Import browser cookies"
                    desc: win.importFailed ? "" : win.importResult
                    error: win.importFail ? win.importFail.text : ""
                    Row {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(6)
                        SSelect { value: win.importBrowser
                                  options: win.browserOptions
                                  // clear the self-anchor: it conflicts inside a Row
                                  anchors.right: undefined; anchors.verticalCenter: undefined
                                  onPicked: (v) => win.importBrowser = v }
                        SBtn { objectName: "importReport"; visible: !!win.importFail && win.importFail.report
                               label: "Report…"
                               onClicked: Report.send(Settings, "cookies", win.importBrowser,
                                                      { message: win.importFail.text, browser: win.importBrowser,
                                                        error: win.importError }) }
                        SBtn { objectName: "importButton"; label: win.importing ? "..." : "Import"
                               // an import already running: nothing to press
                               enabled: !win.importing
                               onClicked: AccountStore.withAccess(win.importBrowser, winPrompt, () => {
                                   win.importing = true
                                   win.importResult = ""
                                   sidecar.rpc("cookies/import",
                                       { browser: win.importBrowser,
                                         profile: Settings.cookieProfile }, (r) => {
                                       win.importing = false
                                       win.importError = r.ok ? "" : String(r.error || "")
                                       win.importResult = (r.ok && r.result && r.result.count !== undefined)
                                           ? "Imported " + r.result.count + " cookies" : "Import failed"
                                   })
                               }) }
                    }
                }
                // each browser melo may read; off stops every read of it
                SRow {
                    themeKey: "readFirefoxCookies"
                    objectName: "browserAccess:firefox"
                    visible: win.accessBrowsers.indexOf("firefox") >= 0
                    name: "Read Firefox cookies"
                    SToggle { checked: Accounts.allowedIn(AccountStore.access, "firefox")
                              onToggled: (v) => Settings.setBrowserAllowed("firefox", v) }
                }
                SRow {
                    themeKey: "readChromeCookies"
                    objectName: "browserAccess:chrome"
                    visible: win.accessBrowsers.indexOf("chrome") >= 0
                    name: "Read Chrome cookies"
                    SToggle { checked: Accounts.allowedIn(AccountStore.access, "chrome")
                              onToggled: (v) => Settings.setBrowserAllowed("chrome", v) }
                }
                SRow {
                    themeKey: "readChromiumCookies"
                    objectName: "browserAccess:chromium"
                    visible: win.accessBrowsers.indexOf("chromium") >= 0
                    name: "Read Chromium cookies"
                    SToggle { checked: Accounts.allowedIn(AccountStore.access, "chromium")
                              onToggled: (v) => Settings.setBrowserAllowed("chromium", v) }
                }
                SRow {
                    themeKey: "readBraveCookies"
                    objectName: "browserAccess:brave"
                    visible: win.accessBrowsers.indexOf("brave") >= 0
                    name: "Read Brave cookies"
                    SToggle { checked: Accounts.allowedIn(AccountStore.access, "brave")
                              onToggled: (v) => Settings.setBrowserAllowed("brave", v) }
                }
                SRow {
                    themeKey: "readEdgeCookies"
                    objectName: "browserAccess:edge"
                    visible: win.accessBrowsers.indexOf("edge") >= 0
                    name: "Read Edge cookies"
                    SToggle { checked: Accounts.allowedIn(AccountStore.access, "edge")
                              onToggled: (v) => Settings.setBrowserAllowed("edge", v) }
                }
                SRow {
                    themeKey: "resetGuestSession"
                    visible: Settings.cookieSource === "guest"
                    name: "Reset guest session"
                    SBtn { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           label: "Reset"; danger: true
                           onClicked: winPrompt.confirmDialog(
                               "Reset the guest session? Recommendations will start over.",
                               (ok) => { if (ok === true) sidecar.rpc("cookies/resetGuest",
                                   { profile: Settings.cookieProfile }, () => win.guestReset()) }) }
                }
                SRow {
                    themeKey: "improveRecommendations"
                    // there is nothing to report to without a session
                    visible: Settings.cookieSource !== "none"
                    name: "Improve recommendations"
                    SToggle { checked: Settings.sendPlayback
                              onToggled: (v) => Settings.sendPlayback = v }
                }
                SRow {
                    themeKey: "youtubeLanguage"
                    name: "YouTube language"
                    SearchSelect {
                        options: Locales.options(win.localeList)
                        value: Settings.language
                        placeholder: "System"
                        onPicked: (v) => Settings.language = v
                    }
                }
                SRow {
                    themeKey: "youtubeRegion"
                    name: "YouTube region"
                    SearchSelect {
                        options: Locales.regionOptions(win.regionList)
                        value: Settings.region
                        placeholder: "System"
                        onPicked: (v) => Settings.region = v
                    }
                }
                SRow {
                    themeKey: "autoGeneratedLyrics"
                    name: "Auto-generated lyrics"
                    SToggle { checked: Settings.lyricsAutoCaptions
                              onToggled: (v) => Settings.lyricsAutoCaptions = v }
                }
                SRow {
                    themeKey: "ytDlpChannel"
                    name: "yt-dlp channel"
                    SSelect { value: Settings.ytdlpChannel
                              options: [ { value: "stable", label: "Stable" },
                                         { value: "nightly", label: "Nightly" } ]
                              onPicked: (v) => sidecar.rpc("ytdlp/setChannel", { channel: v },
                                                           () => Settings.refresh()) }
                }
                SRow {
                    themeKey: "autoTagNewTracks"
                    name: "Auto-tag new tracks"
                    SToggle { checked: Settings.metadataAutoEnrich === "new"
                              onToggled: (v) => Settings.metadataAutoEnrich = v ? "new" : "off" }
                }
                SRow {
                    themeKey: "names"
                    name: "Names"
                    SSelect { value: (win.uiGen, Settings.uiGet("nameScript", "original") === "app" ? "app" : "original")
                              options: [{ value: "original", label: "Original script" }, { value: "app", label: "App language" }]
                              onPicked: (v) => Settings.uiSet("nameScript", v) }
                }
                // which services tagging may contact — auto-tag, the library's
                // auto-tag button and the metadata editor's lookup alike
                SRow {
                    themeKey: "tagWithYouTubeMusic"
                    visible: win.autoTagOn
                    name: "Tag with YouTube Music"
                    SToggle { checked: Settings.tagYoutubeMusic
                              onToggled: (v) => Settings.tagYoutubeMusic = v }
                }
                SRow {
                    themeKey: "tagWithMusicBrainz"
                    visible: win.autoTagOn
                    name: "Tag with MusicBrainz"
                    SToggle { checked: Settings.tagMusicBrainz
                              onToggled: (v) => Settings.tagMusicBrainz = v }
                }
                SRow {
                    themeKey: "tagWithDeezer"
                    visible: win.autoTagOn
                    name: "Tag with Deezer"
                    SToggle { checked: Settings.tagDeezer
                              onToggled: (v) => Settings.tagDeezer = v }
                }
                SRow {
                    themeKey: "tagWithLastFm"
                    visible: win.autoTagOn
                    name: "Tag with Last.fm"
                    SToggle { checked: Settings.tagLastfm
                              onToggled: (v) => Settings.tagLastfm = v }
                }
                // Last.fm is asked only with a key, so the key sits under its
                // switch and says so while it is missing.
                SRow {
                    themeKey: "lastFmAPIKey"
                    visible: win.autoTagOn && Settings.tagLastfm
                    name: "Last.fm API key"
                    desc: Settings.lastfmApiKey.length ? "" : "Required · last.fm/api"
                    SInput { text: Settings.lastfmApiKey
                             placeholder: "Required"
                             onCommitted: (v) => Settings.lastfmApiKey = v }
                }
                SRow {
                    themeKey: "tagWithAcoustID"
                    visible: win.autoTagOn
                    name: "Tag with AcoustID"
                    SToggle { checked: (win.uiGen, Settings.uiGet("tagAcoustid", true) !== false)
                              onToggled: (v) => Settings.uiSet("tagAcoustid", v) }
                }
                SRow {
                    themeKey: "acoustIDAPIKey"
                    visible: win.autoTagOn && (win.uiGen, Settings.uiGet("tagAcoustid", true) !== false)
                    name: "AcoustID API key"
                    SInput { text: (win.uiGen, String(Settings.uiGet("acoustidApiKey", "")))
                             placeholder: "Default"
                             onCommitted: (v) => Settings.uiSet("acoustidApiKey", v.trim()) }
                }
                SRow {
                    themeKey: "autoTagLibrary"
                    name: "Auto-tag library"
                    desc: win.enriching ? win.enrichDone + " / " + win.enrichTotal
                                        : win.enrichFailed ? "" : win.enrichResult
                    error: win.enrichFail ? win.enrichFail.text : ""
                    Row {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(6)
                        SBtn { objectName: "taggingReport"; visible: !!win.enrichFail && win.enrichFail.report
                               label: "Report…"
                               onClicked: Report.send(Settings, "tagging", "", { message: win.enrichFail.text,
                                                                                error: win.enrichError }) }
                        // one pass at a time
                        SBtn { visible: !win.enriching; label: "Heuristic"
                               onClicked: win.startEnrich("heuristic") }
                        SBtn { visible: !win.enriching; label: "API"
                               onClicked: win.startEnrich("api+heuristic") }
                        SBtn { visible: win.enriching; label: "Stop"
                               onClicked: sidecar.rpc("metadata/batchStop", {}, () => {}) }
                    }
                }
                SRow {
                    themeKey: "artPriority"
                    name: "Art priority"
                    SSelect { value: String(Settings.uiGet("artPriority", "album"))
                              options: [ { value: "album", label: "Album art" },
                                         { value: "thumbnail", label: "Thumbnail" } ]
                              onPicked: (v) => { value = v; Settings.uiSet("artPriority", v) } }
                }
                SRow {
                    themeKey: "downloadAll"
                    name: "Download all"
                    SBtn {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        label: "Download"
                        onClicked: {
                            const nd = Library.allTracks()
                                .filter((t) => !t.downloaded).map((t) => t.id)
                            if (nd.length) Library.downloadAll(nd)
                        }
                    }
                }
            } }

            // ============ APPEARANCE ============
            // The theme melo wears, its tints, its shape and font; every
            // other part is edited on the thing itself (Edit…).
            PageLoader { shown: win.tab === "appearance"; sourceComponent: Column {
                width: col.width
                SRow {
                    themeKey: "theme"
                    name: "Theme"
                    SBtn {
                        objectName: "allThemesButton"
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        label: "All themes… (" + ThemeBackend.themes.length + ")"
                        onClicked: { allThemesLoader.active = true; (allThemesLoader.item as AllThemesWindow).openBeside(win) }
                    }
                }
                // the worn theme, the favourites and the recently worn, one row;
                // the cells' outer half-gaps sit outside the insets, so the tiles
                // line up with the row's label and control
                ThemeShelf {
                    id: themeShelf
                    x: Theme.inset("settings", "left") - gap / 2
                    width: col.width - Theme.inset("settings", "left") - Theme.inset("settings", "right") + gap
                    currentId: ThemeBackend.activeId
                    onPickRequested: (id) => AppearanceDraft.pick(id, winChoice)
                    onMenuRequested: (id, at, point) => {
                        const p = at.mapToItem(null, point.x, point.y)
                        const fav = Prefs.favourites(Settings).indexOf(id) >= 0
                        winMenu.openAt(win, p.x, p.y, AppearanceDraft.tileRows(id, winChoice, (t) => {
                            allThemesLoader.active = true
                            const aw = allThemesLoader.item as AllThemesWindow
                            aw.openBeside(win)
                            aw.takeParts(t)
                        }, fav, (t) => Prefs.toggleFavourite(Settings, t)))
                    }
                }
                Flow {
                    width: col.width - Theme.inset("settings", "left") - Theme.inset("settings", "right")
                    x: Theme.inset("settings", "left")
                    topPadding: Theme.gap(6)
                    bottomPadding: Theme.gap(6)
                    spacing: Theme.gap(6)
                    SBtn { objectName: "settingsEdit"; label: "Edit…"
                           readonly property string themeScope: "settings.theme.edit"
                           readonly property string themeLabel: "Edit theme"
                           onClicked: win.editAppearanceRequested() }
                    SBtn { visible: AppearanceDraft.canSave; label: "Save"
                           readonly property string themeScope: "settings.theme.save"
                           readonly property string themeLabel: "Save theme"
                           onClicked: AppearanceDraft.save() }
                    SBtn { label: "Save as…"; onClicked: AppearanceDraft.saveAs(winChoice, null)
                           readonly property string themeScope: "settings.theme.saveAs"
                           readonly property string themeLabel: "Save theme as" }
                    SBtn { visible: ThemeBackend.dirty; label: "Discard"; onClicked: AppearanceDraft.discard(winChoice)
                           readonly property string themeScope: "settings.theme.discard"
                           readonly property string themeLabel: "Discard changes" }
                    SBtn { label: "Export"
                           readonly property string themeScope: "settings.theme.export"
                           readonly property string themeLabel: "Export theme"
                           onClicked: Portal.saveFile("theme-export", "Export theme",
                               ThemeBackend.activeName + ".melotheme", "Theme", ["*.melotheme"]) }
                    SBtn { label: AppearanceDraft.readying.length && AppearanceDraft.readyFrom === "import" ? "Importing…"
                                  : !win.themeImportTicket ? "Import"
                                  : ThemeBackend.importTicket === win.themeImportTicket && ThemeBackend.importTotal > 0
                                    ? "Importing… " + ThemeBackend.importDone + "/" + ThemeBackend.importTotal : "Importing…"
                           enabled: !win.themeImportTicket && !(AppearanceDraft.readying.length && AppearanceDraft.readyFrom === "import")
                           readonly property string themeScope: "settings.theme.import"
                           readonly property string themeLabel: "Import theme"
                           onClicked: Portal.openFile("theme-import", "Import theme",
                               "Theme", ["*.json", "*.melotheme"], false) }
                    SBtn { visible: !ThemeBackend.activeBuiltIn; label: "Rename…"
                           readonly property string themeScope: "settings.theme.rename"
                           readonly property string themeLabel: "Rename theme"
                           onClicked: AppearanceDraft.rename(ThemeBackend.activeId, winChoice) }
                    SBtn { visible: !ThemeBackend.activeBuiltIn
                           readonly property string themeScope: "settings.theme.delete"
                           readonly property string themeLabel: "Delete theme"
                           label: "Delete"; danger: true
                           onClicked: winPrompt.confirmDialog(
                               "Delete theme \"" + ThemeBackend.activeName + "\"?",
                               (ok) => { if (ok === true) ThemeBackend.deleteTheme(ThemeBackend.activeId) }) }
                }
                InkText {
                    readonly property string themeScope: "settings.theme.notice"
                    readonly property string themeLabel: "Theme notice"
                    visible: win.themeNotice.length > 0
                    x: Theme.inset("settings", "left")
                    width: col.width - x - Theme.inset("settings", "right")
                    text: win.themeNotice
                    ink: win.themeNoticeBad ? "danger" : "textDim"
                    wrapMode: Text.Wrap
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                // the worn theme's colour and transparency presets
                Column {
                    id: presetSec
                    objectName: "presetSection"
                    width: col.width
                    readonly property var colours: ThemeBackend.colourPresets
                    readonly property var glass: ThemeBackend.transparencyPresets
                    SRow {
                        themeKey: "colourMode"
                        objectName: "presetRow:mode"
                        visible: PresetRows.modeShown(presetSec.colours)
                        name: "Mode"
                        reserve: modeSeg.width + Theme.gap(12)
                        ModeSegment {
                            id: modeSeg
                            objectName: "modeSegment"
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            value: ThemeBackend.colourMode
                            onPicked: (v) => ThemeBackend.colourMode = v
                        }
                    }
                    Repeater {
                        model: PresetRows.count(presetSec.colours)
                        SRow {
                            id: swatchRow
                            required property int index
                            readonly property var rowHead: PresetRows.head(presetSec.colours, index)
                            readonly property string kind: rowHead.kind
                            readonly property var list: PresetRows.listOf(presetSec.colours, kind, ThemeBackend.colourCustoms)
                            readonly property string pick: PresetRows.pickOf(ThemeBackend, kind)
                            objectName: "presetRow:" + (kind || "colours")
                            visible: PresetRows.swatchesShown(list)
                            name: rowHead.label
                            desc: PresetRows.shown(list, pick)
                            // a row with a Custom swatch keeps the + cell, so the + moves nothing;
                            // past what fits beside an 80 px label the cells wrap into even lines
                            readonly property int cells: list.length + (list.some(p => p.id === "custom") ? 1 : 0)
                            readonly property real cellW: Theme.ctl(32) + Theme.gap(4)
                            readonly property int room: Math.max(1, Math.floor((width - Theme.inset("settings", "left") - Theme.inset("settings", "right")
                                                                                - Theme.sp(80) - Theme.gap(12) + Theme.gap(4)) / cellW))
                            readonly property int columns: cells > room ? Math.ceil(cells / Math.ceil(cells / room)) : 0
                            reserve: (columns > 0 ? columns : cells) * cellW - Theme.gap(4) + Theme.gap(12)
                            PresetSwatches {
                                id: swatches
                                objectName: "presetSwatches:" + (swatchRow.kind || "colours")
                                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                columns: swatchRow.columns
                                presets: swatchRow.list
                                current: swatchRow.pick
                                canAdd: swatchRow.pick === "custom"
                                addTip: "Save colours"
                                onPicked: (id) => PresetRows.pick(ThemeBackend, swatchRow.kind, swatchRow.list, id)
                                onAddRequested: AppearanceDraft.saveColours(winChoice, swatchRow.kind)
                                onMenuRequested: (id, from, point) => {
                                    // Custom saves; the user's own swatches delete
                                    const own = swatchRow.list.find(s => s.id === id)
                                    let rows = []
                                    if (id === "custom")
                                        rows = [{ label: "Save colours…", act: () => AppearanceDraft.saveColours(winChoice, swatchRow.kind) }]
                                    else if (own && own.builtIn === false)
                                        rows = [{ label: "Rename…", act: () => winChoice.prompt("Rename", own.name, (n) => {
                                                     if (n === null) return
                                                     const t = String(n).trim()
                                                     if (!t.length) { winChoice.error("Name is empty. Type a name."); return }
                                                     ThemeBackend.renamePreset("colours", id, t) }) },
                                                { label: "Light", rule: true, check: own.mode === "light", act: () => ThemeBackend.setPresetMode(id, "light") },
                                                { label: "Dark", check: own.mode === "dark", act: () => ThemeBackend.setPresetMode(id, "dark") },
                                                { label: "Desktop", check: own.mode === "desktop", act: () => ThemeBackend.setPresetMode(id, "desktop") },
                                                { label: "Delete", rule: true, act: () => winChoice.ask("Delete " + own.name + "?", ["Delete", "Cancel"],
                                                     (i) => { if (i === 0) ThemeBackend.deletePreset("colours", id) }) }]
                                    rows.push({ label: "Edit art…", rule: rows.length > 0, act: () => {
                                        if (id !== swatchRow.pick) PresetRows.pick(ThemeBackend, swatchRow.kind, swatchRow.list, id)
                                        win.editArt(from) } })
                                    const p = from.mapToItem(null, point.x, point.y)
                                    winMenu.openAt(win, p.x, p.y, rows, from)
                                }
                            }
                        }
                    }
                    // segments, or a list past four presets; Custom under the name keeps the worn one marked
                    SRow {
                        id: glassRow
                        themeKey: "transparencyPreset"
                        objectName: "presetRow:transparency"
                        readonly property var options: PresetRows.options(presetSec.glass)
                        readonly property bool segments: PresetRows.segmentsFit(presetSec.glass)
                        visible: PresetRows.glassShown(presetSec.glass, ThemeBackend.transparencyCustom)
                        name: "Transparency"
                        desc: segments && ThemeBackend.transparencyCustom ? "Custom" : ""
                        descRoom: true
                        reserve: (segments ? glassSeg.width : Theme.sp(150)) + Theme.gap(12)
                        SegmentPick {
                            id: glassSeg
                            objectName: "transparencySegment"
                            key: "transparency"
                            visible: glassRow.segments
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            options: glassRow.segments ? glassRow.options : []
                            value: ThemeBackend.wornTransparency
                            onPicked: (v) => ThemeBackend.pickTransparency(v)
                        }
                        SSelect {
                            objectName: "transparencyPick"
                            visible: !glassRow.segments
                            value: ThemeBackend.transparencyCustom ? "Custom" : ThemeBackend.wornTransparency
                            options: glassRow.options
                            onPicked: (v) => ThemeBackend.pickTransparency(v)
                        }
                    }
                    // the user's transparency, while the worn preset is see-through
                    SRow {
                        themeKey: "transparencyAmount"
                        objectName: "amountRow"
                        visible: glassRow.visible && win.seeThrough
                        name: "Amount"
                        desc: Math.round(glassAmountS.shown * 100) + "%"
                        SSlider { id: glassAmountS; objectName: "transparencyAmount"
                                  from: 0; to: 2; step: 0.05
                                  value: (win.uiGen, Number(Settings.uiGet("transparencyAmount", 1)))
                                  onCommitted: (v) => Settings.uiSet("transparencyAmount", Math.round(v * 100) / 100) }
                    }
                    // the worn theme's own option rows
                    Repeater {
                        model: ThemeBackend.themeOptions
                        SRow {
                            id: optRow
                            required property var modelData
                            objectName: "optionRow:" + modelData.id
                            name: modelData.name
                            reserve: optSeg.width + Theme.gap(12)
                            SegmentPick {
                                id: optSeg
                                objectName: "optionSegment:" + optRow.modelData.id
                                key: "option:" + optRow.modelData.id
                                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                options: optRow.modelData.values
                                value: optRow.modelData.value
                                onPicked: (v) => ThemeBackend.pickOption(optRow.modelData.id, v)
                            }
                            // a row whose choices draw over the palette's art: right click edits that art
                            MouseArea {
                                anchors.fill: parent
                                acceptedButtons: Qt.RightButton
                                enabled: optRow.modelData.values.some(v => v.media)
                                onClicked: (m) => {
                                    const p = mapToItem(null, m.x, m.y)
                                    winMenu.openAt(win, p.x, p.y, [{ label: "Edit palette's art…", act: () => win.editArt(optSeg) }])
                                }
                            }
                        }
                    }
                }
                // the window background: its type by picture, then the same four controls for every type
                Column {
                    id: bgSec
                    objectName: "bgSection"
                    width: col.width
                    readonly property var cfg: win.bgCfg()
                    readonly property string type: Bg.typeOf(cfg)
                    readonly property var motion: Bg.motionSpec(cfg)
                    readonly property var amount: Bg.amountSpec(cfg)
                    readonly property var shownColours: Bg.colours(cfg, Theme.backgroundColours)
                    SRow {
                        themeKey: "background"
                        objectName: "bgRow:type"
                        name: "Background"
                        reserve: Theme.sp(200)
                        StylePicker {
                            objectName: "bgPick"
                            menu: winMenu
                            options: Bg.TYPES.map(t => ({ value: t.value, label: t.label, preview: "variant:background:bi-bg-" + t.value }))
                            value: bgSec.type
                            onPicked: (v) => { if (v !== bgSec.type) { Theme.bgLive = null; ThemeBackend.applyPreset("background", "bi-bg-" + v) } }
                        }
                    }
                    SRow {
                        themeKey: "colours"
                        objectName: "bgRow:colours"
                        visible: Bg.shows(bgSec.cfg, "colours")
                        name: "Colours"
                        reserve: Theme.sp(360)
                        Row {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(6)
                            SSwatchList {
                                objectName: "bgColours"
                                anchors.right: undefined
                                anchors.verticalCenter: parent.verticalCenter
                                width: (bgSec.shownColours.length + 1) * Theme.sp(26)
                                visible: Bg.colourMode(bgSec.cfg) === "custom"
                                csv: bgSec.shownColours.join(",")
                                onChanged: (v) => win.setBg({ colours: Bg.split(v) })
                                onPreviewed: (v) => win.previewBg({ colours: Bg.split(v) })
                            }
                            SSelect {
                                objectName: "bgColourMode"
                                anchors.right: undefined
                                width: Theme.sp(96)
                                value: Bg.colourMode(bgSec.cfg)
                                options: [{ value: "theme", label: "Theme" }, { value: "custom", label: "Custom" }]
                                onPicked: (v) => win.setBg({ colours: v === "theme" ? "theme" : bgSec.shownColours.slice() })
                            }
                        }
                    }
                    SRow {
                        themeKey: "direction"
                        objectName: "bgRow:direction"
                        visible: Bg.shows(bgSec.cfg, "direction")
                        name: "Direction"
                        SSelect {
                            value: Bg.horizontal(bgSec.cfg) ? "horizontal" : "vertical"
                            options: [{ value: "vertical", label: "Vertical" }, { value: "horizontal", label: "Horizontal" }]
                            onPicked: (v) => win.setBg(bgSec.cfg.colours === undefined
                                                       ? { direction: v, colours: bgSec.shownColours.slice() } : { direction: v })
                        }
                    }
                    SRow {
                        themeKey: "picture"
                        objectName: "bgRow:image"
                        visible: Bg.shows(bgSec.cfg, "image")
                        name: "Picture"
                        desc: String(bgSec.cfg.src || "").replace(/^.*\//, "")
                        SBtn {
                            objectName: "bgChoose"
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            label: "Choose…"
                            onClicked: bgFileDialog.open()
                        }
                    }
                    SRow {
                        themeKey: "fit"
                        objectName: "bgRow:fit"
                        visible: Bg.shows(bgSec.cfg, "image")
                        name: "Fit"
                        SSelect {
                            value: String(bgSec.cfg.size || "cover")
                            options: [{ value: "cover", label: "Fill" }, { value: "contain", label: "Fit" }, { value: "stretch", label: "Stretch" }]
                            onPicked: (v) => win.setBg({ size: v })
                        }
                    }
                    SRow {
                        themeKey: "motion"
                        objectName: "bgRow:motion"
                        visible: Bg.shows(bgSec.cfg, "motion")
                        name: "Motion"
                        desc: motionS.shown <= 0.001 ? "Still" : motionS.shown.toFixed(2)
                        SSlider {
                            id: motionS
                            from: 0; to: bgSec.motion ? bgSec.motion.to : 1; step: 0.05
                            value: Bg.get(bgSec.cfg, "motion")
                            onLiveChanged: if (dragging) win.previewBg(Bg.patch(bgSec.cfg, "motion", Math.round(live * 100) / 100))
                            onCommitted: (v) => win.setBg(Bg.patch(bgSec.cfg, "motion", Math.round(v * 100) / 100))
                        }
                    }
                    SRow {
                        themeKey: "amount"
                        objectName: "bgRow:amount"
                        visible: Bg.shows(bgSec.cfg, "amount")
                        name: bgSec.type === "image" ? "Blur" : "Amount"
                        desc: String(Math.round(amountS.shown))
                        SSlider {
                            id: amountS
                            from: bgSec.amount ? bgSec.amount.from : 0; to: bgSec.amount ? bgSec.amount.to : 1
                            step: bgSec.amount ? bgSec.amount.step : 1
                            value: Bg.get(bgSec.cfg, "amount")
                            onLiveChanged: if (dragging) win.previewBg(Bg.patch(bgSec.cfg, "amount", Math.round(live)))
                            onCommitted: (v) => win.setBg(Bg.patch(bgSec.cfg, "amount", Math.round(v)))
                        }
                    }
                    SRow {
                        themeKey: "opacity"
                        objectName: "bgRow:opacity"
                        visible: Bg.shows(bgSec.cfg, "opacity")
                        name: "Opacity"
                        desc: Math.round(opS.shown * 100) + "%"
                        SSlider {
                            id: opS
                            from: 0; to: 1; step: 0.01
                            value: Bg.opacityOf(bgSec.cfg)
                            onLiveChanged: if (dragging) win.previewBg({ opacity: Math.round(live * 100) / 100 })
                            onCommitted: (v) => win.setBg({ opacity: Math.round(v * 100) / 100 })
                        }
                    }
                    SRow {
                        themeKey: "depth"
                        objectName: "bgRow:depth"
                        visible: Bg.shows(bgSec.cfg, "opacity")
                        name: "Depth"
                        SSelect {
                            objectName: "bgDepth"
                            width: Theme.sp(140)
                            value: Bg.depthOf(bgSec.cfg)
                            options: Bg.DEPTHS
                            onPicked: (v) => win.setBg({ depth: v })
                        }
                    }
                }
                Item { width: 1; height: Theme.gap(6) }
                InkText {
                    id: sectionWords1
                    readonly property string themeScope: "settings.tintsHeading"
                    readonly property string themeLabel: "Tints heading"
                    x: Theme.inset("settings", "left")
                    height: Theme.sectionH(30); verticalAlignment: Text.AlignVCenter
                    transform: Translate { y: Theme.inkShift(sectionWords1) }
                    text: "TINTS"
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(10); weight: Theme.weightBold; family: Theme.fontFamily; letterSpacing: 0.5 }
                }
                // the theme's tints, recoloured here; made, named and assigned in the editor.
                // A theme with colour presets lists the ones the worn preset follows,
                // without a desktop look's derived ones.
                Repeater {
                    model: ThemeBackend.colourPresets.length ? ThemeBackend.tints.filter(t => t.places > 0 && !t.derived) : ThemeBackend.tints
                    SRow {
                        id: tintRow
                        required property var modelData
                        objectName: "tintRow:" + modelData.name
                        name: modelData.name
                        // hovering a tint outlines its places in melo's windows
                        HoverHandler {
                            onHoveredChanged: ThemeEdit.outlineRoles = hovered ? tintRow.modelData.roles : []
                        }
                        EntryChip {
                            objectName: "tintSwatch:" + tintRow.modelData.name
                            width: Theme.ctl(36); height: Theme.sp(22); radius: Theme.radii.medium
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            entry: tintRow.modelData.chip !== undefined ? tintRow.modelData.chip : tintRow.modelData.colour
                            fallback: tintRow.modelData.colour
                            borderColor: tsMa.containsMouse ? Theme.borderStrong : Theme.border
                            MouseArea {
                                id: tsMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: tintPickerWin.open(String(tintRow.modelData.entry || tintRow.modelData.colour), ({ at: parent, tint: tintRow.modelData,
                                    preview: (c) => ThemeBackend.previewTint(String(tintRow.modelData.id), String(c)),
                                    commit: (c) => ThemeBackend.setTint(tintRow.modelData.id, String(c)) }))
                            }
                        }
                    }
                }
                // over every colour, tinted or not
                SRow {
                    id: allRow
                    themeKey: "allColours"
                    objectName: "tintRow:All colours"
                    readonly property var shift: ThemeBackend.allShift
                    readonly property bool shifted: shift.hmode === "set" || shift.l !== 0 || shift.c !== 1 || shift.h % 360 !== 0
                    name: "All colours"
                    SBtn {
                        objectName: "allShiftReset"
                        label: "Reset"
                        visible: allRow.shifted
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        onClicked: ThemeBackend.setAllShift(0, 1, 0)
                    }
                }
                TintShiftRows {
                    readonly property string themeScope: "settings.allColoursShift"
                    readonly property string themeLabel: "All colours shift"
                    menu: winMenu
                    // its faces line up with the rows' faces
                    card: ({ left: Theme.inset("settingsHover", "left") - x, top: Theme.inset("settingsHover", "top"),
                             right: Theme.inset("settingsHover", "right") - (col.width - x - width),
                             bottom: Theme.inset("settingsHover", "bottom") })
                    x: Theme.inset("settings", "left") - Theme.gap(10)
                    width: col.width - Theme.inset("settings", "left") - Theme.inset("settings", "right") + Theme.gap(10)
                    all: true
                }
                // in the grid: the shift rows end ruled, as every row does
                Rectangle { visible: win.grid; x: -col.x; width: settingsFlick.width - Theme.scrollGutter + col.x; height: win.rule
                            color: Theme.roleColour(Theme.scoped("border", this)) }
                // ---- styles: the templates that are no theme's own ----
                InkText {
                    id: sectionWords2
                    readonly property string themeScope: "settings.stylesHeading"
                    readonly property string themeLabel: "Styles heading"
                    x: Theme.inset("settings", "left")
                    height: Theme.sectionH(30); verticalAlignment: Text.AlignVCenter
                    transform: Translate { y: Theme.inkShift(sectionWords2) }
                    text: "STYLES"
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(10); weight: Theme.weightBold; family: Theme.fontFamily; letterSpacing: 0.5 }
                }
                Repeater {
                    model: [{ k: "window", l: "Window" },
                            { k: "type", l: "Font weight" }, { k: "controls", l: "Controls" },
                            { k: "player", l: "Player" },
                            { k: "size", l: "Size" }, { k: "behaviour", l: "Behaviour" }]
                    SRow {
                        id: styleRow
                        required property var modelData
                        objectName: "styleRow:" + modelData.k
                        readonly property string kind: modelData.k
                        name: modelData.l
                        reserve: Theme.sp(200)
                        readonly property string current: {
                            const d1 = ThemeBackend.settings, d2 = ThemeBackend.palette, d3 = win.presetGen
                            return StylePick.value(ThemeBackend, kind)
                        }
                        readonly property var options: (win.presetGen, StylePick.options(ThemeBackend, kind))
                        function pick(v) {
                            if (v !== "Theme") ThemeBackend.applyPreset(kind, v)
                            else win.resetSection(kind)
                        }
                        StylePicker {
                            objectName: "stylePick:" + styleRow.kind
                            menu: winMenu
                            options: styleRow.options
                            value: styleRow.current
                            more: () => win.styleActions(styleRow.kind, styleRow.current, styleRow.modelData.l)
                            onPicked: (v) => styleRow.pick(v)
                        }
                    }
                }
                // the player bar each place draws, by its layout
                Repeater {
                    model: [{ s: "barMain", l: "Player bar", d: "rows" }, { s: "barNp", l: "Now playing bar", d: "centre" },
                            { s: "barMini", l: "Mini player bar", d: "rows" }]
                    SRow {
                        id: slotRow
                        required property var modelData
                        objectName: "styleRow:" + modelData.s
                        name: modelData.l
                        reserve: Theme.sp(200)
                        readonly property string current: (ThemeBackend.settings, win.presetGen,
                            ThemeBackend.layoutSlotDirty(modelData.s) ? String(win.ts(modelData.s, modelData.d)) : "Theme")
                        readonly property var options: (win.presetGen, [{ value: "Theme", label: "Theme's own",
                                                                          preview: "variant:layout:" + String(ThemeBackend.themeValue(modelData.s) || modelData.d) }]
                            .concat(ThemeBackend.presets("layout").map(pr =>
                                ({ value: pr.id, label: pr.name, builtIn: pr.builtIn, preview: "variant:layout:" + pr.id }))))
                        StylePicker {
                            objectName: "stylePick:" + slotRow.modelData.s
                            menu: winMenu
                            options: slotRow.options
                            value: slotRow.current
                            note: win.slotNote(slotRow.modelData.s)
                            more: () => win.styleActions("layout", String(win.ts(slotRow.modelData.s, slotRow.modelData.d)), slotRow.modelData.l)
                            onPicked: (v) => v === "Theme" ? ThemeBackend.resetLayoutSlot(slotRow.modelData.s)
                                                           : ThemeBackend.setSlotLayout(slotRow.modelData.s, v)
                        }
                    }
                }
                SRow {
                    themeKey: "toggles"
                    objectName: "styleRow:toggles"
                    name: "Toggles"
                    SSelect { value: Theme.toggleStyle; options: [{ value: "switch", label: "Switch" }, { value: "checkbox", label: "Checkbox" }]
                              onPicked: (v) => ThemeBackend.setThemeSetting("toggleStyle", v) }
                }
                SRow {
                    themeKey: "knobs"
                    objectName: "styleRow:knobs"
                    name: "Knobs"
                    SSelect { value: Theme.sliderKnobShape; options: [{ value: "round", label: "Round" }, { value: "square", label: "Square" }]
                              onPicked: (v) => ThemeBackend.setThemeSetting("sliderKnobShape", v) }
                }
                SRow {
                    themeKey: "shape"
                    name: "Shape"
                    desc: String(Number(win.ts("windowRadius", 8)))
                    Row {
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(6)
                        SSelect { anchors.right: undefined
                                  value: String(win.ts("cornerStyle", "rounded"))
                                  options: [{ value: "rounded", label: "Rounded" }, { value: "squared", label: "Squared" }]
                                  onPicked: (v) => ThemeBackend.setThemeSetting("cornerStyle", v) }
                        SSlider { width: Theme.sp(90); anchors.right: undefined
                                  from: 0; to: 24; step: 1; value: Number(win.ts("windowRadius", 8))
                                  onCommitted: (v) => ThemeBackend.setThemeSetting("windowRadius", Math.round(v)) }
                    }
                }
                SRow {
                    themeKey: "font"
                    name: "Font"
                    SearchSelect {
                        width: Theme.sp(170); height: Theme.sp(24)
                        property var families: []
                        options: families
                        value: String(win.ts("font", ""))
                        placeholder: "Red Hat Display"
                        previewFont: true
                        popupHeight: 300
                        onOpening: if (!families.length) families = win.fontFamilies()
                        onPicked: (v) => ThemeBackend.setThemeSetting("font", v)
                    }
                }
                Repeater {
                    model: [ { k: "uiScale", l: "Interface size", from: 0.8, to: 1.6 },
                             { k: "fontScale", l: "Font size", from: 0.8, to: 1.4 },
                             { k: "spacingScale", l: "Spacing", from: 0.6, to: 1.8 },
                             { k: "controlScale", l: "Controls", from: 0.6, to: 1.8 },
                             { k: "artScale", l: "Art", from: 0.6, to: 1.8 },
                             { k: "barScale", l: "Player bar", from: 0.6, to: 1.8 } ]
                    SRow {
                        id: sizeRow
                        required property var modelData
                        name: modelData.l
                        desc: sizeS.shown.toFixed(2)
                        SSlider { id: sizeS; from: sizeRow.modelData.from; to: sizeRow.modelData.to; step: 0.01
                                  value: Number(win.ts(sizeRow.modelData.k, 1))
                                  onCommitted: (v) => settingsFlick.keepRow(sizeRow,
                                      () => ThemeBackend.setThemeSetting(sizeRow.modelData.k, Math.round(v * 100) / 100)) }
                    }
                }
                SRow {
                    themeKey: "fadeWhenAway"
                    name: "Fade when away"
                    SSelect { value: String(win.ts("fadeMode", "off")); options: win.fadeModes
                              onPicked: (v) => ThemeBackend.setThemeSetting("fadeMode", v) }
                }
                SRow {
                    themeKey: "hoverOpacity"
                    name: "Hover opacity"
                    desc: hoverOpS.shown.toFixed(2)
                    SSlider { id: hoverOpS; from: 0.1; to: 1; step: 0.05
                              value: Number(win.ts("hoverOpacity", 0.3))
                              onCommitted: (v) => ThemeBackend.setThemeSetting("hoverOpacity", v) }
                }
                SRow {
                    themeKey: "miniPlayerFade"
                    name: "Mini player fade"
                    SSelect { value: String(win.ts("miniFadeMode", "off")); options: win.fadeModes
                              onPicked: (v) => ThemeBackend.setThemeSetting("miniFadeMode", v) }
                }
                SRow {
                    themeKey: "miniHoverOpacity"
                    name: "Mini hover opacity"
                    desc: miniHoverOpS.shown.toFixed(2)
                    SSlider { id: miniHoverOpS; from: 0.1; to: 1; step: 0.05
                              value: Number(win.ts("miniHoverOpacity", 0.3))
                              onCommitted: (v) => ThemeBackend.setThemeSetting("miniHoverOpacity", v) }
                }
                SRow {
                    themeKey: "transparencyEffects"
                    objectName: "effectsRow"
                    name: "Transparency effects"
                    SToggle { objectName: "transparencyEffects"
                              enabled: !ThemeBackend.effectsForced
                              opacity: enabled ? 1 : 0.5
                              checked: !ThemeBackend.effectsForced
                                       && (win.uiGen, Settings.uiGet("transparencyEffects", true) !== false)
                              onToggled: (v) => Settings.uiSet("transparencyEffects", v) }
                }
                SRow {
                    themeKey: "blurMode"
                    objectName: "blurRow"
                    name: "Blur"
                    SSelect { objectName: "blurMode"
                              value: (win.uiGen, String(Settings.uiGet("blurMode", "focus")))
                              options: [{ value: "off", label: "Off" }, { value: "always", label: "Always" },
                                        { value: "focus", label: "Focused" }, { value: "unfocus", label: "Unfocused" },
                                        { value: "hover", label: "Hovered" }, { value: "away", label: "Away" }]
                              onPicked: (v) => Settings.uiSet("blurMode", v) }
                }
                SRow {
                    themeKey: "backdrop"
                    objectName: "backdropRow"
                    name: "Material"
                    visible: Qt.platform.os === "windows" && WindowCtl.blurAvailable
                    SSelect { objectName: "backdrop"
                              value: (win.uiGen, String(Settings.uiGet("backdrop", "acrylic")))
                              options: [{ value: "acrylic", label: "Acrylic" }, { value: "mica", label: "Mica" }]
                              onPicked: (v) => Settings.uiSet("backdrop", v) }
                }
                SRow {
                    themeKey: "animationRate"
                    objectName: "animationRateRow"
                    name: "Animation rate"
                    SSelect { objectName: "animationRate"
                              value: String(AnimClock.rate)
                              options: [{ value: "0", label: "Display" }].concat(
                                  [15, 24, 30, 60, 75, 90, 120, 144, 165, 240].map(n => ({ value: String(n), label: String(n) })))
                              onPicked: (v) => Settings.uiSet("animationRate", Number(v)) }
                }
                Repeater {
                    model: win.slotRows
                    delegate: SRow {
                        required property var modelData
                        name: modelData.label
                        SSelect { value: modelData.bound
                                  options: modelData.options
                                  onPicked: (v) => win.bindSlot(modelData.id, v) }
                    }
                }



            } }

            // ============ SHORTCUTS ============
            PageLoader { shown: win.tab === "shortcuts"; sourceComponent: Column {
                width: col.width

                Repeater {
                    model: win.shortcutRows
                    ShortcutRow { required property var modelData; row: modelData }
                }
                Item {
                    objectName: "editorKeysHead"
                    width: col.width; height: Theme.sectionH(34)
                    InkText {
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: Theme.inkShift(this)
                        x: Theme.inset("settings", "left")
                        text: "Layout editor"
                        ink: "textFaint"
                        font { pixelSize: Theme.fs(10); weight: Theme.weightBold
                               family: Theme.fontFamily; letterSpacing: 0.5 }
                    }
                }
                Repeater {
                    model: win.editorShortcutRows
                    ShortcutRow { required property var modelData; row: modelData }
                }

                Item {
                    width: col.width; height: 34
                    SBtn {
                        readonly property string themeScope: "settings.resetShortcuts"
                        readonly property string themeLabel: "Reset all shortcuts"
                        anchors.right: parent.right; anchors.rightMargin: Theme.gap(16)
                        anchors.verticalCenter: parent.verticalCenter
                        label: "Reset all"
                        onClicked: {
                            win.shortcuts = SC.merged(null)
                            Settings.uiSet("shortcuts", win.shortcuts)
                            const g = {}
                            for (let i = 0; i < CMD.GESTURES.length; i++) {
                                const gid = CMD.GESTURES[i]
                                g[gid] = CMD.GESTURE_DEFAULTS[gid]
                            }
                            win.gestures = g
                            Settings.uiSet("gestures", g)
                        }
                    }
                }
            } }

            // ============ PLUGINS ============
            PageLoader { shown: win.tab === "plugins" && win.pluginSettingsFor.length === 0; sourceComponent: Column {
                width: col.width

                // always-available actions: drop a folder in, Rescan (no app
                // restart), then enable — Open folder works whether or not
                // plugins already exist
                SRow {
                    themeKey: "plugins"
                    name: win.pluginList.length === 0 ? "No plugins installed" : "Plugins"
                    desc: win.pluginList.length === 0 ? "No plugins" : ""
                    SBtn { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           label: "Open folder"
                           onClicked: Qt.openUrlExternally(WindowCtl.fileUrl(Settings.dataDir + "/plugins")) }
                }
                Repeater {
                    model: win.tab === "plugins" ? win.pluginList : []
                    Column {
                        id: pluginBlock
                        width: col.width
                        required property var modelData
                        readonly property bool warned: (modelData.warnings || []).length > 0
                        // No in-flight lock here: the delegate is rebuilt on every pluginsChanged
                        // (JS array model), so a row-local busy flag would be cleared by another
                        // plugin's refresh. Partial patches make concurrent clicks safe; see
                        // plugingrants.js.

                        SRow {
                            id: pluginRow
                            // enabling a WARNED plugin doesn't flip immediately —
                            // it reveals an explicit "Enable anyway" button (clearer
                            // than a re-click); the toggle stays bound to enabled.
                            // Enable anyway grants ui for a ui plugin (sidecar).
                            property bool confirming: false
                            reserve: 100 + (pluginRow.confirming ? 150 : 0)
                                         + (win.pluginStatus(pluginBlock.modelData).length > 0 ? 90 : 0)
                                         + ((pluginBlock.modelData.settings || []).length > 0 ? 42 : 0)
                            name: pluginBlock.modelData.name + "  " + pluginBlock.modelData.version
                            error: win.pluginStatus(pluginBlock.modelData)
                            desc: (pluginBlock.modelData.description || "")
                                 + win.pluginNetworkDesc(pluginBlock.modelData)
                                 + (pluginBlock.warned
                                    ? "\n⚠ " + pluginBlock.modelData.warnings.join("\n⚠ ") : "")
                            Row {
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.gap(8)
                                // shown only after you try to enable a warned plugin
                                SBtn {
                                    anchors.verticalCenter: parent.verticalCenter
                                    visible: pluginRow.confirming
                                    label: "Enable anyway"; danger: true
                                    onClicked: {
                                        pluginRow.confirming = false
                                        win.enablePlugin(pluginBlock.modelData, true)
                                    }
                                }
                                SBtn {
                                    anchors.verticalCenter: parent.verticalCenter
                                    objectName: "pluginReport_" + pluginBlock.modelData.id
                                    visible: (ErrorText.plugin(pluginBlock.modelData) || {}).report === true
                                    label: "Report…"
                                    onClicked: Report.send(Settings, "plugin", pluginBlock.modelData.id, {
                                        message: win.pluginStatus(pluginBlock.modelData),
                                        plugin: pluginBlock.modelData.id, version: pluginBlock.modelData.version,
                                        state: pluginBlock.modelData.state, error: pluginBlock.modelData.error || "" })
                                }
                                SGear {
                                    // Only for an enabled plugin: the manifest schema is read at
                                    // discovery either way, but settings for something not running
                                    // configure nothing visible.
                                    objectName: "pluginSettings_" + pluginBlock.modelData.id
                                    visible: pluginBlock.modelData.enabled
                                             && (pluginBlock.modelData.settings || []).length > 0
                                    onClicked: win.openPluginSettings(pluginBlock.modelData.id)
                                }
                                SToggle {
                                    anchors.right: undefined
                                    objectName: "pluginOn_" + pluginBlock.modelData.id
                                    enabled: PG.enableToggleEnabled(pluginBlock.modelData)
                                    checked: pluginBlock.modelData.enabled
                                    onToggled: (v) => {
                                        if (v && pluginBlock.warned && !pluginBlock.modelData.enabled) {
                                            pluginRow.confirming = true   // needs the explicit button
                                            return
                                        }
                                        pluginRow.confirming = false
                                        win.enablePlugin(pluginBlock.modelData, v)
                                    }
                                }
                            }
                        }
                        Repeater {
                            model: PG.rows(pluginBlock.modelData)
                            SRow {
                                id: grantRow
                                required property var modelData
                                readonly property bool needsConfirm: modelData.kind === "ui"
                                                                  || modelData.kind === "rawNetwork"
                                property bool confirming: false
                                reserve: 100 + (grantRow.confirming ? 170 : 0)
                                name: modelData.name
                                desc: PG.warning(pluginBlock.modelData,
                                                 modelData.kind, modelData.action)
                                Row {
                                    anchors.right: parent.right
                                    anchors.verticalCenter: parent.verticalCenter
                                    spacing: Theme.gap(8)
                                    SBtn {
                                        anchors.verticalCenter: parent.verticalCenter
                                        visible: grantRow.confirming
                                        label: grantRow.modelData.kind === "ui"
                                               ? "Allow UI anyway" : "Allow anyway"
                                        danger: true
                                        onClicked: {
                                            grantRow.confirming = false
                                            win.applyPluginGrant(pluginBlock.modelData,
                                                                 grantRow.modelData.kind, true,
                                                                 grantRow.modelData.action)
                                        }
                                    }
                                    SToggle {
                                        anchors.right: undefined; anchors.verticalCenter: undefined
                                        checked: PG.checked(pluginBlock.modelData,
                                                            grantRow.modelData.kind,
                                                            grantRow.modelData.action)
                                        onToggled: (v) => {
                                            if (v && grantRow.needsConfirm && pluginBlock.warned
                                                && !PG.checked(pluginBlock.modelData,
                                                               grantRow.modelData.kind,
                                                               grantRow.modelData.action)) {
                                                grantRow.confirming = true
                                                return
                                            }
                                            grantRow.confirming = false
                                            win.applyPluginGrant(pluginBlock.modelData,
                                                                 grantRow.modelData.kind, v,
                                                                 grantRow.modelData.action)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            } }

            // ---- one plugin's own settings, rendered from its manifest schema.
            // The schema has no description field and none is invented here: a
            // row is its label, its value, and its options.
            PageLoader { shown: win.tab === "plugins" && win.pluginSettingsFor.length > 0; sourceComponent: Column {
                width: col.width

                SRow {
                    themeKey: "pluginSettings"
                    themeLabel: "Plugin settings"
                    name: {
                        for (const p of win.pluginList)
                            if (p.id === win.pluginSettingsFor) return p.name
                        return win.pluginSettingsFor
                    }
                    SBtn { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           label: "Back"; onClicked: win.pluginSettingsFor = "" }
                }
                // This plugin's commands, with the same key button and gesture
                // picker the Shortcuts tab uses.
                Repeater {
                    model: win.pluginShortcutRows
                    ShortcutRow { required property var modelData; row: modelData }
                }
                // This plugin's buttons, on this plugin's page.
                Repeater {
                    // the player bar's are placed in Appearance › Arrange like any
                    // button; only the title bar's are toggled here
                    model: win.barButtonRows.filter(
                        (b) => b.pluginId === win.pluginSettingsFor && b.bar === "title")
                    delegate: SRow {
                        required property var modelData
                        name: modelData.ownLabel
                        SToggle { checked: modelData.shown
                                  onToggled: (v) => win.showBarButton(modelData.pluginId,
                                                                      modelData.id, v) }
                    }
                }
                Repeater {
                    model: win.pluginSettingsSchema
                    SRow {
                        id: pluginField
                        required property var modelData
                        readonly property var val: win.pluginSettingsValues[modelData.key]
                        // a `file` row carries TWO controls (Open folder + the
                        // select), so the default reserve runs the label under them
                        reserve: modelData.type === "file" ? 270 : 176
                        name: modelData.label
                        // Shows the slider's working value, like the native sliders above; the
                        // persisted value would freeze until release while the handle moves.
                        desc: modelData.type === "slider" && pluginSlider.visible
                              ? String(Math.round(pluginSlider.shown * 100) / 100) : ""
                        // An action's button reaches entry.qml, which exists only while this plugin
                        // holds the ui grant and its QML is loaded; otherwise the row is hidden.
                        visible: modelData.type !== "action"
                                 || (PluginUi && PluginUi.has(win.pluginSettingsFor))
                        SToggle {
                            visible: pluginField.modelData.type === "toggle"
                            checked: pluginField.val === true
                            onToggled: (v) => win.setPluginSetting(pluginField.modelData.key, v)
                        }
                        SSelect {
                            visible: pluginField.modelData.type === "select"
                            options: pluginField.modelData.options || []
                            value: String(pluginField.val === undefined ? "" : pluginField.val)
                            onPicked: (v) => win.setPluginSetting(pluginField.modelData.key, v)
                        }
                        SSlider {
                            id: pluginSlider
                            visible: pluginField.modelData.type === "slider"
                            from: pluginField.modelData.from === undefined ? 0 : pluginField.modelData.from
                            to: pluginField.modelData.to === undefined ? 1 : pluginField.modelData.to
                            step: pluginField.modelData.step === undefined ? 0 : pluginField.modelData.step
                            value: Number(pluginField.val === undefined ? 0 : pluginField.val)
                            onCommitted: (v) => win.setPluginSetting(pluginField.modelData.key, v)
                        }
                        SInput {
                            visible: pluginField.modelData.type === "text"
                            text: String(pluginField.val === undefined ? "" : pluginField.val)
                            placeholder: pluginField.modelData.placeholder || ""
                            onCommitted: (v) => win.setPluginSetting(pluginField.modelData.key, v)
                        }
                        // `file` picks from what is actually in the plugin's data
                        // subdirectory, so the folder button is the other half of
                        // the control, not decoration.
                        Row {
                            visible: pluginField.modelData.type === "file"
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(8)
                            SBtn {
                                anchors.verticalCenter: parent.verticalCenter
                                label: "Open folder"
                                onClicked: {
                                    Qt.openUrlExternally(WindowCtl.fileUrl(Settings.dataDir
                                        + "/plugin-data/" + win.pluginSettingsFor
                                        + "/" + (pluginField.modelData.dir || "")))
                                    win.fetchPluginSettingFiles(pluginField.modelData.key)
                                }
                            }
                            SSelect {
                                anchors.right: undefined; anchors.verticalCenter: undefined
                                options: win.pluginFileOptions(pluginField.modelData)
                                value: String(pluginField.val === undefined ? "" : pluginField.val)
                                onPicked: (v) => win.setPluginSetting(pluginField.modelData.key, v)
                            }
                        }
                        // An action emits a signal on the plugin's entry.qml root. Addressed by
                        // plugin id: several plugins can be loaded, and an unkeyed call would fire
                        // this key on whichever one melo built last.
                        SBtn {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            visible: pluginField.modelData.type === "action"
                            label: "Run"
                            onClicked: {
                                PluginUi.invokeAction(win.pluginSettingsFor,
                                                      pluginField.modelData.key)
                                win.fetchPluginSettings()   // it may have written settings
                            }
                        }
                    }
                }
            } }
        }
    }
    // inside what a shaped frame cuts, as the rows are: the page runs to the frame
    // in the grid: the scrollbar's column ruled off from the rows
    Rectangle {
        visible: win.grid
        x: settingsFlick.x + settingsFlick.width - Theme.scrollGutter - win.rule
        y: settingsFlick.y
        width: win.rule; height: settingsFlick.height
        color: Theme.roleColour(Theme.scoped("border", settingsFlick))
    }
    MScrollBar { id: settingsBar; scroller: settingsFlick; edge: settingsFlick
                 readonly property string themeScope: "settings.scrollbar"
                 readonly property string themeLabel: "Settings scrollbar"
                 x: settingsFlick.x + settingsFlick.width - width - (win.shaped ? win.cutBodyR : 0) }

    // window-local overlays (this is a separate window from Main's);
    // selects use a REAL popup window so they can cross the window edge
    DropMenu { id: winMenu }
    PromptDialog { id: winPrompt; objectName: "winPrompt" }
    ChoiceDialog { id: winChoice }
    // freed once closed, after its own close handlers run; the tiles it held go 2 s later
    Loader { id: allThemesLoader; active: false
             sourceComponent: AllThemesWindow { onVisibleChanged: if (!visible) Qt.callLater(win.releaseAllThemes) } }
    function releaseAllThemes() {
        const aw = allThemesLoader.item as AllThemesWindow
        if (!aw || aw.visible) return
        allThemesLoader.active = false
        allThemesTrim.restart()
    }
    Timer {
        id: allThemesTrim
        interval: 2000
        onTriggered: {
            if (typeof PreviewStore !== "undefined" && PreviewStore) PreviewStore.release()
            gc()
            if (typeof WindowCtl !== "undefined" && WindowCtl) WindowCtl.trimMemory()
        }
    }
    function allThemesWindow() { return allThemesLoader.item }   // test hook
    ColorPicker { id: colorPicker; objectName: "colorPicker"; peer: tintPickerWin }
    ColorPicker { id: tintPickerWin; objectName: "tintPicker"; single: true; transientParent: win; peer: colorPicker }
    EffectPicker { id: effectPicker; objectName: "effectPicker" }
    // native portal file chooser (QtQuick.Dialogs dropped from the build)
    QtObject {
        id: bgFileDialog
        function open() {
            Portal.openFile("settings-bg", "Choose background image", "Images",
                            ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.bmp", "*.gif"], false)
        }
    }

    // invisible key sink focused while recording a shortcut
    Item {
        id: keyCatcher
        focus: win.recordingAction.length > 0
        Keys.onPressed: (e) => {
            if (win.recordingAction.length === 0) return
            e.accepted = true
            if (e.key === Qt.Key_Escape) { win.recordingAction = ""; return }
            const seq = SC.fromKeyEvent(e)
            console.warn("[shortcut-rec] key=", e.key, "mods=", e.modifiers,
                         "text=", e.text, "->", seq)
            if (seq) win.setShortcut(win.recordingAction, seq)
        }
    }

    // The popup has no reliable input grab on Wayland, so this catcher eats the first
    // press anywhere in the settings window and closes it; the window deactivating (a
    // click on another window) also closes it.
    MouseArea {
        anchors.fill: parent
        z: 500
        visible: winMenu.visible
        onPressed: winMenu.close()
    }
    // grace period: opening the popup itself may shuffle activation
    onActiveChanged: if (!active && winMenu.visible && !winMenu.held
                         && Date.now() - winMenu.openedAt > 200) winMenu.close()

    // glass follows the theme (and its knobs) while the window is open
    Connections {
        target: ThemeBackend
        function onThemeChanged() { if (win.visible) win.applyGlass() }
        // imported and worn; unsaved edits to the theme worn now are asked about first
        function onImportFinished(ticket, id) {
            if (ticket !== win.themeImportTicket) return
            win.themeImportTicket = 0
            win.themeNoticeBad = false
            win.themeNotice = "Imported " + AppearanceDraft.themeName(id)
            AppearanceDraft.pick(id, winChoice, null, "import")
        }
        function onImportFailed(ticket, error) {
            if (ticket !== win.themeImportTicket) return
            win.themeImportTicket = 0
            win.themeNoticeBad = true
            win.themeNotice = error || "Could not import " + win.themeImportPath + "."
        }
    }

    QtObject {
        id: importDialog
        function open() {
            Portal.openFile("settings-import", "Import audio files", "Audio",
                            ["*.mp3", "*.opus", "*.ogg", "*.webm", "*.m4a", "*.flac", "*.wav"], true)
        }
    }
    Connections {
        target: Portal
        function onPicked(tag, paths) {
            if (tag === "settings-bg") win.setBg({ src: WindowCtl.fileUrl(paths[0]) })
            else if (tag === "settings-import" && paths.length)
                win.importPaths(paths)
            else if (tag === "theme-export" && paths.length) {
                const ok = ThemeBackend.exportLive(paths[0])
                win.themeNoticeBad = !ok
                win.themeNotice = ok ? "Exported " + ThemeBackend.activeName : "Could not write " + paths[0] + ". Pick another folder."
            }
            else if (tag === "theme-import" && paths.length && !win.themeImportTicket) {
                win.themeNotice = ""
                win.themeImportPath = paths[0]
                win.themeImportTicket = ThemeBackend.startImport(paths[0])
            }
            // "preset-export:style" — the kind cannot come from the file here,
            // because the file is what is being written
            else if (tag.indexOf("preset-export:") === 0 && paths.length) {
                const kind = tag.slice("preset-export:".length)
                const r = StylePick.exportTo(ThemeBackend, kind, win.presetExportName || kind, paths[0])
                win.themeNoticeBad = r.bad
                win.themeNotice = r.notice
            }
            else if (tag === "preset-import" && paths.length)
                ThemeBackend.importPreset(paths[0])
        }
    }

    // off while recording, so Escape reaches the recorder and cancels it
    // only while this window has the keys and no effect picker is open: Qt counts
    // every window of a transient family active
    Shortcut { sequence: "Escape"; enabled: win.recordingAction === "" && !effectPicker.visible && win.contentItem.focus
               onActivated: win.visible = false }
}
