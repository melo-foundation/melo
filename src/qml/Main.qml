import QtQuick
import QtQuick.Effects
import QtQuick.Window
import Qt5Compat.GraphicalEffects
import Melo 1.0
import "components"
import "components/appearance"
import "components/editor"
import "components/barstyles"
import "components/videoentries.js" as VideoEntries
import "components/closejobs.js" as CloseJobs
import "components/skeletonmodel.js" as SkeletonModel
import "components/searchmerge.js" as SearchMerge
import "components/searchfilters.js" as SearchFilters
import "components/searchnav.js" as SearchNav
import "components/shortcuts.js" as SC
import "components/videowanted.js" as VideoWanted
import "components/layoutstate.js" as LayoutState
import "components/appearance/themeprefs.js" as ThemePrefs
import "components/bgcontrols.js" as Bg
import "components/report.js" as Report
import "components/errortext.js" as ErrorText
import "components/playfail.js" as PlayFail
import "components/creatormenu.js" as CreatorMenu
import "components/creatorpage.js" as CreatorPage
import "components/shadows.js" as Shadows
import "components/sourcemenu.js" as SourceMenu
import "components/albumrun.js" as AlbumRun
import "components/names.js" as Names
import "components/downloads.js" as Dl
import "components/plugininstall.js" as PluginInstall
import "views"
import "."

