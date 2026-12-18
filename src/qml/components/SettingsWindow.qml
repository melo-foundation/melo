import QtQuick
import QtQuick.Controls as QQC
import ".."
import "shortcuts.js" as SC
import "commands.js" as CMD
import "plugingrants.js" as PG
import "plugininstall.js" as PI
import "sourcestab.js" as ST
import "addsource.js" as AS
import "librarypick.js" as LP
import "newplugin.js" as NP
import "slots.js" as Slots
import "locales.js" as Locales
import "accounts.js" as Accounts
import "appearance"
import "appearance/themeprefs.js" as Prefs
import "appearance/presetrows.js" as PresetRows
import "appearance/stylepick.js" as StylePick
import "appearance/editorwin.js" as EditorWin
import "bgcontrols.js" as Bg
import "report.js" as Report
import "errortext.js" as ErrorText
import "errorui.js" as ErrorUi
import "sponsorblock.js" as SB
import "sourcelists.js" as SL
import "sourcelist.js" as SrcList
import "sourcepage.js" as SP
import "sourcemenu.js" as SM
import "names.js" as Names
import "downloads.js" as Dl
import "history.js" as H
import "settingsindex.js" as SI
import "settingstree.js" as Tree

Window {
    id: win
    signal importPaths(var paths)
    signal guestReset()
    signal editAppearanceRequested()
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
    signal updateNotesRequested()
    signal parametricEditRequested(string name)
    signal sourceTurningOn(string pluginId)
    readonly property real topCornerRadius: framed && !Theme.borderTitle ? Theme.windowRadius
        : Math.min(Theme.windowRadius, titleBar.height / 2)
    readonly property var bandRoles: [{ k: "windowBorder", l: "Border" },
                                      { k: "windowBorderOuter", l: "Outer line" },
                                      { k: "windowBorderInner", l: "Inner line" },
                                      { k: "windowBorderLight", l: "Light" }]
    property real shapeCutTitleL: 0
    readonly property real cutTitleL: shaped ? Math.max(frL, shapeCutTitleL) : frL
    property real shapeCutTitleR: 0
    readonly property real cutTitleR: shaped ? Math.max(frR, shapeCutTitleR) : frR
    property real shapeCutBodyL: 0
    readonly property real cutBodyL: shaped ? Math.max(frL, shapeCutBodyL) : frL
    property real shapeCutBodyR: 0
    readonly property real cutBodyR: shaped ? Math.max(frR, shapeCutBodyR) : frR
    readonly property bool shaped: shapeLoader.item && shapeLoader.item.active && shapeLoader.item.hasShape
    function readCuts() {
        if (!shaped) return
        const sh = shapeLoader.item
        const titleH = Theme.titleBarH
        shapeCutTitleL = sh.intrusion("left", 0, titleH)
        shapeCutTitleR = sh.intrusion("right", 0, titleH)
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
    readonly property real frTop: frameOff || Theme.borderTitle ? frT : Theme.frameTopUntitled(frT)
    readonly property real titleGap: Theme.borderTitle ? frT : 0
    readonly property real titleCap: framed && !Theme.borderTitle ? Math.max(0, Theme.windowRadius - Math.max(frL, frT)) : Theme.windowRadius

    readonly property bool headShared: Theme.headerGroup === "all"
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
    width: 760
    height: 560
    minimumWidth: Theme.sp(480)
    readonly property int autoWidth: Math.ceil(navWidth + Theme.sp(520))
    onAutoWidthChanged: if (!win.sizeChosen) win.width = win.autoWidth
    property bool sizeChosen: false
    function restoreSize() {
        if (typeof Settings === "undefined") return
        const s = Settings.uiGet("settingsSize", null)
        if (!s || !(s.w > 0) || !(s.h > 0)) return
        const sz = EditorWin.sizeFor(s, win.autoWidth, win.height, win.minimumWidth, win.minimumHeight,
                                     win.screen ? win.screen.desktopAvailableWidth : 0,
                                     win.screen ? win.screen.desktopAvailableHeight : 0)
        win.sizeChosen = true
        win.width = sz.w
        win.height = sz.h
    }
    function saveSize() {
        sizeSave.stop()
        if (!win.sizeChosen || typeof Settings === "undefined") return
        const sz = { w: Math.round(win.width), h: Math.round(win.height) }
        const was = Settings.uiGet("settingsSize", null)
        if (!was || was.w !== sz.w || was.h !== sz.h) Settings.uiSet("settingsSize", sz)
    }
    Timer { id: sizeSave; interval: 400; onTriggered: win.saveSize() }
    onWidthChanged: if (win.visible && win.sizeChosen) sizeSave.restart()
    onHeightChanged: if (win.visible && win.sizeChosen) sizeSave.restart()
    component ActionsPage: Column { property Item actions: null }
    PickHost { }
    Shortcut { sequence: "Ctrl+Z"; enabled: win.tab === "appearance"; onActivated: ThemeBackend.undo() }
    FocusTrap {
        readonly property ActionsPage page: (win.sheet === "addSource" ? wizLoader.item
                                             : win.sheet === "newPlugin" ? npLoader.item : null) as ActionsPage
        scope: page
        actions: page ? page.actions : null
        enabled: !winPrompt.visible
    }
    FocusTrap {
        readonly property ActionsPage page: (win.pageDrafts && win.sheet === "" ? pluginPageLoader.item : null) as ActionsPage
        scope: page
        actions: page ? page.actions : null
        enabled: !winPrompt.visible
    }
    Shortcut { sequence: "Ctrl+Shift+Z"; enabled: win.tab === "appearance"; onActivated: ThemeBackend.redo() }
    Component.onCompleted: {
        win.restoreSize()
        if (!win.sizeChosen) win.width = win.autoWidth
        contentItem.objectName = "scope:settings"
        if (typeof WindowCtl !== "undefined") {
            WindowCtl.keepBufferInStep(win)
            WindowCtl.setNoEdgeTiling(win, true)
        }
    }
    minimumHeight: 380
    visible: false
    color: "transparent"
    title: "melo settings"
    flags: Qt.Dialog | Qt.FramelessWindowHint

    property string tab: "general"
    property real mainAreaRatio: 1

    property bool cfOnSkip: false
    property bool checkUpdates: true
    readonly property bool updatable: typeof Updater !== "undefined" && Updater !== null && Updater.supported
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

    readonly property var cookieProfiles: AccountStore.profiles
    readonly property var accountEntries: AccountStore.entries
    property var pluginList: typeof sidecar !== "undefined" && sidecar && sidecar.plugins ? sidecar.plugins : []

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
    function refreshPlugins() {
        if (visible && tab === "plugins") sidecar.rescanPlugins()
    }
    property string sheet: ""
    property var installInfo: null
    property bool installForWizard: false
    property string installError: ""
    property string pluginFileNotice: ""
    function installFile(path) {
        win.cancelSheet()
        win.installError = ""
        win.pluginFileNotice = ""
        const r = PluginFiles.stage(PI.localPath(path))
        if (r.error) { win.installError = r.error; return }
        sidecar.rpc("plugins/inspect", { staged: r.staged }, (res) => {
            const i = res.ok ? res.result : null
            if (!i || i.error) {
                win.installError = (i && i.error) || "The file is damaged."
                sidecar.rpc("plugins/discard", { staged: r.staged }, () => {})
                return
            }
            win.installInfo = i
            win.sheet = "install"
            settingsFlick.contentY = 0
        })
    }
    function confirmInstall() {
        const i = win.installInfo
        if (!i) return
        win.sheet = ""
        win.installInfo = null
        win.sourceTurningOn(i.id)
        sidecar.rpc("plugins/install", { staged: i.staged, agreed: i.grows === true }, (res) => {
            const r = res.ok ? res.result : null
            if (!r || r.error) { win.installError = (r && r.error) || "The file is damaged."; return }
            sidecar.rescanPlugins()
            win.pluginFileNotice = (i.action === "install" ? "Installed " : "Updated ") + i.name
            if (win.installForWizard && i.action === "install") {
                win.installForWizard = false
                win.addSource("")
                win.setWiz({ installedHere: true })
                win.pickSource(i.id)
            }
        })
    }
    function cancelSheet() {
        if (win.sheet === "addSource") { win.cancelWizard(); return }
        if (win.sheet === "newPlugin") { win.endNewPlugin(); return }
        if (win.sheet === "install" && win.installInfo)
            sidecar.rpc("plugins/discard", { staged: win.installInfo.staged }, () => {})
        win.installInfo = null
        win.sheet = ""
    }
    property var np: null
    property string npError: ""
    property bool npBusy: false
    property var npTry: ({})
    property var npOpen: ({})
    property var npAgain: ({})
    property var npShowAll: ({})
    readonly property var npProblems: win.np ? NP.rowProblems(win.np, win.pluginList) : ({})
    function npErr(key, value) {
        const why = win.npProblems[key] || ""
        return why && (win.npShowAll[win.np.step] || String(value === undefined ? "" : value).length > 0) ? why : ""
    }
    readonly property var npPlugin: win.np && win.np.step === "done"
                                    ? win.pluginList.find((p) => p.id === (win.np.pluginId || win.np.id)) || null : null
    function newPlugin(as) {
        win.cancelSheet()
        win.npReset()
        win.np = NP.start("", as)
        win.sheet = "newPlugin"
        settingsFlick.contentY = 0
        sidecar.rpc("plugins/newPluginsFolder", {}, (r) => {
            if (win.np && r.ok && r.result) win.np = NP.edit(win.np, { base: r.result.dir })
        })
    }
    function editPlugin(id, dir) {
        sidecar.rpc("plugins/definitionOf", { id: id, dir: dir || "" }, (r) => {
            const res = r.ok ? r.result : null
            if (!res || res.error) { win.exportError = (res && res.error) || String(r.error || ""); return }
            win.cancelSheet()
            win.npReset()
            win.np = Object.assign(NP.fromDefinition(JSON.parse(res.manifest), JSON.parse(res.definition), win.pluginList),
                                   { pluginId: id, dir: res.dir })
            win.sheet = "newPlugin"
            settingsFlick.contentY = 0
            npProbeTimer.restart()
        })
    }
    function npReset() { win.npError = ""; win.npTry = ({}); win.npOpen = ({}); win.npAgain = ({}); win.npShowAll = ({}); win.npBusy = false
                         win.npProbe = null; win.npNames = null }
    property var npProbe: null
    Timer {
        id: npProbeTimer
        interval: 600
        onTriggered: win.npProbeNow()
    }
    function npProbeNow() {
        const d = win.np
        const address = d ? NP.probeAddress(d) : ""
        if (!address) { win.npProbe = null; return }
        if (win.npProbe && win.npProbe.address === address) return
        win.npProbe = { address: address, busy: true, r: null }
        sidecar.rpc("plugins/probe", { options: win.npSent(NP.probeOptions(d)), settings: NP.trySettings(d), address: address }, (r) => {
            if (!win.np || !win.npProbe || win.npProbe.address !== address) return
            const res = r.ok ? r.result : { error: String(r.error || ""), search: [], stream: [] }
            win.npProbe = { address: address, busy: false, r: res }
            win.np = NP.probed(win.np, res)
        })
    }
    property var npNames: null
    property var npOpenUrl: (url) => Qt.openUrlExternally(url)
    function npOpenSite() { win.npOpenUrl("https://" + NP.browserSite(win.np) + "/") }
    function npSignedIn() {
        const site = NP.browserSite(win.np)
        if (!site) return
        win.npNames = { busy: true, r: win.npNames ? win.npNames.r : null }
        sidecar.rpc("plugins/browserNames", { site: site }, (r) => {
            if (!win.np) return
            const res = r.ok ? r.result : { error: String(r.error || "") }
            win.npNames = { busy: false, r: res }
            if (res && res.allow) AccountStore.withAccess(res.allow, winPrompt, () => win.npSignedIn())
        })
    }
    function endNewPlugin() {
        sidecar.rpc("plugins/tryEnd", {}, () => {})
        win.np = null
        win.npReset()
        win.sheet = ""
    }
    function npErrFirst(prefix) {
        for (const k in win.npProblems) if (k.indexOf(prefix) === 0 && win.npProblems[k]) return win.npProblems[k]
        return ""
    }
    function npRowIds() {
        const r = win.npTry.search && win.npTry.search.r
        return r && r.rows ? r.rows.map((x) => String(x.id)) : []
    }
    function npAddress(at, step, v, paste) {
        win.np = paste ? NP.pastedAddress(win.np, at, v, win.npRowIds()) : at === "stream.url" ? NP.setAt(win.np, "stream", { url: v })
                       : NP.typedAddress(win.np, at, v)
        win.npError = ""
        win.npKick(step)
    }
    property string npAutoStep: ""
    Timer {
        id: npAutoTimer
        interval: 600
        onTriggered: if (win.np && win.np.step === NP.pageOf(win.npAutoStep) && NP.tryReady(win.np, win.npAutoStep)) win.npRun(win.npAutoStep)
    }
    function npKick(step) { win.npAutoStep = step; npAutoTimer.restart() }
    function npChoose(step, at, field, v) {
        win.npSet(at, { [field]: v })
        if (win.npTry[step] && win.npTry[step].r && !win.npTry[step].r.error) win.npRun(step, { reread: true })
    }
    function npUseKind(step, kind) {
        win.npSet(NP.requestOf(win.np, step), { answer: kind })
        win.npRun(step)
    }
    function npEdit(patch) {
        win.np = NP.edit(win.np, patch); win.npError = ""
        if ("address" in patch || "network" in patch) npProbeTimer.restart()
        if ("browserSite" in patch || "hosts" in patch) win.npNames = null
    }
    function npSet(at, patch) { win.np = NP.setAt(win.np, at, patch); win.npError = "" }
    function npNext() {
        if (win.npBusy) return
        const why = NP.problem(win.np, win.pluginList)
        if (why) { win.npShowAll = Object.assign({}, win.npShowAll, { [win.np.step]: true }); return }
        if (win.np.step === NP.lastStep(win.np)) {
            const left = NP.draftProblem(win.np, win.pluginList)
            if (left) {
                win.npShowAll = Object.assign({}, win.npShowAll, { [left.step]: true })
                win.npEdit({ step: NP.pageOf(left.step) })
                settingsFlick.contentY = 0
                return
            }
            win.np.editing ? win.savePlugin() : win.createPlugin(); return
        }
        win.npEdit({ step: NP.next(win.np) })
        settingsFlick.contentY = 0
    }
    function createPlugin() {
        win.npBusy = true
        sidecar.rpc("plugins/newPlugin", { options: win.npSent(NP.options(win.np)), parent: win.np.folder }, (r) => {
            win.npBusy = false
            const res = r.ok ? r.result : null
            if (!win.np) return
            if (!res || res.error) { win.npError = (res && res.error) || String(r.error || ""); return }
            win.np = Object.assign({}, win.np, { step: "done", dir: res.dir, id: String(res.id || "") })
            win.npError = res.loadError || ""
            if (res.loadError) { sidecar.rescanPlugins(); return }
            win.npAdopt(win.np.id, NP.instanceSettings(win.np), NP.adoptGrants(win.np))
        })
    }
    function npAdopt(id, values, grants) {
        const keys = Object.keys(values)
        win.sourceTurningOn(id)
        if (grants) sidecar.setPluginGrants(id, grants)
        sidecar.setPluginEnabled(id, true)
        const next = (i) => {
            if (i < keys.length) { sidecar.rpc("plugins/setSetting", { id: id, key: keys[i], value: values[keys[i]] }, () => next(i + 1)); return }
            sidecar.rescanPlugins()
        }
        next(0)
    }
    function savePlugin() {
        win.npBusy = true
        win.sourceTurningOn(win.np.pluginId)
        sidecar.rpc("plugins/saveDefinition", { id: win.np.pluginId, text: JSON.stringify(NP.definition(win.np)), dir: win.np.dir || "",
                                                timeouts: NP.timeoutsOut(win.np) }, (r) => {
            win.npBusy = false
            const res = r.ok ? r.result : null
            if (!win.np) return
            if (!res || res.error) { win.npError = (res && res.error) || String(r.error || ""); return }
            win.np = Object.assign({}, win.np, { step: "done" })
            sidecar.rescanPlugins()
        })
    }
    function editPluginCode(id, dir) {
        sidecar.rpc("plugins/editCode", { id: id, dir: dir || "" }, (r) => {
            const res = r.ok ? r.result : null
            if (!res || res.error) { win.npError = (res && res.error) || String(r.error || ""); return }
            Qt.openUrlExternally(WindowCtl.fileUrl(res.path))
            sidecar.rescanPlugins()
        })
    }
    function npSent(o) {
        if (!o.definition) return o
        const out = Object.assign({}, o, { definitionText: JSON.stringify(o.definition) })
        delete out.definition
        return out
    }
    function npTryDefinition(step) {
        if (step !== "signin") return NP.definition(win.np)
        return { format: 1, check: { request: NP.definition(Object.assign({}, win.np, { auth: "login" })).auth.request } }
    }
    function npRun(step, o) {
        const d = win.np, t = win.npTry[step]
        if (!d) return
        const missing = o && o.reread ? "" : NP.trialProblem(d, step)
        if (missing) { win.npTry = Object.assign({}, win.npTry, { [step]: { busy: false, r: { error: missing, signIn: true } } }); return }
        const unasked = o && o.reread ? "" : NP.askProblem(d, step, win.npTry.search && win.npTry.search.r ? win.npTry.search.r.rows : [])
        if (unasked) { win.npTry = Object.assign({}, win.npTry, { [step]: { busy: false, r: { error: unasked } } }); return }
        if (t && t.busy) { if (o && o.reread) win.npAgain = Object.assign({}, win.npAgain, { [step]: true }); return }
        const rows = win.npTry.search && win.npTry.search.r ? win.npTry.search.r.rows : []
        const ask = Object.assign(NP.tryAsk(d, step === "scrobble" ? "played" : step, rows), o || {})
        const options = win.npSent(Object.assign(NP.probeOptions(d), { definition: win.npTryDefinition(step) }))
        if (step === "signin") options.login = "none"
        win.npTry = Object.assign({}, win.npTry, { [step]: { busy: true, r: t ? t.r : null } })
        sidecar.rpc("plugins/try", { options: options, settings: NP.trySettings(d), ask: ask }, (r) => {
            if (!win.np) return
            const res = r.ok ? r.result : { error: String(r.error || "") }
            if (res && typeof res.took === "number") win.np = NP.measured(win.np, step, res.took)
            let keep = res && res.error === "Try first." && t ? t.r : res
            if (keep && keep.error && !keep.tree && t && t.r && t.r.tree)
                keep = Object.assign({}, keep, { tree: t.r.tree, kind: t.r.kind })
            win.npTry = Object.assign({}, win.npTry, { [step]: { busy: false, r: keep } })
            if (win.npAgain[step]) { win.npAgain = Object.assign({}, win.npAgain, { [step]: false }); win.npRun(step, { reread: true }) }
            else if (NP.LISTS[step] && res && res.tree && (res.kind || "json") !== "html" && !(o && o.reread)) {
                const kind = res.kind || "json"
                const m = kind === "json" ? NP.withPaging(NP.mapped(win.np, step, res.tree, kind), step, res.tree) : NP.mapped(win.np, step, res.tree, kind)
                if (JSON.stringify(m) !== JSON.stringify(win.np)) { win.np = m; win.npRun(step, { reread: true }) }
            }
            if (step === "check" && res && res.tree && !res.error && !(o && o.reread)) {
                const m = NP.checkMapped(win.np, res.tree)
                if (m !== win.np) { win.np = m; win.npRun("check", { reread: true }) }
            }
            if (step === "search" && res && res.rows && res.rows.length && !win.np.stream.testId)
                win.npSet("stream", { testId: String(res.rows[0].id) })
            const live = step === "stream" ? NP.liveFromTry(win.np, res) : null
            if (live) win.npSet("stream", live)
        }, win.npTryWaitMs)
    }
    readonly property int npTryWaitMs: 90000
    function npRaise(step, ms) { win.np = NP.raised(win.np, step, ms); win.npError = ""; win.npRun(step) }
    function npPick(step, field, path, kind) {
        const was = win.np
        win.np = NP.pick(win.np, step, field, path, kind)
        if (field === "stream") { if (win.npTry.stream) win.npKick("stream"); return }
        const r = win.npTry[step] && win.npTry[step].r
        if (step === "signin" || !r) return
        if (!r.error) win.npRun(step, { reread: true })
        else if (JSON.stringify(was) !== JSON.stringify(win.np)) win.npKick(step)
    }
    function npFieldMenu(step, row, kind, at) {
        const fields = NP.fieldsFor(step, row, kind, win.np)
        if (!fields.length) return
        const p = at.mapToItem(null, 0, at.height + 2)
        winMenu.openAt(win, p.x, p.y, fields.map((f) => ({ label: f[1], act: () => win.npPick(step, f[0], row.path, kind) })), at)
    }
    function npAddHost(step, host) {
        const hosts = NP.hostList(win.np.hosts)
        if (hosts.indexOf(host) < 0) hosts.push(host)
        win.npEdit({ hosts: hosts.join(" "), network: win.np.network === "none" ? "hosts" : win.np.network })
        win.npRun(step)
    }
    readonly property bool npPlaying: !!win.np && typeof Player !== "undefined" && !!Player && !!Player.auditioning
    readonly property bool npOnStream: win.visible && win.sheet === "newPlugin" && !!win.np && win.np.step === "stream"
    onNpOnStreamChanged: if (!npOnStream) win.npStop()
    Component.onDestruction: win.npStop()
    function npStop() { if (typeof Player !== "undefined" && Player && Player.auditioning) Player.endAudition() }
    function npPlay() {
        const r = win.npTry.stream && win.npTry.stream.r
        const rows = win.npTry.search && win.npTry.search.r && win.npTry.search.r.rows ? win.npTry.search.r.rows : []
        if (!r || !r.stream) return
        const id = NP.tryAsk(win.np, "stream", rows).id
        const row = rows.find((x) => String(x.id) === id) || null
        const title = row ? String(row.title) : r.stream.title ? String(r.stream.title) : String(win.np.name || "").trim() || id
        const channel = row ? String(row.channel || "") : r.stream.channel ? String(r.stream.channel) : ""
        Player.audition({ id: id, source: NP.TRY_SOURCE, title: title, channel: channel }, 0)
    }
    function npPlayFailed(cause, reason) {
        if (!win.np) return
        const r = win.npTry.stream && win.npTry.stream.r ? win.npTry.stream.r : {}
        const text = ErrorText.play(cause, reason, false, true, NP.TRY_SOURCE, String(win.np.name || "").trim() || "the stream").text
        win.npTry = Object.assign({}, win.npTry, { stream: { busy: false, r: Object.assign({}, r, { error: text }) } })
    }
    Connections {
        target: typeof PlayerState !== "undefined" ? PlayerState : null
        function onFailureChanged() {
            if (!PlayerState.failCause || PlayerState.failSource !== NP.TRY_SOURCE) return
            win.npPlayFailed(PlayerState.failCause, PlayerState.failReason)
            win.npStop()
        }
    }
    function npSend() {
        const first = win.npTry.search && win.npTry.search.r && win.npTry.search.r.rows ? win.npTry.search.r.rows[0] : null
        const title = first ? String(first.title) : NP.tryAsk(win.np, "played", []).song.title
        winPrompt.askDialog("Send a play of " + title + " to " + (win.np.name || "this service") + "?", "Send", "Cancel", "",
                            (ok) => { if (ok) win.npRun("scrobble", { send: true }) })
    }
    function npStatus(r) {
        if (!r) return ""
        if (r.probe) return NP.streamStatus(r)
        const parts = []
        if (r.status !== undefined) parts.push(String(r.status))
        if (r.cut) parts.push("First " + Math.round(r.bytes / 1024) + " KB")
        else if (r.bytes !== undefined) parts.push(r.bytes >= 1024 ? Math.round(r.bytes / 1024) + " KB" : r.bytes + " B")
        if (r.ms !== undefined) parts.push(r.ms + " ms")
        if (r.prepared) parts.push("not sent")
        if (r.result) parts.push("sent")
        return parts.join(" · ")
    }

    property var sourceAccounts: ({})
    function fetchSourceAccounts() {
        if (!visible) return
        const of = tab === "sources" ? win.pluginList
                 : tab === "plugins" && win.pluginPageRows.copies ? win.pluginList.filter((x) => (x.plugin || x.id)
                       === (win.pluginSettingsPlugin.plugin || win.pluginSettingsPlugin.id)) : []
        for (const id of ST.toCheck(of, win.sourceAccounts)) {
            win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: { ok: true } })
            sidecar.rpc("plugins/check", { id: id }, (r) => {
                win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: r.ok ? r.result : { ok: false, error: r.error } })
            })
        }
    }
    onPluginListChanged: fetchSourceAccounts()

    property var wiz: null
    property string wizQuery: ""
    property string wizPhase: ""
    property var wizResult: null
    property var wizDraft: ({})
    property var wizTyped: ({})
    property var wizGuess: null
    property string tryPhase: ""
    property var tryRows: []
    property string tryError: ""
    property string tryFix: ""
    property string tryQuery: ""
    readonly property var wizPlugin: win.wiz ? win.pluginList.find((p) => p.id === win.wiz.id)
                                               || (win.wiz.made && win.wiz.made.id === win.wiz.id ? win.wiz.made : null) : null
    function setWiz(patch) { win.wiz = Object.assign({}, win.wiz || {}, patch) }
    function addSource(id, as) {
        win.cancelSheet()
        win.wiz = { id: "", steps: ["source"], step: "source", reached: "source", connectSet: [], as: as || "source" }
        win.wizQuery = ""
        win.inlineDraft = ({})
        win.sheet = "addSource"
        settingsFlick.contentY = 0
        if (id) win.pickSource(id)
    }
    function addScrobbler(id) { win.addSource(id, "scrobbler") }
    function pickSource(id, item) {
        const p = win.pluginList.find((x) => x.id === id)
        if (!p) return
        const action = AS.picked(win.pluginList, id, win.wiz.installedHere, item || null, win.wiz.as)
        if (action === "page" || action === "further") { win.closeWizard(); win.openSourcePage(id); return }
        if (action === "also") {
            win.switchRole(p, win.wiz.as, true)
            win.closeWizard()
            win.wizSelected = id
            return
        }
        if (action === "another") {
            sidecar.rpc("plugins/addInstance", { id: id }, (r) => {
                const made = r.ok && r.result && r.result.id ? (r.result.plugins || []).find((x) => x.id === r.result.id) : null
                if (!made || !win.wiz) return
                win.setWiz({ another: true, made: made })
                win.startSteps(made, true)
            })
            return
        }
        win.startSteps(p, false)
    }
    function startSteps(p, another) {
        const steps = AS.steps(p, (win.uiGen, Settings.playFrom), another, win.wiz.as)
        win.setWiz({ id: p.id, steps: steps, orderBefore: Settings.playOrder(), sendBefore: null })
        win.wizResult = null
        win.wizPhase = ""
        win.wizDraft = ({})
        win.wizTyped = ({})
        win.wizGuess = null
        win.goStep(AS.next(steps, "source"))
    }
    function goStep(step) {
        if (!step) { win.finishWizard(); return }
        const p = win.wizPlugin
        if (step !== "permissions" && p && !p.enabled) win.turnOnForWizard(p)
        if (step === "connect" || step === "send") win.openPluginSettings(win.wiz.id)
        if (step === "send") { win.fetchScrobblersNow(); win.setWiz({ sendBefore: null }) }
        if (step === "try") { win.tryRows = []; win.tryPhase = ""; win.tryError = ""; win.tryFix = "" }
        if (step === "try" && win.wiz.tryFirst) Qt.callLater(win.trySearch, win.wiz.tryFirst)
        const reached = win.wiz.steps.indexOf(step) > win.wiz.steps.indexOf(win.wiz.reached) ? step : win.wiz.reached
        win.setWiz({ step: step, reached: reached })
    }
    function allowSource() {
        const p = win.wizPlugin
        if (!p) return
        win.turnOnForWizard(p)
        win.goStep(AS.next(win.wiz.steps, "permissions"))
    }
    function turnOnForWizard(p) {
        win.switchRole(p, win.wiz.as, true)
        win.setWiz({ turnedOn: true })
    }
    function switchRole(p, role, on) {
        const sw = ST.switched(p, role, on)
        if (on) win.sourceTurningOn(p.id)
        if (sw.grants) sidecar.setPluginGrants(p.id, sw.grants)
        if (sw.enabled !== (p.enabled === true)) win.enablePlugin(p, sw.enabled)
    }

    property var inlineDraft: ({})
    function inlineSet(id, key, value) {
        if (String((win.inlineDraft[id] || {})[key] || "") === String(value)) return
        win.inlineDraft = Object.assign({}, win.inlineDraft, { [id]: Object.assign({}, win.inlineDraft[id] || {}, { [key]: value }) })
    }
    function addInline(id) {
        const p = win.pluginList.find((x) => x.id === id)
        const inl = AS.inline(p)
        if (!p || !inl || !win.wiz || win.wizPhase === "checking") return
        const first = inl.rows[0]
        const draft = Object.assign({}, win.inlineDraft[id] || {})
        const text = String(draft[first.key] || "").trim()
        if (!text && first.pick === "folder") { Portal.openFolder("inline:" + id, first.label); return }
        if (win.wiz.id && win.wiz.id !== id) {
            const as = win.wiz.as, drafts = win.inlineDraft
            win.cancelWizard()
            win.addSource("", as)
            win.inlineDraft = drafts
        }
        win.setWiz({ tried: id + "\n" + JSON.stringify(draft) })
        const search = AS.stationSearch(p, text)
        const further = !win.wiz.id && ST.onAs(p, win.wiz.as)
        if (!win.wiz.id) {
            win.setWiz({ inline: true, further: further })
            if (further) win.setWiz({ id: id, steps: ["source"] })
            else win.startSteps(p, false)
        }
        win.setWiz({ tryFirst: search ? text : "" })
        win.wizPhase = "checking"
        win.wizResult = null
        const key = inl.list || first.key
        const fail = (error) => { if (win.wiz && win.wiz.id === id) { win.wizPhase = "done"; win.wizResult = { ok: false, error: error } } }
        const check = (vals) => sidecar.rpc("plugins/check", { id: id }, (c) => {
            if (!win.wiz || win.wiz.id !== id) return
            const res = c.ok ? c.result : { ok: false, error: String(c.error || "") }
            const mine = inl.list ? (vals[key] || []).find((e) => String(e[first.key] || "") === String(draft[first.key] || "")) : null
            const state = mine ? (res.entries || []).find((e) => e.key === mine.key) : null
            const error = !res.ok ? String(res.error || "") : state && state.error ? String(state.error) : ""
            if (error) {
                if (inl.list) sidecar.rpc("plugins/setSetting", { id: id, key: key, value: win.wiz.listBefore }, () => {})
                fail(error)
                return
            }
            win.wizPhase = "done"
            win.wizResult = res
            win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: res })
            const rest = Object.assign({}, win.inlineDraft)
            delete rest[id]
            win.inlineDraft = rest
            if (win.wiz.further) win.finishWizard()
            else win.goStep(AS.next(win.wiz.steps, "connect"))
        })
        sidecar.rpc("plugins/getSettings", { id: id }, (r) => {
            if (!win.wiz || win.wiz.id !== id) return
            const values = (r.ok && r.result && r.result.values) || {}
            const before = "listBefore" in win.wiz ? win.wiz.listBefore
                         : values[key] !== undefined ? values[key] : inl.list ? [] : ""
            if (win.wiz.connectSet.indexOf(key) < 0)
                win.setWiz({ connectSet: win.wiz.connectSet.concat([key]), listKey: key, listBefore: before })
            if (search) { check(values); return }
            const value = inl.list ? AS.appended(before, first.key, draft) : text
            sidecar.rpc("plugins/setSetting", { id: id, key: key, value: value }, (w) => {
                if (!w.ok) { fail(String(w.error || "")); return }
                check((w.result && w.result.values) || {})
            })
        })
    }
    function wizSet(key, value, done) {
        if (win.wiz.connectSet.indexOf(key) < 0) win.setWiz({ connectSet: win.wiz.connectSet.concat([key]) })
        win.wizResult = null
        win.setPluginSetting(key, value, done)
    }
    function wizDraftSet(key, value, keeps) {
        win.wizDraft = SP.typed(win.wizDraft, key, value, keeps)
        win.wizResult = null
    }
    function wizType(key, value, keeps) {
        win.wizTyped = SP.typed(win.wizTyped, key, value, keeps)
        win.wizResult = null
    }
    function wizFlush(done) {
        const typed = Object.assign({}, win.wizPrefilled(), win.wizTyped)
        const value = (k) => win.settingValue(win.pluginSettingsSchema, k, typed[k])
        const keys = Object.keys(typed).filter((k) => value(k) !== String(win.pluginSettingsValues[k] ?? ""))
        const step = (i) => {
            if (i >= keys.length) { done(); return }
            win.wizSet(keys[i], value(keys[i]), () => step(i + 1))
        }
        step(0)
    }
    function wizPrefilled() {
        const out = {}
        const connect = win.wizPlugin ? win.wizPlugin.connect || [] : []
        for (const f of win.pluginSettingsSchema) {
            const v = win.pluginSettingsValues[f.key]
            if (f.prefill && connect.indexOf(f.key) >= 0 && (v === undefined || v === "")) out[f.key] = f.prefill
        }
        return out
    }
    function settingValue(rows, key, v) {
        const f = (rows || []).find((x) => x.key === key)
        return f && f.type === "secret" ? String(v) : String(v).trim()
    }
    function trimmed(o, rows) {
        const out = {}
        for (const k in o) out[k] = typeof o[k] === "string" ? win.settingValue(rows, k, o[k]) : o[k]
        return out
    }
    function checkSource() {
        if (!win.wiz || win.wizPhase === "checking" || win.wizPhase === "approving") return
        const id = win.wiz.id
        const sk = win.wizPlugin && (win.wizPlugin.permissions || {}).server
        const shown = Object.assign({}, win.wizPrefilled(), win.wizTyped)
        const typed = !sk ? undefined : sk in shown ? shown[sk] : win.pluginSettingsValues[sk]
        const address = sk ? AS.serverAddress(typed) : ""
        if (address === null) {
            win.wizPhase = "done"
            win.wizResult = { ok: false, error: "Not a server address.", setting: sk }
            return
        }
        const http = sk ? AS.httpGuess(typed) : ""
        if (http) win.wizGuess = { from: address, http: http }
        else if (!win.wizGuess || win.wizGuess.from !== address) win.wizGuess = null
        if (address && address !== String(typed).trim()) win.wizTyped = Object.assign({}, win.wizTyped, { [sk]: address })
        win.wizPhase = "checking"
        win.wizResult = null
        win.wizFlush(() => {
            if (!win.wiz || win.wiz.id !== id) return
            const lf = win.wizPlugin ? AS.listOf(win.pluginSettingsSchema, win.wizPlugin.connect) : null
            if (lf && Object.keys(win.wizDraft).length) {
                const before = win.pluginSettingsValues[lf.key] || []
                if (win.wiz.connectSet.indexOf(lf.key) < 0)
                    win.setWiz({ connectSet: win.wiz.connectSet.concat([lf.key]), listKey: lf.key, listBefore: before })
                win.setPluginSetting(lf.key, AS.withDraft(before, win.trimmed(win.wizDraft, lf.items)), () => win.runCheck(id))
                return
            }
            win.runCheck(id)
        })
    }
    function runCheck(id) {
        if (!win.wiz || win.wiz.id !== id) return
        sidecar.rpc("plugins/check", { id: id }, (r) => {
            if (!win.wiz || win.wiz.id !== id) return
            win.wizPhase = "done"
            win.wizResult = r.ok ? r.result : { ok: false, error: r.error }
            if (win.wizResult.ok) {
                win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: win.wizResult })
                win.goStep(AS.next(win.wiz.steps, "connect"))
            }
        }, 75000)
    }
    function trySearch(q) {
        const p = win.wizPlugin
        const sid = p ? AS.sourceIds(p)[0] : ""
        if (!sid || !q) return
        win.tryPhase = "searching"
        win.tryQuery = q
        win.tryRows = []
        sidecar.rpc("plugin/search", { sourceId: sid, query: q }, (r) => {
            if (q !== win.tryQuery || win.tryPhase !== "searching") return
            if (!r.ok) {
                const e = AS.tryError(p, r.error, r.data, win.pluginSettingsValues)
                win.tryPhase = "error"; win.tryError = e.text; win.tryFix = e.fix; win.tryRows = []
                return
            }
            const rows = (r.result && (r.result.tracks || r.result.songs)) || []
            win.tryRows = rows.slice(0, 5)
            win.tryRowsTotal = rows.length
            win.tryPhase = "done"
        })
    }
    property int tryRowsTotal: 0
    function finishWizard() {
        const id = win.wiz ? win.wiz.id : ""
        const imp = AS.imported(win.wiz)
        if (imp && id) {
            Settings.uiSet("sourceLibrary." + id, imp.library)
            Settings.uiSet("sourceChosen." + id, imp.chosen)
            Settings.uiSet("sourceLibraries." + id, imp.mode ? win.wiz.libraries || null : null)
            Settings.uiSet("sourceAddNew." + id, imp.addNew)
            if (imp.mode) win.startImport(id, imp.mode)
        }
        const back = win.wiz ? win.wiz.from : ""
        win.wiz = null
        win.sheet = ""
        win.pluginSettingsFor = ""
        win.wizSelected = id
        win.backToPlugin(back)
    }
    property string wizSelected: ""
    function closeWizard() {
        const back = win.wiz ? win.wiz.from : ""
        win.wiz = null; win.sheet = ""; win.pluginSettingsFor = ""
        win.backToPlugin(back)
    }
    function backToPlugin(id) { if (id && win.tab === "plugins" && win.pluginList.some((x) => x.id === id)) win.openPluginSettings(id) }
    function addCopy(p) {
        const item = AS.copyItem(p, win.pluginCopies)
        win.addSource("", ST.addRole(p))
        win.setWiz({ from: p.id })
        win.pickSource(item.id, item)
    }
    function openCopy(id) { win.tab = "sources"; win.openSourcePage(id) }
    function cancelWizard() {
        const w = win.wiz
        if (!w) { win.sheet = ""; return }
        const p = win.wizPlugin
        for (const a of AS.undo(w.steps, w.reached, w)) {
            if (a === "off" && p) win.enablePlugin(p, false)
            else if (a === "uninstall" && p) sidecar.rpc("plugins/uninstall", { id: p.id }, () => sidecar.rescanPlugins())
            else if (a === "removeInstance") win.removeInstanceNow(w.id)
            else if (a === "clearConnect") for (const k of w.connectSet)
                sidecar.rpc("plugins/setSetting", { id: w.id, key: k, value: k === w.listKey ? w.listBefore : "" }, () => {})
            else if (a === "restoreOrder" && w.orderBefore !== undefined) Settings.setPlayOrder(w.orderBefore)
            else if (a === "restoreSend" && p) for (const sid of AS.sourceIds(p)) win.setScrobbler(sid, false)
        }
        win.closeWizard()
    }
    function exportPlugin(p) {
        win.exportError = ""
        win.exported = false
        win.exportDir = p.dir
        Portal.saveFile("plugin-export", "Export plugin", PI.fileName(p), "melo plugin", ["*.meloplugin"])
    }
    property string exportDir: ""
    function loadFolder(path) {
        win.installError = ""
        sidecar.rpc("plugins/loadFolder", { path: path }, (r) => {
            const res = r.ok ? r.result : null
            if (!res || res.error) win.installError = (res && res.error) || String(r.error || "")
            sidecar.rescanPlugins()
        })
    }
    property string exportError: ""
    property bool exported: false
    onPluginSettingsForChanged: { exportError = ""; exported = false; clearPage() }
    function uninstallPlugin(p) {
        if (p.devFolder) {
            win.pluginSettingsFor = ""
            sidecar.rpc("plugins/unloadFolder", { id: p.id }, () => sidecar.rescanPlugins())
            return
        }
        winPrompt.confirmDialog("Uninstall " + p.name + "?", (ok) => {
            if (!ok) return
            win.pluginSettingsFor = ""
            sidecar.rpc("plugins/uninstall", { id: p.id }, () => sidecar.rescanPlugins())
        })
    }
    function removeInstance(p) {
        winPrompt.confirmDialog("Remove " + p.name + "?", (ok) => {
            if (!ok) return
            win.pluginSettingsFor = ""
            win.removeInstanceNow(p.id)
        })
    }
    function removeInstanceNow(id) {
        sidecar.rpc("plugins/removeInstance", { id: id }, () => { Settings.refresh(); sidecar.rescanPlugins() })
    }
    function rollBackPlugin(p) {
        sidecar.rpc("plugins/rollBack", { id: p.id }, () => sidecar.rescanPlugins())
    }
    property var scrobbleTargets: []
    property var importStates: ({})
    function fetchImports() {
        if (!visible || typeof sidecar === "undefined" || !sidecar || !sidecar.rpc) return
        sidecar.rpc("sources/imports", {}, (r) => {
            if (!r.ok || !r.result) return
            const m = {}
            for (const st of r.result.states || []) m[st.sourceId] = st
            win.importStates = m
        })
    }
    function importOf(id) {
        const p = win.pluginList.find((x) => x.id === id)
        const sid = p ? AS.sourceIds(p)[0] || "" : ""
        return sid ? win.importStates[sid] || null : null
    }
    function startImport(id, mode) {
        const p = win.pluginList.find((x) => x.id === id)
        const sid = p ? AS.sourceIds(p)[0] || "" : ""
        if (sid) sidecar.rpc("sources/import", { sourceId: sid, mode: mode }, () => {})
    }
    function stopImport(id) {
        const p = win.pluginList.find((x) => x.id === id)
        const sid = p ? AS.sourceIds(p)[0] || "" : ""
        if (sid) sidecar.rpc("sources/importStop", { sourceId: sid }, () => {})
    }
    function librariesOf(id) {
        const v = (win.uiGen, Settings.uiGet("sourceLibraries." + id, null))
        return v && LP.arr(v).length ? LP.arr(v) : null
    }
    function chosenOf(id) {
        const c = (win.uiGen, Settings.uiGet("sourceChosen." + id, null))
        return c && LP.count(c) ? LP.norm(c) : null
    }
    function libraryModeOf(id) {
        const st = win.importOf(id)
        return LP.modeOf((win.uiGen, Settings.uiGet("sourceLibrary." + id, undefined)), win.chosenOf(id), win.addNewOn(id),
                         st ? (st.running ? 1 : st.held) : 0)
    }
    function addNewOn(id) { return (win.uiGen, Settings.uiGet("sourceAddNew." + id, "off")) === "on" }
    function fetchScrobblers() {
        if (!visible || tab !== "sources") return
        fetchScrobblersNow()
    }
    function fetchScrobblersNow() {
        if (typeof sidecar === "undefined" || !sidecar || !sidecar.rpc) return
        sidecar.rpc("scrobble/targets", {}, (r) => { if (r.ok && r.result) win.scrobbleTargets = r.result.targets || [] })
    }
    function setScrobbler(source, on) { win.setTarget("scrobble/set", source, on) }
    function setScrobblerLikes(source, on) { win.setTarget("scrobble/setLikes", source, on) }
    function setTarget(method, source, on) {
        sidecar.rpc(method, { source: source, on: on }, (r) => {
            if (r.ok && r.result) win.scrobbleTargets = r.result.targets || []
            else win.fetchScrobblers()
        })
    }
    function sendPast(source, profiles) {
        sidecar.rpc("scrobble/sendPast", { source: source, profiles: profiles }, (r) => {
            if (r.ok && r.result) win.scrobbleTargets = r.result.targets || []
        })
    }
    function stopPast(source) {
        sidecar.rpc("scrobble/stopPast", { source: source }, (r) => {
            if (r.ok && r.result) win.scrobbleTargets = r.result.targets || []
        })
    }
    function pastOffered(t) { return (t.profiles || []).filter((p) => p.missed > 0 && !p.sending) }
    property var pastPicked: []
    function pastRows(t) {
        const rows = win.pastOffered(t).map((p) => {
            const on = win.pastPicked.indexOf(p.profile) >= 0
            return { label: H.profileName(p.profile) + " · " + win.count(p.missed), check: on, keep: true,
                     act: () => win.pastPicked = on ? win.pastPicked.filter((k) => k !== p.profile) : win.pastPicked.concat([p.profile]) }
        })
        return rows.concat([{ label: "Send", rule: true, inert: win.pastPicked.length === 0,
                              act: () => { if (win.pastPicked.length) win.sendPast(t.source, win.pastPicked.slice()) } }])
    }
    function askPast(t, from) {
        const offered = win.pastOffered(t)
        if (offered.length === 1) { win.sendPast(t.source, [offered[0].profile]); return }
        win.pastPicked = []
        const p = from.mapToItem(null, 0, from.height + 2)
        winMenu.openAt(win, p.x, p.y, win.pastRows(t), from)
        winMenu.rowsOf = () => win.pastRows(t)
    }
    function readPast(p) {
        if (!p.sending) { win.fetchScrobblers(); return }
        win.scrobbleTargets = win.scrobbleTargets.map((t) => t.source === p.source ? Object.assign({}, t, { sending: p.sending }) : t)
    }
    onVisibleChanged: {
        if (!visible) cancelSheet()
        if (!visible && sizeSave.running) saveSize()
        pluginFileNotice = ""
        pluginSettingsFor = ""
        if (!visible) recordingAction = ""
        if (!visible && themeImportTicket) { ThemeBackend.cancelImport(themeImportTicket); themeImportTicket = 0 }
        refreshPlugins()
        fetchLocales()
        fetchScrobblers()
        fetchSourceAccounts()
        fetchDiscordState()
        fetchImports()
    }
    onTabChanged: {
        group = ""
        cancelSheet()
        installError = ""
        pluginSettingsFor = ""
        refreshPlugins()
        if (tab !== "shortcuts") recordingAction = ""
        fetchScrobblers()
        fetchSourceAccounts()
    }

    property var apprOpen: ({})
    function secOpen(kind) { return win.apprOpen[kind] === true }
    function pickPalette(key, entry, allowBlend) {
        colorPicker.open(entry !== undefined ? entry : Theme[key].toString(), ({
            commit: (c) => ThemeBackend.setPaletteColor(key, c),
            preview: (c) => ThemeBackend.previewPaletteColor(key, c),
            blend: allowBlend !== false, adaptive: true }))
    }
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
    function recentMenu(key, from) {
        const rows = []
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
    function swatchName(e) {
        const code = Theme.entryToCode(e)
        const from = (e !== null && typeof e === "object" && e.from !== undefined) ? String(e.from) : ""
        const lists = [ThemeBackend.themeSwatches(), Settings.uiGet("swatches", [])]
        for (const l of lists) if (Theme.isList(l))
            for (let i = 0; i < l.length; ++i)
                if (l[i] && (String(l[i].id) === from || Theme.entryToCode(l[i].entry) === code)) return String(l[i].name)
        return ""
    }
    function usesSwatch(e) {
        const from = (e !== null && typeof e === "object" && e.from !== undefined) ? String(e.from) : ""
        if (from.length === 0) return ""
        const l = win.themeSwatchList
        for (let i = 0; i < l.length; ++i) if (String(l[i].id) === from) return String(l[i].name)
        return ""
    }
    function pickerHook() { return colorPicker }
    function editChip(key) {
        const cur = Theme.entryOf(key)
        colorPicker.open(cur !== undefined ? cur : Theme[key].toString(), ({
            commit: (c) => ThemeBackend.setPaletteColor(key, c),
            preview: (c) => ThemeBackend.previewPaletteColor(key, c), adaptive: true }))
    }
    readonly property var colourGroupList: Theme.colourGroups(ThemeBackend.palette)
    function recolourGroup(g, c) {
        const out = Theme.recolour(ThemeBackend.palette, g, c)
        const patch = ({})
        for (let i = 0; i < g.places.length; ++i) patch[g.places[i].role] = out[g.places[i].role]
        ThemeBackend.setPalette(patch)
    }
    function previewGroup(g, c) {
        const out = Theme.recolour(ThemeBackend.palette, g, c)
        const patch = ({})
        for (let i = 0; i < g.places.length; ++i) patch[g.places[i].role] = out[g.places[i].role]
        ThemeBackend.previewPalette(patch)
    }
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
    function editGroup(i, hex) {
        const g = win.colourGroupList[i]
        if (g !== undefined) win.recolourGroup(g, String(Theme.colourFromHex(hex)))
    }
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
    property var pluginSettingErrors: ({})
    property string pluginKeyring: "ok"
    property var pluginSettingsFiles: ({})
    readonly property var pluginQualityPicked: (win.uiGen, Settings.uiGet("sourceQuality." + win.pluginSettingsFor, null)) || ({})
    function setPluginQuality(field, value) {
        const key = "sourceQuality." + win.pluginSettingsFor
        const m = Object.assign({}, win.pluginQualityPicked)
        if (value === "") delete m[field]; else m[field] = value
        if (Object.keys(m).length) Settings.uiSet(key, m); else Settings.uiApply({}, [key])
    }
    readonly property var sampleRateOptions: [{ value: "", label: "Auto" }].concat(
        [44100, 48000, 88200, 96000, 176400, 192000].map((r) => ({ value: String(r), label: (r / 1000) + " kHz" })))
    readonly property var bitDepthOptions: [{ value: "", label: "Auto" }].concat(
        [16, 24, 32].map((b) => ({ value: String(b), label: String(b) })))
    readonly property var losslessOptions: [{ value: "", label: "Auto" }, { value: "on", label: "On" }, { value: "off", label: "Off" }]
    readonly property bool pluginStreams: win.pluginPageRows.quality
    readonly property var pluginPageRows: SrcList.pageRows(win.pluginSettingsPlugin, win.tab)
    readonly property var pluginCopies: win.pluginPageRows.copies
        ? ST.copies(win.pluginList, win.pluginSettingsPlugin, win.sourceAccounts) : []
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
    onPluginSettingsPluginChanged: {
        if (win.pluginSettingsFor.length > 0 && !win.pluginSettingsPlugin)
            win.pluginSettingsFor = ""
    }
    function pluginStatus(p) {
        const t = ErrorText.plugin(p)
        return t ? t.text : ""
    }
    property var entryStates: ({})
    property bool entriesChecking: false
    property bool entryDraftOpen: false
    property var entryDraft: ({})
    function checkEntries() {
        const id = win.pluginSettingsFor
        if (!id) return
        win.entriesChecking = true
        sidecar.rpc("plugins/check", { id: id }, (r) => {
            if (win.pluginSettingsFor !== id) return
            win.entriesChecking = false
            const res = r.ok ? r.result : { ok: false, error: r.error }
            const m = {}
            for (const e of (res && res.entries) || []) m[e.key] = e
            win.entryStates = m
            win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: res })
        })
    }
    function addEntryDraft(field, list) {
        const d = win.trimmed(win.entryDraft, field.items)
        if (!String(d[field.items[0].key] || "")) return
        win.setPluginList(field.key, SrcList.added(list, d))
        win.entryDraftOpen = false
        win.entryDraft = ({})
    }
    function setPluginList(key, list) { win.setPluginSetting(key, list, () => win.checkEntries()) }
    function openSourcePage(id) { openPluginSettings(id) }
    property var pageDraft: ({})
    property string pagePhase: ""
    property var pageResult: null
    property int pageTicket: 0
    readonly property bool pageDrafts: win.pluginSettingsFor.length > 0 && !win.wiz
        && SP.drafts(win.tab, win.pluginPageRows, win.pluginSettingsSchema,
                     win.barButtonRows.filter((b) => b.pluginId === win.pluginSettingsFor && b.bar === "title").length,
                     PG.scrobbles(win.pluginSettingsPlugin))
    readonly property bool pageAdds: win.pluginPageRows.library && !!win.pluginSettingsPlugin
        && LP.applied({ mode: win.libraryModeOf(win.pluginSettingsFor), chosen: win.chosenOf(win.pluginSettingsFor),
                        libraries: win.librariesOf(win.pluginSettingsFor) }, win.pageDraft).run
    readonly property var pageValues: SP.values(win.pageDraft, win.pluginSettingsValues, win.pluginSettingsSchema)
    function pageSet(k, v) {
        win.pageDraft = SP.set(win.pageDraft, k, v)
        win.pageResult = null
    }
    function pageType(k, v, keeps) {
        win.pageDraft = SP.typed(win.pageDraft, k, v, keeps)
        win.pageResult = null
    }
    function clearPage() {
        win.pageTicket++
        win.pageDraft = ({})
        win.pagePhase = ""
        win.pageResult = null
    }
    function cancelPage() { win.pluginSettingsFor = "" }
    function writeSettings(id, list, done) {
        const errs = {}
        const step = (i) => {
            if (i >= list.length) {
                if (list.length && typeof PluginUi !== "undefined" && PluginUi && PluginUi.has(id)) PluginUi.refreshSettings(id)
                done(errs)
                return
            }
            const w = list[i]
            sidecar.rpc("plugins/setSetting", { id: id, key: w.key, value: w.value }, (r) => {
                if (r.ok && win.pluginSettingsFor === id && r.result && r.result.values) win.pluginSettingsValues = r.result.values
                if (!r.ok || (r.result && r.result.refused)) {
                    const f = win.pluginSettingsSchema.find((x) => x.key === w.key)
                    errs[w.key] = r.ok ? ErrorText.pluginSetting(f ? f.type : "").text : String(r.error || "")
                }
                step(i + 1)
            })
        }
        step(0)
    }
    function applyPage(anyway) {
        const p = win.pluginSettingsPlugin
        if (!p || !win.pageDrafts || win.pagePhase === "checking") return
        const id = p.id, ticket = win.pageTicket, draft = win.pageDraft
        const stored = win.pluginSettingsValues, schema = win.pluginSettingsSchema
        const all = SP.writes(draft, stored, schema)
        const sk = (p.permissions || {}).server
        const at = sk ? all.findIndex((w) => w.key === sk) : -1
        if (at >= 0) {
            const a = AS.serverAddress(all[at].value)
            if (a === null) { win.pageResult = { ok: false, error: "Not a server address.", setting: sk }; return }
            all[at] = { key: sk, value: a }
        }
        const conn = p.enabled === true ? SP.connectWrites(all, p.connect) : []
        const rest = all.filter((w) => conn.indexOf(w) < 0)
        const finish = () => win.writeSettings(id, rest, (errs) => {
            if (win.pageTicket !== ticket) return
            if (Object.keys(errs).length) { win.pluginSettingErrors = errs; return }
            win.savePageExtras(p, draft)
            win.pluginSettingsFor = ""
        })
        if (!conn.length || anyway === true) {
            win.writeSettings(id, conn, (errs) => {
                if (win.pageTicket !== ticket) return
                if (Object.keys(errs).length) { win.pluginSettingErrors = errs; return }
                finish()
            })
            return
        }
        const before = SP.restore(conn, stored, schema)
        win.pagePhase = "checking"
        win.pageResult = null
        win.writeSettings(id, conn, (errs) => {
            if (win.pageTicket !== ticket) { win.writeSettings(id, before, () => {}); return }
            if (Object.keys(errs).length) {
                win.pagePhase = ""
                win.pluginSettingErrors = errs
                win.writeSettings(id, before, () => {})
                return
            }
            sidecar.rpc("plugins/check", { id: id }, (c) => {
                const res = c.ok ? c.result : { ok: false, error: String(c.error || "") }
                const failed = !res.ok || SP.entryFailed(res, draft)
                if (win.pageTicket !== ticket) { if (failed) win.writeSettings(id, before, () => {}); return }
                win.pagePhase = ""
                if (res.entries) {
                    const m = {}
                    for (const e of res.entries) m[e.key] = e
                    win.entryStates = m
                }
                if (failed) {
                    win.pageResult = res.ok ? null : res
                    win.writeSettings(id, before, () => {})
                    return
                }
                win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: res })
                finish()
            }, 75000)
        })
    }
    readonly property bool pageSignedOut: {
        const ids = AS.sourceIds(win.pluginSettingsPlugin)
        return win.scrobbleTargets.some((t) => t.signedOut === true && ids.indexOf(String(t.source)) >= 0)
    }
    function signInPage() {
        const p = win.pluginSettingsPlugin
        if (!p || win.pagePhase === "checking") return
        const id = p.id, ticket = win.pageTicket
        win.pagePhase = "checking"
        win.pageResult = null
        sidecar.rpc("plugins/check", { id: id }, (c) => {
            if (win.pageTicket !== ticket) return
            win.pagePhase = ""
            const res = c.ok ? c.result : { ok: false, error: String(c.error || "") }
            if (!res.ok) { win.pageResult = res; return }
            win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: res })
            win.fetchScrobblersNow()
        }, 75000)
    }
    function savePageExtras(p, draft) {
        const lib = LP.applied({ mode: win.libraryModeOf(p.id), chosen: win.chosenOf(p.id), libraries: win.librariesOf(p.id) }, draft)
        if (win.pluginPageRows.library && (lib.changed.mode || (win.uiGen, Settings.uiGet("sourceLibrary." + p.id, undefined)) === undefined)) {
            Settings.uiSet("sourceLibrary." + p.id, lib.mode)
            Settings.uiSet("sourceAddNew." + p.id, lib.mode === "none" ? "off" : "on")
        }
        if (lib.changed.libraries) Settings.uiSet("sourceLibraries." + p.id, lib.libraries)
        if (lib.changed.chosen) Settings.uiSet("sourceChosen." + p.id, lib.chosen)
        if (lib.run) win.startImport(p.id, "all")
        if ("name" in draft && String(draft.name).trim() !== String(p.name))
            sidecar.rpc("plugins/renameInstance", { id: p.id, name: String(draft.name).trim() }, () => {})
        if (Object.keys(draft).some((k) => k.indexOf("q:") === 0)) {
            const key = "sourceQuality." + p.id
            const m = SP.quality(draft, (win.uiGen, Settings.uiGet(key, null)))
            if (Object.keys(m).length) Settings.uiSet(key, m); else Settings.uiApply({}, [key])
        }
        if ("scrobbling" in draft && draft.scrobbling !== PG.checked(p, "scrobbling"))
            win.applyPluginGrant(p, "scrobbling", draft.scrobbling)
        for (const b of SP.bars(draft)) {
            const row = win.barButtonRows.find((r) => r.pluginId === b.plugin && r.id === b.id)
            if (!row || row.shown !== b.on) win.showBarButton(b.plugin, b.id, b.on)
        }
    }
    function openPluginSettings(id) {
        pluginSettingsFor = id
        clearPage()
        entryStates = ({})
        entryDraftOpen = false
        entryDraft = ({})
        pluginSettingsValues = ({})
        pluginSettingsFiles = ({})
        pluginSettingErrors = ({})
        pageLoad = "loading"
        fetchPluginSettings(true)
        fetchScrobblersNow()
        fetchSourceAccounts()
        if (!win.wiz && win.pluginSettingsPlugin && win.pluginSettingsPlugin.enabled
            && win.pluginSettingsSchema.some((f) => f.type === "list")) win.checkEntries()
    }
    property string pageLoad: ""
    property var pageShapes: ({})
    function noteShape(id, k, n) {
        if (!id || (win.pageShapes[id] || {})[k] === n) return
        win.pageShapes = Object.assign({}, win.pageShapes, { [id]: Object.assign({}, win.pageShapes[id] || {}, { [k]: n }) })
    }
    function retryPage() { win.pageLoad = "loading"; win.fetchPluginSettings(true) }
    function fetchPluginSettings(ask) {
        const id = win.pluginSettingsFor
        if (!id) return
        sidecar.rpc("plugins/getSettings", { id: id, ask: ask === true }, (r) => {
            if (win.pluginSettingsFor !== id) return
            if (!(r.ok && r.result)) {
                if (win.pageLoad === "loading") win.pageLoad = ErrorText.sourcePage().text
                return
            }
            win.pluginSettingsValues = r.result.values || ({})
            win.pluginKeyring = r.result.keyring || "ok"
            win.pageLoad = ""
            for (const f of win.pluginSettingsSchema)
                if (f.type === "list") win.noteShape(id, "list:" + f.key, SP.arr(win.pluginSettingsValues[f.key]).length)
        })
        fetchPluginSettingFileLists()
    }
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
    function setPluginSetting(key, value, done) {
        const id = win.pluginSettingsFor
        sidecar.rpc("plugins/setSetting", { id: id, key: key, value: value }, (r) => {
            if (done) done()
            if (r.ok && PluginUi && PluginUi.has(id)) PluginUi.refreshSettings(id)
            if (win.pluginSettingsFor !== id) return
            if (r.ok && r.result && r.result.values) win.pluginSettingsValues = r.result.values
            if (!r.ok) return
            const errs = {}
            for (const k in win.pluginSettingErrors) if (k !== key) errs[k] = win.pluginSettingErrors[k]
            if (r.result && r.result.refused) {
                const f = win.pluginSettingsSchema.find((x) => x.key === key)
                errs[key] = ErrorText.pluginSetting(f ? f.type : "").text
            }
            win.pluginSettingErrors = errs
            const p = win.pluginSettingsPlugin
            if (!win.wiz && p && p.checks && p.enabled && p.state === "running" && (p.connect || []).indexOf(key) >= 0)
                sidecar.rpc("plugins/check", { id: id }, (c) => {
                    win.sourceAccounts = Object.assign({}, win.sourceAccounts, { [id]: c.ok ? c.result : { ok: false, error: c.error } })
                })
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
    function enablePlugin(p, on) {
        if (on) win.sourceTurningOn(p.id)
        const reads = on && ((p.permissions || {}).browserStorage || []).length > 0
        if (!reads) { sidecar.setPluginEnabled(p.id, on); return }
        AccountStore.withAccess(Settings.browser, winPrompt, () => sidecar.setPluginEnabled(p.id, true))
    }
    function applyPluginGrant(p, kind, on, action) {
        if (on) win.sourceTurningOn(p.id)
        sidecar.setPluginGrants(p.id, PG.patch(p, kind, on, action))
    }
    function enableEntry(e, on) { for (const p of e.members || [e]) win.enablePlugin(p, on) }
    function applyEntryGrant(e, kind, on, action) { for (const p of e.members || [e]) win.applyPluginGrant(p, kind, on, action) }
    property string importBrowser: "firefox"
    property string importResult: ""
    property string importError: ""
    readonly property bool importFailed: importResult === "Import failed"
    readonly property var importFail: importFailed
        ? ErrorText.cookieImport(importError, Accounts.browserLabel(importBrowser)) : null
    property bool importing: false
    property var resetFail: null
    readonly property var signInError: AccountStore.signinError
        ? ErrorText.signIn(AccountStore.signinError.code, AccountStore.signinError.browser,
                           AccountStore.signinError.detail, AccountStore.legacy) : null
    readonly property var resetError: win.resetFail
        ? ErrorText.signIn(win.resetFail.code, win.resetFail.browser, win.resetFail.detail, AccountStore.legacy) : null
    readonly property var signInAction: AccountStore.signInRows.find((r) => r.act !== "") || null
    property bool scanning: false
    property int scanDone: 0
    property int scanTotal: 0
    property string scanPass: ""
    function readScan(st) {
        win.scanning = !!st.running
        win.scanDone = st.passTotal ? (st.passDone || 0) : (st.done || 0)
        win.scanTotal = st.passTotal || st.total || 0
        win.scanPass = String(st.pass || "")
    }
    readonly property var scanPassLabels: ({ merge: "Merging", lookup: "Looking up", levels: "Loudness" })
    readonly property string scanProgress: !win.scanning ? ""
        : (win.scanPassLabels[win.scanPass] ? win.scanPassLabels[win.scanPass] + " " : "")
          + win.count(win.scanDone) + " of " + win.count(win.scanTotal)
    function scanRpc(method) {
        if (typeof sidecar !== "undefined") sidecar.rpc(method, {}, (r) => { if (r.ok && r.result) win.readScan(r.result) })
    }
    function count(n) { return Number(n).toLocaleString(Qt.locale(), "f", 0) }
    property bool retagging: false
    property int retagDone: 0
    property int retagTotal: 0
    function readRetag(st) {
        win.retagging = !!st.running
        win.retagDone = st.done || 0
        win.retagTotal = st.total || 0
    }
    function retagRpc(method, params) {
        if (typeof sidecar !== "undefined") sidecar.rpc(method, params, (r) => { if (r.ok && r.result) win.readRetag(r.result) })
    }
    function sidecarNote(method, params) {
        if (method === "plugins/approve" && win.wiz && win.wiz.step === "connect" && win.wiz.id === params.id
            && win.wizPhase === "checking") {
            Qt.openUrlExternally(params.url)
            win.wizPhase = "approving"
        } else if (method === "plugins/approve" && !win.wiz && win.pluginSettingsFor === params.id && win.pagePhase === "checking") {
            Qt.openUrlExternally(params.url)
        }
        if (method === "library/scanProgress" || method === "library/scanDone") win.readScan(params)
        if (method === "library/retagProgress") win.readRetag(params)
        if (method === "plugins/settingsChanged" && params.id === win.pluginSettingsFor) win.fetchPluginSettings()
        else if (method === "scrobble/changed") win.fetchScrobblers()
        else if (method === "sources/importState") {
            const had = win.importStates[params.sourceId]
            const st = params.held === undefined && had && had.held !== undefined ? Object.assign({}, params, { held: had.held }) : params
            win.importStates = Object.assign({}, win.importStates, { [params.sourceId]: st })
        }
        else if (method === "scrobble/progress") win.readPast(params)
        else if (method === "discord/state") win.discordRefused = String(params.refused || "")
    }
    property string discordRefused: ""
    function fetchDiscordState() {
        if (!visible || typeof sidecar.rpc !== "function") return
        sidecar.rpc("discord/state", {}, (r) => { if (r.ok && r.result) win.discordRefused = String(r.result.refused || "") })
    }
    Connections {
        target: sidecar
        function onNotified(method, params) { win.sidecarNote(method, params) }
    }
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
    function refreshProfiles() { AccountStore.refresh(false) }

    property string query: ""
    property int searchAt: 0
    function searchHas(need) {
        switch (need) {
        case "windows": return Qt.platform.os === "windows"
        case "linux": return Qt.platform.os === "linux"
        case "updatable": return win.updatable
        case "rollBack": return win.updatable && !!Updater.previousVersion
        case "preview": return typeof PreviewImport !== "undefined" && !!PreviewImport && PreviewImport.available
        case "appMenu": return typeof AppMenu !== "undefined" && AppMenu !== null && AppMenu.available
        case "likes": return Likes.signedIn
        case "legacy": return AccountStore.legacy
        case "legacyLogin": return Settings.legacyLogin === "on" || Settings.legacyLogin === "off"
        }
        return true
    }
    function searchExtra() {
        const out = []
        const put = (tab, label, group, words, go) => out.push({ tab: tab, target: "", label: label, group: group,
                                                                  options: "", words: words, via: "", need: "", go: go })
        const onSources = {}
        for (const role of ["source", "scrobbler"])
            for (const r of ST.rows(win.pluginList, win.sourceAccounts, role)) onSources[r.id] = r
        for (const p of win.pluginList || []) {
            if (p.builtin === true) continue
            const tab = onSources[p.id] ? "sources" : "plugins"
            if (tab === "plugins" && ST.pluginEntries([p]).length === 0) continue
            const group = onSources[p.id] ? (p.kind === "scrobbler" ? "Plays" : "Services") : "Plugins"
            put(tab, String(p.name), group, "plugin " + p.id + (p.kind === "scrobbler" ? " scrobble scrobbling" : ""), { plugin: p.id })
            for (const f of p.settings || [])
                if (f && f.label) put(tab, String(f.label), String(p.name), "plugin " + p.id, { plugin: p.id, field: String(f.key) })
        }
        const tb = typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        for (const o of (tb && tb.themeOptions) || [])
            out.push({ tab: "appearance", target: "obj:optionRow:" + o.id, label: String(o.name), group: "Theme", options: "",
                       words: "theme option", via: "", need: "" })
        const tints = !tb ? [] : (tb.colourPresets || []).length ? tb.tints.filter(t => t.places > 0 && !t.derived) : tb.tints
        for (const t of tints || [])
            out.push({ tab: "appearance", target: "obj:tintRow:" + t.name, label: String(t.name), group: "Theme", options: "",
                       words: "colour color tint hue", via: "", need: "" })
        const keys = "shortcut shortcuts key keys keyboard hotkey gesture"
        for (const r of win.shortcutRows || []) put("shortcuts", String(r.label), Tree.shortcutArea(r.id), keys, { shortcut: String(r.id) })
        for (const r of win.editorShortcutRows || []) put("shortcuts", String(r.label), "Editor", keys, { shortcut: String(r.id) })
        return out
    }
    readonly property var searchResults: query.length ? SI.results(query, searchExtra(), searchHas) : []
    onSearchResultsChanged: searchAt = 0
    onQueryChanged: if (setSearchInput.text !== query) setSearchInput.text = query
    function searchRow(e, target) {
        let hit = null
        const want = target.indexOf("obj:") === 0 ? { obj: target.slice(4) } : target.length ? { scope: "settings." + target } : null
        const walk = (it) => {
            if (hit || !it) return
            if (it.themeElement === "settingsRow" && it.visible
                && (want ? (want.obj ? it.objectName === want.obj : it.themeScope === want.scope)
                         : it.name === e.label && (!e.go || !e.go.shortcut || (it.row && it.row.id === e.go.shortcut))))
                hit = it
            for (const c of it.children) walk(c)
        }
        walk(col)
        return hit
    }
    function searchJump(e) {
        if (!e) return
        win.query = ""
        win.cancelSheet()
        if (e.go && e.go.plugin) {
            win.tab = e.tab
            win.openPluginSettings(e.go.plugin)
        } else {
            if (win.pluginSettingsFor.length) win.cancelPage()
            win.tab = e.tab
            win.group = e.group || ""
        }
        searchLand.entry = e
        searchLand.restart()
    }
    Timer {
        id: searchLand
        interval: 50
        property var entry: null
        property int tries: 0
        onTriggered: {
            const e = entry
            let row = e.target ? win.searchRow(e, e.target) : e.go && e.go.plugin && !e.go.field ? null : win.searchRow(e, "")
            if (!row && e.via) {
                row = win.searchRow(e, e.via)
                if (!row && win.group !== "") { win.group = ""; restart(); return }
            }
            if (!row && e.go && e.go.plugin && e.go.field && ++tries < 20) { restart(); return }
            tries = 0
            if (!row) { settingsFlick.contentY = 0; return }
            const y = row.mapToItem(settingsFlick.contentItem, 0, 0).y
            const room = settingsFlick.height
            if (y < settingsFlick.contentY || y + row.height > settingsFlick.contentY + room)
                settingsFlick.contentY = Math.max(0, Math.min(y - room / 3, settingsFlick.contentHeight - room))
            win.flashRow(row)
        }
    }
    property var flashedRow: null
    Timer { id: flashOff; interval: 1500; onTriggered: win.flashRow(null) }
    function flashRow(it) {
        if (win.flashedRow) win.flashedRow.flashed = false
        win.flashedRow = it
        if (it) { it.flashed = true; flashOff.restart() }
    }
    Shortcut { sequences: [StandardKey.Find]; onActivated: { setSearchInput.forceActiveFocus(); setSearchInput.selectAll() } }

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
        scanRpc("library/scanState")
        retagRpc("library/retagState", {})
        applyGlass()
        visible = true
        requestActivate()
    }
    function setShortcut(action, seq) {
        const m = SC.rebind(Settings.uiGet("shortcuts", null) || {}, shortcuts, action, seq)
        shortcuts = SC.merged(m)
        Settings.uiSet("shortcuts", m)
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
    function slotNote(slot) {
        const dep = win.presetGen, dep2 = ThemeBackend.settings
        return ThemeBackend.hasLayoutOverride(slot) ? "  ·  Custom" : ""
    }
    property int presetGen: 0
    readonly property var barKinds: {
        const dep = win.presetGen
        return ThemeBackend.presets("layout").map(p => ({ value: p.id, label: p.name }))
    }
    Connections { target: ThemeBackend; function onThemesChanged() { win.presetGen++ } }
    property int uiGen: 0
    readonly property bool memoryCustom: (uiGen, String(Settings.uiGet("memory", "smooth")) === "custom")
    readonly property string heldWhere: (uiGen, String(lever("heldSongs")))
    function lever(key) { return GridUi.leverAt("custom", key) }
    function pickMemory(v) {
        if (v !== "custom") { Settings.uiSet("memory", v); return }
        const was = String(Settings.uiGet("memory", "smooth"))
        const from = GridUi.memoryLevels[was] ? was : "smooth"
        const seed = { memory: "custom" }
        for (const k in GridUi.memoryLevels.smooth)
            if (Settings.uiGet(k, undefined) === undefined) seed[k] = GridUi.leverAt(from, k)
        Settings.uiSetMany(seed)
    }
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
    function setTabGap(name, v) {
        const n = Math.max(0, Math.min(16, Math.round(Number(v) || 0)))
        ThemeBackend.setThemeSetting(name === "pageTabs" ? "pageTabGap" : "tabGap", n)
    }
    function setInset(name, side, v) {
        const all = Object.assign({}, Theme.insetMap), cur = {}
        for (const s of Theme.insetSides) cur[s] = Theme.insetOf(name, s)
        cur[side] = Math.max(-64, Math.min(64, Math.round(Number(v) || 0)))
        all[name] = cur
        ThemeBackend.setThemeSetting("insets", all)
    }
    property string insetMode: "normal"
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
    readonly property string peqImport: "/import"
    readonly property string peqEdit: "/edit"
    readonly property string peqDelete: "/delete"
    property string peqError: ""
    function importParametric(path) {
        const r = Player.importParametric(path)
        if (!r || !r.preset) { peqError = (r && r.error) || "Could not import " + String(path).split("/").pop() + "."; return }
        peqError = ""
        addPeqPreset(r.preset)
    }
    function addPeqPreset(preset) {
        const stored = Settings.uiGet("peqPresets", [])
        const list = Array.isArray(stored) ? stored.slice() : []
        const taken = (n) => list.some((p) => p && p.name === n)
        let name = preset.name
        for (let i = 2; taken(name); ++i) name = preset.name + " " + i
        list.push(Object.assign({}, preset, { name: name }))
        Settings.uiSetMany({ peqPresets: list, peq: name })
        return name
    }
    function deletePeqPreset(name) {
        const stored = Settings.uiGet("peqPresets", [])
        const list = (Array.isArray(stored) ? stored : []).filter((p) => !p || p.name !== name)
        const peq = Settings.uiGet("peq", "")
        Settings.uiSetMany(peq === name ? { peqPresets: list, peq: "" } : { peqPresets: list })
    }
    function editHeadphone(value) {
        const preset = Player.autoEqPreset(value)
        if (!preset || !preset.name) return
        peqError = ""
        parametricEditRequested(addPeqPreset(preset))
    }
    function startSave() { AppearanceDraft.saveAs(winChoice, null) }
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
        { key: "inputDisabled", label: "Text input disabled" },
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
        { key: "checkBoxDisabled", label: "Checkbox disabled" },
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
        { key: "menuSkeleton", label: "Menu skeleton" },
        { key: "scrim", label: "Scrim" },
    ]
    readonly property var ownRows: {
        const seen = {}
        for (const r of surfaceRows) seen[r.key] = 1
        for (const r of accentRows) seen[r.key] = 1
        for (const r of bandRoles) seen[r.k] = 1
        for (const r of Theme.inkRoles) seen[r] = 1
        const out = []
        for (const k of Object.keys(ThemeBackend.palette || {}))
            if (seen[k] === undefined && !/Ink$/.test(k) && k.charAt(0) !== "~") out.push({ key: k, label: k })
        return out.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    }
    readonly property var opacityModes: [ { value: "opaque", label: "Opaque" },
                                          { value: "master", label: "Master" },
                                          { value: "custom", label: "Custom" } ]
    readonly property bool seeThrough: {
        const a = ThemeBackend.authoredSettings, o = a.opacity
        if (o && typeof o === "object") for (const k in o) if (Number(o[k]) < 1) return true
        return a.blur === true
    }
    function ts(key, fallback) {
        const v = ThemeBackend.authoredSettings[key]
        return v !== undefined ? v : fallback
    }
    readonly property var blendableKeys: Theme.surfaceRoles.concat(Theme.inkRoles)
    function setRoleOpacity(role, v) {
        const o = {}
        const cur = ThemeBackend.authoredSetting("opacity") || ({})
        for (const k in cur) o[k] = cur[k]
        o[role] = v
        ThemeBackend.setThemeSetting("opacity", o)
    }

    function bgCfg() { return ts("background", { type: "none" }) || { type: "none" } }
    function setBg(patch) {
        const c = bgCfg(); const next = {}
        for (const k in c) next[k] = c[k]
        for (const k in patch) next[k] = patch[k]
        ThemeBackend.setThemeSetting("background", next)
        Theme.bgLive = null
    }
    function previewBg(patch) { Theme.bgLive = patch }

    Surface {
        anchors.fill: parent
        role: "window"
        radius: Theme.windowRadius
        topLeftRadius: win.topCornerRadius; topRightRadius: win.topCornerRadius
        bottomLeftRadius: Theme.windowRadiusBottom; bottomRightRadius: Theme.windowRadiusBottom
    }
    Surface {
        readonly property string themeScope: "settings.page"
        readonly property string themeLabel: "Page"
        anchors.fill: parent
        anchors.topMargin: navBar.y
        anchors.leftMargin: win.shaped && Theme.windowShape === null ? 0 : win.frL
        anchors.rightMargin: win.shaped && Theme.windowShape === null ? 0 : win.frR
        anchors.bottomMargin: win.shaped && Theme.windowShape === null ? 0 : win.frB
        role: "page"
        topLeftRadius: 0; topRightRadius: 0
        bottomLeftRadius: Math.max(0, Theme.windowRadiusBottom - Math.max(win.frL, win.frB))
        bottomRightRadius: Math.max(0, Theme.windowRadiusBottom - Math.max(win.frR, win.frB))
        visible: Theme.hasPage
    }
    Loader {
        id: shapeLoader
        parent: win.contentItem
        anchors.fill: parent
        z: 10000000
        active: typeof WindowCtl !== "undefined"
        source: "WindowMask.qml"
        onLoaded: {
            item.shapeApplied.connect(win.readCuts)
            item.spec = Qt.binding(() => Theme.panelShapeFor(win.topCornerRadius, Theme.windowRadiusBottom))
            item.active = Qt.binding(() => item.spec !== null && win.visibility !== Window.Maximized
                                           && win.visibility !== Window.FullScreen)
        }
    }
    WindowBorder {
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
    TitleOutline {
        anchors.fill: parent
        z: 1000
        visible: Theme.headerGrid && !win.frameOff && titleBar.visible
        frL: win.frL; frT: win.frT; frR: win.frR
        bandH: Theme.titleBarH; ruleH: Theme.gridRule
    }
    ResizeEdges {
        window: win
        grip: Math.max(6, win.frL)
        onStarting: win.sizeChosen = true
    }

    Surface {
        readonly property string themeScope: "settings.band"
        readonly property string themeLabel: "Title band"
        x: titleBar.x; y: titleBar.y
        width: titleBar.width
        height: titleBar.height
        visible: win.headShared
        role: "title"
        topLeftRadius: win.topCornerRadius; topRightRadius: win.topCornerRadius
    }
    Surface {
        id: titleBar
        readonly property string themeScope: "settings.titleBar"
        readonly property bool titleBand: true
        readonly property string themeLabel: "Title bar"
        x: Theme.borderTitle ? 0 : win.frL
        y: Theme.borderTitle ? 0 : win.frTop
        width: parent.width - (Theme.borderTitle ? 0 : win.frL + win.frR)
        height: Theme.windowTitleH
        role: win.headShared ? "" : "title"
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
            leftMargin: (Theme.textAxis > 0 ? Theme.textAxis - inkLead : Theme.inset("title", "left")) + win.cutTitleL - (Theme.borderTitle ? 0 : win.frL)
            room: (win.narrow ? setSearch.x - Theme.gap(8) : setClose.x) - leftMargin
            ruleBelow: true
            text: "Settings"
        }
        InputField {
            id: setSearch
            readonly property string themeScope: "settings.searchField"
            readonly property string themeLabel: "Settings search"
            searchBox: true
            textInput: setSearchInput
            parent: win.narrow ? titleBar : navSearchSlot
            width: win.narrow ? Math.min(Theme.sp(200), titleBar.width * 0.4) : navSearchSlot.width
            height: win.narrow ? Math.min(Theme.ctl(24), titleBar.height - 4) : Theme.ctl(26)
            x: win.narrow ? setClose.x - Theme.gap(8) - width : 0
            y: win.narrow ? setClose.y + (setClose.height - height) / 2 : 0
            radius: Theme.radii.medium
            Icon { id: setSearchGlyph; x: Theme.gap(7); anchors.verticalCenter: parent.verticalCenter
                   name: "search"; size: Theme.glyph(12); ink: "textFaint" }
            TextInput {
                id: setSearchInput
                objectName: "settingsSearch"
                anchors.fill: parent
                anchors.leftMargin: Theme.gap(24); anchors.rightMargin: Theme.gap(6)
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text
                clip: true
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                onTextEdited: win.query = text
                Keys.onPressed: (e) => {
                    const n = win.searchResults.length
                    if (e.key === Qt.Key_Escape && win.query.length) { e.accepted = true; win.query = "" }
                    else if (e.key === Qt.Key_Down && n) { e.accepted = true; win.searchAt = Math.min(n - 1, win.searchAt + 1) }
                    else if (e.key === Qt.Key_Up && n) { e.accepted = true; win.searchAt = Math.max(0, win.searchAt - 1) }
                    else if ((e.key === Qt.Key_Return || e.key === Qt.Key_Enter) && n) {
                        e.accepted = true; win.searchJump(win.searchResults[win.searchAt]); setSearchInput.focus = false
                    }
                }
            }
            InkText { x: Theme.gap(24); anchors.verticalCenter: parent.verticalCenter; visible: setSearchInput.text.length === 0
                      text: "Search"; ink: "textFaint"
                      font { pixelSize: Theme.fs(12); family: Theme.fontFamily
                             capitalization: Theme.stepSet("placeholder") ? Theme.step("placeholder@12").caps : Theme.labelCaps
                             weight: Theme.stepSet("placeholder") ? Theme.fw(Font.Normal, "placeholder@12") : Font.Normal
                             letterSpacing: Theme.stepSet("placeholder") ? Theme.stepTracking("placeholder@12", Theme.fs(12)) : 0 } }
        }
        CloseKey {
            id: setClose
            themeScope: "settings.close"
            anchors.rightMargin: (Theme.headerGrid ? 0 : Theme.inset("title", "right")) + win.cutTitleR - (Theme.borderTitle ? 0 : win.frR)
            onClicked: win.visible = false
        }
    }

    readonly property bool grid: Theme.headerGrid
    readonly property real rule: Theme.gridRule
    PageTitleBox {
        id: setTitle
        readonly property string themeScope: "settings.pageTitle"
        readonly property string themeLabel: "Page title"
        visible: Theme.pageTitle
        anchors.top: titleBar.bottom
        anchors.topMargin: win.titleGap - (win.grid ? win.rule : 0)
        x: win.shaped ? win.cutBodyL : win.frL
        width: parent.width - x - (win.shaped ? win.cutBodyR : win.frR)
        height: visible ? implicitHeight : 0
        text: qsTr("Settings")
    }
    property string group: ""
    onGroupChanged: settingsFlick.contentY = 0
    readonly property real navPadL: Theme.inset("settingsTree", "left")
    readonly property real navPadR: Theme.inset("settingsTree", "right")
    readonly property real navEdge: win.grid ? win.rule : 1
    readonly property real navCut: win.shaped ? win.cutBodyL : 0
    readonly property real navWidth: Math.min(Theme.sp(280), Math.ceil(navMeasure.widest) + navCut + navPadL + navPadR + navEdge)
    readonly property real navTextX: Theme.tabPadOf("left", 10) + Theme.ctl(22) + Theme.gap(10)
    readonly property real navChildL: Theme.inset("settingsTreeChild", "left")
    readonly property real navChildR: Theme.inset("settingsTreeChild", "right")
    readonly property real navChildText: navTextX + Theme.inset("settingsTreeChildText", "left")
    readonly property bool narrow: width < navWidth + Theme.sp(400)
    readonly property var navPlugins: ST.pluginEntries(win.pluginList).map((p) => ({ id: p.id, name: p.name }))
    readonly property var navRows: Tree.rows(win.query.length ? "" : win.tab, win.navPlugins)
    function navCurrent(r) {
        if (win.query.length || r.section !== win.tab) return false
        if (r.kind === "plugin") return win.pluginSettingsFor === r.plugin
        if (r.kind === "group") return win.group === r.group && win.pluginSettingsFor.length === 0
        return win.group === "" && (win.pluginSettingsFor.length === 0 || win.tab === "sources")
    }
    function openEntry(r) {
        win.query = ""
        if (r.kind === "plugin") { win.tab = "plugins"; win.openPluginSettings(r.plugin); return }
        if (win.pluginSettingsFor.length) win.cancelPage()
        win.tab = r.section
        win.group = r.group
    }
    readonly property string paneTitle: {
        const s = Tree.label(win.tab)
        if (win.pluginSettingsFor.length) {
            const p = (win.pluginList || []).find((x) => x.id === win.pluginSettingsFor)
            return s + (p ? " · " + p.name : "")
        }
        return win.group.length ? s + " · " + win.group : s
    }
    function navMenuRows() {
        const out = []
        for (const s of Tree.SECTIONS) {
            if (s.groups.length) out.push({ label: s.label, heading: true, rule: out.length > 0 })
            else out.push({ label: s.label, rule: out.length > 0, check: win.tab === s.key && win.pluginSettingsFor.length === 0,
                            act: () => win.openEntry({ kind: "section", section: s.key, group: "" }) })
            const kids = s.key === "plugins" ? win.navPlugins : s.groups
            for (const k of kids)
                out.push(s.key === "plugins"
                    ? { label: k.name, check: win.pluginSettingsFor === k.id, act: () => win.openEntry({ kind: "plugin", section: "plugins", plugin: k.id }) }
                    : { label: k, check: win.tab === s.key && win.group === k, act: () => win.openEntry({ kind: "group", section: s.key, group: k }) })
        }
        return out
    }
    Item {
        id: navMeasure
        visible: false
        readonly property real widest: {
            let w = 0
            for (const c of navMeasureCol.children) if (c.need !== undefined) w = Math.max(w, c.need)
            return w
        }
        Column {
            id: navMeasureCol
            Repeater {
                model: Tree.SECTIONS.reduce((a, s) => a.concat([{ l: s.label, kid: false }], s.groups.map((g) => ({ l: g, kid: true }))), [])
                InkText {
                    required property var modelData
                    text: modelData.l
                    readonly property real need: implicitWidth + Theme.tabPadOf("right", 10) + Theme.gap(4)
                        + (modelData.kid ? Math.max(win.navChildText, win.navChildL + Theme.tabPadOf("left", 10)) + win.navChildR
                                         : win.navTextX + Theme.ctl(18))
                    readonly property int size: modelData.kid ? 12 : 13
                    step: Theme.typeOn ? "label@" + size : ""
                    font { pixelSize: Theme.fs(size, "label"); family: Theme.fontFamily
                           weight: Theme.fw(Theme.tabActiveWeight, "label@" + size) }
                }
            }
        }
    }

    component NavEntry: Surface {
        id: ne
        required property var modelData
        required property int index
        readonly property bool section: modelData.kind === "section"
        readonly property bool current: win.navCurrent(modelData)
        readonly property bool hover: neMa.containsMouse
        readonly property bool pressed: neMa.pressed
        readonly property string style: Theme.pageTabs
        readonly property bool line: style === "underline"
        readonly property bool pill: style === "pill"
        readonly property bool segment: style === "segment"
        readonly property bool button: style === "button"
        readonly property bool bracket: style === "bracket"
        readonly property string themeElement: "settingsTree"
        objectName: "nav:" + modelData.section + (modelData.group ? ":" + modelData.group : "") + (modelData.plugin ? ":" + modelData.plugin : "")
        readonly property string themeScope: modelData.kind === "plugin" ? ""
            : "settings.tab." + modelData.section + (modelData.group ? "." + modelData.group.toLowerCase().replace(/[^a-z0-9]+(.)/g, (m, c) => c.toUpperCase()) : "")
        readonly property string themeLabel: modelData.kind === "plugin" ? ""
            : section ? modelData.label + " section" : Tree.label(modelData.section) + " · " + modelData.label
        readonly property bool child: !section
        x: child ? win.navChildL : 0
        width: (parent ? parent.width : 0) - x - (child ? win.navChildR : 0)
        height: (button ? Theme.btnH : Theme.tabHeight)
                - (child ? Theme.inset("settingsTreeChild", "top") + Theme.inset("settingsTreeChild", "bottom") : 0)
        radius: line ? 0 : (pill ? Theme.pill(height / 2) : (Theme.radii.tab < 0 ? height / 2 : Theme.radii.tab))
        role: (line || bracket) ? (hover && !current ? "hover" : "")
            : segment ? (current ? "segmentActive" : hover ? "hover" : "")
            : button ? Theme.faceOf("tab", hover, pressed, current, false, current && navKeys.activeFocus)
            : current ? (hover ? "selectedHover" : "selected")
            : hover ? (pressed ? "hoverPress" : "hover")
            : (pill ? "button" : "")
        readonly property bool ringed: !(line || segment || bracket)
        borderWidth: ringed && (button || Theme.stateEdges) ? (button && Theme.headerGrid ? Theme.gridRule : 1) : 0
        borderRole: button ? (hover && !current ? "borderStrong" : "border")
            : ringed && Theme.stateEdges ? Theme.stateEdgeOf(role, ne) : ""
        FaceFade on color {}
        readonly property string words: current ? (segment ? "textOnAccent" : line || bracket ? "text" : button ? "textOnActive" : "textOnSelected")
                                        : bracket ? "link" : pill ? "textOnButton" : Theme.btnInk(hover ? "textSoft" : "textDim", button)
        Surface {
            visible: ne.line && ne.current
            x: 0; y: Theme.tabLineInset
            width: Theme.tabLineHeight; height: parent.height - 2 * Theme.tabLineInset
            radius: Theme.tabLineRadius
            role: "tabLine"
        }
        readonly property real padL: Theme.tabPadOf("left", 10)
        readonly property real glyphW: Theme.ctl(22)
        Icon {
            id: neGlyph
            visible: ne.section
            x: ne.padL + (ne.glyphW - width) / 2
            anchors.verticalCenter: parent.verticalCenter
            anchors.verticalCenterOffset: ne.button ? Theme.pressShift(ne.pressed) : 0
            name: ne.modelData.glyph || ""
            size: Theme.glyph(15)
            ink: ne.words
        }
        InkText {
            id: neWords
            x: ne.child ? Math.max(ne.padL, win.navChildText - ne.x) : win.navTextX
            width: (neCaret.visible ? neCaret.x - Theme.gap(4) : ne.width - Theme.tabPadOf("right", 10)) - x
            anchors.verticalCenter: parent.verticalCenter
            anchors.verticalCenterOffset: Theme.inkShift(this) + (ne.button ? Theme.pressShift(ne.pressed) : 0)
            elide: Text.ElideRight
            text: ne.bracket && ne.current ? "[" + ne.modelData.label + "]" : ne.modelData.label
            ink: ne.words
            step: Theme.typeOn ? "label@" + (ne.section ? 13 : 12) : ""
            font { pixelSize: Theme.fs(ne.section ? 13 : 12, "label"); family: Theme.fontFamily
                   weight: Theme.fw(ne.current ? Theme.tabActiveWeight : Theme.weightBase, "label@" + (ne.section ? 13 : 12)) }
        }
        Icon {
            id: neCaret
            objectName: "navCaret"
            visible: ne.section && ne.modelData.parent
            x: ne.width - Theme.tabPadOf("right", 10) - Theme.ctl(14)
            width: Theme.ctl(14)
            anchors.verticalCenter: parent.verticalCenter
            name: ne.modelData.open ? "down" : "right"
            size: Theme.glyph(10)
            ink: ne.current ? ne.words : "textFaint"
        }
        MouseArea { id: neMa; anchors.fill: parent; hoverEnabled: true; onClicked: win.openEntry(ne.modelData) }
    }

    Surface {
        id: navBar
        objectName: "settingsTree"
        readonly property string themeScope: "settings.tabs"
        readonly property string themeLabel: "Settings sections"
        readonly property string themeElement: "settingsTree"
        anchors.top: setTitle.visible ? setTitle.bottom : titleBar.bottom
        anchors.topMargin: setTitle.visible ? 0 : win.titleGap - (win.grid ? win.rule : 0)
        anchors.bottom: parent.bottom
        anchors.bottomMargin: win.shaped ? 0 : win.frB
        x: win.shaped ? 0 : win.frL
        width: win.narrow ? 0 : win.navWidth
        visible: !win.narrow
        role: win.headShared ? "" : "panel"
        docked: true
        bottomLeftRadius: Math.max(0, Theme.windowRadiusBottom - Math.max(win.frL, win.frB))
        Rectangle { visible: win.grid; width: parent.width; height: win.rule; color: Theme.roleColour(Theme.scoped("border", navBar)) }
        Rectangle { visible: win.grid; x: parent.width - win.rule; width: win.rule; height: parent.height
                    color: Theme.roleColour(Theme.scoped("border", navBar)) }
        Rule { role: "divider"; visible: !win.grid; anchors.right: parent.right; width: 1; height: parent.height }
        Item {
            id: navSearchSlot
            x: win.navCut + win.navPadL
            y: (win.grid ? win.rule : 0) + Theme.inset("settingsTree", "top")
            width: navBar.width - win.navCut - win.navPadL - win.navPadR - win.navEdge
            height: Theme.ctl(26)
        }
        Flickable {
            id: navFlick
            anchors.fill: parent
            anchors.topMargin: navSearchSlot.y + navSearchSlot.height + Theme.gap(8)
            anchors.bottomMargin: Theme.inset("settingsTree", "bottom")
            anchors.rightMargin: win.navEdge
            contentHeight: navCol.height
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            WheelScroll { target: navFlick }
            Column {
                id: navCol
                x: win.navCut + win.navPadL
                width: navFlick.width - win.navCut - win.navPadL - win.navPadR
                spacing: win.grid && Theme.tabSeparator === "none" ? -win.rule : Theme.stripGap(Theme.gap(Theme.pageTabGap), "tabFace")
                FocusScope {
                    id: navKeys
                    objectName: "settingsTreeKeys"
                    width: parent.width
                    height: navList.height
                    activeFocusOnTab: true
                    Keys.onPressed: (e) => {
                        if (e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
                        const rows = win.navRows
                        let at = rows.findIndex((r) => win.navCurrent(r))
                        if (e.key === Qt.Key_Down || e.key === Qt.Key_Up) {
                            e.accepted = true
                            const to = rows[at + (e.key === Qt.Key_Down ? 1 : -1)]
                            if (to) win.openEntry(to)
                        }
                    }
                    Column {
                        id: navList
                        width: parent.width
                        spacing: navCol.spacing
                        Repeater {
                            readonly property bool themeInstances: true
                            model: win.navRows.filter((r) => r.kind === "section")
                            Column {
                                id: navSection
                                required property var modelData
                                required property int index
                                width: navList.width
                                spacing: navCol.spacing
                                NavEntry { modelData: navSection.modelData; index: navSection.index }
                                Item {
                                    objectName: "navChildren"
                                    readonly property string themeScope: "settings.treeChildren"
                                    readonly property string themeLabel: "Group entries"
                                    readonly property string themeElement: "settingsTree"
                                    width: parent.width
                                    height: navKids.height
                                    visible: navSection.modelData.open && navKidsRep.count > 0
                                    Column {
                                        id: navKids
                                        width: parent.width
                                        spacing: navCol.spacing
                                        Repeater {
                                            id: navKidsRep
                                            readonly property bool themeInstances: true
                                            model: win.navRows.filter((r) => r.kind !== "section" && r.section === navSection.modelData.section)
                                            NavEntry { }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Item {
        id: paneHead
        objectName: "paneHead"
        anchors.top: navBar.top
        anchors.topMargin: navBar.anchors.topMargin
        anchors.left: win.narrow ? parent.left : navBar.right
        anchors.leftMargin: win.narrow ? (win.shaped ? 0 : win.frL) : 0
        anchors.right: parent.right
        anchors.rightMargin: win.shaped ? 0 : win.frR
        height: win.query.length ? 0 : Theme.sectionH(44)
        visible: height > 0
        clip: true
        InkText {
            objectName: "paneTitle"
            readonly property string themeScope: "settings.paneTitle"
            readonly property string themeLabel: "Pane title"
            visible: !win.narrow
            x: Theme.inset("settings", "left") + Theme.markerColumn
            width: parent.width - x - Theme.inset("settings", "right")
            anchors.verticalCenter: parent.verticalCenter
            anchors.verticalCenterOffset: Theme.inkShift(this)
            elide: Text.ElideRight
            text: win.paneTitle
            ink: "text"
            step: Theme.typeOn ? "heading@16" : ""
            font { pixelSize: Theme.fs(16, "heading"); weight: Theme.fw(Theme.weightBold, "heading@16"); family: Theme.fontFamily }
        }
        SelectHead {
            id: navMenu
            objectName: "settingsTreeMenu"
            readonly property string themeScope: "settings.treeMenu"
            readonly property string themeLabel: "Sections menu"
            visible: win.narrow
            x: Theme.inset("settings", "left")
            anchors.verticalCenter: parent.verticalCenter
            label: win.paneTitle
            menu: winMenu
            onClicked: {
                const p = navMenu.mapToItem(null, 0, navMenu.height + 2)
                winMenu.openAt(win, p.x, p.y, win.navMenuRows(), navMenu)
            }
        }
        Rectangle { visible: win.grid; anchors.bottom: parent.bottom; width: parent.width; height: win.rule
                    color: Theme.roleColour(Theme.scoped("border", paneHead)) }
        Rule { role: "divider"; visible: !win.grid; anchors.bottom: parent.bottom; width: parent.width; height: 1 }
    }

    Flickable {
        objectName: "settingsFlick"
        id: settingsFlick
        QQC.ScrollBar.vertical: settingsBar
        anchors.top: paneHead.bottom
        anchors.left: paneHead.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: 0
        anchors.rightMargin: win.shaped ? 0 : win.frR
        anchors.bottomMargin: win.shaped ? 0 : win.frB
        anchors.topMargin: win.grid ? 0 : Theme.gap(4)
        contentHeight: col.implicitHeight + (win.grid ? 0 : 8)
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        WheelScroll { target: settingsFlick }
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
            x: win.shaped ? win.cutBodyL : 0
            width: settingsFlick.width - Theme.scrollGutter - (win.shaped ? win.cutBodyL + win.cutBodyR : 0)

            component SRow: Surface {
                id: sRow
                property string name
                property string themeKey: ""
                readonly property string themeScope: themeKey.length ? "settings." + themeKey : ""
                readonly property string themeElement: "settingsRow"
                property string themeLabel: name
                property bool flashed: false
                property string desc
                property var warnings: []
                property bool descRoom: false
                property string error
                property string note
                property string noteInk: "textFaint"
                property real reserve: 176
                property real slotWidth: Theme.sp(150)
                readonly property real nameWidth: Math.ceil(nameText.implicitWidth)
                readonly property real controlRoom: width - Theme.inset("settings", "left") - Theme.inset("settings", "right") - Theme.markerColumn - nameWidth - Theme.gap(16)
                readonly property real boxRoom: Math.max(Theme.sp(160), Math.min(Theme.sp(360), controlRoom))
                default property alias control: slot.data
                property alias under: underCol.data
                width: col.width
                height: head.height + (errRow.visible ? Theme.gap(6) + errRow.height : 0)
                        + (noteRow.visible ? Theme.gap(6) + noteRow.height : 0)
                        + (underCol.height > 0 ? Theme.gap(6) + underCol.height : 0)
                        + Theme.inset("settings", "top") + Theme.inset("settings", "bottom")
                role: ""
                Item {
                    id: head
                    y: Theme.inset("settings", "top")
                    width: parent.width
                    height: Math.max(nameCol.implicitHeight, slot.childrenRect.height,
                                     sRow.descRoom ? nameText.implicitHeight + nameCol.spacing + descText.implicitHeight : 0)
                    HoverMark { on: srHover.hovered || sRow.flashed; anchors.leftMargin: Theme.inset("settings", "left") }
                }
                Surface {
                    id: srFace
                    objectName: "settingsRowFace"
                    anchors.fill: parent
                    anchors.leftMargin: Theme.inset("settingsHover", "left"); anchors.rightMargin: Theme.inset("settingsHover", "right")
                    anchors.topMargin: Theme.inset("settingsHover", "top"); anchors.bottomMargin: Theme.inset("settingsHover", "bottom")
                    radius: (anchors.leftMargin + anchors.topMargin + anchors.rightMargin + anchors.bottomMargin) > 0
                            ? (Theme.radii.settingsRow < 0 ? height / 2 : Theme.radii.settingsRow) : 0
                    role: srHover.hovered || sRow.flashed ? "hover" : Theme.settingsRowFace ? "settingsRow" : ""
                    borderRole: Theme.settingsRowEdge && !win.grid ? Theme.edgeKey("settingsRow", srFace) : ""
                    borderWidth: borderRole.length > 0 ? 1 : 0
                }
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
                HoverHandler { id: srHover }
                Column {
                    id: nameCol
                    anchors.verticalCenter: head.verticalCenter
                    anchors.verticalCenterOffset: descText.visible ? 0 : Theme.inkShift(nameText)
                    anchors.left: parent.left; anchors.leftMargin: Theme.inset("settings", "left") + Theme.markerColumn
                    width: parent.width - anchors.leftMargin - parent.reserve
                    spacing: Theme.gap(2)
                    InkText { id: nameText; width: parent.width
                           elide: Text.ElideRight
                           text: parent.parent.name; ink: "text"
                           step: Theme.typeOn ? "settingsLabel@13" : ""; font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "settingsLabel@13") } }
                    InkText { id: descText; width: parent.width; text: parent.parent.desc; ink: "textFaint"
                           visible: text.length > 0
                           wrapMode: Text.Wrap
                           font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                    Repeater {
                        model: sRow.warnings
                        Item {
                            id: warnRow
                            required property string modelData
                            objectName: "rowWarning"
                            width: nameCol.width
                            height: warnLine.height
                            TextMetrics { id: warnCap; font: warnLine.font; text: "H" }
                            Icon { id: warnGlyph; name: "alert"; size: Theme.glyph(11); ink: "textFaint"
                                   y: warnLine.baselineOffset - warnCap.tightBoundingRect.height / 2 - height / 2 }
                            InkText { id: warnLine
                                   x: warnGlyph.width + Theme.gap(5)
                                   width: parent.width - x
                                   text: warnRow.modelData; ink: "textFaint"
                                   wrapMode: Text.Wrap
                                   font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                        }
                    }
                }
                Item {
                    id: slot
                    anchors.right: parent.right
                    anchors.rightMargin: Theme.inset("settings", "right")
                    anchors.verticalCenter: head.verticalCenter
                    width: sRow.slotWidth; height: Theme.sp(24)
                }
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
                Item {
                    id: noteRow
                    visible: sRow.note.length > 0
                    x: nameCol.x
                    anchors.top: errRow.visible ? errRow.bottom : head.bottom; anchors.topMargin: Theme.gap(6)
                    width: parent.width - x - Theme.inset("settings", "right")
                    height: noteLine.height
                    InkText { id: noteLine; objectName: "rowNote"
                           width: parent.width
                           text: sRow.note; ink: sRow.noteInk
                           wrapMode: Text.Wrap
                           font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                }
                Column {
                    id: underCol
                    y: (noteRow.visible ? noteRow.y + noteRow.height
                        : errRow.visible ? errRow.y + errRow.height : head.y + head.height) + Theme.gap(6)
                    width: parent.width
                    spacing: Theme.gap(6)
                }
            }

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
            component ListChipsRow: SRow {
                id: chipRow
                property string list
                themeKey: list
                readonly property var choices: SM.listChoices(list, SL.runningSources(win.pluginList),
                                                              (win.uiGen, Settings.merge) !== "off",
                                                              (win.uiGen, Settings.homeSource))
                readonly property var stored: (win.uiGen, Settings.sourcesFor(list))
                readonly property var on: SM.listOn(stored, choices)
                readonly property var chipIds: SM.listChips(stored, choices)
                readonly property real air: Theme.inset("settings", "right") + Theme.gap(10)
                reserve: listChips.width + air
                OrderChips {
                    id: listChips
                    objectName: "sources:" + chipRow.list
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    maxWidth: chipRow.width - Theme.inset("settings", "left") - Theme.markerColumn
                              - chipRow.nameWidth - chipRow.air
                    ids: chipRow.chipIds
                    names: chipRow.chipIds.map((id) => chipRow.choices.find((c) => c.id === id).name)
                    ticks: chipRow.chipIds.map((id) => chipRow.on.indexOf(id) >= 0)
                    onMoved: (from, to) => Settings.setSourcesFor(chipRow.list,
                        SM.listMoved(chipRow.stored, chipRow.choices, from, to))
                    onToggled: (i) => {
                        const list = SM.listToggled(chipRow.stored, chipRow.choices, chipRow.chipIds[i])
                        if (list) Settings.setSourcesFor(chipRow.list, list)
                    }
                }
            }
            component ModeRow: SRow {
                id: modeRow
                property string key
                themeKey: key
                SSelect { objectName: modeRow.key
                          value: (win.uiGen, Settings[modeRow.key])
                          options: [ { value: "follow", label: "Follow source" },
                                     { value: "order", label: "In order" },
                                     { value: "unified", label: "Unified" } ]
                          onPicked: (v) => Settings[modeRow.key] = v }
            }
            component SToggle: MToggle {
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
            }

            component SSlider: MSlider {
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                holdFlick: settingsFlick
            }

            component SSelect: SelectHead {
                id: ss
                property var options: []
                property string value
                property string note: ""
                signal picked(string v)
                signal opening()
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                function labelFor(v) {
                    for (const o of options) if (o.value === v) return o.label
                    return v
                }
                function rows() { return ss.options.map(o => ({ label: o.label, check: Theme.listMenus && o.value === ss.value,
                                                                act: () => ss.picked(o.value) })) }
                label: labelFor(value) + note
                menu: winMenu
                onClicked: {
                    ss.opening()
                    const p = ss.mapToItem(null, 0, ss.height + 2)
                    winMenu.openAt(win, p.x, p.y, ss.rows(), ss)
                }
                onOptionsChanged: if (winMenu.visible && winMenu.owner === ss) winMenu.actions = ss.rows()
            }

            component ScrobblerRows: Column {
                id: scrobbler
                required property var modelData
                readonly property var sending: modelData.sending
                width: col.width
                SRow {
                    themeKey: "scrobble:" + scrobbler.modelData.source
                    name: "Send plays to " + scrobbler.modelData.name
                    error: scrobbler.modelData.signedOut ? ErrorText.scrobbler(scrobbler.modelData.name).text : ""
                    reserve: Math.max(176, scrobbleCtl.width + Theme.gap(16))
                    Row {
                        id: scrobbleCtl
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(10)
                        SBtn { objectName: "scrobbleSetUp:" + scrobbler.modelData.source
                               anchors.verticalCenter: parent.verticalCenter
                               visible: scrobbler.modelData.signedOut === true
                               label: "Set up"
                               onClicked: { win.tab = "sources"; win.openSourcePage(scrobbler.modelData.source) } }
                        MToggle { objectName: "scrobble:" + scrobbler.modelData.source
                                  anchors.verticalCenter: parent.verticalCenter
                                  checked: scrobbler.modelData.on
                                  onToggled: (v) => win.setScrobbler(scrobbler.modelData.source, v) }
                    }
                }
                SRow {
                    themeKey: "likes:" + scrobbler.modelData.source
                    name: "Send likes to " + scrobbler.modelData.name
                    visible: scrobbler.modelData.likes !== undefined
                    SToggle { objectName: "likes:" + scrobbler.modelData.source
                              checked: scrobbler.modelData.likes === true
                              onToggled: (v) => win.setScrobblerLikes(scrobbler.modelData.source, v) }
                }
                SRow {
                    themeKey: "sendPast:" + scrobbler.modelData.source
                    name: "Send past plays"
                    visible: scrobbler.modelData.on && (scrobbler.modelData.missed > 0 || !!scrobbler.sending)
                    descRoom: true
                    desc: scrobbler.sending ? win.count(scrobbler.sending.done) + " of " + win.count(scrobbler.sending.total)
                                            : win.count(scrobbler.modelData.missed)
                    reserve: pastBtns.width + Theme.gap(16)
                    Row {
                        id: pastBtns
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(10)
                        SBtn { id: pastBtn
                               objectName: "sendPast:" + scrobbler.modelData.source
                               visible: win.pastOffered(scrobbler.modelData).length > 0
                               label: "Send"
                               onClicked: win.askPast(scrobbler.modelData, pastBtn) }
                        SBtn { objectName: "stopPast:" + scrobbler.modelData.source
                               visible: !!scrobbler.sending
                               label: "Stop"
                               onClicked: win.stopPast(scrobbler.modelData.source) }
                    }
                }
            }

            component SValue: InkText {
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                ink: "text"
                font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily }
            }

            component SGroup: Column {
                id: sGroup
                property string key
                property bool heading: true
                width: col.width
                visible: win.group === "" || win.group === key
                SHeading { title: sGroup.key; visible: sGroup.heading && win.group === "" }
            }
            component SHeading: Item {
                property string title
                property string themeKey: title.toLowerCase().replace(/[^a-z0-9]+(.)/g, (m, c) => c.toUpperCase()) + "Heading"
                readonly property string themeScope: "settings." + themeKey
                readonly property string themeLabel: title + " heading"
                width: col.width
                height: Theme.sectionH(34)
                InkText {
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.verticalCenterOffset: Theme.inkShift(this)
                    x: Theme.inset("settings", "left") + Theme.markerColumn
                    text: parent.title
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(10); weight: Theme.weightBold
                           family: Theme.fontFamily; letterSpacing: 0.5 }
                }
            }

            component SectionHead: Item {
                property string title
                property string kind
                property bool presets: true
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
                    value: {
                        const d1 = ThemeBackend.settings, d2 = ThemeBackend.palette
                        const d3 = ThemeBackend.themes, d4 = ThemeBackend.layoutsGen
                        if (!win.sectionDirty(parent.kind)) return "Theme"
                        return ThemeBackend.matchingPreset(parent.kind) || "Custom"
                    }
                    options: {
                        const dep = ThemeBackend.themes
                        return [{ value: "Theme", label: "Theme" }].concat(
                            ThemeBackend.presets(parent.kind).map(p => ({ value: p.id, label: p.name })))
                    }
                    onPicked: (v) => v === "Theme" ? win.resetSection(parent.kind) : ThemeBackend.applyPreset(parent.kind, v)
                }
            }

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
                    SelectHead {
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
                            acts.push({ label: "None",
                                        act: () => win.clearGestures(srow.actionId) })
                            if (CMD.hasGestureDefault(srow.actionId))
                                acts.push({ label: "Default",
                                            act: () => win.defaultGestures(srow.actionId) })
                            const p = gMa.mapToItem(null, 0, gMa.height + 2)
                            winMenu.openAt(win, p.x, p.y, acts, gMa)
                        }
                    }
                    Rectangle {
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

            component SBtn: PushButton {}

            component StepTrail: Item {
                id: trailBox
                property var steps: []
                property string current
                signal picked(string step)
                readonly property var labels: steps.map((t) => t.label)
                visible: steps.length > 1
                x: Theme.inset("settings", "left") + Theme.markerColumn
                width: parent ? parent.width - x - Theme.inset("settings", "right") : 0
                height: visible ? trailRow.height + Theme.gap(8) : 0
                Row {
                    id: trailRow
                    spacing: Theme.gap(6)
                    Repeater {
                        model: trailBox.steps
                        Row {
                            required property var modelData
                            required property int index
                            spacing: Theme.gap(6)
                            InkText { visible: index > 0; text: Theme.mark("forward"); ink: "textFaint"
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            InkText { id: trailLabel
                                      objectName: "npTrail_" + modelData.step
                                      readonly property bool here: modelData.step === trailBox.current
                                      readonly property bool open: modelData.open !== false && !here
                                      text: modelData.label
                                      ink: here || (open && (trailMa.containsMouse || activeFocus)) ? "text" : open ? "textDim" : "textFaint"
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily
                                             weight: here ? Font.DemiBold : Font.Normal
                                             underline: open && activeFocus }
                                      activeFocusOnTab: open
                                      Keys.onReturnPressed: if (open) trailBox.picked(modelData.step)
                                      Keys.onEnterPressed: if (open) trailBox.picked(modelData.step)
                                      Keys.onSpacePressed: if (open) trailBox.picked(modelData.step)
                                      MouseArea { id: trailMa; anchors.fill: parent; hoverEnabled: true; enabled: trailLabel.open
                                                  cursorShape: Qt.PointingHandCursor; onClicked: trailBox.picked(modelData.step) } }
                        }
                    }
                }
            }

            component SArea: Surface {
                id: sa
                property alias text: saEdit.text
                property string placeholder
                readonly property alias textInput: saEdit
                signal edited(string v)
                anchors.right: parent.right
                width: Theme.sp(360)
                height: Math.max(Theme.sp(24) * 2, saEdit.contentHeight + Theme.gap(8)) + Theme.inset("input", "top") + Theme.inset("input", "bottom")
                radius: Theme.radii.medium
                role: "button"
                borderWidth: 1
                borderRole: saEdit.activeFocus ? "borderStrong" : "border"
                TextEdit {
                    id: saEdit
                    anchors.fill: parent
                    anchors.leftMargin: Theme.inset("input", "left"); anchors.rightMargin: Theme.inset("input", "right")
                    anchors.topMargin: Theme.inset("input", "top") + Theme.gap(4); anchors.bottomMargin: Theme.inset("input", "bottom")
                    wrapMode: TextEdit.WrapAnywhere
                    color: enabled ? Theme.text : Theme.textFaint
                    activeFocusOnTab: true
                    clip: true
                    font { pixelSize: Theme.fs(11); family: "monospace" }
                    onTextChanged: if (activeFocus) sa.edited(saEdit.text)
                }
                Binding { target: saEdit; property: "selectionColor"; when: Theme.p.selection !== undefined; value: Theme.roleColour("selection") }
                Binding { target: saEdit; property: "selectedTextColor"; when: Theme.p.textOnSelection !== undefined; value: Theme.roleColour("textOnSelection") }
                InkText {
                    x: Theme.inset("input", "left"); y: saEdit.y
                    visible: !saEdit.text.length && !saEdit.activeFocus
                    width: parent.width - x - Theme.inset("input", "right")
                    elide: Text.ElideRight
                    text: sa.placeholder
                    ink: "textFaint"
                    font { pixelSize: Theme.fs(11, "placeholder"); family: Theme.fontFamily }
                }
            }

            component NpFound: SRow {
                id: npFound
                property string step
                property var found: []
                property string address
                readonly property var options: NP.foundChoices(found)
                name: "Found on server"
                reserve: Math.min(foundPick.implicitWidth, Theme.sp(300)) + Theme.gap(16)
                slotWidth: Math.min(foundPick.implicitWidth, Theme.sp(300))
                SSelect { id: foundPick; objectName: npFound.objectName + "_pick"; width: Math.min(implicitWidth, Theme.sp(300))
                          options: npFound.options; value: NP.foundValue(npFound.found, npFound.address)
                          onPicked: (v) => { if (v) { win.np = NP.apiPicked(win.np, npFound.step, v); win.npError = ""; win.npKick(npFound.step) } } }
            }
            component NpTimeout: SRow {
                id: npTimeout
                property string step
                objectName: "npTimeout_" + step
                name: "Timeout"
                error: win.npProblems["timeout:" + step] || ""
                reserve: Theme.sp(70) + Theme.gap(16)
                SInput { objectName: "npTimeoutBox_" + npTimeout.step; width: Theme.sp(70)
                         text: win.np ? NP.timeoutText(win.np, npTimeout.step) : ""
                         trail: Theme.sp(14)
                         onCommitted: (v) => { win.np = NP.typedTimeout(win.np, npTimeout.step, v); win.npError = "" }
                         onEntered: win.npNext()
                         InkText { anchors.right: parent.right; anchors.rightMargin: Theme.inset("input", "right")
                                   anchors.verticalCenter: parent.verticalCenter
                                   text: "s"; ink: "textFaint"; font { pixelSize: Theme.fs(11); family: Theme.fontFamily } } }
            }
            component NpRequest: Column {
                id: npReq
                property string at
                property string step
                property bool answer: true
                property bool greyed: false
                property bool more: false
                property var found: []
                property alias moreRows: moreExtra.data
                property bool timed: false
                readonly property var req: win.np ? NP.requestAt(win.np, at) : null
                width: parent ? parent.width : 0
                opacity: greyed ? 0.45 : 1
                enabled: !greyed
                NpFound { objectName: "npFound_" + npReq.at; visible: npReq.found.length > 0; found: npReq.found
                          address: NP.addressText(npReq.req); step: npReq.step }
                SRow {
                    id: npAddrRow
                    name: "Address"
                    error: win.npErr("url:" + npReq.at, npReq.req ? npReq.req.url : "") || win.npErrFirst("query:" + npReq.at + ":")
                    reserve: boxRoom + Theme.gap(16)
                    SInput { id: addrBox; objectName: "npUrl_" + npReq.at; width: npAddrRow.boxRoom; text: NP.addressText(npReq.req)
                             placeholder: "Address"
                             onEdited: (v) => win.npAddress(npReq.at, npReq.step, v, v.length - NP.addressText(npReq.req).length > 1)
                             onCommitted: (v) => { if (v !== NP.addressText(npReq.req) || v.length) win.npAddress(npReq.at, npReq.step, v, true) }
                             onEntered: win.npNext() }
                }
                SRow {
                    visible: npReq.answer
                    name: "Answer"
                    SSelect { objectName: "npAnswer_" + npReq.at; options: NP.ANSWERS; value: npReq.req ? npReq.req.answer || "json" : "json"
                              onPicked: (v) => { win.npSet(npReq.at, { answer: v }); win.npKick(npReq.step) } }
                }
                SRow {
                    id: moreRow
                    objectName: "npMore_" + npReq.at
                    name: "More\u2026"
                    Icon { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           name: "chevron"; size: Theme.glyph(12); ink: "textDim"
                           textAs: Theme.mark(npReq.more ? "open" : "closed")
                           rotation: npReq.more && !Theme.glyphIsText("chevron") ? 90 : 0 }
                    MouseArea { parent: moreRow; anchors.fill: parent; onClicked: npReq.more = !npReq.more }
                }
                SRow {
                    visible: npReq.more
                    name: "Method"
                    SSelect { objectName: "npMethod_" + npReq.at; options: NP.METHODS; value: npReq.req ? npReq.req.method : "GET"
                              onPicked: (v) => { win.npSet(npReq.at, { method: v }); win.npKick(npReq.step) } }
                }
                SRow {
                    id: npHeadRow
                    visible: npReq.more
                    name: "Headers"
                    error: win.npErrFirst("header:" + npReq.at + ":")
                    reserve: boxRoom + Theme.gap(16)
                    SArea { objectName: "npHeaders_" + npReq.at; anchors.verticalCenter: parent.verticalCenter; width: npHeadRow.boxRoom
                            text: NP.headersText(npReq.req); placeholder: "Name: value"
                            onEdited: (v) => { win.np = NP.typedHeaders(win.np, npReq.at, v); win.npError = ""; win.npKick(npReq.step) } }
                }
                SRow {
                    id: npBodyRow
                    visible: npReq.more && !!npReq.req && npReq.req.method !== "GET"
                    name: "Body"
                    error: win.npErr("body:" + npReq.at, npReq.req ? npReq.req.body : "")
                    reserve: boxRoom + Theme.gap(16)
                    SArea { objectName: "npBody_" + npReq.at; anchors.verticalCenter: parent.verticalCenter; width: npBodyRow.boxRoom
                            text: npReq.req ? npReq.req.body : ""; placeholder: "JSON"
                            onEdited: (v) => { win.npSet(npReq.at, { body: v }); win.npKick(npReq.step) } }
                }
                Column { id: moreExtra; width: parent.width; visible: npReq.more }
                NpTimeout { visible: npReq.more && npReq.timed; step: npReq.step }
            }

            component NpListStep: Column {
                id: npList
                property string step
                readonly property var d: win.np
                readonly property var list: NP.LISTS[step]
                readonly property var draft: d && list ? d[list.key] : null
                readonly property bool shared: !!d && step === "suggest" && NP.sharesFields(d)
                readonly property var rows: d && list ? NP.listOf(d, list.key).rows : null
                readonly property bool code: !!d && !NP.byRequest(d, list.role)
                readonly property var r: win.npTry[step] ? win.npTry[step].r : null
                width: parent ? parent.width : 0
                visible: !!d && d.step === step
                SRow {
                    name: npList.step === "search" ? "Search" : "Suggestions"
                    SSelect { objectName: "npMode_" + npList.step; options: NP.MODES; value: npList.code ? "code" : "request"
                              onPicked: (v) => win.npSet("code", { [npList.list.role]: v }) }
                }
                NpRequest { at: npList.list.key + ".request"; step: npList.step; greyed: npList.code; timed: true
                            found: npList.step === "search" && win.npProbe ? NP.foundOnServer(win.npProbe.r, "search") : [] }
                SRow {
                    visible: npList.step === "search"
                    name: "Test query"
                    enabled: !npList.code
                    SInput { objectName: "npTestQuery"; width: Theme.sp(220); text: npList.d ? npList.d.search.testQuery : ""
                             onEdited: (v) => { win.npSet("search", { testQuery: v }); win.npKick("search") }
                             onEntered: if (String(win.np.search.testQuery || "").trim()) win.npRun("search") }
                }
                SRow {
                    visible: npList.step === "suggest"
                    name: "Test ID"
                    enabled: !npList.code
                    SInput { objectName: "npTestSuggest"; width: Theme.sp(260)
                             text: npList.d ? npList.d.related.testId || NP.tryAsk(npList.d, "suggest", win.npTry.search && win.npTry.search.r ? win.npTry.search.r.rows : []).song.copy.id : ""
                             onEdited: (v) => { win.npSet("related", { testId: v }); win.npKick("suggest") }
                             onEntered: win.npRun("suggest") }
                }
                NpTryRow { step: npList.step; enabled: !npList.code }
                NpTree { step: npList.step }
                SRow {
                    id: ownRow
                    objectName: "npOwnFields"
                    visible: !npList.code && npList.step === "suggest" && !!npList.d && NP.byRequest(npList.d, "catalogue")
                    name: "Different fields here"
                    Icon { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           name: "chevron"; size: Theme.glyph(12); ink: "textDim"
                           textAs: Theme.mark(npList.shared ? "closed" : "open")
                           rotation: !npList.shared && !Theme.glyphIsText("chevron") ? 90 : 0 }
                    MouseArea { parent: ownRow; anchors.fill: parent
                                onClicked: { win.np = NP.ownFields(win.np, npList.shared); win.npError = "" } }
                }
                Repeater {
                    model: npList.code ? [] : NP.ROW_FIELDS
                    NpField {
                        required property var modelData
                        visible: modelData[0] === "each" || !npList.shared
                        name: modelData[1]
                        step: npList.step; field: modelData[0]; at: npList.list.key + ".rows"
                        path: npList.rows ? npList.rows[modelData[0]] : ""
                        choices: npList.r && npList.r.tree && npList.rows && (npList.r.kind || "json") === "json"
                                 ? NP.fieldChoices(npList.r.tree, npList.rows.each, modelData[0], path) : null
                        readonly property bool rowsRead: modelData[0] !== "each" && !!npList.r && !!npList.r.tree && !!npList.rows && !!path
                        readonly property var read: !rowsRead ? "" : NP.firstValue(npList.r.tree, npList.rows.each, path, npList.r.kind || "json")
                        shows: read === null ? "" : String(read)
                        missing: read === null && !!npList.r && !!npList.r.rows && npList.r.rows.length > 0
                        empty: rowsRead && NP.readsNull(npList.r.tree, npList.rows.each, path, npList.r.kind || "json")
                    }
                }
                SRow {
                    visible: !npList.code && !npList.shared
                    name: "Length unit"
                    SSelect { options: NP.UNITS; value: npList.draft ? npList.draft.unit : "s"; onPicked: (v) => win.npSet(npList.list.key, { unit: v }) }
                }
                SRow {
                    visible: !npList.code
                    name: "Pages"
                    SSelect { objectName: "npPages_" + npList.step; options: NP.PAGES; value: npList.draft ? npList.draft.pages : "none"
                              onPicked: (v) => win.npSet(npList.list.key, { pages: v, pagesPicked: true }) }
                }
                NpField {
                    visible: !npList.code && !!npList.draft && (npList.draft.pages === "cursor" || npList.draft.pages === "link")
                    name: "Next"
                    step: npList.step; field: "next"; at: npList.list.key
                    path: npList.draft ? npList.draft.next || "" : ""
                    choices: npList.r && npList.r.tree && (npList.r.kind || "json") === "json" ? NP.treePaths(npList.r.tree) : null
                    readonly property var read: !npList.r || !npList.r.tree || !path ? "" : NP.readTree(npList.r.tree, path)
                    shows: read === null ? "" : String(read)
                    missing: read === null && !!npList.r && !!npList.r.tree
                }
                Repeater {
                    model: npList.r && npList.r.shown ? npList.r.shown : []
                    SRow {
                        required property var modelData
                        objectName: "npShown"
                        name: String(modelData.row.title || "")
                        desc: [modelData.row.channel || (modelData.row.artists || []).join(", "), modelData.row.album || "",
                               modelData.row.duration ? NP.clock(modelData.row.duration) : ""].filter((x) => x).join(" · ")
                        warnings: modelData.dropped
                        Item { }
                    }
                }
            }

            component NpTryRow: SRow {
                id: npTryRow
                property string step
                property string label: "Try"
                property bool send: false
                readonly property var t: win.npTry[step] || null
                readonly property var answer: t ? t.r : null
                objectName: "npTry_" + step
                name: t && t.busy ? "Trying…" : win.npStatus(answer)
                readonly property string late: answer && win.np ? NP.limitError(win.np, step, answer) : ""
                readonly property int raiseMs: late ? NP.raiseTo(answer) : 0
                error: answer && answer.host ? answer.host + " is not in Hosts."
                       : late ? late
                       : answer && answer.error && answer.error !== "Try first."
                       ? answer.error + (step !== "check" || answer.signIn ? "" : NP.checkFix(answer) === "signin" ? " Check the sign-in." : " Check the address.") : ""
                reserve: tryCtl.width + Theme.gap(16)
                Row {
                    id: tryCtl
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(8)
                    SBtn { objectName: "npAddHost_" + npTryRow.step; visible: !!npTryRow.answer && !!npTryRow.answer.host
                           label: "Add host"; onClicked: win.npAddHost(npTryRow.step, npTryRow.answer.host) }
                    SBtn { objectName: "npAddSite_" + npTryRow.step
                           readonly property string site: npTryRow.answer && npTryRow.answer.host && win.np ? NP.siteWildcard(win.np.hosts, npTryRow.answer.host) : ""
                           visible: site.length > 0
                           label: "Add " + site; onClicked: win.npAddHost(npTryRow.step, site) }
                    SBtn { objectName: "npSignIn_" + npTryRow.step; visible: !!npTryRow.answer && !!npTryRow.answer.signIn && NP.pageOf(npTryRow.step) !== "connect"
                           label: "Sign-in"; onClicked: { win.npEdit({ step: "connect" }); settingsFlick.contentY = 0 } }
                    SBtn { objectName: "npUseKind_" + npTryRow.step; visible: !!npTryRow.answer && !!npTryRow.answer.answerIs
                           label: npTryRow.answer && npTryRow.answer.answerIs ? "Use " + NP.kindLabel(npTryRow.answer.answerIs) : ""
                           onClicked: win.npUseKind(npTryRow.step, npTryRow.answer.answerIs) }
                    SBtn { objectName: "npRaise_" + npTryRow.step; visible: npTryRow.raiseMs > 0
                           label: "Raise to " + Math.round(npTryRow.raiseMs / 1000) + " s"
                           onClicked: win.npRaise(npTryRow.step, npTryRow.raiseMs) }
                    SBtn { objectName: "npPlay"
                           visible: npTryRow.step === "stream" && (win.npPlaying || !!npTryRow.answer && !!npTryRow.answer.stream && !npTryRow.answer.error)
                           label: win.npPlaying ? "Stop" : "Play"; onClicked: win.npPlaying ? win.npStop() : win.npPlay() }
                    SBtn { objectName: "npSend"; visible: npTryRow.send && !!npTryRow.answer && !!npTryRow.answer.prepared
                           label: "Send"; danger: true; onClicked: win.npSend() }
                    SBtn { objectName: "npTryBtn_" + npTryRow.step; label: npTryRow.label; accent: !npTryRow.answer
                           enabled: !(npTryRow.t && npTryRow.t.busy); onClicked: win.npRun(npTryRow.step) }
                }
            }

            component NpTree: ListView {
                id: npTree
                property string step
                readonly property var r: win.npTry[step] ? win.npTry[step].r : null
                readonly property string kind: r && r.kind ? r.kind : "json"
                readonly property real rowH: Theme.sp(24)
                objectName: "npTree_" + step
                visible: !!r && !!r.tree
                width: parent ? parent.width : 0
                height: visible ? Math.min(count, 18) * rowH : 0
                clip: true
                reuseItems: true
                boundsBehavior: Flickable.StopAtBounds
                model: r && r.tree ? NP.flatten(r.tree, win.npOpen[step] || {}) : []
                delegate: Item {
                    id: node
                    required property var modelData
                    required property int index
                    width: npTree.width
                    height: npTree.rowH
                    ListView.onReused: opacity = 1
                    readonly property real lead: Theme.inset("settings", "left") + Theme.markerColumn + modelData.depth * Theme.sp(16)
                    Icon {
                        id: fold
                        visible: node.modelData.canOpen
                        x: node.lead
                        anchors.verticalCenter: parent.verticalCenter
                        name: "chevron"; size: Theme.glyph(12); ink: "textDim"
                        textAs: Theme.mark(node.modelData.open ? "open" : "closed")
                        rotation: node.modelData.open && !Theme.glyphIsText("chevron") ? 90 : 0
                    }
                    MouseArea {
                        x: node.lead - Theme.gap(4); width: Theme.sp(20) + keyText.width; height: parent.height
                        enabled: node.modelData.canOpen
                        onClicked: win.npOpen = Object.assign({}, win.npOpen, { [npTree.step]: NP.toggled(win.npOpen[npTree.step] || {}, node.modelData) })
                    }
                    InkText {
                        id: keyText
                        x: node.lead + Theme.sp(18)
                        anchors.verticalCenter: parent.verticalCenter
                        width: Math.min(implicitWidth, Theme.sp(180))
                        elide: Text.ElideRight
                        text: node.modelData.key + (node.modelData.type === "list" ? "  " + node.modelData.value : "")
                        ink: node.modelData.type === "more" ? "textFaint" : "textDim"
                        font { pixelSize: Theme.fs(12); family: "monospace" }
                    }
                    Surface {
                        id: valueFace
                        x: keyText.x + keyText.width + Theme.gap(10)
                        anchors.verticalCenter: parent.verticalCenter
                        width: Math.min(valueText.implicitWidth + Theme.gap(10), npTree.width - x - Theme.inset("settings", "right"))
                        height: npTree.rowH - Theme.gap(4)
                        radius: Theme.radii.small
                        role: valueMa.containsMouse && valueMa.enabled ? "hover" : ""
                        visible: node.modelData.type !== "list"
                        InkText {
                            id: valueText
                            anchors.verticalCenter: parent.verticalCenter
                            x: Theme.gap(5)
                            width: parent.width - Theme.gap(10)
                            elide: Text.ElideRight
                            text: node.modelData.type === "string" ? "\"" + node.modelData.value + "\"" : node.modelData.value
                            ink: node.modelData.type === "more" ? "textFaint" : "text"
                            font { pixelSize: Theme.fs(12); family: "monospace" }
                        }
                        MouseArea {
                            id: valueMa
                            anchors.fill: parent
                            hoverEnabled: true
                            enabled: NP.fieldsFor(npTree.step, node.modelData, npTree.kind, win.np).length > 0
                            onClicked: win.npFieldMenu(npTree.step, node.modelData, npTree.kind, valueFace)
                        }
                    }
                    MouseArea {
                        visible: node.modelData.type === "list" || node.modelData.type === "object"
                        x: keyText.x + keyText.width + Theme.gap(4); width: Theme.sp(60); height: parent.height
                        enabled: NP.fieldsFor(npTree.step, node.modelData, npTree.kind, win.np).length > 0
                        onClicked: win.npFieldMenu(npTree.step, node.modelData, npTree.kind, keyText)
                    }
                }
            }

            component NpField: SRow {
                id: npField
                property string step
                property string field
                property string path
                property string at
                property string shows: ""
                property bool missing: false
                property bool empty: false
                property real showsWidth: Theme.sp(170)
                property real boxWidth: Theme.sp(240)
                property var choices: null
                readonly property var offered: (choices || []).filter((o) => o.value !== "")
                property bool typed: false
                onPathChanged: if (!fieldBox.textInput.activeFocus) typed = false
                function write(v) { if (npField.at === "np") win.npEdit({ [npField.field]: v }); else win.npSet(npField.at, { [npField.field]: v }) }
                function offer() {
                    const t = npField.typed ? fieldBox.text.trim().toLowerCase() : ""
                    let rows = t ? npField.offered.filter((o) => o.value.toLowerCase().indexOf(t) >= 0 && o.value.toLowerCase() !== t) : npField.offered
                    if (!rows.length) rows = npField.offered
                    if (!rows.length) return
                    const p = fieldBox.mapToItem(null, 0, fieldBox.height + 2)
                    winMenu.openAt(win, p.x, p.y, rows.map((o) => ({ label: o.label, check: o.value === npField.path,
                        act: () => { npField.typed = false; win.npChoose(npField.step, npField.at, npField.field, o.value) } })), fieldBox)
                }
                objectName: "npField_" + step + "_" + field
                error: win.npErr(at === "search.rows" || at === "related.rows" ? "rows." + field : field, path)
                       || (missing ? "Not in the answer." : empty ? "Empty in the answer; pick another field." : "")
                reserve: fieldCtl.width + Theme.gap(16)
                slotWidth: fieldCtl.width
                readonly property real boxShown: Math.max(Theme.sp(120), Math.min(boxWidth, controlRoom))
                Row {
                    id: fieldCtl
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(10)
                    InkText { anchors.verticalCenter: parent.verticalCenter; elide: Text.ElideRight
                              width: Math.max(0, Math.min(npField.showsWidth, npField.controlRoom - npField.boxShown - parent.spacing))
                              visible: width > 0
                              horizontalAlignment: Text.AlignRight
                              text: npField.shows; ink: "textDim"
                              font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
                    SInput { id: fieldBox; objectName: "npPath_" + npField.step + "_" + npField.field
                             anchors.right: undefined; width: npField.boxShown; text: npField.path
                             trail: npField.offered.length ? Theme.sp(18) : 0
                             onEdited: (v) => { npField.typed = true; npField.write(v) }
                             onCommitted: (v) => { if (npField.typed && npField.choices) win.npChoose(npField.step, npField.at, npField.field, v) }
                             onEntered: win.npNext()
                             Keys.onDownPressed: npField.offer()
                             Item {
                                 objectName: "npOffer_" + npField.step + "_" + npField.field
                                 visible: npField.offered.length > 0
                                 anchors.right: parent.right; anchors.rightMargin: Theme.inset("input", "right")
                                 width: Theme.sp(18); height: parent.height
                                 Caret { anchors.centerIn: parent; ink: "textDim"; fontSize: 10 }
                                 MouseArea { anchors.fill: parent; onClicked: npField.offer() }
                             } }
                }
            }

            component SGear: IconButton {
                signal clicked()
                anchors.verticalCenter: parent.verticalCenter
                push: true
                name: "settings"
                ink: "text"
                hovered: gearMa.containsMouse
                pressed: gearMa.pressed && gearMa.containsMouse
                focused: activeFocus
                activeFocusOnTab: true
                Keys.onSpacePressed: clicked()
                Keys.onReturnPressed: clicked()
                Keys.onEnterPressed: clicked()
                MouseArea { id: gearMa; anchors.fill: parent; hoverEnabled: true; onClicked: parent.clicked() }
            }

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
                                tintPickerWin.open(seed, ({ at: parent, commit: (c) => swList.append(c),
                                    preview: (c) => swList.previewed(String(c) === seed ? swList.csv
                                                                     : swList.parts.concat([String(c)]).join(",")) }))
                            }
                        }
                    }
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
                property alias echoMode: siField.echoMode
                property string placeholder
                property bool held: false
                property real trail: 0
                signal committed(string v)
                signal edited(string v)
                signal entered(string v)
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                width: Theme.sp(150); height: Theme.sp(24) + Theme.inset("input", "top") + Theme.inset("input", "bottom")
                radius: Theme.radii.medium
                TextInput {
                    id: siField
                    anchors.fill: parent
                    anchors.leftMargin: Theme.inset("input", "left")
                    anchors.rightMargin: Theme.inset("input", "right") + parent.trail
                    verticalAlignment: TextInput.AlignVCenter
                    color: enabled ? Theme.text : Theme.textFaint
                    clip: true
                    font { pixelSize: Theme.fs(11); family: "monospace" }
                    readonly property string value: echoMode === TextInput.Password ? text : text.trim()
                    onEditingFinished: parent.committed(value)
                    onTextEdited: parent.edited(text)
                    onAccepted: parent.entered(value)
                }
                InkText {
                    anchors.verticalCenter: parent.verticalCenter
                    x: Theme.inset("input", "left")
                    visible: !parent.held && !siField.text.length && !siField.activeFocus
                    width: parent.width - x - Theme.inset("input", "right")
                    elide: Text.ElideRight
                    text: parent.placeholder
                    ink: "textFaint"
                    step: Theme.typeOn ? "placeholder@11" : ""
                    font { pixelSize: Theme.fs(11, "placeholder"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "placeholder@11") }
                }
                Text {
                    objectName: "heldMask"
                    anchors.verticalCenter: parent.verticalCenter
                    x: Theme.inset("input", "left")
                    visible: parent.held && !siField.text.length && !siField.activeFocus
                    text: siField.passwordCharacter.repeat(8)
                    color: siField.color
                    font: siField.font
                }
            }

            component CheckLine: Item {
                id: cl
                property int depth: 0
                property string title
                property string tick: "off"
                readonly property alias box: clBox
                property string boxName: ""
                property bool boxEnabled: true
                property bool boxTab: true
                property bool folds: false
                property bool open: false
                signal fold()
                signal toggle()
                signal up()
                signal down()
                signal focused()
                width: col.width
                height: Theme.sp(30)
                readonly property real foldX: Theme.inset("settings", "left") + Theme.markerColumn + depth * Theme.sp(22)
                readonly property real lead: foldX + Theme.sp(20)
                Icon {
                    id: clFold
                    visible: cl.folds
                    x: cl.foldX
                    anchors.verticalCenter: parent.verticalCenter
                    name: "chevron"; size: Theme.glyph(12); ink: cl.enabled ? "textDim" : "textFaint"
                    textAs: Theme.mark(cl.open ? "open" : "closed")
                    rotation: cl.open && !Theme.glyphIsText("chevron") ? 90 : 0
                }
                MouseArea {
                    anchors { left: parent.left; top: parent.top; bottom: parent.bottom; right: clBox.left }
                    enabled: cl.folds
                    onClicked: cl.fold()
                }
                MToggle {
                    id: clBox
                    objectName: cl.boxName
                    forceBox: true
                    enabled: cl.boxEnabled
                    activeFocusOnTab: cl.boxTab
                    x: cl.lead
                    anchors.verticalCenter: parent.verticalCenter
                    checked: cl.tick === "on"
                    mixed: cl.tick === "part"
                    onToggled: cl.toggle()
                    Keys.onRightPressed: (e) => { e.accepted = cl.folds; if (e.accepted && !cl.open) cl.fold() }
                    Keys.onLeftPressed: (e) => { e.accepted = cl.folds; if (e.accepted && cl.open) cl.fold() }
                    Keys.onUpPressed: cl.up()
                    Keys.onDownPressed: cl.down()
                    onActiveFocusChanged: if (activeFocus) cl.focused()
                }
                InkText {
                    anchors.verticalCenter: parent.verticalCenter
                    x: clBox.x + clBox.width + Theme.gap(8)
                    width: parent.width - x - Theme.inset("settings", "right")
                    elide: Text.ElideRight
                    text: cl.title
                    ink: cl.enabled ? "text" : "textFaint"
                    font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily }
                    MouseArea { anchors.fill: parent; enabled: cl.boxEnabled; onClicked: cl.toggle() }
                }
            }

            component SkeletonLine: Item {
                property int depth: 0
                property real titleWidth: Theme.sp(140)
                width: col.width
                height: Theme.sp(30)
                Skeleton {
                    id: slBox
                    x: Theme.inset("settings", "left") + Theme.markerColumn + parent.depth * Theme.sp(22) + Theme.sp(20)
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.ctl(Theme.toggleHeight); height: width
                    radius: Theme.squared ? 0 : 2
                }
                Skeleton {
                    x: slBox.x + slBox.width + Theme.gap(8)
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(parent.titleWidth, parent.width - x - Theme.inset("settings", "right"))
                    height: Math.round(Theme.fs(13, "settingsLabel") * 0.8)
                    radius: Theme.squared ? 0 : 3
                }
            }

            component SkeletonRow: SRow {
                id: skRow
                property real nameBar: Theme.sp(120)
                property real descBar: Theme.sp(180)
                property real controlWidth: 0
                property real controlHeight: Theme.btnH
                name: ""
                descRoom: descBar > 0
                reserve: controlWidth + Theme.gap(16)
                Item {
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    width: skRow.width - Theme.inset("settings", "left") - Theme.markerColumn - Theme.inset("settings", "right")
                    height: skNames.height
                    Column {
                        id: skNames
                        spacing: Theme.gap(2)
                        width: parent.width - skRow.reserve
                        Item {
                            width: parent.width; height: skName.implicitHeight
                            InkText { id: skName; visible: false; text: "H"
                                      font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily } }
                            Skeleton { anchors.verticalCenter: parent.verticalCenter
                                       width: Math.min(skRow.nameBar, parent.width); height: Math.round(skName.font.pixelSize * 0.8)
                                       radius: Theme.squared ? 0 : 3 }
                        }
                        Item {
                            visible: skRow.descBar > 0
                            width: parent.width; height: skDesc.implicitHeight
                            InkText { id: skDesc; visible: false; text: "H"
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                            Skeleton { anchors.verticalCenter: parent.verticalCenter
                                       width: Math.min(skRow.descBar, parent.width); height: Math.round(skDesc.font.pixelSize * 0.8)
                                       radius: Theme.squared ? 0 : 3 }
                        }
                    }
                    Skeleton {
                        visible: skRow.controlWidth > 0
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        width: skRow.controlWidth; height: skRow.controlHeight
                        radius: Theme.radii.small
                    }
                }
            }

            component LibrariesPick: Column {
                id: libs
                property string sourceId: ""
                property bool wanted: false
                property var picked: null
                signal pickedLibraries(var p)
                property var all: []
                property string loadedFor: ""
                property bool pending: false
                readonly property int lastCount: (win.pageShapes[sourceId] || {}).libraries ?? 0
                width: col.width
                visible: wanted && (pending ? lastCount > 1 : all.length > 1)
                function load() {
                    if (!wanted || !sourceId || typeof sidecar === "undefined" || !sidecar || loadedFor === sourceId) return
                    loadedFor = sourceId
                    pending = true
                    const id = sourceId
                    sidecar.rpc("sources/libraries", { sourceId: id }, (r) => {
                        if (libs.sourceId !== id) return
                        libs.pending = false
                        const res = r.ok ? r.result : null
                        if (res && res.ok) { libs.all = res.libraries || []; win.noteShape(id, "libraries", libs.all.length) }
                        else libs.loadedFor = ""
                    })
                }
                onWantedChanged: load()
                onSourceIdChanged: { all = []; loadedFor = ""; pending = false; load() }
                Component.onCompleted: load()
                SRow {
                    objectName: "librariesRow"
                    name: "Libraries"
                }
                Repeater {
                    model: libs.pending ? Math.min(12, libs.lastCount) : 0
                    SkeletonLine { required property int index; titleWidth: Theme.sp([110, 80][index % 2]) }
                }
                Repeater {
                    model: LP.libraryRows(libs.all, libs.picked)
                    CheckLine {
                        id: libRow
                        required property var modelData
                        title: modelData.title
                        tick: modelData.checked ? "on" : "off"
                        boxName: "libraryOn_" + modelData.id
                        boxEnabled: !modelData.last
                        onToggle: libs.pickedLibraries(LP.toggleLibrary(libs.all, libs.picked, modelData.id))
                    }
                }
            }

            component LibraryPick: Column {
                id: pick
                property string sourceId: ""
                property var chosen: null
                property var libraries: null
                property bool whole: false
                signal picked(var c)
                property var artists: []
                property var albumsOf: ({})
                property var songsOf: ({})
                property var open: ({})
                property string query: ""
                property string error: ""
                property bool loading: false
                property string loadedFor: ""
                property int ticket: 0
                property string sourceName: ""
                property bool quiet: false
                width: col.width
                function pages(args, key, t, done) {
                    const got = []
                    const step = (c, n) => sidecar.rpc("sources/browse",
                                                       Object.assign({ sourceId: pick.sourceId, libraries: pick.libraries }, args,
                                                                     c ? { continuation: c } : {}), (r) => {
                        if (t !== pick.ticket) return
                        const res = r.ok ? r.result : { ok: false, error: String(r.error || "") }
                        if (!res || !res.ok) { done(got, String(res && res.error || "")); return }
                        for (const x of res[key] || []) got.push(x)
                        if (res.continuation && n < 50) step(res.continuation, n + 1); else done(got, "")
                    })
                    step("", 0)
                }
                function load() {
                    const key = sourceId + "\n" + JSON.stringify(libraries)
                    if (!visible || !sourceId || typeof sidecar === "undefined" || !sidecar || loadedFor === key) return
                    loadedFor = key
                    artists = []; albumsOf = ({}); songsOf = ({}); open = ({}); error = ""; loading = true
                    const t = ++ticket
                    pages({}, "artists", t, (rows, err) => {
                        pick.loading = false
                        pick.artists = rows
                        pick.error = err
                        if (err) pick.loadedFor = ""
                        else win.noteShape(pick.sourceId, "artists", rows.length)
                    })
                }
                function expand(kind, id) {
                    const k = kind + ":" + id
                    const o = Object.assign({}, open)
                    if (o[k]) delete o[k]; else o[k] = true
                    open = o
                    const artist = kind === "artist"
                    const have = artist ? albumsOf : songsOf
                    if (!o[k] || have[id] !== undefined) return
                    if (artist) albumsOf = Object.assign({}, albumsOf, { [id]: "loading" })
                    else songsOf = Object.assign({}, songsOf, { [id]: "loading" })
                    pages(artist ? { artist: id } : { album: id }, artist ? "albums" : "tracks", ticket, (rows, err) => {
                        if (artist) pick.albumsOf = Object.assign({}, pick.albumsOf, { [id]: rows })
                        else pick.songsOf = Object.assign({}, pick.songsOf, { [id]: rows.map((s) => ({ id: String(s.id), title: String(s.title || "") })) })
                        if (err) pick.error = err
                    })
                }
                function refresh() { LP.sync(pickModel, LP.rows(artists, albumsOf, songsOf, open, query, chosen, whole)) }
                onWholeChanged: refresh()
                onArtistsChanged: refresh()
                onAlbumsOfChanged: refresh()
                onSongsOfChanged: refresh()
                onOpenChanged: refresh()
                onQueryChanged: refresh()
                onChosenChanged: refresh()
                onVisibleChanged: load()
                onSourceIdChanged: load()
                onLibrariesChanged: load()
                Component.onCompleted: load()
                ListModel { id: pickModel }
                Item {
                    width: parent.width
                    height: pickFind.height + Theme.gap(12)
                    SInput {
                        id: pickFind; objectName: "libraryPickFind"
                        anchors.right: undefined
                        x: Theme.inset("settings", "left") + Theme.markerColumn
                        anchors.verticalCenter: parent.verticalCenter
                        width: Math.min(Theme.sp(320), parent.width - x - Theme.inset("settings", "right"))
                        placeholder: "Search"
                        onEdited: (v) => pick.query = v
                    }
                }
                Repeater {
                    model: pick.loading ? Math.max(1, Math.min(12, (win.pageShapes[pick.sourceId] || {}).artists ?? 3)) : 0
                    SkeletonLine { objectName: "libraryPickSkeleton"; titleWidth: Theme.sp([140, 100, 170][index % 3])
                                   required property int index }
                }
                InkText {
                    objectName: "libraryPickStatus"
                    visible: text !== ""
                    x: Theme.inset("settings", "left") + Theme.markerColumn
                    width: parent.width - x - Theme.inset("settings", "right")
                    height: implicitHeight + Theme.gap(8)
                    wrapMode: Text.Wrap
                    text: pick.loading ? "" : pick.error ? (pick.quiet ? "" : ErrorText.libraryPick(pick.sourceName, pick.error))
                          : !pick.artists.length && pick.loadedFor ? "No artists" : ""
                    ink: pick.error && !pick.loading ? "error" : "textDim"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
                ListView {
                    id: pickList
                    objectName: "libraryPickList"
                    width: parent.width
                    height: Math.min(contentHeight, Theme.sp(360))
                    clip: true
                    reuseItems: true
                    boundsBehavior: Flickable.StopAtBounds
                    model: pickModel
                    activeFocusOnTab: count > 0
                    property int at: 0
                    function focusRow(i, by) {
                        for (; i >= 0 && i < count; i += by) {
                            positionViewAtIndex(i, ListView.Contain)
                            const row = itemAtIndex(i) as CheckLine
                            if (row && row.box.enabled) { at = i; row.box.forceActiveFocus(Qt.OtherFocusReason); return true }
                        }
                        return false
                    }
                    onActiveFocusChanged: if (activeFocus) {
                        const i = Math.max(0, Math.min(at, count - 1))
                        if (!focusRow(i, 1)) focusRow(i, -1)
                    }
                    delegate: CheckLine {
                        id: pickRow
                        required property string kind
                        required property string rid
                        required property string artist
                        required property string artistTitle
                        required property string album
                        required property string albumTitle
                        required property int index
                        required property var model
                        width: pickList.width
                        ListView.onReused: opacity = 1
                        depth: model.depth
                        title: model.title
                        tick: model.state
                        folds: kind !== "song"
                        open: model.open
                        boxName: "libraryPick_" + rid
                        boxTab: false
                        onFold: pick.expand(kind, rid)
                        onToggle: pick.picked(LP.toggle(pick.chosen, { kind: kind, id: rid, title: model.title, artist: artist,
                                                                       artistTitle: artistTitle, album: album, albumTitle: albumTitle },
                                                        pick.albumsOf, pick.songsOf))
                        onUp: pickList.focusRow(index - 1, -1)
                        onDown: pickList.focusRow(index + 1, 1)
                        onFocused: pickList.at = index
                    }
                }
            }

            component LibrarySection: Column {
                id: ls
                property string prefix: "source"
                property var plugin: null
                property string mode: "all"
                property var chosen: null
                property var libraries: null
                property var status: null
                property bool checks: false
                property bool quiet: false
                signal check()
                signal modePicked(string v)
                signal chosenPicked(var c)
                signal librariesPicked(var p)
                signal stop()
                width: col.width
                readonly property string sourceId: plugin ? AS.sourceIds(plugin)[0] || "" : ""
                readonly property bool whole: LP.allOn(mode)
                SRow {
                    objectName: ls.prefix + "LibraryRow"
                    name: "Add all songs"
                    SToggle { objectName: ls.prefix + "AllSongs"
                              checked: ls.whole
                              onToggled: (v) => ls.modePicked(LP.modeFor(v)) }
                }
                LibrariesPick {
                    wanted: !!ls.plugin && ls.plugin.libraries === true
                    sourceId: ls.sourceId
                    picked: ls.libraries
                    onPickedLibraries: (p) => ls.librariesPicked(p)
                }
                LibraryPick {
                    visible: !!ls.plugin && ls.plugin.browses === true
                    enabled: !ls.whole
                    whole: ls.whole
                    sourceId: ls.sourceId
                    chosen: ls.chosen
                    libraries: LP.libraryIds(ls.libraries)
                    sourceName: ls.plugin ? String(ls.plugin.name || "") : ""
                    quiet: ls.quiet
                    onPicked: (c) => ls.chosenPicked(c)
                }
                SRow {
                    id: lsStatus
                    objectName: ls.prefix + "InLibrary"
                    visible: !!ls.status && (ls.status.text !== "" || ls.status.error !== "")
                    name: "In Library"
                    error: ls.status ? ls.status.error : ""
                    reserve: lsStatusRow.width + Theme.gap(16)
                    Row {
                        id: lsStatusRow
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(12)
                        InkText { objectName: ls.prefix + "InLibraryValue"
                                  anchors.verticalCenter: parent.verticalCenter
                                  text: ls.status ? ls.status.text : ""; ink: "text"
                                  font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily } }
                        SBtn { objectName: ls.prefix + "ImportStop"; visible: !!ls.status && ls.status.running
                               label: "Stop"; onClicked: ls.stop() }
                        SBtn { objectName: ls.prefix + "CheckNow"; visible: ls.checks && !!ls.status && !ls.status.running && ls.mode !== "none"
                               label: "Check now"; onClicked: ls.check() }
                    }
                }
            }

            component PageLoader: Loader {
                property bool shown: false
                property bool seen: false
                property bool sheetPage: false
                onShownChanged: if (shown) seen = true
                Component.onCompleted: if (shown) seen = true
                active: shown || seen
                visible: shown && (sheetPage || win.sheet === "") && win.query.length === 0
                width: parent ? parent.width : 0
            }

            component SourceRow: SRow {
                id: sourceRow
                required property var modelData
                property string switches: "source"
                property string prefix: "source"
                objectName: prefix + "Row_" + modelData.id
                name: modelData.name
                readonly property var importing: AS.importLine(win.importOf(modelData.id), modelData.name)
                desc: importing.running ? importing.text : modelData.value
                error: modelData.error
                reserve: 120
                Row {
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(8)
                    SGear { objectName: sourceRow.prefix + "Page_" + sourceRow.modelData.id
                            onClicked: win.openSourcePage(sourceRow.modelData.id) }
                    SToggle {
                        anchors.right: undefined; anchors.verticalCenter: parent.verticalCenter
                        objectName: sourceRow.prefix + "On_" + sourceRow.modelData.id
                        checked: sourceRow.modelData.on
                        onToggled: (v) => {
                            const p = win.pluginList.find((x) => x.id === sourceRow.modelData.id)
                            if (!p) return
                            if (v && !p.enabled && (p.warnings || []).length) { win.addSource(p.id, sourceRow.switches); return }
                            win.switchRole(p, sourceRow.switches, v)
                        }
                    }
                }
            }

            // ============ SOURCES ============
            // ============ SEARCH ============
            Column {
                objectName: "searchResults"
                visible: win.query.length > 0
                width: col.width
                Repeater {
                    model: win.query.length ? win.searchResults : []
                    Column {
                        id: hitBlock
                        required property var modelData
                        required property int index
                        width: col.width
                        SHeading { visible: hitBlock.index === 0 || win.searchResults[hitBlock.index - 1].tab !== hitBlock.modelData.tab
                                   title: SI.tabLabel(hitBlock.modelData.tab); themeKey: "searchHeading" }
                        Item {
                            width: col.width
                            height: hitRow.height
                            SRow {
                                id: hitRow
                                objectName: "searchResult"
                                name: hitBlock.modelData.label
                                flashed: win.searchAt === hitBlock.index
                                reserve: Math.max(176, hitGroup.implicitWidth + Theme.gap(24))
                                SValue { id: hitGroup; text: hitBlock.modelData.group; ink: "textFaint" }
                            }
                            MouseArea {
                                anchors.fill: hitRow
                                cursorShape: Qt.PointingHandCursor
                                onClicked: win.searchJump(hitBlock.modelData)
                            }
                        }
                    }
                }
                Item {
                    objectName: "searchEmpty"
                    readonly property string themeScope: "settings.searchEmpty"
                    readonly property string themeLabel: "No results"
                    visible: win.searchResults.length === 0
                    width: col.width
                    height: Theme.sectionH(34) * 2
                    InkText {
                        anchors.centerIn: parent
                        text: "No results"
                        ink: "textFaint"
                        font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily }
                    }
                }
            }

            PageLoader { shown: win.tab === "sources" && win.pluginSettingsFor.length === 0; sourceComponent: Column {
                width: col.width

                SGroup { key: "Services"
                    SRow {
                        themeKey: "source"
                        name: "YouTube"
                        SSelect { objectName: "homeSource"
                                  value: Settings.homeSource
                                  options: [ { value: "ytmusic", label: "YouTube Music" },
                                             { value: "youtube", label: "YouTube" } ]
                                  onPicked: (v) => Settings.homeSource = v }
                    }
                    Repeater {
                        model: win.tab === "sources" ? ST.rows(win.pluginList, win.sourceAccounts, "source") : []
                        SourceRow { switches: "source"; prefix: "source" }
                    }
                    SRow {
                        themeKey: "addSource"
                        name: ""
                        SBtn { objectName: "addSource"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               label: "Add source…"; onClicked: win.addSource("") }
                    }
                    SRow {
                        themeKey: "playFrom"
                        name: "Play from"
                        SSelect { objectName: "playFrom"
                                  value: (win.uiGen, Settings.playFrom)
                                  options: [ { value: "order", label: "Order" },
                                             { value: "auto", label: "Auto quality" } ]
                                  onPicked: (v) => Settings.playFrom = v }
                    }
                    SRow {
                        id: orderRow
                        themeKey: "playOrder"
                        name: "Order"
                        visible: (win.uiGen, Settings.playFrom) === "order"
                        readonly property var choices: SL.orderChoices(win.pluginList, (win.uiGen, Settings.homeSource))
                        readonly property var stored: (win.uiGen, Settings.playOrder())
                        readonly property var ordered: SL.orderShown(stored, choices)
                        readonly property real air: Theme.inset("settings", "right") + Theme.gap(10)
                        reserve: orderChips.width + air
                        OrderChips {
                            id: orderChips
                            objectName: "playOrder"
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            maxWidth: orderRow.width - Theme.inset("settings", "left") - Theme.markerColumn
                                      - orderRow.nameWidth - orderRow.air
                            ids: orderRow.ordered
                            names: orderRow.ordered.map((id) => orderRow.choices.find((c) => c.id === id).name)
                            onMoved: (from, to) => Settings.setPlayOrder(SL.reordered(orderRow.stored, orderRow.choices, from, to))
                        }
                    }
                    SRow {
                        themeKey: "hideUnplayable"
                        name: "Hide unplayable"
                        SToggle { objectName: "hideUnplayable"
                                  checked: (win.uiGen, Settings.hideUnplayable)
                                  onToggled: (v) => Settings.hideUnplayable = v }
                    }
                }
                SGroup { key: "Home"
                    SRow {
                        themeKey: "home"
                        name: "Home"
                        SSelect { objectName: "home"
                                  options: SM.homeChoices(SL.runningSources(win.pluginList), (win.uiGen, Settings.homeSource))
                                  value: (win.uiGen, Settings.home)
                                  onPicked: (v) => Settings.home = v }
                    }
                    ListChipsRow { list: "home"; themeKey: "unifiedHome"; name: "Unified Home"; visible: (win.uiGen, Settings.home) === "unified" }
                    SRow {
                        themeKey: "homeLayout"
                        name: "Shelves"
                        visible: (win.uiGen, Settings.home) === "unified"
                        SSelect { objectName: "homeLayout"
                                  value: (win.uiGen, Settings.homeLayout)
                                  options: [ { value: "turns", label: "In turn" },
                                             { value: "grouped", label: "By source" } ]
                                  onPicked: (v) => Settings.homeLayout = v }
                    }
                    ModeRow { key: "suggestionsMode"; name: "Suggestions" }
                    ListChipsRow { list: "suggestions"; name: "Suggestions from" }
                    ModeRow { key: "stationsMode"; name: "Stations" }
                    ListChipsRow { list: "stations"; name: "Stations from" }
                    ListChipsRow { list: "search"; name: "Search" }
                }
                SGroup { key: "Lookup"
                    SRow {
                        themeKey: "lookUpSongsAutomatically"
                        name: "Look up songs automatically"
                        SToggle { objectName: "lookUpSongsAutomatically"
                                  checked: Settings.metadataAutoEnrich === "new"
                                  onToggled: (v) => Settings.metadataAutoEnrich = v ? "new" : "off" }
                    }
                    SRow {
                        themeKey: "lookUpWithYouTubeMusic"
                        name: "Look up with YouTube Music"
                        SToggle { objectName: "lookUpWithYouTubeMusic"
                                  checked: Settings.tagYoutubeMusic
                                  onToggled: (v) => Settings.tagYoutubeMusic = v }
                    }
                    SRow {
                        themeKey: "lookUpWithMusicBrainz"
                        name: "Look up with MusicBrainz"
                        SToggle { objectName: "lookUpWithMusicBrainz"
                                  checked: Settings.tagMusicBrainz
                                  onToggled: (v) => Settings.tagMusicBrainz = v }
                    }
                    SRow {
                        themeKey: "lookUpWithDeezer"
                        name: "Look up with Deezer"
                        SToggle { objectName: "lookUpWithDeezer"
                                  checked: Settings.tagDeezer
                                  onToggled: (v) => Settings.tagDeezer = v }
                    }
                    SRow {
                        themeKey: "lookUpWithAcoustID"
                        name: "Look up with AcoustID"
                        SToggle { objectName: "lookUpWithAcoustID"
                                  checked: (win.uiGen, Settings.uiGet("tagAcoustid", true) !== false)
                                  onToggled: (v) => Settings.uiSet("tagAcoustid", v) }
                    }
                    SRow {
                        themeKey: "acoustidUserKey"
                        name: "AcoustID user key"
                        visible: (win.uiGen, Settings.merge) !== "off" || Settings.uiGet("tagAcoustid", true) !== false
                        SInput { objectName: "acoustidUserKey"
                                 text: (win.uiGen, String(Settings.uiGet("acoustidUserKey", "")))
                                 onCommitted: (v) => Settings.uiSet("acoustidUserKey", v.trim()) }
                    }
                    SRow {
                        themeKey: "acoustidApiKey"
                        visible: (win.uiGen, Settings.merge) !== "off" || Settings.uiGet("tagAcoustid", true) !== false
                        name: "AcoustID API key"
                        SInput { text: (win.uiGen, String(Settings.uiGet("acoustidApiKey", "")))
                                 placeholder: "Default"
                                 onCommitted: (v) => Settings.uiSet("acoustidApiKey", v.trim()) }
                    }
                    SRow {
                        themeKey: "scanLibrary"
                        name: "Scan library"
                        descRoom: true
                        desc: win.scanProgress
                        SBtn { objectName: "scanLibrary"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               label: win.scanning ? "Stop" : "Start"
                               onClicked: win.scanRpc(win.scanning ? "library/scanStop" : "library/scanStart") }
                    }
                }
                SGroup { key: "Same song"
                    SRow {
                        themeKey: "merge"
                        name: "Merge copies"
                        SSelect { objectName: "merge"
                                  value: (win.uiGen, Settings.merge)
                                  options: [ { value: "exact", label: "Exact only" },
                                             { value: "likely", label: "Likely" },
                                             { value: "off", label: "Off" } ]
                                  onPicked: (v) => Settings.merge = v }
                    }
                    SRow {
                        themeKey: "matchBySound"
                        name: "Match by sound"
                        visible: (win.uiGen, Settings.merge) !== "off"
                        SSelect { objectName: "matchBySound"
                                  value: (win.uiGen, Settings.matchBySound)
                                  options: [ { value: "played", label: "When played" },
                                             { value: "always", label: "Always" } ]
                                  onPicked: (v) => Settings.matchBySound = v }
                    }
                    SRow {
                        themeKey: "scanLibraryMerges"
                        name: "Scan library merges"
                        visible: (win.uiGen, Settings.merge) !== "off"
                        SSelect { objectName: "scanLibraryMerges"
                                  value: (win.uiGen, String(Settings.uiGet("scanMerges", "auto")))
                                  options: [ { value: "auto", label: "Automatically" },
                                             { value: "ask", label: "Ask me" } ]
                                  onPicked: (v) => Settings.uiSet("scanMerges", v) }
                    }
                    SRow {
                        themeKey: "groupInSearch"
                        name: "Group in search"
                        SToggle { objectName: "groupInSearch"
                                  checked: (win.uiGen, Settings.groupInSearch)
                                  onToggled: (v) => Settings.groupInSearch = v }
                    }
                }
                SGroup { key: "Names and tags"
                    SRow {
                        id: detailsRow
                        themeKey: "detailsOrder"
                        name: "Song details from"
                        readonly property var choices: SL.detailsChoices(win.pluginList)
                        readonly property var stored: (win.uiGen, Settings.uiGet("detailsOrder", null))
                        readonly property var ordered: SL.detailsShown(stored, choices)
                        readonly property real air: Theme.inset("settings", "right") + Theme.gap(10)
                        reserve: detailsChips.width + air
                        OrderChips {
                            id: detailsChips
                            objectName: "detailsOrder"
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            maxWidth: detailsRow.width - Theme.inset("settings", "left") - Theme.markerColumn
                                      - detailsRow.nameWidth - detailsRow.air
                            ids: detailsRow.ordered
                            names: detailsRow.ordered.map((id) => detailsRow.choices.find((c) => c.id === id).name)
                            onMoved: (from, to) => Settings.uiSet("detailsOrder", SL.detailsReordered(detailsRow.stored, detailsRow.choices, from, to))
                        }
                    }
                    SRow {
                        id: namesRow
                        themeKey: "names"
                        name: "Names"
                        readonly property var ordered: (win.uiGen, Settings.names())
                        readonly property real air: Theme.inset("settings", "right") + Theme.gap(10)
                        reserve: namesChips.width + air
                        OrderChips {
                            id: namesChips
                            objectName: "namesOrder"
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            maxWidth: namesRow.width - Theme.inset("settings", "left") - Theme.markerColumn
                                      - namesRow.nameWidth - namesRow.air
                            ids: namesRow.ordered
                            names: namesRow.ordered.map((id) => Names.entryLabel(id))
                            onMoved: (from, to) => {
                                if (typeof Player !== "undefined") Player.showNamesNow()
                                Settings.setNames(Names.moved(namesRow.ordered, from, to))
                            }
                        }
                    }
                    SRow {
                        themeKey: "namesReach"
                        name: "Names on other pages"
                        SSelect { objectName: "namesReach"
                                  value: (win.uiGen, Settings.namesReach)
                                  options: [ { value: "library", label: "Library only" },
                                             { value: "generated", label: "Generated" },
                                             { value: "fetched", label: "Fetched" } ]
                                  onPicked: (v) => Settings.namesReach = v }
                    }
                    SRow {
                        themeKey: "namesWhilePlaying"
                        name: "Apply looked-up names"
                        SSelect { objectName: "namesWhilePlaying"
                                  value: (win.uiGen, Settings.uiGet("namesWhilePlaying", "now"))
                                  options: [ { value: "now", label: "Right away" },
                                             { value: "after", label: "Next play" } ]
                                  onPicked: (v) => {
                                      Settings.uiSet("namesWhilePlaying", v)
                                      if (v === "now" && typeof Player !== "undefined") Player.showNamesNow()
                                  } }
                    }
                    SRow {
                        id: artSourcesRow
                        themeKey: "artSources"
                        name: "Artwork from"
                        readonly property var choices: SL.artSourceChoices(win.pluginList)
                        readonly property var stored: (win.uiGen, Settings.uiGet("artSources", null))
                        readonly property var ordered: SL.artSourcesShown(stored, choices)
                        readonly property real air: Theme.inset("settings", "right") + Theme.gap(10)
                        reserve: artSourcesChips.width + air
                        OrderChips {
                            id: artSourcesChips
                            objectName: "artSources"
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            maxWidth: artSourcesRow.width - Theme.inset("settings", "left") - Theme.markerColumn
                                      - artSourcesRow.nameWidth - artSourcesRow.air
                            ids: artSourcesRow.ordered
                            names: artSourcesRow.ordered.map((id) => artSourcesRow.choices.find((c) => c.id === id).name)
                            onMoved: (from, to) => Settings.uiSet("artSources", SL.artSourcesReordered(artSourcesRow.stored, artSourcesRow.choices, from, to))
                        }
                    }
                    SRow {
                        themeKey: "autoGeneratedLyrics"
                        name: "Auto-generated lyrics"
                        SToggle { checked: Settings.lyricsAutoCaptions
                                  onToggled: (v) => Settings.lyricsAutoCaptions = v }
                    }
                    SRow {
                        themeKey: "tagFiles"
                        name: "Tag files with"
                        descRoom: true
                        desc: win.retagging ? win.count(win.retagDone) + " of " + win.count(win.retagTotal) : ""
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(6)
                            SBtn { objectName: "tagFilesOriginal"; visible: !win.retagging; label: "Original names"
                                   onClicked: win.retagRpc("library/retagFiles", { mode: "original" }) }
                            SBtn { objectName: "tagFilesShown"; visible: !win.retagging; label: "Shown names"
                                   onClicked: win.retagRpc("library/retagFiles", { mode: "shown" }) }
                            SBtn { objectName: "tagFilesStop"; visible: win.retagging; label: "Stop"
                                   onClicked: win.retagRpc("library/retagStop", {}) }
                        }
                    }
                }
                SGroup { key: "Video"
                    SRow {
                        themeKey: "videoArtwork"
                        name: "Artwork videos"
                        SSelect { objectName: "videoArtwork"
                                  value: (win.uiGen, Settings.videoArtwork)
                                  options: [ { value: "keep", label: "Keep" },
                                             { value: "replace", label: "Replace" } ]
                                  onPicked: (v) => Settings.videoArtwork = v }
                    }
                    SRow {
                        themeKey: "videoExtras"
                        name: "Video extras"
                        SSelect { objectName: "videoExtras"
                                  value: (win.uiGen, Settings.videoExtras)
                                  options: [ { value: "skip", label: "Skip" },
                                             { value: "play", label: "Play" } ]
                                  onPicked: (v) => Settings.videoExtras = v }
                    }
                    SRow {
                        themeKey: "videoRanking"
                        name: "Video ranking"
                        SSelect { objectName: "videoRanking"
                                  value: (win.uiGen, Settings.videoRanking)
                                  options: [ { value: "order", label: "Order" },
                                             { value: "auto", label: "Auto quality" } ]
                                  onPicked: (v) => Settings.videoRanking = v }
                    }
                    SRow {
                        id: videoOrderRow
                        themeKey: "videoOrder"
                        name: "Video order"
                        visible: (win.uiGen, Settings.videoRanking) === "order"
                        readonly property var choices: SL.videoChoices(win.pluginList, (win.uiGen, Settings.homeSource))
                        readonly property var stored: (win.uiGen, Settings.videoOrder())
                        readonly property var ordered: SL.orderShown(stored, choices)
                        readonly property real air: Theme.inset("settings", "right") + Theme.gap(10)
                        reserve: videoOrderChips.width + air
                        OrderChips {
                            id: videoOrderChips
                            objectName: "videoOrder"
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            maxWidth: videoOrderRow.width - Theme.inset("settings", "left") - Theme.markerColumn
                                      - videoOrderRow.nameWidth - videoOrderRow.air
                            ids: videoOrderRow.ordered
                            names: videoOrderRow.ordered.map((id) => videoOrderRow.choices.find((c) => c.id === id).name)
                            onMoved: (from, to) => Settings.setVideoOrder(SL.reordered(videoOrderRow.stored, videoOrderRow.choices, from, to))
                        }
                    }
                    SRow {
                        themeKey: "videoLong"
                        name: "Long videos"
                        SSelect { objectName: "videoLong"
                                  value: (win.uiGen, Settings.videoLong)
                                  options: [ { value: "skip", label: "Skip" },
                                             { value: "map", label: "Map" } ]
                                  onPicked: (v) => Settings.videoLong = v }
                    }
                    SRow {
                        themeKey: "videoQuality"
                        name: "Video quality"
                        SSelect { value: (win.uiGen, String(Settings.uiGet("videoQuality", 720)))
                                  options: [{ value: "360", label: "360p" }, { value: "480", label: "480p" },
                                            { value: "720", label: "720p" }, { value: "1080", label: "1080p" }]
                                  onPicked: (v) => Settings.uiSet("videoQuality", Number(v)) }
                    }
                    SRow {
                        themeKey: "videoFit"
                        name: "Video fit"
                        SSelect { value: (win.uiGen, String(Settings.uiGet("videoFit", "fill")))
                                  options: [{ value: "fill", label: "Fill" }, { value: "fit", label: "Fit" },
                                            { value: "stretch", label: "Stretch" }]
                                  onPicked: (v) => Settings.uiSet("videoFit", v) }
                    }
                }
                SGroup { key: "Plays"
                    SRow {
                        themeKey: "playsYoutube"
                        visible: (win.uiGen, Settings.cookieSource) !== "none"
                        name: "Send plays to YouTube"
                        SToggle { objectName: "playsYoutube"
                                  checked: (win.uiGen, Settings.sendPlayback)
                                  onToggled: (v) => Settings.sendPlayback = v }
                    }
                    SRow {
                        themeKey: "likesYoutube"
                        visible: (win.uiGen, Settings.cookieSource) !== "none"
                        name: "Send likes to YouTube"
                        SToggle { objectName: "likesYoutube"
                                  checked: (win.uiGen, Settings.sendLikes)
                                  onToggled: (v) => Settings.sendLikes = v }
                    }
                    SRow {
                        themeKey: "history"
                        name: "History"
                        SToggle { objectName: "history"
                                  checked: (win.uiGen, Settings.history)
                                  onToggled: (v) => Settings.history = v }
                    }
                    SRow {
                        themeKey: "clearHistory"
                        name: "Clear history"
                        SBtn { objectName: "clearHistory"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               label: "Clear…"; danger: true
                               onClicked: winPrompt.confirmDialog("Clear history?", (ok) => { if (ok === true) History.clear() }) }
                    }
                    Repeater {
                        readonly property bool themeInstances: true
                        model: win.scrobbleTargets
                        ScrobblerRows { }
                    }
                    Repeater {
                        model: win.tab === "sources" ? ST.rows(win.pluginList, win.sourceAccounts, "scrobbler") : []
                        SourceRow { switches: "scrobbler"; prefix: "scrobbler" }
                    }
                    SRow {
                        themeKey: "addScrobbler"
                        name: ""
                        SBtn { objectName: "addScrobbler"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               label: "Add scrobbler…"; onClicked: win.addScrobbler("") }
                    }
                }
            } }

            // ============ GENERAL ============
            PageLoader { shown: win.tab === "general"; sourceComponent: Column {
                width: col.width

                SGroup { key: "Playback"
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
                }
                SGroup { key: "Windows"
                    SRow {
                        themeKey: "overlayControls"
                        name: "Overlay controls"
                        SSelect { value: (win.uiGen, String(Settings.uiGet("detachedControls", "bar")))
                                  options: [{ value: "bar", label: "Off" }, { value: "over", label: "On" }]
                                  onPicked: (v) => Settings.uiSet("detachedControls", v) }
                    }
                    SRow {
                        themeKey: "miniPlayerWithAWindowOpen"
                        name: "Mini player with a window open"
                        SSelect { value: (win.uiGen, Settings.uiGet("detachedHideBar", false) === true ? "hide" : "show")
                                  options: [{ value: "show", label: "Show" }, { value: "hide", label: "Hide" }]
                                  onPicked: (v) => Settings.uiSet("detachedHideBar", v === "hide") }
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
                }
                SGroup { key: "Desktop"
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
                        themeKey: "applicationsMenu"
                        objectName: "appMenuRow"
                        visible: typeof AppMenu !== "undefined" && AppMenu !== null && AppMenu.available
                        name: "Applications menu"
                        SToggle { checked: typeof AppMenu !== "undefined" && AppMenu !== null && AppMenu.integrated
                                  onToggled: (v) => AppMenu.integrated = v }
                    }
                    SRow {
                        themeKey: "discordRichPresence"
                        name: "Discord Rich Presence"
                        SToggle { checked: (win.uiGen, Settings.discordStatus === true)
                                  onToggled: (v) => Settings.discordStatus = v }
                    }
                    SRow {
                        themeKey: "linkButton"
                        visible: (win.uiGen, Settings.discordStatus === true)
                        name: "Link button"
                        SToggle { objectName: "discordLinkButton"
                                  checked: (win.uiGen, Settings.uiGet("discordLinkButton", true) !== false)
                                  onToggled: (v) => Settings.uiSet("discordLinkButton", v) }
                    }
                    SRow {
                        themeKey: "whilePaused"
                        visible: (win.uiGen, Settings.discordStatus === true)
                        name: "While paused"
                        SSelect { objectName: "discordWhilePaused"
                                  value: (win.uiGen, Settings.uiGet("discordWhilePaused", "hide") === "show" ? "show" : "hide")
                                  options: [{ value: "show", label: "Show" }, { value: "hide", label: "Hide" }]
                                  onPicked: (v) => Settings.uiSet("discordWhilePaused", v) }
                    }
                    SRow {
                        themeKey: "discordAppID"
                        visible: (win.uiGen, Settings.discordStatus === true)
                        name: "Discord app ID"
                        error: { const v = (win.uiGen, String(Settings.uiGet("discordAppId", "")))
                                 if (v.length && !/^\d{17,20}$/.test(v)) return "That isn't an application ID. Enter its 17 to 20 digits."
                                 return v.length && v === win.discordRefused ? "Discord didn't accept that app ID." : "" }
                        SInput { objectName: "discordAppId"
                                 text: (win.uiGen, String(Settings.uiGet("discordAppId", "")))
                                 placeholder: "Default"
                                 onCommitted: (v) => Settings.uiSet("discordAppId", v.trim()) }
                    }
                }
                SGroup { key: "Downloads"
                    SRow {
                        themeKey: "addToLibrary"
                        name: "Add to Library"
                        SSelect { objectName: "addToLibrary"
                                  value: (win.uiGen, Dl.addChoice(Settings.uiGet("libraryDefault", "both")))
                                  options: Dl.ADD_CHOICES
                                  onPicked: (v) => Settings.uiSet("libraryDefault", v) }
                    }
                    SRow {
                        themeKey: "addToPlaylist"
                        name: "Add to Playlist"
                        SSelect { objectName: "addToPlaylist"
                                  value: (win.uiGen, Dl.addChoice(Settings.uiGet("playlistDefault", "both")))
                                  options: Dl.ADD_CHOICES
                                  onPicked: (v) => Settings.uiSet("playlistDefault", v) }
                    }
                    SRow {
                        themeKey: "downloadFolder"
                        name: "Download folder"
                        desc: Settings.downloadPath
                        Item { }
                    }
                    SRow {
                        themeKey: "downloadAll"
                        name: "Download all"
                        SBtn {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            label: "Download"
                            onClicked: {
                                const nd = Library.allTracks().filter(Dl.wanted).map((t) => t.id)
                                if (nd.length) Library.downloadAll(nd)
                            }
                        }
                    }
                    SRow {
                        themeKey: "importLocalFiles"
                        name: "Import local files"
                        SBtn { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               label: "Import…"; onClicked: importDialog.open() }
                    }
                    SRow {
                        themeKey: "onCloseDuringScan"
                        name: "When closing mid-scan"
                        SSelect { objectName: "onCloseDuringScan"
                                  value: (win.uiGen, String(Settings.uiGet("closeDuringJob", "ask")))
                                  options: [ { value: "ask", label: "Ask" },
                                             { value: "background", label: "Finish in background" },
                                             { value: "stop", label: "Stop" } ]
                                  onPicked: (v) => Settings.uiSet("closeDuringJob", v) }
                    }
                    SRow {
                        themeKey: "unfinishedScanAtStartUp"
                        name: "Unfinished scan from last session"
                        SSelect { objectName: "unfinishedScanAtStartUp"
                                  value: (win.uiGen, String(Settings.uiGet("unfinishedJobs", "ask")))
                                  options: [ { value: "ask", label: "Ask" },
                                             { value: "resume", label: "Resume" },
                                             { value: "forget", label: "Don't resume" } ]
                                  onPicked: (v) => Settings.uiSet("unfinishedJobs", v) }
                    }
                }
                SGroup { key: "Connection"
                    SRow {
                        themeKey: "proxy"
                        name: "Proxy"
                        SSelect { objectName: "proxy"
                                  value: (win.uiGen, Settings.proxy)
                                  options: [ { value: "system", label: "System" },
                                             { value: "none", label: "None" },
                                             { value: "custom", label: "Custom" } ]
                                  onPicked: (v) => Settings.proxy = v }
                    }
                    SRow {
                        themeKey: "proxyURL"
                        name: "Proxy URL"
                        visible: (win.uiGen, Settings.proxy) === "custom"
                        error: { const v = (win.uiGen, Settings.proxyUrl)
                                 return v.length && !/^((https?|socks5h?|socks):\/\/)?(\[[0-9a-f:.]+\]|[^\s\/:\[\]]+)(:\d+)?\/?$/i.test(v.replace(/\/\/[^@\/]*@/, "//"))
                                     ? "That isn't a proxy address. Enter it as http://host:port or socks5://host:port." : "" }
                        SInput { objectName: "proxyUrl"; width: Theme.sp(220)
                                 text: (win.uiGen, Settings.proxyUrl)
                                 placeholder: "socks5://127.0.0.1:10808"
                                 onCommitted: (v) => Settings.proxyUrl = v }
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
                        themeKey: "ytDlpChannel"
                        name: "yt-dlp channel"
                        SSelect { value: Settings.ytdlpChannel
                                  options: [ { value: "stable", label: "Stable" },
                                             { value: "nightly", label: "Nightly" } ]
                                  onPicked: (v) => sidecar.rpc("ytdlp/setChannel", { channel: v },
                                                               () => Settings.refresh()) }
                    }
                    SRow {
                        themeKey: "previousVersion"
                        objectName: "previousVersionRow"
                        visible: win.updatable && !!Updater.previousVersion
                        name: "Previous version"
                        desc: win.updatable ? (Updater.previousVersion || "") : ""
                        SBtn { objectName: "rollBackBtn"; label: "Roll back"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               enabled: Updater.state !== "downloading"
                               onClicked: Updater.rollBack() }
                    }
                    SRow {
                        id: importRow
                        themeKey: "importFromMelo"
                        objectName: "importFromMeloRow"
                        readonly property var job: typeof PreviewImport !== "undefined" ? PreviewImport : null
                        readonly property string st: job ? job.state : ""
                        function count(n, one, many) { return n + " " + (n === 1 ? one : many) }
                        visible: !!job && job.available
                        name: "Import from melo"
                        desc: st === "importing" ? "Importing… " + Math.round(job.progress * 100) + "%"
                            : st === "done" ? (job.songs + job.playlists + job.profiles === 0 ? "Nothing new"
                                : "Added " + [count(job.songs, "song", "songs"), count(job.playlists, "playlist", "playlists"),
                                              count(job.profiles, "profile", "profiles")].join(", "))
                            : ""
                        error: st === "running" ? "melo is open. Quit it, then import."
                            : st === "failed" ? job.error : ""
                        SBtn { objectName: "importFromMelo"; label: "Import"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               enabled: !!importRow.job && importRow.st !== "importing"
                               onClicked: importRow.job.start() }
                    }
                }
                SGroup { key: "Memory"
                    SRow {
                        themeKey: "thumbnailQuality"
                        name: "Thumbnail quality"
                        SSelect { value: (win.uiGen, String(Settings.uiGet("thumbQuality", "medium")))
                                  options: [ { value: "low", label: "Low" },
                                             { value: "medium", label: "Medium" },
                                             { value: "high", label: "High" } ]
                                  onPicked: (v) => Settings.uiSet("thumbQuality", v) }
                    }
                    SRow {
                        themeKey: "memory"
                        objectName: "memoryRow"
                        name: "Memory saver"
                        SSelect { objectName: "memorySaver"
                                  value: (win.uiGen, String(Settings.uiGet("memory", "smooth")))
                                  options: [ { value: "smooth", label: "Off" },
                                             { value: "balanced", label: "Balanced" },
                                             { value: "low", label: "Maximum" },
                                             { value: "custom", label: "Custom" } ]
                                  onPicked: (v) => win.pickMemory(v) }
                    }
                    SRow {
                        themeKey: "memoryAhead"
                        visible: win.memoryCustom
                        name: "Build ahead"
                        SToggle { objectName: "memoryAhead"
                                  checked: (win.uiGen, win.lever("memoryAhead"))
                                  onToggled: (v) => Settings.uiSet("memoryAhead", v) }
                    }
                    SRow {
                        themeKey: "memoryPages"
                        visible: win.memoryCustom
                        name: "Release hidden pages"
                        SToggle { objectName: "memoryPages"
                                  checked: (win.uiGen, win.lever("memoryPages"))
                                  onToggled: (v) => Settings.uiSet("memoryPages", v) }
                    }
                    SRow {
                        themeKey: "memoryWindows"
                        visible: win.memoryCustom
                        name: "Release closed windows"
                        SToggle { objectName: "memoryWindows"
                                  checked: (win.uiGen, win.lever("memoryWindows"))
                                  onToggled: (v) => Settings.uiSet("memoryWindows", v) }
                    }
                    SRow {
                        themeKey: "memoryMini"
                        visible: win.memoryCustom
                        name: "Release main window in mini player"
                        SToggle { objectName: "memoryMini"
                                  checked: (win.uiGen, win.lever("memoryMini"))
                                  onToggled: (v) => Settings.uiSet("memoryMini", v) }
                    }
                    SRow {
                        themeKey: "memoryHelpers"
                        visible: win.memoryCustom
                        name: "Release idle helpers"
                        SSelect { objectName: "memoryHelpers"
                                  value: (win.uiGen, String(win.lever("memoryHelpers")))
                                  options: [ { value: "keep", label: "Never" },
                                             { value: "idle", label: "When idle" },
                                             { value: "soon", label: "At once" } ]
                                  onPicked: (v) => Settings.uiSet("memoryHelpers", v) }
                    }
                    SRow {
                        themeKey: "memoryReclaim"
                        visible: win.memoryCustom && Qt.platform.os === "linux"
                        name: "Reclaim when hidden"
                        SToggle { objectName: "memoryReclaim"
                                  checked: (win.uiGen, win.lever("memoryReclaim"))
                                  onToggled: (v) => Settings.uiSet("memoryReclaim", v) }
                    }
                    SRow {
                        themeKey: "memoryCompact"
                        visible: win.memoryCustom
                        name: "Compact allocation"
                        note: typeof MemoryCompactAtStart !== "undefined" && (win.uiGen, win.lever("memoryCompact")) !== MemoryCompactAtStart
                              ? "Restart to apply" : ""
                        SToggle { objectName: "memoryCompact"
                                  checked: (win.uiGen, win.lever("memoryCompact"))
                                  onToggled: (v) => Settings.uiSet("memoryCompact", v) }
                    }
                    SRow {
                        themeKey: "heldSongs"
                        visible: win.memoryCustom
                        name: "Held songs"
                        SSelect { objectName: "heldSongs"
                                  value: (win.uiGen, String(win.lever("heldSongs")))
                                  options: [ { value: "both", label: "Memory and disk" },
                                             { value: "memory", label: "Memory" },
                                             { value: "disk", label: "Disk" },
                                             { value: "off", label: "Off" } ]
                                  onPicked: (v) => Settings.uiSet("heldSongs", v) }
                    }
                    SRow {
                        themeKey: "heldMinutes"
                        visible: win.memoryCustom && win.heldWhere !== "off"
                        name: "Held song limit"
                        SSelect { objectName: "heldMinutes"
                                  value: (win.uiGen, String(win.lever("heldMinutes")))
                                  options: [10, 20, 30, 60].map((m) => ({ value: String(m), label: m + " min" }))
                                  onPicked: (v) => Settings.uiSet("heldMinutes", Number(v)) }
                    }
                    SRow {
                        themeKey: "heldMemoryMb"
                        visible: win.memoryCustom && (win.heldWhere === "both" || win.heldWhere === "memory")
                        name: "Memory per held song"
                        SSelect { objectName: "heldMemoryMb"
                                  value: (win.uiGen, String(win.lever("heldMemoryMb")))
                                  options: [16, 32, 64, 128, 256].map((m) => ({ value: String(m), label: m + " MB" }))
                                  onPicked: (v) => Settings.uiSet("heldMemoryMb", Number(v)) }
                    }
                    SRow {
                        themeKey: "heldDiskMb"
                        visible: win.memoryCustom && (win.heldWhere === "both" || win.heldWhere === "disk")
                        name: "Held songs on disk"
                        SSelect { objectName: "heldDiskMb"
                                  value: (win.uiGen, String(win.lever("heldDiskMb")))
                                  options: [256, 512, 1024, 2048, 4096].map((m) => ({ value: String(m), label: m < 1024 ? m + " MB" : (m / 1024) + " GB" }))
                                  onPicked: (v) => Settings.uiSet("heldDiskMb", Number(v)) }
                    }
                }
            } }

            // ============ AUDIO ============
            PageLoader { shown: win.tab === "audio"; sourceComponent: Column {
                width: col.width

                SGroup { key: "Output"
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
                        themeKey: "outputMode"
                        name: "Output mode"
                        visible: Qt.platform.os === "windows"
                        SSelect { objectName: "outputMode"
                                  value: (win.uiGen, Settings.uiGet("outputMode", "shared") === "exclusive" ? "exclusive" : "shared")
                                  options: [{ value: "shared", label: "Shared" }, { value: "exclusive", label: "Exclusive" }]
                                  onPicked: (v) => Settings.uiSet("outputMode", v) }
                    }
                    SRow {
                        themeKey: "sampleRate"
                        name: "Sample rate"
                        SSelect { id: rateSel; objectName: "sampleRate"
                                  readonly property var fixed: ["44100", "48000", "88200", "96000", "176400", "192000"]
                                  value: (win.uiGen, rateSel.fixed.indexOf(Settings.uiGet("sampleRate", "source")) >= 0
                                          ? Settings.uiGet("sampleRate") : "source")
                                  options: [{ value: "source", label: "Match source" }]
                                           .concat(rateSel.fixed.map((r) => ({ value: r, label: Number(r) / 1000 + " kHz" })))
                                  onPicked: (v) => Settings.uiSet("sampleRate", v) }
                    }
                    SRow {
                        themeKey: "gapless"
                        name: "Gapless"
                        SToggle { objectName: "gapless"
                                  checked: (win.uiGen, Settings.uiGet("gapless", true) !== false)
                                  onToggled: (v) => Settings.uiSet("gapless", v) }
                    }
                    SRow {
                        themeKey: "prefetchNextTrack"
                        name: "Prefetch next track"
                        desc: pfS.shown === 0 ? "Immediately"
                              : "At " + Math.round(pfS.shown) + "%"
                        SSlider { id: pfS; from: 0; to: 95; step: 5; value: Settings.prefetchPercent
                                  onCommitted: (v) => Settings.prefetchPercent = Math.round(v) }
                    }
                }
                SGroup { key: "Sound"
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
                        themeKey: "leveling"
                        name: "Volume leveling"
                        SSelect { objectName: "leveling"
                                  value: { const v = (win.uiGen, Settings.uiGet("leveling", "auto"))
                                           return ["off", "track", "album"].indexOf(v) >= 0 ? v : "auto" }
                                  options: [{ value: "off", label: "Off" }, { value: "track", label: "Track" },
                                            { value: "album", label: "Album" }, { value: "auto", label: "Auto" }]
                                  onPicked: (v) => Settings.uiSet("leveling", v) }
                    }
                    SRow {
                        themeKey: "levelingTarget"
                        name: "Leveling target"
                        visible: (win.uiGen, Settings.uiGet("leveling", "auto") !== "off")
                        SSelect { objectName: "levelingTarget"
                                  value: { const v = (win.uiGen, Settings.uiGet("levelingTarget", "normal"))
                                           return ["quiet", "loud"].indexOf(v) >= 0 ? v : "normal" }
                                  options: [{ value: "quiet", label: "Quiet" }, { value: "normal", label: "Normal" },
                                            { value: "loud", label: "Loud" }]
                                  onPicked: (v) => Settings.uiSet("levelingTarget", v) }
                    }
                    SRow {
                        id: peqRow
                        themeKey: "parametricEq"
                        name: "Parametric EQ"
                        error: win.peqError || (typeof Player !== "undefined" && Player.parametricError) || ""
                        readonly property var presets: { const l = (win.uiGen, Settings.uiGet("peqPresets", []))
                                                         return Array.isArray(l) ? l.filter((p) => p && typeof p.name === "string") : [] }
                        readonly property string chosen: { const v = (win.uiGen, Settings.uiGet("peq", ""))
                                                           if (typeof v !== "string") return ""
                                                           return presets.some((p) => p.name === v) || /^autoeq:[^/]+\/[^/]+\/./.test(v) ? v : "" }
                        readonly property bool headphoneChosen: chosen.startsWith("autoeq:") && !presets.some((p) => p.name === chosen)
                        property var list: typeof AutoEqList !== "undefined" ? AutoEqList : null
                        readonly property var headRows: [{ value: "", label: "Off" }]
                                                        .concat(presets.map((p) => ({ value: p.name, label: p.name, sub: "Imported" })))
                        readonly property var tailRows: [{ value: win.peqImport, label: "Import\u2026" }]
                                                        .concat(chosen.length ? [{ value: win.peqEdit, label: "Edit\u2026" }] : [])
                                                        .concat(chosen.length && !headphoneChosen ? [{ value: win.peqDelete, label: "Delete" }] : [])
                        Binding { target: peqRow.list; property: "head"; value: peqRow.headRows; when: peqRow.list !== null }
                        Binding { target: peqRow.list; property: "tail"; value: peqRow.tailRows; when: peqRow.list !== null }
                        readonly property bool wanted: {
                            if (!win.visible || !peqRow.visible) return false
                            if (peqSel.activeFocus) return true
                            const top = (settingsFlick.contentY, settingsFlick.height, peqRow.y, col.height,
                                         peqRow.mapToItem(settingsFlick, 0, 0).y)
                            return top < settingsFlick.height && top + peqRow.height > 0
                        }
                        onWantedChanged: if (wanted && list) list.prepare()
                        onListChanged: if (wanted && list) list.prepare()
                        Connections {
                            target: win
                            function onVisibleChanged() {
                                if (!win.visible && peqRow.list && GridUi.leverAt(String(Settings.uiGet("memory", "smooth")), "memoryWindows")) peqRow.list.release()
                            }
                        }
                        SearchSelect {
                            id: peqSel
                            objectName: "parametricEq"
                            value: peqRow.chosen
                            placeholder: "Off"
                            rows: peqRow.list
                            options: peqRow.list ? [] : peqRow.headRows.concat(peqRow.tailRows)
                            onPicked: (v) => {
                                if (v === win.peqImport) {
                                    Portal.openFile("peq-import", "Import preset", "Text", ["*.txt"], false)
                                    return
                                }
                                if (v === win.peqEdit) {
                                    if (peqRow.headphoneChosen) win.editHeadphone(peqRow.chosen)
                                    else win.parametricEditRequested(peqRow.chosen)
                                    return
                                }
                                if (v === win.peqDelete) {
                                    win.peqError = ""
                                    win.deletePeqPreset(peqRow.chosen)
                                    return
                                }
                                win.peqError = ""
                                Settings.uiSet("peq", v)
                            }
                        }
                    }
                    SRow {
                        themeKey: "crossfeed"
                        name: "Crossfeed"
                        SSelect { objectName: "crossfeed"
                                  value: { const v = (win.uiGen, Settings.uiGet("crossfeed", "off"))
                                           return ["light", "medium", "strong"].indexOf(v) >= 0 ? v : "off" }
                                  options: [{ value: "off", label: "Off" }, { value: "light", label: "Light" },
                                            { value: "medium", label: "Medium" }, { value: "strong", label: "Strong" }]
                                  onPicked: (v) => Settings.uiSet("crossfeed", v) }
                    }
                }
            } }

            // ============ PERSONALIZATION ============
            PageLoader { shown: win.tab === "personalization"; sourceComponent: Column {
                width: col.width

                SGroup { key: "Account"
                    SRow {
                        themeKey: "accountProfile"
                        name: "Profile"
                        SSelect { objectName: "accountSelect"
                                  onOpening: AccountStore.refresh(true)
                                  value: { const a = Accounts.activeOf(win.accountEntries); return a ? a.key : "" }
                                  options: win.accountEntries.map((e) => ({ value: e.key, label: e.label }))
                                  onPicked: (v) => {
                                      const e = win.accountEntries.find((x) => x.key === v)
                                      if (e) AccountStore.choose(e, winPrompt)
                                  } }
                    }
                    SRow {
                        themeKey: "youtubeAccount"
                        name: "YouTube account"
                        visible: (win.uiGen, Settings.cookieSource) !== "browser"
                        error: win.signInError ? win.signInError.text : ""
                        reserve: 300
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(6)
                            InkText { objectName: "youtubeAccountValue"
                                      anchors.verticalCenter: parent.verticalCenter
                                      text: Accounts.signInLabel(AccountStore.signin, Accounts.activeOf(win.accountEntries))
                                      ink: "textDim"
                                      font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
                            SBtn { objectName: "signinReport"; visible: !!win.signInError && win.signInError.report
                                   label: "Report…"
                                   onClicked: Report.send(Settings, "signin", AccountStore.signinError.code,
                                                          { message: win.signInError.text, browser: AccountStore.signinError.browser,
                                                            code: AccountStore.signinError.code, detail: AccountStore.signinError.detail }) }
                            SBtn { objectName: "youtubeAccountAction"
                                   visible: !!win.signInAction
                                   label: win.signInAction ? win.signInAction.label : ""
                                   enabled: !!win.signInAction && win.signInAction.enabled
                                   onClicked: {
                                       const act = win.signInAction ? win.signInAction.act : ""
                                       if (act === "signin") AccountStore.signIn(winPrompt)
                                       else if (act === "cancel") AccountStore.cancelSignIn()
                                       else if (act === "signout") AccountStore.signOut(winPrompt)
                                   } }
                        }
                    }
                    SRow {
                        id: likedRow
                        objectName: "youtubeLibrary"
                        visible: Likes.signedIn
                        readonly property var line: AS.importLine(win.importStates["youtube"] || null, "YouTube")
                        name: "Liked songs"
                        desc: line.text
                        error: line.error
                        reserve: likedAct.width + Theme.gap(16)
                        SBtn { id: likedAct; objectName: "youtubeImport"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               label: likedRow.line.running ? "Stop" : "Add all"
                               onClicked: sidecar.rpc(likedRow.line.running ? "sources/importStop" : "sources/import",
                                                      { sourceId: "youtube", mode: "all" }, () => {}) }
                    }
                    SRow {
                        objectName: "youtubeAddNewRow"
                        visible: Likes.signedIn
                        name: "Add new liked songs"
                        SToggle { objectName: "youtubeAddNew"
                                  checked: (win.uiGen, Settings.uiGet(Accounts.likedAddNewKey(Settings), "off")) === "on"
                                  onToggled: (v) => {
                                      Settings.uiSet(Accounts.likedAddNewKey(Settings), v ? "on" : "off")
                                      if (v) sidecar.rpc("sources/import", { sourceId: "youtube", mode: "new" }, () => {})
                                  } }
                    }
                    SRow {
                        themeKey: "legacyLogin"
                        name: "Enable legacy YouTube login"
                        visible: (win.uiGen, Settings.legacyLogin) === "on" || Settings.legacyLogin === "off"
                        SToggle { objectName: "legacyLogin"
                                  checked: (win.uiGen, Settings.legacyLogin) === "on"
                                  onToggled: (v) => Settings.legacyLogin = v ? "on" : "off" }
                    }
                    SRow {
                        themeKey: "playbackCookies"
                        name: "Playback cookies"
                        visible: Settings.cookieSource !== "browser" && AccountStore.legacy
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
                    Item {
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
                                   function ask(title, initial, picked) {
                                       winPrompt.promptDialog(title, initial, (name, _, picks) => {
                                           if (!name || !name.trim()) return
                                           const n = name.trim()
                                           sidecar.rpc("cookies/create", AccountStore.createParams(n, picks), (r) => {
                                               if (!r.ok) { newProfileBtn.ask(String(r.error), n, picks); return }
                                               Settings.cookieProfile = n
                                               win.refreshProfiles()
                                           })
                                       }, () => AccountStore.signInServices, picked)
                                   }
                                   onClicked: AccountStore.withSignInServices(() => newProfileBtn.ask("New profile name", "", {})) }
                            SBtn { id: renameProfileBtn; label: "Rename"
                                   readonly property string themeScope: "settings.profiles.rename"
                                   readonly property string themeLabel: "Rename profile"
                                   function ask(title, initial) {
                                       winPrompt.promptDialog(title, initial, (name) => {
                                           if (!name || !name.trim()) return
                                           const n = name.trim()
                                           if (n === Settings.cookieProfile) return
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
                        visible: Settings.cookieSource === "guest" && AccountStore.legacy
                        name: "Import browser cookies"
                        desc: win.importFailed ? "" : win.importResult
                        error: win.importFail ? win.importFail.text : ""
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(6)
                            SSelect { value: win.importBrowser
                                      options: win.browserOptions
                                      anchors.right: undefined; anchors.verticalCenter: undefined
                                      onPicked: (v) => win.importBrowser = v }
                            SBtn { objectName: "importReport"; visible: !!win.importFail && win.importFail.report
                                   label: "Report…"
                                   onClicked: Report.send(Settings, "cookies", win.importBrowser,
                                                          { message: win.importFail.text, browser: win.importBrowser,
                                                            error: win.importError }) }
                            SBtn { objectName: "importButton"; label: win.importing ? "..." : "Import"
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
                    SRow {
                        themeKey: "readFirefoxCookies"
                        objectName: "browserAccess:firefox"
                        visible: win.accessBrowsers.indexOf("firefox") >= 0 && AccountStore.legacy
                        name: "Read Firefox cookies"
                        SToggle { checked: Accounts.allowedIn(AccountStore.access, "firefox")
                                  onToggled: (v) => Settings.setBrowserAllowed("firefox", v) }
                    }
                    SRow {
                        themeKey: "readChromeCookies"
                        objectName: "browserAccess:chrome"
                        visible: win.accessBrowsers.indexOf("chrome") >= 0 && AccountStore.legacy
                        name: "Read Chrome cookies"
                        SToggle { checked: Accounts.allowedIn(AccountStore.access, "chrome")
                                  onToggled: (v) => Settings.setBrowserAllowed("chrome", v) }
                    }
                    SRow {
                        themeKey: "readChromiumCookies"
                        objectName: "browserAccess:chromium"
                        visible: win.accessBrowsers.indexOf("chromium") >= 0 && AccountStore.legacy
                        name: "Read Chromium cookies"
                        SToggle { checked: Accounts.allowedIn(AccountStore.access, "chromium")
                                  onToggled: (v) => Settings.setBrowserAllowed("chromium", v) }
                    }
                    SRow {
                        themeKey: "readBraveCookies"
                        objectName: "browserAccess:brave"
                        visible: win.accessBrowsers.indexOf("brave") >= 0 && AccountStore.legacy
                        name: "Read Brave cookies"
                        SToggle { checked: Accounts.allowedIn(AccountStore.access, "brave")
                                  onToggled: (v) => Settings.setBrowserAllowed("brave", v) }
                    }
                    SRow {
                        themeKey: "readEdgeCookies"
                        objectName: "browserAccess:edge"
                        visible: win.accessBrowsers.indexOf("edge") >= 0 && AccountStore.legacy
                        name: "Read Edge cookies"
                        SToggle { checked: Accounts.allowedIn(AccountStore.access, "edge")
                                  onToggled: (v) => Settings.setBrowserAllowed("edge", v) }
                    }
                    SRow {
                        themeKey: "resetGuestSession"
                        visible: Settings.cookieSource === "guest"
                        name: "Reset guest session"
                        error: win.resetError ? win.resetError.text : ""
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(6)
                            SBtn { objectName: "resetGuestReport"; visible: !!win.resetError && win.resetError.report
                                   label: "Report…"
                                   onClicked: Report.send(Settings, "reset", win.resetFail.detail,
                                                          { message: win.resetError.text, browser: win.resetFail.browser,
                                                            code: win.resetFail.code, detail: win.resetFail.detail }) }
                            SBtn { objectName: "resetGuestSession"
                                   label: "Reset"; danger: true
                                   onClicked: winPrompt.confirmDialog(
                                       "Reset the guest session? Recommendations will start over.",
                                       (ok) => {
                                           if (ok !== true) return
                                           win.resetFail = null
                                           sidecar.rpc("cookies/resetGuest", { profile: Settings.cookieProfile }, (r) => {
                                               if (!r.ok) win.resetFail = AccountStore.refusalOf(r, "reset", "error")
                                               win.guestReset()
                                           })
                                       }) }
                        }
                    }
                }
                SGroup { key: "YouTube"
                    SRow {
                        themeKey: "subscribeMode"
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
                }
            } }

            // ============ APPEARANCE ============
            PageLoader { shown: win.tab === "appearance"; sourceComponent: Column {
                width: col.width
                SGroup { key: "Theme"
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
                    Repeater {
                        model: ThemeBackend.colourPresets.length ? ThemeBackend.tints.filter(t => t.places > 0 && !t.derived) : ThemeBackend.tints
                        SRow {
                            id: tintRow
                            required property var modelData
                            objectName: "tintRow:" + modelData.name
                            name: modelData.name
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
                        card: ({ left: Theme.inset("settingsHover", "left") - x, top: Theme.inset("settingsHover", "top"),
                                 right: Theme.inset("settingsHover", "right") - (col.width - x - width),
                                 bottom: Theme.inset("settingsHover", "bottom") })
                        x: Theme.inset("settings", "left") - Theme.gap(10)
                        width: col.width - Theme.inset("settings", "left") - Theme.inset("settings", "right") + Theme.gap(10)
                        all: true
                    }
                }
                SGroup { key: "Background"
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
                }
                SGroup { key: "Styles"; heading: false
                    Rectangle { visible: win.grid; x: -col.x; width: settingsFlick.width - Theme.scrollGutter + col.x; height: win.rule
                                color: Theme.roleColour(Theme.scoped("border", this)) }
                    InkText {
                        id: sectionWords2
                        readonly property string themeScope: "settings.stylesHeading"
                        readonly property string themeLabel: "Styles heading"
                        visible: win.group === ""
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
                }
                SGroup { key: "Size"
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
                            objectName: "sizeRow:" + modelData.k
                            name: modelData.l
                            desc: sizeS.shown.toFixed(2)
                            SSlider { id: sizeS; from: sizeRow.modelData.from; to: sizeRow.modelData.to; step: 0.01
                                      value: Number(win.ts(sizeRow.modelData.k, 1))
                                      onCommitted: (v) => settingsFlick.keepRow(sizeRow,
                                          () => ThemeBackend.setThemeSetting(sizeRow.modelData.k, Math.round(v * 100) / 100)) }
                        }
                    }
                }
                SGroup { key: "Window"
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
                }
            } }

            // ============ SHORTCUTS ============
            PageLoader { shown: win.tab === "shortcuts"; sourceComponent: Column {
                width: col.width

                Repeater {
                    readonly property bool themeInstances: true
                    model: ["Playback", "Windows"]
                    SGroup {
                        required property string modelData
                        key: modelData
                        Repeater {
                            model: (win.shortcutRows || []).filter((r) => Tree.shortcutArea(r.id) === parent.key)
                            ShortcutRow { required property var modelData; row: modelData }
                        }
                    }
                }
                SGroup {
                    key: "Editor"
                    Repeater {
                        model: win.editorShortcutRows
                        ShortcutRow { required property var modelData; row: modelData }
                    }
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

                SRow {
                    themeKey: "plugins"
                    name: win.pluginList.length === 0 ? "No plugins installed" : "Plugins"
                    desc: win.pluginFileNotice
                    error: win.installError
                    reserve: pluginActions.width + Theme.gap(16)
                    Row {
                        id: pluginActions
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(8)
                        SBtn { objectName: "pluginInstall"; label: "Install plugin…"
                               onClicked: Portal.openFile("plugin-install", "Install plugin", "melo plugin", ["*.meloplugin"], false) }
                        SBtn { objectName: "pluginLoadFolder"; label: "Load folder…"
                               onClicked: Portal.openFolder("plugin-load-folder", "Load folder") }
                        SBtn { objectName: "pluginNew"; label: "Create plugin…"
                               onClicked: win.newPlugin() }
                        SBtn { label: "Open folder"
                               onClicked: Qt.openUrlExternally(WindowCtl.fileUrl(Settings.dataDir + "/plugins")) }
                    }
                }
                Repeater {
                    model: win.tab === "plugins" ? ST.pluginEntries(win.pluginList) : []
                    Column {
                        id: pluginBlock
                        width: col.width
                        required property var modelData
                        readonly property bool warned: (modelData.warnings || []).length > 0

                        SRow {
                            id: pluginRow
                            property bool confirming: false
                            reserve: 142 + (pluginRow.confirming ? 150 : 0)
                                         + (win.pluginStatus(pluginBlock.modelData).length > 0 ? 90 : 0)
                                         + (PI.rollBackShown(pluginBlock.modelData) ? 100 : 0)
                            name: pluginBlock.modelData.name + "  " + pluginBlock.modelData.version
                            error: win.pluginStatus(pluginBlock.modelData)
                            desc: (pluginBlock.modelData.description || "")
                                 + win.pluginNetworkDesc(pluginBlock.modelData)
                            warnings: pluginBlock.warned ? pluginBlock.modelData.warnings : []
                            Row {
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.gap(8)
                                SBtn {
                                    anchors.verticalCenter: parent.verticalCenter
                                    visible: pluginRow.confirming
                                    label: "Enable anyway"; danger: true
                                    onClicked: {
                                        pluginRow.confirming = false
                                        win.enableEntry(pluginBlock.modelData, true)
                                    }
                                }
                                SBtn {
                                    anchors.verticalCenter: parent.verticalCenter
                                    objectName: "pluginRollBack_" + pluginBlock.modelData.id
                                    visible: PI.rollBackShown(pluginBlock.modelData)
                                    label: "Roll back"
                                    onClicked: win.rollBackPlugin(pluginBlock.modelData)
                                }
                                SBtn {
                                    anchors.verticalCenter: parent.verticalCenter
                                    objectName: "pluginReport_" + pluginBlock.modelData.id
                                    visible: (ErrorText.plugin(pluginBlock.modelData) || {}).report === true
                                    label: "Report…"
                                    onClicked: Report.send(Settings, "plugin", pluginBlock.modelData.id, {
                                        message: ErrorText.pluginReportLine(pluginBlock.modelData),
                                        plugin: pluginBlock.modelData.id, version: pluginBlock.modelData.version,
                                        state: pluginBlock.modelData.state, error: pluginBlock.modelData.error || "" })
                                }
                                SGear {
                                    objectName: "pluginSettings_" + pluginBlock.modelData.id
                                    visible: !pluginBlock.modelData.id.startsWith("dir:")
                                    onClicked: win.openPluginSettings(pluginBlock.modelData.id)
                                }
                                SToggle {
                                    anchors.right: undefined
                                    objectName: "pluginOn_" + pluginBlock.modelData.id
                                    enabled: PG.enableToggleEnabled(pluginBlock.modelData)
                                    checked: pluginBlock.modelData.enabled
                                    onToggled: (v) => {
                                        if (v && pluginBlock.warned && !pluginBlock.modelData.enabled) {
                                            pluginRow.confirming = true
                                            return
                                        }
                                        pluginRow.confirming = false
                                        win.enableEntry(pluginBlock.modelData, v)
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
                                readonly property string warned: PG.warning(pluginBlock.modelData,
                                                                            modelData.kind, modelData.action)
                                warnings: warned.length ? [warned] : []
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
                                            win.applyEntryGrant(pluginBlock.modelData,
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
                                            win.applyEntryGrant(pluginBlock.modelData,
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

            PageLoader { id: pluginPageLoader; shown: (win.tab === "plugins" || win.tab === "sources") && win.pluginSettingsFor.length > 0; sourceComponent: ActionsPage {
                id: pluginPage
                width: col.width
                actions: pluginPageButtons
                readonly property bool loading: win.pageLoad === "loading"
                readonly property bool failed: win.pageLoad !== "" && !loading
                readonly property var errs: AS.connectErrors(win.pluginSettingsPlugin,
                    win.pageResult || win.sourceAccounts[win.pluginSettingsFor], win.pageValues)

                SRow {
                    themeKey: "pluginSettings"
                    themeLabel: "Plugin settings"
                    name: {
                        const p = win.pluginSettingsPlugin
                        if (!p) return win.pluginSettingsFor
                        return win.tab === "plugins" && p.multiInstance === true ? String(p.pluginName || p.name) : p.name
                    }
                    reserve: pluginPageButtons.width + Theme.gap(16)
                    Row {
                        id: pluginPageButtons
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(8)
                        SBtn { objectName: "pluginBack"; visible: !win.pageDrafts
                               label: "Back"; onClicked: win.pluginSettingsFor = "" }
                        SBtn { objectName: "pageCancel"; visible: win.pageDrafts
                               label: "Cancel"; onClicked: win.cancelPage() }
                        SBtn { objectName: "pageSaveAnyway"; visible: win.pageDrafts && AS.addAnyway(win.pageResult)
                               label: "Save anyway"; onClicked: win.applyPage(true) }
                        SBtn { objectName: "pageOk"; visible: win.pageDrafts; accent: true
                               label: win.pageAdds ? "Add" : "OK"; enabled: win.pagePhase !== "checking"; onClicked: win.applyPage() }
                    }
                }
                SRow {
                    objectName: "pageSignInRow"
                    visible: win.pageSignedOut && !win.wiz && win.pluginPageRows.settings
                    name: "Account"
                    error: win.pluginSettingsPlugin ? ErrorText.scrobbler(win.pluginSettingsPlugin.name).text : ""
                    reserve: pageSignIn.width + Theme.gap(16)
                    SBtn { id: pageSignIn; objectName: "pageSignIn"
                           anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           label: "Sign in"; enabled: win.pagePhase !== "checking"; onClicked: win.signInPage() }
                }
                Repeater {
                    model: win.pluginCopies
                    SRow {
                        id: copyRow
                        required property var modelData
                        objectName: "pluginCopy_" + modelData.id
                        name: modelData.name
                        desc: modelData.value
                        error: modelData.error
                        reserve: copyGear.width + Theme.gap(16)
                        SGear { id: copyGear; objectName: "pluginCopyPage_" + copyRow.modelData.id
                                anchors.right: parent.right
                                onClicked: win.openCopy(copyRow.modelData.id) }
                    }
                }
                SRow {
                    themeKey: "addCopy"
                    visible: win.pluginPageRows.copies
                    name: ""
                    reserve: addCopyBtn.width + Theme.gap(16)
                    SBtn { id: addCopyBtn; objectName: "pluginAddCopy"
                           anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           label: win.pluginSettingsPlugin && ST.addRole(win.pluginSettingsPlugin) === "scrobbler"
                                  ? "Add scrobbler…" : "Add source…"
                           onClicked: win.addCopy(win.pluginSettingsPlugin) }
                }
                SRow {
                    visible: win.pluginPageRows.name
                    name: "Name"
                    reserve: instanceName.width + Theme.gap(16)
                    SInput {
                        id: instanceName
                        objectName: "instanceName"
                        width: Theme.sp(220)
                        readonly property string current: win.pluginSettingsPlugin ? String(win.pluginSettingsPlugin.name) : ""
                        text: SP.get(win.pageDraft, "name", current)
                        onEdited: (v) => win.pageSet("name", v)
                        onEntered: win.applyPage()
                    }
                }
                Item {
                    visible: pluginPage.failed && win.pluginPageRows.settings
                    width: parent.width
                    height: pageLoadError.implicitHeight + Theme.inset("settings", "top") + Theme.inset("settings", "bottom")
                    InlineError {
                        id: pageLoadError
                        objectName: "pageLoadError"
                        namePrefix: "page"
                        x: Theme.inset("settings", "left") + Theme.markerColumn
                        y: Theme.inset("settings", "top")
                        width: parent.width - x - Theme.inset("settings", "right")
                        height: implicitHeight
                        message: pluginPage.failed ? win.pageLoad : ""
                        actions: [{ id: "Retry", label: "Retry" }]
                        onTriggered: win.retryPage()
                    }
                }
                Column {
                width: parent.width
                visible: !!win.pluginSettingsPlugin
                readonly property bool on: !!win.pluginSettingsPlugin && win.pluginSettingsPlugin.enabled
                Repeater {
                    model: parent.on ? win.pluginShortcutRows : []
                    ShortcutRow { required property var modelData; row: modelData }
                }
                Repeater {
                    model: !parent.on ? [] : win.barButtonRows.filter(
                        (b) => b.pluginId === win.pluginSettingsFor && b.bar === "title")
                    delegate: SRow {
                        required property var modelData
                        name: modelData.ownLabel
                        SToggle { checked: SP.get(win.pageDraft, SP.barKey(modelData.pluginId, modelData.id), modelData.shown)
                                  onToggled: (v) => win.pageSet(SP.barKey(modelData.pluginId, modelData.id), v) }
                    }
                }
                Repeater {
                    model: win.pluginPageRows.settings ? win.pluginSettingsSchema : []
                    SRow {
                        id: pluginField
                        objectName: "pluginRow_" + modelData.key
                        required property var modelData
                        readonly property var val: win.pageValues[modelData.key]
                        reserve: modelData.type === "file" ? 270 : 176
                        name: modelData.label
                        error: win.pluginSettingErrors[modelData.key] || pluginPage.errs.rows[modelData.key] || ""
                        note: modelData.type === "secret" && ErrorText.pluginSecret(win.pluginKeyring)
                              && (win.pluginKeyring === "retry" || SP.held(win.pluginSettingsValues[modelData.key]))
                              ? ErrorText.pluginSecret(win.pluginKeyring).text : ""
                        desc: modelData.type === "slider" && pluginSlider.visible
                              ? String(Math.round(pluginSlider.shown * 100) / 100) : ""
                        descRoom: modelData.type === "slider"
                        visible: modelData.type !== "list" && !pluginPage.failed
                                 && AS.rowShown(modelData, win.pageValues, win.pluginSettingsSchema)
                                 && (modelData.type !== "action" || (PluginUi && PluginUi.has(win.pluginSettingsFor)))
                        Skeleton {
                            objectName: "pageSkeleton_" + pluginField.modelData.key
                            readonly property Item stand: ({ toggle: pluginToggle, select: pluginSelect, slider: pluginSlider,
                                                             text: pluginInput, url: pluginInput, secret: pluginInput,
                                                             file: pluginFile })[pluginField.modelData.type] || null
                            visible: pluginPage.loading && stand !== null
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            width: stand ? Math.max(stand.width, stand === pluginSelect ? Theme.sp(90) : 0) : 0
                            height: stand ? stand.height : 0
                            radius: stand === pluginInput ? Theme.radii.medium : Math.min(Theme.radii.small, height / 2)
                        }
                        SToggle {
                            id: pluginToggle
                            objectName: "pluginToggle_" + pluginField.modelData.key
                            visible: pluginField.modelData.type === "toggle" && !pluginPage.loading
                            checked: pluginField.val === true
                            onToggled: (v) => win.pageSet("s:" + pluginField.modelData.key, v)
                        }
                        SSelect {
                            id: pluginSelect
                            visible: pluginField.modelData.type === "select" && !pluginPage.loading
                            options: pluginField.modelData.options || []
                            value: String(pluginField.val === undefined ? "" : pluginField.val)
                            onPicked: (v) => win.pageSet("s:" + pluginField.modelData.key, v)
                        }
                        SSlider {
                            id: pluginSlider
                            visible: pluginField.modelData.type === "slider" && !pluginPage.loading
                            from: pluginField.modelData.from === undefined ? 0 : pluginField.modelData.from
                            to: pluginField.modelData.to === undefined ? 1 : pluginField.modelData.to
                            step: pluginField.modelData.step === undefined ? 0 : pluginField.modelData.step
                            value: Number(pluginField.val === undefined ? 0 : pluginField.val)
                            onCommitted: (v) => win.pageSet("s:" + pluginField.modelData.key, v)
                        }
                        SInput {
                            id: pluginInput
                            objectName: "pluginInput_" + pluginField.modelData.key
                            visible: (pluginField.modelData.type === "text" || pluginField.modelData.type === "url"
                                      || pluginField.modelData.type === "secret") && !pluginPage.loading
                            readonly property bool secret: pluginField.modelData.type === "secret"
                            echoMode: secret ? TextInput.Password : TextInput.Normal
                            held: secret && SP.held(win.pluginSettingsValues[pluginField.modelData.key])
                            text: secret ? String(SP.get(win.pageDraft, "s:" + pluginField.modelData.key, ""))
                                  : String(pluginField.val === undefined ? "" : pluginField.val)
                            placeholder: pluginField.modelData.placeholder
                                         || (pluginField.modelData.type === "url" ? "https://example.com" : "")
                            onEdited: (v) => win.pageType("s:" + pluginField.modelData.key, v, held)
                            onEntered: win.applyPage()
                        }
                        Row {
                            id: pluginFile
                            visible: pluginField.modelData.type === "file" && !pluginPage.loading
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
                                onPicked: (v) => win.pageSet("s:" + pluginField.modelData.key, v)
                            }
                        }
                        SBtn {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            visible: pluginField.modelData.type === "action"
                            label: "Run"
                            onClicked: {
                                PluginUi.invokeAction(win.pluginSettingsFor,
                                                      pluginField.modelData.key)
                                win.fetchPluginSettings()
                            }
                        }
                    }
                }
                SRow {
                    objectName: "pageStatus"
                    visible: name !== "" || error !== ""
                    name: win.pagePhase === "checking" ? AS.status(win.pluginSettingsPlugin, "checking", null) : ""
                    error: win.pageResult ? pluginPage.errs.status : ""
                    Item { }
                }
                Repeater {
                    model: win.pluginPageRows.settings ? win.pluginSettingsSchema.filter((f) => f.type === "list") : []
                    Column {
                        id: listBlock
                        required property var modelData
                        readonly property var list: win.pluginSettingsValues[modelData.key] || []
                        readonly property bool folders: SrcList.picksFolder(modelData)
                        width: parent ? parent.width : 0
                        visible: !pluginPage.failed
                        SHeading { title: listBlock.modelData.label }
                        Repeater {
                            model: pluginPage.loading
                                   ? Math.min(12, ((win.pageShapes[win.pluginSettingsFor] || {})["list:" + listBlock.modelData.key]) ?? 1) : 0
                            Column {
                                required property int index
                                width: parent ? parent.width : 0
                                Item { width: 1; height: SrcList.gapBefore(parent.index) ? Theme.sectionH(34) : 0 }
                                SkeletonRow {
                                    objectName: "listSkeleton"
                                    reserve: 120
                                    controlWidth: listRemoveSize.implicitWidth
                                    controlHeight: listRemoveSize.implicitHeight
                                    SBtn { id: listRemoveSize; visible: false; label: "Remove" }
                                }
                                Repeater {
                                    model: SrcList.entryRows(listBlock.modelData)
                                    SkeletonRow { required property var modelData; name: modelData.label; nameBar: 0; descBar: 0
                                                  controlWidth: Theme.sp(150); controlHeight: Theme.sp(24) + Theme.inset("input", "top") + Theme.inset("input", "bottom") }
                                }
                            }
                        }
                        Repeater {
                            model: pluginPage.loading ? [] : SrcList.rows(listBlock.modelData, listBlock.list, win.entryStates, win.entriesChecking)
                            Column {
                                id: entryBlock
                                required property var modelData
                                required property int index
                                readonly property var entry: SP.listShown(win.pageDraft, listBlock.modelData.key, listBlock.list)
                                                                 .find((e) => e.key === modelData.key) || ({})
                                width: parent ? parent.width : 0
                                Item { width: 1; height: SrcList.gapBefore(entryBlock.index) ? Theme.sectionH(34) : 0 }
                                SRow {
                                    objectName: "listEntry_" + entryBlock.modelData.key
                                    name: entryBlock.modelData.title
                                    desc: entryBlock.modelData.value
                                    error: entryBlock.modelData.error
                                    reserve: 120
                                    SBtn { objectName: "listRemove_" + entryBlock.modelData.key
                                           anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                           label: "Remove"
                                           onClicked: win.setPluginList(listBlock.modelData.key,
                                                                        SrcList.removed(listBlock.list, entryBlock.modelData.key)) }
                                }
                                Repeater {
                                    model: SrcList.entryRows(listBlock.modelData)
                                    SRow {
                                        id: entryField
                                        required property var modelData
                                        name: modelData.label
                                        SInput {
                                            readonly property bool secret: entryField.modelData.type === "secret"
                                            readonly property string draftKey: SP.entryKey(listBlock.modelData.key,
                                                entryBlock.modelData.key, entryField.modelData.key)
                                            objectName: "listInput_" + entryBlock.modelData.key + "_" + entryField.modelData.key
                                            echoMode: secret ? TextInput.Password : TextInput.Normal
                                            held: secret && SP.held((SP.arr(listBlock.list).find((e) => e.key === entryBlock.modelData.key)
                                                                     || {})[entryField.modelData.key])
                                            text: secret ? String(SP.get(win.pageDraft, draftKey, ""))
                                                  : String(entryBlock.entry[entryField.modelData.key] || "")
                                            onEdited: (v) => win.pageType(draftKey, v, held)
                                            onEntered: win.applyPage()
                                        }
                                    }
                                }
                            }
                        }
                        Repeater {
                            model: win.entryDraftOpen && !listBlock.folders ? listBlock.modelData.items : []
                            SRow {
                                id: draftField
                                required property var modelData
                                name: modelData.label
                                SInput {
                                    objectName: "listDraft_" + draftField.modelData.key
                                    echoMode: draftField.modelData.type === "secret" ? TextInput.Password : TextInput.Normal
                                    placeholder: draftField.modelData.placeholder || ""
                                    text: String(win.entryDraft[draftField.modelData.key] || "")
                                    onEdited: (v) => win.entryDraft = Object.assign({}, win.entryDraft, { [draftField.modelData.key]: v })
                                    onEntered: win.addEntryDraft(listBlock.modelData, listBlock.list)
                                }
                            }
                        }
                        SRow {
                            name: ""
                            reserve: listAddRow.width + Theme.gap(16)
                            Row {
                                id: listAddRow
                                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.gap(8)
                                SBtn { objectName: "listCancel_" + listBlock.modelData.key
                                       visible: win.entryDraftOpen && !listBlock.folders; label: "Cancel"
                                       onClicked: { win.entryDraftOpen = false; win.entryDraft = ({}) } }
                                SBtn { objectName: "listAdd_" + listBlock.modelData.key
                                       visible: !win.entryDraftOpen || listBlock.folders
                                       label: listBlock.modelData.add || "Add"
                                       onClicked: listBlock.folders
                                                  ? Portal.openFolder("list-add:" + listBlock.modelData.key, listBlock.modelData.items[0].label)
                                                  : win.entryDraftOpen = true }
                                SBtn { objectName: "listAddDraft_" + listBlock.modelData.key
                                       visible: win.entryDraftOpen && !listBlock.folders; label: "Add"; accent: true
                                       enabled: String(win.entryDraft[listBlock.modelData.items[0].key] || "").trim().length > 0
                                       onClicked: win.addEntryDraft(listBlock.modelData, listBlock.list) }
                            }
                        }
                    }
                }
                Repeater {
                    model: win.pluginStreams ? 1 : 0
                    Column {
                        id: pluginPageQuality
                        readonly property var picked: SP.quality(win.pageDraft, win.pluginQualityPicked)
                        width: parent ? parent.width : 0
                        SRow {
                            name: "Sample rate"
                            SSelect {
                                objectName: "sourceSampleRate"
                                options: win.sampleRateOptions
                                value: String(pluginPageQuality.picked.sampleRate || "")
                                onPicked: (v) => win.pageSet("q:sampleRate", v === "" ? "" : Number(v))
                            }
                        }
                        SRow {
                            name: "Bit depth"
                            SSelect {
                                objectName: "sourceBitDepth"
                                options: win.bitDepthOptions
                                value: String(pluginPageQuality.picked.bitDepth || "")
                                onPicked: (v) => win.pageSet("q:bitDepth", v === "" ? "" : Number(v))
                            }
                        }
                        SRow {
                            name: "Lossless"
                            SSelect {
                                objectName: "sourceLossless"
                                options: win.losslessOptions
                                value: pluginPageQuality.picked.lossless === undefined ? ""
                                       : pluginPageQuality.picked.lossless ? "on" : "off"
                                onPicked: (v) => win.pageSet("q:lossless", v === "" ? "" : v === "on")
                            }
                        }
                    }
                }
                LibrarySection {
                    id: pageLibrary
                    visible: win.pluginPageRows.library && parent.on
                    prefix: "source"
                    plugin: win.pluginSettingsPlugin
                    quiet: { const r = win.pageResult || win.sourceAccounts[win.pluginSettingsFor]; return !!r && r.ok === false }
                    mode: SP.get(win.pageDraft, "libMode", win.libraryModeOf(win.pluginSettingsFor))
                    chosen: SP.get(win.pageDraft, "chosen", win.chosenOf(win.pluginSettingsFor))
                    libraries: SP.get(win.pageDraft, "libraries", win.librariesOf(win.pluginSettingsFor))
                    status: AS.libraryStatus(win.importOf(win.pluginSettingsFor), win.pluginSettingsPlugin ? win.pluginSettingsPlugin.name : "")
                    checks: !!win.pluginSettingsPlugin && win.pluginSettingsPlugin.kind === "page"
                    onCheck: win.startImport(win.pluginSettingsFor, "new")
                    onModePicked: (v) => win.pageSet("libMode", v)
                    onChosenPicked: (c) => win.pageSet("chosen", c)
                    onLibrariesPicked: (p) => win.pageSet("libraries", p)
                    onStop: win.stopImport(win.pluginSettingsFor)
                }
                SRow {
                    visible: win.pluginPageRows.settings && PG.scrobbles(win.pluginSettingsPlugin) && parent.on
                    name: "Scrobbling"
                    SToggle {
                        objectName: "pluginScrobbling_" + win.pluginSettingsFor
                        checked: SP.get(win.pageDraft, "scrobbling", PG.checked(win.pluginSettingsPlugin, "scrobbling"))
                        onToggled: (v) => win.pageSet("scrobbling", v)
                    }
                }
                }
                Item { width: 1; height: Theme.sectionH(34); visible: removeRow.visible }
                SRow {
                    id: removeRow
                    visible: win.tab === "sources" && ST.canRemove(win.pluginList, win.pluginSettingsPlugin)
                    name: ""
                    reserve: pluginRemove.width + Theme.gap(16)
                    SBtn { id: pluginRemove; objectName: "pluginRemove"; danger: true; label: "Remove"
                           anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                           onClicked: win.removeInstance(win.pluginSettingsPlugin) }
                }
                Item { width: 1; height: Theme.sectionH(34)
                       visible: win.pluginPageRows.about && (win.pluginStreams || win.pluginPageRows.copies
                                                              || (win.pluginPageRows.settings && win.pluginSettingsSchema.length > 0)) }
                SRow {
                    visible: win.pluginPageRows.about
                    name: "Version"
                    SValue { objectName: "pluginVersion"; text: win.pluginSettingsPlugin ? win.pluginSettingsPlugin.version || "" : "" }
                }
                SRow {
                    visible: win.pluginPageRows.author
                    name: "Author"
                    SValue { objectName: "pluginAuthor"; text: win.pluginSettingsPlugin ? win.pluginSettingsPlugin.author || "" : "" }
                }
                SRow {
                    visible: win.pluginPageRows.about && win.pluginSettingsPlugin.devFolder === true
                    name: "Folder"
                    desc: win.pluginSettingsPlugin ? win.pluginSettingsPlugin.dir || "" : ""
                    Item { }
                }
                SRow {
                    visible: win.pluginPageRows.about
                    name: ""
                    desc: win.exported ? "Exported" : ""
                    error: win.exportError
                    reserve: pluginPageActions.width + Theme.gap(16)
                    Row {
                        id: pluginPageActions
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(8)
                        SBtn { objectName: "pluginReload"; label: "Reload"
                               visible: !!win.pluginSettingsPlugin && win.pluginSettingsPlugin.devFolder === true
                               onClicked: sidecar.rpc("plugins/reload", { id: win.pluginSettingsFor }, () => sidecar.rescanPlugins()) }
                        SBtn { objectName: "pluginEdit"; label: "Edit…"
                               visible: !!win.pluginSettingsPlugin && !!win.pluginSettingsPlugin.definition
                               onClicked: win.editPlugin(win.pluginSettingsPlugin.id) }
                        SBtn { objectName: "pluginExport"; label: "Export…"
                               onClicked: win.exportPlugin(win.pluginSettingsPlugin) }
                        SBtn { objectName: "pluginUninstall"; danger: true
                               label: win.pluginSettingsPlugin && win.pluginSettingsPlugin.devFolder ? "Remove" : "Uninstall"
                               visible: win.pluginPageRows.uninstall
                               onClicked: win.uninstallPlugin(win.pluginSettingsPlugin) }
                    }
                }
            } }

            PageLoader { id: wizLoader; sheetPage: true; shown: win.sheet === "addSource"; sourceComponent: ActionsPage {
                id: wizPage
                width: col.width
                actions: wizActions
                readonly property string step: !win.wiz ? "" : win.wiz.inline && win.wiz.step === "connect" ? "source" : win.wiz.step
                readonly property var p: win.wizPlugin
                readonly property string role: win.wiz ? win.wiz.as || "source" : "source"
                readonly property var errs: AS.connectErrors(p, win.wizResult, win.pluginSettingsValues,
                                                             AS.connectRows(win.pluginSettingsSchema, p ? p.connect : [])
                                                               .filter((f) => AS.rowShown(f, win.pluginSettingsValues, win.pluginSettingsSchema))
                                                               .map((f) => f.key))
                SRow {
                    themeKey: "addSourceSheet"
                    themeLabel: "Add source"
                    name: wizPage.step === "source" || !wizPage.p ? (wizPage.role === "scrobbler" ? "Add scrobbler" : "Add source")
                                                                  : wizPage.p.name
                    reserve: wizActions.width + Theme.gap(16)
                    Row {
                        id: wizActions
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(8)
                        SBtn { objectName: "wizBack"; visible: wizPage.step !== "source"; label: "Back"
                               onClicked: {
                                   const b = AS.back(win.wiz.steps, wizPage.step)
                                   if (b === "source") { win.cancelWizard(); win.addSource("") } else win.goStep(b)
                               } }
                        SBtn { objectName: "wizCancel"; label: "Cancel"; onClicked: win.cancelWizard() }
                        SBtn { objectName: "wizAllow"; visible: wizPage.step === "permissions"
                               label: "Allow"; danger: true; onClicked: win.allowSource() }
                        SBtn { objectName: "wizAddAnyway"; visible: wizPage.step === "connect" && AS.addAnyway(win.wizResult)
                               label: "Add anyway"; onClicked: win.wizFlush(() => win.goStep(AS.next(win.wiz.steps, "connect"))) }
                        SBtn { objectName: "wizTryHttp"; visible: wizPage.step === "connect" && !!win.wizGuess && AS.addAnyway(win.wizResult)
                                   && win.wizPhase !== "checking"
                               label: "Try http://"
                               onClicked: {
                                   const sk = (wizPage.p.permissions || {}).server
                                   win.wizTyped = Object.assign({}, win.wizTyped, { [sk]: win.wizGuess.http })
                                   win.wizGuess = null
                                   win.checkSource()
                               } }
                        SBtn { objectName: "wizNext"; visible: wizPage.step === "connect"; label: AS.connectAction(wizPage.p); accent: true
                               enabled: win.wizPhase !== "checking" && win.wizPhase !== "approving"; onClicked: win.checkSource() }
                        SBtn { objectName: "wizAlsoNext"; visible: wizPage.step === "also"; accent: true
                               label: AS.next(win.wiz ? win.wiz.steps : [], "also") ? "Next" : "Done"
                               onClicked: win.goStep(AS.next(win.wiz.steps, "also")) }
                        SBtn { objectName: "wizOrderNext"; visible: wizPage.step === "order"; label: "Next"; accent: true
                               onClicked: win.goStep(AS.next(win.wiz.steps, "order")) }
                        SBtn { objectName: "wizLibraryNext"; visible: wizPage.step === "library"; accent: true
                               label: AS.next(win.wiz ? win.wiz.steps : [], "library") ? "Next" : "Done"
                               onClicked: win.goStep(AS.next(win.wiz.steps, "library")) }
                        SBtn { objectName: "wizSendNext"; visible: wizPage.step === "send"; accent: true
                               label: AS.next(win.wiz ? win.wiz.steps : [], "send") ? "Next" : "Done"
                               onClicked: win.goStep(AS.next(win.wiz.steps, "send")) }
                        SBtn { objectName: "wizDone"; visible: wizPage.step === "try"; label: "Done"; accent: true
                               onClicked: win.finishWizard() }
                    }
                }
                StepTrail {
                    objectName: "wizTrail"
                    steps: wizPage.step === "source" || !win.wiz ? [] : AS.trail(win.wiz.steps, wizPage.role)
                    current: wizPage.step
                }

                Column {
                    width: parent.width
                    visible: wizPage.step === "source"
                    SRow {
                        visible: AS.searchShown(win.pluginList, wizPage.role)
                        name: "Search"
                        SInput { objectName: "wizSearch"; text: win.wizQuery; onEdited: (v) => win.wizQuery = v }
                    }
                    Repeater {
                        model: wizPage.step === "source" ? AS.groups(win.pluginList, win.wizQuery, wizPage.role) : []
                        Column {
                            id: wizGroup
                            required property var modelData
                            width: parent.width
                            SHeading { title: wizGroup.modelData.title }
                            Repeater {
                                model: wizGroup.modelData.items
                                Column {
                                    id: entryRow
                                    required property var modelData
                                    width: parent.width
                                    readonly property var plugin: win.pluginList.find((x) => x.id === modelData.id) || null
                                    readonly property var inl: modelData.act === "steps" || modelData.act === "further"
                                                               ? AS.inline(entryRow.plugin) : null
                                    readonly property var draft: win.inlineDraft[modelData.id] || ({})
                                    readonly property bool mine: !!win.wiz && win.wiz.inline === true && win.wiz.id === modelData.id
                                    function addIt() {
                                        if (entryRow.inl) win.addInline(entryRow.modelData.id)
                                        else win.pickSource(entryRow.modelData.id, entryRow.modelData)
                                    }
                                    function addUntried() {
                                        const now = entryRow.modelData.id + "\n" + JSON.stringify(win.inlineDraft[entryRow.modelData.id] || {})
                                        if (!(win.wiz && win.wiz.tried === now)) entryRow.addIt()
                                    }
                                    function boxTyped(key, text) { win.inlineSet(entryRow.modelData.id, key, text) }
                                    function boxCommitted(index, key, v) {
                                        win.inlineSet(entryRow.modelData.id, key, v)
                                        if (v && index === 0) entryRow.addUntried()
                                    }
                                    function boxEntered() {
                                        if (String(entryRow.draft[entryRow.inl.rows[0].key] || "").trim()) entryRow.addUntried()
                                    }
                                    readonly property var first: entryRow.inl ? entryRow.inl.rows[0] : null
                                    readonly property bool picks: !!first && first.pick === "folder"
                                    SRow {
                                        id: entrySRow
                                        objectName: "wizEntry_" + entryRow.modelData.id
                                        name: entryRow.modelData.name
                                        desc: !entryRow.inl ? entryRow.modelData.word
                                              : entryRow.mine && !(win.wizResult && !win.wizResult.ok)
                                                ? AS.status(entryRow.plugin, win.wizPhase, win.wizResult) : ""
                                        error: entryRow.mine && !!win.wizResult && !win.wizResult.ok
                                               ? AS.status(entryRow.plugin, win.wizPhase, win.wizResult) : ""
                                        reserve: entryCtl.width + Theme.gap(16)
                                        Row {
                                            id: entryCtl
                                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                            spacing: Theme.gap(8)
                                            SInput {
                                                id: firstBox
                                                objectName: entryRow.first ? "wizInlineInput_" + entryRow.modelData.id + "_" + entryRow.first.key : ""
                                                visible: !!entryRow.first
                                                anchors.right: undefined
                                                width: Theme.sp(180)
                                                echoMode: entryRow.first && entryRow.first.type === "secret" ? TextInput.Password : TextInput.Normal
                                                text: entryRow.first ? String(entryRow.draft[entryRow.first.key] || "") : ""
                                                placeholder: entryRow.first ? entryRow.first.placeholder || "" : ""
                                                onTextChanged: if (entryRow.first) entryRow.boxTyped(entryRow.first.key, firstBox.text)
                                                onCommitted: (v) => entryRow.boxCommitted(0, entryRow.first.key, v)
                                                onEntered: entryRow.boxEntered()
                                            }
                                            SBtn {
                                                objectName: "wizInlinePick_" + entryRow.modelData.id
                                                visible: entryRow.picks
                                                anchors.verticalCenter: parent.verticalCenter
                                                label: "Choose…"
                                                onClicked: Portal.openFolder("inline:" + entryRow.modelData.id, entryRow.first.label)
                                            }
                                            SBtn {
                                                id: entryAdd
                                                objectName: "wizAdd_" + entryRow.modelData.id
                                                anchors.verticalCenter: parent.verticalCenter
                                                label: entryRow.modelData.label
                                                enabled: !(entryRow.mine && win.wizPhase === "checking")
                                                onClicked: entryRow.addIt()
                                            }
                                        }
                                        under: Repeater {
                                            model: entryRow.inl ? entryRow.inl.rows.slice(1) : []
                                            Item {
                                                id: inlineRow
                                                required property var modelData
                                                required property int index
                                                objectName: "wizInline_" + entryRow.modelData.id + "_" + modelData.key
                                                visible: AS.rowAsked(index + 1, entryRow.mine ? win.wizResult : null, entryRow.draft,
                                                                     entryRow.inl.rows)
                                                width: entrySRow.width
                                                height: inlineInput.height
                                                InkText {
                                                    anchors.verticalCenter: parent.verticalCenter
                                                    x: Theme.inset("settings", "left") + Theme.markerColumn + Theme.gap(16)
                                                    text: inlineRow.modelData.label || ""
                                                    ink: "text"
                                                    step: Theme.typeOn ? "settingsLabel@13" : ""
                                                    font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily
                                                           weight: Theme.fw(Font.Normal, "settingsLabel@13") }
                                                }
                                                SInput {
                                                    id: inlineInput
                                                    objectName: "wizInlineInput_" + entryRow.modelData.id + "_" + inlineRow.modelData.key
                                                    anchors.rightMargin: Theme.inset("settings", "right") + entryAdd.width + entryCtl.spacing
                                                                         + (entryRow.picks ? entryCtl.spacing + entryCtl.children[1].width : 0)
                                                    width: firstBox.width
                                                    echoMode: inlineRow.modelData.type === "secret" ? TextInput.Password : TextInput.Normal
                                                    text: String(entryRow.draft[inlineRow.modelData.key] || "")
                                                    placeholder: inlineRow.modelData.placeholder || ""
                                                    onTextChanged: entryRow.boxTyped(inlineRow.modelData.key, inlineInput.text)
                                                    onCommitted: (v) => entryRow.boxCommitted(inlineRow.index + 1, inlineRow.modelData.key, v)
                                                    onEntered: entryRow.boxEntered()
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    SRow {
                        name: ""
                        reserve: wizFooter.width + Theme.gap(16)
                        Row {
                            id: wizFooter
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(8)
                            SBtn { objectName: "wizFromFile"
                                   label: "Install plugin…"
                                   onClicked: Portal.openFile("addsource-file", "Install plugin", "melo plugin", ["*.meloplugin"], false) }
                            SBtn { objectName: "wizNewPlugin"
                                   label: wizPage.role === "scrobbler" ? "Create scrobbler…" : "Create source…"
                                   onClicked: win.newPlugin(wizPage.role === "scrobbler" ? "scrobbler" : "") }
                        }
                    }
                }

                Column {
                    width: parent.width
                    visible: wizPage.step === "permissions"
                    Repeater {
                        model: wizPage.step === "permissions" && wizPage.p ? wizPage.p.warnings : []
                        SRow { required property var modelData; reserve: 0; warnings: [modelData]; Item { } }
                    }
                    Repeater {
                        model: wizPage.step === "permissions" ? PG.rows(wizPage.p) : []
                        SRow {
                            required property var modelData
                            name: modelData.name
                            SToggle { checked: PG.checked(wizPage.p, modelData.kind, modelData.action)
                                      onToggled: (v) => win.applyPluginGrant(wizPage.p, modelData.kind, v, modelData.action) }
                        }
                    }
                }

                Column {
                    width: parent.width
                    visible: wizPage.step === "connect"
                    Repeater {
                        model: wizPage.step === "connect" && wizPage.p
                               ? AS.connectRows(win.pluginSettingsSchema, wizPage.p.connect) : []
                        SRow {
                            id: connectRow
                            objectName: "wizRow_" + modelData.key
                            required property var modelData
                            readonly property var val: !modelData.draftOf
                                ? (modelData.key in win.wizTyped ? win.wizTyped[modelData.key]
                                   : modelData.prefill && !win.pluginSettingsValues[modelData.key] ? modelData.prefill
                                   : win.pluginSettingsValues[modelData.key])
                                : modelData.key in win.wizDraft ? win.wizDraft[modelData.key]
                                : AS.draftOf(win.pluginSettingsValues[modelData.draftOf])[modelData.key]
                            readonly property bool held: modelData.type === "secret" && SP.held(!modelData.draftOf
                                ? win.pluginSettingsValues[modelData.key]
                                : AS.draftOf(win.pluginSettingsValues[modelData.draftOf])[modelData.key])
                            readonly property var boxed: modelData.type !== "secret" ? val
                                : !modelData.draftOf ? win.wizTyped[modelData.key] : win.wizDraft[modelData.key]
                            function set(v) { if (modelData.draftOf) win.wizDraftSet(modelData.key, v); else win.wizSet(modelData.key, v) }
                            function typed(v) { if (modelData.draftOf) win.wizDraftSet(modelData.key, v, held); else win.wizType(modelData.key, v, held) }
                            visible: AS.rowShown(modelData, win.pluginSettingsValues, win.pluginSettingsSchema)
                            name: modelData.label
                            error: wizPage.errs.rows[modelData.key] || ""
                            reserve: modelData.pick === "folder" ? 270 : 176
                            SBtn {
                                objectName: "wizPick_" + connectRow.modelData.key
                                visible: connectRow.modelData.pick === "folder"
                                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                label: "Choose…"
                                onClicked: Portal.openFolder((connectRow.modelData.draftOf ? "wiz-draft:" : "wiz-folder:")
                                                             + connectRow.modelData.key, connectRow.modelData.label)
                            }
                            SInput {
                                objectName: "wizInput_" + connectRow.modelData.key
                                anchors.rightMargin: connectRow.modelData.pick === "folder" ? Theme.sp(90) : 0
                                visible: ["text", "url", "secret"].indexOf(connectRow.modelData.type) >= 0
                                echoMode: connectRow.modelData.type === "secret" ? TextInput.Password : TextInput.Normal
                                held: connectRow.held
                                text: String(connectRow.boxed === undefined ? "" : connectRow.boxed)
                                placeholder: connectRow.modelData.placeholder || ""
                                onEdited: (v) => connectRow.typed(v)
                                onEntered: win.checkSource()
                            }
                            SToggle { visible: connectRow.modelData.type === "toggle"; checked: connectRow.val === true
                                      onToggled: (v) => connectRow.set(v) }
                            SSelect { objectName: "wizSelect_" + connectRow.modelData.key
                                      visible: connectRow.modelData.type === "select"
                                      options: connectRow.modelData.options || []
                                      value: String(connectRow.val === undefined ? "" : connectRow.val)
                                      onPicked: (v) => connectRow.set(v) }
                        }
                    }
                    SRow {
                        visible: !!wizPage.p && win.pluginSettingsSchema.some((f) => f.perProfile && (wizPage.p.connect || []).indexOf(f.key) >= 0)
                        name: "Profile"
                        desc: (win.uiGen, H.profileName(Settings.cookieProfile))
                        Item { }
                    }
                    SRow {
                        objectName: "wizStatus"
                        visible: name !== "" || error !== ""
                        name: win.wizResult && !win.wizResult.ok ? "" : AS.status(wizPage.p, win.wizPhase, win.wizResult)
                        error: wizPage.errs.status
                        Item { }
                    }
                }

                Column {
                    width: parent.width
                    visible: wizPage.step === "also"
                    SRow {
                        id: alsoRow
                        readonly property string other: AS.alsoRole(wizPage.role)
                        name: !wizPage.p ? "" : other === "scrobbler" ? "Send plays to " + wizPage.p.name : "Use " + wizPage.p.name + " as a source"
                        SToggle { objectName: "wizAlso"
                                  checked: !!wizPage.p && ST.onAs(wizPage.p, alsoRow.other)
                                  onToggled: (v) => win.switchRole(wizPage.p, AS.alsoRole(wizPage.role), v) }
                    }
                }

                Column {
                    width: parent.width
                    visible: wizPage.step === "order"
                    SRow {
                        id: wizOrder
                        name: "Order"
                        readonly property var choices: SL.orderChoices(win.pluginList, (win.uiGen, Settings.homeSource))
                        readonly property var stored: (win.uiGen, Settings.playOrder())
                        readonly property var ordered: SL.orderShown(stored, choices)
                        readonly property string mine: wizPage.p ? AS.sourceIds(wizPage.p)[0] || "" : ""
                        reserve: wizChips.width + wizArrows.width + Theme.gap(24)
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(8)
                            OrderChips {
                                id: wizChips
                                objectName: "wizOrder"
                                anchors.verticalCenter: parent.verticalCenter
                                maxWidth: wizOrder.width - Theme.inset("settings", "left") - Theme.markerColumn
                                          - wizOrder.nameWidth - wizArrows.width - Theme.gap(24)
                                ids: wizOrder.ordered
                                marked: wizOrder.mine
                                names: wizOrder.ordered.map((id) => wizOrder.choices.find((c) => c.id === id).name)
                                onMoved: (from, to) => Settings.setPlayOrder(SL.reordered(wizOrder.stored, wizOrder.choices, from, to))
                            }
                            Row {
                                id: wizArrows
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.gap(4)
                                SBtn { objectName: "wizEarlier"; glyph: "left"; label: "Earlier"
                                       onClicked: { const i = wizOrder.ordered.indexOf(wizOrder.mine)
                                                    if (i > 0) Settings.setPlayOrder(SL.reordered(wizOrder.stored, wizOrder.choices, i, i - 1)) } }
                                SBtn { objectName: "wizLater"; glyph: "right"; label: "Later"
                                       onClicked: { const i = wizOrder.ordered.indexOf(wizOrder.mine)
                                                    if (i >= 0 && i + 1 < wizOrder.ordered.length)
                                                        Settings.setPlayOrder(SL.reordered(wizOrder.stored, wizOrder.choices, i, i + 1)) } }
                            }
                        }
                    }
                }

                LibrarySection {
                    visible: wizPage.step === "library"
                    prefix: "wiz"
                    plugin: win.wizPlugin
                    mode: win.wiz && win.wiz.library ? win.wiz.library : "all"
                    chosen: win.wiz ? win.wiz.chosen || null : null
                    libraries: win.wiz ? win.wiz.libraries || null : null
                    onModePicked: (v) => win.setWiz({ library: v })
                    onChosenPicked: (c) => win.setWiz({ chosen: c })
                    onLibrariesPicked: (p) => win.setWiz({ libraries: p })
                }

                Column {
                    width: parent.width
                    visible: wizPage.step === "send"
                    Repeater {
                        model: wizPage.step === "send" && wizPage.p
                               ? win.scrobbleTargets.filter((t) => AS.sourceIds(wizPage.p).indexOf(t.source) >= 0) : []
                        ScrobblerRows { }
                    }
                }

                Column {
                    width: parent.width
                    visible: wizPage.step === "try"
                    onVisibleChanged: if (visible) {
                        tryInput.text = win.wiz && win.wiz.tryFirst ? win.wiz.tryFirst : ""
                        tryInput.textInput.forceActiveFocus()
                    }
                    SRow {
                        name: "Test search"
                        SInput { id: tryInput; objectName: "wizTry"; placeholder: "first light"
                                 onEntered: (v) => win.trySearch(v) }
                    }
                    Item {
                        objectName: "wizTryStatus"
                        readonly property string text: win.tryPhase === "error" ? "" : AS.tryStatus(win.tryPhase, win.tryRowsTotal, "")
                        readonly property string error: win.tryPhase === "error" ? win.tryError : ""
                        visible: text !== "" || error !== ""
                        x: Theme.inset("settings", "left") + Theme.markerColumn
                        width: parent.width - x - Theme.inset("settings", "right")
                        height: Math.max(tryLine.height, tryErr.visible ? tryErr.implicitHeight : 0) + Theme.gap(8)
                        InkText { id: tryLine
                                  visible: parent.error === ""
                                  text: parent.text; ink: "textDim"
                                  font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                        InlineError {
                            id: tryErr
                            namePrefix: "wizTry"
                            message: parent.error
                            actions: win.tryFix === "setup" ? [{ id: "Setup", label: win.wiz && win.wiz.steps.indexOf("connect") >= 0 ? "Back" : "Set up" }]
                                   : win.tryFix === "retry" ? [{ id: "Retry", label: "Retry" }] : []
                            width: Math.min(implicitWidth, parent.width)
                            height: implicitHeight
                            onTriggered: (id) => {
                                if (id === "Retry") win.trySearch(win.tryQuery)
                                else if (win.wiz.steps.indexOf("connect") >= 0) win.goStep("connect")
                                else { win.closeWizard(); win.openSourcePage(wizPage.p.id) }
                            }
                        }
                    }
                    Column {
                        x: Theme.inset("settings", "left") + Theme.markerColumn - Theme.inset("row", "left")
                        width: parent.width - x - Theme.inset("settings", "right") + Theme.inset("row", "right")
                        Repeater {
                            model: wizPage.step === "try" && win.tryPhase === "done" ? win.tryRows : []
                            ChannelTrackRow {
                                required property var modelData
                                objectName: "wizTryRow"
                                width: parent.width
                                compact: true
                                title: modelData.title || ""
                                byline: modelData.channel || modelData.artist || ""
                                duration: modelData.duration || 0
                                thumbnail: modelData.thumbnail || ""
                                canQueue: false
                                onActivated: Player.playTrackData(Names.playerTrack(modelData))
                            }
                        }
                    }
                }
            } }

            PageLoader { id: npLoader; sheetPage: true; shown: win.sheet === "newPlugin"; sourceComponent: ActionsPage {
                id: npPage
                width: col.width
                actions: npActions
                readonly property var d: win.np
                readonly property string step: d ? d.step : ""
                readonly property bool done: step === "done"
                readonly property bool last: !!d && step === NP.lastStep(d)
                SRow {
                    themeKey: "newPluginSheet"
                    themeLabel: "New plugin"
                    name: !npPage.d ? "" : npPage.done || npPage.d.editing
                          ? String(npPage.d.name).trim() + "  " + (win.npPlugin ? win.npPlugin.version : npPage.d.editing ? "" : "0.1.0")
                          : "New plugin"
                    error: npPage.done ? (win.npPlugin ? win.pluginStatus(win.npPlugin) : win.npError) : win.npError
                    reserve: npActions.width + Theme.gap(16)
                    Row {
                        id: npActions
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(8)
                        SBtn { objectName: "npBack"; visible: !npPage.done && NP.back(npPage.d || {}) !== ""; label: "Back"
                               onClicked: { win.npEdit({ step: NP.back(win.np) }); settingsFlick.contentY = 0 } }
                        SBtn { objectName: "npCancel"; visible: !npPage.done; label: "Cancel"; onClicked: win.cancelSheet() }
                        SBtn { objectName: "npNext"; visible: !npPage.done; accent: true; enabled: !win.npBusy
                               label: !npPage.last ? "Next" : npPage.d && npPage.d.editing ? "Save" : "Create"; onClicked: win.npNext() }
                        SBtn { objectName: "npOpenFolder"; visible: npPage.done; label: "Open folder"
                               onClicked: Qt.openUrlExternally(WindowCtl.fileUrl(win.np.dir)) }
                        SBtn { objectName: "npEditCode"; visible: npPage.done; label: "Edit code"
                               onClicked: win.editPluginCode(npPage.d.editing ? npPage.d.pluginId : npPage.d.id,
                                                             npPage.d.editing ? npPage.d.dir : npPage.d.dir + "/plugin") }
                        SBtn { objectName: "npReload"; visible: npPage.done && !npPage.d.editing; label: "Reload"
                               onClicked: sidecar.rpc("plugins/reload", { id: win.np.id }, () => sidecar.rescanPlugins()) }
                        SBtn { objectName: "npDone"; visible: npPage.done; accent: true; label: "Done"; onClicked: win.cancelSheet() }
                    }
                }
                StepTrail {
                    objectName: "npTrail"
                    steps: npPage.d ? NP.trail(npPage.d) : []
                    current: npPage.done ? "save" : npPage.step
                    onPicked: (step) => { if (!npPage.done) { win.npEdit({ step: step }); settingsFlick.contentY = 0 } }
                }

                Column {
                    width: parent.width
                    visible: npPage.step === "connect" && !!npPage.d && !npPage.d.editing
                    Repeater {
                        model: npPage.step === "connect" && npPage.d && !npPage.d.editing ? NP.ROLES : []
                        SRow {
                            id: roleRow
                            required property var modelData
                            required property int index
                            name: modelData[1]
                            error: roleRow.index === NP.ROLES.length - 1 ? win.npErr("roles", "") : ""
                            SToggle { objectName: "npRole_" + roleRow.modelData[0]
                                      checked: npPage.d.roles.indexOf(roleRow.modelData[0]) >= 0
                                      onToggled: (v) => { win.np = NP.toggleRole(win.np, roleRow.modelData[0], v); win.npError = "" } }
                        }
                    }
                }

                Column {
                    width: parent.width
                    visible: npPage.step === "connect" && !!npPage.d && !npPage.d.editing
                    SRow {
                        name: "Name"
                        error: win.npErr("name", npPage.d ? npPage.d.name : "")
                        SInput { objectName: "npName"; width: Theme.sp(220); text: npPage.d ? npPage.d.name : ""
                                 onEdited: (v) => win.npEdit({ name: v }); onEntered: win.npNext() }
                    }
                }

                Column {
                    width: parent.width
                    visible: npPage.step === "connect" && !!npPage.d
                    SRow {
                        name: "Network"
                        SSelect { objectName: "npNetwork"; options: NP.NETWORKS; value: npPage.d ? npPage.d.network : ""
                                  onPicked: (v) => win.npEdit({ network: v }) }
                    }
                    SRow {
                        visible: !!npPage.d && npPage.d.network === "hosts"
                        name: "Hosts"
                        error: win.npErr("hosts", npPage.d ? npPage.d.hosts : "")
                        reserve: Theme.sp(260) + Theme.gap(16)
                        SInput { objectName: "npHosts"; width: Theme.sp(260); text: npPage.d ? npPage.d.hosts : ""
                                 placeholder: "api.example.com *.example.com"
                                 onEdited: (v) => win.npEdit({ hosts: v.length - String(win.np.hosts || "").length > 1 ? NP.hostsTyped(v) : v })
                                 onCommitted: (v) => { const h = NP.hostsTyped(v); if (h !== String(win.np.hosts || "")) win.npEdit({ hosts: h }) }
                                 onEntered: win.npNext() }
                    }
                    SRow {
                        visible: !!npPage.d && npPage.d.network === "server"
                        name: "Default address"
                        error: win.npErr("address", npPage.d ? npPage.d.address : "")
                        reserve: Theme.sp(260) + Theme.gap(16)
                        SInput { objectName: "npAddress"; width: Theme.sp(260); text: npPage.d ? npPage.d.address || "" : ""
                                 onEdited: (v) => win.npEdit({ address: v })
                                 onEntered: win.npNext() }
                    }
                    SRow {
                        objectName: "npSignInAsked"
                        visible: !!npPage.d && npPage.d.network === "server" && !!win.npProbe && !!win.npProbe.r
                                 && NP.probeAddress(npPage.d) === win.npProbe.address && !!NP.signInAsked(win.npProbe.r)
                        name: "Sign-in asked"
                        reserve: askedVal.implicitWidth + Theme.gap(16)
                        slotWidth: askedVal.implicitWidth
                        SValue { id: askedVal; objectName: "npSignInAskedValue"; text: win.npProbe ? NP.signInAsked(win.npProbe.r) : "" }
                    }
                    SRow {
                        visible: !!npPage.d && npPage.d.network === "server"
                        name: "May be local"
                        SToggle { objectName: "npMayBeLocal"; checked: !!npPage.d && !!npPage.d.mayBeLocal
                                  onToggled: (v) => win.npEdit({ mayBeLocal: v }) }
                    }
                }

                Column {
                    width: parent.width
                    visible: npPage.step === "connect" && !!npPage.d
                    SRow {
                        name: "Sign-in"
                        SSelect { objectName: "npAuth"; options: NP.authsFor(npPage.d); value: npPage.d ? npPage.d.auth : ""
                                  onPicked: (v) => { win.npEdit({ auth: v }); win.npKick("check") } }
                    }
                    Column {
                        id: npBrowser
                        width: parent.width
                        visible: !!npPage.d && npPage.d.auth === "browser"
                        readonly property var names: win.npNames && win.npNames.r ? win.npNames.r : null
                        SRow {
                            name: "Site"
                            error: win.npErr("browserSite", "")
                            SSelect { objectName: "npBrowserSite"; options: npPage.d ? NP.siteChoices(npPage.d) : []
                                      value: npPage.d ? NP.browserSite(npPage.d) : ""
                                      onPicked: (v) => win.npEdit({ browserSite: v }) }
                        }
                        SRow {
                            objectName: "npBrowserRow"
                            name: "Browser"
                            error: !npBrowser.names ? "" : npBrowser.names.error ? npBrowser.names.error
                                   : npBrowser.names.allow ? "Reading " + Accounts.browserLabel(npBrowser.names.allow) + " is off." : ""
                            reserve: browserCtl.width + Theme.gap(16)
                            slotWidth: browserCtl.width
                            Row {
                                id: browserCtl
                                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.gap(8)
                                InkText { anchors.verticalCenter: parent.verticalCenter; ink: "textDim"
                                          text: Accounts.browserLabel((npBrowser.names && npBrowser.names.browser) || Settings.browser)
                                          font { pixelSize: Theme.fs(13, "settingsLabel"); family: Theme.fontFamily } }
                                SBtn { objectName: "npOpenSite"; label: "Open sign-in page"; enabled: !!npPage.d && !!NP.browserSite(npPage.d)
                                       onClicked: win.npOpenSite() }
                                SBtn { objectName: "npSignedIn"; accent: !npBrowser.names
                                       label: win.npNames && win.npNames.busy ? "Reading…" : npBrowser.names && npBrowser.names.allow ? "Allow" : "Signed in"
                                       enabled: !!npPage.d && !!NP.browserSite(npPage.d) && !(win.npNames && win.npNames.busy)
                                       onClicked: win.npSignedIn() }
                            }
                        }
                        Repeater {
                            model: npBrowser.names && npBrowser.names.names ? npBrowser.names.names : []
                            SRow {
                                id: nameRow
                                required property var modelData
                                readonly property bool picked: !!npPage.d && npPage.d.browserKey === modelData.name
                                                               && npPage.d.browserKind === modelData.kind
                                objectName: "npBrowserName_" + modelData.kind + "_" + modelData.name
                                name: modelData.name
                                reserve: nameCtl.width + Theme.gap(16)
                                slotWidth: nameCtl.width
                                Row {
                                    id: nameCtl
                                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                    spacing: Theme.gap(10)
                                    InkText { anchors.verticalCenter: parent.verticalCenter; ink: "textDim"; text: NP.kindWord(nameRow.modelData.kind)
                                              font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
                                    TextInput { id: maskSrc; visible: false }
                                    Text { anchors.verticalCenter: parent.verticalCenter; text: maskSrc.passwordCharacter.repeat(8)
                                           color: Theme.textDim; font { pixelSize: Theme.fs(11); family: "monospace" } }
                                    Item {
                                        width: Theme.glyph(12); height: Theme.glyph(12); anchors.verticalCenter: parent.verticalCenter
                                        Icon { anchors.centerIn: parent; visible: nameRow.picked; name: "check"; size: Theme.glyph(12); ink: "accent" }
                                    }
                                }
                                MouseArea { objectName: "npBrowserNameHit_" + nameRow.modelData.kind + "_" + nameRow.modelData.name
                                            parent: nameRow; anchors.fill: parent
                                            onClicked: { win.np = NP.pickName(win.np, nameRow.modelData); win.npError = ""; win.npKick("check") } }
                            }
                        }
                        SRow {
                            objectName: "npBrowserPick"
                            visible: !!npBrowser.names && !!npBrowser.names.names && !npBrowser.names.names.length
                            name: "Names"
                            SValue { text: "None"; ink: "textDim" }
                        }
                        SRow {
                            visible: !!win.npErr("browserKey", "") && !(npBrowser.names && npBrowser.names.names && npBrowser.names.names.length)
                            name: "Name"
                            error: win.npErr("browserKey", "")
                            SValue { text: "" }
                        }
                        SRow {
                            name: "Sends as"
                            SSelect { objectName: "npBrowserSend"; options: NP.BROWSER_SENDS; value: npPage.d ? npPage.d.browserSend : "cookie"
                                      onPicked: (v) => { win.npEdit({ browserSend: v }); win.npKick("check") } }
                        }
                        SRow {
                            visible: !!npPage.d && npPage.d.browserSend === "header"
                            name: "Header"
                            error: win.npErr("browserHeader", npPage.d ? npPage.d.browserHeader : "")
                            SInput { objectName: "npBrowserHeader"; width: Theme.sp(220); text: npPage.d ? npPage.d.browserHeader : ""
                                     onEdited: (v) => win.npEdit({ browserHeader: v }); onEntered: win.npNext() }
                        }
                        SRow {
                            visible: !!npPage.d && npPage.d.browserSend === "header"
                            name: "Prefix"
                            SInput { objectName: "npBrowserPrefix"; width: Theme.sp(220); text: npPage.d ? npPage.d.browserPrefix : ""
                                     onEdited: (v) => win.npEdit({ browserPrefix: v }); onEntered: win.npNext() }
                        }
                    }
                    NpRequest { visible: !!npPage.d && npPage.d.auth === "login"; at: "login"; step: "signin" }
                    NpTryRow { visible: !!npPage.d && npPage.d.auth === "login"; step: "signin" }
                    NpTree { step: "signin"; visible: !!npPage.d && npPage.d.auth === "login" && !!r && !!r.tree }
                    NpField { visible: !!npPage.d && npPage.d.auth === "login"; name: "Token"; step: "signin"; field: "loginToken"; at: "np"
                              path: npPage.d ? npPage.d.loginToken : "" }
                    SRow {
                        visible: !!npPage.d && NP.authSends(npPage.d)
                        name: "Sends as"
                        SSelect { options: NP.SENDS; value: npPage.d ? npPage.d.sendAs : "header"; onPicked: (v) => win.npEdit({ sendAs: v }) }
                    }
                    SRow {
                        visible: !!npPage.d && NP.authSends(npPage.d)
                        name: "Name"
                        error: win.npErr("authName", npPage.d ? npPage.d.authName : "")
                        SInput { width: Theme.sp(220); text: npPage.d ? npPage.d.authName : ""
                                 onEdited: (v) => win.npEdit({ authName: v }); onEntered: win.npNext() }
                    }
                    SRow {
                        visible: !!npPage.d && NP.authSends(npPage.d)
                        name: "Value"
                        error: win.npErr("authValue", npPage.d ? npPage.d.authValue : "")
                        reserve: Theme.sp(260) + Theme.gap(16)
                        SInput { width: Theme.sp(260); text: npPage.d ? npPage.d.authValue : ""
                                 onEdited: (v) => win.npEdit({ authValue: v }); onEntered: win.npNext() }
                    }
                    SHeading { objectName: "npTestSignIn"; title: "Test sign-in"; visible: NP.testValuesShown(npPage.d) }
                    SRow {
                        objectName: "npTestServerRow"
                        visible: NP.testServerShown(npPage.d)
                        name: "Test server"
                        reserve: testCtl.width + Theme.gap(16)
                        slotWidth: testCtl.width
                        Row {
                            id: testCtl
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(8)
                            SSelect { objectName: "npTestServer"; anchors.right: undefined
                                      visible: !!npPage.d && !!String(npPage.d.address || "").trim()
                                      options: NP.TEST_SERVERS; value: npPage.d && npPage.d.testOther ? "other" : "default"
                                      onPicked: (v) => { win.npEdit({ testOther: v === "other" }); win.npKick("check") } }
                            SInput { objectName: "npTrial_server"; anchors.right: undefined; width: Theme.sp(220)
                                     visible: NP.testServerBox(npPage.d)
                                     text: npPage.d && npPage.d.trial.server !== undefined ? npPage.d.trial.server : ""
                                     onEdited: (v) => { win.npEdit({ trial: Object.assign({}, win.np.trial, { server: v }) }); win.npKick("check") }
                                     onEntered: win.npNext() }
                        }
                    }
                    Repeater {
                        model: npPage.d ? NP.authRows(npPage.d) : []
                        SRow {
                            id: trialRow
                            required property var modelData
                            required property int index
                            name: modelData[1]
                            SInput { objectName: "npTrial_" + trialRow.modelData[0]; width: Theme.sp(220)
                                     echoMode: trialRow.modelData[2] ? TextInput.Password : TextInput.Normal
                                     text: npPage.d && npPage.d.trial[trialRow.modelData[0]] !== undefined ? npPage.d.trial[trialRow.modelData[0]] : ""
                                     onEdited: (v) => { win.npEdit({ trial: Object.assign({}, win.np.trial, { [trialRow.modelData[0]]: v }) }); win.npKick("check") }
                                     onEntered: win.npNext() }
                        }
                    }
                }

                NpListStep { step: "search" }
                NpListStep { step: "suggest" }

                Column {
                    id: npStream
                    width: parent.width
                    visible: npPage.step === "stream"
                    readonly property bool code: !!npPage.d && !NP.byRequest(npPage.d, "stream")
                    readonly property var r: win.npTry.stream ? win.npTry.stream.r : null
                    readonly property bool request: !!npPage.d && npPage.d.stream.form === "request"
                    readonly property var found: win.npProbe ? NP.foundOnServer(win.npProbe.r, "stream") : []
                    SRow {
                        name: "Stream"
                        SSelect { objectName: "npStreamForm"; options: NP.STREAM_FORMS.concat([{ label: "Code", value: "code" }])
                                  value: npStream.code ? "code" : npPage.d ? npPage.d.stream.form : "address"
                                  onPicked: (v) => { if (v === "code") win.npSet("code", { stream: "code" })
                                                     else { win.npSet("code", { stream: "request" }); win.npSet("stream", { form: v }) } } }
                    }
                    NpRequest { visible: npStream.request; at: "stream.request"; step: "stream"; greyed: npStream.code
                                found: npStream.found; timed: true }
                    NpFound { objectName: "npFound_stream.url"; visible: !npStream.request && npStream.found.length > 0
                              found: npStream.found; address: npPage.d ? npPage.d.stream.url : ""; step: "stream" }
                    SRow {
                        id: fromAnswer
                        objectName: "npFromAnswer"
                        readonly property var sr: win.npTry.search ? win.npTry.search.r : null
                        readonly property var choices: npPage.d && !npStream.request && !npStream.code && NP.byRequest(npPage.d, "catalogue")
                                                       && sr && sr.tree && (sr.kind || "json") === "json"
                                                       ? NP.answerAddresses(npPage.d, sr.tree, NP.heardAddress(npStream.r)) : []
                        visible: choices.length > 0
                        name: "From the answer"
                        reserve: Math.min(answerPick.implicitWidth, Theme.sp(300)) + Theme.gap(16)
                        slotWidth: Math.min(answerPick.implicitWidth, Theme.sp(300))
                        SSelect { id: answerPick; objectName: "npFromAnswer_pick"; width: Math.min(implicitWidth, Theme.sp(300))
                                  options: NP.foundChoices(fromAnswer.choices)
                                  value: NP.foundValue(fromAnswer.choices, npPage.d ? npPage.d.stream.url : "")
                                  onPicked: (v) => { if (v) { win.npSet("stream", { url: v }); win.npKick("stream") } } }
                    }
                    SRow {
                        id: npStreamRow
                        name: "Stream address"
                        enabled: !npStream.code
                        error: win.npErr("url:stream.url", npPage.d ? npPage.d.stream.url : "")
                        reserve: boxRoom + Theme.gap(16)
                        SInput { objectName: "npStreamUrl"; width: npStreamRow.boxRoom; text: npPage.d ? npPage.d.stream.url : ""
                                 placeholder: "Address"
                                 onEdited: (v) => win.npAddress("stream.url", "stream", v, v.length - String(win.np.stream.url || "").length > 1)
                                 onCommitted: (v) => { if (v.length) win.npAddress("stream.url", "stream", v, true) }
                                 onEntered: win.npNext() }
                    }
                    SRow {
                        id: streamMore
                        objectName: "npMore_stream.url"
                        visible: !npStream.request
                        enabled: !npStream.code
                        property bool more: false
                        name: "More\u2026"
                        Icon { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               name: "chevron"; size: Theme.glyph(12); ink: "textDim"
                               textAs: Theme.mark(streamMore.more ? "open" : "closed")
                               rotation: streamMore.more && !Theme.glyphIsText("chevron") ? 90 : 0 }
                        MouseArea { parent: streamMore; anchors.fill: parent; onClicked: streamMore.more = !streamMore.more }
                    }
                    NpTimeout { visible: !npStream.request && streamMore.more; enabled: !npStream.code; step: "stream" }
                    SRow {
                        name: "Live"
                        enabled: !npStream.code
                        SSelect { objectName: "npStreamLive"; options: NP.ONOFF; value: npPage.d ? npPage.d.stream.live : "off"
                                  onPicked: (v) => win.npSet("stream", { live: v, livePicked: true }) }
                    }
                    SRow {
                        name: "Test ID"
                        enabled: !npStream.code
                        SInput { objectName: "npTestId"; width: Theme.sp(260); text: npPage.d ? npPage.d.stream.testId : ""
                                 onEdited: (v) => { win.npSet("stream", { testId: v }); win.npKick("stream") }
                                 onEntered: win.npRun("stream") }
                    }
                    NpTryRow { step: "stream"; enabled: !npStream.code }
                    NpTree { step: "stream" }
                    Repeater {
                        model: npStream.request && !npStream.code ? NP.STREAM_FIELDS : []
                        NpField {
                            required property var modelData
                            name: modelData[1]
                            step: "stream"; field: modelData[0]; at: "stream"
                            path: npPage.d ? npPage.d.stream[modelData[0]] : ""
                        }
                    }
                }

                Column {
                    id: npScrobble
                    width: parent.width
                    visible: npPage.step === "scrobble"
                    readonly property bool code: !!npPage.d && !NP.byRequest(npPage.d, "scrobbler")
                    readonly property var r: win.npTry.scrobble ? win.npTry.scrobble.r : null
                    SRow {
                        name: "Scrobble"
                        SSelect { options: NP.MODES; value: npScrobble.code ? "code" : "request"
                                  onPicked: (v) => win.npSet("code", { scrobbler: v }) }
                    }
                    SHeading { title: "Plays" }
                    NpRequest { at: "played"; step: "scrobble"; answer: false; greyed: npScrobble.code; timed: true }
                    SRow {
                        name: "Many plays"
                        enabled: !npScrobble.code
                        error: win.npErr("many", npPage.d && npPage.d.many === "on" ? "on" : "")
                        SSelect { options: NP.ONOFF; value: npPage.d ? npPage.d.many : "off"; onPicked: (v) => win.npEdit({ many: v }) }
                    }
                    NpTryRow { step: "scrobble"; send: true; enabled: !npScrobble.code }
                    Repeater {
                        model: npScrobble.r && npScrobble.r.request ? [npScrobble.r.request].concat(npScrobble.r.also || []) : []
                        SRow {
                            required property var modelData
                            required property int index
                            objectName: "npPrepared" + (index ? "_" + index : "")
                            name: modelData.method + " " + modelData.url
                            desc: Object.keys(modelData.headers || {}).map((k) => k + ": " + modelData.headers[k])
                                  .concat(modelData.body ? [modelData.body] : []).join("\n")
                            Item { }
                        }
                    }
                    SHeading { title: "Now playing" }
                    NpRequest { at: "playing"; step: "scrobble"; answer: false; greyed: npScrobble.code }
                    SHeading { title: "Likes" }
                    NpRequest { at: "liked"; step: "scrobble"; answer: false; greyed: npScrobble.code }
                }

                Column {
                    id: npCheck
                    width: parent.width
                    visible: npPage.step === "connect" && !!npPage.d
                    SHeading { title: "Check" }
                    NpRequest {
                        at: "check.request"; step: "check"; timed: true
                        moreRows: Repeater {
                            model: NP.CHECK_FIELDS
                            NpField {
                                required property var modelData
                                name: modelData[1]
                                step: "check"; field: modelData[0]; at: "check"
                                showsWidth: Theme.sp(100); boxWidth: Theme.sp(180)
                                path: npPage.d ? npPage.d.check[modelData[0]] : ""
                                choices: win.npTry.check && win.npTry.check.r && win.npTry.check.r.tree
                                         && (win.npTry.check.r.kind || "json") === "json" ? NP.treePaths(win.npTry.check.r.tree) : null
                                readonly property var cr: win.npTry.check ? win.npTry.check.r : null
                                shows: !cr ? "" : modelData[0] === "account" ? String(cr.account || "") : modelData[0] === "server" ? String(cr.server || "")
                                       : cr.tree && path ? String(NP.readTree(cr.tree, path) === null ? "" : NP.readTree(cr.tree, path)) : ""
                            }
                        }
                    }
                    NpTryRow { step: "check" }
                    NpTree { step: "check" }
                }

                Column {
                    width: parent.width
                    visible: (npPage.step === "save" || npPage.done) && !!npPage.d
                    Repeater {
                        model: npPage.d && (npPage.step === "save" || npPage.done) ? NP.summary(npPage.d) : []
                        SRow {
                            required property var modelData
                            objectName: "npSummary"
                            name: modelData[0]
                            reserve: summaryValue.width + Theme.gap(16)
                            slotWidth: summaryValue.width
                            SValue { id: summaryValue; objectName: "npSummary_" + modelData[0]
                                     width: Math.min(implicitWidth, Theme.sp(300)); elide: Text.ElideRight; text: modelData[1] }
                        }
                    }
                }

                Column {
                    width: parent.width
                    visible: npPage.step === "save" && !!npPage.d && NP.codeRoles(npPage.d).length > 0
                    Repeater {
                        model: npPage.d ? npPage.d.roles : []
                        SRow {
                            id: codeRow
                            required property string modelData
                            name: (NP.ROLES.find((r) => r[0] === codeRow.modelData) || ["", codeRow.modelData])[1]
                            SSelect { visible: NP.CODE_ONLY.indexOf(codeRow.modelData) < 0; options: NP.MODES
                                      value: NP.byRequest(npPage.d, codeRow.modelData) ? "request" : "code"
                                      onPicked: (v) => win.npSet("code", { [codeRow.modelData]: v }) }
                            SValue { visible: NP.CODE_ONLY.indexOf(codeRow.modelData) >= 0
                                     text: NP.byRequest(npPage.d, codeRow.modelData) ? "Suggestions" : "Code" }
                        }
                    }
                }

                Column {
                    width: parent.width
                    visible: npPage.step === "save" && !!npPage.d && !npPage.d.editing
                    SRow {
                        objectName: "npFolder"
                        name: "Folder"
                        desc: npPage.d ? npPage.d.folder : ""
                        error: win.npErr("folder", "")
                        SBtn { objectName: "npChoose"
                               anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                               label: "Choose…"
                               onClicked: Portal.openFolder("new-plugin-folder", "New plugin") }
                    }
                }

                Column {
                    width: parent.width
                    visible: npPage.done
                    SRow {
                        objectName: "npMade"
                        name: "Folder"
                        desc: npPage.d && npPage.d.dir ? npPage.d.dir : ""
                        Item { }
                    }
                    Repeater {
                        model: win.npPlugin ? [["source", "Source"], ["scrobbler", "Scrobbler"]].filter((r) => r[0] === "scrobbler"
                                                ? ST.scrobbles(win.npPlugin) : ST.provides(win.npPlugin)) : []
                        SRow {
                            id: madeRole
                            required property var modelData
                            objectName: "npMadeAs_" + modelData[0]
                            name: modelData[1]
                            desc: ST.onAs(win.npPlugin, modelData[0]) ? "On" : "Off"
                            reserve: madeGear.width + Theme.gap(16)
                            SGear { id: madeGear; anchors.right: parent.right; onClicked: { const id = win.npPlugin.id; win.cancelSheet(); win.tab = "sources"; win.openSourcePage(id) } }
                        }
                    }
                }
            } }

            PageLoader { sheetPage: true; shown: win.sheet === "install"; sourceComponent: Column {
                width: col.width
                SRow {
                    themeKey: "pluginInstallSheet"
                    themeLabel: "Install plugin"
                    name: PI.title(win.installInfo)
                    reserve: installActions.width + Theme.gap(16)
                    Row {
                        id: installActions
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(8)
                        SBtn { objectName: "installCancel"; label: PI.cancel(win.installInfo); onClicked: win.cancelSheet() }
                        SBtn { objectName: "installGo"; label: PI.button(win.installInfo); accent: true
                               danger: PI.warnings(win.installInfo).length > 0
                               onClicked: win.confirmInstall() }
                    }
                }
                Repeater {
                    model: PI.rows(win.installInfo)
                    SRow { required property var modelData; name: modelData.label; SValue { text: modelData.value } }
                }
                Repeater {
                    model: PI.warnings(win.installInfo)
                    SRow { required property var modelData; reserve: 0; warnings: [modelData]; Item { } }
                }
            } }
        }
    }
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

    DropMenu { id: winMenu }
    property alias dropMenu: winMenu
    PromptDialog { id: winPrompt; objectName: "winPrompt" }
    ChoiceDialog { id: winChoice }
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
    function allThemesWindow() { return allThemesLoader.item }
    ColorPicker { id: colorPicker; objectName: "colorPicker"; peer: tintPickerWin }
    ColorPicker { id: tintPickerWin; objectName: "tintPicker"; single: true; transientParent: win; peer: colorPicker }
    EffectPicker { id: effectPicker; objectName: "effectPicker" }
    QtObject {
        id: bgFileDialog
        function open() {
            Portal.openFile("settings-bg", "Choose background image", "Images",
                            ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.bmp", "*.gif"], false)
        }
    }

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

    MouseArea {
        anchors.fill: parent
        z: 500
        visible: winMenu.visible
        onPressed: winMenu.close()
    }
    onActiveChanged: if (!active && winMenu.visible && !winMenu.held
                         && Date.now() - winMenu.openedAt > 200) winMenu.close()

    Connections {
        target: ThemeBackend
        function onThemeChanged() { if (win.visible) win.applyGlass() }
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
                            ["*.mp3", "*.opus", "*.ogg", "*.webm", "*.m4a", "*.flac", "*.wav", "*.wv", "*.aif", "*.aiff"], true)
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
            else if (tag.indexOf("preset-export:") === 0 && paths.length) {
                const kind = tag.slice("preset-export:".length)
                const r = StylePick.exportTo(ThemeBackend, kind, win.presetExportName || kind, paths[0])
                win.themeNoticeBad = r.bad
                win.themeNotice = r.notice
            }
            else if (tag === "preset-import" && paths.length)
                ThemeBackend.importPreset(paths[0])
            else if (tag === "new-plugin-folder" && paths.length && win.np)
                win.npEdit({ folder: NP.picked(win.np, paths[0]).folder })
            else if (tag === "plugin-load-folder" && paths.length)
                win.loadFolder(paths[0])
            else if (tag === "plugin-install" && paths.length)
                win.installFile(paths[0])
            else if (tag.indexOf("wiz-folder:") === 0 && paths.length)
                win.wizSet(tag.slice("wiz-folder:".length), paths[0])
            else if (tag.indexOf("inline:") === 0 && paths.length) {
                const id = tag.slice("inline:".length)
                const inl = AS.inline(win.pluginList.find((x) => x.id === id))
                if (inl) { win.inlineSet(id, inl.rows[0].key, paths[0]); win.addInline(id) }
            }
            else if (tag.indexOf("wiz-draft:") === 0 && paths.length)
                win.wizDraftSet(tag.slice("wiz-draft:".length), paths[0])
            else if (tag.indexOf("list-add:") === 0 && paths.length) {
                const f = win.pluginSettingsSchema.find((x) => x.key === tag.slice("list-add:".length))
                if (f) win.setPluginList(f.key, SrcList.added(win.pluginSettingsValues[f.key] || [], { [f.items[0].key]: paths[0] }))
            }
            else if (tag === "addsource-file" && paths.length) {
                win.installForWizard = true
                win.installFile(paths[0])
            }
            else if (tag === "plugin-export" && paths.length && win.exportDir) {
                const why = PluginFiles.exportPlugin(win.exportDir, paths[0])
                win.exportError = why
                win.exported = !why
                win.exportDir = ""
            }
            else if (tag === "peq-import" && paths.length)
                win.importParametric(paths[0])
        }
    }

    Shortcut { sequence: "Escape"; enabled: win.recordingAction === "" && !effectPicker.visible && win.contentItem.focus
               onActivated: { if (win.query.length) win.query = ""
                              else if (win.pageDrafts && win.sheet === "") win.cancelPage(); else win.visible = false } }
}
