import QtQuick
import QtQuick.Window
import ".."
import "layoutstate.js" as LayoutState

MeloWindow {
    id: dw
    required property string kind
    readonly property bool mapped: WindowCtl.canPlaceWindows
    property bool built: false
    property var _whenBuilt: null
    function whenBuilt(f) {
        if (settled || !mapped) { f(); return }
        _whenBuilt = f
        if (mapped && !open) WindowCtl.setInputEnabled(dw, false)
        built = true
    }
    property bool open: false
    property string defaultControls: "bar"
    property string controls: ""
    readonly property bool overlay: kind !== "queue" && (controls || defaultControls) === "over"
    property bool resizing: false
    property bool hovered: false
    Binding on hovered { value: dw.open && hover.hovered; when: !dw.resizing; restoreMode: Binding.RestoreNone }
    property bool reattachArmed: false
    function startMove(ctrl) {
        reattachArmed = ctrl
        if (typeof WindowCtl !== "undefined") WindowCtl.startSystemMove(dw, dw)
        else startSystemMove()
    }
    onTitleMoveStarting: (mods) => reattachArmed = (mods & Qt.ControlModifier) !== 0
    onResizeStarting: reattachArmed = false
    property bool awaitingFrame: false
    signal frameShown()
    signal reattachRequested()
    signal released()
    signal closed()
    signal menuRequested(real x, real y)
    signal pressedAnywhere()
    PressAway { onPressedAway: dw.pressedAnywhere() }

    title: "melo-" + kind
    heading: kind === "queue" ? "Queue" : kind === "vis" ? "Visualizer" : "Video"
    themeScope: kind + "Window"
    titled: Theme.popupFrame === "title" && !fullScreen
    resizable: !fullScreen
    escCloses: !fullScreen
    minimumWidth: 240
    minimumHeight: 120
    width: 420
    height: 400
    hideOnClose: false
    flags: Qt.Window | Qt.FramelessWindowHint | (mapped && !open ? Qt.WindowDoesNotAcceptFocus : 0)
    visible: mapped && built
    onCloseRequested: hide()
    Binding { target: dw.contentItem; property: "opacity"; value: dw.open ? 1 : 0 }
    readonly property bool paused: mapped && settled && !open && !awaitingFrame
    onPausedChanged: WindowCtl.holdFrames(dw, paused)

    readonly property string key: "window." + kind
    function prefs() {
        const p = Settings.uiGet(key, null)
        return p && typeof p === "object" ? p : ({})
    }
    function remember(fields) { Settings.uiSet(key, Object.assign({}, prefs(), fields)) }
    function restore() {
        const p = prefs()
        if (p.w > 0 && p.h > 0) { width = p.w; height = p.h }
        controls = p.controls === "bar" || p.controls === "over" ? p.controls : ""
        keepAbove = p.above === true
    }
    Component.onCompleted: {
        restore()
        if (mapped && !open) WindowCtl.setInputEnabled(dw, false)
    }
    function setControls(c) { controls = c; remember({ controls: c }) }
    property bool keepAbove: false
    function setKeepAbove(on) { keepAbove = on; remember({ above: on }); WindowCtl.setWindowKeepAbove(dw, on) }

    property bool clickThrough: false
    function reveal(on, wait) {
        WindowCtl.setInputEnabled(dw, on && !clickThrough)
        WindowCtl.setWindowOpacities([{ title: dw.title, opacity: on ? 1 : 0 }], wait !== false)
        if (on && !clickThrough) dw.requestActivate()
    }
    function show() {
        if (open) return
        if (mapped && !settled) {
            WindowCtl.setInputEnabled(dw, false)
            built = true
            reopenPending = true
            return
        }
        open = true
        if (!mapped) {
            const s = prefs()
            if (x11Places && s.x !== undefined && s.y !== undefined) {
                const at = LayoutState.onScreen(s.x, s.y, width, height, Array.prototype.map.call(Application.screens,
                    r => ({ x: r.virtualX, y: r.virtualY, width: r.width, height: r.height })))
                if (at) { x = at.x; y = at.y }
            }
            openWindow()
            return
        }
        applyGlass()
        const p = prefs()
        if (p.x !== undefined && p.y !== undefined) WindowCtl.moveWindows([{ title: dw.title, x: p.x, y: p.y }])
        else WindowCtl.placePopupWindowBeside(dw.title)
        if (keepAbove) WindowCtl.setWindowKeepAbove(dw, true)
        WindowCtl.raisePopupWindow(dw.title)
        revealHeld = true
        revealHold.start()
    }
    property var contentReady: () => true
    property bool revealHeld: false
    property bool drawnOpen: false
    Timer {
        id: revealHold
        interval: 16
        repeat: true
        property double since: 0
        onRunningChanged: if (running) since = Date.now()
        onTriggered: {
            const ms = Date.now() - since
            if ((dw.drawnOpen && (dw.contentReady() || ms >= 300)) || ms >= 1000) {
                stop()
                dw.revealHeld = false
                dw.reveal(true)
            }
        }
    }
    property bool reopenPending: false
    function reopen() {
        if (settled || !mapped) show()
        else { WindowCtl.setInputEnabled(dw, false); built = true; reopenPending = true }
    }
    property bool recordOpen: false
    onOpenChanged: {
        if (open) drawnOpen = false
        if (recordOpen) remember({ open: open })
        holdRelease()
    }
    property bool releaseClosed: false
    onReleaseClosedChanged: holdRelease()
    function holdRelease() {
        if (!open && built && releaseClosed && mapped) releaseTimer.restart()
        else releaseTimer.stop()
    }
    Timer {
        id: releaseTimer
        interval: 10000
        onTriggered: {
            if (dw.open || !dw.built || !dw.releaseClosed) return
            dw.built = false
            dw.settled = false
            Qt.callLater(() => { if (!dw.visible) WindowCtl.releaseWindow(dw); dw.released() })
        }
    }
    function hide() {
        if (!open) return
        setFullScreen(false)
        const wasFocused = active || (typeof WindowCtl !== "undefined" && WindowCtl.appActive)
        revealHold.stop()
        revealHeld = false
        if (mapped) reveal(false, false)
        open = false
        if (mapped) {
            if (wasFocused) closed()
        } else {
            visible = false
        }
    }
    readonly property bool fullScreen: visibility === Window.FullScreen
    property size sizeBeforeFull: Qt.size(0, 0)
    property var placeBeforeFull: null
    function screenRects() {
        return Array.prototype.map.call(Application.screens,
            r => ({ x: r.virtualX, y: r.virtualY, width: r.width, height: r.height }))
    }
    function knownPlace() {
        if (x11Places) return { x: x, y: y, w: width, h: height }
        const p = prefs()
        if (mapped && p.x !== undefined && p.y !== undefined && p.w === width && p.h === height)
            return { x: p.x, y: p.y, w: width, h: height }
        return null
    }
    function setFullScreen(on) {
        if (on === fullScreen || (on && (kind !== "video" || !open))) return
        if (on) {
            relock.stop()
            sizeBeforeFull = Qt.size(width, height)
            placeBeforeFull = knownPlace()
            if (placeBeforeFull) {
                const i = LayoutState.mostOn(placeBeforeFull.x, placeBeforeFull.y, placeBeforeFull.w,
                                             placeBeforeFull.h, screenRects())
                if (i >= 0 && Application.screens[i] !== screen) screen = Application.screens[i]
            }
            WindowCtl.setNoEdgeTiling(dw, false)
            showFullScreen()
        } else {
            showNormal()
            relock.restart()
        }
    }
    function restorePlace() {
        const p = placeBeforeFull
        placeBeforeFull = null
        if (!p) return
        const rects = screenRects()
        if (!rects.length || LayoutState.mostOn(p.x, p.y, p.w, p.h, rects) >= 0) return
        const at = LayoutState.clampInto(p.x, p.y, p.w, p.h, rects[0])
        if (x11Places) { x = at.x; y = at.y; return }
        WindowCtl.moveWindows([{ title: dw.title, x: at.x, y: at.y }])
        remember({ x: at.x, y: at.y })
    }
    function relockAtSize() {
        if (relock.running && !fullScreen && width === sizeBeforeFull.width && height === sizeBeforeFull.height) {
            relock.stop()
            WindowCtl.setNoEdgeTiling(dw, true)
            restorePlace()
        }
    }
    Timer {
        id: relock
        interval: 1000
        onTriggered: if (!dw.fullScreen) { WindowCtl.setNoEdgeTiling(dw, true); dw.restorePlace() }
    }
    Shortcut { sequence: "F11"; enabled: dw.kind === "video" && dw.open && dw.contentItem.focus; onActivated: dw.setFullScreen(!dw.fullScreen) }
    Shortcut { sequence: "Escape"; enabled: dw.fullScreen && dw.contentItem.focus; onActivated: dw.setFullScreen(false) }
    readonly property bool idleFull: fullScreen && UiActivity.idle
    readonly property bool controlsShown: hovered && !idleFull
    readonly property bool cursorHidden: idleFull && hover.hovered
    onCursorHiddenChanged: UiActivity.setWindowCursorHidden(dw, cursorHidden)

    function reported(x, y, w, h, nearBar) {
        if (MELO_GEOM_DEBUG) {
            const c = WindowCtl.cursorPos()
            console.warn("[detach] " + Date.now() + " " + kind + " end cursor " + c.x + "," + c.y + " window " + x + "," + y)
        }
        remember({ x: x, y: y, w: w, h: h })
        const back = reattachArmed && nearBar
        reattachArmed = false
        if (back) reattachRequested()
    }

    property bool settled: false
    onFrameSwapped: {
        if (!settled) {
            settled = true
            if (mapped && !open) reveal(false, false)
            if (reopenPending) { reopenPending = false; show() }
            if (_whenBuilt) { const f = _whenBuilt; _whenBuilt = null; f() }
            return
        }
        if (open) drawnOpen = true
        if (revealHeld && open && contentReady()) {
            revealHold.stop()
            revealHeld = false
            reveal(true)
        }
        if (awaitingFrame) {
            awaitingFrame = false
            frameShown()
        }
    }
    readonly property bool x11Places: !mapped && Qt.platform.pluginName === "xcb"
    onWidthChanged: { sizeSave.restart(); relockAtSize() }
    onHeightChanged: { sizeSave.restart(); relockAtSize() }
    onXChanged: if (x11Places) sizeSave.restart()
    onYChanged: if (x11Places) sizeSave.restart()
    Timer {
        id: sizeSave
        interval: 400
        onTriggered: {
            if (!dw.open || dw.fullScreen) return
            if (dw.x11Places) dw.remember({ x: dw.x, y: dw.y, w: dw.width, h: dw.height })
            else if (!WindowCtl.kwinAvailable()) dw.remember({ w: dw.width, h: dw.height })
        }
    }
    Item {
        parent: dw.body
        anchors.fill: parent
        z: -1
        enabled: dw.kind !== "queue"
        readonly property bool instantMove: dw.kind === "video" && Qt.platform.pluginName.startsWith("wayland")
        property double lastPress: 0
        property point lastAt: Qt.point(0, 0)
        function doubled(m) {
            const now = Date.now()
            const near = Math.abs(m.x - lastAt.x) <= 8 && Math.abs(m.y - lastAt.y) <= 8
            const yes = near && now - lastPress <= Application.styleHints.mouseDoubleClickInterval
            lastPress = yes ? 0 : now
            lastAt = Qt.point(m.x, m.y)
            return yes
        }
        MouseArea {
            anchors.fill: parent
            enabled: dw.kind === "video"
            acceptedButtons: Qt.LeftButton
            onPressed: (m) => {
                if (parent.doubled(m)) dw.setFullScreen(!dw.fullScreen)
                else if (parent.instantMove && !dw.fullScreen) dw.startMove((m.modifiers & Qt.ControlModifier) !== 0)
                else m.accepted = dw.fullScreen
            }
        }
        DragHandler {
            target: null
            enabled: !parent.instantMove && !dw.fullScreen
            dragThreshold: 4
            acceptedModifiers: Qt.NoModifier
            onActiveChanged: if (active) dw.startMove(false)
        }
    }
    HoverHandler { id: hover; parent: dw.body }
    property bool listEmpty: false
    Item {
        parent: dw.body
        width: parent.width
        height: dw.listEmpty ? parent.height : 44
        z: -1
        enabled: dw.kind === "queue" && (!dw.titled || dw.listEmpty)
        DragHandler {
            target: null
            dragThreshold: 4
            acceptedModifiers: Qt.NoModifier
            grabPermissions: PointerHandler.CanTakeOverFromHandlersOfDifferentType | PointerHandler.ApprovesTakeOverByAnything
            onActiveChanged: if (active) dw.startMove(false)
        }
    }
    Item {
        parent: dw.body
        anchors.fill: parent
        z: dw.kind === "queue" ? -1 : 30
        TapHandler {
            acceptedButtons: Qt.RightButton
            onTapped: (ev) => {
                const g = parent.mapToItem(null, ev.position.x, ev.position.y)
                dw.menuRequested(g.x, g.y)
            }
        }
    }
    TapHandler {
        parent: dw.titleBarItem
        acceptedButtons: Qt.RightButton
        onTapped: (ev) => {
            const g = parent.mapToItem(null, ev.position.x, ev.position.y)
            dw.menuRequested(g.x, g.y)
        }
    }
    Item {
        parent: dw.body
        anchors.fill: parent
        z: 30
        DragHandler {
            target: null
            dragThreshold: 4
            acceptedModifiers: Qt.ControlModifier
            grabPermissions: PointerHandler.CanTakeOverFromAnything
            onActiveChanged: if (active) dw.startMove(true)
        }
    }
    property bool failShown: false
    property var failChoices: []
    property bool failBusy: false
    property bool failStale: false
    signal failAnswered(string action)
    PlayFailDialog {
        parent: dw.contentItem
        z: 9500
        shown: dw.failShown && dw.open
        cause: PlayerState.failCause
        reason: PlayerState.failReason
        source: PlayerState.failSource
        sourceName: PlayerState.failSourceName
        choices: dw.failChoices
        signedIn: AccountStore.guestSignedIn
        busy: dw.failBusy
        stale: dw.failStale
        onAnswered: (a) => dw.failAnswered(a)
    }
}