Window {
    Item {
        id: tileBench
        visible: false
        width: 260; height: 230
        Timer {
            running: Qt.application.arguments.indexOf("--tilebench") >= 0
            interval: 12000; repeat: false
            onTriggered: {
                const i = Qt.application.arguments.indexOf("--tilebench")
                const n = parseInt(Qt.application.arguments[i + 1]) || 100
                const c = Qt.createComponent("components/MediaTile.qml")
                if (c.status !== Component.Ready) { console.warn("[tb] component:", c.errorString()); Qt.quit(); return }
                const made = []
                const t0 = Date.now()
                for (let k = 0; k < n; k++)
                    made.push(c.createObject(tileBench, ({ width: 260, height: 230,
                                                           title_: "x", meta_: "y" })))
                const t1 = Date.now()
                console.warn("[tb] built", made.length, "MediaTiles in", (t1 - t0) + "ms",
                             "=", ((t1 - t0) / Math.max(1, made.length)).toFixed(3) + "ms each")
                if (made.length > 0) {
                    let tally = ({}), roles = [], total = 0
                    function walk(o) {
                        if (!o) return
                        let t = String(o).split("(")[0].split("_QML")[0].replace(/QQuick/, "")
                        tally[t] = (tally[t] || 0) + 1; total++
                        if (t === "Surface" && o.role !== undefined) roles.push(String(o.role))
                        let k = o.children
                        if (k) for (let j = 0; j < k.length; j++) walk(k[j])
                    }
                    walk(made[0])
                    let out = ""
                    for (let key in tally) if (tally[key] > 1 || key.indexOf("Fill") >= 0
                                               || key === "Surface") out += key + "=" + tally[key] + " "
                    console.warn("[tb] one tile: objects=" + total + "  " + out)
                    console.warn("[tb] surface roles:", roles.join(", "))
                    let beside = 0
                    for (let j = 0; j < tileBench.children.length; j++)
                        if (tileBench.children[j].objectName === "surfaceShadow") beside++
                    console.warn("[tb] shadows beside the tiles:", beside, "of", made.length)
                }
                const t2 = Date.now()
                for (const m of made) if (m) m.destroy()
                console.warn("[tb] destroy queued in", (Date.now() - t2) + "ms")
                Qt.quit()
            }
        }
    }
    id: root
    property bool gridSnap: false
    function readGridSnap() { gridSnap = Settings.uiGet("gridSnap", false) === true }
    property string videoFit: "fill"
    function readVideoFit() { videoFit = String(Settings.uiGet("videoFit", "fill")) }
    Connections { target: Settings; function onChanged() { root.readGridSnap(); root.readVideoFit() } }
    function snapGrain(d) {
        const n = Math.round(d * 120); let a = n, b = 120
        while (b) { const t = a % b; a = b; b = t }
        return 120 / a
    }
    property bool dprSeen: false
    function pushDpr() {
        if (typeof WindowCtl === "undefined") return
        const d = WindowCtl.dprOf(root)
        if (d > 0) { GridUi.dpr = d; dprSeen = true }
    }
    function sizeStep() {
        if (!gridSnap || miniPlayer || typeof WindowCtl === "undefined") return 1
        if (visibility === Window.Maximized || visibility === Window.FullScreen) return 1
        const d = WindowCtl.dprOf(root)
        return d > 0 ? snapGrain(d) : 1
    }
    function applySizeStep() { if (isX11 && typeof WindowCtl !== "undefined") WindowCtl.setSizeStep(root, sizeStep()) }
    onMiniPlayerChanged: { applySizeStep(); recordLayout() }
    function snapSize() {
        applySizeStep()
        const g = sizeStep()
        if (g <= 1 || (isX11 && sysDragging)) return
        const w = Math.max(Math.ceil(minimumWidth / g) * g, Math.round(width / g) * g)
        const h = Math.max(Math.ceil(minimumHeight / g) * g, Math.round(height / g) * g)
        if (w !== width) width = w
        if (h !== height) height = h
    }
    Connections { target: root
        function onWidthChanged() { if (!root.dprSeen) root.pushDpr(); root.snapSize() }
        function onHeightChanged() { if (!root.dprSeen) root.pushDpr(); root.snapSize() } }
    onGridSnapChanged: snapSize()
    readonly property int gridGen: typeof WindowCtl !== "undefined" ? WindowCtl.dprGeneration : 0
    onGridGenChanged: { pushDpr(); snapSize() }
    width: 400
    height: 650
    readonly property int leastWidth: 384
    minimumWidth: miniPlayer ? 0 : leastWidth
    minimumHeight: miniPlayer ? 0 : 320
    visible: true
    color: "transparent"
    title: "melo"
    flags: Qt.Window | Qt.FramelessWindowHint
           | (Qt.platform.os === "windows" ? Qt.WindowSystemMenuHint | Qt.WindowMinMaxButtonsHint : 0)

    readonly property int barH: Math.max(Theme.bar(Theme.slotDoc("barMini:" + Theme.barMini, true).height || 77),
                                         Math.ceil(miniBar.settledHeight))
                                + (miniBar.framedWindow && !miniBar.shaped ? Math.round(frT + frB) : 0)
    function fitMiniHeight(h) {
        if (h > miniWin.maximumHeight) { miniWin.maximumHeight = h; miniWin.minimumHeight = h }
        else { miniWin.minimumHeight = h; miniWin.maximumHeight = h }
        if (typeof WindowCtl !== "undefined") WindowCtl.setNoEdgeTiling(miniWin, true)
    }
    onBarHChanged: fitMiniHeight(barH)
    function refitMiniWindow() { if (Math.round(miniWin.height) !== barH) miniWin.height = Qt.binding(() => root.barH) }
    readonly property int cornerRadius:
        root.visibility === Window.Maximized || root.visibility === Window.FullScreen
            ? 0 : Theme.windowRadius
    readonly property bool sysCorners: Qt.platform.os === "windows" && typeof WindowCtl !== "undefined"
                                       && WindowCtl.systemFrame
    readonly property bool sysRound: Theme.themeWindowRadius > 0 || Theme.themeWindowRadiusBottom > 0
    onSysRoundChanged: applySystemFrame()
    function applySystemFrame() { if (sysCorners) WindowCtl.setSystemFrame(root, mainTitle.maximizeButton, sysRound) }
    readonly property real topCornerRadius: framed && !Theme.borderTitle ? cornerRadius
                                          : Math.min(cornerRadius, (headTitle ? headH : mainTitle.height) / 2)
    readonly property int bottomCornerRadius:
        root.visibility === Window.Maximized || root.visibility === Window.FullScreen
            ? 0 : Theme.windowRadiusBottom
    readonly property bool isX11: Qt.platform.pluginName === "xcb"
    readonly property bool isWindows: Qt.platform.os === "windows"
    readonly property bool frameOff: (root.visibility === Window.Maximized || root.visibility === Window.FullScreen)
                                     && !Theme.borderMaximized
    readonly property real frL: frameOff ? 0 : Theme.borderLeft
    readonly property real frT: frameOff ? 0 : Theme.borderTop
    readonly property real frR: frameOff ? 0 : Theme.borderRight
    readonly property real frB: frameOff ? 0 : Theme.borderBottom
    readonly property real frTop: frameOff ? 0 : Theme.frameTopUntitled(frT)
    readonly property bool framed: frL > 0 || frT > 0 || frR > 0 || frB > 0
    readonly property bool frameDrawn: framed || (!frameOff && Theme.frameDepth > 0)
    readonly property bool barCard: playerBar.shownBacking === "floating"
    readonly property real barInL: borderInParts && barCard ? 0 : frL
    readonly property real barInR: borderInParts && barCard ? 0 : frR
    readonly property real barInB: borderInParts && barCard ? 0 : frB
    readonly property real barRingTop: borderInParts && !barCard ? frT : 0
    readonly property real upperFoot: borderInParts ? frB : 0
    readonly property real contentTop: Theme.borderTitle ? 0 : frTop
    readonly property real barFoot: shaped ? 0 : barInB
    readonly property real upperH: height - playerBar.settledHeight - barFoot - barRingTop
    readonly property real titleRadiusCap: framed && !Theme.borderTitle ? Math.max(0, cornerRadius - Math.max(frL, frT)) : cornerRadius
    readonly property bool headTitle: Theme.headerGroup === "all" || Theme.headerGroup === "titleSearch"
    readonly property bool headSearch: Theme.headerGroup !== "separate"
    readonly property bool headTabs: Theme.headerGroup === "all" || Theme.headerGroup === "searchTabs"
    readonly property real titleBandBottom: mainTitle.visible ? contentTop + mainTitle.height + (Theme.borderTitle ? frT : 0) + titleRuleRow.height : 0
    readonly property real headY: headTitle ? 0 : mainTitle.height + (Theme.borderTitle ? frT : 0) + titleRuleRow.height
    readonly property real headH: (headTitle ? mainTitle.height + titleRuleRow.height : 0) + searchBarRect.height + (headTabs ? tabsSlot.height : 0)
    readonly property real pageFoot: Theme.hasPage && Theme.pageCorners !== "none" ? bottomCornerRadius : 0
    readonly property real pageHead: Theme.hasPage && Theme.pageCorners === "all" ? cornerRadius : 0

    property bool showSearch: true
    onShowSearchChanged: if (!showSearch) searchInput.text = ""
    property bool miniPlayer: false
    readonly property Item themeGround: miniPlayer ? (miniVisWanted ? miniVisSlot : popupQueuePanel.themeGround) : null
    property bool ready: false
    Timer { running: !root.ready; interval: 500; onTriggered: root.ready = true }
    property real lastFullHeight: 600
    property real lastFullWidth: 900
    onReadyChanged: if (ready) applyBlur()
    onVisibilityChanged: {
        if (ready) applyBlur()
        applySizeStep()
        recordLayout()
        if (afterMaximized && root.visibility === Window.Maximized) runAfterMaximized()
    }
    property bool alwaysOnTop: false
    readonly property bool pinToggles: WindowCtl.pinMode === "kwin" || WindowCtl.pinMode === "flag"

    property bool fadeSnap: false
    Timer { id: fadeSnapTimer; interval: 250; onTriggered: root.fadeSnap = false }
    property bool sysDragging: false
    Binding { target: Theme; property: "held"; value: root.resizeFreeze }
    Binding { target: Theme; property: "maximized"
              value: !root.miniPlayer && (root.visibility === Window.Maximized || root.visibility === Window.FullScreen) }
    function holdFadeForDrag() { sysDragging = true }
    readonly property bool appFocused: WindowCtl.appActive
    readonly property bool fullFadeIdle:
        Theme.fadeMode === "focus" ? !appFocused
      : Theme.fadeMode === "hover" ? !effHovered
      : false
    readonly property bool miniFadeIdle:
        Theme.miniFadeMode === "focus" ? !appFocused
      : Theme.miniFadeMode === "hover" ? !effHovered
      : false
    property real hoverFade:
        fullFadeIdle && !sysDragging && !fadeSnap ? Theme.hoverOpacity : 1
    Behavior on hoverFade { NumberAnimation { duration: root.fadeSnap ? 0 : Theme.hoverFadeMs } }
    property real miniHoverFade:
        miniFadeIdle && !sysDragging && !fadeSnap ? Theme.miniHoverOpacity : 1
    Behavior on miniHoverFade { NumberAnimation { duration: root.fadeSnap ? 0 : Theme.hoverFadeMs } }
    HoverHandler { id: mainHover }
    PressAway { keep: (pos) => noticeStack.visible && noticeStack.hit("error", pos); onPressedAway: root.errorPressedAway() }

    property bool showFilters: false
    property var searchChoice: ({})
    readonly property bool musicSearch: Settings.homeSource === "ytmusic"
    readonly property var filterSources: (root.searchSources || [{ id: "youtube", name: "YouTube" }]).map((s) => {
        const p = root.pluginSources.find((x) => x.id === s.id)
        return SearchFilters.sourceOf({ id: s.id, name: s.name, search: p ? p.search : null }, root.musicSearch)
    })
    readonly property var filterRows: SearchFilters.rows(filterSources)
    readonly property var searchFilters: SearchFilters.chosen(searchChoice, filterRows)
    readonly property bool hasFilters: Object.keys(searchFilters).length > 0
    function chooseFilter(key, value) {
        const c = Object.assign({}, root.searchChoice)
        c[key] = value
        if (SearchFilters.undated(c)) { delete c.uploadDate; delete c.duration }
        root.searchChoice = c
    }
    function clearFilters() { root.searchChoice = ({}) }
    readonly property bool undatedSearch: SearchFilters.undated(searchChoice)
    function buildFilters() { return root.searchFilters }

    property string trackLayout: "grid"
    function changeTrackLayout(mode) {
        trackLayout = mode
        Settings.uiSet("library-layout", mode)
    }
    Connections {
        target: Settings
        function onLoadedChanged() { root.applySavedSettings() }
    }
    property bool firstFrameShown: false
    property var placeWhenFramed: null
    Connections {
        target: root
        enabled: !root.firstFrameShown
        function onFrameSwapped() {
            root.firstFrameShown = true
            if (root.placeWhenFramed) Qt.callLater(root.placeWhenFramed)
            root.repin()
        }
    }
    function repin() { if (alwaysOnTop) Qt.callLater(() => WindowCtl.setKeepAbove(root.alwaysOnTop)) }
    property bool miniPinFramed: false
    Connections {
        target: miniWin
        enabled: !root.miniPinFramed
        function onFrameSwapped() { root.miniPinFramed = true; root.repin() }
    }
    property var restorePlan: null
    property bool restoringMini: false
    property bool layoutRestored: false
    property bool quitting: false
    readonly property bool layoutRecording: layoutRestored && !quitting
    onClosing: (close) => {
        if (!root.closeWanted(close)) return
        root.quitting = true
        if (root.isWindows) Qt.callLater(Qt.quit)
    }
    Connections { target: Qt.application; function onAboutToQuit() { root.quitting = true } }
    Connections {
        target: miniWin
        function onClosing(close) {
            if (!root.closeWanted(close)) return
            if (root.isWindows) { root.quitting = true; Qt.callLater(Qt.quit) }
        }
    }
    property bool closeSettled: false
    function closeWanted(close) {
        const act = CloseJobs.onClose(String(Settings.uiGet("closeDuringJob", "ask")),
                                      !root.closeSettled && typeof BgJobs !== "undefined" && BgJobs.busy && !BgJobs.quitting)
        if (act === "close") return true
        close.accepted = false
        if (act === "background") root.finishInBackground()
        else if (act === "stop") root.stopJobsAndQuit()
        else root.askClose()
        return false
    }
    Loader { id: promptWindowLoader; active: false; sourceComponent: PromptWindow { transientParent: root.isWindows ? null : root } }
    function promptHost() {
        if (!root.miniPlayer || root.visible) return promptDialog
        promptWindowLoader.active = true
        return promptWindowLoader.item
    }
    function askClose() {
        root.promptHost().chooseDialog(CloseJobs.closeText(BgJobs.scanning, BgJobs.downloadingAll),
                                       "Finish in background", "Stop", "Cancel", "Don't ask again", (button, keep) => {
            const a = CloseJobs.answer(button, keep)
            if (a.keep) Settings.uiSet("closeDuringJob", a.keep)
            if (a.act === "background") root.finishInBackground()
            else if (a.act === "stop") root.stopJobsAndQuit()
        })
    }
    function finishInBackground() {
        if (typeof Player !== "undefined") Player.stop()
        BgJobs.finishInBackground()
    }
    function stopJobsAndQuit() {
        root.closeSettled = true
        jobsStopWait.start()
        sidecar.rpc("jobs/stop", {}, () => root.quitAfterStop())
    }
    function quitAfterStop() {
        if (!jobsStopWait.running) return
        jobsStopWait.stop()
        root.quitting = true
        Qt.quit()
    }
    Timer { id: jobsStopWait; interval: 3000; onTriggered: { root.quitting = true; Qt.quit() } }
    property bool unfinishedAsked: false
    Timer {
        id: unfinishedTimer
        running: !root.unfinishedAsked && root.ready && Settings.loaded && sidecar.ready
        interval: 1500
        repeat: true
        onTriggered: {
            if (promptDialog.visible || (root.onboarding && root.onboarding.visible)) return
            root.unfinishedAsked = true
            sidecar.rpc("jobs/unfinished", {}, (r) => { if (r.ok && r.result) root.offerUnfinished(r.result) })
        }
    }
    function offerUnfinished(u) {
        CloseJobs.offer(u, String(Settings.uiGet("unfinishedJobs", "ask")),
                        (text, cb) => root.promptHost().askDialog(text, "Resume", "Not now", "Don't ask again", cb),
                        (act, job) => sidecar.rpc("jobs/" + act, { job: job }, () => {}),
                        (pick) => Settings.uiSet("unfinishedJobs", pick),
                        (f) => Qt.callLater(f))
    }
    property bool miniFramed: false
    property bool restoreWaitsForMini: false
    Connections {
        target: miniWin
        enabled: !root.miniFramed
        function onFrameSwapped() {
            root.miniFramed = true
            if (root.restoreWaitsForMini) { root.restoreWaitsForMini = false; Qt.callLater(root.restoreLayout) }
        }
    }
    Timer {
        running: root.restoringMini && !root.toggling && root.ready
        interval: 3000
        onTriggered: { root.miniFramed = true; root.restoreWaitsForMini = false; root.restoreLayout() }
    }
    function restoreLayout() {
        const p = restorePlan
        if (MELO_GEOM_DEBUG && p) console.warn("[layout] " + Date.now() + " restore " + JSON.stringify(p))
        if (p && p.mini && !miniPlayer && builtinMini) {
            if (!miniFramed) { restoreWaitsForMini = true; return }
            toggleMini()
            return
        }
        finishRestore()
    }
    function finishRestore() {
        const p = restorePlan
        restorePlan = null
        if (restoringMini) { restoringMini = false; applyWindowOpacity() }
        if (p) {
            if (miniPlayer && p.popup === "queue") { miniVisWanted = false; PlayerState.showPanel = true; syncMiniQueue() }
            else if (miniPlayer && p.popup === "vis" && (VisualizerStatus.available || popupVideoMode)) { PlayerState.showPanel = false; miniVisWanted = true; syncMiniQueue() }
            for (const k of p.windows) if (k !== "vis" || VisualizerStatus.available) winOf(k).reopen()
        }
        layoutRestored = true
        recordLayout()
        if (MELO_GEOM_DEBUG) console.warn("[layout] " + Date.now() + " restored mini " + miniPlayer + " popup " + miniQueueShown + " " + popupKind
                                          + " windows " + [queueWin, visWin, videoWin].filter(w => w && w.open).map(w => w.kind).join(","))
    }
    readonly property string popupWants: LayoutState.popupOf(miniVisWanted, PlayerState.showPanel, detached.queue === true)
    function rememberLayout(fields) {
        const l = Settings.uiGet("layout", null)
        const prev = l && typeof l === "object" ? l : ({})
        if (Object.keys(fields).every(k => prev[k] === fields[k])) return
        Settings.uiSet("layout", Object.assign({}, prev, fields))
    }
    function recordLayout() {
        const v = visibility === Window.Maximized ? "maximized" : visibility === Window.Windowed ? "windowed" : "other"
        const f = LayoutState.record({ recording: layoutRecording, toggling: toggling, miniPlayer: miniPlayer,
                                       popup: popupWants, visibility: v })
        if (f) rememberLayout(f)
    }
    onTogglingChanged: recordLayout()
    onPopupWantsChanged: recordLayout()
    Connections {
        target: WindowCtl
        function onMiniPosition(x, y) {
            if (root.layoutRecording && root.miniPlayer && !root.toggling) root.rememberLayout({ miniX: x, miniY: y })
        }
    }
    function screenRects() {
        return Array.prototype.map.call(Application.screens, s => ({ x: s.virtualX, y: s.virtualY, width: s.width, height: s.height }))
    }
    property var afterMaximized: null
    function whenMaximized(f) { afterMaximized = f; maximizeWait.restart() }
    function runAfterMaximized() {
        const f = afterMaximized
        afterMaximized = null
        maximizeWait.stop()
        if (f) f()
    }
    Timer { id: maximizeWait; interval: 1500; onTriggered: root.runAfterMaximized() }
    readonly property bool x11Places: isX11 && !WindowCtl.canPlaceWindows
    Timer {
        id: x11PlaceSave
        interval: 400
        onTriggered: {
            if (!root.layoutRecording || root.toggling) return
            if (root.miniPlayer) root.rememberLayout({ miniX: miniWin.x, miniY: miniWin.y })
            else if (root.visibility === Window.Windowed && (root.x !== root.savedX || root.y !== root.savedY)) {
                root.savedX = root.x
                root.savedY = root.y
                Settings.uiSet("windowX", root.x)
                Settings.uiSet("windowY", root.y)
            }
        }
    }
    onXChanged: if (x11Places) x11PlaceSave.restart()
    onYChanged: if (x11Places) x11PlaceSave.restart()
    Connections {
        target: miniWin
        enabled: root.x11Places
        function onXChanged() { x11PlaceSave.restart() }
        function onYChanged() { x11PlaceSave.restart() }
    }
    function applySavedSettings() {
        root.trackLayout = Settings.uiGet("library-layout", "grid")
        if (channelView) channelView.pageMode = Settings.uiGet("channel-mode", "page") === "discography" ? "discography" : "page"
        root.refreshShortcuts()
        root.miniPanelH = Number(Settings.uiGet("miniPanelHeight", 400))
        root.readWindowSettings()
        for (const w of [queueWin, visWin, videoWin]) if (w) w.restore()
        root.detached = ({ queue: winPrefs("queue").detached === true, vis: winPrefs("vis").detached === true,
                           video: winPrefs("video").detached === true })
        const plan = LayoutState.plan((k, f) => Settings.uiGet(k, f), WindowCtl.canPlaceWindows)
        root.restorePlan = plan
        root.restoringMini = plan.mini
        WindowCtl.watchPopupWindows(true, plan.mini && !root.firstFrameShown)
        if (plan.mini) root.applyWindowOpacity()
        root.miniPopupVideo = Settings.uiGet("miniPopupVideo", false) === true
        if (root.npItem) root.npItem.showVideo = Settings.uiGet("npVideo", false) === true
        root.readVideoFit()
        PlayerState.videoWanted = root.videoWanted
        const w = Settings.uiGet("windowW", 0), h = Settings.uiGet("windowH", 0)
        if (w >= root.minimumWidth && h >= root.minimumHeight) {
            root.width = w
            root.height = h
        }
        const px = Settings.uiGet("windowX", -99999), py = Settings.uiGet("windowY", -99999)
        const saved = px !== -99999 && py !== -99999 ? { x: px, y: py } : null
        const start = LayoutState.mainStart(plan.maximized, saved, isX11, WindowCtl.canPlaceWindows)
        if (start.preplace && !root.firstFrameShown) {
            const at = LayoutState.onScreen(px, py, root.width, root.height, screenRects())
            if (at) { root.x = at.x; root.y = at.y }
        }
        if (start.maximizeNow && !root.firstFrameShown) root.visibility = Window.Maximized
        const place = () => {
            const reveal = () => { playerBar.finishShown(); miniBar.finishShown(); root.ready = true; root.restoreLayout() }
            const placed = () => { if (start.maximizeByKwin) whenMaximized(reveal); else reveal() }
            if (saved && root.visibility !== Window.Maximized) WindowCtl.applyMainPositionThen(px, py, start.maximizeByKwin, placed)
            else placed()
            WindowCtl.watchMainGeometry()
        }
        if (root.firstFrameShown) Qt.callLater(place)
        else root.placeWhenFramed = place
        sizeRestored = true
        const eq = Settings.uiGet("eqConfig", null)
        if (eq) Player.applyEqConfig(eq)
        const savedVol = Settings.uiGet("volumeUi", -1)
        Player.setVolume(savedVol >= 0 ? Number(savedVol)
                                       : Math.cbrt(Number(Settings.uiGet("volume", 1))))
        if (root.pinToggles && Settings.uiGet("alwaysOnTop", false) === true) {
            root.alwaysOnTop = true
            WindowCtl.setKeepAbove(true)
        }
        if (Settings.uiGet("onboardingDone", false) !== true)
            openOnboarding()
    }

    property bool sizeRestored: false
    onHeightChanged: { if (resizeFreeze) resizeFreezeSafety.restart()
                       if (!miniPlayer) { sizeSaveTimer.restart()
                                          if (!toggling && !sysDragging && height > 200) lastFullHeight = height } }
    Connections {
        target: PlayerState
        function onVolumeChanged() { volSaveTimer.restart() }
    }
    Timer {
        id: volSaveTimer
        interval: 500
        onTriggered: if (root.sizeRestored) Settings.uiSet("volumeUi", PlayerState.volume)
    }
    Timer {
        id: sizeSaveTimer
        interval: 400
        onTriggered: {
            if (!root.miniPlayer && root.width > 200) root.lastFullWidth = root.width
            if (!root.miniPlayer && root.height > 200) root.lastFullHeight = root.height
            if (!root.sizeRestored || root.visibility === Window.Maximized) return
            Settings.uiSet("windowW", root.miniPlayer ? miniWin.width : root.width)
            if (!root.miniPlayer) Settings.uiSet("windowH", root.height)
        }
    }

    property int savedX: -99999
    property int savedY: -99999
    Connections {
        target: WindowCtl
        function onInteractiveStarted() { root.resizeConfirmed(); root.sysDragging = true; root.resizeFreeze = true }
        function onInteractiveMoveStarted() { root.sysDragging = true }
        function onMainGeometry(x, y, w, h, cursorInside) {
            root.sysDragging = false
            root.resizeFreeze = false
            root.ensureMainWideEnough()
            if (root.popupAnchorRight && Math.abs(root.width - miniWin.width) < 1) root.popupAnchorRight = false
            hoverLingerTimer.stop()
            root.effHovered = cursorInside
            if (root.wantBlur && root.cornerRadius > 0) applyBlur()
            if (!root.sizeRestored || root.miniPlayer
                || root.visibility === Window.Maximized) return
            if (!root.miniPlayer && w > 200 && h > 200) {
                root.lastFullWidth = w
                root.lastFullHeight = h
            }
            if (x === root.savedX && y === root.savedY) return
            root.savedX = x
            root.savedY = y
            Settings.uiSet("windowX", x)
            Settings.uiSet("windowY", y)
        }
    }

    property bool kwinSwap: true
    property bool cloakSwap: isWindows
    readonly property bool windowSwap: kwinSwap || cloakSwap
    readonly property real _r: ready ? 1 : 0
    readonly property real fullContentOpacity: ((windowSwap || !miniPlayer) && !restoringMini ? hoverFade : 0) * _r
    readonly property real fullBaseOpacity: fullContentOpacity
    readonly property real miniContentOpacity: ((windowSwap || miniPlayer) ? miniHoverFade : 0) * _r
    readonly property string heldOut: !isWindows || typeof WindowCtl === "undefined" || WindowCtl.heldWindow === undefined ? ""
                                      : WindowCtl.heldWindow !== "" ? WindowCtl.heldWindow : switchingOut
    property string switchingOut: ""
    property bool activateAfterHold: false
    function activateShown() {
        if (!miniPlayer) root.requestActivate()
        else if (builtinMini) miniWin.requestActivate()
        winLog("activate " + (miniPlayer ? "mini" : "main"))
    }
    function activateAfterDetachedClose() {
        if (videoWin && videoWin.open) videoWin.requestActivate()
        else if (visWin && visWin.open) visWin.requestActivate()
        else if (queueWin && queueWin.open) queueWin.requestActivate()
        else activateShown()
    }
    onHeldOutChanged: {
        if (heldOut !== "") return
        updateMainInput()
        if (miniPlayer && builtinMini && clickThrough) setInputToBadge(miniWin, miniClickBadge)
        else WindowCtl.setInputEnabled(miniWin, miniPlayer && builtinMini && !hideMiniBar)
        if (activateAfterHold) { activateAfterHold = false; activateShown() }
    }
    readonly property bool fullBarVisible: !miniPlayer || toggling || heldOut === "melo"
    readonly property bool miniVisible: (miniPlayer || toggling || expandReveal || heldOut === "melo-mini") && builtinMini
    property bool shellHidden: false
    function setShellHidden(on) {
        if (shellHidden === on) return
        shellHidden = on
        applyWindowOpacity()
        updateMainInput()
    }

    property bool firstFrame: !isX11
    Connections {
        target: root
        enabled: !root.firstFrame
        function onFrameSwapped() { root.firstFrame = true; root.applyWindowOpacity() }
    }
    function applyWindowOpacity(wait) {
        const mainOp = shellHidden || popupSwap === -1 || revealPending || !firstFrame || restoringMini ? 0
                     : ((!miniPlayer || miniQueueShown || popupSwap === 1) ? 1 : 0)
        const wins = [{ title: "melo",      opacity: mainOp },
                      { title: "melo-mini",
                        opacity: ((miniPlayer || expandReveal) && builtinMini && !shellHidden && !hideMiniBar) ? 1 : 0 }]
        if (PluginWindows)
            for (const e of PluginWindows.opacityEntries()) wins.push(e)
        if (!WindowCtl.setWindowOpacities(wins, wait !== false)) cloakSwap = false
    }
    readonly property bool vizSlotFilled:
        SlotMap.generation >= 0 && SlotMap.qmlFor("visualizer") !== ""
    readonly property bool queueSlotFilled:
        SlotMap.generation >= 0 && SlotMap.qmlFor("queuePanel") !== ""

    readonly property bool builtinMini: true
    function syncPluginMini() {
        if (miniPlayer && builtinMini && clickThrough) setInputToBadge(miniWin, miniClickBadge)
        else WindowCtl.setInputEnabled(miniWin, miniPlayer && builtinMini && !hideMiniBar)
        applyWindowOpacity()
    }
    property bool clickThrough: false
    onClickThroughChanged: { updateMainInput(); syncPluginMini(); syncPanelInput() }
    function syncPanelInput() {
        for (const w of [queueWin, visWin, videoWin])
            if (w && w.open) WindowCtl.setInputEnabled(w, !clickThrough)
    }
    function setInputToBadge(win, badge) {
        const p = badge.mapToItem(null, 0, 0)
        WindowCtl.setInputRegion(win, Math.round(p.x), Math.round(p.y),
                                 Math.round(badge.width), Math.round(badge.height))
    }

    property bool toggling: false
    Timer { id: toggleSettleTimer; interval: 50; onTriggered: {
        root.settleDone = true
        root.settledFrames = 0
        if (root.cloakSwap) { if (root.miniPlayer) root.update(); else miniWin.update() }
        root.flipWhenFramed()
    } }
    property bool settleDone: false
    property bool incomingFramed: false
    property int settledFrames: 0
    property size settledSize
    property double toggleStartMs: 0
    property int lastSwitchMs: 0
    function flipWhenFramed() {
        if (!toggling || !settleDone || !(incomingFramed || !cloakSwap)) return
        if (!incomingWhole() && wholeWaitMs < 500) { incomingWait.restart(); return }
        completeToggle()
    }
    property int wholeWaitMs: 0
    Timer { id: incomingWait; interval: 16; onTriggered: { root.wholeWaitMs += interval; root.flipWhenFramed() } }
    Timer {
        id: flipCap
        interval: 500
        onTriggered: if (root.toggling && root.settleDone) {
            root.winLog("no incoming frame, flipping anyway")
            root.completeToggle()
        }
    }
    Connections {
        target: root.toggling && root.cloakSwap ? (root.miniPlayer ? root : miniWin) : null
        function onFrameSwapped() {
            if (root.incomingFramed || !root.settleDone) return
            const w = root.miniPlayer ? root : miniWin
            if (root.settledFrames > 0 && (w.width !== root.settledSize.width || w.height !== root.settledSize.height))
                root.settledFrames = 0
            root.settledSize = Qt.size(w.width, w.height)
            if (++root.settledFrames < 2) { w.update(); return }
            root.incomingFramed = true
            root.flipWhenFramed()
        }
    }
    function geomFrame(name, w, bar) {
        const b = bar.mapToItem(null, 0, 0)
        WindowCtl.logLine("[frame] " + Date.now() + " " + name + " " + w.x + "," + w.y + " " + w.width + "x" + w.height
                          + " bar " + b.x.toFixed(2) + "," + b.y.toFixed(2) + " " + bar.width.toFixed(2) + "x" + bar.height.toFixed(2)
                          + " dpr " + WindowCtl.dprOf(w).toFixed(3)
                          + " frame " + root.frL + "," + root.frT + "," + root.frR + "," + root.frB
                          + " radius " + root.cornerRadius + "/" + root.bottomCornerRadius
                          + " fade " + root.hoverFade.toFixed(3) + "/" + root.miniHoverFade.toFixed(3)
                          + (root.appFocused ? " focused" : "") + (root.effHovered ? " hovered" : "")
                          + " vis " + root.visibility
                          + (root.resizeFreeze ? " frozen" : "") + (root.sysDragging ? " dragging" : "")
                          + (root.toggling ? " toggling" : ""))
    }
    Connections {
        target: root.isWindows && MELO_GEOM_DEBUG ? root : null
        function onResizeFreezeChanged() { root.winLog("freeze " + root.resizeFreeze) }
        function onSysDraggingChanged() { root.winLog("dragging " + root.sysDragging) }
    }
    Connections {
        target: root.isWindows && MELO_GEOM_DEBUG ? root : null
        function onFrameSwapped() { root.geomFrame("main", root, playerBar) }
    }
    Connections {
        target: root.isWindows && MELO_GEOM_DEBUG ? miniWin : null
        function onFrameSwapped() { root.geomFrame("mini", miniWin, miniBar) }
    }
    function winLog(text) {
        if (!isWindows) return
        WindowCtl.logLine("[window] " + Date.now() + " " + text)
        if (MELO_GEOM_DEBUG) WindowCtl.switchNote(text)
    }
    function barInsets(bar) {
        let lo = Infinity, hi = -Infinity
        const walk = (it) => {
            if (!it || !it.visible) return
            if (it.contentW !== undefined && it.placed === true && it.width > 0) {
                const p = it.mapToItem(bar, 0, 0)
                lo = Math.min(lo, p.x); hi = Math.max(hi, p.x + it.width)
            }
            for (const c of it.children) walk(c)
        }
        walk(bar)
        return lo === Infinity ? "-" : lo.toFixed(1) + "/" + (bar.width - hi).toFixed(1)
    }
    Timer {
        id: switchInsets
        interval: 700
        onTriggered: WindowCtl.switchNote("bar inset main=" + root.barInsets(playerBar) + " mini=" + root.barInsets(miniBar)
                                          + " at widths " + playerBar.width + "/" + miniBar.width)
    }
    property bool swapFrameLog: false
    Timer { id: swapFrameLogEnd; interval: 400; onTriggered: root.swapFrameLog = false }
    Connections {
        target: root.swapFrameLog ? root : null
        function onFrameSwapped() { root.winLog("frame main") }
    }
    Connections {
        target: root.swapFrameLog ? miniWin : null
        function onFrameSwapped() { root.winLog("frame mini") }
    }
    property string handoverLayout: ""
    property string handoverBacking: ""
    readonly property string mainLayoutNow: PlayerState.view === 5 ? "barNp:" + Theme.barNp : "barMain:" + Theme.barMain
    readonly property string mainBackingNow: PlayerState.view === 5 ? Theme.backNp : Theme.backMain
    function toggleMini() {
        if (toggling) return
        toggling = true
        if (miniPlayer) { mainParkTimer.stop(); mainParked = false }
        wholeWaitMs = 0
        toggleStartMs = Date.now()
        settleDone = false
        incomingFramed = false
        settledFrames = 0
        if (isWindows) {
            if (MELO_GEOM_DEBUG) WindowCtl.switchLogBegin()
            swapFrameLogEnd.stop()
            swapFrameLog = true
            winLog("toggle to " + (miniPlayer ? "full" : "mini") + (cloakSwap ? "" : ", cloaking off"))
        }
        fadeSnap = true
        fadeSnapTimer.restart()
        if (!miniPlayer) {
            miniWin.width = width
            const at = restoringMini && restorePlan ? restorePlan.miniAt : null
            const x11At = at && !WindowCtl.canPlaceWindows && isX11
                          ? LayoutState.onScreen(at.x, at.y, width, root.barH, screenRects()) : null
            if (at && WindowCtl.canPlaceWindows) WindowCtl.applyMiniGeometry(at.x, at.y, Math.round(width), root.barH)
            else if (x11At) { miniWin.x = x11At.x; miniWin.y = x11At.y }
            else WindowCtl.alignForCollapse(root.barH)
        } else {
            if (isX11 || miniQueueShown) { expandReveal = true; revealPending = true; revealReady = false; applyWindowOpacity() }
            width = miniWin.width
            if (cloakSwap) WindowCtl.alignForExpand(root.barH, Math.round(root.width), Math.round(root.lastFullHeight))
        }
        if (wantBlur) {
            if (miniPlayer) glassOn(root, true)
            else if (builtinMini) glassOn(miniWin, true)
        }
        const from = miniPlayer ? "barMini:" + Theme.barMini : mainLayoutNow
        const to = miniPlayer ? mainLayoutNow : "barMini:" + Theme.barMini
        playerBar.quiet = miniPlayer
        miniBar.quiet = !miniPlayer
        const plays = Theme.barTransition !== "none"
        handoverLayout = restoringMini || from === to ? "" : plays ? from : to
        const fromBack = miniPlayer ? Theme.backMini : mainBackingNow
        const toBack = miniPlayer ? mainBackingNow : Theme.backMini
        handoverBacking = restoringMini || fromBack === toBack ? "" : plays ? fromBack : toBack
        toggleSettleTimer.interval = 50
        toggleSettleTimer.restart()
        if (cloakSwap) {
            flipCap.restart()
            if (miniPlayer) root.update(); else miniWin.update()
        }
    }
    function completeToggle() {
        flipCap.stop()
        lastSwitchMs = Date.now() - toggleStartMs
        if (wholeWaitMs > 0) console.log("[switch] flip after " + lastSwitchMs + " ms, " + wholeWaitMs + " ms of it building the page")
        if (isWindows) winLog("flip to " + (miniPlayer ? "full" : "mini") + " after " + (Date.now() - toggleStartMs)
                              + "ms, incoming " + (incomingFramed ? "framed" : "not framed"))
        if (miniPlayer) {
            miniVisWanted = false
            if (!cloakSwap) WindowCtl.alignForExpand(root.barH, Math.round(root.width), Math.round(root.lastFullHeight))
        }
        playerBar.quiet = !miniPlayer
        miniBar.quiet = miniPlayer
        const expanding = miniPlayer
        if (isWindows && cloakSwap) switchingOut = expanding ? "melo-mini" : "melo"
        miniPlayer = !miniPlayer
        toggling = false
        if (expanding && expandReveal) {
            revealReady = isX11 && x === miniWin.x && height === Math.round(lastFullHeight)
                          && y === miniWin.y + barH - Math.round(lastFullHeight)
            revealFallback.restart()
        }
        if (MELO_GEOM_DEBUG) console.warn("[swap] " + Date.now() + " to " + (miniPlayer ? "mini" : "full")
                                          + " popup " + miniQueueShown + " blur " + (wantBlur || contrastGlass) + " barShown " + miniVisible)
        handoverLayout = ""
        handoverBacking = ""
        syncMiniQueue(true)
        syncPluginMini()
        switchingOut = ""
        if (isWindows && cloakSwap && WindowCtl.heldWindow !== "") activateAfterHold = true
        else activateShown()
        flipReport.restart()
        if (isWindows) {
            swapFrameLogEnd.restart()
            if (MELO_GEOM_DEBUG) switchInsets.restart()
        }
        if (restoringMini) finishRestore()
        if (expanding) { trimTimer.interval = 2000; trimTimer.restart() }
    }
    Timer {
        id: flipReport
        interval: 250
        onTriggered: {
            if (root.toggling || root.sysDragging || root.resizeFreeze) return
            if (root.x11Places) x11PlaceSave.restart()
            else WindowCtl.reportMainGeometry()
        }
    }
    function openExternalUri(uri) {
        if (!uri) return
        const s = String(uri)
        if (PluginInstall.isPluginFile(s)) {
            const w = root.settingsWindow()
            w.open("sources")
            w.installFile(s)
            return
        }
        if (s.startsWith("file://")) {
            const path = decodeURIComponent(s.substring(7)).replace(/^\/([A-Za-z]:)/, "$1")
            sidecar.rpc("library/importFiles", { paths: [path] }, (res) => {
                const ts = res && res.ok && res.result ? res.result.tracks : null
                const t = ts && ts.length ? ts[0] : null
                if (t) Player.playTrackData(Names.playerTrack(t))
            })
        } else {
            searchInput.text = s
            searchInput.accepted()
        }
        root.requestActivate()
    }

    Component.onCompleted: {
        shownView = PlayerState.view
        WindowCtl.keepBufferInStep(root)
        WindowCtl.keepBufferInStep(miniWin)
        if (Settings.loaded) applySavedSettings()
        root.readGridSnap()
        root.pushDpr()
        root.snapSize()
        root.refreshShortcuts()
        kwinSwap = WindowCtl.kwinAvailable()
        applySystemFrame()
        WindowCtl.setInputEnabled(miniWin, false)
        applyWindowOpacity(false)
        applyBlur()
        prewarmTimer.start()
    }
    property int prewarmTries: 0
    Timer {
        id: prewarmTimer
        interval: 120; repeat: true
        onTriggered: {
            if (root.toggling || ++root.prewarmTries > 8) { stop(); return }
            if (!root.miniPlayer) WindowCtl.alignForCollapse(root.barH, false)
            applyWindowOpacity(false)
        }
    }

    property bool miniQueueShown: false
    property real popupRoom: 1e6
    readonly property real popupMaxH: Math.min(height, popupRoom) - barH - miniQueueOverlay.gap
    Connections {
        target: WindowCtl
        function onPopupRoom(room) { root.popupRoom = room }
    }
    property var detached: ({ queue: false, vis: false, video: false })
    function inWindow(kind) { return detached[kind] === true || !WindowCtl.canPlaceWindows }
    function winOf(kind) {
        const l = kind === "queue" ? queueWinLoader : kind === "vis" ? visWinLoader : videoWinLoader
        l.active = true
        return l.item
    }
    function prepareWindow(kind) { if (WindowCtl.canPlaceWindows && !GridUi.releaseClosed) winOf(kind).whenBuilt(() => {}) }
    property string prepareMediaKind: ""
    Timer {
        id: prepareMediaTimer
        interval: 350
        onTriggered: if (!root.sysDragging && root.prepareMediaKind.length) root.prepareWindow(root.prepareMediaKind)
    }
    function schedulePrepareWindow(kind, on) {
        if (on) { prepareMediaKind = kind; prepareMediaTimer.restart() }
        else if (prepareMediaKind === kind) { prepareMediaTimer.stop(); prepareMediaKind = "" }
    }
    onMiniQueueShownChanged: if (miniQueueShown) prepareWindow(popupKind)
    onPopupKindChanged: if (miniQueueShown) prepareWindow(popupKind)
    function setDetached(kind, on) {
        const d = Object.assign({}, detached); d[kind] = on; detached = d
        Settings.uiSet("window." + kind, Object.assign({}, winPrefs(kind), { detached: on }))
    }
    readonly property bool queueInWindow: inWindow("queue")
    property string detachedControls: "bar"
    property bool detachedHideBar: false
    function readWindowSettings() {
        detachedControls = Settings.uiGet("detachedControls", "bar") === "over" ? "over" : "bar"
        detachedHideBar = Settings.uiGet("detachedHideBar", false) === true
    }
    Connections { target: Settings; function onChanged() { root.readWindowSettings() } }
    readonly property bool anyMediaWindowOpen: (visWin !== null && visWin.open) || (videoWin !== null && videoWin.open)
    readonly property bool anyWindowOpen: (queueWin !== null && queueWin.open) || (visWin !== null && visWin.open) || (videoWin !== null && videoWin.open)
    readonly property bool hideMiniBar: miniPlayer && detachedHideBar && anyWindowOpen
    onHideMiniBarChanged: syncPluginMini()
    readonly property string popupKind: !miniVisWanted ? "queue" : popupVideoMode ? "video" : "vis"
    readonly property bool vizInVisWin: visWin !== null && visWin.open && !(popupSwap === -1 && swapWin === visWin)
    readonly property bool vizInPopup: miniVisWanted && miniQueueShown && !popupVideoMode
    readonly property bool vizPoppedOut: visWin !== null && visWin.open
    property int pageBeforeViz: 0
    function leaveVizPage() { if (PlayerState.view === 4) PlayerState.view = pageBeforeViz === 4 ? 0 : pageBeforeViz }
    onVizPoppedOutChanged: if (vizPoppedOut) leaveVizPage()
    Connections {
        target: PlayerState
        function onViewChanged() {
            if (PlayerState.view !== 4) { root.pageBeforeViz = PlayerState.view; return }
            if (!root.vizPoppedOut) return
            root.leaveVizPage()
            root.visWin.raise(); root.visWin.requestActivate()
        }
    }
    readonly property bool vizShowing: !vizSlotFilled && ((PlayerState.view === 4 && !miniPlayer) || vizInVisWin || vizInPopup)
    property int shownView: 0
    readonly property var homeView: homeHost.item
    readonly property var libView: libHost.item
    readonly property var searchView: searchHost.item
    readonly property var subsView: subsHost.item
    readonly property var pageMenu: contextMenu
    readonly property var playlistView: playlistHost.item
    readonly property var channelView: channelHost.item
    function ensureView(host) { host.built = true; return host.item }
    function hostOf(v) {
        return ({ 0: homeHost, 1: libHost, 2: searchHost, 3: playlistHost, 5: npLoader, 6: subsHost, 7: channelHost, 8: historyHost })[v] || null
    }
    Connections { target: homeHost; function onReleased() { pageThumbs.restart() } }
    Connections { target: libHost; function onReleased() { pageThumbs.restart() } }
    Connections { target: searchHost; function onReleased() { pageThumbs.restart() } }
    Connections { target: subsHost; function onReleased() { pageThumbs.restart() } }
    Connections { target: playlistHost; function onReleased() { pageThumbs.restart() } }
    Connections { target: channelHost; function onReleased() { pageThumbs.restart() } }
    Connections { target: historyHost; function onReleased() { pageThumbs.restart() } }
    Timer {
        id: pageThumbs
        interval: 1000
        onTriggered: {
            if (typeof ThumbCache === "undefined") return
            ThumbCache.dropUnused(Library.artUrls())
            WindowCtl.trimMemory()
        }
    }
    function showWhenWhole() {
        const h = hostOf(PlayerState.view)
        if (!h || h.whole()) { wholeWait.stop(); shownView = PlayerState.view; return }
        wholeWait.waited = 0
        wholeWait.restart()
    }
    Connections { target: PlayerState; function onViewChanged() { root.showWhenWhole() } }
    property bool mainParked: false
    function syncMainPark() {
        if (GridUi.releaseMain && miniPlayer && !toggling) { if (!mainParked) mainParkTimer.restart() }
        else { mainParkTimer.stop(); mainParked = false }
    }
    Connections { target: root; function onMiniPlayerChanged() { root.syncMainPark() } }
    Connections { target: GridUi; function onReleaseMainChanged() { root.syncMainPark() } }
    Timer {
        id: mainParkTimer
        interval: 600000
        onTriggered: if (GridUi.releaseMain && root.miniPlayer && !root.toggling && PlayerState.view !== 5) root.mainParked = true
    }
    function incomingWhole() {
        if (!miniPlayer || !(GridUi.releaseMain || GridUi.releasePages)) return true
        const h = hostOf(PlayerState.view)
        return !h || h === npLoader || h.whole()
    }

    readonly property bool queuePanelWanted: !queueSlotFilled && PlayerState.showPanel && PlayerState.hasTrack
    readonly property var queuePanel: queuePanelLoader.item
    property bool queuePanelBuilt: !GridUi.releaseClosed
    property bool queuePanelReady: !GridUi.releaseClosed
    readonly property bool queuePanelShown: queuePanelWanted && queuePanelReady
    function syncQueuePanel() {
        if (!GridUi.releaseClosed) { queuePanelRelease.stop(); queuePanelWait.stop(); queuePanelBuilt = true; queuePanelReady = true; return }
        if (!queuePanelWanted) { queuePanelWait.stop(); queuePanelRelease.restart(); return }
        queuePanelRelease.stop()
        if (queuePanelReady && queuePanelBuilt) return
        queuePanelBuilt = true
        queuePanelWait.waited = 0
        queuePanelWait.restart()
    }
    onQueuePanelWantedChanged: syncQueuePanel()
    function keyIntent(key) {
        if (!GridUi.releaseClosed) return
        if (key === "queue" && !miniPlayer && !queuePanelBuilt) { queuePanelBuilt = true; queuePanelRelease.restart() }
        if (key === "eq" && !eqLoader.active) { eqLoader.active = true; eqWarmRelease.restart() }
    }
    Timer { id: eqWarmRelease; interval: 10000; onTriggered: if (GridUi.releaseClosed && eqLoader.item && !eqLoader.item.visible) root.releaseWindow(eqLoader) }
    Connections { target: GridUi; function onReleaseClosedChanged() { root.syncQueuePanel() } }
    Timer {
        id: queuePanelWait
        interval: 16; repeat: true
        property int waited: 0
        onTriggered: {
            waited += interval
            const p = root.queuePanel
            if ((p && p.settled()) || waited >= 500) { stop(); root.queuePanelReady = true }
        }
    }
    Timer {
        id: queuePanelRelease
        interval: 10000
        onTriggered: if (GridUi.releaseClosed && !root.queuePanelWanted) {
            root.queuePanelReady = false
            root.queuePanelBuilt = false
            WindowCtl.trimMemory()
        }
    }
    property var aheadHosts: [libHost, subsHost]
    Connections { target: GridUi; function onBuildAheadChanged() { if (GridUi.buildAhead) root.aheadHosts = [libHost, subsHost] } }
    Timer {
        id: buildAhead
        running: root.firstFrameShown && GridUi.buildAhead && (root.aheadHosts.length > 0 || host !== null)
        interval: 3000; repeat: true
        property var host: null
        property int waited: 0
        onRunningChanged: if (!running && host !== null) { host.ahead = false; host = null; interval = 3000 }
        onTriggered: {
            if (host === null) {
                host = root.aheadHosts[0]
                root.aheadHosts = root.aheadHosts.slice(1)
                if (host.shown || host.wanted) { host = null; return }
                waited = 0; interval = 16; host.ahead = true
                return
            }
            waited += interval
            if (!host.wanted && !host.whole() && waited < 2000) return
            host.ahead = false; host = null; interval = 3000
        }
    }
    Timer {
        id: wholeWait
        interval: 16; repeat: true
        property int waited: 0
        onTriggered: {
            const h = root.hostOf(PlayerState.view)
            waited += interval
            if (!h || h.whole() || waited >= 500) { stop(); root.shownView = PlayerState.view }
        }
    }
    readonly property bool npVideoShown: PlayerState.view === 5 && !miniPlayer && !!npItem && npItem.videoShown
    property var vizKept: null
    property bool vizBuilt: false
    property bool vizShownOnce: false
    function syncViz() {
        if (vizShowing) vizShownOnce = true
        if (vizShowing || GridUi.buildAhead) { vizRelease.stop(); vizBuilt = true }
        else if (GridUi.releaseClosed && vizBuilt) vizRelease.restart()
        else { vizRelease.stop(); if (vizBuilt && !vizShownOnce) vizBuilt = false }
    }
    onVizShowingChanged: syncViz()
    Connections {
        target: GridUi
        function onBuildAheadChanged() { root.syncViz(); memorySettle.restart() }
        function onReleaseClosedChanged() { root.syncViz(); memorySettle.restart() }
        function onReleasePagesChanged() { memorySettle.restart() }
        function onReleaseMainChanged() { memorySettle.restart() }
    }
    Connections { target: ThemeBackend; function onThemeChanged() { memorySettle.restart() } }
    Timer { id: memorySettle; interval: 3000; onTriggered: { gc(); WindowCtl.trimMemory() } }
    Timer { id: vizRelease; interval: 10000; onTriggered: if (!root.vizShowing && GridUi.releaseClosed) root.vizBuilt = false }

    Connections {
        target: typeof VisualizerStatus !== "undefined" ? VisualizerStatus : null
        function onAvailableChanged() {
            if (VisualizerStatus.available) return
            if (root.visWin && root.visWin.open) root.visWin.hide()
            if (root.miniVisWanted && !root.popupVideoMode) {
                root.miniVisWanted = false
                root.syncMiniQueue()
            }
        }
    }

    function toggleWindow(kind) {
        if (kind === "vis" && !VisualizerStatus.available && !(visWin && visWin.open)) return
        const w = winOf(kind)
        if (w.open) { w.hide(); return }
        if (miniQueueShown && popupKind === kind) { detachFromPopup(kind, false); return }
        if (!detached[kind] && WindowCtl.canPlaceWindows) setDetached(kind, true)
        if (kind === "queue" && miniPlayer) PlayerState.showPanel = false
        syncMiniQueue()
        w.show()
    }
    property var mediaSwap: null
    function swapMedia(to) {
        const from = to === "video" ? visWin : videoWin
        if (!from || !from.open) return
        const dest = winOf(to)
        if (dest.open) return
        setDetached(to, true)
        dest.width = from.width
        dest.height = from.height
        if (!dest.mapped) { from.hide(); dest.show(); return }
        mediaSwap = { from: from, to: dest }
        dest.whenBuilt(() => {
            dest.open = true
            dest.awaitingFrame = true
            dest.applyGlass()
        })
    }
    function finishMediaSwap() {
        const from = mediaSwap.from, dest = mediaSwap.to
        mediaSwap = null
        WindowCtl.swapPopupWindows(from.title, dest.title)
        WindowCtl.setInputEnabled(dest, true)
        WindowCtl.setInputEnabled(from, false)
        from.open = false
        dest.requestActivate()
    }
    property point detachAt: Qt.point(0, 0)
    property int popupSwap: 0
    property var swapWin: null
    property bool detachCarry: false
    property var detachPress: null
    function detachFromPopup(kind, carry, pressAt) {
        const w = winOf(kind)
        detachPress = carry && isX11 && pressAt ? Qt.point(x + pressAt.x, y + pressAt.y) : null
        if (MELO_GEOM_DEBUG) {
            const c = WindowCtl.cursorPos()
            console.warn("[detach] " + Date.now() + " start cursor " + c.x + "," + c.y + " popup "
                         + Math.round(root.x + miniQueueOverlay.x) + "," + Math.round(root.y + miniQueueOverlay.y))
        }
        detachAt = Qt.point(miniQueueOverlay.x, miniQueueOverlay.y)
        w.width = miniQueueOverlay.width
        w.height = miniQueueOverlay.height
        const swap = miniQueueShown && w.mapped
        setDetached(kind, true)
        if (kind === "queue" && miniPlayer) PlayerState.showPanel = false
        if (!swap) { syncMiniQueue(); w.show(); return }
        WindowCtl.holdFrames(root, true)
        detachCarry = carry
        popupSwap = 1
        swapWin = w
        syncMiniQueue()
        w.whenBuilt(() => {
            w.open = true
            w.awaitingFrame = true
            w.applyGlass()
        })
    }
    function finishDetach(w) {
        popupSwap = 0
        swapWin = null
        let tx = detachAt.x, ty = detachAt.y
        if (detachPress) {
            const c = WindowCtl.cursorPos()
            tx += c.x - detachPress.x; ty += c.y - detachPress.y
            detachPress = null
        }
        WindowCtl.placePopupWindowOverMain(w.title, Math.round(tx), Math.round(ty))
        WindowCtl.setInputEnabled(w, true)
        WindowCtl.setWindowOpacities([{ title: w.title, opacity: 1 },
                                      { title: "melo", opacity: !miniPlayer || miniQueueShown ? 1 : 0 }])
        applyMainHold()
        if (MELO_GEOM_DEBUG) {
            const c = WindowCtl.cursorPos()
            console.warn("[detach] " + Date.now() + " swap cursor " + c.x + "," + c.y + " window " + w.x + "," + w.y
                         + " placed " + Math.round(root.x + tx) + "," + Math.round(root.y + ty) + " carry " + detachCarry)
        }
        if (detachCarry) { detachCarry = false; WindowCtl.startSystemMove(w, root) }
    }
    function showInPopup(kind) {
        if (kind === "queue") { miniVisWanted = false; PlayerState.showPanel = true; return }
        PlayerState.showPanel = false
        miniVisWanted = true
        miniPopupVideo = kind === "video"
        Settings.uiSet("miniPopupVideo", miniPopupVideo)
    }
    function reattach(w) {
        setDetached(w.kind, false)
        if (!miniPlayer || !w.mapped || !w.open) {
            w.hide()
            if (miniPlayer) { showInPopup(w.kind); syncMiniQueue() }
            return
        }
        WindowCtl.holdFrames(w, true)
        popupSwap = -1
        swapWin = w
        showInPopup(w.kind)
        syncMiniQueue()
    }
    function finishReattach() {
        const w = swapWin
        popupSwap = 0
        swapWin = null
        w.open = false
        WindowCtl.setInputEnabled(w, false)
        WindowCtl.setWindowOpacities([{ title: "melo", opacity: 1 }, { title: w.title, opacity: 0 }])
        WindowCtl.holdFrames(w, w.paused)
        updateMainInput()
        if (WindowCtl.appActive) activateShown()
    }
    function windowFramed(w) {
        if (popupSwap === 1 && swapWin === w) finishDetach(w)
        else if (mediaSwap && mediaSwap.to === w) finishMediaSwap()
    }
    Connections {
        target: root.popupSwap === -1 ? root : null
        function onFrameSwapped() { if (root.popupSwap === -1) root.finishReattach() }
    }
    Connections {
        target: WindowCtl
        function onPopupResizeStarted(caption) {
            const win = caption === "melo-queue" ? queueWin : caption === "melo-vis" ? visWin
                      : caption === "melo-video" ? videoWin : null
            if (win && win === root.unconfirmedWin && !root.detachedResizing) root.beginDetachedResize(win)
            root.unconfirmedWin = null
            root.resizeConfirmed()
        }
        function onPopupWindow(caption, x, y, w, h, nearBar) {
            if (root.detachedResizing) root.endDetachedResize()
            const win = caption === "melo-queue" ? queueWin : caption === "melo-vis" ? visWin
                      : caption === "melo-video" ? videoWin : null
            if (win) win.reported(x, y, w, h, nearBar && root.miniPlayer)
        }
    }
    property bool miniVisWanted: false
    property bool miniPopupVideo: false
    readonly property bool popupVideoMode: miniPopupVideo && PlayerState.videoSupported
    readonly property bool videoWanted: VideoWanted.wanted(PlayerState.view, root.miniPlayer,
        root.npItem ? root.npItem.showVideo : false,
        root.miniVisWanted, root.miniQueueShown, root.popupVideoMode,
        root.toggling && root.miniPlayer) || (videoWin !== null && videoWin.open)
    onVideoWantedChanged: PlayerState.videoWanted = videoWanted
    property bool popupAnchorRight: false
    function beginPopupResize(edges) {
        if (!miniQueueShown) return
        if (isX11) {
            const a = WindowCtl.availableGeometry(miniWin)
            if (a.width > 0 && (x > a.x || x + width < a.x + a.width)) {
                revealPending = true; revealReady = false
                applyWindowOpacity()
                revealFallback.restart()
                WindowCtl.fitPopupHost("")
            }
            return
        }
        const needRight = (edges & Qt.LeftEdge) !== 0
        if (width > miniWin.width + 1 && needRight === popupAnchorRight) return
        if (needRight || popupAnchorRight) {
            revealPending = true; revealReady = false
            applyWindowOpacity()
            revealFallback.restart()
        }
        popupAnchorRight = needRight
        WindowCtl.fitPopupHost(needRight ? "left" : "right")
    }
    function ensureMainWideEnough() {
        if (miniPlayer && width < miniWin.width) width = miniWin.width
    }
    property bool revealPending: false
    property bool revealReady: false
    readonly property bool hostOverBar: root.x <= miniWin.x && root.x + root.width >= miniWin.x + miniWin.width
    Timer {
        id: revealFallback
        interval: 150
        onTriggered: if (root.revealPending) root.finishReveal()
    }
    property bool expandReveal: false
    function finishReveal() {
        revealPending = false
        expandReveal = false
        if (MELO_GEOM_DEBUG) console.warn("[reveal] " + Date.now() + " main " + x + " w " + width)
        applyWindowOpacity()
        applyBlur()
    }
    Connections {
        target: root.revealPending ? root : null
        function onXChanged() { root.revealReady = true }
        function onYChanged() { root.revealReady = true }
        function onWidthChanged() { root.revealReady = true }
        function onHeightChanged() { root.revealReady = true }
        function onFrameSwapped() {
            if (root.revealReady && (root.expandReveal ? !root.miniPlayer : !root.isX11 || root.hostOverBar)) root.finishReveal()
        }
    }
    function raisePopupHost(why) {
        if (!isX11 || !miniQueueShown) return
        if (MELO_GEOM_DEBUG) console.warn("[stack] " + Date.now() + " " + why + " before " + WindowCtl.stackOrder(root, miniWin))
        WindowCtl.restackBelow(root, miniWin)
        if (MELO_GEOM_DEBUG) stackAfter.restart()
    }
    Timer {
        id: stackAfter
        interval: 150
        onTriggered: console.warn("[stack] " + Date.now() + " after " + WindowCtl.stackOrder(root, miniWin))
    }
    function syncMiniQueue(skipOpacity) {
        const want = WindowCtl.canPlaceWindows && miniPlayer && PlayerState.hasTrack
                     && ((PlayerState.showPanel && !detached.queue)
                         || (miniVisWanted && !detached[popupVideoMode ? "video" : "vis"]))
        if (want) ensureMainWideEnough()
        if (want && !miniQueueShown) {
            if (isX11) {
                revealReady = hostOverBar && width > miniWin.width + 1
                revealPending = true; revealFallback.restart(); requestUpdate()
                if (MELO_GEOM_DEBUG) console.warn("[open] " + Date.now() + " ready " + revealReady + " main " + x + " w " + width)
            }
            popupAnchorRight = false
            WindowCtl.fitPopupHost("")
            WindowCtl.setMiniQueueGlue(true)
        } else if (!want && miniQueueShown) {
            if (!expandReveal) revealPending = false
            WindowCtl.setMiniQueueGlue(false)
        }
        miniQueueShown = want
        if (!skipOpacity) applyWindowOpacity()
        updateMainInput()
    }
    function updateMainInput() {
        if (shellHidden) {
            WindowCtl.setInputEnabled(root, false)
        } else if (!miniPlayer) {
            if (clickThrough) setInputToBadge(root, mainClickBadge)
            else WindowCtl.setInputEnabled(root, true)
        } else if (miniQueueShown && clickThrough) {
            WindowCtl.setInputEnabled(root, false)
        } else if (miniQueueShown) {
            WindowCtl.setInputRegion(root, miniQueueOverlay.x, miniQueueOverlay.y,
                                     miniQueueOverlay.width, miniQueueOverlay.height)
        } else {
            WindowCtl.setInputEnabled(root, false)
        }
        applyBlur()
    }
    Connections {
        target: PlayerState
        function onShowPanelChanged() { root.syncMiniQueue() }
        function onTrackChanged() { root.syncMiniQueue() }
    }

    onWidthChanged: {
        if (resizeFreeze) resizeFreezeSafety.restart()
        if (popupAnchorRight && !resizeFreeze && Math.abs(width - miniWin.width) < 1) popupAnchorRight = false
        if (MELO_GEOM_DEBUG)
            console.warn("[geom] main w=" + Math.round(width) + " h=" + Math.round(height)
                         + " mini=" + miniPlayer + " toggling=" + toggling + " dragging=" + sysDragging
                         + " lastFull=" + Math.round(lastFullWidth) + " screen=" + Screen.width)
        if (!miniPlayer) { miniSyncTimer.restart(); sizeSaveTimer.restart()
                           if (!toggling && !sysDragging && width > 200) lastFullWidth = width }
    }
    Timer {
        id: miniSyncTimer
        interval: 200
        onTriggered: if (!root.miniPlayer) miniWin.width = root.width
    }
    Connections {
        target: MELO_GEOM_DEBUG ? root : null
        function onFrameSwapped() {
            if (!root.miniQueueShown) return
            const px = root.x + miniQueueOverlay.x
            console.warn("[pop] " + Date.now() + " main " + root.x + "," + root.y + " " + root.width + "x" + root.height
                         + " bar " + miniWin.x + "," + miniWin.y + " " + miniWin.width
                         + " popX " + px + " off " + Math.round(px - miniWin.x)
                         + " anchorR " + root.popupAnchorRight + " freeze " + root.resizeFreeze + " drag " + root.sysDragging
                         + " hidden " + root.revealPending)
        }
        function onXChanged() { if (root.miniQueueShown) console.warn("[main] " + Date.now() + " x " + root.x + " w " + root.width) }
    }
    Connections {
        target: MELO_GEOM_DEBUG ? queueWin : null
        function onFrameSwapped() {
            if (!root.queueInWindow) return
            const b = queueWin.body, q = popupQueuePanel
            const r = (it) => it ? Math.round(it.mapToItem(null, it.width, 0).x * 10) / 10 : -1
            console.warn("[qedge] " + Date.now() + " win " + queueWin.width + "x" + queueWin.height
                         + " body " + r(b) + " panel " + r(q) + " " + q.edgeReport())
        }
    }
    Connections {
        target: MELO_GEOM_DEBUG ? miniWin : null
        function onXChanged() { console.warn("[bar] " + Date.now() + " x " + miniWin.x + " w " + miniWin.width) }
        function onWidthChanged() { console.warn("[bar] " + Date.now() + " x " + miniWin.x + " w " + miniWin.width) }
    }
    Connections {
        target: MELO_GEOM_DEBUG ? WindowCtl : null
        function onInteractiveStarted() { console.warn("[drag] " + Date.now() + " start") }
        function onMainGeometry(x, y, w, h) { console.warn("[drag] " + Date.now() + " end main " + x + "," + y + " " + w + "x" + h) }
    }

    readonly property bool rawHovered:
        (miniPlayer ? (miniHover.hovered || (miniQueueShown && mainHover.hovered))
                    : mainHover.hovered)
        || contextMenu.visible || (metadataEditor !== null && metadataEditor.visible)
        || playlistFlyout.visible || channelFlyout.visible || copyFlyout.visible || downloadFlyout.visible || linkFlyout.visible || signalPathFlyout.visible || videoDelayFlyout.visible || volumeFlyout.visible
        || promptDialog.visible || (onboarding !== null && onboarding.visible)
    property bool effHovered: false
    onRawHoveredChanged: {
        if (rawHovered) {
            sysDragging = false
            hoverLingerTimer.stop()
            effHovered = true
        } else {
            if (toggling || fadeSnap) return
            if (Theme.glassHoverDelay > 0) hoverLingerTimer.restart()
            else effHovered = false
        }
    }
    Timer {
        id: hoverLingerTimer
        interval: Math.max(1, Theme.glassHoverDelay)
        onTriggered: root.effHovered = false
    }
    readonly property bool sysFocused: appFocused
    function blurWanted(hovered) { return Theme.glassWanted(sysFocused, hovered || sysDragging) }
    readonly property bool wantBlur: blurWanted(effHovered)
    onWantBlurChanged: applyBlur()
    readonly property bool contrastGlass: Theme.wantContrast && WindowCtl.contrastAvailable
    onContrastGlassChanged: applyBlur()
    function glassOn(w, on) {
        WindowCtl.setBlurBehind(w, on)
        WindowCtl.setBackgroundContrast(w, on, Theme.glassContrast, Theme.glassSaturation)
    }
    function applyBlur() {
        if (MELO_FOCUS_DEBUG) console.log("[focus-debug] applyBlur wantBlur", wantBlur,
                                          "mode", Theme.glassBlur, "ready", ready)
        if (!ready) { glassOn(root, false); glassOn(miniWin, false); return }
        if (sysCorners) {
            const t = Qt.color(Theme.text)
            WindowCtl.setBackdropStyle(backdropMaterial, 0.299 * t.r + 0.587 * t.g + 0.114 * t.b > 0.5)
        }
        WindowCtl.setBlurRadius(root.cornerRadius)
        glassOn(miniWin, (wantBlur || contrastGlass) && (miniPlayer || expandReveal) && builtinMini)
        if (!wantBlur && !contrastGlass) { glassOn(root, false); return }
        if (!miniPlayer) glassOn(root, true)
        else if (miniQueueShown) {
            WindowCtl.setBlurRegion(root, miniQueueOverlay.x, miniQueueOverlay.y,
                                    miniQueueOverlay.width, miniQueueOverlay.height)
            WindowCtl.setBackgroundContrast(root, true, Theme.glassContrast, Theme.glassSaturation)
        } else glassOn(root, false)
    }
    Connections {
        target: ThemeBackend
        function onThemeChanged() { root.applyBlur() }
    }
    property string backdropMaterial: "acrylic"
    Connections {
        target: Settings
        enabled: root.isWindows
        function onChanged() {
            const m = String(Settings.uiGet("backdrop", "acrylic"))
            if (m === root.backdropMaterial) return
            root.backdropMaterial = m
            root.applyBlur()
        }
    }

    Item {
        id: mainContent
        readonly property string themeElement: "window"
        anchors.fill: parent
        visible: root.fullBarVisible
        opacity: root.fullBaseOpacity
        Item {
            id: ground
            anchors.fill: parent
            z: 0
            layer.enabled: Theme.anyAdaptive && Theme.adaptiveUsers > 0
            readonly property Item readItem: groundRead.texture
            Component.onCompleted: Theme.backdrop = ground

            Surface {
                anchors.fill: parent
                role: "window"
                backdrop: null
                radius: root.cornerRadius
                topLeftRadius: root.topCornerRadius; topRightRadius: root.topCornerRadius
                bottomLeftRadius: root.bottomCornerRadius; bottomRightRadius: root.bottomCornerRadius
            }
            BackgroundLayer {
                id: bgLayer
                anchors.fill: parent
                z: 0
                hold: root.sysDragging
                renderW: root.lastFullWidth
                renderH: root.lastFullHeight
                renderY: height - root.lastFullHeight
            }
            Binding { target: Theme; property: "bgOverDrawn"; value: bgLayer.drawn && Theme.bgDepth === "onPanels" }
            DepthPlane { id: planeUnderAll; depth: "underAll" }
            Item {
                id: bgShow
                readonly property bool pickThrough: true
                parent: root.mainPlane(Bg.mainPlane(Theme.bgDepth))
                anchors.fill: parent
                readonly property real cut: Theme.bgDepth === "overPage" || Theme.bgDepth === "overPanels"
                                            || Theme.bgDepth === "overBar" ? root.titleBandBottom : 0
                Item {
                    y: bgShow.cut
                    width: parent.width; height: Math.max(0, parent.height - y)
                    clip: bgShow.cut > 0
                    Item {
                        y: -bgShow.cut
                        width: bgShow.width; height: bgShow.height
                        ShaderEffectSource {
                            id: bgTex
                            anchors.fill: parent
                            sourceItem: bgLayer.drawn ? bgLayer : null
                            hideSource: bgLayer.drawn
                            visible: bgLayer.drawn && root.cornerRadius <= 0
                            property real cornerTop: root.topCornerRadius
                            property real cornerBottom: root.bottomCornerRadius
                            Component.onCompleted: Theme.bgOver = bgTex
                        }
                        OpacityMask {
                            anchors.fill: parent
                            visible: bgLayer.drawn && root.cornerRadius > 0
                            source: bgTex
                            maskSource: Item {
                                width: bgLayer.width
                                height: bgLayer.height
                                Rectangle { anchors.fill: parent; radius: root.cornerRadius
                                            bottomLeftRadius: root.bottomCornerRadius; bottomRightRadius: root.bottomCornerRadius }
                            }
                        }
                    }
                }
            }
            Item {
                parent: planeUnderAll
                readonly property bool pickThrough: true
                anchors.fill: parent
                visible: bgLayer.drawn && Theme.bgDepth === "overPage"
                BackgroundOver { width: parent.width; height: mainColumn.y }
                BackgroundOver { y: mainColumn.y + mainColumn.height; width: parent.width; height: parent.height - y }
            }
            QuietTexture { source: bgTex }
        }
        GroundPictures { id: groundRead; base: ground }
    }

    Shortcut {
        sequence: "Escape"
        enabled: root.miniQueueShown
        onActivated: { PlayerState.showPanel = false; root.miniVisWanted = false }
    }
    property int miniPanelH: 400
    property bool popupCornerDrag: false
    property real popupCornerGrab: NaN
    Timer {
        id: panelHSaveTimer
        interval: 800
        onTriggered: Settings.uiSet("miniPanelHeight", root.miniPanelH)
    }
    Item {
        id: miniQueueOverlay
        visible: root.miniQueueShown
        opacity: root.miniPlayer ? root.miniHoverFade : 1
        x: root.isX11 && root.miniPlayer
           ? Math.max(0, Math.min(root.width - width, miniWin.x - root.x))
           : root.popupAnchorRight ? root.width - width : 0
        width: !root.miniQueueShown ? 400
             : root.miniPlayer ? miniWin.width
             : root.width
        readonly property int gap: root.cornerRadius > 0 ? 6 : 0
        anchors.bottom: parent.bottom
        anchors.bottomMargin: root.barH + gap
        height: Math.max(120, Math.min(root.miniPanelH, root.popupMaxH))
        z: 60
        function trackRegions() {
            if (!root.miniQueueShown) return
            if (root.wantBlur) {
                if (MELO_GEOM_DEBUG)
                    console.warn("[geom] blur region y=" + Math.round(y) + " " + Math.round(width)
                                 + "x" + Math.round(height) + " mainW=" + Math.round(root.width))
                WindowCtl.setBlurRegion(root, x, y, width, height)
            }
            regionSyncTimer.restart()
        }
        onHeightChanged: trackRegions()
        onWidthChanged: trackRegions()
        onXChanged: trackRegions()
        onYChanged: trackRegions()
        Timer {
            id: regionSyncTimer
            interval: 150
            onTriggered: if (root.miniQueueShown) {
                if (root.wantBlur)
                    WindowCtl.setBlurRegion(root, miniQueueOverlay.x, miniQueueOverlay.y,
                                            miniQueueOverlay.width, miniQueueOverlay.height)
                root.updateMainInput()
            }
        }

        MouseArea {
            id: panelHandle
            anchors.top: parent.top
            anchors.left: parent.left
            anchors.right: parent.right
            height: 10
            z: 10
            hoverEnabled: true
            cursorShape: Qt.SizeVerCursor
            onPositionChanged: (m) => {
                if (!pressed) return
                const gy = mapToItem(root.contentItem, m.x, m.y).y
                root.miniPanelH = Math.max(120, Math.min(root.popupMaxH, (root.height - root.barH) - gy))
                panelHSaveTimer.restart()
            }
            onReleased: root.updateMainInput()
            Rectangle {
                anchors.horizontalCenter: parent.horizontalCenter
                y: 3
                width: 36; height: 4; radius: Theme.pill(2)
                color: panelHandle.containsMouse || panelHandle.pressed
                       ? Theme.borderStrong : Theme.border
                opacity: !root.miniVisWanted || overlayHover.hovered || panelHandle.pressed ? 1 : 0
                Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
            }
        }
        HoverHandler { id: overlayHover }
        Item {
            anchors.fill: parent
            z: 20
            DragHandler {
                target: null
                acceptedModifiers: Qt.ControlModifier
                grabPermissions: PointerHandler.CanTakeOverFromAnything
                onActiveChanged: if (active) root.detachFromPopup(root.popupKind, true, centroid.scenePressPosition)
            }
        }
        WindowShape {
            id: popupShape
            anchors.fill: parent
            z: 1000
            input: false
            spec: Theme.panelShapeFor(Theme.windowRadius, Theme.windowRadius)
            active: spec !== null
        }
        WindowBorder {
            anchors.fill: parent
            z: 999
            borderLeft: root.frL; borderTop: root.frT; borderRight: root.frR; borderBottom: root.frB
            radiusTL: Theme.windowRadius; radiusTR: Theme.windowRadius
            radiusBL: Theme.windowRadius; radiusBR: Theme.windowRadius
            shape: popupShape.active ? popupShape : null
            visible: root.frameDrawn
        }
        Repeater {
            model: [Qt.LeftEdge, Qt.RightEdge]
            MouseArea {
                required property int modelData
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                anchors.topMargin: 12
                x: modelData === Qt.LeftEdge ? 0 : parent.width - width
                width: 5
                z: 11
                cursorShape: Qt.SizeHorCursor
                onPressed: (m) => {
                    root.beginResizeHold()
                    root.beginPopupResize(modelData)
                    WindowCtl.startSystemResize(miniWin, modelData, root)
                }
            }
        }
        Repeater {
            model: [Qt.LeftEdge, Qt.RightEdge]
            MouseArea {
                required property int modelData
                x: modelData === Qt.LeftEdge ? 0 : parent.width - width
                width: 12
                height: 12
                z: 12
                cursorShape: modelData === Qt.LeftEdge ? Qt.SizeFDiagCursor : Qt.SizeBDiagCursor
                onPressed: (m) => {
                    root.popupCornerGrab = NaN
                    root.popupCornerDrag = true
                    root.beginResizeHold()
                    root.beginPopupResize(modelData)
                    WindowCtl.startSystemResize(miniWin, modelData | Qt.TopEdge, root)
                }
            }
        }
        Connections {
            target: WindowCtl
            enabled: root.popupCornerDrag
            function onPopupCursor(above) {
                if (isNaN(root.popupCornerGrab)) root.popupCornerGrab = above - miniQueueOverlay.height
                root.miniPanelH = Math.max(120, Math.min(root.popupMaxH, above - root.popupCornerGrab))
                panelHSaveTimer.restart()
            }
            function onMainGeometry() {
                root.popupCornerDrag = false
            }
        }
        Item {
            anchors.fill: parent
            visible: !root.miniVisWanted && !root.queueInWindow
            TapHandler {
                acceptedButtons: Qt.RightButton
                onTapped: (ev) => {
                    const g = parent.mapToItem(null, ev.position.x, ev.position.y)
                    root.openPopupMenu(g.x, g.y)
                }
            }
        }
        QueuePanel {
            id: popupQueuePanel
            parent: root.queueInWindow ? (queueWin ? queueWin.body : null) : miniQueueOverlay
            anchors.fill: parent
            anchors.leftMargin: root.queueInWindow ? 0 : root.frL
            anchors.topMargin: root.queueInWindow ? 0 : root.frTop
            anchors.rightMargin: root.queueInWindow ? 0 : root.frR
            anchors.bottomMargin: root.queueInWindow ? 0 : root.frB
            visible: root.queueInWindow ? queueWin !== null && queueWin.open : !root.miniVisWanted
            fullWidth: true
            miniHost: true
            grounded: !root.queueInWindow
            preload: true
            contextMenu: contextMenu
            trackMenu: (t) => root.trackActs(t, false)
            menuHost: root.queueInWindow ? queueWin : null
            menuTail: root.queueInWindow ? () => root.windowActs(queueWin) : root.popupActs
        }
        Surface {
            id: miniVisSlot
            readonly property string themeScope: "mini.visualizer"
            readonly property string themeLabel: "Visualizer popup"
            anchors.fill: parent
            visible: root.miniVisWanted
            role: "window"
            GroundPicture {
                anchors.fill: parent
                anchors.margins: Theme.windowRadius
                visible: root.popupVideoMode
                Image {
                    anchors.fill: parent
                    source: GridUi.art(PlayerState.trackThumbnail, visible, parent, GridUi.srcOf(PlayerState.currentTrack)); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                    sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, -1) : Qt.size(-1, -1)
                    fillMode: Image.PreserveAspectCrop
                    asynchronous: true
                    opacity: 1 - popupVideo.fade
                    visible: opacity > 0.01
                }
                VideoSurface {
                    id: popupVideo
                    anchors.fill: parent
                    running: root.popupVideoMode && root.miniVisWanted && root.miniQueueShown
                             && PlayerState.hasVideo
                    frozen: root.resizeFreeze || !PlayerState.isPlaying
                    fit: root.videoFit
                    filter: Theme.mediaVideoCode
                    property real fade: hasFrame ? 1 : 0
                    Behavior on fade { enabled: Theme.fades; NumberAnimation { duration: 300 } }
                    opacity: fade * Theme.videoOpacity
                    visible: opacity > 0.01
                    TapHandler {
                        acceptedButtons: Qt.RightButton
                        enabled: popupVideo.fade > 0.5
                        onTapped: (ev) => {
                            const g = popupVideo.mapToItem(null, ev.position.x, ev.position.y)
                            root.openVideoMenu(g.x, g.y, root)
                        }
                    }
                }
            }
            Skeleton {
                anchors.fill: parent
                anchors.margins: Theme.windowRadius
                radius: Theme.windowRadius
                shimmer: true
                opacity: 0.6
                visible: root.popupVideoMode && (PlayerState.videoPending || PlayerState.loading) && !PlayerState.hasVideo
            }
            PopupModeToggle {
                anchors.top: parent.top
                anchors.left: parent.left
                anchors.margins: Math.max(1, Theme.windowRadius) + Theme.gap(10)
                z: 10
                video: root.miniPopupVideo
                visible: PlayerState.videoSupported && VisualizerStatus.available
                opacity: overlayHover.hovered ? 1 : 0
                Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                onPicked: (v) => { root.miniPopupVideo = v; Settings.uiSet("miniPopupVideo", v) }
            }
        }
    }

    Loader {
        id: queueWinLoader
        active: !GridUi.releaseClosed
        sourceComponent: DetachedWindow {
            id: qWin
            kind: "queue"
            clickThrough: root.clickThrough
            releaseClosed: GridUi.releaseClosed
            failShown: root.failHost === kind
            failChoices: root.failBrowsers
            failBusy: root.failBusy
            failStale: root.ytdlpStale.length > 0
            onFailAnswered: (a) => root.answerFailure(a)
            listEmpty: popupQueuePanel.empty
            contentReady: () => popupQueuePanel.settled()
            defaultControls: root.detachedControls
            onFrameShown: root.windowFramed(qWin)
            recordOpen: root.layoutRecording
            onReattachRequested: root.reattach(qWin)
            onVisibleChanged: if (visible && root.clickThrough) root.syncPanelInput()
            onResizeStarting: root.beginDetachedResize(qWin)
            onClosed: root.activateAfterDetachedClose()
            onReleased: root.dropWindow(queueWinLoader)
            onMenuRequested: (x, y) => root.openWindowMenu(qWin, x, y)
            onPressedAnywhere: root.errorPressedAway()
        }
    }
    readonly property var queueWin: queueWinLoader.item
    Loader {
        id: visWinLoader
        active: !GridUi.releaseClosed
        sourceComponent: DetachedWindow {
            id: vWin
            kind: "vis"
            clickThrough: root.clickThrough
            releaseClosed: GridUi.releaseClosed
            onHoveredChanged: if (PlayerState.videoSupported) root.schedulePrepareWindow("video", hovered)
            failShown: root.failHost === kind
            failChoices: root.failBrowsers
            failBusy: root.failBusy
            failStale: root.ytdlpStale.length > 0
            onFailAnswered: (a) => root.answerFailure(a)
            defaultControls: root.detachedControls
            onFrameShown: root.windowFramed(vWin)
            recordOpen: root.layoutRecording
            onReattachRequested: root.reattach(vWin)
            onVisibleChanged: if (visible && root.clickThrough) root.syncPanelInput()
            onResizeStarting: root.beginDetachedResize(vWin)
            onClosed: root.activateAfterDetachedClose()
            onReleased: root.dropWindow(visWinLoader)
            onMenuRequested: (x, y) => root.openWindowMenu(vWin, x, y)
            onPressedAnywhere: root.errorPressedAway()
            readonly property Item slot: visSlot
            Item { id: visSlot; parent: vWin.body; anchors.fill: parent }
            Row {
                parent: vWin.body
                anchors.top: parent.top
                anchors.left: parent.left
                anchors.margins: Math.max(1, Theme.windowRadius) + Theme.gap(10)
                z: 25
                spacing: Theme.gap(6)
                opacity: vWin.hovered ? 1 : 0
                Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                PopupModeToggle {
                    visible: PlayerState.videoSupported && !(root.videoWin !== null && root.videoWin.open)
                    video: false
                    onPicked: (v) => { if (v) root.swapMedia("video") }
                }
            }
            OverlayControls {
                parent: vWin.body
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottom: parent.bottom
                anchors.bottomMargin: Math.max(1, Theme.windowRadius) + Theme.gap(10) + (Theme.toggles === "segment" ? Theme.tabTrackPad : 0)
                                      + (vWin.shaped ? vWin.frB : 0)
                z: 20
                shown: vWin.overlay && vWin.open && vWin.hovered
            }
        }
    }
    readonly property var visWin: visWinLoader.item
    Loader {
        id: videoWinLoader
        active: !GridUi.releaseClosed
        sourceComponent: DetachedWindow {
            id: vdWin
            kind: "video"
            clickThrough: root.clickThrough
            releaseClosed: GridUi.releaseClosed && !root.npVideoShown
            onHoveredChanged: if (VisualizerStatus.available) root.schedulePrepareWindow("vis", hovered)
            failShown: root.failHost === kind
            failChoices: root.failBrowsers
            failBusy: root.failBusy
            failStale: root.ytdlpStale.length > 0
            onFailAnswered: (a) => root.answerFailure(a)
            defaultControls: root.detachedControls
            onFrameShown: root.windowFramed(vdWin)
            recordOpen: root.layoutRecording
            onReattachRequested: root.reattach(vdWin)
            onVisibleChanged: if (visible && root.clickThrough) root.syncPanelInput()
            onResizeStarting: root.beginDetachedResize(vdWin)
            onClosed: root.activateAfterDetachedClose()
            onReleased: root.dropWindow(videoWinLoader)
            onMenuRequested: (x, y) => root.openWindowMenu(vdWin, x, y)
            onPressedAnywhere: root.errorPressedAway()
            readonly property var video: windowVideo
            WindowVideo {
                id: windowVideo
                parent: vdWin.body
                anchors.fill: parent
                open: vdWin.open
                warm: PlayerState.hasVideo
                poster: PlayerState.trackThumbnail
                posterSource: GridUi.srcOf(PlayerState.currentTrack)
                frozen: root.resizeFreeze || !PlayerState.isPlaying
                fit: root.videoFit
            }
            Row {
                parent: vdWin.body
                anchors.top: parent.top
                anchors.left: parent.left
                anchors.margins: Math.max(1, Theme.windowRadius) + Theme.gap(10)
                z: 25
                spacing: Theme.gap(6)
                opacity: vdWin.controlsShown ? 1 : 0
                Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                PopupModeToggle {
                    visible: VisualizerStatus.available && !(root.visWin !== null && root.visWin.open)
                    video: true
                    onPicked: (v) => { if (!v) root.swapMedia("vis") }
                }
            }
            OverlayControls {
                parent: vdWin.body
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottom: parent.bottom
                anchors.bottomMargin: Math.max(1, Theme.windowRadius) + Theme.gap(10) + (Theme.toggles === "segment" ? Theme.tabTrackPad : 0)
                                      + (vdWin.shaped ? vdWin.frB : 0)
                z: 20
                shown: vdWin.overlay && vdWin.open && vdWin.controlsShown
            }
        }

    }
    readonly property var videoWin: videoWinLoader.item
    readonly property Item visSlot: visWin ? visWin.slot : null
    function dropWindow(loader) {
        Qt.callLater(() => { if (GridUi.releaseClosed && loader.item && !loader.item.open && !loader.item.built) {
            loader.active = false; trimTimer.interval = 2000; trimTimer.restart() } })
    }
    function winPrefs(kind) { const p = Settings.uiGet("window." + kind, null); return p && typeof p === "object" ? p : ({}) }
    Window {
        id: miniWin
        onActiveChanged: {
            if (MELO_FOCUS_DEBUG) console.log("[focus-debug] miniWin.active", active)
            if (active) root.raisePopupHost("active")
        }
        transientParent: root.isWindows ? null : root
        PointHandler {
            enabled: root.isX11 && root.miniQueueShown
            onActiveChanged: if (active) root.raisePopupHost("press")
        }
        width: 1000
        height: root.barH
        onHeightChanged: if (Math.round(height) !== root.barH) Qt.callLater(root.refitMiniWindow)
        minimumWidth: root.leastWidth
        color: "transparent"
        title: "melo-mini"
        flags: Qt.Window | Qt.FramelessWindowHint
               | (Qt.platform.os === "windows" && !(typeof WindowCtl !== "undefined" && WindowCtl.windowsPartOff("minibox"))
                  ? Qt.WindowSystemMenuHint | Qt.WindowMinimizeButtonHint : 0)
        visible: true

        HoverHandler { id: miniHover; enabled: root.miniPlayer }
        PressAway { onPressedAway: root.errorPressedAway() }
        PickHost { id: miniPickHost }
        Component.onCompleted: {
            contentItem.objectName = "scope:mini"
            root.fitMiniHeight(root.barH)
            if (typeof WindowCtl !== "undefined") WindowCtl.setNoEdgeTiling(miniWin, true)
        }
        PlayFailDialog {
            parent: miniWin.contentItem
            z: 9500
            shown: root.failHost === "mini" && root.miniPlayer
            cause: PlayerState.failCause
            reason: PlayerState.failReason
            source: PlayerState.failSource
            sourceName: PlayerState.failSourceName
            stale: root.ytdlpStale.length > 0
            choices: root.failBrowsers
            signedIn: AccountStore.guestSignedIn
            busy: root.failBusy
            onAnswered: (a) => root.answerFailure(a)
        }
        ClickThroughBadge {
            id: miniClickBadge
            parent: miniWin.contentItem
            x: Theme.lockPlace === "left" ? Theme.gap(4)
             : Theme.lockPlace === "centre" ? (parent.width - width) / 2
             : parent.width - width - Theme.gap(4)
            y: look === "tab" ? 0 : Theme.gap(4)
            z: 9000
            visible: root.clickThrough && root.miniPlayer
            onXChanged: if (visible) root.syncPluginMini()
            onYChanged: if (visible) root.syncPluginMini()
            onReleased: root.clickThrough = false
        }
        WindowShape {
            id: miniShape
            parent: miniWin.contentItem
            anchors.fill: parent
            z: 10000000
            spec: Theme.shapeFor(Theme.windowRadius, Theme.windowRadius)
            active: spec !== null
        }
        MouseArea {
            visible: root.miniPlayer
            anchors.fill: parent
            z: 950
            hoverEnabled: true
            containmentMask: miniShape.edgeRing
            acceptedButtons: Qt.LeftButton
            function sideAt(x) {
                const n = miniShape.edgeNormalAt(x, height / 2)
                return n.x < -0.35 ? Qt.LeftEdge : n.x > 0.35 ? Qt.RightEdge : 0
            }
            cursorShape: containsMouse && sideAt(mouseX) ? Qt.SizeHorCursor : Qt.ArrowCursor
            onPressed: (m) => {
                const e = sideAt(m.x)
                if (!e) { m.accepted = false; return }
                root.beginResizeHold()
                root.beginPopupResize(e)
                WindowCtl.startSystemResize(miniWin, e, miniWin)
                m.accepted = true
            }
        }
        onWidthChanged: if (root.miniPlayer) {
            if (root.miniQueueShown && root.width < width) root.width = width
            sizeSaveTimer.restart()
            if (root.wantBlur && Theme.windowRadius > 0)
                WindowCtl.setBlurBehind(miniWin, true)
        }
        Surface {
            anchors.fill: parent
            role: "window"
            radius: Theme.windowRadius
            visible: root.miniVisible
            opacity: root.miniContentOpacity
        }
        DepthPlane { id: miniUnderBar; depth: "underBar"; visible: root.miniVisible; opacity: root.miniContentOpacity }
        BackgroundLayer {
            readonly property bool pickThrough: true
            parent: Bg.miniPlane(Theme.bgDepth) === "overBar" ? miniOverBar
                  : Bg.miniPlane(Theme.bgDepth) === "overFrame" ? miniOverFrame
                  : Bg.miniPlane(Theme.bgDepth) === "top" ? miniTop : miniUnderBar
            miniMode: true
            hold: root.sysDragging
            anchors.fill: parent
            readonly property bool _preserve: !!(Theme.background && Theme.background.preserveInMini)
            renderW: _preserve ? root.lastFullWidth : width
            renderH: _preserve ? root.lastFullHeight : height
            renderX: 0
            renderY: _preserve ? (height - root.lastFullHeight) : 0
            visible: !(Theme.background && Theme.background.showInMini === false)
        }
        WindowBorder {
            readonly property bool card: Theme.windowBorderFit === "parts" && miniBar.shownBacking === "floating"
            x: card ? miniBar.inset - root.frL : 0
            y: card ? miniBar.cardTop - root.frT : 0
            width: card ? parent.width - 2 * miniBar.inset + root.frL + root.frR : parent.width
            height: card ? parent.height - miniBar.cardTop - miniBar.cardBottom + root.frT + root.frB : parent.height
            borderLeft: root.frL; borderTop: root.frT; borderRight: root.frR; borderBottom: root.frB
            radiusTL: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frL, root.frT) : Theme.windowRadius
            radiusTR: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frR, root.frT) : Theme.windowRadius
            radiusBL: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frL, root.frB) : Theme.windowRadiusBottom
            radiusBR: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frR, root.frB) : Theme.windowRadiusBottom
            shape: !card && miniShape.active ? miniShape : null
            visible: root.frameDrawn && root.miniVisible && height > 0
            opacity: root.miniContentOpacity
            z: 900
            readonly property bool framesWindow: !card
        }
        PlayerBar {
            id: miniBar
            objectName: "miniBar"
            settleLayout: "barMini:" + Theme.barMini
            barMenu: (sx, sy, host) => root.openBarMenu(sx, sy, host)
            anchors.fill: parent
            readonly property bool framedWindow: !(Theme.windowBorderFit === "parts" && shownBacking === "floating")
            readonly property bool shaped: miniShape.active && miniShape.hasShape
            anchors.leftMargin: framedWindow && !shaped ? root.frL : 0
            anchors.topMargin: framedWindow && !shaped ? root.frTop : 0
            anchors.rightMargin: framedWindow && !shaped ? root.frR : 0
            anchors.bottomMargin: framedWindow && !shaped ? root.frB : 0
            edgeRadius: shaped ? 0
                      : framedWindow ? Math.max(0, Theme.windowRadius - Math.max(root.frL, root.frT, root.frR, root.frB)) : Theme.windowRadius
            mini: true
            cutLeft: shaped ? Math.max(root.frL, root.miniCutL) : 0
            cutRight: shaped ? Math.max(root.frR, root.miniCutR) : 0
            cutTop: framedWindow && shaped ? root.frTop : 0
            cutBottom: framedWindow && shaped ? root.frB : 0
            readonly property bool ownShape: framedWindow && shaped && Theme.windowShape !== null
            groundLeft: ownShape ? root.frL : 0
            groundTop: ownShape ? root.frTop : 0
            groundRight: ownShape ? root.frR : 0
            groundBottom: ownShape ? root.frB : 0
            otherCutLeft: playerBar.cutLeft
            otherCutRight: playerBar.cutRight
            otherCutTop: playerBar.cutTop
            otherCutBottom: playerBar.cutBottom
            layout: root.handoverLayout.length && !root.miniPlayer ? root.handoverLayout : "barMini:" + Theme.barMini
            backing: root.handoverBacking.length && !root.miniPlayer ? root.handoverBacking : Theme.backMini
            warmKeys: ["barMain:" + Theme.barMain, "barNp:" + Theme.barNp]
            visible: root.miniVisible
            opacity: root.miniContentOpacity
            holdAnims: root.sysDragging
            miniActive: root.miniPlayer
            eqActive: eqLoader.item ? eqLoader.item.visible : false
            visActive: (root.miniVisWanted && root.miniQueueShown) || root.anyMediaWindowOpen
            visAllowed: VisualizerStatus.available
            lyricsActive: root.lyricsShown
            lyricsMissing: root.lyricsMissing
            pluginSources: root.pluginSources
            stationList: root.stationList
            onLyricsToggle: root.toggleLyrics()
            onQueueToggle: CommandMap.invoke("toggleQueue")
        onIntent: (key) => root.keyIntent(key)
            onVisToggle: CommandMap.invoke("toggleVisualizer")
            onEqToggle: CommandMap.invoke("toggleEq")
            onVolumeOpen: (key) => volumeFlyout.openFor(key)
            onSignalPathOpen: (key) => signalPathFlyout.openFor(key)
            onVolumeMute: volumeFlyout.toggleMute()
            onDragStarted: root.holdFadeForDrag()
            onDragReleased: root.sysDragging = false
        }
        DepthPlane { id: miniOverBar; depth: "overBar"; z: 1; visible: root.miniVisible; opacity: root.miniContentOpacity }
        DepthPlane { id: miniOverFrame; depth: "overFrame"; z: 905; visible: root.miniVisible; opacity: root.miniContentOpacity }
        DepthPlane { id: miniTop; depth: "top"; z: 9999; visible: root.miniVisible; opacity: root.miniContentOpacity }
    }

    PlayerBar {
        barMenu: (sx, sy, host) => root.openBarMenu(sx, sy, host)
        objectName: "playerBar"
        settleLayout: root.mainLayoutNow
        enabled: !Theme.arranging
        layout: root.handoverLayout.length && root.miniPlayer ? root.handoverLayout
              : root.miniPlayer ? "barMini:" + Theme.barMini
              : Theme.arranging ? Theme.arrangeSlot + ":" + String(ThemeBackend.settings[Theme.arrangeSlot] || (Theme.arrangeSlot === "barNp" ? "centre" : "rows"))
              : (root.barView === 5 ? "barNp:" + Theme.barNp : "barMain:" + Theme.barMain)
        backing: Theme.arranging ? (Theme.arrangeSlot === "barNp" ? Theme.backNp : Theme.arrangeSlot === "barMini" ? Theme.backMini : Theme.backMain)
               : root.handoverBacking.length && root.miniPlayer ? root.handoverBacking
               : (root.barView === 5 ? Theme.backNp : Theme.backMain)
        mini: Theme.arranging && Theme.arrangeSlot === "barMini"
        customising: Theme.arranging
        warmKeys: ["barNp:" + Theme.barNp, "barMain:" + Theme.barMain, "barMini:" + Theme.barMini]
        id: playerBar
        cutLeft: root.shaped ? root.cutBarL : 0
        cutRight: root.shaped ? root.cutBarR : 0
        cutBottom: root.shaped ? root.barInB : 0
        groundLeft: root.ownShape ? root.barInL : 0
        groundRight: root.ownShape ? root.barInR : 0
        groundBottom: root.ownShape ? root.barInB : 0
        otherCutLeft: miniBar.cutLeft
        otherCutRight: miniBar.cutRight
        otherCutTop: miniBar.cutTop
        otherCutBottom: miniBar.cutBottom
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: root.shaped ? 0 : root.barInL
        anchors.rightMargin: root.shaped ? 0 : root.barInR
        anchors.bottomMargin: root.shaped ? 0 : root.barInB
        edgeRadius: root.shaped ? 0
                  : Math.max(0, root.bottomCornerRadius - Math.max(root.barInL, root.barInR, root.barInB))
        z: 10
        visible: root.fullBarVisible
        opacity: root.fullContentOpacity
        holdAnims: root.sysDragging
        miniActive: root.miniPlayer
        eqActive: eqLoader.item ? eqLoader.item.visible : false
        visActive: root.anyMediaWindowOpen
        visAllowed: VisualizerStatus.available
        lyricsActive: root.lyricsShown
        lyricsMissing: root.lyricsMissing
        pluginSources: root.pluginSources
        stationList: root.stationList
        onLyricsToggle: root.toggleLyrics()
        onQueueToggle: CommandMap.invoke("toggleQueue")
        onIntent: (key) => root.keyIntent(key)
        onVisToggle: CommandMap.invoke("toggleVisualizer")
        onEqToggle: CommandMap.invoke("toggleEq")
        onVolumeOpen: (key) => volumeFlyout.openFor(key)
        onSignalPathOpen: (key) => signalPathFlyout.openFor(key)
        onVolumeMute: volumeFlyout.toggleMute()
        onDragStarted: root.holdFadeForDrag()
        onDragReleased: root.sysDragging = false
        clickActive: PlayerState.view === 5 && root.npItem !== null && root.npItem.videoShown
        onNeutralClick: if (PlayerState.view === 5 && root.npItem && root.npItem.videoShown) root.npItem.toggleOverlay()
    }

    Loader {
        id: barArrange
        anchors.fill: playerBar
        z: 11
        property bool everOpened: false
        active: Theme.arranging || ThemeEdit.open || everOpened
        onActiveChanged: if (active) everOpened = true
        visible: Theme.arranging && root.fullBarVisible
        sourceComponent: BarArrange { bar: playerBar }
    }
    DropArea {
        id: windowDrop
        objectName: "windowDrop"
        anchors.fill: parent
        z: 13
        enabled: Theme.arranging && windowDrop.arranger !== null
        keys: ["application/x-melo-bar-element", "application/x-melo-bar-item"]
        readonly property BarArrange arranger: barArrange.item as BarArrange
        function at(d) { return windowDrop.mapToItem(windowDrop.arranger, d.x, d.y) }
        onEntered: (drag) => {
            let entry = null
            if (drag.formats.indexOf("application/x-melo-bar-element") >= 0) {
                try { entry = JSON.parse(drag.getDataAsString("application/x-melo-bar-element")) } catch (e) { entry = null }
                if (!entry) { drag.accepted = false; return }
            } else {
                let it = null
                try { it = JSON.parse(drag.getDataAsString("application/x-melo-bar-item")) } catch (e) { it = null }
                if (!it || it.slot !== Theme.arrangeSlot) { drag.accepted = false; return }
            }
            const p = windowDrop.at(drag)
            if (!windowDrop.arranger.dndEnter(entry, p.x, p.y)) drag.accepted = false
        }
        onPositionChanged: (drag) => { const p = windowDrop.at(drag); windowDrop.arranger.dndMove(p.x, p.y) }
        onExited: windowDrop.arranger.dndExit()
        onDropped: (drop) => { drop.accept(); windowDrop.arranger.dndDrop() }
    }
    Binding { target: playerBar; property: "docOverride"
              value: barArrange.item ? barArrange.item.previewDoc : null
              when: Theme.arranging && barArrange.item !== null }
    Surface {
        id: ytdlpToast
        readonly property real mb: 1048576
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: playerBar.settledHeight + root.barFoot + root.barRingTop + root.upperFoot
                              + Theme.gap(44)
        width: ytdlpToastText.implicitWidth + Theme.inset("toast", "left") + Theme.inset("toast", "right")
        height: Theme.inset("toast", "top") + 16 + Theme.inset("toast", "bottom")
        radius: (Theme.radii.toast < 0 ? height / 2 : Theme.radii.toast)
        role: "toast"
        readonly property string edgeKey: Theme.edgeKey("toast", this)
        borderWidth: edgeKey.length ? 1 : 0
        borderRole: edgeKey
        readonly property string themeScope: "toast"
        visible: sidecar.ytdlpState === "downloading" && root.fullBarVisible
        opacity: root.fullContentOpacity
        z: 12
        InkText {
            id: ytdlpToastText
            readonly property string themeScope: "toast.ytdlp"
            readonly property string themeLabel: "yt-dlp download"
            x: Theme.inset("toast", "left")
            y: Theme.inset("toast", "top") + (16 - implicitHeight) / 2
            ink: "text"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily; features: { "tnum": 1 } }
            text: {
                const got = sidecar.ytdlpReceived, total = sidecar.ytdlpTotal
                if (got <= 0) return "Downloading yt-dlp"
                const size = (got / ytdlpToast.mb).toFixed(1)
                return "Downloading yt-dlp  " + (total > 0 ? size + " / " + (total / ytdlpToast.mb).toFixed(1) : size) + " MB"
            }
        }
    }
    Surface {
        id: safeStartToast
        property bool open: typeof SafeStartNote === "string" && SafeStartNote.length > 0
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: playerBar.settledHeight + root.barFoot + root.barRingTop + root.upperFoot
                              + Theme.gap(44)
        width: safeStartText.implicitWidth + Theme.inset("toast", "left") + Theme.inset("toast", "right")
        height: Theme.inset("toast", "top") + 16 + Theme.inset("toast", "bottom")
        radius: Theme.radiusMd
        role: "toast"
        readonly property string edgeKey: Theme.edgeKey("toast", this)
        borderWidth: edgeKey.length ? 1 : 0
        borderRole: edgeKey
        readonly property string themeScope: "toast"
        visible: open && root.fullBarVisible
        opacity: root.fullContentOpacity
        z: 12
        InkText {
            id: safeStartText
            readonly property string themeScope: "toast.safeStart"
            readonly property string themeLabel: "Safe start"
            x: Theme.inset("toast", "left")
            y: Theme.inset("toast", "top") + (16 - implicitHeight) / 2
            ink: "text"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
            text: safeStartToast.open ? SafeStartNote : ""
        }
        TapHandler { onTapped: safeStartToast.open = false }
        Timer { running: safeStartToast.open; interval: 20000; onTriggered: safeStartToast.open = false }
    }
    function startArrange(slot) { Theme.arrangeSlot = slot || "barMain"; Theme.arranging = true }

    function editAppearance(x, y, pick) {
        const mini = root.miniPlayer
        themeEditorLoader.active = true
        const editor = themeEditorLoader.item as ThemeEditorWindow
        editor.openBeside(pick === undefined ? x === undefined : pick, mini ? miniWin : null)
        if (x !== undefined) (mini ? miniPickHost : mainPickHost).pickHere(x, y, 1)
    }
    function editLayout(slot) {
        if (root.miniPlayer) root.toggleMini()
        themeEditorLoader.active = true
        Theme.arrangeSlot = slot || "barMain"
        const editor = themeEditorLoader.item as ThemeEditorWindow
        ThemeEdit.choose("layout")
        editor.openBeside(false, null)
    }
    property string sampleKind: ""
    function openSample(kind) {
        root.sampleKind = kind
        if (kind === "Context menu")
            contextMenu.open(root.width / 2 - 80, root.height / 3,
                             [{ label: "Play" }, { label: "Add to queue" }, { label: "Go to album", rule: true }], root)
        else if (kind === "Dialog") promptDialog.noticeDialog("A dialog, to pick and edit", "OK", "", () => root.sampleKind = "")
        else if (kind === "Tooltip") Tip.show("A tooltip, to pick and edit", sampleToast)
        sampleTimer.restart()
    }
    Timer { id: sampleTimer; interval: 30000; onTriggered: { if (root.sampleKind === "Tooltip") Tip.hide(sampleToast); root.sampleKind = "" } }
    Surface {
        id: sampleToast
        readonly property string themeScope: "toast"
        readonly property string themeElement: "toast"
        visible: root.sampleKind === "Toast" || root.sampleKind === "Tooltip"
        opacity: root.sampleKind === "Toast" ? 1 : 0
        anchors.horizontalCenter: parent.horizontalCenter
        y: parent.height / 2
        z: 900
        width: sampleToastText.implicitWidth + Theme.inset("toast", "left") + Theme.inset("toast", "right")
        height: Theme.inset("toast", "top") + 16 + Theme.inset("toast", "bottom")
        radius: (Theme.radii.toast < 0 ? height / 2 : Theme.radii.toast)
        role: "toast"
        readonly property string edgeKey: Theme.edgeKey("toast", this)
        borderWidth: edgeKey.length ? 1 : 0
        borderRole: edgeKey
        InkText {
            id: sampleToastText
            readonly property string themeScope: "toast.sample"
            readonly property string themeLabel: "Sample toast"
            anchors.centerIn: parent
            text: "A toast, to pick and edit"
            ink: "text"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
    }
    PickHost { id: mainPickHost }
    Binding { target: root.contentItem; property: "objectName"; value: root.miniPlayer ? "scope:mini" : "scope:window" }
    Loader {
        id: themeEditorLoader
        active: false
        sourceComponent: ThemeEditorWindow {
            hostWindow: root
            arranger: barArrange.item
            transientParent: root
            openSample: (k) => root.openSample(k)
            onVisibleChanged: if (!visible) root.releaseWindow(themeEditorLoader)
        }
    }
    readonly property bool arrangeDragging: { const a = barArrange.item as BarArrange; return !!a && a.dragItem !== null }
    Shortcut { sequence: SC.toQt(root.sc.editUndo); enabled: Theme.arranging && !ThemeEdit.open && !!root.sc.editUndo && !root.arrangeDragging; onActivated: ThemeBackend.undo() }
    Shortcut { sequence: SC.toQt(root.sc.editRedo); enabled: Theme.arranging && !ThemeEdit.open && !!root.sc.editRedo && !root.arrangeDragging; onActivated: ThemeBackend.redo() }
    Shortcut {
        sequence: "Ctrl+Shift+A"
        context: Qt.ApplicationShortcut
        onActivated: { if (!(themeEditorLoader.item && themeEditorLoader.item.visible)) root.editAppearance(); else PickBridge.active = true }
    }
    readonly property int barView: PlayerState.view === 5 && !(root.npItem && root.npItem.onScreen) ? root.lastOtherView : PlayerState.view
    property int lastOtherView: PlayerState.view === 5 ? 1 : PlayerState.view
    Connections { target: PlayerState; function onViewChanged() { if (PlayerState.view !== 5) root.lastOtherView = PlayerState.view } }

    Surface {
        readonly property string themeScope: "header.band"
        readonly property string themeLabel: "Header band"
        x: (root.shaped && !root.ownShape) || (root.headTitle && Theme.borderTitle) ? 0 : root.frL
        y: root.headY + root.contentTop
        width: parent.width - x - ((root.shaped && !root.ownShape) || (root.headTitle && Theme.borderTitle) ? 0 : root.frR)
        height: root.headH
        visible: Theme.headerGroup !== "separate" && root.fullBarVisible && height > 0
        opacity: root.fullBaseOpacity
        role: root.headTitle ? "title" : "chrome"
        backdrop: ground
        overBackground: true
        overBackgroundTop: root.headTitle ? root.titleBandBottom - root.contentTop : 0
        topLeftRadius: root.headTitle ? root.topCornerRadius : 0
        topRightRadius: root.headTitle ? root.topCornerRadius : 0
    }
    Column {
        id: mainColumn
        readonly property string themeElement: "window"
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.bottomMargin: playerBar.settledHeight + root.barFoot + root.barRingTop + root.upperFoot
        anchors.topMargin: root.contentTop
        opacity: root.fullBaseOpacity
        visible: root.fullBarVisible
        clip: true

        TitleBar {
            id: mainTitle
            showAccount: true
            maximizeState: root.sysCorners ? WindowCtl.maximizeButtonState : 0
            prompt: promptDialog
            onNewProfileRequested: AccountStore.withSignInServices(() => mainTitle.newProfile("New profile name", "", {}))
            function newProfile(title, initial, picked) {
                promptDialog.promptDialog(title, initial, (name, _, picks) => {
                    if (!name || !name.trim()) return
                    const n = name.trim()
                    sidecar.rpc("cookies/create", AccountStore.createParams(n, picks), (r) => {
                        if (!r.ok) { mainTitle.newProfile(String(r.error), n, picks); return }
                        Settings.cookieProfile = n
                        Settings.cookieSource = "guest"
                    })
                }, () => AccountStore.signInServices, picked)
            }
            backdrop: ground
            readonly property bool fills: Theme.borderTitle || root.shaped
            cutLeft: root.cutTitleL - (fills ? 0 : root.frL)
            cutRight: root.cutTitleR - (fills ? 0 : root.frR)
            ground: !root.headTitle
            radiusCap: root.shaped ? root.cornerRadius : root.titleRadiusCap
            x: fills ? 0 : root.frL
            width: parent.width - (fills ? 0 : root.frL + root.frR)
            pinned: root.alwaysOnTop
            pinMode: WindowCtl.pinMode
            searchActive: root.showSearch
            settingsActive: settingsLoader.item ? settingsLoader.item.visible : false
            onDragStarted: root.holdFadeForDrag()
            onDragReleased: root.sysDragging = false
            onPinToggle: CommandMap.invoke("togglePin")
            onSearchToggle: CommandMap.invoke("toggleSearch")
            onSettingsToggle: CommandMap.invoke("openSettings")
            onMenuRequested: (x, y) => root.sysCorners ? WindowCtl.showWindowMenu(root, x, y)
                                                       : contextMenu.open(x, y, [], root)
        }

        Item { width: 1; height: Theme.borderTitle ? root.frT : 0 }
        Item { id: titleRuleRow; width: 1; height: Theme.headerGrid && mainTitle.visible ? Theme.gridRule : 0 }
        Rectangle {
            id: searchBarRect
            readonly property string themeElement: "header"
            readonly property string themeScope: "header"
            x: root.shaped ? 0 : root.frL
            width: parent.width - (root.shaped ? 0 : root.frL + root.frR)
            readonly property int fieldH: Math.max(28 + Theme.inset("input", "top") + Theme.inset("input", "bottom"),
                                                   Theme.lineH(13, "placeholder") + 2)
            readonly property int topPad: Theme.inset("header", "top")
            readonly property int botPad: Theme.inset("header", "bottom")
            function yFor(h) { return grid ? 0 : topPad + (rowH - topPad - botPad - h) / 2 }
            readonly property bool grid: Theme.headerGrid && !combined
            readonly property real rule: Theme.gridRule
            readonly property real cellH: rowH + rule
            readonly property int least: fieldH < 28 ? fieldH : Theme.ctl(28)
            readonly property int rowH: grid ? Math.max(fieldH, least) + rule
                                             : Math.max(fieldH, least) + topPad + botPad
            readonly property real cutL: root.shaped ? root.cutLOf(searchBarRect) : 0
            readonly property real cutR: root.shaped ? root.cutROf(searchBarRect) : 0
            readonly property real fieldBottom: grid ? cellH : yFor(fieldH) + fieldH
            readonly property real openH: fieldBottom + botPad + filterRow.height + botPad
            height: root.showSearch ? (root.showFilters ? openH : rowH) : 0
            readonly property bool combined: root.showSearch && Theme.headerCanCombine(width, tabBar.implicitWidth)
            visible: height > 0
            color: "transparent"
            clip: true

            Surface {
                anchors.fill: parent
                anchors.leftMargin: root.ownShape ? root.frL : 0
                anchors.rightMargin: root.ownShape ? root.frR : 0
                z: -1
                visible: !root.headSearch
                role: "chrome"
                backdrop: ground
                overBackground: true
            }

            Behavior on height {
                enabled: Theme.fades
                NumberAnimation { duration: 120; easing.type: Easing.OutQuad }
            }

            Surface {
                id: filterToggle
                readonly property string themeScope: "search.filters"
                readonly property string themeLabel: "Filters"
                y: searchBarRect.yFor(height)
                anchors.right: parent.right
                anchors.rightMargin: (searchBarRect.grid ? -searchBarRect.rule
                                      : Theme.textAxisEnd > 0 && words && ftWord.item ? Theme.textAxisEnd - (ftWord.item as TextKey).inkR
                                      : Theme.inset("header", "right")) + searchBarRect.cutR
                readonly property bool words: Theme.toolButtons === "text"
                readonly property real wordW: ftWord.item ? (ftWord.item as TextKey).implicitWidth : 0
                readonly property real edgeW: searchBarRect.grid ? Theme.edgeColumn(0) : 0
                width: searchBarRect.grid ? (edgeW > 0 ? edgeW + searchBarRect.rule : words ? wordW + 2 * Theme.ctl(9) + 2 * searchBarRect.rule : searchBarRect.cellH)
                     : words ? wordW : Theme.iconBtn
                height: searchBarRect.grid ? searchBarRect.cellH : words ? searchBarRect.fieldH : Theme.iconBtn
                radius: (Theme.radii.iconButton < 0 ? height / 2 : Theme.radii.iconButton)
                role: words && !searchBarRect.grid ? "" : Theme.faceOf("icon", ftMa.containsMouse, ftMa.pressed, root.showFilters)
                borderWidth: searchBarRect.grid ? searchBarRect.rule : words ? 0 : 1
                borderRole: root.hasFilters ? "accent"
                          : (ftMa.containsMouse && !root.showFilters) ? "borderStrong" : "border"
                Loader {
                    id: ftWord
                    active: filterToggle.words
                    anchors.centerIn: parent
                    sourceComponent: TextKey {
                        objectName: "filtersWord"
                        word: qsTr("filters")
                        ink: root.hasFilters || root.showFilters ? "highlight" : ftMa.containsMouse ? "textSoft" : "textDim"
                        active: root.showFilters
                        hovered: ftMa.containsMouse
                        ground: "chrome"
                        pressed: ftMa.pressed
                    }
                }
                Icon {
                    visible: !filterToggle.words
                    anchors.centerIn: parent
                    anchors.horizontalCenterOffset: Theme.pressShift(ftMa.pressed)
                    anchors.verticalCenterOffset: Theme.pressShift(ftMa.pressed)
                    name: "filter"; size: Theme.glyph(14)
                    ink: root.hasFilters ? "highlight"
                       : root.showFilters ? "textOnActive"
                       : Theme.btnInk(ftMa.containsMouse ? "text" : "textSoft")
                }
                MouseArea { id: ftMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: root.showFilters = !root.showFilters }
            }

            component FilterSelect: SelectHead {
                id: fs
                property var options: []
                property string value
                signal picked(string v)
                function labelFor(v) {
                    for (const o of options) if (o.value === v) return o.label
                    return v
                }
                label: labelFor(value)
                fontSize: 13
                menu: filterMenu
                implicitHeight: filterRow.ctlH
                onClicked: {
                    const p = fs.mapToItem(null, 0, fs.height + 2)
                    filterMenu.openAt(root, p.x, p.y, fs.options.map(o =>
                        ({ label: o.label, check: Theme.listMenus && o.value === fs.value, act: () => fs.picked(o.value) })), fs)
                }
            }
            DropMenu { id: filterMenu }
            Flow {
                id: filterRow
                objectName: "searchFilterRow"
                y: searchBarRect.fieldBottom + searchBarRect.botPad
                anchors.left: parent.left
                anchors.leftMargin: Theme.inset("header", "left") + searchBarRect.cutL
                width: parent.width - anchors.leftMargin - Theme.inset("header", "right") - searchBarRect.cutR
                spacing: Theme.gap(14)
                readonly property real ctlH: tabBar.tabH
                visible: root.showFilters || searchBarRect.height > searchBarRect.rowH

                component FilterGroup: Row {
                    property alias label: fgLabel.text
                    property string themeScope
                    default property alias content: fgSlot.data
                    spacing: Theme.gap(6)
                    height: filterRow.ctlH
                    InkText { id: fgLabel; anchors.verticalCenter: parent.verticalCenter
                           ink: enabled ? "textFaint" : "controlOff"
                           step: Theme.typeOn ? "label@13" : ""
                           font { pixelSize: Theme.fs(13, "label"); family: Theme.fontFamily } }
                    Item { id: fgSlot; width: childrenRect.width; height: parent.height }
                }
                Repeater {
                    readonly property bool themeInstances: true
                    model: root.filterRows
                    FilterGroup {
                        id: fg
                        required property var modelData
                        label: modelData.label
                        themeScope: modelData.own ? "search.filter" : SearchFilters.scopeOf(modelData.key)
                        enabled: !root.undatedSearch || (modelData.key !== "uploadDate" && modelData.key !== "duration")
                        FilterSelect {
                            objectName: "searchFilter_" + fg.modelData.key
                            options: fg.modelData.options
                            value: root.searchChoice[fg.modelData.key] !== undefined ? root.searchChoice[fg.modelData.key]
                                                                                    : fg.modelData.options[0].value
                            onPicked: (v) => root.chooseFilter(fg.modelData.key, v)
                        }
                    }
                }
                InkText {
                    readonly property string themeScope: "search.clear"
                    readonly property string themeLabel: "Clear filters"
                    visible: root.hasFilters
                    height: filterRow.ctlH
                    verticalAlignment: Text.AlignVCenter
                    text: "Clear"
                    ink: fcMa.containsMouse ? "text" : "textDim"
                    step: Theme.typeOn ? "label@13" : ""
                    font { pixelSize: Theme.fs(13, "label"); family: Theme.fontFamily }
                    MouseArea { id: fcMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: root.clearFilters() }
                }
            }

            InputField {
                searchBox: true
                textInput: searchInput
                y: searchBarRect.yFor(height)
                anchors.left: searchBarRect.combined ? tabBar.right : parent.left
                anchors.right: filterToggle.left
                anchors.leftMargin: searchBarRect.combined ? Theme.gap(4)
                                  : (searchBarRect.grid ? -searchBarRect.rule : Theme.inset("header", "left")) + searchBarRect.cutL
                anchors.rightMargin: searchBarRect.grid ? -searchBarRect.rule : Theme.gap(6)
                readonly property string themeElement: "textInput"
                readonly property string themeScope: "search.field"
                readonly property string themeLabel: "Search field"
                height: searchBarRect.grid ? searchBarRect.cellH : searchBarRect.fieldH
                radius: (Theme.radii.input < 0 ? height / 2 : Theme.radii.input)

                readonly property bool wordsOnAxis: Theme.textAxis > 0 && !searchBarRect.grid && !searchBarRect.combined
                                                    && Theme.glyphIsText("search") && Theme.glyphOf("search").text === ""
                Icon {
                    id: searchIcon
                    visible: !parent.wordsOnAxis
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.left: parent.left
                    anchors.leftMargin: Theme.textAxis > 0 && searchBarRect.grid ? Theme.textAxis + searchBarRect.rule
                                      : Theme.inset("input", "left")
                    name: "search"; size: Theme.glyph(13); ink: "textFaint"
                }
                TextInput {
                    id: searchInput
                    anchors.fill: parent
                    anchors.leftMargin: parent.wordsOnAxis
                        ? Theme.textAxis - Theme.inset("header", "left")
                          - Theme.inkLead(searchInput.text.length ? searchInput.text : "search", Theme.fontFamily, Font.Normal, Theme.fs(13))
                        : searchIcon.x + searchIcon.width + Theme.gap(6)
                    anchors.rightMargin: Theme.inset("input", "right")
                    verticalAlignment: TextInput.AlignVCenter
                    transform: Translate { y: Theme.inkShift(searchInput) }
                    color: Theme.text
                    font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                    clip: true
                    onAccepted: root.submitSearch(text, false)
                    property bool searching: false
                    onTextChanged: function() { Library.filter = searchInput.text }
                    InkText {
                        anchors.verticalCenter: parent.verticalCenter
                                                visible: !searchInput.text.length && !searchInput.activeFocus
                        text: "search"
                        ink: "textFaint"
                        step: Theme.typeOn ? "placeholder@13" : ""
                        font { pixelSize: Theme.fs(13, "placeholder"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "placeholder@13") }
                    }
                }
            }
        }

        Item {
            id: tabsSlot
            z: Theme.underTabs >= 0 ? 1 : 0
            Binding { target: Theme; property: "tabsAirBelow"; when: !searchBarRect.combined && !Theme.headerGrid
                      value: tabBar.airBelow + mainBody.y - tabsSlot.y - tabsSlot.height }
            Binding { target: Theme; property: "tabsPageGap"; when: !searchBarRect.combined && !Theme.headerGrid
                      value: mainBody.y - tabsSlot.y - tabsSlot.height }
            x: root.shaped ? 0 : root.frL
            width: parent.width - (root.shaped ? 0 : root.frL + root.frR)
            height: searchBarRect.combined ? 0 : tabBar.height
            AppTabBar {
                id: tabBar
                objectName: "viewTabs"
                visualizerTab: !root.vizPoppedOut && VisualizerStatus.available
                backdrop: ground
                overBackground: true
                parent: searchBarRect.combined ? searchBarRect : tabsSlot
                ground: !searchBarRect.combined && !root.headTabs
                ownRow: !searchBarRect.combined
                x: searchBarRect.combined
                   ? Theme.inset("header", "left") - Theme.inset("tabs", "left") + searchBarRect.cutL
                   : (root.shaped ? root.cutLOf(tabsSlot) : 0)
                y: searchBarRect.combined
                   ? searchBarRect.yFor(height - Theme.inset("tabs", "top") - Theme.inset("tabs", "bottom")) - Theme.inset("tabs", "top")
                   : 0
                width: searchBarRect.combined ? implicitWidth
                     : parent.width - (root.shaped ? root.cutLOf(tabsSlot) + root.cutROf(tabsSlot) : 0)
            }
        }

        Item {
            id: mainBody
            readonly property string themeScope: "page"
            x: root.shaped ? 0 : root.frL
            width: parent.width - (root.shaped ? 0 : root.frL + root.frR)
            height: Math.max(0, parent.height - mainTitle.height - (Theme.borderTitle ? root.frT : 0) - titleRuleRow.height - searchBarRect.height - tabsSlot.height)
            readonly property int palGen: Theme.paletteGen
            onPalGenChanged: syncShadow()
            Component.onCompleted: syncShadow()
            function syncShadow() {
                Shadows.band(mainBody, "chrome", Theme.shadowAny("chrome", searchBarRect),
                             { scopeItem: searchBarRect, z: 1000, by: Qt.binding(() => -mainBody.y),
                               bw: Qt.binding(() => mainBody.width), bh: Qt.binding(() => mainBody.y) })
            }

            Rectangle {
                objectName: "gridRule"
                visible: Theme.headerGrid && !searchBarRect.combined
                width: parent.width; height: Theme.gridRule; z: 50
                color: Theme.roleColour(Theme.scoped("border", mainBody))
            }
            Loader {
                objectName: "headerRule"
                active: Theme.headerRuled
                width: parent.width; height: 1; z: 50
                sourceComponent: Surface { readonly property string themeScope: "header"; role: "headerRule" }
            }

            GroundPicture {
                anchors.fill: parent
                visible: Theme.hasPage
                groundOrder: 0
                asDrawn: true
                Surface {
                    id: pageGround
                    anchors.fill: parent
                    anchors.leftMargin: root.ownShape ? root.frL : 0
                    anchors.rightMargin: root.ownShape ? root.frR : 0
                    role: "page"
                    backdrop: ground
                    overBackground: true
                    readonly property real pageTop: Theme.pageCorners === "all" ? root.cornerRadius : 0
                    readonly property real pageBottom: Theme.pageCorners === "none" ? 0 : root.bottomCornerRadius
                    topLeftRadius: pageTop; topRightRadius: pageTop
                    bottomLeftRadius: pageBottom; bottomRightRadius: pageBottom
                }
            }
            DepthPlane { id: planeUnderPage; depth: "underPage" }
            DepthPlane { id: planeOverPage; depth: "overPage"; z: 5 }
            Item {
                id: pageShape
                visible: false
                anchors.fill: parent
                layer.enabled: root.pageFoot > 0
                Rectangle { anchors.fill: parent; color: "#ffffff"
                            topLeftRadius: root.pageHead; topRightRadius: root.pageHead
                            bottomLeftRadius: root.pageFoot; bottomRightRadius: root.pageFoot }
            }
            Item {
                id: viewArea
                readonly property real rim: Theme.hasPage ? Theme.rimOf(pageGround.r) : 0
                anchors.left: parent.left; anchors.right: parent.right
                anchors.top: parent.top; anchors.bottom: parent.bottom
                anchors.topMargin: rim; anchors.bottomMargin: rim
                anchors.leftMargin: Math.max(rim, root.shaped ? root.cutLOf(viewArea) : 0)
                anchors.rightMargin: Math.max(rim, root.shaped ? root.cutROf(viewArea) : 0)

                layer.enabled: root.pageFoot > 0
                layer.effect: MultiEffect {
                    maskEnabled: true
                    maskSource: pageShape
                    maskThresholdMin: 0.5
                    maskSpreadAtMin: 1.0
                }

                Item {
                    id: vizSlot
                    anchors.fill: parent

                    Item {
                        id: vizPluginGate
                        objectName: "meloSlot:visualizer"
                        visible: root.vizSlotFilled
                                 && PlayerState.view === 4 && !root.miniPlayer
                        anchors.fill: parent
                        function fit() {
                            for (let i = 0; i < children.length; ++i) {
                                children[i].x = 0
                                children[i].y = 0
                                children[i].width = width
                                children[i].height = height
                            }
                        }
                        onWidthChanged: fit()
                        onHeightChanged: fit()
                        onChildrenChanged: fit()
                    }
                    EmptyNote {
                        readonly property string themeScope: "visualizer.unavailable"
                        readonly property string themeLabel: "Visualizer unavailable"
                        visible: !VisualizerStatus.available && PlayerState.view === 4 && !root.miniPlayer
                        text: "Visualizer unavailable: " + VisualizerStatus.reason
                        size: 12
                        gutter: 0
                    }

                }
                Loader {
                    id: vizLoader
                    Component.onCompleted: root.syncViz()
                    active: VisualizerStatus.available && root.vizBuilt
                    sourceComponent: Visualizer {
                        id: viz
                        parent: root.vizInVisWin ? visSlot : root.vizInPopup ? miniVisSlot : vizSlot
                        filter: Theme.mediaVisualizerCode
                        anchors.fill: parent
                        visible: !root.vizSlotFilled
                                 && ((PlayerState.view === 4 && !root.miniPlayer)
                                     || root.vizInVisWin || root.vizInPopup)
                        anchors.margins: parent === miniVisSlot
                            ? Math.max(1, Theme.windowRadius) : 0
                        opacity: Theme.visualizerOpacity
                        property bool randomClick: Settings.uiGet("visRandomClick", false) === true
                        Connections {
                            target: Settings
                            function onChanged() {
                                viz.randomClick = Settings.uiGet("visRandomClick", false) === true
                            }
                        }
                        property var presetHistory: []
                        property string lastPresetSeen: ""
                        property bool navBack: false
                        onCurrentPresetChanged: {
                            if (navBack) { navBack = false; lastPresetSeen = currentPreset; return }
                            if (lastPresetSeen.length) {
                                presetHistory.push(lastPresetSeen)
                                if (presetHistory.length > 128) presetHistory.shift()
                            }
                            lastPresetSeen = currentPreset
                            root.vizKept = { preset: currentPreset, index: presetNames.indexOf(currentPreset), history: presetHistory.slice() }
                        }
                        function randomPreset() {
                            const n = presetNames.length
                            if (n < 2) return
                            let i = Math.floor(Math.random() * n)
                            if (presetNames[i] === currentPreset) i = (i + 1) % n
                            playPresetAt(i)
                        }
                        function backPreset() {
                            if (!presetHistory.length) { prevPreset(); return }
                            const name = presetHistory.pop()
                            const i = presetNames.indexOf(name)
                            if (i < 0) { prevPreset(); return }
                            navBack = true
                            playPresetAt(i)
                        }
                        MouseArea {
                            anchors.fill: parent
                            acceptedButtons: root.vizInVisWin ? Qt.LeftButton : Qt.LeftButton | Qt.RightButton
                            onClicked: (m) => m.button === Qt.RightButton ? viz.backPreset()
                                         : (viz.randomClick ? viz.randomPreset() : viz.nextPreset())
                        }
                        Surface {
                            id: presetToast
                            objectName: "presetToast"
                            anchors.left: parent.left
                            anchors.bottom: parent.bottom
                            anchors.margins: Theme.gap(14)
                            width: presetToastText.implicitWidth + Theme.inset("toast", "left")
                                   + Theme.inset("toast", "right")
                            height: Theme.inset("toast", "top") + 16 + Theme.inset("toast", "bottom")
                            radius: (Theme.radii.toast < 0 ? height / 2 : Theme.radii.toast)
                            role: "toast"
                            readonly property string edgeKey: Theme.edgeKey("toast", this)
                            borderWidth: edgeKey.length ? 1 : 0
                            borderRole: edgeKey
                            readonly property string themeScope: "toast"
                            opacity: 0
                            visible: opacity > 0
                            z: 9
                            Behavior on opacity { enabled: Theme.toastFade; NumberAnimation { duration: 250 } }
                            InkText {
                                font.capitalization: Theme.contentCaps
                                id: presetToastText
                                readonly property string themeScope: "toast.preset"
                                readonly property string themeLabel: "Preset name"
                                x: Theme.inset("toast", "left")
                                y: Theme.inset("toast", "top") + (16 - implicitHeight) / 2
                                text: viz.currentPreset
                                ink: "text"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                            }
                            Connections {
                                target: viz
                                function onCurrentPresetChanged() {
                                    if (!viz.currentPreset.length) return
                                    presetToast.opacity = 1
                                    presetToastTimer.restart()
                                }
                            }
                            Timer {
                                id: presetToastTimer
                                interval: 2600
                                onTriggered: presetToast.opacity = 0
                            }
                        }
                        Item {
                            anchors.fill: parent
                            z: 10
                            visible: viz.visible
                            onVisibleChanged: if (!visible) vizConfigPanel.visible = false
                            HoverHandler { id: vizHover }
                            Item {
                                id: vizGearBtn
                                objectName: "visGear"
                                readonly property string themeScope: "visualizer.settings"
                                readonly property string themeLabel: "Visualizer settings"
                                readonly property bool words: Theme.toolButtons === "text"
                                readonly property bool plated: Theme.npPlates && words
                                readonly property real padX: plated ? Theme.npPlatePad : 0
                                readonly property real padY: plated ? Theme.npPlatePad / 2 : 0
                                anchors.top: parent.top
                                anchors.right: parent.right
                                anchors.margins: Theme.gap(10)
                                width: words ? gearWord.implicitWidth + padX * 2 : gearIcon.width
                                height: words ? gearWord.implicitHeight + padY * 2 : gearIcon.height
                                opacity: vizHover.hovered || vizConfigPanel.visible ? 1 : 0
                                Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                                Surface {
                                    objectName: "visGearPlate"
                                    readonly property string themeScope: "visualizer.settingsPlate"
                                    readonly property string themeLabel: "Settings plate"
                                    anchors.fill: parent
                                    visible: vizGearBtn.plated
                                    role: "window"
                                }
                                IconButton {
                                    id: gearIcon
                                    visible: !vizGearBtn.words
                                    framed: true; face: "icon"
                                    name: "settings"; size: Theme.glyph(16)
                                    active: vizConfigPanel.visible
                                    ink: active ? "textOnActive" : "text"
                                    hovered: vizGearMa.containsMouse; pressed: vizGearMa.pressed
                                }
                                TextKey {
                                    id: gearWord
                                    visible: vizGearBtn.words
                                    x: vizGearBtn.padX
                                    y: vizGearBtn.padY
                                    word: qsTr("settings")
                                    ink: vizConfigPanel.visible ? "text" : "link"
                                    active: vizConfigPanel.visible
                                    hovered: vizGearMa.containsMouse
                                    pressed: vizGearMa.pressed
                                }
                                MouseArea {
                                    id: vizGearMa
                                    anchors.fill: parent
                                    hoverEnabled: true
                                    onClicked: vizConfigPanel.visible ? vizConfigPanel.visible = false
                                                                      : vizConfigPanel.open(vizGearBtn)
                                }
                            }
                            VisConfigPanel {
                                id: vizConfigPanel
                                objectName: "visConfigPanel"
                                viz: viz
                            }
                        }
                        function applyVisSettings() {
                            viz.setBeatSensitivity(Number(Settings.uiGet("visBeatSensitivity", 1)))
                            viz.setPresetDuration(Number(Settings.uiGet("visPresetDuration", 30)))
                            viz.setShuffle(Settings.uiGet("visShuffle", true) !== false)
                            viz.setPresetLocked(Settings.uiGet("visPresetLocked", false) === true)
                        }
                        property bool playingHint: PlayerState.isPlaying && !root.resizeFreeze
                        onPlayingHintChanged: viz.setPlaying(playingHint)
                        Component.onCompleted: {
                            applyVisSettings(); viz.setPlaying(playingHint)
                            const k = root.vizKept
                            if (k && k.index >= 0) { presetHistory = k.history.slice(); lastPresetSeen = k.preset; navBack = true; playPresetAt(k.index) }
                        }
                        Connections { target: Settings; function onChanged() { viz.applyVisSettings() } }
                    }
                }

                ViewHost {
                    id: searchHost
                    anchors.fill: parent
                    wanted: PlayerState.view === 2 && !root.mainParked
                    shown: root.shownView === 2 && !root.mainParked
                    content: SearchView {
                    anchors.fill: visible ? parent : undefined
                    visible: searchHost.shown || searchHost.preparing
                    opacity: searchHost.shown ? 1 : 0
                    model: searchResults
                    sources: root.searchSources
                    contextMenu: root.pageMenu
                    trackMenu: (t, sx, sy) => root.openTrackMenu(t, sx, sy)
                    layout: root.trackLayout
                    loadingMore: root.searchFetchingMore
                    searching: searchInput.searching
                    notices: root.searchNotices
                    skipLine: root.searchSkipLine
                    pastedLine: root.searchPastedLine
                    onChangeLayout: (mode) => root.changeTrackLayout(mode)
                    onNeedMore: root.fetchMoreResults()
                    onSourceFilterChanged: if (!restoring) root.setSearchFilter(sourceFilter)
                    onOpenPlaylist: (pid, title, album) => root.openPlaylistOrPlay(pid, title, album)
                    onPlaylistMenu: (pid, title, album, sx, sy, creator) => root.openPlaylistMenu(pid, title, album, sx, sy, creator)
                    onCreatorMenu: (ref, sx, sy) => root.openCreatorMenu(ref, sx, sy)
                    onBack: root.goBack()
                    onSourceFix: (sid, fix) => root.searchSourceFix(sid, fix)
                    onRowShown: (changes) => { if (root.searchMerge) SearchMerge.show(root.searchMerge, searchResults, changes) }
                }
                }

                ViewHost {
                    id: libHost
                    anchors.fill: parent
                    wanted: PlayerState.view === 1 && !root.mainParked
                    shown: root.shownView === 1 && !root.mainParked
                    content: LibraryView {
                    anchors.fill: visible ? parent : undefined
                    visible: libHost.shown || libHost.preparing
                    opacity: libHost.shown ? 1 : 0
                    contextMenu: root.pageMenu
                    trackMenu: (t, sx, sy) => root.openTrackMenu(t, sx, sy, undefined, undefined, true)
                    prompt: promptDialog
                    pluginSources: root.pluginSources
                    layout: root.trackLayout
                    onChangeLayout: (mode) => root.changeTrackLayout(mode)
                    onOpenPlaylist: (pid, title, tracks) => root.openPlaylistView(pid, title, tracks)
                    onOpenHistory: root.openHistoryView()
                    onImportFiles: root.pickImport()
                    onCreateProfile: (list) => root.createProfileFrom(list)
                    }
                }

                ViewHost {
                    id: subsHost
                    anchors.fill: parent
                    wanted: PlayerState.view === 6 && !root.mainParked
                    shown: root.shownView === 6 && !root.mainParked
                    content: SubscriptionsView {
                    anchors.fill: visible ? parent : undefined
                    visible: subsHost.shown || subsHost.preparing
                    opacity: subsHost.shown ? 1 : 0
                    contextMenu: root.pageMenu
                    trackMenu: (t, sx, sy) => root.openTrackMenu(t, sx, sy)
                    prompt: promptDialog
                    layout: root.trackLayout
                    onChangeLayout: (mode) => root.changeTrackLayout(mode)
                }
                }

                ViewHost {
                    id: homeHost
                    anchors.fill: parent
                    wanted: PlayerState.view === 0 && !root.mainParked
                    shown: root.shownView === 0 && !root.mainParked
                    content: HomeView {
                    store: homeFeedStore
                    pluginSources: root.pluginSources
                    anchors.fill: visible ? parent : undefined
                    visible: homeHost.shown || homeHost.preparing
                    opacity: homeHost.shown ? 1 : 0
                    contextMenu: root.pageMenu
                    trackMenu: (t, sx, sy, extra) => root.openTrackMenu(t, sx, sy, undefined, extra)
                    layout: root.trackLayout
                    onChangeLayout: (mode) => root.changeTrackLayout(mode)
                    onOpenPlaylist: (playlistId, title, album) => root.openPlaylistOrPlay(playlistId, title, album)
                    onPlaylistMenu: (pid, title, album, sx, sy, creator, extra) => root.openPlaylistMenu(pid, title, album, sx, sy, creator, extra)
                    onFeedbackFailed: (error, undo, retry) =>
                        root.showError("feedback", "", ErrorText.feedback(error, undo), { error: error, undo: undo }, retry)
                    }
                }

                ViewHost {
                    id: npLoader
                    anchors.fill: parent
                    wanted: PlayerState.view === 5
                    shown: root.shownView === 5
                    content: NowPlaying { anchors.fill: parent
                                          visible: npLoader.shown || npLoader.preparing
                                          opacity: npLoader.shown ? 1 : 0
                                          videoMenu: (sx, sy) => root.openVideoMenu(sx, sy, root) }
                }

                ViewHost {
                    id: playlistHost
                    anchors.fill: parent
                    wanted: PlayerState.view === 3 && !root.mainParked
                    shown: root.shownView === 3 && !root.mainParked
                    content: PlaylistView {
                    anchors.fill: visible ? parent : undefined
                    visible: playlistHost.shown || playlistHost.preparing
                    opacity: playlistHost.shown ? 1 : 0
                    contextMenu: root.pageMenu
                    trackMenu: (t, sx, sy, fromLibrary) => root.openTrackMenu(t, sx, sy, undefined, undefined, fromLibrary === true)
                    layout: root.trackLayout
                    onChangeLayout: (mode) => root.changeTrackLayout(mode)
                    onBack: root.goBack()
                }
                }

                ViewHost {
                    id: historyHost
                    anchors.fill: parent
                    wanted: PlayerState.view === 8 && !root.mainParked
                    shown: root.shownView === 8 && !root.mainParked
                    content: HistoryView {
                    anchors.fill: visible ? parent : undefined
                    visible: historyHost.shown || historyHost.preparing
                    opacity: historyHost.shown ? 1 : 0
                    store: History
                    sources: root.pluginSources
                    trackMenu: (t, sx, sy, extra) => root.openTrackMenu(t, sx, sy, undefined, extra)
                    layout: root.trackLayout
                    onBack: root.goBack()
                }
                }

                ViewHost {
                    id: channelHost
                    anchors.fill: parent
                    wanted: PlayerState.view === 7 && !root.mainParked
                    shown: root.shownView === 7 && !root.mainParked
                    content: ChannelView {
                    anchors.fill: visible ? parent : undefined
                    visible: channelHost.shown || channelHost.preparing
                    opacity: channelHost.shown ? 1 : 0
                    trackMenu: (t, sx, sy) => root.openTrackMenu(t, sx, sy)
                    onBack: PlayerState.view = root.channelReturnView
                    onOpenPlaylist: (pid, title, album) => root.openPlaylistOrPlay(pid, title, album)
                    onOpenTracks: (id, title, tracks) => root.openPlaylistView(id, title, tracks)
                    onPlaylistMenu: (pid, title, album, sx, sy, creator) => root.openPlaylistMenu(pid, title, album, sx, sy, creator)
                    onCreatorMenu: (ref, sx, sy) => root.openCreatorMenu(ref, sx, sy)
                    onLinkMenu: (c, sx, sy) => contextMenu.open(sx, sy, root.channelLinkActs(c))
                    layout: root.trackLayout
                    onChangeLayout: (mode) => root.changeTrackLayout(mode)
                }
                }
            }

            Loader {
                id: queuePanelLoader
                active: root.queuePanelBuilt
                visible: root.queuePanelShown
                anchors.right: parent.right
                anchors.rightMargin: 0
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                z: 10
                sourceComponent: QueuePanel {
                    id: qp
                    mainWindow: true
                    cutRight: root.shaped ? root.cutROf(qp) : 0
                    preload: GridUi.releaseClosed || root.queuePanelWanted
                    contextMenu: root.pageMenu
                    trackMenu: (t) => root.trackActs(t, false)
                }
            }

            Item {
                id: queuePluginGate
                objectName: "meloSlot:queuePanel"
                visible: root.queueSlotFilled
                         && PlayerState.showPanel && PlayerState.hasTrack
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                z: 10
                width: {
                    const kid = children.length > 0 ? children[0] : null
                    return (kid && kid.implicitWidth > 0) ? kid.implicitWidth
                                                          : queuePanelLoader.width
                }
                function fit() {
                    for (let i = 0; i < children.length; ++i) {
                        children[i].x = 0
                        children[i].y = 0
                        children[i].height = height
                    }
                }
                onHeightChanged: fit()
                onChildrenChanged: fit()
            }
        }

    }

    DepthPlane { id: planeOverPanels; depth: "overPanels"; z: 5; visible: root.fullBarVisible; opacity: root.fullBaseOpacity }
    DepthPlane { id: planeOverBar; depth: "overBar"; z: 13; visible: root.fullBarVisible; opacity: root.fullBaseOpacity }
    DepthPlane { id: planeOverFrame; depth: "overFrame"; z: 935; visible: root.fullBarVisible; opacity: root.fullBaseOpacity }
    DepthPlane { id: planeTop; depth: "top"; z: 9999; visible: root.fullBarVisible; opacity: root.fullBaseOpacity }
    function mainPlane(depth) {
        switch (depth) {
        case "underPage": return planeUnderPage
        case "overPage": return planeOverPage
        case "overPanels": return planeOverPanels
        case "overBar": return planeOverBar
        case "overFrame": return planeOverFrame
        case "top": return planeTop
        default: return planeUnderAll
        }
    }

    property real shapeCutTitleL: 0
    readonly property real cutTitleL: shaped ? Math.max(frL, shapeCutTitleL) : frL
    property real shapeCutTitleR: 0
    readonly property real cutTitleR: shaped ? Math.max(frR, shapeCutTitleR) : frR
    property real shapeCutBodyL: 0
    readonly property real cutBodyL: shaped ? Math.max(frL, shapeCutBodyL) : frL
    property real shapeCutBodyR: 0
    readonly property real cutBodyR: shaped ? Math.max(frR, shapeCutBodyR) : frR
    property real shapeCutBarL: 0
    readonly property real cutBarL: shaped ? Math.max(frL, shapeCutBarL) : frL
    property real shapeCutBarR: 0
    readonly property real cutBarR: shaped ? Math.max(frR, shapeCutBarR) : frR
    readonly property bool shaped: mainShape.active && mainShape.hasShape
    readonly property bool ownShape: shaped && Theme.windowShape !== null
    function cutL(y0, y1) {
        const dep = mainShape.generation
        return shaped ? Math.max(frL, mainShape.intrusion("left", y0, y1)) : frL
    }
    function cutR(y0, y1) {
        const dep = mainShape.generation
        return shaped ? Math.max(frR, mainShape.intrusion("right", y0, y1)) : frR
    }
    function cutLOf(item) {
        const dep = mainShape.generation + item.y + item.height + root.height
        const at = item.mapToItem(null, 0, 0).y
        return cutL(at, at + item.height)
    }
    function cutROf(item) {
        const dep = mainShape.generation + item.y + item.height + root.height
        const at = item.mapToItem(null, 0, 0).y
        return cutR(at, at + item.height)
    }
    function cutT(x0, x1) {
        const dep = mainShape.generation
        return shaped ? Math.max(frT, mainShape.intrusion("top", x0, x1)) : frT
    }
    function cutB(x0, x1) {
        const dep = mainShape.generation
        return shaped ? Math.max(frB, mainShape.intrusion("bottom", x0, x1)) : frB
    }
    function readCuts() {
        if (!shaped) return
        const titleH = mainTitle.height
        const barTop = height - playerBar.settledHeight
        shapeCutTitleL = mainShape.intrusion("left", 0, titleH)
        shapeCutTitleR = mainShape.intrusion("right", 0, titleH)
        shapeCutBodyL = mainShape.intrusion("left", titleH, barTop)
        shapeCutBodyR = mainShape.intrusion("right", titleH, barTop)
        shapeCutBarL = mainShape.intrusion("left", barTop, height)
        shapeCutBarR = mainShape.intrusion("right", barTop, height)
    }
    onShapedChanged: readCuts()
    Connections { target: mainShape; function onShapeApplied() { root.readCuts() } }
    Connections { target: mainShape
                  function onShapeApplied() { root.applyBlur(); root.readCuts() } }
    property real miniCutL: 0
    property real miniCutR: 0
    function readMiniCuts() {
        const on = miniShape.active && miniShape.hasShape
        miniCutL = on ? Math.max(0, miniShape.intrusion("left", 0, miniWin.height)) : 0
        miniCutR = on ? Math.max(0, miniShape.intrusion("right", 0, miniWin.height)) : 0

    }
    Connections { target: miniShape; function onShapeApplied() { Qt.callLater(root.readMiniCuts) } }
    ClickThroughBadge {
        id: mainClickBadge
        readonly property point titleSpot: {
            const r = mainTitle.buttonRow
            const p = mainTitle.mapToItem(root.contentItem, r.x, r.y + r.height / 2)
            return Qt.point(p.x - width - Theme.gap(6), p.y - height / 2)
        }
        x: Theme.lockPlace === "title" ? titleSpot.x
         : Theme.lockPlace === "left" ? Theme.gap(8)
         : Theme.lockPlace === "right" ? parent.width - width - Theme.gap(8)
         : (parent.width - width) / 2
        y: look === "tab" ? 0 : Math.max(0, titleSpot.y)
        z: 9000
        visible: root.clickThrough && !root.miniPlayer
        onXChanged: if (visible) root.updateMainInput()
        onYChanged: if (visible) root.updateMainInput()
        onReleased: root.clickThrough = false
    }
    WindowShape {
        id: mainShape
        parent: root.contentItem
        anchors.fill: parent
        z: 10000000
        spec: root.visibility === Window.Maximized || root.visibility === Window.FullScreen
              ? Theme.shapeFor(0, 0) : Theme.shapeFor(root.topCornerRadius, root.bottomCornerRadius)
        active: spec !== null && root.visibility !== Window.Maximized && root.visibility !== Window.FullScreen
    }
    readonly property bool borderInParts: Theme.windowBorderFit === "parts" && playerBar.shownBacking !== "surface"
    WindowBorder {
        x: 0; y: 0
        width: parent.width
        height: root.borderInParts ? root.upperH : parent.height
        borderLeft: root.frL; borderRight: root.frR
        borderTop: root.frT; borderBottom: root.frB
        titleHeight: Theme.borderTitle && !root.frameOff ? mainTitle.height : 0
        shape: !root.borderInParts && mainShape.active ? mainShape : null
        titleRim: root.frameOff ? 0 : Theme.borderTitleRim
        titleFade: Theme.borderTitleFade
        radiusTL: root.topCornerRadius
        radiusTR: root.topCornerRadius
        radiusBL: root.borderInParts ? (Theme.pageCorners === "none" ? 0 : root.bottomCornerRadius) : root.bottomCornerRadius
        radiusBR: root.borderInParts ? (Theme.pageCorners === "none" ? 0 : root.bottomCornerRadius) : root.bottomCornerRadius
        backdrop: ground
        visible: root.frameDrawn && root.fullBarVisible
        opacity: root.fullBaseOpacity
        z: 930
    }
    TitleOutline {
        x: 0; y: 0; width: parent.width; height: parent.height
        z: 931
        visible: root.frameDrawn && root.fullBarVisible && Theme.headerGrid && mainTitle.visible
        opacity: root.fullBaseOpacity
        frL: root.frL; frT: root.frT; frR: root.frR
        bandH: mainTitle.height; ruleH: Theme.gridRule
    }
    WindowBorder {
        readonly property bool card: root.barCard
        x: card ? playerBar.x + playerBar.inset - root.frL : playerBar.x - root.frL
        y: card ? playerBar.y + playerBar.cardTop - root.frT : playerBar.y - root.frT
        width: (card ? playerBar.width - 2 * playerBar.inset : playerBar.width) + root.frL + root.frR
        height: (card ? playerBar.height - playerBar.cardTop - playerBar.cardBottom : playerBar.height) + root.frT + root.frB
        borderLeft: root.frL; borderTop: root.frT; borderRight: root.frR; borderBottom: root.frB
        radiusTL: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frL, root.frT) : 0
        radiusTR: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frR, root.frT) : 0
        radiusBL: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frL, root.frB) : root.bottomCornerRadius
        radiusBR: card ? (Theme.radii.playerFloat < 0 ? height / 2 : Theme.radii.playerFloat) + Math.max(root.frR, root.frB) : root.bottomCornerRadius
        backdrop: ground
        visible: root.frameDrawn && root.borderInParts && root.fullBarVisible && height > 0
        opacity: root.fullBaseOpacity
        z: 930
    }

    readonly property NowPlaying npItem: npLoader.item as NowPlaying
    readonly property bool lyricsShown: PlayerState.view === 5 && !root.miniPlayer
                                        && root.npItem !== null && root.npItem.lyricsShown
    readonly property bool lyricsMissing: root.npItem !== null && root.npItem.noLyrics
    function toggleLyrics() {
        const np = root.npItem
        if (!np) return
        if (root.lyricsShown) { np.showLyrics(false); return }
        if (root.miniPlayer) root.toggleMini()
        PlayerState.view = 5
        np.showLyrics(true)
    }

    ContextMenu {
        id: contextMenu
        extraAct: (host, x, y) => (host === (root.miniPlayer ? miniWin : root)) && !Theme.editingAppearance
                                  ? { label: "Edit appearance", act: () => root.editAppearance(x, y) } : null
    }

    Window {
        id: textTipPopup
        PickHost { }
        flags: Qt.ToolTip | Qt.FramelessWindowHint | Qt.WindowDoesNotAcceptFocus
        color: "transparent"
        visible: false
        width: Math.min(tipText.implicitWidth + Theme.inset("tooltip", "left")
                        + Theme.inset("tooltip", "right"), 360) + 2 * room
        height: tipText.height + Theme.inset("tooltip", "top") + Theme.inset("tooltip", "bottom") + 2 * room
        property var owner: null
        readonly property int room: Theme.popupRoom("tooltip", tipFace)
        property bool roomSet: false

        function applyGlass() {
            if (!textTipPopup.visible) return
            WindowCtl.setBlurRadius((Theme.radii.tooltip < 0 ? tipFace.height / 2 : Theme.radii.tooltip))
            if (room > 0 || roomSet) {
                WindowCtl.setShadowRoom(textTipPopup, room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
                roomSet = room > 0
            } else {
                WindowCtl.setBlurBehind(textTipPopup, Theme.menuBlur)
                WindowCtl.setBackgroundContrast(textTipPopup, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
            }
            if (!Theme.editingAppearance) WindowCtl.setInputEnabled(textTipPopup, false)
        }
        readonly property bool editableTip: Theme.editingAppearance
        onEditableTipChanged: if (visible) applyGlass()
        onVisibleChanged: applyGlass()
        onWidthChanged: applyGlass()
        onHeightChanged: applyGlass()

        function showFor(text, item, window) {
            owner = item
            tipText.text = text
            const host = window || root
            transientParent = host
            const tipW = Math.min(tipText.implicitWidth + Theme.inset("tooltip", "left")
                                  + Theme.inset("tooltip", "right"), 360)
            const tipH = Math.max(tipText.height, tipText.implicitHeight)
                       + Theme.inset("tooltip", "top") + Theme.inset("tooltip", "bottom")
            const below = item.mapToItem(host.contentItem, 0, item.height + 6)
            const above = item.mapToItem(host.contentItem, 0, -tipH - 6)
            const top = below.y + tipH + 6 > host.height && above.y >= 6 ? above.y
                      : Math.max(6, Math.min(below.y, host.height - tipH - 6))
            x = host.x + Math.max(6, Math.min(below.x, host.width - tipW - 6)) - room
            y = host.y + top - room
            visible = true
        }
        function hideFor(item) { if (owner === item) { visible = false; owner = null } }
        function drop() { if (visible || owner) { visible = false; owner = null } }
        Component.onCompleted: Tip.impl = textTipPopup
        TipOwnerWatch { popup: textTipPopup }
        Connections {
            target: textTipPopup.visible ? textTipPopup.transientParent : null
            ignoreUnknownSignals: true
            function onVisibilityChanged(v) { if (v === Window.Minimized || v === Window.Hidden) textTipPopup.drop() }
            function onActiveChanged() { if (!textTipPopup.transientParent.active) textTipPopup.drop() }
        }
        Connections {
            target: textTipPopup.visible ? Qt.application : null
            function onStateChanged(state) { if (state !== Qt.ApplicationActive) textTipPopup.drop() }
        }

        Surface {
            id: tipFace
            readonly property string themeElement: "tooltip"
            anchors.fill: parent
            anchors.margins: textTipPopup.room
            readonly property string shadow: textTipPopup.room > 0 ? "tooltip" : ""
            radius: (Theme.radii.tooltip < 0 ? height / 2 : Theme.radii.tooltip)
            role: "tooltip"
            readonly property string themeScope: "tooltip"
            borderWidth: 1
            borderRole: "border"
            InkText {
                id: tipText
                readonly property string themeScope: "tooltip.text"
                readonly property string themeLabel: "Tooltip text"
                x: Theme.inset("tooltip", "left"); y: Theme.inset("tooltip", "top")
                width: Math.min(implicitWidth, 360 - Theme.inset("tooltip", "left")
                                              - Theme.inset("tooltip", "right"))
                wrapMode: Text.Wrap
                ink: "text"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
        }
    }
    PromptDialog { id: promptDialog }

    SubscribeAsk {
        id: subscribeAsk
        settings: Settings
        onChosen: (c, on, target) => on ? Subscriptions.subscribe(c, target) : Subscriptions.unsubscribe(c, target)
    }
    Connections {
        target: typeof Subscriptions !== "undefined" ? Subscriptions : null
        function onAskWhere(c, on) { subscribeAsk.ask(c, on) }
        function onFailed(c, message) {
            root.showError("subscription", "", ErrorText.subscription(message), { channel: c ? String(c.id || "") : "", error: message })
        }
    }


    BlurNotice {
        id: blurNotice
        active: root.ready && Settings.loaded && !root.miniPlayer
                && Qt.platform.pluginName !== "offscreen" && Qt.platform.pluginName !== "minimal"
        wanted: Theme.glassBlur !== "off" && Theme.translucent("window")
        available: WindowCtl.blurAvailable
        suppressed: Settings.loaded && Settings.uiGet("blurNoticeOff", false) === true
        busy: promptDialog.visible
        onShowRequested: root.blurShown = true
        onDontShowAgain: Settings.uiSet("blurNoticeOff", true)
    }
    Loader { id: onboardingLoader; active: false; sourceComponent: OnboardingWindow { transientParent: root } }
    readonly property OnboardingWindow onboarding: onboardingLoader.item as OnboardingWindow
    function openOnboarding() { onboardingLoader.active = true; onboarding.open() }

    Timer {
        running: Settings.loaded; interval: 2500
        onTriggered: {
            if (root.gridSnap) return
            if (Settings.uiGet("gridSnapAsked", false) === true) return
            if (typeof WindowCtl === "undefined") return
            const d = WindowCtl.dprOf(root)
            if (!(d > 0) || root.snapGrain(d) <= 1) return
            promptDialog.askDialog(
                "This display is set to a fractional scale (" + Math.round(d * 100)
                + "%), which can make edges and text shimmer while melo is being resized.\n\n"
                + "melo can hold its window to sizes that land on whole screen "
                + "pixels, at the cost of slightly coarser resizing.\n\n"
                + "You can change this later in Settings.",
                "Turn on", "Not now", "Don't ask again",
                (ok, dontAsk) => {
                    if (ok) { Settings.uiSet("gridSnap", true); root.readGridSnap(); root.snapSize() }
                    if (ok || dontAsk) Settings.uiSet("gridSnapAsked", true)
                })
        }
    }

    Connections {
        target: sidecar
        function onYtdlpStale(message) { root.ytdlpStale = message || "stale" }
    }
    PlaylistFlyout {
        id: playlistFlyout
        prompt: promptDialog
        onVisibleChanged: if (!visible) contextMenu.subGone()
    }
    ChannelFlyout {
        id: channelFlyout
        store: typeof Subscriptions !== "undefined" ? Subscriptions : null
        nav: CreatorNav
        onVisibleChanged: if (!visible) contextMenu.subGone()
    }
    CopyFlyout {
        id: copyFlyout
        rpc: (m, p, cb) => sidecar.rpc(m, p, cb)
        player: Player
        library: Library
        onVisibleChanged: if (!visible) contextMenu.subGone()
    }
    DownloadFlyout {
        id: downloadFlyout
        rpc: (m, p, cb) => sidecar.rpc(m, p, cb)
        library: Library
        onVisibleChanged: if (!visible) contextMenu.subGone()
    }
    LinkFlyout {
        id: linkFlyout
        rpc: (m, p, cb) => sidecar.rpc(m, p, cb)
        copy: (u) => WindowCtl.copyToClipboard(u)
        menu: contextMenu
    }
    SignalPathFlyout {
        id: signalPathFlyout
        source: PlayerState
        reader: Player
        onVisibleChanged: if (!visible) contextMenu.subGone()
    }
    VideoDelayFlyout {
        id: videoDelayFlyout
        onVisibleChanged: if (!visible) contextMenu.subGone()
    }
    VolumeFlyout { id: volumeFlyout }
    Connections {
        target: contextMenu
        function onSubClosed() { playlistFlyout.close(); channelFlyout.close(); copyFlyout.close(); downloadFlyout.close(); signalPathFlyout.close(); videoDelayFlyout.close() }
    }
    Loader {
        id: settingsLoader
        active: false
        sourceComponent: SettingsWindow {
            objectName: "settingsWin"
            transientParent: root
            onImportPaths: (paths) => root.importAndEdit(paths)
            onUpdateNotesRequested: root.openUpdateNotes()
            onGuestReset: if (root.homeView) root.homeView.refresh()
            onEditAppearanceRequested: root.editAppearance(undefined, undefined, false)
            onParametricEditRequested: (name) => root.parametricWindow(settingsLoader.item).openFor(name)
            onSourceTurningOn: (pluginId) => root.joinListsAfter(pluginId)
            mainAreaRatio: (root.lastFullWidth * root.lastFullHeight) / 2073600
            onVisibleChanged: if (!visible) root.releaseWindow(settingsLoader)
        }
    }
    function settingsWindow() { settingsLoader.active = true; return settingsLoader.item }
    function releaseWindow(loader) {
        Qt.callLater(() => { if (loader.item && !loader.item.visible) { loader.active = false; trimTimer.interval = 2000; trimTimer.restart() } })
    }
    Timer {
        id: trimTimer
        interval: 30000
        running: true
        onTriggered: {
            if (root.sysDragging || root.resizeFreeze) { interval = 2000; restart(); return }
            if (typeof PreviewStore !== "undefined" && PreviewStore) PreviewStore.release()
            gc()
            if (typeof WindowCtl !== "undefined" && WindowCtl) WindowCtl.trimMemory()
        }
    }
    readonly property string wornThemeId: typeof ThemeBackend !== "undefined" ? ThemeBackend.activeId : ""
    onWornThemeIdChanged: Qt.callLater(root.noteWorn)
    function noteWorn() { ThemePrefs.wore(Settings, root.wornThemeId) }
    Loader {
        id: eqLoader
        active: false
        sourceComponent: EqWindow {
            objectName: "eqWin"; transientParent: root
            onVisibleChanged: if (!visible && GridUi.releaseClosed) root.releaseWindow(eqLoader)
        }
    }
    function eqWindow() { eqLoader.active = true; return eqLoader.item }
    Loader {
        id: parametricLoader
        active: false
        sourceComponent: ParametricWindow {
            objectName: "parametricWin"
            onVisibleChanged: if (!visible) root.releaseWindow(parametricLoader)
        }
    }
    function parametricWindow(from) {
        parametricLoader.active = true
        const w = parametricLoader.item as ParametricWindow
        w.transientParent = from || root
        return w
    }
    Loader {
        id: metadataEditorLoader
        active: !GridUi.releaseClosed
        sourceComponent: SongEditor {
            sources: root.pluginSources
            onSettingsWanted: root.settingsWindow().open("general")
            onVisibleChanged: if (!visible && GridUi.releaseClosed) root.releaseWindow(metadataEditorLoader)
        }
    }
    readonly property var metadataEditor: metadataEditorLoader.item
    function metadataEditorWindow() { metadataEditorLoader.active = true; return metadataEditorLoader.item }

    Connections {
        target: Library
        function onCountsChanged() {
            const t = PlayerState.currentTrack
            if (PlayerState.hasTrack && t && t.id) Player.refreshTrack(Library.playable(t.id), true)
        }
    }
    property string libraryShownFor: ""
    Connections {
        target: PlayerState
        function onTrackChanged() {
            const t = PlayerState.currentTrack
            const id = PlayerState.hasTrack && t && t.id ? t.id : ""
            const again = id === root.libraryShownFor
            root.libraryShownFor = id
            if (id && Library.isInLibrary(id)) Player.refreshTrack(Library.playable(id), again)
        }
    }

    property var importQueue: []
    function importAndEdit(paths) {
        sidecar.rpc("library/importFiles", { paths: paths }, (res) => {
            const ts = res && res.ok && res.result && res.result.tracks ? res.result.tracks : []
            root.importQueue = root.importQueue.concat(ts.map((t) => t.id))
            if (!(metadataEditor !== null && metadataEditor.visible)) root.editNextImport()
        })
    }
    function editNextImport() {
        if (!root.importQueue.length) return
        const q = root.importQueue.slice()
        const id = q.shift()
        root.importQueue = q
        root.metadataEditorWindow().openFor(id)
    }
    Connections {
        target: metadataEditor
        function onVisibleChanged() { if (root.metadataEditor && !root.metadataEditor.visible) Qt.callLater(root.editNextImport) }
    }
    function pickImport() {
        Portal.openFile("library-import", "Import audio files", "Audio",
                        ["*.mp3", "*.opus", "*.ogg", "*.webm", "*.m4a", "*.flac", "*.wav", "*.wv", "*.aif", "*.aiff"], true)
    }
    property string videoPickFor: ""
    readonly property var videoPatterns: ["*.mp4", "*.m4v", "*.mkv", "*.webm", "*.mov", "*.avi", "*.ogv",
                                          "*.mpg", "*.mpeg", "*.ts", "*.wmv", "*.flv"]
    function pickTrackVideo(id) {
        root.videoPickFor = id
        Portal.openFile("track-video", "Choose a video", "Video", root.videoPatterns, false)
    }
    Connections {
        target: Portal
        function onPicked(tag, paths) {
            if (tag === "library-import" && paths.length) root.importAndEdit(paths)
            if (tag === "track-video" && paths.length && root.videoPickFor) Library.setLocalVideo(root.videoPickFor, paths[0])
        }
    }

    function openTrackMenu(t, sx, sy, host, extra, fromLibrary) {
        contextMenu.open(sx, sy, trackActs(t, fromLibrary === true).concat(extra || []), host)
    }
    function trackActs(t, fromLibrary) {
        const inLibrary = Library.isInLibrary(t.id)
        const isDownloaded = Library.isDownloaded(t.id)
        const ld = Dl.addChoice(Settings.uiGet("libraryDefault", "both"))
        const pd = Dl.addChoice(Settings.uiGet("playlistDefault", "both"))
        const caps = SourceMenu.caps(t, root.pluginSources, root.stationList, Settings.stationsMode)
        const playable = SourceMenu.playable(t)
        const idle = !isDownloaded && Downloads.mark(t.id) !== "active"
        const canDownload = caps.download && idle
        const download = inLibrary && idle
            ? SourceMenu.downloadEntry(Library.songStreams(t.id), root.pluginSources, caps.download, (c) => Library.download(t.id, c),
                                       (gx, gy, n) => downloadFlyout.openAt(contextMenu.hostWin || root, gx, gy, t, n))
            : null
        const link = SourceMenu.linkFor(t)
        const acts = []

        const playing = PlayerState.hasTrack
                        && PlayerState.currentTrack && PlayerState.currentTrack.id === t.id
        if (PlayerState.hasTrack && !playing) {
            acts.push({ label: "Add to next up", act: () => Player.playNext([Names.playerTrack(t)], fromLibrary === true) })
            acts.push({ label: "Add to Queue", act: () => Player.addToQueue([Names.playerTrack(t)], fromLibrary === true) })
        }
        if (playable)
            for (const e of Likes.menuEntries(t.id.startsWith("local-") && !t.youtubeId ? Library.playable(t.id) : t)) acts.push(e)
        const radio = SourceMenu.radioEntry(t, root.pluginSources, Player, root.stationList, Settings.stationsMode)
        if (radio) acts.push(radio)
        const copies = SourceMenu.copyCount(t, Library.hasFile(t.id))
        if (SourceMenu.versionsShown(t, copies, Settings.merge))
            acts.push({ label: "Versions", sub: true,
                        act: (gx, gy) => copyFlyout.openAt(contextMenu.hostWin || root, gx, gy, t, copies, download !== null) })
        const path = signalPathFlyout.entry(t, PlayerState.hasTrack ? PlayerState.currentTrack : null, contextMenu.hostWin || root)
        if (path) acts.push(path)
        if (link.length > 0)
            acts.push(linkFlyout.entryFor(t))

        if (playable && (pd !== "download" || !canDownload))
            acts.push({ label: "Add to Playlist", sub: true,
                        act: (gx, gy) => playlistFlyout.openAt(contextMenu.hostWin || root, gx, gy, t, false) })
        if (pd !== "add" && canDownload)
            acts.push({ label: "Add to Playlist & Download", sub: true,
                        act: (gx, gy) => playlistFlyout.openAt(contextMenu.hostWin || root, gx, gy, t, true) })

        if (inLibrary) {
            const video = Library.videoInfo(t.id)
            if (download) acts.push(download)
            for (const e of Downloads.deleteEntries(t.id)) acts.push(e)
            for (const e of VideoEntries.entries(t.id, video, Library, root.pickTrackVideo, caps.video)) acts.push(e)
            acts.push({ label: "Edit metadata", act: () => root.metadataEditorWindow().openFor(t.id) })
            const remove = (del) => t.songRow === true ? Library.removeSong(t.id, del) : Library.removeTrack(t.id, del)
            acts.push({ label: "Remove from Library", act: () => {
                const f = t.songRow === true ? Library.filesOf(t.id)
                                             : { audio: isDownloaded ? 1 : 0, video: video.downloaded ? 1 : 0 }
                if (f.audio + f.video > 0)
                    promptDialog.confirmDialog(f.video > 0 || f.audio > 1 ? "Delete the downloaded files too?"
                                                                          : "Delete the downloaded audio file too?",
                        (del) => remove(del === true))
                else
                    remove(false)
            } })
        } else if (playable) {
            if (ld !== "download" || !caps.download)
                acts.push({ label: "Add to Library", act: () => Library.addTrack(t, false) })
            if (ld !== "add" && caps.download)
                acts.push({ label: "Add to Library & Download", act: () => Library.addTrack(t, true) })
        }
        for (const a of root.creatorActs(t)) acts.push(a)
        return acts
    }
    function creatorActs(t) {
        return CreatorMenu.creatorActs(t, typeof Subscriptions !== "undefined" ? Subscriptions : null, CreatorNav,
                                       (gx, gy, cs) => channelFlyout.openAt(contextMenu.hostWin || root, gx, gy, cs))
    }

    function openWindowMenu(w, sx, sy) { contextMenu.open(sx, sy, windowActs(w), w) }
    function windowActs(w) {
        const acts = w.kind === "video" ? videoActs() : []
        if (w.kind === "video")
            acts.push({ label: "Full screen", check: w.fullScreen, rule: acts.length > 0,
                        act: () => w.setFullScreen(!w.fullScreen) })
        if (w.kind === "vis" && vizLoader.item)
            acts.push({ label: "Previous preset", act: () => vizLoader.item.backPreset() })
        if (w.kind !== "queue")
            acts.push({ label: "Overlay controls", check: w.overlay, rule: acts.length > 0 && w.kind !== "video",
                        act: () => w.setControls(w.overlay ? "bar" : "over") })
        if (root.miniPlayer)
            acts.push({ label: "Show mini player", check: !root.detachedHideBar, rule: w.kind === "queue" && acts.length > 0,
                        act: () => Settings.uiSet("detachedHideBar", !root.detachedHideBar) })
        if (root.pinToggles)
            acts.push({ label: "Keep above", check: w.keepAbove, rule: acts.length > 0,
                        act: () => w.setKeepAbove(!w.keepAbove) })
        if (root.miniPlayer && WindowCtl.canPlaceWindows)
            acts.push({ label: "Attach to mini player", rule: acts.length > 0, act: () => root.reattach(w) })
        acts.push({ label: "Close", rule: !root.miniPlayer && acts.length > 0, act: () => w.hide() })
        return acts
    }
    function openPopupMenu(sx, sy) { contextMenu.open(sx, sy, popupActs(), root) }
    function popupActs() {
        const acts = []
        if (WindowCtl.canPlaceWindows)
            acts.push({ label: "Open in a window", act: () => root.detachFromPopup("queue", false) })
        if (root.pinToggles)
            acts.push({ label: "Keep melo above", check: root.alwaysOnTop, rule: acts.length > 0,
                        act: () => CommandMap.invoke("togglePin") })
        acts.push({ label: "Close", rule: acts.length > 0, act: () => CommandMap.invoke("toggleQueue") })
        return acts
    }
    function videoActs() {
        const q = Number(Settings.uiGet("videoQuality", 720))
        const f = String(Settings.uiGet("videoFit", "fill"))
        const acts = []
        for (const e of Likes.menuEntries(PlayerState.currentTrack)) acts.push(e)
        const cur = PlayerState.hasTrack && PlayerState.currentTrack ? PlayerState.currentTrack.id : ""
        const shown = cur ? Player.shownPicture() : ({})
        const other = !!shown.key && !shown.file
        const rows = []
        if (other)
            rows.push({ label: "Audio delay", sub: true,
                        act: (gx, gy) => videoDelayFlyout.openAt(contextMenu.hostWin || root, gx, gy, cur, true) })
        if (cur && Library.isInLibrary(cur)) {
            const video = Library.videoInfo(cur)
            if (video.linked) {
                if (!other)
                    rows.push({ label: "Audio delay", sub: true,
                                act: (gx, gy) => videoDelayFlyout.openAt(contextMenu.hostWin || root, gx, gy, cur) })
                rows.push({ label: "Remove video", act: () => Library.clearLocalVideo(cur) })
            } else {
                rows.push({ label: "Add video\u2026", act: () => root.pickTrackVideo(cur) })
            }
        }
        rows.forEach((r, i) => { r.rule = i === 0 && acts.length > 0; acts.push(r) })
        for (const h of [360, 480, 720, 1080])
            acts.push({ label: h + "p", check: q === h, rule: h === 360 && acts.length > 0,
                        act: () => Settings.uiSet("videoQuality", h) })
        const fits = [["fill", "Fill"], ["fit", "Fit"], ["stretch", "Stretch"]]
        fits.forEach(([v, label], i) =>
            acts.push({ label: label, check: f === v, rule: i === 0, act: () => Settings.uiSet("videoFit", v) }))
        if (PlayerState.hasVideo)
            acts.push({ label: "Take snapshot", rule: true, act: () => {
                const p = !videoWin ? "" : videoWin.video.snapshot(PlayerState.currentTrack ? String(PlayerState.currentTrack.title || "") : "")
                if (!p) return
                root.snapshotPath = p
                snapshotClear.restart()
            } })
        return acts
    }
    property string snapshotPath: ""
    Timer { id: snapshotClear; interval: 6000; onTriggered: root.snapshotPath = "" }
    Connections {
        target: root.snapshotPath.length ? UiActivity : null
        function onWindowPressed(w) { if (!noticeHover.hovered) root.snapshotPath = "" }
    }
    function openVideoMenu(sx, sy, host) {
        const acts = videoActs()
        if (PlayerState.hasTrack) for (const a of root.creatorActs(PlayerState.currentTrack)) acts.push(a)
        contextMenu.open(sx, sy, acts, host)
    }

    function openBarMenu(sx, sy, host) {
        const acts = PlayerState.hasTrack && PlayerState.currentTrack
                   ? trackActs(PlayerState.currentTrack) : []
        if (root.pinToggles)
            acts.push({ label: "Keep melo above", check: root.alwaysOnTop, rule: acts.length > 0,
                        act: () => CommandMap.invoke("togglePin") })
        acts.push({ label: root.miniPlayer ? "Switch to full player" : "Switch to mini player",
                    act: () => CommandMap.invoke("toggleCompact") })
        contextMenu.open(sx, sy, acts, host)
    }

    Item {
        anchors.fill: parent
        z: 940
        PointHandler {
            enabled: searchInput.activeFocus
            acceptedButtons: Qt.AllButtons
            onActiveChanged: if (active) {
                const p = parent.mapToItem(searchBarRect, point.position.x, point.position.y)
                if (!searchBarRect.contains(Qt.point(p.x, p.y)))
                    searchInput.focus = false
            }
        }
    }

    Item {
        anchors.fill: parent
        z: 940
        PointHandler {
            acceptedButtons: Qt.BackButton
            onActiveChanged: if (active) root.goBack()
        }
    }

    property bool backendDown: false
    Timer {
        interval: 500
        running: !sidecar.ready
        onTriggered: root.backendDown = true
    }
    Connections { target: sidecar; function onReadyChanged() { if (sidecar.ready) root.backendDown = false } }
    property string libraryMigrateError: ""
    Connections {
        target: sidecar
        function onReadyChanged() {
            if (!sidecar.ready) return
            sidecar.rpc("library/status", {}, (r) => {
                root.libraryMigrateError = r && r.ok && r.result ? String(r.result.migrateError || "") : ""
            })
        }
    }
    function retryLibraryMigration() {
        sidecar.rpc("library/migrate", {}, (m) => {
            root.libraryMigrateError = m && m.ok && m.result && m.result.ok ? ""
                : String((m && m.result && m.result.error) || (m && m.error) || "no answer")
        })
    }
    function errorPressedAway() { if (PlayerState.error.length) root.noticeDismissed("error") }
    Connections {
        target: PlayerState
        function onErrorChanged() {
            const e = PlayerState.error
            if (e.length && !(root.errorContext && root.errorContext.text === e)) root.showError("player", "", { text: e }, {}, null)
        }
    }
    function errorActions() {
        const c = root.errorContext
        if (!PlayerState.error.length || !c || c.text !== PlayerState.error) return []
        return (c.fix === "retry" && c.retry ? [{ id: "retry", label: "Try again" }]
                : c.fix === "settings" ? [{ id: "settings", label: "Open Settings" }] : [])
               .concat(c.report ? [{ id: "report", label: "Report…" }] : [])
    }
    property bool gstDismissed: false
    property bool blurShown: false
    property string ytdlpStale: ""
    readonly property var updater: typeof Updater !== "undefined" ? Updater : null
    property string updateHidden: ""
    readonly property string updateKey: updater ? updater.state + ":" + updater.version + ":" + updater.errorKind : ""
    function updateNotice() {
        const u = root.updater
        if (!u || u.state === "" || root.updateHidden === root.updateKey) return null
        if (u.notes.length > 0) {
            if (u.state !== "failed" || root.updateWindowOpen) return null
            return { key: "update", message: u.error, actions: [{ id: "retry", label: "Try again" }] }
        }
        const mb = 1024 * 1024
        if (u.state === "available")
            return { key: "update", message: u.version, alert: false,
                     actions: u.canUpdate ? [{ id: "update", label: u.opensPage === true ? "Download" : "Update" }] : [] }
        if (u.state === "downloading")
            return { key: "update", message: "Downloading " + u.version + (u.total > 0
                         ? "  " + (u.fetched / mb).toFixed(1) + " / " + (u.total / mb).toFixed(1) + " MB" : ""),
                     alert: false, sticky: true, actions: [] }
        if (u.state === "ready")
            return { key: "update", message: u.version, alert: false, sticky: true,
                     actions: [{ id: "restart", label: "Restart" }] }
        return { key: "update", message: u.error, actions: [{ id: "retry", label: "Try again" }] }
    }
    readonly property var notices: {
        const out = []
        const report = { id: "report", label: "Report…" }
        const upd = root.updateNotice()
        if (upd) out.push(upd)
        if (root.libraryMigrateError.length)
            out.push({ key: "library", message: "The library couldn't be updated: " + root.libraryMigrateError,
                       actions: [{ id: "retry", label: "Retry" }], sticky: true })
        if (root.backendDown && !sidecar.ready)
            out.push({ key: "backend", message: "melo's backend isn't running.",
                       actions: [report], sticky: true })
        if (MELO_MISSING_GST.length > 0 && !root.gstDismissed)
            out.push({ key: "gstreamer", sticky: true,
                       message: "Some GStreamer plugins are missing."
                                + (MELO_GST_HINT.length ? "" : " Install your distribution's GStreamer plugins."),
                       actions: (MELO_GST_HINT.length ? [{ id: "copy", label: "Copy install command" }] : [])
                                .concat([{ id: "ok", label: "OK" }]) })
        if (root.blurShown)
            out.push({ key: "blur", message: "Your desktop doesn't blur windows. This theme needs it.",
                       actions: [{ id: "theme", label: "Change theme" }, { id: "ok", label: "Not now" },
                                 { id: "never", label: "Don't show again" }], sticky: true })
        if (root.ytdlpStale.length && !PlayerState.failCause && Settings.ytdlpChannel !== "nightly")
            out.push({ key: "ytdlp", message: "yt-dlp is out of date.",
                       actions: [{ id: "nightly", label: "Use yt-dlp nightly" }, { id: "no", label: "Stay on stable" }], sticky: true })
        if (root.deviceMissing.length && root.deviceMissing !== root.deviceNoticeHidden)
            out.push({ key: "device", message: root.deviceMissing + " is not connected. Playing on the system default.",
                       actions: [{ id: "settings", label: "Open Settings" }] })
        if (root.copiedNotice.length)
            out.push({ key: "copied", message: root.copiedNotice, alert: false, actions: [] })
        for (const n of AccountStore.seedNotices) out.push(n)
        if (root.snapshotPath.length)
            out.push({ key: "snapshot", message: "Snapshot saved", alert: false,
                       actions: [{ id: "open", label: "Open" }, { id: "folder", label: "Show in folder" }] })
        const c = root.errorContext
        if (PlayerState.error.length && c && c.text === PlayerState.error)
            out.push({ key: "error", message: c.text, actions: root.errorActions() })
        return out
    }
    readonly property string deviceMissing: typeof AudioDevices !== "undefined" && AudioDevices ? AudioDevices.missing : ""
    property string deviceNoticeHidden: ""
    onDeviceMissingChanged: if (!deviceMissing.length) deviceNoticeHidden = ""
    function noticeAnswered(key, id) {
        if (key === "library") {
            if (id === "retry") root.retryLibraryMigration()
            return
        }
        if (key === "device") {
            root.deviceNoticeHidden = root.deviceMissing
            if (id === "settings") root.settingsWindow().open("audio")
            return
        }
        if (key === "snapshot") {
            if (id === "open") WindowCtl.openFile(root.snapshotPath)
            else if (id === "folder") WindowCtl.showFile(root.snapshotPath)
            root.snapshotPath = ""
            return
        }
        if (key === "update") {
            const u = root.updater
            if (id === "update") u.update()
            else if (id === "restart") u.restart()
            else if (id === "retry") u.retry()
            return
        }
        if (key.indexOf("seed:") === 0) {
            const profile = key.slice(5)
            AccountStore.seedDismissed(profile)
            if (id === "switch") AccountStore.choose({ kind: "guest", id: profile }, null)
            return
        }
        if (key === "backend") { Report.send(Settings, "backend", "", { message: root.notices.find((n) => n.key === "backend").message }); return }
        if (key === "gstreamer") {
            if (id === "copy") { WindowCtl.copyToClipboard(MELO_GST_HINT); return }
            root.gstDismissed = true
            return
        }
        if (key === "blur") {
            root.blurShown = false
            blurNotice.dismiss(id === "never")
            if (id === "theme") root.settingsWindow().open("appearance")
            return
        }
        if (key === "ytdlp") {
            root.ytdlpStale = ""
            if (id === "nightly") sidecar.rpc("ytdlp/setChannel", { channel: "nightly" }, () => Settings.refresh())
            else sidecar.rpc("ytdlp/declineNightly", {}, () => {})
            return
        }
        const c = root.errorContext
        if (id === "report") { root.reportError(); return }
        PlayerState.error = ""
        if (!c) return
        if (id === "retry" && c.retry) c.retry()
        if (id === "settings") root.settingsWindow().open(c.tab || "general")
    }
    function noticeDismissed(key) {
        if (key === "device") root.deviceNoticeHidden = root.deviceMissing
        if (key === "error") PlayerState.error = ""
        if (key === "copied") root.copiedNotice = ""
        if (key.indexOf("seed:") === 0) AccountStore.seedDismissed(key.slice(5))
        if (key === "snapshot") root.snapshotPath = ""
        if (key !== "update") return
        if (root.updater.state === "available") root.updater.later()
        else root.updateHidden = root.updateKey
    }
    Loader {
        id: updateNotesLoader
        active: false
        sourceComponent: UpdateNotesWindow { objectName: "updateNotesWin"; transientParent: root }
    }
    function openUpdateNotes() { updateNotesLoader.active = true; (updateNotesLoader.item as UpdateNotesWindow).open() }
    readonly property bool updateWindowOpen: updateNotesLoader.item !== null && (updateNotesLoader.item as UpdateNotesWindow).visible
    property bool updatePending: false
    property string updateReadyShown: ""
    function updateScreenFree() {
        return root.ready && !(onboarding !== null && onboarding.visible) && !promptDialog.visible && !PlayerState.failCause
    }
    function tryOpenUpdate() {
        if (!root.updatePending || !root.updateScreenFree()) return
        root.updatePending = false
        if (root.updater && root.updater.notes.length > 0 && root.updater.state !== "") root.openUpdateNotes()
    }
    Timer { interval: 1000; repeat: true; running: root.updatePending; onTriggered: root.tryOpenUpdate() }
    Connections {
        target: root.updater
        function onOfferFound() {
            if (root.updater.notes.length === 0) return
            root.updatePending = true
            root.tryOpenUpdate()
        }
        function onChanged() {
            const u = root.updater
            if (u.state !== "ready" || u.notes.length === 0 || root.updateWindowOpen
                    || root.updateReadyShown === u.version) return
            root.updateReadyShown = u.version
            root.updatePending = true
            root.tryOpenUpdate()
        }
    }
    QtObject { Component.onCompleted: Report.setShowFile((p) => WindowCtl.showFile(p)) }
    ErrorBarStack {
        id: noticeStack
        objectName: "noticeStack"
        z: 900
        visible: !root.miniPlayer && root.notices.length > 0
        notices: root.miniPlayer ? [] : root.notices
        maxWidth: Math.min(Theme.ctl(520), root.width - Theme.gap(24))
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: playerBar.settledHeight + root.barFoot + root.barRingTop + root.upperFoot
                              + Theme.gap(10) + (ytdlpToast.visible ? ytdlpToast.height + Theme.gap(8) : 0)
        onTriggered: (key, id) => root.noticeAnswered(key, id)
        onDismissed: (key) => root.noticeDismissed(key)
        HoverHandler { id: noticeHover; enabled: root.snapshotPath.length > 0 }
    }
    Window {
        id: miniNotices
        objectName: "miniNotices"
        title: "melo-notices"
        flags: Qt.ToolTip | Qt.FramelessWindowHint | Qt.WindowDoesNotAcceptFocus
        color: "transparent"
        transientParent: miniWin
        visible: root.miniPlayer && miniWin.visible && root.notices.length > 0
        width: Math.min(Theme.ctl(520), Math.max(Theme.ctl(320), miniWin.width))
        height: Math.max(1, miniStack.implicitHeight)
        x: miniWin.x + (miniWin.width - width) / 2
        y: miniWin.y - height - Theme.gap(6)
        PressAway { keep: (pos) => miniStack.hit("error", pos); onPressedAway: root.errorPressedAway() }
        ErrorBarStack {
            id: miniStack
            notices: root.miniPlayer ? root.notices : []
            maxWidth: miniNotices.width
            onTriggered: (key, id) => root.noticeAnswered(key, id)
            onDismissed: (key) => root.noticeDismissed(key)
        }
    }

    property string failHost: ""
    function pickFailHost() {
        if (root.active && !root.miniPlayer) return "main"
        if (miniWin.active && root.miniPlayer) return "mini"
        for (const w of [queueWin, visWin, videoWin])
            if (w && w.open && w.active) return w.kind
        return root.miniPlayer ? "mini" : "main"
    }
    Connections {
        target: PlayerState
        function onFailureChanged() {
            root.failHost = PlayerState.failCause && PlayerState.failSource !== "_try" ? root.pickFailHost() : ""
            root.failBrowsers = []
            root.failChecking = false
        }
    }
    property var failBrowsers: []
    property bool failChecking: false
    readonly property bool failBusy: root.failChecking || failSignIn.busy
    FailSignIn {
        id: failSignIn
        store: AccountStore
        player: Player
        failCause: PlayerState.failCause
        failTrack: PlayerState.failTrack
        onFailed: (e) => {
            const t = ErrorText.signIn(e.code, e.browser, e.detail, AccountStore.legacy)
            if (t) root.showError("signin", e.code, t, { browser: e.browser, code: e.code, detail: e.detail })
        }
    }
    property int browserPickGen: 0
    function pickBrowser(done) {
        const gen = ++root.browserPickGen
        sidecar.rpc("cookies/pickBrowser", {}, (r) => {
            if (gen !== root.browserPickGen) return
            done(r && r.ok && r.result ? r.result : {})
        })
    }
    function playWithBrowser(b) {
        const browser = b || Settings.browser
        AccountStore.withAccess(browser, promptDialog, () => {
            root.failBrowsers = []
            if (Settings.browser !== browser) Settings.browser = browser
            Player.answerFailure("browser")
        })
    }
    function answerFailure(action) {
        if (action === "browser") {
            if (root.failChecking) return
            root.failChecking = true
            root.pickBrowser((res) => {
                root.failChecking = false
                if (PlayerState.failCause !== "guestWall" && PlayerState.failCause !== "ageRestricted") return
                const installed = res.installed || []
                if (res.choose && res.choose.length > 1) root.failBrowsers = res.choose
                else if (!(res.browsers || []).length && installed.length > 1) root.failBrowsers = installed
                else root.playWithBrowser(!(res.browsers || []).length && installed.length === 1
                                          ? installed[0] : (res.pick || Settings.browser))
            })
            return
        }
        if (action === "signin") { failSignIn.start(promptDialog); return }
        if (action === "edit") {
            const page = SourceMenu.pageOf(root.pluginSources, PlayerState.failSource)
            const own = (root.settingsWindow().pluginList || []).find((p) => p.id === page)
            Player.answerFailure("dismiss")
            const w = root.settingsWindow()
            w.open("sources")
            if (own && own.definition) w.editPlugin(page)
            else w.openSourcePage(page)
            return
        }
        if (action === "setup") {
            const page = SourceMenu.pageOf(root.pluginSources, PlayerState.failSource)
            Player.answerFailure("dismiss")
            const w = root.settingsWindow()
            w.open("sources")
            w.openSourcePage(page)
            return
        }
        if (action.indexOf("browser:") === 0) { root.playWithBrowser(action.slice(8)); return }
        if (action === "report") {
            Report.send(Settings, "playback", PlayerState.failCause,
                        Object.assign({ message: PlayFail.messageFor(PlayerState.failCause, PlayerState.failReason,
                                                                     root.ytdlpStale.length > 0,
                                                                     PlayerState.failSource, PlayerState.failSourceName) },
                                      Player.lastFailure()))
            return
        }
        root.browserPickGen++
        if (PlayerState.failCause !== "guestWall" && PlayerState.failCause !== "browserWall") root.ytdlpStale = ""
        Player.answerFailure(action)
    }
    property var errorContext: null
    function showError(kind, sub, t, details, retry) {
        root.errorContext = { kind: kind, sub: sub, text: t.text, fix: t.fix, report: t.report,
                              tab: t.fix === "settings" ? (t.tab || "general") : "", details: details || {}, retry: retry || null }
        PlayerState.error = t.text
    }
    function reportError() {
        const c = root.errorContext
        if (c) Report.send(Settings, c.kind, c.sub, Object.assign({ message: c.text }, c.details))
    }
    Connections {
        target: Library
        function onDownloadFailed(videoId, error, copy) {
            root.showError("download", "", ErrorText.download(error), { videoId: videoId, error: error, copy: copy },
                           () => Library.download(videoId, copy))
        }
        function onVideoDownloadFailed(videoId, error) {
            root.showError("download", "video", ErrorText.download(error), { videoId: videoId, error: error },
                           () => Library.downloadVideo(videoId))
        }
        function onLocalVideoFailed(videoId, error) {
            root.showError("localVideo", "", ErrorText.localVideo(error), { videoId: videoId, error: error })
        }
        function onPlaylistFailed(action, req, error) {
            root.showError("libraryPlaylist", action, ErrorText.libraryPlaylist(error, action), { action: action, error: error },
                           () => action === "create" ? Library.createPlaylist(req.title, req.trackId)
                                                     : Library.addTrackToPlaylist(req.playlistId, req.track))
        }
    }
    property string copiedNotice: ""
    Timer { id: copiedNoticeTimer; interval: 8000; onTriggered: root.copiedNotice = "" }
    Connections {
        target: AccountPlaylists
        function onFailed(req, error) {
            root.showError("accountPlaylist", String(req.action), ErrorText.accountPlaylist(error, req.action),
                           { action: req.action, playlistId: req.playlistId || "", error: error },
                           () => AccountPlaylists.edit(req))
        }
        function onCopied(title, to, skipped) {
            root.copiedNotice = "\u201c" + title + "\u201d copied to " + (to === "youtube" ? "YouTube" : "melo")
                                + (skipped > 0 ? " without " + skipped + (skipped === 1 ? " local file" : " local files") : "")
            copiedNoticeTimer.restart()
        }
    }
    Connections {
        target: Likes
        function onFailed(videoId, rating, error, track) {
            root.showError("like", "", ErrorText.like(error, rating), { videoId: videoId, rating: rating, error: error },
                           () => Likes.rate(videoId, rating, track))
        }
    }
    readonly property bool sponsorBlockOn: SponsorBlock.enabled
    Connections {
        target: Player
        function onRadioFailed(reason, code) { root.showError("radio", "", ErrorText.radio(reason, code), { error: reason, code: code }) }
    }
    PlayFailDialog {
        id: playFailMain
        shown: root.failHost === "main"
        cause: PlayerState.failCause
        reason: PlayerState.failReason
        source: PlayerState.failSource
        sourceName: PlayerState.failSourceName
        stale: root.ytdlpStale.length > 0
        choices: root.failBrowsers
        signedIn: AccountStore.guestSignedIn
        busy: root.failBusy
        onAnswered: (a) => root.answerFailure(a)
    }

    Loader {
        anchors.fill: parent
        z: 991
        active: !GridUi.releaseClosed || NodeSetup.active || NodeSetup.error.length > 0
        sourceComponent: Item {
            anchors.fill: parent
            Rectangle {
                visible: NodeSetup.active || NodeSetup.error.length > 0
                anchors.fill: parent
                objectName: "scrim"; color: Theme.scrim
                z: 991
                MouseArea { anchors.fill: parent }
                ErrorPanel {
                    objectName: "nodeError"
                    readonly property string themeScope: "node.error"
                    readonly property string themeLabel: "Node.js error"
                    visible: NodeSetup.error.length > 0
                    blocking: true
                    anchors.centerIn: parent
                    width: Math.min(Theme.ctl(400), parent.width - Theme.gap(32))
                    height: implicitHeight
                    maxWidth: width
                    message: "Node.js didn't download. Check your connection and try again."
                    namePrefix: "node_"
                    actions: [{ id: "retry", label: "Try again" }]
                    onTriggered: (id) => NodeSetup.download()
                }
                Surface {
                    readonly property string themeScope: "node.download"
                    readonly property string themeLabel: "Node.js download"
                    visible: NodeSetup.active && NodeSetup.error.length === 0
                    anchors.centerIn: parent
                    width: Math.min(380, parent.width - 40)
                    height: nodeCol.implicitHeight + 32
                    radius: (Theme.radii.dialog < 0 ? height / 2 : Theme.radii.dialog)
                    role: "dialog"
                    borderWidth: 1
                    borderRole: "border"
                    Column {
                        id: nodeCol
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.margins: Theme.gap(16)
                        spacing: Theme.gap(12)

                        InkText {
                            text: "Downloading Node.js"
                            ink: "text"
                            font { pixelSize: Theme.fs(13); family: Theme.fontFamily }
                        }
                        Surface {
                            visible: NodeSetup.active
                            width: parent.width; height: 6; radius: 3
                            role: "hover"
                            Surface {
                                width: parent.width * NodeSetup.progress
                                height: parent.height; radius: 3
                                role: "accent"
                            }
                        }
                        InkText {
                            visible: NodeSetup.active && NodeSetup.totalMB > 0
                            text: NodeSetup.receivedMB + " / " + NodeSetup.totalMB + " MB"
                            ink: "textDim"
                            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        }
                    }
                }
            }
        }
    }

    PluginThemePublisher { feed: typeof PluginThemeFeed !== "undefined" ? PluginThemeFeed : null }

    ListModel { id: searchResults }
    HomeFeedStore { id: homeFeedStore }
    property bool searchFetchingMore: false
    property var searchMerge: null
    property var searchNotices: ({})
    property string searchPastedLine: ""
    property var pluginSources: []
    property var pluginStarting: []
    property var searchStored: Settings.sourcesFor("search")
    readonly property var searchSources: SourceMenu.searchList(pluginSources, Settings.merge !== "off", searchStored,
                                                               Settings.homeSource)
    function searchAsks() {
        return root.searchSources.map((s) => s.id === "youtube" && Settings.homeSource === "ytmusic" ? "ytmusic" : s.id)
    }
    property var stationList: Settings.sourcesFor("stations")
    Connections { target: Settings; function onChanged() {
        root.stationList = Settings.sourcesFor("stations")
        root.searchStored = Settings.sourcesFor("search")
    } }
    property string lastQuery: ""
    property string searchKey: ""
    property int searchOrigin: 0
    function submitSearch(text, fresh) {
        if (!text.length) return
        const r = SearchNav.enter({ view: PlayerState.view, origin: root.searchOrigin,
                                    playlistReturnView: root.playlistReturnView, channelReturnView: root.channelReturnView, shown: root.searchKey },
                                  SearchNav.key(text, root.buildFilters(), root.searchAsks()), fresh,
                                  searchResults.count > 0, searchInput.searching)
        root.searchOrigin = r.origin
        PlayerState.view = r.view
        if (r.search) root.startSearch(text)
    }
    property bool inSearch: false
    Connections {
        target: PlayerState
        function onViewChanged() {
            const now = SearchNav.inSearch(PlayerState.view, root.playlistReturnView, root.channelReturnView)
            if (root.inSearch && !now) searchInput.text = ""
            root.inSearch = now
        }
    }
    function goBack() {
        const v = SearchNav.backFrom(PlayerState.view, root.searchOrigin, root.playlistReturnView, PlayerState.hasTrack)
        if (v >= 0) PlayerState.view = v
    }
    function startSearch(text) {
        const ids = root.searchSources.map((s) => s.id)
        root.searchMerge = null
        root.searchPastedLine = ""
        const searchView = root.ensureView(searchHost)
        if (ids.indexOf(searchView.sourceFilter) < 0) searchView.sourceFilter = "all"
        searchView.resetScroll()
        const filters = root.buildFilters()
        const st = SearchMerge.create(text, ids, searchView.sourceFilter,
                                      { merge: Settings.merge !== "off", group: Settings.groupInSearch,
                                        filtered: Object.keys(filters).length > 0 })
        st.plans = {}
        for (const src of root.filterSources) st.plans[src.id] = SearchFilters.plan(src, filters, root.filterRows)
        root.searchMerge = st
        mergeGrace.stop()
        root.lastQuery = text
        root.searchKey = SearchNav.key(text, filters, root.searchAsks())
        SearchMerge.begin(st, searchResults, searchView.placeholderCount())
        let skipped = false
        for (let i = 0; i < ids.length; i++) {
            const pl = st.plans[ids[i]] || { send: filters, keep: {}, skip: "" }
            if (pl.skip) { skipped = SearchMerge.fail(st, ids[i], { text: pl.skip, fix: "filters" }) || skipped; continue }
            if (ids[i] === "youtube") sidecar.search(text, pl.send)
            else root.pluginAsk(ids[i], text, "")
        }
        if (skipped) root.searchAnswered()
        else root.searchStateChanged()
    }
    function pluginAsk(sourceId, query, cont) {
        const st = root.searchMerge
        const pl = st && st.plans ? st.plans[sourceId] : null
        const params = { sourceId: sourceId, query: query }
        if (cont) params.continuation = cont
        if (pl && Object.keys(pl.send).length) params.filters = pl.send
        sidecar.rpc("plugin/search", params, (r) => {
            if (st !== root.searchMerge) return
            if (r.ok) root.pluginSearchAnswered(sourceId, (r.result && r.result.tracks) || [], (r.result && r.result.continuation) || "", query)
            else root.pluginSearchFailedWith(sourceId, query, String(r.error || ""), r.data || ({}))
        })
    }
    function keptRows(sourceId, rows) {
        const st = root.searchMerge
        const pl = st && st.plans ? st.plans[sourceId] : null
        const k = SearchFilters.keep(rows, pl ? pl.keep : null)
        if (!k.undated) return k.rows
        if (SearchMerge.fail(st, sourceId, { text: "Can't filter by " + SearchFilters.labelOf(root.filterRows, "uploadDate") + ".", fix: "filters" }))
            root.searchAnswered()
        return null
    }
    function searchAnswered() {
        const st = root.searchMerge
        root.issueSearchFetch(SearchMerge.update(st, searchResults))
        if (!SearchMerge.waitingOnSource(st)) mergeGrace.stop()
        else if (!mergeGrace.running) mergeGrace.start()
        root.searchStateChanged()
    }
    function issueSearchFetch(ids) {
        const st = root.searchMerge
        for (let i = 0; i < ids.length; i++) {
            const s = st.src[ids[i]]
            if (ids[i] === "youtube") sidecar.searchMore(s.cont)
            else root.pluginAsk(ids[i], st.query, s.cont)
        }
    }
    function searchSourceFix(sourceId, fix) {
        const st = root.searchMerge
        if (!st) return
        if (fix === "filters") {
            root.clearFilters()
            root.submitSearch(st.query, true)
            return
        }
        if (fix === "setup") {
            const w = root.settingsWindow()
            w.open("sources")
            w.openSourcePage(SourceMenu.pageOf(root.pluginSources, sourceId))
            return
        }
        if (!SearchMerge.retry(st, searchResults, sourceId)) return
        root.pluginAsk(sourceId, st.query, st.src[sourceId].cont)
        if (SearchMerge.waitingOnSource(st) && !mergeGrace.running) mergeGrace.start()
        root.searchStateChanged()
    }
    property string searchSkipLine: ""
    function searchStateChanged() {
        const st = root.searchMerge
        root.searchNotices = st ? SearchMerge.notices(st) : ({})
        const skipped = []
        for (const id in root.searchNotices) {
            if (root.searchNotices[id].fix !== "filters") continue
            const s = root.searchSources.find((x) => x.id === id)
            skipped.push({ name: s ? s.name : id, text: root.searchNotices[id].text })
        }
        root.searchSkipLine = SearchFilters.skipLine(skipped)
        searchInput.searching = !!st && SearchMerge.initialLoading(st)
        root.searchFetchingMore = !!st && !searchInput.searching && SearchMerge.anyFetching(st)
    }
    Timer {
        id: mergeGrace
        interval: SearchMerge.graceMs
        onTriggered: {
            if (!root.searchMerge) return
            root.issueSearchFetch(SearchMerge.expireGrace(root.searchMerge, searchResults))
            root.searchStateChanged()
        }
    }
    function refreshPluginSources() {
        sidecar.rpc("plugins/sources", {}, (r) => {
            const list = (r && r.ok && r.result && r.result.sources) ? r.result.sources : []
            root.pluginStarting = (r && r.ok && r.result && r.result.starting) || []
            root.pluginSources = list
            Player.setStreamSources(SourceMenu.streamIds(root.pluginSources, root.pluginStarting))
            root.joinLists()
        })
    }
    property var listJoins: ({})
    function joinListsAfter(pluginId) {
        const before = SourceMenu.listFits(root.pluginSources.filter((s) => s.pluginId === pluginId))
        root.listJoins = Object.assign({}, root.listJoins, { [pluginId]: { before: before, at: Date.now() } })
    }
    function joinLists() {
        const left = {}
        for (const id in root.listJoins) {
            const j = root.listJoins[id]
            const now = SourceMenu.listFits(root.pluginSources.filter((s) => s.pluginId === id))
            if (JSON.stringify(now) === JSON.stringify(j.before)) {
                if (Date.now() - j.at < 120000) left[id] = j
                continue
            }
            const lists = SourceMenu.joinedLists((l) => Settings.sourcesFor(l), j.before, now)
            for (const l in lists) Settings.setSourcesFor(l, lists[l])
        }
        root.listJoins = left
    }
    Connections {
        target: sidecar
        function onReadyChanged() { if (sidecar.ready) root.refreshPluginSources() }
        function onPluginsChanged(plugins) {
            root.refreshPluginSources()
            Qt.callLater(root.refreshShortcuts)
        }
        function onPluginSearchResults(sourceId, tracks, continuation, append, query) {
            root.pluginSearchAnswered(sourceId, tracks, continuation, query)
        }
        function onPluginSearchFailed(sourceId, query, message, data) {
            root.pluginSearchFailedWith(sourceId, query, message, data)
        }
    }
    function pluginSearchAnswered(sourceId, tracks, continuation, query) {
        const st = root.searchMerge
        if (!st || query !== st.query) return
        const rows = []
        for (let i = 0; i < tracks.length; i++) {
            const r = tracks[i]
            rows.push({ id: r.id, title: r.title || "", channel: r.channel || "",
                        duration: r.duration || 0, thumbnail: r.thumbnail || "",
                        pageUrl: r.pageUrl || "", privateLink: r.privateLink === true, live: r.live === true,
                        songId: r.songId || "", likelyKey: r.likelyKey || "",
                        songSources: r.songSources, songVideoId: r.songVideoId || "",
                        shownTitle: r.shownTitle || "", shownArtist: r.shownArtist || "", shownAlbum: r.shownAlbum || "",
                        video: r.video === true, uploaded: r.uploaded || "" })
        }
        const kept = root.keptRows(sourceId, rows)
        if (kept && SearchMerge.accept(st, sourceId, SearchMerge.ofPastedSite(st.query, kept), continuation)) root.searchAnswered()
    }
    function pluginSearchFailedWith(sourceId, query, message, data) {
        const st = root.searchMerge
        if (!st || query !== st.query) return
        const s = root.searchSources.find((x) => x.id === sourceId)
        if (SearchMerge.fail(st, sourceId, ErrorText.sourceSearch(s ? s.name : sourceId, message, data))) root.searchAnswered()
    }

    Connections {
        target: sidecar
        function onSearchResults(results, playlists, continuation, append, channels) {
            const st = root.searchMerge
            if (!st) return
            const all = SearchMerge.youtubeRows(results, playlists, channels)
            results = root.keptRows("youtube", all)
            if (!results || !SearchMerge.accept(st, "youtube", results, continuation)) return
            root.searchAnswered()
            if (playlists && playlists.length)
                root.fillSingles(playlists.filter((p) => p.kind === "Single" && p.browseId).map((p) => p.browseId))
            if (!append && results.length > 0) PlayerState.view = 2
        }
        function onRpcFailed(what, message) {
            if (what !== "search") {
                const t = ErrorText.rpc(what)
                if (t) root.showError("error", what, t, { what: what, error: message })
                return
            }
            const pasted = ErrorText.pasted(message)
            if (pasted) root.searchPastedLine = pasted
            if (root.searchMerge && SearchMerge.fail(root.searchMerge, "youtube")) root.searchAnswered()
            if (pasted) return
            root.showError("search", "", ErrorText.search(message), { error: message }, () => {
                if (!root.lastQuery.length) return
                searchInput.text = root.lastQuery
                root.submitSearch(root.lastQuery, true)
            })
        }
    }
    function fillSingles(browseIds) {
        if (!browseIds.length) return
        const st = root.searchMerge
        sidecar.rpc("yt/singles", { browseIds: browseIds }, (r) => {
            if (st !== root.searchMerge) return
            const singles = r.ok && r.result ? (r.result.singles || []) : []
            for (const s of singles) {
                const row = SearchMerge.findRow(st, (m) => m.isPlaylist && m.albumId === s.browseId)
                if (!row) continue
                if (!s.track) { SearchMerge.patchRow(st, searchResults, row, { duration: s.duration }); continue }
                const t = s.track
                const yt = st.src["youtube"].rows
                for (let i = yt.length - 1; i > yt.indexOf(row); i--)
                    if (!yt[i].isPlaylist && yt[i].vid === t.id) SearchMerge.removeRow(st, searchResults, yt[i])
                SearchMerge.patchRow(st, searchResults, row, {
                    vid: t.id, title: t.title, channel: t.channel || "", duration: t.duration || 0,
                    shownTitle: t.shownTitle || "", shownArtist: t.shownArtist || "", shownAlbum: t.shownAlbum || "",
                    thumbnail: t.thumbnail || row.thumbnail, isPlaylist: false,
                    videoCount: 0, album: t.album || "", year: t.year || row.year,
                    artists: Array.isArray(t.artists) ? t.artists.join("\n") : "",
                    channelId: t.channelId || "",
                    artistIds: Array.isArray(t.artistIds) ? t.artistIds.join("\n") : "" })
            }
        })
    }
    function namesShown(params) {
        const changes = params && Array.isArray(params.rows) ? params.rows : []
        if (!changes.length) return
        if (params.page === "search") {
            if (searchView) searchView.applyShown(changes)
            else if (root.searchMerge) SearchMerge.show(root.searchMerge, searchResults, changes)
        }
        else if (params.page === "home") {
            if (homeView) homeView.applyShown(changes)
            else if (homeFeedStore.saved) {
                const k = homeFeedStore.saved
                for (let i = 0; i < (k.sections || []).length; i++) Names.showInItems(k.sections[i].items || [], changes, "videoId")
                Names.showInItems(k.rows || [], changes, "vid")
            }
        }
        else if (params.page === "account") {
            if (playlistView) playlistView.applyShown(changes)
            if (channelView) channelView.applyShown(changes)
        }
        else if (params.page === "channel") { if (channelView) channelView.applyShown(changes) }
        else if (params.page === "playing") {
            for (let i = 0; i < changes.length; i++) {
                const c = changes[i], id = c.id || ""
                Player.showNames(id, c.shownTitle || "", c.shownArtist || "")
                if (PlayerState.currentTrack && PlayerState.currentTrack.id === id)
                    console.info("[names] " + id + ": \"" + (c.shownArtist || "") + "\" - \"" + (c.shownTitle || "") + "\" "
                                + (PlayerState.trackTitle === (c.shownTitle || PlayerState.trackTitle) ? "shown now" : "held for the next play"))
            }
            if (searchView) searchView.applyShown(changes)
            if (homeView) homeView.applyShown(changes)
            if (playlistView) playlistView.applyShown(changes)
            if (channelView) channelView.applyShown(changes)
        }
    }
    Connections {
        target: sidecar
        function onNotified(method, params) {
            if (method === "names/shown") root.namesShown(params)
            else if (method === "artist/section") { if (channelView) channelView.artistSection(params) }
            else if (method === "plugins/sourcesChanged") root.refreshPluginSources()
        }
    }

    function fetchMoreResults() {
        const st = root.searchMerge
        if (!st || searchInput.searching || root.searchFetchingMore) return
        if (!searchView) return
        const tail = SkeletonModel.paginationTail(trackLayout, searchView.width, searchResults.count,
                                                  GridUi.growth, searchView.gridCols)
        let chunk = tail
        if (trackLayout === "grid") while (chunk < 20) chunk += Math.max(1, searchView.gridCols)
        else chunk = Math.max(tail, 20)
        root.issueSearchFetch(SearchMerge.grow(st, searchResults, chunk, tail))
        root.searchStateChanged()
    }
    function setSearchFilter(f) {
        const st = root.searchMerge
        if (!st) return
        root.issueSearchFetch(SearchMerge.setFilter(st, searchResults, f, root.ensureView(searchHost).placeholderCount()))
        root.searchStateChanged()
    }

    property int playlistReturnView: 0
    function openPlaylistView(playlistId, title, initialTracks, album) {
        if (PlayerState.view !== 3) root.playlistReturnView = PlayerState.view
        root.ensureView(playlistHost).open(playlistId, title, initialTracks || null, album || null)
        PlayerState.view = 3
    }

    function openHistoryView() {
        root.ensureView(historyHost)
        PlayerState.view = 8
    }

    property int channelReturnView: 0
    function openCreatorView(ref) {
        if (root.miniPlayer) root.toggleMini()
        const inside = PlayerState.view === 7
        if (!inside) root.channelReturnView = PlayerState.view
        root.ensureView(channelHost).open(ref, inside)
        PlayerState.view = 7
    }
    Connections {
        target: CreatorNav
        function onCreatorRequested(ref) { root.openCreatorView(ref) }
    }
    function openCreatorMenu(ref, sx, sy) {
        if (!ref || !ref.id) return
        const acts = [{ label: "Open", act: () => root.openCreatorView(ref) }]
        for (const a of root.creatorActs({ channelId: ref.id, channel: ref.name }))
            if (a.label !== "Go to channel") acts.push(Object.assign({}, a, { rule: false }))
        const links = root.channelLinkActs(ref)
        if (links.length) links[0] = Object.assign({ rule: true }, links[0])
        contextMenu.open(sx, sy, acts.concat(links))
    }
    function channelLinkActs(c) {
        return CreatorPage.linkActs(c, (t) => WindowCtl.copyToClipboard(t), (u) => Qt.openUrlExternally(u))
    }

    function isSingle(album) { return !!(album && album.browseId && album.kind === "Single") }
    function listTracks(playlistId, album, cb) {
        const call = album && album.browseId ? ["yt/getAlbum", { browseId: album.browseId, playlistId: playlistId }]
                                             : ["yt/getPlaylistTracks", { playlistId: playlistId }]
        sidecar.rpc(call[0], call[1], (r) => {
            const ts = r.ok && r.result && r.result.ok ? (r.result.tracks || []) : []
            const key = AlbumRun.albumKey(playlistId, album)
            cb(AlbumRun.tagged(ts.map((t) => Names.playerTrack(Object.assign({}, t, { source: t.source || "youtube" }))), key))
        })
    }
    function openPlaylistOrPlay(playlistId, title, album) {
        if (!root.isSingle(album)) {
            root.openPlaylistView(playlistId, title, null, album)
            return
        }
        root.listTracks(playlistId, album, (tracks) => {
            if (!tracks.length) root.openPlaylistView(playlistId, title, null, album)
            else if (tracks.length === 1) Player.playTrackData(tracks[0])
            else Player.playQueue(tracks, 0)
        })
    }
    function openPlaylistMenu(playlistId, title, album, sx, sy, creator, extra) {
        const acts = []
        if (root.isSingle(album))
            acts.push({ label: "Open", act: () => root.openPlaylistView(playlistId, title, null, album) })
        else
            acts.push({ label: "Play", act: () => root.listTracks(playlistId, album, (ts) => { if (ts.length) Player.playQueue(ts, 0) }) })
        if (PlayerState.hasTrack) {
            acts.push({ label: "Add to next up", act: () => root.listTracks(playlistId, album, (ts) => { if (ts.length) Player.playNext(ts) }) })
            acts.push({ label: "Add to Queue", act: () => root.listTracks(playlistId, album, (ts) => { if (ts.length) Player.addToQueue(ts) }) })
        }
        const page = playlistId.startsWith("webpage:") ? playlistId.slice(8) : ""
        acts.push({ label: "Copy link", act: () => WindowCtl.copyToClipboard(page ? page : album && album.browseId
                        ? "https://music.youtube.com/browse/" + album.browseId
                        : "https://www.youtube.com/playlist?list=" + playlistId) })
        if (!page) acts.push({ label: album && album.browseId ? "Create profile from album" : "Create profile from playlist",
                    act: () => root.createProfileFrom({ title: title || (album && album.title) || "",
                                                        playlistId: playlistId, browseId: album && album.browseId || "" }) })
        for (const a of root.creatorActs(creator)) acts.push(a)
        contextMenu.open(sx, sy, acts.concat(extra || []))
    }
    function createProfileFrom(list) {
        AccountStore.createFromPlaylist(list, (error) =>
            root.showError("profileFromPlaylist", "", ErrorText.profileFromPlaylist(error), { error: error },
                           () => root.createProfileFrom(list)))
    }

    property var sc: SC.merged(null)
    property var boundShortcutIds: []
    function refreshShortcuts() {
        sc = SC.merged(Settings.uiGet("shortcuts", null))
        const next = []
        for (const id in sc) {
            if (SC.isEditor(id)) continue
            const seq = SC.toQt(sc[id])
            CommandMap.setKey(id, seq)
            if (seq) next.push(id)
        }
        for (let i = 0; i < boundShortcutIds.length; i++) {
            const id = boundShortcutIds[i]
            if (next.indexOf(id) < 0)
                CommandMap.setKey(id, "")
        }
        boundShortcutIds = next
        if (typeof BarButtons !== "undefined" && BarButtons)
            BarButtons.setHiddenKeys(Settings.uiGet("hiddenBarButtons", []))
        if (typeof SlotMap !== "undefined" && SlotMap) {
            const st = Settings.uiGet("slots", null)
            const ids = SlotMap.slotIds()
            for (let s = 0; s < ids.length; s++)
                SlotMap.setOccupant(ids[s], (st && st[ids[s]]) || "")
        }
        const g = Settings.uiGet("gestures", null)
        function bound(id, builtin) {
            const want = (g && g[id]) || ""
            if (!want) return builtin
            const dot = want.indexOf(".")
            if (dot < 0) return want
            const owner = want.substring(0, dot)
            return (PluginUi && PluginUi.has(owner)) ? want : builtin
        }
        CommandMap.setGesture("playerBar.doubleClick",
            bound("playerBar.doubleClick", "toggleCompact"))
        CommandMap.setGesture("titleBar.doubleClick",
            bound("titleBar.doubleClick", "toggleMaximize"))
        CommandMap.setTyping(root.typing)
    }
    Connections {
        target: Settings
        function onChanged() { Qt.callLater(root.refreshShortcuts) }
    }
    readonly property bool typing: activeFocusItem !== null
                                   && activeFocusItem !== contentItem
                                   && (activeFocusItem.cursorPosition !== undefined
                                       || activeFocusItem.activeFocusOnTab === true)
    onTypingChanged: CommandMap.setTyping(root.typing)
    onActiveChanged: if (MELO_FOCUS_DEBUG)
        console.log("[focus-debug] root.active", active)
    onSysFocusedChanged: if (MELO_FOCUS_DEBUG)
        console.log("[focus-debug] sysFocused", sysFocused,
                    "mini", miniPlayer, "miniWin.active", miniWin.active)

    BarGroup { id: barActions; bar: playerBar; explicitIds: []; visible: false }

    Connections {
        target: CommandMap
        function onInvoked(id) {
            const button = SC.BAR_BUTTONS[id]
            if (button !== undefined) {
                if (!barActions.hides(button) && barActions.enabledOf(button)) barActions.press(button)
                return
            }
            switch (id) {
            case "toggleSearch":
                if (InterceptMap.offer("toggleSearch")) break
                root.showSearch = !root.showSearch
                if (root.showSearch) searchInput.forceActiveFocus()
                break
            case "back":
                if (root.active && !root.miniPlayer) root.goBack()
                break
            case "playPause":
                Player.togglePlay()
                break
            case "rewind":
                Player.seek(Math.max(0, PlayerState.position - 5))
                break
            case "forward":
                Player.seek(PlayerState.position + 5)
                break
            case "nextTrack":
                Player.next()
                break
            case "prevTrack":
            case "prevTrackAlt":
                Player.previous()
                break
            case "addToLibrary": {
                if (!PlayerState.hasTrack) return
                const t = PlayerState.currentTrack
                if (!Library.isInLibrary(t.id)) {
                    const caps = SourceMenu.caps(t, root.pluginSources)
                    Library.addTrack(t, Dl.addChoice(Settings.uiGet("libraryDefault", "both")) === "download" && caps.download)
                }
                break
            }
            case "deleteTrack":
                if (PlayerState.view === 1 && libView && libView.hoveredTrackId.length) {
                    const delId = libView.hoveredTrackId
                    const remove = (del) => Library.oneRowPerSong ? Library.removeSong(delId, del) : Library.removeTrack(delId, del)
                    const f = Library.filesOf(delId)
                    if (f.audio + f.video > 0)
                        promptDialog.confirmDialog(f.video > 0 || f.audio > 1 ? "Delete the downloaded files too?"
                                                                              : "Delete the downloaded audio file too?",
                            (del) => remove(del === true))
                    else
                        remove(false)
                }
                break
            case "toggleQueue":
                if (InterceptMap.offer("toggleQueue")) break
                if (root.miniPlayer && root.queueInWindow) {
                    root.toggleWindow("queue")
                } else if (root.miniPlayer) {
                    root.miniVisWanted = false
                    PlayerState.showPanel = !PlayerState.showPanel
                    root.syncMiniQueue()
                } else {
                    PlayerState.showPanel = !PlayerState.showPanel
                }
                break
            case "toggleVisualizer":
                if (InterceptMap.offer("toggleVisualizer")) break
                if (!VisualizerStatus.available) break
                if (!root.miniPlayer) {
                    const vo = visWin !== null && visWin.open, wo = videoWin !== null && videoWin.open
                    if (vo || wo) { if (vo) visWin.hide(); if (wo) videoWin.hide() }
                    else root.toggleWindow(root.popupVideoMode ? "video" : "vis")
                    break
                }
                if (root.inWindow(root.popupVideoMode ? "video" : "vis")) {
                    root.toggleWindow(root.popupVideoMode ? "video" : "vis"); break
                }
                PlayerState.showPanel = false
                root.miniVisWanted = !root.miniVisWanted
                root.syncMiniQueue()
                break
            case "toggleEq":
                if (InterceptMap.offer("toggleEq")) break
                eqLoader.item && (eqLoader.item as EqWindow).visible ? (eqLoader.item as EqWindow).visible = false
                                                                     : root.eqWindow().open()
                break
            case "openSettings":
                if (InterceptMap.offer("openSettings")) break
                settingsLoader.item && (settingsLoader.item as SettingsWindow).visible
                    ? (settingsLoader.item as SettingsWindow).visible = false
                    : root.settingsWindow().open()
                break
            case "toggleClickThrough":
                root.clickThrough = !root.clickThrough
                break
            case "toggleQueueWindow":
                root.toggleWindow("queue")
                break
            case "toggleVisualizerWindow":
                if (!VisualizerStatus.available) break
                root.toggleWindow("vis")
                break
            case "toggleVideoWindow":
                root.toggleWindow("video")
                break
            case "togglePin":
                if (InterceptMap.offer("togglePin")) break
                if (WindowCtl.pinMode === "menu") {
                    if (root.miniPlayer) {
                        WindowCtl.showWindowMenu(miniWin, 0, 0)
                    } else {
                        const p = mainTitle.pinPoint()
                        WindowCtl.showWindowMenu(root, p.x, p.y)
                    }
                    break
                }
                if (!root.pinToggles) break
                root.alwaysOnTop = !root.alwaysOnTop
                WindowCtl.setKeepAbove(root.alwaysOnTop)
                Settings.uiSet("alwaysOnTop", root.alwaysOnTop)
                break
            case "toggleCompact":
                if (!InterceptMap.offer("toggleCompact"))
                    root.toggleMini()
                break
            case "toggleMaximize":
                root.visibility === Window.Maximized ? root.showNormal() : root.showMaximized()
                break
            case "refresh":
                if (root.miniPlayer) break
                if (PlayerState.view === 0 && homeView) homeView.refresh()
                else if (PlayerState.view === 6 && subsView) subsView.refresh()
                break
            }
        }
    }

    property bool detachedResizing: false
    property var resizingWin: null
    function beginDetachedResize(w) {
        resizingWin = w
        w.resizing = true
        detachedResizing = true
        beginResizeHold()
        holdOthers(true)
    }
    function endDetachedResize() {
        detachedResizing = false
        if (resizingWin) resizingWin.resizing = false
        holdOthers(false)
        resizingWin = null
        sysDragging = false
        resizeFreeze = false
    }
    function holdOthers(on) {
        WindowCtl.holdAllBut(on ? resizingWin : null)
        applyMainHold()
    }
    function beginResizeHold() {
        sysDragging = true
        resizeFreeze = true
        if (kwinSwap) { unconfirmedWin = null; resizePressAt = Date.now(); resizeConfirm.restart() }
    }
    property double resizePressAt: 0
    function resizeConfirmed() {
        if (MELO_GEOM_DEBUG && resizeConfirm.running) console.warn("[resize] KWin started " + (Date.now() - resizePressAt) + " ms after the press")
        resizeConfirm.stop()
    }
    property var unconfirmedWin: null
    Timer {
        id: resizeConfirm
        interval: 250
        onTriggered: {
            console.warn("[resize] no resize from KWin " + interval + " ms after the press: released")
            root.popupCornerDrag = false
            if (root.detachedResizing) { root.unconfirmedWin = root.resizingWin; root.endDetachedResize() }
            else { root.sysDragging = false; root.resizeFreeze = false }
        }
    }
    property bool resizeFreeze: false
    onResizeFreezeChanged: {
        if (!resizeFreeze && detachedResizing) endDetachedResize()
        Player.setUiFrozen(resizeFreeze)
        Spectrum.setFrozen(resizeFreeze)
        if (PluginWindows) PluginWindows.setFrozen(resizeFreeze)
        resizeFreeze ? resizeFreezeSafety.restart() : resizeFreezeSafety.stop()
        applyMainHold()
    }
    readonly property bool mainLockstep: resizeFreeze && miniPlayer && miniQueueShown
    property bool mainWaits: true
    onMainLockstepChanged: { mainWaits = true; applyMainHold() }
    function applyMainHold() {
        WindowCtl.holdFrames(root, detachedResizing
                                   || (resizeFreeze && miniPlayer && (!miniQueueShown || mainWaits)))
    }
    function releaseMainFrame() {
        if (!mainWaits) return
        mainWaits = false
        mainFrameDue.stop()
        applyMainHold()
    }
    Connections {
        target: root.mainLockstep ? miniWin : null
        function onFrameSwapped() { root.releaseMainFrame() }
    }
    Connections {
        target: root.mainLockstep ? root : null
        function onFrameSwapped() {
            root.mainWaits = true
            root.applyMainHold()
            mainFrameDue.restart()
        }
    }
    Timer { id: mainFrameDue; interval: 34; onTriggered: root.releaseMainFrame() }
    Timer {
        id: resizeFreezeSafety
        interval: 30000
        onTriggered: root.resizeFreeze = false
    }
    onSysDraggingChanged: if (!sysDragging) {
        if (!kwinSwap) resizeFreeze = false
    }
    MouseArea {
        anchors.fill: parent
        z: 951
        visible: !root.miniPlayer && root.visibility !== Window.Maximized
        hoverEnabled: true
        containmentMask: mainShape.edgeRing
        acceptedButtons: Qt.LeftButton
        function edgesAt(x, y) {
            const n = mainShape.edgeNormalAt(x, y)
            let e = 0
            if (n.x < -0.35) e |= Qt.LeftEdge
            else if (n.x > 0.35) e |= Qt.RightEdge
            if (n.y < -0.35) e |= Qt.TopEdge
            else if (n.y > 0.35) e |= Qt.BottomEdge
            if (e) {
                const c = 14
                if (x < c) e = (e & ~Qt.RightEdge) | Qt.LeftEdge
                else if (x > width - c) e = (e & ~Qt.LeftEdge) | Qt.RightEdge
                if (y < c) e = (e & ~Qt.BottomEdge) | Qt.TopEdge
                else if (y > height - c) e = (e & ~Qt.TopEdge) | Qt.BottomEdge
            }
            return e
        }
        readonly property int hovered: containsMouse ? edgesAt(mouseX, mouseY) : 0
        cursorShape: {
            const e = hovered
            if (e === (Qt.LeftEdge | Qt.TopEdge) || e === (Qt.RightEdge | Qt.BottomEdge)) return Qt.SizeFDiagCursor
            if (e === (Qt.RightEdge | Qt.TopEdge) || e === (Qt.LeftEdge | Qt.BottomEdge)) return Qt.SizeBDiagCursor
            if (e === Qt.LeftEdge || e === Qt.RightEdge) return Qt.SizeHorCursor
            if (e === Qt.TopEdge || e === Qt.BottomEdge) return Qt.SizeVerCursor
            return Qt.ArrowCursor
        }
        onPressed: (m) => {
            const e = edgesAt(m.x, m.y)
            if (!e) { m.accepted = false; return }
            root.beginResizeHold()
            WindowCtl.startSystemResize(root, e, root)
            m.accepted = true
        }
    }
}
